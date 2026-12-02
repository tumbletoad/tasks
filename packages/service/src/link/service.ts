// The phone's link (`ttasks-link/1`): one listener for paired phones beside the page's loopback
// listener, in the same process, with the same operations, feed and runs behind it.
//
// - TLS 1.3 with the computer's key (home.ts). Each phone presents a certificate of its own key,
//   and the pin of that key (cert.ts) is the phone: its grant names the pin, and its writes are
//   kept under the writer scope `device:<pin>`, so a capture sent again after a lost answer, a
//   restart of the app or a new pairing of the same phone finds its receipt.
// - One path, `GET /v1/link`, as a WebSocket. Any other request, a peer from a public address and
//   a connection without a client certificate are closed with nothing written. On the socket the
//   phone's first message is `{type: "open", protocol, space, pair?}`. A phone whose grant for
//   that space is live, or that brings a live code for it, gets the feed's `hello` with its
//   pairing; a phone that was removed is told so; anyone else is closed after a fixed delay with
//   no answer at all. A phone whose grant is live but whose `open` names another protocol is told
//   this one, `{type: "update", protocol}`, and closed, so both sides can say which to update;
//   nobody else learns the protocol from a refusal.
// - After the hello the socket is the feed (http/ws.ts, with a phone's own rows) and the phone's
//   calls: `{type: "call", id, path, body, copy?}`, answered `{type: "reply", id, status, body}`.
//   A call reaches only what the app's screens use (allowed.ts), with the fields a phone may
//   send and may see, always in the grant's space found by its ID, and Run and Stop only with
//   the Run right. A phone does not run, check off, change or write on a routine. The grant is
//   read again for every call, so a change of rights or a removal applies to the next one. Remove
//   and the Run switch answer once they are saved.
//
// The listener runs only while a phone is paired or a pairing code waits: it closes with the
// last phone removed. A removed phone is told so when it reaches the listener while it is open.
// A code is 32 random bytes, kept only as its hash, valid once for 5 minutes, and ended when the
// page's dialog closes.
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:https";
import { networkInterfaces } from "node:os";
import type { Socket } from "node:net";
import type { TLSSocket } from "node:tls";
import { PRODUCT_NAME } from "@ttasks/brand";
import { AppError, ERROR_CODES } from "@ttasks/contracts";
import { LINK_PATH, LINK_PROTOCOL, PAIRING_PREFIX, type Pairing } from "@ttasks/contracts/link";
import { WebSocketServer, type WebSocket } from "ws";
import { OneTimeSecrets } from "../http/auth.ts";
import type { HttpLog } from "../http/events.ts";
import type { FeedHub } from "../http/ws.ts";
import type { UiLaunches } from "../http/launches.ts";
import { isLive, type Grant, type GrantStore } from "../local/index.ts";
import { copyOf, findSpace, isAmbiguity } from "../ops/copies.ts";
import { opCall, type OpsHost } from "../ops/index.ts";
import { readRoutine } from "../ops/routines.ts";
import type { WorkerConnection } from "@ttasks/storage";
import { authorsFrom, PHONE_CALLS, phoneError, phoneRefusal, project } from "./allowed.ts";
import { phoneBatch, phoneSnapshot } from "./rows.ts";
import { certPin } from "./cert.ts";
import { keepPort, loadOrCreateHome, type LinkHome } from "./home.ts";

/** A pairing code is valid this long. */
export const PAIRING_MS = 5 * 60_000;
/** At most this many codes wait at once. */
export const PAIRING_MAX = 4;
/** The port tried first; when it is taken, the system chooses one, and that one is kept. */
export const LINK_PORT = 7740;

/** The scopes of a phone's grant: reading and editing are one right, Run is a second. */
export const EDIT_SCOPES = ["space:read", "space:write"] as const;
export const RUN_SCOPE = "launch:run";

/** The grants store the link needs: the durable one, with the Run switch. */
export type LinkGrants = GrantStore & {
  setScopes(grantId: string, scopes: readonly string[]): boolean;
  flush(): Promise<void>;
};

export interface LinkOptions {
  readonly stateDir: string;
  readonly grants: LinkGrants;
  readonly ops: OpsHost;
  readonly feed: FeedHub;
  readonly launches: Pick<UiLaunches, "run" | "runs" | "stop" | "instances">;
  readonly log: HttpLog;
  readonly now: () => number;
  /** Where the listener binds. Default: every IPv4 interface. Tests: 127.0.0.1. */
  readonly host?: string;
  /** The ports tried in order, `0` for the system's choice. Default: the kept one, 7740, 0. */
  readonly ports?: readonly number[];
  /** The addresses a code names. Default: this computer's private IPv4 addresses. */
  readonly addresses?: () => readonly string[];
  /** Whether a peer's address may connect. Default: private, link-local and loopback ones. */
  readonly peerAllowed?: (address: string) => boolean;
  /** How long a refused phone waits for the close, in ms. Default 200. */
  readonly refuseMs?: number;
}

/** A paired phone as Settings lists it. */
export interface PhoneView {
  readonly id: string;
  readonly name: string;
  readonly platform: string;
  readonly space: string;
  readonly space_name: string | null;
  readonly paired_at: string;
  readonly last_used_at: string | null;
  readonly run: boolean;
  /** Its last `open` named another protocol: the side whose TTasks is older, to update. */
  readonly update: "phone" | "computer" | null;
  /**
   * A change that holds now but was not saved, so a restart could undo it: a removal (Remove
   * again saves it) or Run switched off (switching it off again saves it).
   */
  readonly unsaved: "remove" | "run_off" | null;
}

/** What became of a pairing code the page shows. */
export type PairingState =
  | { readonly state: "waiting"; readonly expires_at: string }
  | { readonly state: "paired"; readonly phone: string }
  | { readonly state: "ended" };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether an address is on a private network, a link-local one, or this computer. */
export function isPrivateAddress(address: string): boolean {
  const v4 = address.startsWith("::ffff:") ? address.slice(7) : address;
  const parts = v4.split(".").map(Number);
  if (parts.length === 4 && parts.every((p) => Number.isInteger(p) && p >= 0 && p <= 255)) {
    const [a = 0, b = 0] = parts;
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254)
    );
  }
  const lower = address.toLowerCase();
  return lower === "::1" || /^f[cd]/u.test(lower) || /^fe[89ab]/u.test(lower);
}

/** This computer's private IPv4 addresses, the ones a phone on its network or VPN can reach. */
function privateAddresses(): string[] {
  const found: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.family === "IPv4" && !entry.internal && isPrivateAddress(entry.address)) {
        found.push(entry.address);
      }
    }
  }
  return found;
}

const shortText = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() !== "" && v.length <= max && !/\p{Cc}/u.test(v)
    ? v.trim()
    : undefined;

const forbidden = (message: string, rule: string) => phoneRefusal("forbidden", message, { rule });

/** A note or a step refused because its task is in the Trash: what the person does next. */
const IN_TRASH: Readonly<Record<string, string>> = {
  "/api/v1/op/entry.add":
    "The task is in the Trash on the computer. Restore it there, then send the note again.",
  "/api/v1/op/task.add":
    "The task is in the Trash on the computer. Restore it there, then add the subtask again.",
};

/** A check-off refused because the task has open steps, in the page's words for them. */
const stillOpen = (n: number): string =>
  `${n === 1 ? "1 subtask is" : `${String(n)} subtasks are`} still open. ` +
  "Check them off first, or finish this task on the computer.";

/** Whether every issue of a refusal is with the words of a search (`q`). */
const aboutWords = (error: AppError): boolean => {
  const issues = error.data["issues"];
  return (
    Array.isArray(issues) &&
    issues.length > 0 &&
    issues.every(
      (i: unknown) => typeof i === "object" && i !== null && "path" in i && i.path === "q",
    )
  );
};

/** The calls that act on the task or run they name. */
const ACTS_ON: ReadonlySet<string> = new Set([
  "/api/v1/op/entry.add",
  "/api/v1/op/task.finish",
  "/api/v1/op/task.reopen",
  "/api/v1/launch/run",
  "/api/v1/launch/stop",
]);

/** Whether a call's task, or its run's task, is a routine. */
async function namesRoutine(
  reader: WorkerConnection,
  body: Record<string, unknown>,
): Promise<boolean> {
  let task = body["task"];
  if (typeof body["run"] === "string") {
    task = (
      await reader.get("SELECT node_id FROM main.runs WHERE id = $id", { id: body["run"] })
    )?.["node_id"];
  }
  return typeof task === "string" && (await readRoutine(reader, task)) !== undefined;
}

/** A change that holds in this process but did not reach the disk: the person tries again. */
const notSaved = (holds: string) =>
  new AppError({
    code: "service_unavailable",
    message: `${holds} It was not saved, so it may not last a restart. Try again.`,
    data: { reason: "not_saved", retryable: true },
  });

interface Ticket {
  readonly space: string;
  readonly expires: number;
  phone?: string;
  ended?: true;
}

export class LinkService {
  readonly #options: LinkOptions;
  #home: LinkHome | undefined;
  #server: Server | undefined;
  #port: number | undefined;
  #starting: Promise<void> | undefined;
  readonly #codes = new OneTimeSecrets<string>(PAIRING_MS, PAIRING_MAX);
  readonly #tickets = new Map<string, Ticket>();
  readonly #sockets = new Map<WebSocket, string>();
  /** Removed phones whose removal has not reached the disk: Settings lists them to remove again. */
  readonly #unsaved = new Set<string>();
  /** Phones whose Run on is not saved yet: it does not count for them until it is. */
  readonly #runPending = new Set<string>();
  /** Phones whose Run off holds but was not saved: Settings says so until it is. */
  readonly #runOffUnsaved = new Set<string>();
  /** Paired phones last seen on another protocol, by grant: until one opens on this one. */
  readonly #protocols = new Map<string, number>();
  readonly #wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  readonly #unrevoke: () => void;
  #conn = 0;
  #closed = false;

  constructor(options: LinkOptions) {
    this.#options = options;
    this.#unrevoke = options.grants.onRevoke(() => {
      void this.#settle();
    });
  }

  /** Listens when a phone is paired, as at a start of the service. */
  async start(): Promise<void> {
    if (this.#wanted()) await this.#listen();
  }

  /**
   * Whether phones need the listener: one is paired. A removed phone is told so only while the
   * listener is open for another phone or a code.
   */
  #wanted(): boolean {
    return this.#phones().length > 0;
  }

  get port(): number | undefined {
    return this.#port;
  }

  #date(): Date {
    return new Date(this.#options.now());
  }

  #phones(): Grant[] {
    const now = this.#date();
    return this.#options.grants.list("device").filter((g) => isLive(g, now));
  }

  #spaceOf(ref: unknown): { id: string; name: string | undefined } {
    if (typeof ref !== "string" || ref === "" || ref.length > 200) {
      throw new AppError({ code: "invalid_input", message: "Expected a space." });
    }
    const found = findSpace(
      this.#options.ops.spaces().filter((s) => s.id !== undefined && s.reader !== undefined),
      ref,
    );
    if (found === undefined || isAmbiguity(found)) {
      throw new AppError({ code: "space_unavailable", message: "This space is not open here." });
    }
    return { id: found.id ?? "", name: found.name };
  }

  // -------------------------------------------------------------------------------------------
  // The page's Settings > Phones

  /** The paired phones, and what became of the code `ticket` when one is named. */
  view(input: Record<string, unknown>): { phones: PhoneView[]; pairing?: PairingState } {
    const names = new Map(this.#options.ops.spaces().map((s) => [s.id, s.name]));
    const unsaved = [...this.#unsaved].flatMap((id) => this.#options.grants.get(id) ?? []);
    const phones = [...this.#phones(), ...unsaved].map((g): PhoneView => ({
      id: g.grant_id,
      name: typeof g.attrs["name"] === "string" ? g.attrs["name"] : "",
      platform: typeof g.attrs["platform"] === "string" ? g.attrs["platform"] : "",
      space: g.spaces[0] ?? "",
      space_name: names.get(g.spaces[0]) ?? null,
      paired_at: g.created_at,
      last_used_at: g.last_used_at,
      run: this.#runs(g),
      update: ((theirs) =>
        theirs === undefined ? null : theirs < LINK_PROTOCOL ? "phone" : "computer")(
        this.#protocols.get(g.grant_id),
      ),
      unsaved:
        g.revoked_at !== null ? "remove" : this.#runOffUnsaved.has(g.grant_id) ? "run_off" : null,
    }));
    const ticket = input["ticket"];
    if (typeof ticket !== "string") return { phones };
    return { phones, pairing: this.#pairingState(ticket) };
  }

  #pairingState(ticket: string): PairingState {
    const found = this.#tickets.get(ticket);
    if (found?.phone !== undefined) return { state: "paired", phone: found.phone };
    if (found === undefined || found.ended === true || found.expires <= this.#options.now()) {
      return { state: "ended" };
    }
    return { state: "waiting", expires_at: new Date(found.expires).toISOString() };
  }

  /**
   * A new code for the space `space`, as the QR code's text, with the ticket the page follows it
   * by; or, with `{end: ticket}`, the end of that code, when its dialog closes.
   */
  async pair(input: Record<string, unknown>): Promise<unknown> {
    const end = input["end"];
    if (typeof end === "string") {
      const ticket = this.#tickets.get(end);
      if (ticket !== undefined) ticket.ended = true;
      this.#codes.drop((t) => t === end);
      await this.#settle();
      return { ended: true };
    }
    const space = this.#spaceOf(input["space"]);
    await this.#listen();
    const home = this.#home;
    if (home === undefined || this.#port === undefined) {
      throw new AppError({
        code: "service_unavailable",
        message: "This computer cannot listen for phones now.",
        data: { reason: "link_unavailable", retryable: true },
      });
    }
    const now = this.#options.now();
    for (const [id, t] of this.#tickets) {
      if (t.expires <= now || t.ended === true) this.#tickets.delete(id);
    }
    const ticket = randomBytes(16).toString("base64url");
    const code = this.#codes.mint(ticket, now);
    this.#tickets.set(ticket, { space: space.id, expires: now + PAIRING_MS });
    const port = this.#port;
    const addresses = (this.#options.addresses ?? privateAddresses)().map(
      (a) => `${a}:${String(port)}`,
    );
    const payload: Pairing = {
      v: LINK_PROTOCOL,
      addrs: addresses,
      pin: home.pin,
      space: { id: space.id, name: space.name ?? "" },
      code,
    };
    const timer = setTimeout(() => {
      void this.#settle();
    }, PAIRING_MS + 1000);
    timer.unref();
    return {
      code: `${PAIRING_PREFIX}${JSON.stringify(payload)}`,
      ticket,
      expires_at: new Date(now + PAIRING_MS).toISOString(),
      addresses: addresses.length,
    };
  }

  /**
   * Run switched on or off for one phone, answered once it is saved. Off holds at once, also
   * when the save fails; on holds only once saved, so a restart never brings back a Run that
   * the person was told is off, nor one they were not told is on.
   */
  async rights(input: Record<string, unknown>): Promise<{ run: boolean }> {
    const grant = this.#phone(input["phone"]);
    const run = input["run"];
    if (typeof run !== "boolean") {
      throw new AppError({ code: "invalid_input", message: "Expected run: true or false." });
    }
    const grants = this.#options.grants;
    const id = grant.grant_id;
    // Run on counts only once it is saved: until then the phone still has Run off.
    if (run) this.#runPending.add(id);
    grants.setScopes(id, run ? [...EDIT_SCOPES, RUN_SCOPE] : [...EDIT_SCOPES]);
    try {
      await grants.flush();
    } catch {
      if (run) grants.setScopes(id, [...EDIT_SCOPES]);
      else this.#runOffUnsaved.add(id);
      throw notSaved(run ? "Run stays off for this phone." : "Run is off for this phone now.");
    } finally {
      this.#runPending.delete(id);
    }
    // A save of either kind carries the scopes as they are now, so an earlier Run off is saved.
    this.#runOffUnsaved.delete(id);
    return { run };
  }

  /** Whether the phone may start and stop runs: its switch is on, and saved. */
  #runs(grant: Grant): boolean {
    return grant.scopes.includes(RUN_SCOPE) && !this.#runPending.has(grant.grant_id);
  }

  /** How a phone names who wrote something in `space`: the person, an import, an app's name. */
  #authors(space: string) {
    let instances: readonly { readonly key: string; readonly app: string }[] = [];
    try {
      instances = this.#options.launches.instances(space);
    } catch {
      // No instance known: every agent is named `agent`.
    }
    return authorsFrom(instances);
  }

  /**
   * Remove: the phone's access ends now and its open connection closes; the answer comes once
   * that is saved. A save that failed is said, and Remove again saves it.
   */
  async remove(input: Record<string, unknown>): Promise<{ removed: true }> {
    const id = input["phone"];
    const grant = typeof id === "string" ? this.#options.grants.get(id) : undefined;
    if (grant === undefined || grant.kind !== "device") {
      throw new AppError({ code: "not_found", message: "No paired phone has this ID." });
    }
    if (grant.revoked_at === null) this.#options.grants.revoke(grant.grant_id, this.#date());
    try {
      await this.#options.grants.flush();
    } catch {
      this.#unsaved.add(grant.grant_id);
      throw notSaved("The phone has no access now.");
    }
    this.#unsaved.delete(grant.grant_id);
    return { removed: true };
  }

  #phone(id: unknown): Grant {
    const grant = typeof id === "string" ? this.#options.grants.get(id) : undefined;
    if (grant === undefined || grant.kind !== "device" || !isLive(grant, this.#date())) {
      throw new AppError({ code: "not_found", message: "No paired phone has this ID." });
    }
    return grant;
  }

  // -------------------------------------------------------------------------------------------
  // The listener

  /** Stops listening once no phone is paired and no code waits. Closes a removed phone's socket. */
  async #settle(): Promise<void> {
    for (const [ws, grant] of this.#sockets) {
      const row = this.#options.grants.get(grant);
      if (row === undefined || !isLive(row, this.#date())) ws.terminate();
    }
    const now = this.#options.now();
    const waiting = [...this.#tickets.values()].some(
      (t) => t.phone === undefined && t.ended !== true && t.expires > now,
    );
    if (!waiting && !this.#wanted()) await this.#stop();
  }

  async #listen(): Promise<void> {
    if (this.#closed) return;
    if (this.#server !== undefined) return;
    this.#starting ??= this.#bind().finally(() => {
      this.#starting = undefined;
    });
    await this.#starting;
  }

  async #bind(): Promise<void> {
    const home = (this.#home ??= loadOrCreateHome(this.#options.stateDir));
    const server = createServer({
      key: home.key,
      cert: home.cert,
      requestCert: true,
      rejectUnauthorized: false,
      minVersion: "TLSv1.3",
    });
    const allowed = this.#options.peerAllowed ?? isPrivateAddress;
    server.on("connection", (socket: Socket) => {
      if (!allowed(socket.remoteAddress ?? "")) {
        this.#options.log({ ev: "http.link_refused", reason: "peer" });
        socket.destroy();
      }
    });
    server.on("tlsClientError", (_error, socket) => {
      socket.destroy();
    });
    server.on("request", (req) => {
      this.#options.log({ ev: "http.link_refused", reason: "request" });
      req.socket.destroy();
    });
    server.on("upgrade", (req, socket: TLSSocket, head: Buffer) => {
      const pin = this.#peerPin(socket);
      if (req.method !== "GET" || req.url !== LINK_PATH || pin === undefined) {
        this.#options.log({
          ev: "http.link_refused",
          reason: pin === undefined ? "certificate" : "request",
        });
        socket.destroy();
        return;
      }
      this.#wss.handleUpgrade(req, socket, head, (ws) => {
        this.#session(ws, pin);
      });
    });
    const ports = this.#options.ports ?? [
      ...(home.port === undefined ? [] : [home.port]),
      LINK_PORT,
      0,
    ];
    for (const port of ports) {
      const bound = await new Promise<boolean>((resolve, reject) => {
        const failed = (error: NodeJS.ErrnoException) => {
          server.off("listening", done);
          if (error.code === "EADDRINUSE" || error.code === "EACCES") resolve(false);
          else reject(error);
        };
        const done = () => {
          server.off("error", failed);
          resolve(true);
        };
        server.once("error", failed);
        server.once("listening", done);
        server.listen({ host: this.#options.host ?? "0.0.0.0", port, exclusive: true });
      }).catch(() => false);
      if (!bound) continue;
      const address = server.address();
      this.#port = typeof address === "object" && address !== null ? address.port : port;
      this.#server = server;
      if (this.#options.ports === undefined) {
        try {
          this.#home = keepPort(this.#options.stateDir, home, this.#port);
        } catch {
          // The port is kept from the next start that can write it.
        }
      }
      this.#options.log({ ev: "http.link_listen", outcome: "listening" });
      return;
    }
    this.#options.log({ ev: "http.link_listen", outcome: "failed" });
  }

  #peerPin(socket: TLSSocket): string | undefined {
    try {
      const cert = socket.getPeerX509Certificate();
      return cert === undefined ? undefined : certPin(cert.raw);
    } catch {
      return undefined;
    }
  }

  async #stop(): Promise<void> {
    const server = this.#server;
    if (server === undefined) return;
    this.#server = undefined;
    this.#port = undefined;
    for (const ws of this.#sockets.keys()) ws.terminate();
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    this.#options.log({ ev: "http.link_listen", outcome: "stopped" });
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#unrevoke();
    await this.#starting?.catch(() => undefined);
    await this.#stop();
  }

  // -------------------------------------------------------------------------------------------
  // A phone's connection

  /** Waits for the phone's `open`, then serves it or closes it. */
  #session(ws: WebSocket, pin: string): void {
    this.#conn += 1;
    const conn = this.#conn;
    const silent = () => {
      const timer = setTimeout(() => {
        ws.terminate();
      }, this.#options.refuseMs ?? 200);
      timer.unref();
    };
    const timer = setTimeout(() => {
      ws.terminate();
    }, 10_000);
    timer.unref();
    ws.on("error", () => undefined);
    ws.once("message", (data, binary) => {
      clearTimeout(timer);
      void this.#open(ws, pin, conn, data, binary).then((outcome) => {
        if (outcome === "refused") silent();
      });
    });
  }

  async #open(
    ws: WebSocket,
    pin: string,
    conn: number,
    data: unknown,
    binary: boolean,
  ): Promise<"served" | "refused" | "removed" | "update"> {
    let message: unknown;
    try {
      if (binary) throw new Error("binary");
      message = JSON.parse(Buffer.from(data as Buffer).toString("utf8")) as unknown;
    } catch {
      this.#options.log({ ev: "http.link_refused", reason: "request" });
      return "refused";
    }
    if (!isRecord(message) || message["type"] !== "open") {
      this.#options.log({ ev: "http.link_refused", reason: "request" });
      return "refused";
    }
    const space = message["space"];
    if (typeof space !== "string" || space.length > 200) return "refused";
    const now = this.#date();
    const rows = this.#options.grants
      .list("device")
      .filter((g) => g.attrs["key"] === pin && g.spaces[0] === space);
    let grant = rows.find((g) => isLive(g, now));
    const protocol = message["protocol"];
    if (protocol !== LINK_PROTOCOL) {
      // Only the phone paired for this space by this key learns the protocol, as its hello would
      // tell it; anyone else meets the silence of any refusal.
      if (grant === undefined || !Number.isSafeInteger(protocol) || ws.readyState !== ws.OPEN) {
        this.#options.log({ ev: "http.link_refused", reason: "request" });
        return "refused";
      }
      this.#protocols.set(grant.grant_id, protocol as number);
      this.#options.log({ ev: "http.link_refused", reason: "protocol" });
      ws.send(JSON.stringify({ type: "update", protocol: LINK_PROTOCOL }), () => {
        ws.close(4426, "update");
      });
      return "update";
    }
    const pair = message["pair"];
    if (isRecord(pair)) {
      const ticketId = this.#codes.take(pair["code"], this.#options.now());
      const ticket = ticketId === undefined ? undefined : this.#tickets.get(ticketId);
      if (ticketId === undefined || ticket === undefined || ticket.space !== space) {
        this.#options.log({ ev: "http.link_refused", reason: "code" });
        return "refused";
      }
      if (grant === undefined) {
        grant = this.#options.grants.create(
          {
            kind: "device",
            principal: "user",
            spaces: [space],
            scopes: [...EDIT_SCOPES],
            attrs: {
              key: pin,
              name: shortText(pair["name"], 80) ?? "Phone",
              platform: shortText(pair["platform"], 20) ?? "",
            },
          },
          now,
        ).grant;
        try {
          await this.#options.grants.flush();
        } catch {
          this.#options.grants.revoke(grant.grant_id, now);
          this.#options.log({ ev: "http.grants_failed", stage: "write" });
          return "refused";
        }
      }
      ticket.phone = grant.grant_id;
      this.#options.log({ ev: "http.link_paired" });
    }
    if (grant === undefined) {
      if (rows.length > 0 && ws.readyState === ws.OPEN) {
        // A phone that proved the key of a removed grant is told, so it clears what it read.
        this.#options.log({ ev: "http.link_refused", reason: "removed" });
        ws.send(JSON.stringify({ type: "removed" }), () => {
          ws.close(4403, "removed");
        });
        return "removed";
      }
      this.#options.log({ ev: "http.link_refused", reason: "not_paired" });
      return "refused";
    }
    if (ws.readyState !== ws.OPEN) return "refused";
    this.#options.grants.touch(grant.grant_id, now);
    const grantId = grant.grant_id;
    this.#protocols.delete(grantId);
    this.#sockets.set(ws, grantId);
    ws.once("close", () => {
      this.#sockets.delete(ws);
    });
    const name = this.#options.ops.spaces().find((s) => s.id === space)?.name ?? "";
    this.#options.feed.attach(ws, grantId, conn, {
      space,
      link: {
        protocol: LINK_PROTOCOL,
        space: { id: space, name },
        phone: grantId,
        run: this.#runs(grant),
      },
      call: (call, reply) => {
        void this.#call(grantId, pin, call).then((answer) => reply(answer).catch(() => undefined));
      },
      snapshot: (snapshot, copy, reason) =>
        phoneSnapshot(snapshot, copy, this.#authors(space), reason),
      batch: (batch) => phoneBatch(batch, this.#authors(space)),
    });
    return "served";
  }

  /** One call of a phone, answered with its status and body as the page's API gives them. */
  async #call(
    grantId: string,
    pin: string,
    message: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const id = message["id"];
    const validId =
      (typeof id === "string" && id.length > 0 && id.length <= 128) ||
      (typeof id === "number" && Number.isSafeInteger(id));
    const reply = (status: number, body: unknown) => ({
      type: "reply",
      id: validId ? id : null,
      status,
      body,
    });
    // Every error a phone is told goes through one filter (allowed.ts phoneError).
    const failed = (error: unknown) => {
      const body = phoneError(error);
      return reply(ERROR_CODES[body.code].http, { error: body });
    };
    try {
      const path = message["path"];
      const body = message["body"] ?? {};
      const copy = message["copy"];
      if (!validId || typeof path !== "string" || !isRecord(body)) {
        throw phoneRefusal("invalid_input", "A call needs an ID, a path and a body.");
      }
      if (copy !== undefined && (typeof copy !== "string" || !/^[0-9a-f]{24}$/u.test(copy))) {
        throw phoneRefusal("invalid_input", "A copy is 24 hex characters.");
      }
      const grant = this.#options.grants.get(grantId);
      if (grant === undefined || !isLive(grant, this.#date())) {
        throw forbidden("This phone is no longer paired.", "phone_removed");
      }
      this.#options.grants.touch(grantId, this.#date());
      const space = grant.spaces[0] ?? "";
      // Run counts only once its switch is saved.
      const scopes = this.#runs(grant) ? grant.scopes : grant.scopes.filter((s) => s !== RUN_SCOPE);
      const result = await this.#route(path, body, space, scopes, grantId, pin, copy);
      return reply(200, { result });
    } catch (error) {
      return failed(error);
    } finally {
      this.#options.feed.poke();
    }
  }

  /**
   * A call from the phone's list (allowed.ts), with the fields it may send, in the grant's space,
   * answered with the fields it may see. Anything else is refused before a handler reads it.
   */
  async #route(
    path: string,
    body: Record<string, unknown>,
    space: string,
    scopes: readonly string[],
    grantId: string,
    pin: string,
    copy: string | undefined,
  ): Promise<unknown> {
    const allowed = PHONE_CALLS[path];
    if (allowed === undefined) {
      throw forbidden(
        `A phone cannot do this. Use ${PRODUCT_NAME} on the computer.`,
        "phone_rights",
      );
    }
    const field =
      Object.keys(body).find((key) => !allowed.input.includes(key)) ?? allowed.check?.(body);
    if (field !== undefined) {
      throw phoneRefusal(
        "forbidden",
        `A phone cannot send this. Use ${PRODUCT_NAME} on the computer.`,
        { rule: "phone_field", field },
      );
    }
    if (allowed.right === "run" && !scopes.includes(RUN_SCOPE)) {
      throw forbidden(
        "Run is off for this phone. It can be switched on in Settings > Phones on the computer.",
        "phone_run",
      );
    }
    if (!EDIT_SCOPES.every((s) => scopes.includes(s))) {
      throw forbidden(
        `A phone cannot do this. Use ${PRODUCT_NAME} on the computer.`,
        "phone_rights",
      );
    }
    // The granted space by its ID alone: a space of another ID is never found by its name.
    const reader = copyOf(this.#options.ops.spaces(), space)?.reader;
    if (reader === undefined) {
      throw phoneRefusal(
        "space_unavailable",
        "The space this phone was paired for is not open on the computer now.",
      );
    }
    if (ACTS_ON.has(path) && (await namesRoutine(reader, body))) {
      throw forbidden(
        `A phone does not run, check off, change or write on a routine. Use ${PRODUCT_NAME} on the computer.`,
        "phone_routine",
      );
    }
    const { launches } = this.#options;
    let result: unknown;
    if (path === "/api/v1/launch/runs") result = { runs: await launches.runs(space, body, copy) };
    else if (path === "/api/v1/launch/run") result = { run: await launches.run(space, body, copy) };
    else if (path === "/api/v1/launch/stop")
      result = { run: await launches.stop(space, body, copy) };
    else {
      try {
        result = await opCall(
          this.#options.ops,
          {
            class: "ui",
            env: {},
            grant: grantId,
            ...(copy === undefined ? {} : { copy }),
            principal: {
              audience: "user",
              actorKind: "human",
              label: "user",
              scope: `device:${pin}`,
              origin: "ui",
            },
          },
          { op: path.slice("/api/v1/op/".length), input: body, space },
        );
      } catch (error) {
        // A note on a task in the Trash, or a step under one: the next step, in the link's words.
        const next = IN_TRASH[path];
        if (
          next !== undefined &&
          error instanceof AppError &&
          error.data["reason"] === "in_trash"
        ) {
          throw phoneRefusal(error.code, next, { rule: "phone_trash" });
        }
        // A check-off of a task with open steps: how many, and where it is decided.
        if (
          path === "/api/v1/op/task.finish" &&
          error instanceof AppError &&
          error.data["cause"] === "OPEN_SUBTASKS"
        ) {
          const open = error.data["subtasks"];
          throw phoneRefusal(error.code, stillOpen(Array.isArray(open) ? open.length : 1), {
            rule: "phone_steps",
          });
        }
        // A search refused for the person's own words says what was wrong with them: such a
        // message is about the words alone. Its hint is for agents and stays here.
        if (path === "/api/v1/op/task.search" && error instanceof AppError && aboutWords(error)) {
          throw phoneRefusal(error.code, error.message, { rule: "phone_search", field: "q" });
        }
        throw error;
      }
    }
    return project(result, allowed.output, this.#authors(space));
  }
}

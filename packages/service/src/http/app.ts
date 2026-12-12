// The listener's requests: every request passes checks.ts first, then its route.
// No route, file or error is served without those checks, and every response carries the security
// headers (csp.ts). Tokens, codes, tickets, bodies and paths never reach the log or an error body.
//
// Routes:
//   GET  /, /index.html, /s/…  the shell, with a fresh style nonce in its CSP and meta tag
//   GET  /assets/<file>         the shell's hashed files (immutable)
//   GET  /healthz               `ok`
//   GET  /.well-known/ttasks     `{"app":"ttasks","protocol":1}`
//   POST /api/v1/auth/probe     the listener's HMAC proof for `ttasks open` (60 per minute)
//   POST /api/v1/auth/redeem    a fragment code for a token (10 per minute)
//   POST /api/v1/ws-ticket      a 30 s single-use ticket for the feed
//   GET  /api/v1/ws?ticket=…    the change feed (ws.ts)
//   POST /api/v1/op/<entry>     one registry entry with a UI face, on the request path of the CLI
//                               (Open and Copy are `launch.open`)
//   POST /api/v1/launch/…       the agent apps busy here, a task's launch receipts, Run, a
//                               task's runs and Stop, and its folder shown in this computer's
//                               file manager, and T3 Code's Start, Pair and Open in T3 (launches.ts)
//   POST /api/v1/space/list     this machine's spaces, those closed here, and its default space
//   POST /api/v1/space/default  Make default: machine.toml's `[service] default_space`
//   POST /api/v1/space/files    Settings: where a space's readable files are, and when written
//   POST /api/v1/space/refresh  Settings: the readable files refreshed (`ttasks view rebuild`)
//   POST /api/v1/space/again    Try again, or Try the upgrade again, of a space not open
//   POST /api/v1/space/recover  Recover a space a crash left with an unfinished change
//   POST /api/v1/space/restore_offer, /restore  A damaged space: the backup Restore takes, then it
//   POST /api/v1/space/close    Close a space (`ttasks space close`): its folder stays as it is
//   POST /api/v1/space/forget   Forget a space that is not open (`ttasks space forget`): no file is touched
//   POST /api/v1/space/backup   Back up a space that is open now (`ttasks space backup`)
//   POST /api/v1/machine/pref    Settings: set or reset a machine preference of the page's
//   POST /api/v1/machine/terminal  Settings: Open's terminal, and with `app` the choice of one
//   POST /api/v1/machine/folders   the folder chooser: the folders in a folder here, by name
//   POST /api/v1/machine/folder_make  the folder chooser's new folder
//   POST /api/v1/machine/project_folder  a project's folder here, and the machines with one
//   POST /api/v1/machine/backups   Settings > Backups: the backups folders (backups_read one
//                                folder's backups, backups_folder a change, backups_delete,
//                                backups_show a folder in the file manager)
//   POST /api/v1/files/upload    a file's bytes into the space's store, before the write that
//                                attaches it (files.ts)
//   POST /api/v1/files/read      a file's bytes, typed as a picture or plain bytes, which the page
//                                shows from a blob: address
//
// A connection counts as unauthenticated until a request on it presents a live token (or its
// upgrade a live ticket); then it counts against that token, and a revocation of the token closes
// it at once.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { Duplex } from "node:stream";
import { basename, join, resolve } from "node:path";
import {
  httpHeader,
  PRODUCT_ID,
  PRODUCT_NAME,
  SHIPPED_FOLDERS,
  SPACES_FOLDER,
} from "@ttasks/brand";
import { httpRoutes } from "@ttasks/contracts/generated/http-routes.ts";
import type { AboutView } from "@ttasks/contracts/about";
import {
  ERROR_CODES,
  AppError,
  findEntry,
  type ErrorBody,
  type ErrorCode,
  type PreferenceRead,
} from "@ttasks/contracts";
import { hasControl } from "@ttasks/launch";
import { WebSocketServer } from "ws";
import { shownPath } from "../hub/paths.ts";
import { errorCode, errorType } from "../hub/crash.ts";
import { standardSpace } from "../hub/standard-space.ts";
import { copyOf } from "../ops/copies.ts";
import { opCall, type OpsHost } from "../ops/index.ts";
import { isLive, type Grant, type GrantStore } from "../local/index.ts";
import {
  CODE_MS,
  OneTimeSecrets,
  PROBE_NONCE,
  PROBE_PER_MINUTE,
  probeProof,
  RateLimit,
  TICKET_MS,
} from "./auth.ts";
import {
  bearerOf,
  checkRequest,
  FILES_PREFIX,
  LAUNCH_PREFIX,
  MACHINE_PREFIX,
  OP_PREFIX,
  SPACE_PREFIX,
  repeatedHeader,
  type RouteTable,
} from "./checks.ts";
import { newNonce, securityHeaders, type CachePolicy } from "./csp.ts";
import { methodWord, type HttpClass, type HttpLog, type Refusal, type Route } from "./events.ts";
import type { Visibility } from "./feed.ts";
import type { RedeemCheck } from "./holders.ts";
import { overFileLimit, readFileBytes, uploadFile } from "./files.ts";
import { UiLaunches, type UiLaunchPort, type UiRunPort } from "./launches.ts";
import type { HttpLimits } from "./limits.ts";
import { shellFor, type UiBundle } from "./page.ts";
import type { StartHttpTimer } from "./timers.ts";
import type { AgentsThread } from "@ttasks/contracts/monitor";
import { MonitorPace, type HeldSession, type Monitor } from "../monitor/index.ts";
import { FeedHub, WS_CLOSE } from "./ws.ts";

/** The protocol `/.well-known/ttasks` names. */
const WELL_KNOWN = { app: PRODUCT_ID, protocol: 1 } as const;

/** The header that names the tab's space on an API call: every call names its space. */
export const SPACE_HEADER = httpHeader("space");
/** The header that names the UI's build, for the build check. */
export const BUILD_HEADER = httpHeader("build");
/**
 * The header that names the copy of its space a tab loaded (the feed's `space.copy`): a call is
 * refused when the space is served from another copy now (ops/copies.ts copyGone).
 */
export const COPY_HEADER = httpHeader("copy");

/** A copy as the feed names it (hub/spaces.ts copyToken). */
const COPY = /^[0-9a-f]{24}$/u;

/** A grant store whose writes can be awaited (grants.ts). The in-memory store needs none. */
type AppGrants = GrantStore & { flush?(): Promise<void> };

export interface AppOptions {
  readonly key: Uint8Array;
  readonly instance: string;
  readonly build: { readonly version: string; readonly build: string };
  readonly grants: AppGrants;
  readonly ops: OpsHost;
  readonly ui: UiBundle;
  readonly log: HttpLog;
  readonly limits: HttpLimits;
  readonly now: () => number;
  readonly timers: StartHttpTimer;
  readonly redeemCheck: RedeemCheck;
  readonly visible?: Visibility;
  /** The installed version when it is not the one this service runs (ws.ts FeedOptions). */
  readonly installed?: () => string | undefined;
  /** The hub's launch service, for the page's tiles (launches.ts). None: no tile, Copy only. */
  readonly launch?: UiLaunchPort;
  /** The service's background runs, for the page's Run (launches.ts). None: no Run. */
  readonly runs?: UiRunPort;
  /** The machine's default space (hub/default-space.ts). None: the page cannot change it. */
  readonly defaults?: UiDefaultSpace;
  /** This machine's settings (hub/machine-settings.ts). None: Settings changes nothing here. */
  readonly machine?: UiMachine;
  /** New space and Open folder (hub/page-spaces.ts). None: the page makes no space. */
  readonly spaces?: UiSpaces;
  /** This machine's agent apps (hub/agent-apps.ts). None: the page shows none. */
  readonly apps?: UiApps;
  /** The folder chooser (hub/page-folders.ts). None: the page types folders only. */
  readonly folders?: UiFolders;
  /** The paired phones (link/service.ts), for Settings > Phones. None: no phone pairs. */
  readonly phones?: () => UiPhones | undefined;
  /** The update from inside the app (hub/updates.ts), for Settings > About. None: no offer. */
  readonly updates?: UiUpdates;
  /** Settings > Backups (hub/backups.ts). None: the page cannot change backups. */
  readonly backups?: UiBackups;
  /** What Settings > About says of this computer (hub/about.ts). None: About shows the page's own. */
  readonly about?: () => Promise<AboutView>;
  /** The Agent Monitor, asked at the pace of the tabs that show an Agents page. None: no part. */
  readonly monitor?: Pick<Monitor, "ask" | "recheck" | "status">;
  /** The agent sessions TTasks holds, which link the monitor's agents to tasks. Default: none. */
  readonly held?: () => Promise<readonly HeldSession[]>;
  /** The tasks' T3 Code threads, which the Agents page shows with their tasks. Default: none. */
  readonly threads?: () => Promise<readonly AgentsThread[]>;
  /** How long a running agent must be missed before it is not seen. Default: UNSEEN_MS. */
  readonly unseenMs?: number;
  /** A steady clock in ms, for the monitor's pace and ages. Default: performance.now(). */
  readonly steady?: () => number;
}

/** The folder chooser's calls; `space` is the tab's, when it names one. */
export interface UiFolders {
  readonly list: (input: Record<string, unknown>, space?: string) => Promise<unknown>;
  readonly make: (input: Record<string, unknown>) => Promise<unknown>;
  readonly project: (input: Record<string, unknown>, space?: string) => Promise<unknown>;
}

/** Settings > About's updates: the status, Check again, the switch and Update (hub/updates.ts). */
export interface UiUpdates {
  status(): unknown;
  checkNow(): Promise<void>;
  setCheck(on: unknown): unknown;
  update(wait: unknown): Promise<unknown>;
}

/** Settings > Backups: the folders, one folder's backups, a change, a delete (hub/backups.ts). */
export interface UiBackups {
  view(): unknown;
  read(input: Record<string, unknown>): Promise<unknown>;
  change(input: Record<string, unknown>): Promise<unknown>;
  remove(input: Record<string, unknown>): Promise<unknown>;
  show(input: Record<string, unknown>): Promise<unknown>;
}

/** Settings > Phones: the paired phones, a pairing code, the Run switch, Remove. */
interface UiPhones {
  view(input: Record<string, unknown>): unknown;
  pair(input: Record<string, unknown>): Promise<unknown>;
  rights(input: Record<string, unknown>): Promise<unknown>;
  remove(input: Record<string, unknown>): Promise<unknown>;
}

/** A page's call into one of the hub's verbs: the UI's sign-in is the person. */
type UiVerb = (input: Record<string, unknown>) => Promise<unknown>;

/**
 * New space and Open folder: a name's proposal, a new space, a space folder served. Settings: a
 * space's readable files, and their refresh.
 */
export interface UiSpaces {
  readonly propose: UiVerb;
  readonly create: UiVerb;
  readonly open: UiVerb;
  /** The spaces in the folder new spaces go to that this machine does not list. */
  readonly found: UiVerb;
  readonly files: UiVerb;
  readonly refresh: UiVerb;
  /** Use it on this computer: the copy the tab shows, made this machine's (`space/claim`). */
  readonly claim: UiVerb;
  /** Try again, or Try the upgrade again: `space/open` of the folder the page shows. */
  readonly again: UiVerb;
  /** Recover: `space/recover` of the folder the page shows. */
  readonly recover: UiVerb;
  /** Restore of a damaged space: the backup it would take, then that backup in place. */
  readonly restoreOffer: UiVerb;
  readonly restore: UiVerb;
  /** Close: `space/close` of the copy the page shows. */
  readonly close: UiVerb;
  /** Forget: `space/forget` of an entry the page shows not open. */
  readonly forget: UiVerb;
  /** Back up now: `space/backup` of the copy of a space that is open. */
  readonly backup: UiVerb;
  /** The tutorial: its space opened, or made and filled. */
  readonly tutorial: UiVerb;
}

/** This machine's agent apps: what was found and each switch, and the switches turned over. */
export interface UiApps {
  readonly view: UiVerb;
  readonly apply: UiVerb;
}

/**
 * This machine's settings as the page reads and changes them: the theme and the single-letter
 * keys, which every tab's feed carries, and the terminal Open uses.
 */
export interface UiMachine {
  preferences(): readonly PreferenceRead[];
  theme(): string;
  setPreference(key: unknown, value: unknown): Promise<PreferenceRead>;
  terminal(): Promise<unknown>;
  setTerminal(app: unknown): Promise<unknown>;
  onChange(listener: () => void): () => void;
}

/** The machine's default space, as Make default reads and changes it. */
export interface UiDefaultSpace {
  get(): string | undefined;
  make(wanted: unknown, source: "ui"): Promise<{ default: string }>;
}

/** A fixed refusal: its status, registry code and sentence. No value of the request is in it. */
const REFUSAL_BODY: Readonly<Record<Refusal, { code: ErrorCode; message: string; hint?: string }>> =
  {
    host: { code: "forbidden", message: `This address is not ${PRODUCT_NAME}'s.` },
    options: { code: "forbidden", message: `${PRODUCT_NAME} does not answer other sites.` },
    content_type: { code: "invalid_input", message: `${PRODUCT_NAME}'s API takes JSON only.` },
    fetch_site: { code: "forbidden", message: `${PRODUCT_NAME} does not answer other sites.` },
    origin: { code: "forbidden", message: `${PRODUCT_NAME} does not answer other sites.` },
    method: { code: "invalid_input", message: "This address does not take that method." },
    token: {
      code: "forbidden",
      message: `Run ${PRODUCT_ID} open to sign in this browser.`,
      hint: `${PRODUCT_ID} open`,
    },
    not_found: { code: "not_found", message: "Nothing is here." },
    upgrade: { code: "invalid_input", message: "This address is a WebSocket." },
    ticket: { code: "forbidden", message: "The feed's ticket was used or expired." },
    too_large: { code: "too_large", message: "The request is larger than 1 MiB." },
    bad_json: { code: "invalid_input", message: "The body is not a JSON object." },
    rate: { code: "service_unavailable", message: "Too many requests. Try again in a minute." },
    build: {
      code: "service_unavailable",
      message: `${PRODUCT_NAME} was updated. Reload the page.`,
      hint: "Reload the page.",
    },
    code: {
      code: "forbidden",
      message: `This sign-in link was used or expired. Run ${PRODUCT_ID} open again.`,
      hint: `${PRODUCT_ID} open`,
    },
    peer: { code: "forbidden", message: "Another user account cannot sign in here." },
    capacity: { code: "service_unavailable", message: `${PRODUCT_NAME} has too many connections.` },
    blocked: { code: "service_unavailable", message: `${PRODUCT_NAME} serves no UI here now.` },
    timeout: { code: "service_unavailable", message: "The request took too long." },
    version: { code: "invalid_input", message: `${PRODUCT_NAME} speaks HTTP/1.1 only.` },
    repeated: { code: "invalid_input", message: "A header that may come once came twice." },
    expect: { code: "invalid_input", message: "This address meets no such expectation." },
    handshake: { code: "invalid_input", message: "This is not a WebSocket handshake it takes." },
  };

/** RFC 6455's handshake key: 16 random bytes, base64. */
const WS_KEY = /^[+/0-9A-Za-z]{22}==$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A short label for a session's browser: a user-agent label, never the header. */
function agentLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  if (/Edg\//.test(ua)) return "Edge";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return "Browser";
}

class BodyError extends Error {
  readonly reason: "too_large" | "bad_json" | "timeout";
  constructor(reason: "too_large" | "bad_json" | "timeout") {
    super(reason);
    this.reason = reason;
  }
}

/** What the app keeps per accepted socket. */
interface SocketState {
  readonly conn: number;
  grant: string | undefined;
  /** Upgraded to the feed: the feed closes it, with its close frame. */
  ws: boolean;
  /** Has answered a request and waits for the next (a browser's keep-alive). */
  between: boolean;
}

/** The request side of the listener. One app serves the port it is attached to (listener.ts). */
export class HttpApp {
  readonly options: AppOptions;
  readonly feed: FeedHub;
  readonly launches: UiLaunches;
  /** The Agent Monitor's pace, when the service has a monitor. */
  readonly agents: MonitorPace | undefined;
  readonly #codes: OneTimeSecrets<true>;
  readonly #tickets: OneTimeSecrets<string>;
  readonly #redeemRate: RateLimit;
  readonly #probeRate = new RateLimit(PROBE_PER_MINUTE);
  readonly #wss: WebSocketServer;
  readonly #sockets = new Map<Socket, SocketState>();
  readonly #routes: RouteTable;
  readonly #unrevoke: () => void;
  readonly #unmachine: () => void;
  readonly #unmodels: () => void;
  #conn = 0;
  #blocked = false;

  constructor(options: AppOptions) {
    this.options = options;
    this.#codes = new OneTimeSecrets(CODE_MS, options.limits.maxCodes);
    this.#tickets = new OneTimeSecrets(TICKET_MS, options.limits.maxTickets);
    this.#redeemRate = new RateLimit(options.limits.redeemPerMinute);
    this.#wss = new WebSocketServer({
      noServer: true,
      clientTracking: false,
      perMessageDeflate: false,
      maxPayload: options.limits.maxWsMessageBytes,
    });
    // ws's own answers carry the security headers too: the 101, and (with a listener for it) a
    // handshake it refuses, which upgrade() has already checked for, comes back here.
    this.#wss.on("headers", (headers: string[], req: IncomingMessage) => {
      for (const [name, value] of Object.entries(securityHeaders(req.socket.localPort ?? 0))) {
        headers.push(`${name}: ${value}`);
      }
    });
    this.#wss.on("wsClientError", (_error: Error, socket: Duplex, req: IncomingMessage) => {
      this.#refuseUpgrade(socket, req.socket.localPort ?? 0, "ws", 400, "handshake");
    });
    this.launches = new UiLaunches({
      host: options.ops,
      port: options.launch,
      runs: options.runs,
      log: options.log,
      changed: (space) => {
        this.feed.poke(space);
        // A launch or a stop: what the monitor shows next comes from a pass after it.
        this.agents?.nudge();
      },
    });
    this.agents =
      options.monitor === undefined
        ? undefined
        : new MonitorPace({
            monitor: options.monitor,
            timers: options.timers,
            now: options.steady ?? (() => performance.now()),
            platform: options.ops.platform ?? process.platform,
            ...(options.held === undefined ? {} : { held: options.held }),
            ...(options.threads === undefined ? {} : { threads: options.threads }),
            ...(options.unseenMs === undefined ? {} : { unseenMs: options.unseenMs }),
          });
    this.feed = new FeedHub({
      host: options.ops,
      limits: options.limits,
      timers: options.timers,
      log: options.log,
      build: options.build,
      now: options.now,
      // A page's feed lives with its sign-in, a phone's (link/) with its pairing.
      live: (grant) => {
        const row = options.grants.get(grant);
        return row?.kind === "device" ? isLive(row, this.#date()) : this.#live(row) !== undefined;
      },
      instances: (space) => this.launches.instances(space),
      ...(options.machine === undefined
        ? {}
        : { machine: () => options.machine?.preferences() ?? [] }),
      ...(options.visible === undefined ? {} : { visible: options.visible }),
      ...(options.installed === undefined ? {} : { installed: options.installed }),
      ...(this.agents === undefined ? {} : { agents: this.agents }),
      polled: () => {
        options.runs?.askDue?.();
      },
    });
    const ops = new Set<string>(httpRoutes.map((r) => r.entry));
    this.#routes = {
      hasOp: (name) => ops.has(name),
      hasFile: (path) => options.ui.files.has(path),
    };
    this.#unrevoke = options.grants.onRevoke((grantId) => {
      this.#closeGrant(grantId);
    });
    this.#unmachine =
      options.machine?.onChange(() => {
        this.feed.machineChanged();
      }) ?? (() => undefined);
    this.#unmodels =
      options.runs?.onModels?.(() => {
        this.feed.instancesChanged();
      }) ?? (() => undefined);
  }

  // -------------------------------------------------------------------------------------------
  // Connections

  /**
   * A new socket: counted as unauthenticated. Past that cap the oldest unauthenticated connection
   * that waits between requests is closed to make room: the page's files load without a token,
   * and their connections stay open for the next request for up to a minute. Refused (false) past
   * the caps.
   */
  accept(socket: Socket): boolean {
    if (this.#blocked) return false;
    const limits = this.options.limits;
    if (this.#sockets.size >= limits.maxConnections) {
      this.options.log({ ev: "http.capacity", kind: "total" });
      return false;
    }
    const unauthenticated = [...this.#sockets].filter(([, s]) => s.grant === undefined);
    if (unauthenticated.length >= limits.maxUnauthenticated) {
      const waiting = unauthenticated.find(([, s]) => s.between)?.[0];
      if (waiting === undefined) {
        this.options.log({ ev: "http.capacity", kind: "unauthenticated" });
        return false;
      }
      this.#sockets.delete(waiting);
      waiting.destroy();
    }
    this.#conn += 1;
    this.#sockets.set(socket, { conn: this.#conn, grant: undefined, ws: false, between: false });
    socket.once("close", () => {
      this.#sockets.delete(socket);
    });
    return true;
  }

  connOf(socket: Socket): number {
    return this.#sockets.get(socket)?.conn ?? 0;
  }

  /** Whether the socket has proved a token (the idle timer stops for it). */
  authenticated(socket: Socket): boolean {
    return this.#sockets.get(socket)?.grant !== undefined;
  }

  /** Ties a socket to a grant. False when the grant holds its maximum of connections already. */
  #authenticate(socket: Socket, grant: string): boolean {
    const state = this.#sockets.get(socket);
    if (state === undefined) return false;
    if (state.grant === grant) return true;
    let held = 0;
    for (const s of this.#sockets.values()) if (s.grant === grant) held += 1;
    if (held >= this.options.limits.maxPerToken) {
      this.options.log({ ev: "http.capacity", kind: "token" });
      return false;
    }
    state.grant = grant;
    return true;
  }

  /**
   * A revoked grant: its tickets are forgotten, its feeds closed with 4401 (the close frame is
   * sent, and `ws` ends the socket), and its other connections destroyed at once.
   */
  #closeGrant(grant: string): void {
    this.#tickets.drop((g) => g === grant);
    this.feed.closeGrant(grant);
    for (const [socket, state] of this.#sockets) {
      if (state.grant === grant && !state.ws) socket.destroy();
    }
  }

  get connectionCount(): number {
    return this.#sockets.size;
  }

  /** `ttasks open`: a new single-use code. */
  mintCode(): string {
    if (this.#blocked) throw new Error("The UI is blocked");
    return this.#codes.mint(true, this.options.now());
  }

  /**
   * Another user holds or held the port: no UI from now on. Every `ui` row is
   * revoked (which closes its connections), every code and ticket forgotten, every other
   * connection closed. Returns how many rows were revoked.
   */
  block(): number {
    this.#blocked = true;
    this.#codes.clear();
    this.#tickets.clear();
    let revoked = 0;
    for (const grant of this.options.grants.list("ui")) {
      if (grant.revoked_at === null && this.options.grants.revoke(grant.grant_id, this.#date()))
        revoked += 1;
    }
    this.feed.closeAll(WS_CLOSE.revoked, "blocked");
    for (const [socket, state] of this.#sockets) if (!state.ws) socket.destroy();
    return revoked;
  }

  get blocked(): boolean {
    return this.#blocked;
  }

  /** The drain: every feed is told the service stops, every socket closed. */
  closeAll(): void {
    this.agents?.close();
    this.feed.closeAll(WS_CLOSE.shutdown, "shutdown");
    for (const socket of this.#sockets.keys()) socket.destroy();
    this.#unrevoke();
    this.#unmachine();
    this.#unmodels();
  }

  #date(): Date {
    return new Date(this.options.now());
  }

  /** A `ui` row that is neither revoked nor expired now, or undefined. */
  #live(grant: Grant | undefined): Grant | undefined {
    return grant?.kind === "ui" && isLive(grant, this.#date()) ? grant : undefined;
  }

  // -------------------------------------------------------------------------------------------
  // Responses

  #send(
    res: ServerResponse,
    port: number,
    status: number,
    body: string | Buffer,
    type: string,
    options: { nonce?: string; cache?: CachePolicy; close?: boolean } = {},
  ): void {
    if (res.headersSent) return;
    const headers: Record<string, string | number> = {
      ...securityHeaders(port, options),
      "Content-Type": type,
      "Content-Length": Buffer.byteLength(body),
    };
    if (options.close === true) headers["Connection"] = "close";
    res.writeHead(status, headers);
    res.end(body);
  }

  #json(res: ServerResponse, port: number, status: number, value: unknown, close = false): void {
    this.#send(res, port, status, JSON.stringify(value), "application/json; charset=utf-8", {
      close,
    });
  }

  #error(res: ServerResponse, port: number, status: number, body: ErrorBody, close = false): void {
    this.#json(res, port, status, { error: body }, close);
  }

  /**
   * The answer to a request that ended with `error`. A 500 also says why in the log, by the error's
   * class and code only: its message could quote a value.
   */
  #failed(res: ServerResponse, port: number, route: Route, error: unknown): void {
    const body: ErrorBody =
      error instanceof AppError
        ? error.toBody()
        : { code: "internal", message: "The service failed. The details are in its log." };
    const status = ERROR_CODES[body.code].http;
    if (status === 500) {
      // An AppError carries the storage code it was made from as its cause.
      const code = errorCode(error instanceof AppError ? { code: error.data["cause"] } : error);
      this.options.log({
        ev: "http.failed",
        route,
        type: errorType(error),
        ...(code === undefined ? {} : { code }),
      });
    }
    this.#error(res, port, status, body);
  }

  /** A refusal in fixed words; a page of another build also learns the build that runs. */
  #refuse(res: ServerResponse, port: number, route: Route, status: number, reason: Refusal): void {
    const text = REFUSAL_BODY[reason];
    const { version, build } = this.options.build;
    this.options.log({ ev: "http.refused", route, status, reason });
    this.#error(
      res,
      port,
      status,
      {
        code: text.code,
        message: text.message,
        ...(text.hint === undefined ? {} : { hint: text.hint }),
        data: reason === "build" ? { reason, service: { version, build } } : { reason },
      },
      reason === "too_large" || reason === "capacity",
    );
  }

  /**
   * Reads a JSON object body of at most `maxBodyBytes`. A client that waits for `100 Continue`
   * gets it here, after the checks passed and only when the body is wanted.
   */
  #readBody(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown>> {
    const max = this.options.limits.maxBodyBytes;
    const declared = Number(req.headers["content-length"] ?? "0");
    if (Number.isFinite(declared) && declared > max)
      return Promise.reject(new BodyError("too_large"));
    if (headerText(req.headers.expect)?.toLowerCase() === "100-continue") res.writeContinue();
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      const fail = (reason: "too_large" | "bad_json" | "timeout") => {
        if (done) return;
        done = true;
        reject(new BodyError(reason));
      };
      req.on("data", (chunk: Buffer) => {
        if (done) return;
        size += chunk.length;
        if (size > max) {
          fail("too_large");
          return;
        }
        chunks.push(chunk);
      });
      req.on("error", () => {
        fail("timeout");
      });
      req.on("aborted", () => {
        fail("timeout");
      });
      req.on("end", () => {
        if (done) return;
        done = true;
        let value: unknown;
        try {
          value = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
        } catch {
          reject(new BodyError("bad_json"));
          return;
        }
        if (isRecord(value)) resolve(value);
        else reject(new BodyError("bad_json"));
      });
    });
  }

  /** The live `ui` row of a request's bearer token, touched, or undefined. */
  #grantOf(req: IncomingMessage): Grant | undefined {
    const token = bearerOf(req.headers.authorization);
    if (token === undefined) return undefined;
    const now = this.#date();
    const grant = this.options.grants.findByToken(token, now);
    if (grant?.kind !== "ui") return undefined;
    return this.options.grants.touch(grant.grant_id, now);
  }

  #staleBuild(req: IncomingMessage): boolean {
    const header = req.headers[BUILD_HEADER];
    return typeof header === "string" && header !== this.options.build.build;
  }

  // -------------------------------------------------------------------------------------------
  // Requests

  /** One request on `port`. */
  async handle(req: IncomingMessage, res: ServerResponse, port: number): Promise<void> {
    const t0 = this.options.now();
    const url = req.url ?? "";
    const path = url.startsWith("/") ? (url.split("?")[0] ?? "") : url;
    let route: Route = "other";
    let cls: HttpClass = "none";
    let entry: string | undefined;
    const state = this.#sockets.get(req.socket);
    if (state !== undefined) state.between = false;
    res.once("finish", () => {
      if (state !== undefined) state.between = true;
      this.options.log({
        ev: "http.request",
        method: methodWord(req.method),
        route,
        status: res.statusCode,
        ms: Math.max(0, Math.round(this.options.now() - t0)),
        class: cls,
        ...(entry === undefined ? {} : { entry }),
      });
    });
    const verdict = checkRequest(
      port,
      {
        method: req.method ?? "",
        path,
        host: req.headers.host,
        origin: req.headers.origin,
        fetchSite: headerText(req.headers["sec-fetch-site"]),
        contentType: req.headers["content-type"],
        bearer: bearerOf(req.headers.authorization) !== undefined,
        upgrade: false,
        version: req.httpVersion,
        repeated: repeatedHeader(req.rawHeaders),
      },
      this.#routes,
    );
    route = verdict.route;
    if (!verdict.ok) {
      this.#refuse(res, port, route, verdict.status, verdict.reason);
      return;
    }
    if (this.#blocked) {
      this.#refuse(res, port, route, 503, "blocked");
      return;
    }
    // `Expect: 100-continue` is met when the body is read; no other expectation is.
    const expectation = headerText(req.headers.expect)?.toLowerCase();
    if (expectation !== undefined && expectation !== "100-continue") {
      this.#refuse(res, port, route, 417, "expect");
      return;
    }
    try {
      switch (route) {
        case "shell": {
          const nonce = newNonce();
          this.#send(
            res,
            port,
            200,
            shellFor(this.options.ui.index, nonce, this.options.machine?.theme() ?? "system"),
            "text/html; charset=utf-8",
            { nonce },
          );
          return;
        }
        case "asset":
        case "file": {
          const file = this.options.ui.files.get(path);
          if (file === undefined) {
            this.#refuse(res, port, route, 404, "not_found");
            return;
          }
          this.#send(res, port, 200, file.body, file.type, {
            cache: route === "asset" ? "immutable" : "no-store",
          });
          return;
        }
        case "healthz":
          this.#send(res, port, 200, "ok", "text/plain; charset=utf-8");
          return;
        case "well_known":
          this.#json(res, port, 200, WELL_KNOWN);
          return;
        case "probe": {
          if (!this.#probeRate.take(this.options.now())) {
            this.#refuse(res, port, route, 429, "rate");
            return;
          }
          const body = await this.#readBody(req, res);
          const nonce = body["nonce"];
          if (typeof nonce !== "string" || !PROBE_NONCE.test(nonce)) {
            this.#refuse(res, port, route, 400, "bad_json");
            return;
          }
          this.#json(res, port, 200, {
            proof: probeProof(this.options.key, this.options.instance, port, nonce),
          });
          return;
        }
        case "redeem": {
          if (!this.#redeemRate.take(this.options.now())) {
            this.#refuse(res, port, route, 429, "rate");
            return;
          }
          const body = await this.#readBody(req, res);
          const socket = req.socket;
          if (!this.options.redeemCheck(socket.remotePort ?? 0, port)) {
            this.#refuse(res, port, route, 403, "peer");
            return;
          }
          if (this.#codes.take(body["code"], this.options.now()) === undefined) {
            this.#refuse(res, port, route, 401, "code");
            return;
          }
          const { grant, token } = this.options.grants.create(
            {
              kind: "ui",
              principal: "user",
              attrs: { agent: agentLabel(req.headers["user-agent"]) },
            },
            this.#date(),
          );
          try {
            await this.options.grants.flush?.();
          } catch {
            this.options.grants.revoke(grant.grant_id, this.#date());
            this.options.log({ ev: "http.grants_failed", stage: "write" });
            this.#refuse(res, port, route, 503, "capacity");
            return;
          }
          cls = "ui";
          this.#authenticate(req.socket, grant.grant_id);
          this.#json(res, port, 200, { token, session_id: grant.grant_id });
          return;
        }
        case "ws_ticket":
        case "launch":
        case "space":
        case "machine":
        case "files":
        case "op": {
          const grant = this.#grantOf(req);
          if (grant === undefined) {
            this.#refuse(res, port, route, 401, "token");
            return;
          }
          cls = "ui";
          if (!this.#authenticate(req.socket, grant.grant_id)) {
            this.#refuse(res, port, route, 503, "capacity");
            return;
          }
          if (this.#staleBuild(req)) {
            this.#refuse(res, port, route, 409, "build");
            return;
          }
          if (route === "ws_ticket") {
            await this.#readBody(req, res);
            this.#json(res, port, 200, {
              ticket: this.#tickets.mint(grant.grant_id, this.options.now()),
            });
            return;
          }
          const copy = headerText(req.headers[COPY_HEADER]);
          if (copy !== undefined && !COPY.test(copy)) {
            this.#refuse(res, port, route, 400, "bad_json");
            return;
          }
          if (route === "launch") {
            const input = await this.#readBody(req, res);
            const space = headerText(req.headers[SPACE_HEADER]);
            await this.#launch(res, port, path.slice(LAUNCH_PREFIX.length), input, space, copy);
            return;
          }
          if (route === "space") {
            const input = await this.#readBody(req, res);
            await this.#space(res, port, path.slice(SPACE_PREFIX.length), input);
            return;
          }
          if (route === "files") {
            const space = headerText(req.headers[SPACE_HEADER]);
            await this.#files(req, res, port, path.slice(FILES_PREFIX.length), space, copy);
            return;
          }
          if (route === "machine") {
            const input = await this.#readBody(req, res);
            const space = headerText(req.headers[SPACE_HEADER]);
            if (space !== undefined && (space.length > 200 || hasControl(space))) {
              this.#refuse(res, port, "machine", 400, "bad_json");
              return;
            }
            await this.#machine(res, port, path.slice(MACHINE_PREFIX.length), input, space);
            return;
          }
          const name = path.slice(OP_PREFIX.length);
          entry = findEntry(name)?.name;
          const input = await this.#readBody(req, res);
          const space = headerText(req.headers[SPACE_HEADER]);
          await this.#op(res, port, grant, name, input, space, copy);
          return;
        }
        default:
          this.#refuse(res, port, route, 404, "not_found");
      }
    } catch (error) {
      if (error instanceof BodyError) {
        this.#refuse(res, port, route, error.reason === "too_large" ? 413 : 400, error.reason);
        return;
      }
      this.#failed(res, port, route, error);
    }
  }

  /**
   * `POST /api/v1/files/<action>`: `upload`, a file's bytes, of at most ATTACHMENT_MAX_BYTES,
   * answered with their hash and size once on disk; `read`, an attached file's bytes.
   */
  async #files(
    req: IncomingMessage,
    res: ServerResponse,
    port: number,
    action: string,
    space: string | undefined,
    copy: string | undefined,
  ): Promise<void> {
    if (space !== undefined && (space.length > 200 || hasControl(space))) {
      this.#refuse(res, port, "files", 400, "bad_json");
      return;
    }
    const spaces = this.options.ops.spaces();
    if (action === "upload") {
      if (overFileLimit(Number(req.headers["content-length"] ?? "0"))) {
        this.#refuse(res, port, "files", 413, "too_large");
        return;
      }
      if (headerText(req.headers.expect)?.toLowerCase() === "100-continue") res.writeContinue();
      try {
        this.#json(res, port, 200, { result: await uploadFile(spaces, space, copy, req) });
      } catch (error) {
        this.#failed(res, port, "files", error);
      }
      return;
    }
    const input = await this.#readBody(req, res);
    try {
      const { bytes, type } = await readFileBytes(spaces, space, copy, input);
      this.#send(res, port, 200, bytes, type);
    } catch (error) {
      this.#failed(res, port, "files", error);
    }
  }

  /** `POST /api/v1/op/<entry>`: the request path of the CLI, with the UI grant's scope. */
  async #op(
    res: ServerResponse,
    port: number,
    grant: Grant,
    name: string,
    input: Record<string, unknown>,
    space: string | undefined,
    copy: string | undefined,
  ): Promise<void> {
    if (space !== undefined && (space.length > 200 || hasControl(space))) {
      this.#refuse(res, port, "op", 400, "bad_json");
      return;
    }
    try {
      const result = await opCall(
        this.options.ops,
        { class: "ui", env: {}, grant: grant.grant_id, ...(copy === undefined ? {} : { copy }) },
        { op: name, input, ...(space === undefined ? {} : { space }) },
      );
      this.#json(res, port, 200, { result });
    } catch (error) {
      this.#failed(res, port, "op", error);
    } finally {
      this.feed.poke();
    }
  }

  /**
   * `POST /api/v1/launch/<action>` (checks.ts admits these only): `busy`, the agent apps busy
   * with a task on this machine and the ones the space last opened and ran here; `list`, a task's receipts; `run`, the person's Run; `runs`, a
   * task's runs; `stop`, the person's Stop of a run; `folder`, the task's folder in the file
   * manager; `t3_start`, `t3_pair` and `t3_open`, T3 Code started, paired or showing a thread. The
   * UI's grant is the person, the only one who starts or stops a run or opens a folder or an app
   * from here.
   */
  async #launch(
    res: ServerResponse,
    port: number,
    action: string,
    input: Record<string, unknown>,
    space: string | undefined,
    copy: string | undefined,
  ): Promise<void> {
    if (space !== undefined && (space.length > 200 || hasControl(space))) {
      this.#refuse(res, port, "launch", 400, "bad_json");
      return;
    }
    try {
      const result = action.startsWith("t3_")
        ? await this.launches.t3(action, space, input, copy)
        : action === "folder"
          ? await this.launches.showFolder(space, input, copy)
          : action === "run"
            ? { run: await this.launches.run(space, input, copy) }
            : action === "runs"
              ? { runs: await this.launches.runs(space, input, copy) }
              : action === "stop"
                ? { run: await this.launches.stop(space, input, copy) }
                : action === "busy"
                  ? {
                      busy: await this.launches.busy(space, copy),
                      last: await this.launches.last(space, copy),
                    }
                  : { receipts: await this.launches.list(space, input, copy) };
      this.#json(res, port, 200, { result });
    } catch (error) {
      this.#failed(res, port, "launch", error);
    }
  }

  /**
   * `POST /api/v1/space/<action>`: the space switcher's list (every space this service has, by ID,
   * name, state and the reason it is not open, the spaces that never opened by state and reason,
   * and the machine's default), or Make default. The UI's grant is the person, so Make default is
   * the person's explicit act. Neither names a tab's space: a tab's space is its route, and the
   * default decides only what a new tab and an unbound CLI call use.
   */
  async #space(
    res: ServerResponse,
    port: number,
    action: string,
    input: Record<string, unknown>,
  ): Promise<void> {
    try {
      const defaults = this.options.defaults;
      if (action === "list") {
        const known = this.options.ops.spaces();
        const all = known.filter((s) => s.state !== "closed");
        const { home, platform, dataFolder } = this.options.ops;
        // The spaces that come with the app are none of the person's own.
        const shippedFolders = new Set(
          dataFolder === undefined
            ? []
            : SHIPPED_FOLDERS.map((name) => resolve(join(dataFolder, SPACES_FOLDER, name))),
        );
        const shipped = (folder: string | undefined) =>
          folder !== undefined && shippedFolders.has(resolve(folder)) ? { shipped: true } : {};
        // Why it is not open, in the service's words for the page with its folder as the person
        // reads it in place of `<folder>`, and the button that gets it out, when one does.
        const reasonOf = (s: {
          readonly state: string;
          readonly reason?: string;
          readonly pageMessage?: string;
          readonly pageWay?: string;
          readonly folder?: string;
        }) => {
          const folder =
            s.folder === undefined
              ? undefined
              : shownPath(platform ?? process.platform, home, s.folder);
          const action = s.pageWay;
          return {
            ...(s.reason === undefined ? {} : { reason: s.reason }),
            ...(s.pageMessage === undefined
              ? {}
              : { message: s.pageMessage.replaceAll("<folder>", folder ?? "<folder>") }),
            ...(folder === undefined ? {} : { folder }),
            ...(action === undefined ? {} : { action }),
          };
        };
        // One row per space: the page names a space by its ID, which means the folder that
        // serves it (copies.ts), and the copy it is served as. A restored copy says so, with its
        // record.
        const live = all.filter((s) => s.id !== undefined);
        const spaces = live
          .filter((s, i) => live.findIndex((other) => other.id === s.id) === i)
          .map((first) => {
            const s = copyOf(live, first.id ?? "") ?? first;
            return {
              id: s.id,
              name: s.name ?? "",
              state: s.state,
              ...reasonOf(s),
              ...(s.copy === undefined ? {} : { copy: s.copy }),
              // An open space whose backups are not working: a fixed word (hub/backup-health.ts).
              ...(s.backup === undefined ? {} : { backup: s.backup }),
              ...(s.restored === undefined ? {} : { restored: s.restored }),
              ...shipped(s.folder),
            };
          });
        // A space closed on this computer, with what Open again takes: its name, which a space
        // closed before this start learns from its folder, and the folder. One that has another
        // copy listed is that copy's.
        const ids = new Set(all.flatMap((s) => [s.id, s.registered]));
        const closed = known.flatMap((s) => {
          const id = s.id ?? s.registered;
          if (s.state !== "closed" || id === undefined || ids.has(id) || s.folder === undefined) {
            return [];
          }
          ids.add(id);
          const name = s.name ?? standardSpace(s.folder, basename(s.folder))?.name;
          return [
            {
              id,
              name: name ?? basename(s.folder),
              folder: shownPath(platform ?? process.platform, home, s.folder),
              ...shipped(s.folder),
            },
          ];
        });
        // A space that never opened has no name yet, but the person must still learn that it is
        // there and why it is not open, never that the machine has no space. The ID its entry
        // names lets a tab of that space find why.
        const unopened = all
          .filter((s) => s.id === undefined)
          .map((s) => ({
            ...(s.registered === undefined ? {} : { id: s.registered }),
            state: s.state,
            ...reasonOf(s),
          }));
        this.#json(res, port, 200, {
          result: { spaces, unopened, closed, default: defaults?.get() ?? null },
        });
        return;
      }
      if (
        action === "propose" ||
        action === "create" ||
        action === "open" ||
        action === "found" ||
        action === "files" ||
        action === "refresh" ||
        action === "claim" ||
        action === "again" ||
        action === "recover" ||
        action === "restore_offer" ||
        action === "restore" ||
        action === "close" ||
        action === "forget" ||
        action === "backup" ||
        action === "tutorial"
      ) {
        const verbs = this.options.spaces;
        if (verbs === undefined) {
          throw new AppError({
            code: "service_unavailable",
            message: "This service cannot make or open a space from the page.",
            data: { reason: "ui_unavailable", retryable: false },
          });
        }
        const result = await verbs[action === "restore_offer" ? "restoreOffer" : action](input);
        // A space opened, claimed, recovered, restored, closed or forgotten, or a backup that ends
        // a trouble with backups: tabs of it look again.
        const changes = [
          "create",
          "open",
          "claim",
          "again",
          "recover",
          "restore",
          "close",
          "forget",
          "backup",
        ];
        if (changes.includes(action) || action === "tutorial") {
          this.feed.poke();
        }
        this.#json(res, port, 200, { result });
        return;
      }
      if (defaults === undefined) {
        throw new AppError({
          code: "service_unavailable",
          message: "This service cannot change the default space.",
          data: { reason: "ui_unavailable", retryable: false },
        });
      }
      this.#json(res, port, 200, { result: await defaults.make(input["space"], "ui") });
    } catch (error) {
      this.#failed(res, port, "space", error);
    }
  }

  /**
   * `POST /api/v1/machine/<action>`: Settings for this machine. The UI's grant is the person,
   * the only one who changes these. `pref` sets `{key, value}` (null resets it); `terminal` reads
   * Open's terminal, and with `{app}` chooses it (`auto`: the operating system's default).
   */
  async #machine(
    res: ServerResponse,
    port: number,
    action: string,
    input: Record<string, unknown>,
    space: string | undefined,
  ): Promise<void> {
    try {
      if (action === "about") {
        const about = this.options.about;
        if (about === undefined) {
          throw new AppError({
            code: "service_unavailable",
            message: "This service says nothing about itself.",
            data: { reason: "ui_unavailable", retryable: false },
          });
        }
        this.#json(res, port, 200, { result: await about() });
        return;
      }
      if (action === "folders" || action === "folder_make" || action === "project_folder") {
        const folders = this.options.folders;
        if (folders === undefined) {
          throw new AppError({
            code: "service_unavailable",
            message: "This service cannot look at folders for the page.",
            data: { reason: "ui_unavailable", retryable: false },
          });
        }
        const result =
          action === "folders"
            ? await folders.list(input, space)
            : action === "folder_make"
              ? await folders.make(input)
              : await folders.project(input, space);
        this.#json(res, port, 200, { result });
        return;
      }
      if (action === "apps" || action === "apps_apply") {
        const apps = this.options.apps;
        if (apps === undefined) {
          throw new AppError({
            code: "service_unavailable",
            message: "This service cannot set up agent apps from the page.",
            data: { reason: "ui_unavailable", retryable: false },
          });
        }
        const result = action === "apps" ? await apps.view(input) : await apps.apply(input);
        this.#json(res, port, 200, { result });
        return;
      }
      if (action.startsWith("phone")) {
        const phones = this.options.phones?.();
        if (phones === undefined) {
          throw new AppError({
            code: "service_unavailable",
            message: "This service pairs no phone.",
            data: { reason: "ui_unavailable", retryable: false },
          });
        }
        const result =
          action === "phones"
            ? phones.view(input)
            : action === "phone_pair"
              ? await phones.pair(input)
              : action === "phone_rights"
                ? await phones.rights(input)
                : await phones.remove(input);
        this.#json(res, port, 200, { result });
        return;
      }
      if (action.startsWith("backups")) {
        const backups = this.options.backups;
        if (backups === undefined) {
          throw new AppError({
            code: "service_unavailable",
            message: "This service cannot change backups from the page.",
            data: { reason: "ui_unavailable", retryable: false },
          });
        }
        const result =
          action === "backups_read"
            ? await backups.read(input)
            : action === "backups_folder"
              ? await backups.change(input)
              : action === "backups_delete"
                ? await backups.remove(input)
                : action === "backups_show"
                  ? await backups.show(input)
                  : backups.view();
        this.#json(res, port, 200, { result });
        return;
      }
      if (action.startsWith("update")) {
        const updates = this.options.updates;
        if (updates === undefined) {
          throw new AppError({
            code: "service_unavailable",
            message: "This service offers no update.",
            data: { reason: "ui_unavailable", retryable: false },
          });
        }
        if (action === "updates_check") await updates.checkNow();
        const result =
          action === "updates_switch"
            ? updates.setCheck(input["check"])
            : action === "update"
              ? await updates.update(input["wait"])
              : updates.status();
        this.#json(res, port, 200, { result });
        return;
      }
      const machine = this.options.machine;
      if (machine === undefined) {
        throw new AppError({
          code: "service_unavailable",
          message: "This service cannot change this computer's settings.",
          data: { reason: "ui_unavailable", retryable: false },
        });
      }
      if (action === "pref") {
        const read = await machine.setPreference(input["key"], input["value"]);
        this.#json(res, port, 200, { result: read });
        return;
      }
      const terminal =
        input["app"] === undefined
          ? await machine.terminal()
          : await machine.setTerminal(input["app"]);
      this.#json(res, port, 200, { result: { terminal } });
    } catch (error) {
      this.#failed(res, port, "machine", error);
    }
  }

  // -------------------------------------------------------------------------------------------
  // The WebSocket

  /** A refused upgrade: a plain response with the security headers, then the socket closes. */
  #refuseUpgrade(
    socket: Duplex,
    port: number,
    route: Route,
    status: number,
    reason: Refusal,
  ): void {
    this.options.log({ ev: "http.refused", route, status, reason });
    const head = [
      `HTTP/1.1 ${String(status)} Refused`,
      ...Object.entries(securityHeaders(port)).map(([k, v]) => `${k}: ${v}`),
      "Content-Length: 0",
      "Connection: close",
      "",
      "",
    ].join("\r\n");
    if (!socket.writable) {
      socket.destroy();
      return;
    }
    socket.end(head, () => {
      socket.destroy();
    });
  }

  /** An upgrade on `port`: the checks, then the ticket, then the feed. Else a plain refusal. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, port: number): void {
    const url = req.url ?? "";
    const [path = "", query = ""] = url.startsWith("/") ? url.split("?", 2) : [url, ""];
    const websocket = headerText(req.headers.upgrade)?.toLowerCase() === "websocket";
    const verdict = checkRequest(
      port,
      {
        method: req.method ?? "",
        path,
        host: req.headers.host,
        origin: req.headers.origin,
        fetchSite: headerText(req.headers["sec-fetch-site"]),
        contentType: req.headers["content-type"],
        bearer: bearerOf(req.headers.authorization) !== undefined,
        upgrade: websocket,
        version: req.httpVersion,
        repeated: repeatedHeader(req.rawHeaders),
      },
      this.#routes,
    );
    const refuse = (status: number, reason: Refusal) => {
      this.#refuseUpgrade(socket, port, verdict.route, status, reason);
    };
    if (!verdict.ok) {
      refuse(verdict.status, verdict.reason);
      return;
    }
    if (!websocket) {
      refuse(400, "upgrade");
      return;
    }
    if (this.#blocked) {
      refuse(503, "blocked");
      return;
    }
    // The handshake ws would refuse, refused here first: before the ticket is spent, and with the
    // security headers. A browser's WebSocket sends version 13, a key, and no subprotocol here.
    if (
      !WS_KEY.test(headerText(req.headers["sec-websocket-key"]) ?? "") ||
      headerText(req.headers["sec-websocket-version"]) !== "13" ||
      req.headers["sec-websocket-protocol"] !== undefined
    ) {
      refuse(400, "handshake");
      return;
    }
    const ticket = new URLSearchParams(query).get("ticket");
    const grantId = this.#tickets.take(ticket, this.options.now());
    const grant = this.#live(grantId === undefined ? undefined : this.options.grants.get(grantId));
    const now = this.#date();
    if (grant === undefined) {
      refuse(401, "ticket");
      return;
    }
    if (!this.#authenticate(socket as Socket, grant.grant_id)) {
      refuse(503, "capacity");
      return;
    }
    this.options.grants.touch(grant.grant_id, now);
    const conn = this.connOf(socket as Socket);
    const state = this.#sockets.get(socket as Socket);
    if (state !== undefined) state.ws = true;
    this.#wss.handleUpgrade(req, socket, head, (ws) => {
      this.options.log({
        ev: "http.request",
        method: "GET",
        route: "ws",
        status: 101,
        ms: 0,
        class: "ui",
      });
      this.feed.attach(ws, grant.grant_id, conn);
    });
  }
}

function headerText(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

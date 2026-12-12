// The page's requests to its service: JSON POSTs on the page's own origin, with
// the bearer token, the build the page was served with, and the tab's space in every call, with
// the copy of it the tab loaded once its feed named one: the service refuses a call for a copy it
// no longer serves (`space_unavailable`, `replaced`), so a tab never writes into another. No
// cookies, no credentials, no referrer, nothing cached. The token never goes into a URL, and the
// WebSocket gets a single-use ticket instead (live.ts).
//
// Registry entries go through contracts' generated client (`/api/v1/op/<entry>`): Open and Copy
// are `launch.open`. The agent apps busy here, a task's receipts, and Run, a task's runs and
// Stop, have routes of their own (`/api/v1/launch/…`).
import { httpHeader } from "@ttasks/brand";
import { createClient, type Client } from "@ttasks/contracts/generated/client.ts";
import type { AboutBuild, AboutView } from "@ttasks/contracts/about";
import type {
  BackupsChanged,
  BackupsDeleted,
  BackupsRead,
  BackupsView,
} from "@ttasks/contracts/backups";
import type { LastUsed, RunOptions, RunPermission } from "@ttasks/contracts/runs";
import { TOKEN_SHAPE } from "./stored.ts";

/** The headers the service reads (its http/app.ts): names from the identifier, never a display name. */
const BUILD_HEADER = httpHeader("build");
const SPACE_HEADER = httpHeader("space");
const COPY_HEADER = httpHeader("copy");

/**
 * Why a call was refused because the tab's copy of its space is not the one served now: the space
 * was closed, or another copy serves it.
 */
export function copyGoneWhy(error: unknown): "closed" | "replaced" | undefined {
  if (!(error instanceof Error)) return undefined;
  const { code, data } = error as Error & { code?: unknown; data?: unknown };
  if (code !== "space_unavailable" || typeof data !== "object" || data === null) return undefined;
  const reason = (data as Record<string, unknown>)["reason"];
  return reason === "closed" || reason === "replaced" ? reason : undefined;
}

/**
 * A background run as the page shows it (the service's UiRun). `asked`, `answer` and `error` are
 * the person's and the agent's text: shown as untrusted text, never HTML.
 */
export interface Run {
  readonly id: string;
  readonly instance: string;
  /** The model it ran with, as its program said, else the one it named; none: not known. */
  readonly model?: string;
  readonly effort?: string;
  /** The options it asked for, an option asked off included. */
  readonly options?: RunOptions;
  /** Whether it ran fast, as its program said; absent where it did not say. */
  readonly fast?: boolean;
  /** The access it had. */
  readonly permission: RunPermission;
  readonly state: string;
  readonly reason: string | null;
  /** Why a queued run waits. */
  readonly waiting?: string;
  /** Since when a running run has said nothing, milliseconds since 1970. */
  readonly quiet_since?: number;
  readonly queued_at: number;
  readonly started_at: number | null;
  readonly ended_at: number | null;
  /** The person's words; null: the run works on the task. */
  readonly asked: string | null;
  readonly outcome?: string;
  readonly cleanup?: string;
  /** The agent's answer, or its question when it needs the person. */
  readonly answer: string | null;
  readonly answer_final: boolean;
  readonly answer_cut: boolean;
  readonly error?: string;
  /** How many of the agent's requests its permission refused, when any were. */
  readonly refused?: number;
  /** The run holds its agent's own conversation, which Continue opens again. */
  readonly resumable?: true;
  /** Grows with every change of the run: of two reads, the higher is newer. */
  readonly version: number;
  /** On a project or the space: its question still waits for the person, as the service decides. */
  readonly waits?: true;
  /** The files the person attached to the request, which `asked` names by their IDs. */
  readonly files?: readonly {
    readonly id: string;
    readonly name: string;
    readonly type: string;
    readonly size: number;
  }[];
}

/** The states a launch's record moves through. */
type LaunchState = "prepared" | "dispatching" | "dispatched" | "confirmed" | "failed" | "unknown";

/**
 * A receipt's state: its launch's, or `recorded` for one a restored copy that is not claimed records
 * as open, which was open when the backup was made and goes on nowhere now.
 */
export type ReceiptState = LaunchState | "recorded";

/**
 * An agent app busy with a task on this machine (the service's UiBusy): an Open of it is on its
 * way, or a session of it runs.
 */
export interface Busy {
  readonly task: string;
  readonly instance: string;
  readonly state: "opening" | "running";
}

/** A launch receipt (the service's UiReceipt): IDs, states, instants and codes only. */
export interface Receipt {
  readonly id: string;
  readonly reference: string;
  readonly instance: string;
  readonly route: string;
  readonly state: ReceiptState;
  readonly reason: string | null;
  readonly at: Readonly<Partial<Record<LaunchState, number>>>;
  /** A terminal launch: the terminal Dispatched and why it was chosen, as fixed words. */
  readonly terminal?: { readonly app: string; readonly source: string };
  /** The note on the task that holds what the person asked the launch's agent, such as `n2`. */
  readonly request?: string;
  /**
   * A Confirmed launch's session as the service knows it: `running` now, `ended`, or `restored`
   * when a claim or a restore in place ended it as a backup's. Absent when it cannot know, which the
   * page never shows as running.
   */
  readonly session?: "running" | "ended" | "restored";
  /** The task's T3 Code thread: what its agent does, as T3 Code tells. */
  readonly activity?: "working" | "waiting" | "idle";
  /** How long its agent ran, when its end was reported with it. */
  readonly ran_ms?: number;
}

/** What an Open or a Copy did with the person's words. */
export interface Opened {
  readonly receipt: Receipt;
  /** Text for the clipboard. */
  readonly copy: string | undefined;
  /** What the instance sets that this way of opening could not carry: a permission by name. */
  readonly leftOut: readonly string[];
  /** T3 Code: false when the thread exists and did not come up, so Open in T3 can bring it. */
  readonly linkOpened?: boolean;
  /** The app is too old to hold the brief in its prompt box: it was sent. */
  readonly briefSent?: true;
}

/** Open's terminal as Settings shows it (the service's TerminalView): fixed words only. */
export interface TerminalView {
  /** machine.toml's choice: `auto` follows the operating system's default. */
  readonly chosen: string;
  readonly used: { readonly app: string; readonly source: string; readonly found: boolean } | null;
  readonly unsupported: string | null;
  readonly unread: "windows" | "desktop" | null;
  readonly installed: readonly string[];
}

/** A space's readable files as Settings shows them: their folder, with `~`, and when last written. */
export interface ViewFiles {
  readonly folder: string;
  /** Milliseconds since 1970; null while the service has not written them since it started. */
  readonly renderedAt: number | null;
}

/** The service refused the token: it expired or was revoked. */
export class SignedOut extends Error {}
/** The service runs another build than the one that served this page: `service`, when it said. */
export class StaleBuild extends Error {
  readonly service: AboutBuild | undefined;
  constructor(service?: AboutBuild) {
    super();
    this.service = service;
  }
}

/** The build a refusal of this page's build names, when it has the shape of one. */
function staleService(body: string): AboutBuild | undefined {
  try {
    const service = (JSON.parse(body) as { error?: { data?: { service?: unknown } } }).error?.data
      ?.service as Record<string, unknown> | undefined;
    const { version, build } = service ?? {};
    return typeof version === "string" && typeof build === "string"
      ? { version, build }
      : undefined;
  } catch {
    return undefined;
  }
}
/** The service answered with an error: its code, or `unknown` when the answer had none. */
export class Refused extends Error {
  readonly status: number;
  readonly code: string;
  /** The service's own sentence for the person, when it gave one. */
  readonly said: string | undefined;
  /** The answer's `data`: why, in the service's fixed words. */
  readonly data: Readonly<Record<string, unknown>>;
  /** The service's next step for the person, when it gave one. */
  readonly hint: string | undefined;

  constructor(
    status: number,
    code: string,
    said?: string,
    data: Readonly<Record<string, unknown>> = {},
    hint?: string,
  ) {
    super(code);
    this.status = status;
    this.code = code;
    this.said = said;
    this.data = data;
    this.hint = hint;
  }
}

/** A space the page made or opened. */
export interface MadeSpace {
  readonly id: string;
  readonly name: string;
  /** The copy of the space the folder is served as: the tab that loads it asks for that copy. */
  readonly copy?: string;
  /** The space will not reopen after a restart: why, and what to do. */
  readonly notRemembered?: string;
}

function madeSpace(value: unknown): MadeSpace {
  const { id, name, copy, not_remembered: line } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || typeof name !== "string") throw new Refused(200, "unknown");
  return {
    id,
    name,
    ...(typeof copy === "string" && /^[0-9a-f]{24}$/u.test(copy) ? { copy } : {}),
    ...(typeof line === "string" && line.length <= 2000 ? { notRemembered: line } : {}),
  };
}

/** A closed space: its ID, its name, and its folder as Open folder takes it. */
export interface ClosedSpace {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  /** A restored copy: the person's own space is another folder, so the page says which closed. */
  readonly copy?: true;
  /** A restart may open it again: why, and what to do. */
  readonly notRemembered?: string;
}

/** What a space is after an action of the page's on it: its state, and the copy served now. */
export interface WayOutAnswer {
  readonly id: string;
  readonly state?: string;
  readonly copy?: string;
  /** After a restore in place: the folder that keeps the space as it was, as the person reads it. */
  readonly replaced?: string;
}

function wayOutAnswer(value: unknown): WayOutAnswer {
  const { id, state, copy, replaced } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== "string") throw new Refused(200, "unknown");
  return {
    id,
    ...(typeof state === "string" ? { state } : {}),
    ...(typeof copy === "string" && /^[0-9a-f]{24}$/u.test(copy) ? { copy } : {}),
    ...(typeof replaced === "string" && replaced.length <= 4096 ? { replaced } : {}),
  };
}

/** The backup Restore would take for a damaged space, before the person agrees. */
export interface RestoreOffer {
  readonly backup: string;
  /** When the backup was made, in ms. */
  readonly madeAt: number;
  /** A new backup of everything the database still held, in which nothing was seen missing. */
  readonly whole: boolean;
}

/** A space folder this machine does not list, in the folder new spaces go to. */
export interface FoundSpace {
  readonly name: string;
  /** As the person reads it: the home as `~`. */
  readonly folder: string;
  /** A space that comes with the app, such as the tutorial: none of the person's own. */
  readonly shipped?: true;
}

export interface FoundSpaces {
  readonly spaces: readonly FoundSpace[];
}

/** A project a listed folder belongs to. */
interface FolderProject {
  readonly id: string;
  readonly name: string;
}

/** The folder a person's text names exactly (the service's `Exact`). */
export interface ExactFolder {
  /** As the space stores it, the home as `~`. */
  readonly folder: string;
  /** The name a project made from it gets: none for a drive or a root. */
  readonly name?: string;
  readonly repo?: string;
  /** The projects whose folder this is, oldest first. */
  readonly projects?: readonly FolderProject[];
}

/** What the folder chooser shows for a text (the service's ops/listing.ts `Listing`). */
export type FolderListing =
  | {
      readonly kind: "start";
      readonly sep: string;
      readonly places: readonly {
        readonly folder: string;
        readonly project?: string;
        /** The folder new spaces go to. */
        readonly spaces?: true;
      }[];
      readonly roots: readonly string[];
    }
  | {
      readonly kind: "list";
      readonly sep: string;
      readonly at: string;
      readonly prefix: string;
      /** The folder that holds `at`; none at a root. */
      readonly up?: string;
      readonly folders: readonly {
        readonly name: string;
        readonly link?: true;
      }[];
      readonly more: boolean;
      readonly exact?: ExactFolder;
    }
  | {
      readonly kind: "problem";
      readonly sep: string;
      readonly reason: string;
      readonly at?: string;
    };

/** A project's folder line: its folder here, and the machines where it has one. */
export interface ProjectFolderView {
  readonly here?: {
    readonly folder: string;
    readonly state: "here" | "missing";
    readonly repo?: string;
  };
  readonly elsewhere: readonly string[];
}

/** A fresh request ID: 128 random bits, new per intended change. */
export const requestId = (): string => crypto.randomUUID();

/**
 * Requests go out with `keepalive` while the bodies of those in flight stay within this many bytes
 * (the browser takes 64 KiB of them together): what the person did is still sent when the tab
 * reloads or closes right after it. Past it a request is an ordinary one.
 */
const KEEPALIVE_BYTES = 48 * 1024;
let keptAlive = 0;

/**
 * Whether the service does a call once however often it comes: a read of the space, or a call that
 * carries its request ID.
 */
function doneOnce(path: string, body: string): boolean {
  const op = /^\/api\/v1\/op\/(.+)$/u.exec(path)?.[1];
  if (op !== undefined && READ_ENTRIES.has(op)) return true;
  try {
    const input: unknown = JSON.parse(body);
    return typeof input === "object" && input !== null && "request_id" in input;
  } catch {
    return false;
  }
}

async function postJson(
  path: string,
  body: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const size = new TextEncoder().encode(body).length;
  const keepalive = keptAlive + size <= KEEPALIVE_BYTES;
  if (keepalive) keptAlive += size;
  const send = () =>
    fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      keepalive,
    });
  try {
    // A call the service does once is sent once more when its connection is lost; any other (Show
    // folder, a phone's pairing) reaches its caller as the failure it was.
    const reply = await (doneOnce(path, body) ? send().catch(send) : send());
    return { status: reply.status, body: await reply.text() };
  } finally {
    if (keepalive) keptAlive -= size;
  }
}

/** `POST /api/v1/auth/redeem`: a fragment code for a token, or null. */
export async function redeem(code: string): Promise<string | null> {
  const reply = await postJson("/api/v1/auth/redeem", JSON.stringify({ code }), {});
  if (reply.status !== 200) return null;
  try {
    const token = (JSON.parse(reply.body) as { token?: unknown }).token;
    return typeof token === "string" && TOKEN_SHAPE.test(token) ? token : null;
  } catch {
    return null;
  }
}

/** The entries that only read: a tab that saves nothing more may still send these. */
export const READ_ENTRIES: ReadonlySet<string> = new Set([
  "activity.list",
  "file.get",
  "file.list",
  "page.history",
  "page.read",
  "page.trashed",
  "ref.list",
  "receipt.get",
  "space.status",
  "task.finished",
  "task.get",
  "task.search",
  "task.trash",
  "tree.list",
]);

/** Whether a call of the tab's space changes it or starts something from it. */
function changes(path: string): boolean {
  if (path === "/api/v1/launch/run" || path === "/api/v1/launch/stop") return true;
  const op = /^\/api\/v1\/op\/(.+)$/u.exec(path)?.[1];
  return op !== undefined && !READ_ENTRIES.has(op);
}

/**
 * What the service answered it does not do for this space (`op_unknown`), by entry (`task.trash`)
 * or by route (`launch/busy`): a control that needs one steps aside while the space cannot do it,
 * and comes back with the next session once the service does.
 */
export class Unserved {
  readonly #names = new Set<string>();
  readonly #listeners = new Set<() => void>();
  #version = 0;

  has(name: string): boolean {
    return this.#names.has(name);
  }

  add(name: string): void {
    if (this.#names.has(name)) return;
    this.#names.add(name);
    this.#version += 1;
    for (const listener of this.#listeners) listener();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly version = (): number => this.#version;
}

/** The entry or route a call's path names: `task.trash` for an entry, `launch/busy` for a route. */
const calledName = (path: string): string =>
  path.replace(/^\/api\/v1\//u, "").replace(/^op\//u, "");

/** Whether an answer says the service does not do this call for the space. */
function unknownOp(reply: { status: number; body: string }): boolean {
  if (reply.status !== 404) return false;
  try {
    return (JSON.parse(reply.body) as { error?: { code?: unknown } }).error?.code === "op_unknown";
  } catch {
    return false;
  }
}

/** The service's refusal in an answer, as an error with its code, words, data and hint. */
/** What an upload answers: the hash and size the store holds the bytes under. */
export interface Upload {
  readonly sha256: string;
  readonly size: number;
}

/** A file a note or a run attaches: its upload and the name it is shown by. */
export interface UploadedFile extends Upload {
  readonly name: string;
}

function uploadOf(body: string): Upload | undefined {
  try {
    const { result } = JSON.parse(body) as { result?: { sha256?: unknown; size?: unknown } };
    const { sha256, size } = result ?? {};
    return typeof sha256 === "string" && /^[0-9a-f]{64}$/u.test(sha256) && typeof size === "number"
      ? { sha256, size }
      : undefined;
  } catch {
    return undefined;
  }
}

function refusal(reply: { status: number; body: string }): Refused {
  let error: { code?: unknown; message?: unknown; data?: unknown; hint?: unknown } | undefined;
  try {
    error = (JSON.parse(reply.body) as { error?: typeof error }).error;
  } catch {
    error = undefined;
  }
  const { code, message, data, hint } = error ?? {};
  return new Refused(
    reply.status,
    typeof code === "string" ? code : "unknown",
    typeof message === "string" && message.length <= 1000 ? message : undefined,
    typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {},
    typeof hint === "string" && hint.length <= 1000 ? hint : undefined,
  );
}

/** A session's calls: its token, the page's build, the tab's space and the copy it loaded. */
export class Api {
  readonly #token: string;
  readonly #build: string;
  readonly #space: () => string | undefined;
  readonly #copy: () => string | undefined;
  readonly #ended: () => boolean;
  readonly client: Client;
  readonly unserved = new Unserved();

  /**
   * `ended`: the tab says nothing more is saved from it (its copy of the space is gone). From then
   * on nothing that would change the space or start something from it leaves the page.
   */
  constructor(
    token: string,
    build: string,
    space: () => string | undefined,
    copy: () => string | undefined = () => undefined,
    ended: () => boolean = () => false,
  ) {
    this.#token = token;
    this.#build = build;
    this.#space = space;
    this.#copy = copy;
    this.#ended = ended;
    this.client = createClient({ post: (path, body) => this.post(path, body) });
  }

  async post(path: string, body: string): Promise<{ status: number; body: string }> {
    return this.#checked(path, await postJson(path, body, this.#headers(path)));
  }

  /** The headers of a call: the token, the page's build, the tab's space and its copy. */
  #headers(path: string): Record<string, string> {
    const space = this.#space();
    if (space !== undefined && this.#ended() && changes(path)) {
      throw new Refused(0, "space_unavailable", undefined, { reason: "replaced" });
    }
    const copy = space === undefined ? undefined : this.#copy();
    const headers: Record<string, string> = { Authorization: `Bearer ${this.#token}` };
    if (this.#build !== "") headers[BUILD_HEADER] = this.#build;
    if (space !== undefined) headers[SPACE_HEADER] = space;
    if (copy !== undefined) headers[COPY_HEADER] = copy;
    return headers;
  }

  /** An answer, once it is known not to be a signing out or another build of the service. */
  #checked<R extends { status: number; body: string }>(path: string, reply: R): R {
    if (reply.status === 401) throw new SignedOut();
    if (reply.status === 409 && reply.body.includes('"reason":"build"')) {
      throw new StaleBuild(staleService(reply.body));
    }
    if (unknownOp(reply)) this.unserved.add(calledName(path));
    return reply;
  }

  async #result<T>(path: string, input: unknown): Promise<T> {
    const reply = await this.post(path, JSON.stringify(input));
    const parsed = JSON.parse(reply.body) as { result?: T };
    if (reply.status !== 200 || parsed.result === undefined) throw refusal(reply);
    return parsed.result;
  }

  /**
   * `POST /api/v1/files/read`: a file's bytes, typed as the picture it is or as plain bytes. A file
   * the space lost is refused with `not_found`; `signal` drops the read.
   */
  async readFile(file: string, signal?: AbortSignal): Promise<Blob> {
    const path = "/api/v1/files/read";
    const send = () =>
      fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...this.#headers(path) },
        body: JSON.stringify({ file }),
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        ...(signal === undefined ? {} : { signal }),
      });
    // A read is done once however often it comes: sent once more when its connection is lost.
    const reply = await send().catch((error: unknown) => {
      if (signal?.aborted === true) throw error;
      return send();
    });
    if (reply.status === 200) return reply.blob();
    throw refusal(this.#checked(path, { status: reply.status, body: await reply.text() }));
  }

  /**
   * `POST /api/v1/files/upload`: a file's bytes into the space's store, before the note or the run
   * that attaches them names them by the hash and size this answers. Sent once: an upload lost on
   * its way is the person's to try again. `signal` drops it.
   */
  async uploadFile(bytes: Blob, signal?: AbortSignal): Promise<Upload> {
    const path = "/api/v1/files/upload";
    const reply = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", ...this.#headers(path) },
      body: bytes,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      ...(signal === undefined ? {} : { signal }),
    });
    const body = await reply.text();
    this.#checked(path, { status: reply.status, body });
    const result = reply.status === 200 ? uploadOf(body) : undefined;
    if (result === undefined) throw refusal({ status: reply.status, body });
    return result;
  }

  /** What a new space of this name gets unless the person chooses: its prefix and its folder. */
  async proposeSpace(name: string): Promise<{ prefix: string; folder: string }> {
    const reply = await this.#result<{ ref_prefix?: unknown; folder?: unknown }>(
      "/api/v1/space/propose",
      { name },
    );
    return {
      prefix: typeof reply.ref_prefix === "string" ? reply.ref_prefix : "",
      folder: typeof reply.folder === "string" ? reply.folder : "",
    };
  }

  /** New space: the name, and the prefix and folder when the person chose them. */
  async createSpace(input: {
    readonly name: string;
    readonly prefix?: string;
    readonly folder?: string;
  }): Promise<MadeSpace> {
    return madeSpace(
      await this.#result("/api/v1/space/create", {
        name: input.name,
        ...(input.prefix === undefined ? {} : { ref_prefix: input.prefix }),
        ...(input.folder === undefined ? {} : { folder: input.folder }),
      }),
    );
  }

  /** The tutorial: its space as it is, or made and filled the first time. */
  async tutorial(): Promise<MadeSpace> {
    return madeSpace(await this.#result("/api/v1/space/tutorial", {}));
  }

  /** Open folder: a space folder on this machine, served from now on. */
  async openSpace(folder: string): Promise<MadeSpace> {
    return madeSpace(await this.#result("/api/v1/space/open", { folder }));
  }

  /**
   * Use it on this computer: the copy `copy` of `space` made this machine's. Answers with the copy
   * the space is served as now, when its open after the claim served one.
   */
  async claimSpace(space: string, copy: string): Promise<WayOutAnswer> {
    return wayOutAnswer(await this.#result("/api/v1/space/claim", { space, copy }));
  }

  /**
   * Try again, Try the upgrade again or Recover (`action`), the space `space` in `folder` as the
   * page showed it: the service refuses when that button is no longer the space's. Answers with
   * what the space is now.
   */
  async wayOut(
    action: "again" | "upgrade" | "recover",
    space: string,
    folder: string,
  ): Promise<WayOutAnswer> {
    const route = action === "recover" ? "recover" : "again";
    return wayOutAnswer(await this.#result(`/api/v1/space/${route}`, { space, folder, action }));
  }

  /**
   * Restore, for a damaged space `space` in `folder` as the page showed it: the backup a restore
   * in place would take now, after `before` (one that did not restore) when given. Asking makes a
   * new backup of all the space's database still holds first, which is the one offered when it is
   * whole.
   */
  async restoreOffer(space: string, folder: string, before?: string): Promise<RestoreOffer> {
    const {
      backup,
      made_at: madeAt,
      whole,
    } = await this.#result<Record<string, unknown>>("/api/v1/space/restore_offer", {
      space,
      folder,
      action: "restore",
      ...(before === undefined ? {} : { before }),
    });
    if (
      typeof backup !== "string" ||
      typeof madeAt !== "string" ||
      Number.isNaN(Date.parse(madeAt))
    ) {
      throw new Refused(200, "unknown");
    }
    return { backup, madeAt: Date.parse(madeAt), whole: whole === true };
  }

  /** The backup `backup` that Restore offered, in place of the damaged space. */
  async restore(space: string, folder: string, backup: string): Promise<WayOutAnswer> {
    return wayOutAnswer(
      await this.#result("/api/v1/space/restore", { space, folder, action: "restore", backup }),
    );
  }

  /**
   * Close (`ttasks space close`): the space `space`, as the copy `copy` the page showed when it is
   * served. Its folder stays as it is; the service refuses when that is no longer the space. With
   * background runs of the space working and no `stop`, it closes nothing and answers how many;
   * with `stop` it closes the space, and the runs end. Closed, it answers with the space's name,
   * its folder as Open folder takes it, and the line when a restart may open it again.
   */
  async closeSpace(
    space: string,
    copy: string | undefined,
    stop = false,
  ): Promise<ClosedSpace | { id: string; runs: number }> {
    const reply = await this.#result<{
      name?: unknown;
      folder?: unknown;
      runs?: unknown;
      not_remembered?: unknown;
    }>("/api/v1/space/close", {
      space,
      ...(copy === undefined ? {} : { copy }),
      ...(stop ? { stop } : {}),
    });
    if (typeof reply.runs === "number") return { id: space, runs: reply.runs };
    if (typeof reply.folder !== "string") throw new Error("The service named no folder");
    return {
      id: space,
      name: typeof reply.name === "string" ? reply.name : "",
      folder: reply.folder,
      ...(typeof reply.not_remembered === "string" && reply.not_remembered.length <= 2000
        ? { notRemembered: reply.not_remembered }
        : {}),
    };
  }

  /**
   * Forget a space that is not open, by its ID and its folder as the list showed it: it comes off
   * this computer's list, and no folder, file or backup is touched. The service refuses when that
   * entry is no longer one that is not open.
   */
  async forgetSpace(space: string, folder: string): Promise<void> {
    await this.#result("/api/v1/space/forget", { space, folder });
  }

  /**
   * Back up now: the backup `space backup` makes of the space while it is open, with its checks.
   * Resolves to the files the space has lost, which the backup leaves out.
   */
  async backupSpace(space: string): Promise<readonly string[]> {
    const { missing } = await this.#result<{ missing?: unknown }>("/api/v1/space/backup", {
      space,
    });
    return Array.isArray(missing) ? missing.filter((m): m is string => typeof m === "string") : [];
  }

  /** The spaces in the folder new spaces go to that this machine does not list. */
  async foundSpaces(): Promise<FoundSpaces> {
    const reply = await this.#result<{ spaces?: unknown }>("/api/v1/space/found", {});
    const spaces = Array.isArray(reply.spaces) ? (reply.spaces as unknown[]) : [];
    return {
      spaces: spaces.flatMap((value) => {
        const { name, folder, shipped } = (value ?? {}) as Record<string, unknown>;
        return typeof name === "string" && typeof folder === "string"
          ? [{ name, folder, ...(shipped === true ? { shipped } : {}) }]
          : [];
      }),
    };
  }

  /** The space's readable files; null when the space keeps none on this machine. */
  async viewFiles(space: string): Promise<ViewFiles | null> {
    const reply = await this.#result<{
      files?: { folder?: unknown; rendered_at?: unknown } | null;
    }>("/api/v1/space/files", { space });
    const files = reply.files;
    if (files === undefined || files === null || typeof files.folder !== "string") return null;
    const at = typeof files.rendered_at === "string" ? Date.parse(files.rendered_at) : NaN;
    return { folder: files.folder, renderedAt: Number.isNaN(at) ? null : at };
  }

  /** The readable files refreshed: folders given their projects' names now, and files written. */
  async refreshFiles(space: string): Promise<{ renamed: number; written: number }> {
    const reply = await this.#result<{ renamed?: unknown; written?: unknown }>(
      "/api/v1/space/refresh",
      { space },
    );
    return {
      renamed: typeof reply.renamed === "number" ? reply.renamed : 0,
      written: typeof reply.written === "number" ? reply.written : 0,
    };
  }

  /** This machine's agent apps. */
  async agentApps(): Promise<unknown> {
    return this.#result("/api/v1/machine/apps", {});
  }

  /** The switches the person turned over, each with the token its view showed. */
  async applyAgentApps(changes: readonly unknown[]): Promise<unknown> {
    return this.#result("/api/v1/machine/apps_apply", { changes });
  }

  /** Settings > Phones (`phones`, `phone_pair`, `phone_rights`, `phone_remove`). */
  async machineCall(
    action: "phones" | "phone_pair" | "phone_rights" | "phone_remove",
    input: Record<string, unknown>,
  ): Promise<unknown> {
    return this.#result(`/api/v1/machine/${action}`, input);
  }

  /** Settings > About: the service's build, the monitor's, the platform and the places. */
  async about(): Promise<AboutView> {
    return this.#result("/api/v1/machine/about", {});
  }

  /** Settings > About's updates (`updates`, `updates_check`, `updates_switch`, `update`). */
  async updatesCall(
    action: "updates" | "updates_check" | "updates_switch" | "update",
    input: Record<string, unknown> = {},
  ): Promise<unknown> {
    return this.#result(`/api/v1/machine/${action}`, input);
  }

  /** Settings > Backups: where backups go, from the settings alone. */
  async backups(): Promise<BackupsView> {
    return this.#result("/api/v1/machine/backups", {});
  }

  /** One backups folder's backups, by the key the view names it by. */
  async backupsRead(key: string): Promise<BackupsRead> {
    return this.#result("/api/v1/machine/backups_read", { key });
  }

  /** The default backups folder (no `space`) or a space's, or back to the default with null. */
  async backupsFolder(folder: string | null, space?: string): Promise<BackupsChanged> {
    return this.#result("/api/v1/machine/backups_folder", {
      folder,
      ...(space === undefined ? {} : { space }),
    });
  }

  /**
   * Deletes backups by the IDs the list gave; with `files` (`<folder key>/<space ID>`), all of a
   * space's in a folder it left, and their attached files.
   */
  async backupsDelete(backups: readonly string[], files?: string): Promise<BackupsDeleted> {
    return this.#result("/api/v1/machine/backups_delete", {
      backups,
      ...(files === undefined ? {} : { files }),
    });
  }

  /** Shows a backups folder in this computer's file manager. */
  async backupsShow(key: string): Promise<void> {
    await this.#result("/api/v1/machine/backups_show", { key });
  }

  /**
   * The folder chooser: the folders in the folder `path` names, or where to begin, with the folder
   * new spaces go to when `spaces`.
   */
  async folders(path: string, spaces = false): Promise<FolderListing> {
    return this.#result("/api/v1/machine/folders", { path, ...(spaces ? { spaces } : {}) });
  }

  /** The folder chooser's new folder, in a folder that exists. */
  async makeFolder(path: string): Promise<{ folder?: string; reason?: string }> {
    return this.#result("/api/v1/machine/folder_make", { path });
  }

  /** A project's folder here, with its repository, and the machines where it has one. */
  async projectFolder(project: string): Promise<ProjectFolderView> {
    return this.#result("/api/v1/machine/project_folder", { project });
  }

  /** A single-use ticket for the feed's WebSocket. */
  async ticket(): Promise<string> {
    const reply = await this.post("/api/v1/ws-ticket", "{}");
    const ticket =
      reply.status === 200 ? (JSON.parse(reply.body) as { ticket?: unknown }).ticket : undefined;
    if (typeof ticket !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(ticket)) {
      throw new Error("The service gave no ticket");
    }
    return ticket;
  }

  /**
   * A click on a tile, or on Copy without an instance (`launch.open`): the launch's receipt,
   * and for Copy (or a link whose app may drop the brief) the text for the clipboard.
   * `text` is what the person typed in the composer: the agent's request, which Open saves on the
   * task; `request` opens again with a note of theirs already there.
   */
  async openLaunch(
    task: string | undefined,
    instance: string | undefined,
    id: string,
    {
      on,
      pack = false,
      request,
      markFolder = false,
      another = false,
      run,
    }: {
      /** A project's ID or "space", in place of a task. */
      readonly on?: string;
      readonly pack?: boolean;
      readonly request?: string;
      readonly markFolder?: boolean;
      readonly another?: boolean;
      readonly run?: string;
    } = {},
  ): Promise<Opened> {
    const result = await this.client.launch.open({
      ...(task === undefined ? {} : { task }),
      ...(on === undefined ? {} : { on }),
      ...(instance === undefined ? {} : { instance }),
      // Shift+Copy: the context pack in place of the pointer brief.
      ...(pack ? { pack: true } : {}),
      ...(request === undefined ? {} : { request }),
      // The person chose to open the task in a folder whose marker is gone or another's.
      ...(markFolder ? { mark_folder: true } : {}),
      // "Open another": a second session, although the app runs the task here.
      ...(another ? { another: true } : {}),
      // Continue: the run's own conversation, once nothing of the run runs.
      ...(run === undefined ? {} : { run }),
      request_id: id,
    });
    const { launch } = result;
    const at: Partial<Record<LaunchState, number>> = {};
    for (const [state, value] of Object.entries(launch.at)) {
      if (typeof value === "number") at[state as LaunchState] = value;
    }
    return {
      receipt: {
        id: launch.id,
        reference: launch.reference,
        instance: launch.instance,
        route: launch.route,
        state: launch.state,
        reason: launch.reason ?? null,
        at,
        ...(result.text === "request" && result.note !== undefined ? { request: result.note } : {}),
      },
      copy: result.copy,
      leftOut: launch.left_out ?? [],
      ...(result.link_opened === undefined ? {} : { linkOpened: result.link_opened }),
      ...(result.brief_sent === true ? { briefSent: true as const } : {}),
    };
  }

  /**
   * T3 Code from the page: `start` starts it, `pair` opens its approval page in the browser
   * (`not_running` when T3 does not run), `open` brings a launch's thread up in it.
   */
  async t3(
    action: "start" | "pair" | "open",
    launch?: string,
  ): Promise<{ readonly opened: boolean | "not_running" }> {
    return this.#result(`/api/v1/launch/t3_${action}`, launch === undefined ? {} : { launch });
  }

  /** Sets one of this machine's settings of the page, or resets it with null. */
  async setMachinePreference(
    key: string,
    value: unknown,
  ): Promise<{ readonly key: string; readonly value: unknown; readonly state: string }> {
    return this.#result("/api/v1/machine/pref", { key, value });
  }

  /** Open's terminal, and with `app` the choice of one (`auto`: the system's default). */
  async terminal(app?: string): Promise<TerminalView | null> {
    const reply = await this.#result<{ terminal: TerminalView | null }>(
      "/api/v1/machine/terminal",
      app === undefined ? {} : { app },
    );
    return reply.terminal;
  }

  /**
   * The agent apps busy with a task on this machine, for every task of the space, and the ones the
   * space last opened a task in and ran one with here.
   */
  async busy(): Promise<{ busy: Busy[]; last: LastUsed }> {
    const reply = await this.#result<{ busy: Busy[]; last?: LastUsed }>("/api/v1/launch/busy", {});
    return { busy: reply.busy, last: reply.last ?? {} };
  }

  /**
   * Shows the folder of a task or a project, by its ID, in the file manager of the computer the
   * service runs on, which the answer names. The service reads the folder from the task or project.
   */
  async showFolder(owner: string): Promise<{
    readonly opened: boolean;
    readonly machine: string | undefined;
  }> {
    const reply = await this.#result<{ result?: unknown; machine?: unknown }>(
      "/api/v1/launch/folder",
      { task: owner },
    );
    return {
      // "unknown": the file manager was asked and did not say whether it opened the folder.
      opened: reply.result === "opened",
      machine: typeof reply.machine === "string" ? reply.machine : undefined,
    };
  }

  async receipts(task: string): Promise<Receipt[]> {
    const reply = await this.#result<{ receipts: Receipt[] }>("/api/v1/launch/list", { task });
    return reply.receipts;
  }

  /**
   * Run: the instance `agent` names works in the background on the task, the project or the space
   * `on` names (a task's or a project's ID, or `space`), on the model and effort it names or the
   * app's own, with `text` as its request, or without one on what it is there. The words go in the
   * body, never a URL. The same `id` again is the same run.
   */
  async startRun(
    on: string,
    agent: {
      readonly instance: string;
      readonly model?: string | undefined;
      readonly effort?: string | undefined;
      readonly options?: RunOptions | undefined;
      readonly permission?: RunPermission | undefined;
    },
    id: string,
    text?: string,
    uploads?: readonly UploadedFile[],
  ): Promise<Run> {
    const reply = await this.#result<{ run: Run }>("/api/v1/launch/run", {
      task: on,
      instance: agent.instance,
      ...(agent.model === undefined ? {} : { model: agent.model }),
      ...(agent.effort === undefined ? {} : { effort: agent.effort }),
      ...(agent.options === undefined ? {} : { options: agent.options }),
      ...(agent.permission === undefined ? {} : { permission: agent.permission }),
      request_id: id,
      ...(text === undefined || text.trim() === "" ? {} : { text }),
      ...(uploads === undefined || uploads.length === 0 ? {} : { uploads }),
    });
    return reply.run;
  }

  /** A task's, a project's or the space's newest runs, oldest first (`on` as startRun's). */
  async runs(on: string): Promise<Run[]> {
    const reply = await this.#result<{ runs: Run[] }>("/api/v1/launch/runs", { task: on });
    return reply.runs;
  }

  /** Stop: the run as it is right after the service took the Stop. */
  async stopRun(run: string): Promise<Run> {
    const reply = await this.#result<{ run: Run }>("/api/v1/launch/stop", { run });
    return reply.run;
  }
}

// Open and Copy for a task (A4 3.4.2, 3.4.3, 3.4.6, 3.15; A5 3.8 `launch.open`): what the service
// needs around the launch machine to turn a click into an intent and its route's one external
// call. The choice of route per instance, the facts a launch reads about its task, the names the
// brief takes from the registry, and the one fact a Codex launch reads from its home.
import { join } from "node:path";
import { CLI_NAME, envVar, MCP_SERVER_KEY } from "@ttasks/brand";
import { cliFaces, findEntry } from "@ttasks/contracts";
import {
  instanceHome,
  isBuiltInTarget,
  isToolEnvList,
  routeOf,
  servesSpace,
  settingsOf,
  targetDef,
  type BriefComposer,
  type BriefKind,
  type BriefNames,
  type Instance,
  type LaunchIntent,
  type PackInput,
  PERMISSIONS,
  type Permission,
  type ResolveReason,
  type Route,
  type RouteDef,
  SETTINGS,
  type Setting,
  type T3Unavailable,
} from "@ttasks/launch";
import { decodeConfig, parseToml, readConfigFile } from "../config/toml.ts";
import type { SpaceWriterHandle } from "@ttasks/storage";
import type { MarkerOwner } from "../ops/marker.ts";
import type { TaskFolder } from "../ops/read.ts";

/** Why an instance cannot open a task here: one word, which the page and the CLI word for people. */
export const UNAVAILABLE_REASONS = [
  /** No such enabled instance on this machine (A4 3.2 "Not set up on this machine"). */
  "not_set_up",
  /** The instance's target has no route this build opens (T3 through its own route, apps later). */
  "no_route",
  /** No product command or terminal for a terminal route. */
  "no_terminal",
  /** A home of its own, and no terminal: its app's link would open the default account instead. */
  "own_home",
  /** The instance's `spaces` do not name this space. */
  "not_for_space",
  /** The task's folder, or its project's, is on another machine only: it opens there. */
  "other_machine",
  /** `claude-cli://` refuses a UNC folder (A4 3.3 step 4). */
  "unc",
  /** The brief does not fit the route's budget (A4 3.15.3). */
  "too_long",
  /** The agent's home is registered for another space: its agent could not use TTasks here. */
  "other_space",
  /** T3 Code cannot open it now: the error names why (T3Unavailable). */
  "t3",
] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

/** What an Open or a run of an instance that is not for the space says (servesSpace). */
export const NOT_FOR_SPACE = "This instance is set up for other spaces only. Nothing was started.";

/**
 * The writer a click was checked against no longer serves its space (it closed, or another copy
 * opened): nothing was made, and a retry is checked against the space as it is then.
 */
export class LaunchWriterGone extends Error {
  override readonly name = "LaunchWriterGone";
  constructor() {
    super("The space's writer the click was checked against is gone");
  }
}

/**
 * A click whose folder cannot be used on this machine now (it is not there, or not a folder): no
 * intent is made and nothing starts. The reason is a fixed word (places.ts).
 */
export class LaunchFolderUnavailable extends Error {
  override readonly name = "LaunchFolderUnavailable";
  readonly reason: ResolveReason;
  /** The folder as the space stores it; none for the space's work folder. */
  readonly folder: string | undefined;
  constructor(reason: ResolveReason, folder?: string) {
    super(`The task's folder cannot be used on this machine: ${reason}`);
    this.reason = reason;
    this.folder = folder;
  }
}

/**
 * A click whose folder may not be the one set for the task (marker.ts): its marker names other
 * owners only (`marker_other`), or this machine marked it and the marker is gone
 * (`marker_missing`). Nothing starts; the person may open it anyway, which marks it.
 */
export class LaunchFolderUnmarked extends Error {
  override readonly name = "LaunchFolderUnmarked";
  readonly reason: "marker_missing" | "marker_other";
  /** The folder as the space stores it. */
  readonly folder: string;
  /** Whose folder the launch uses: the task's own or its project's. */
  readonly of: "task" | "project";
  /** The owners the marker names instead. */
  readonly owners: readonly MarkerOwner[];
  constructor(
    reason: "marker_missing" | "marker_other",
    folder: string,
    of: "task" | "project",
    owners: readonly MarkerOwner[] = [],
  ) {
    super(`The task's folder may be another folder: ${reason}`);
    this.reason = reason;
    this.folder = folder;
    this.of = of;
    this.owners = owners;
  }
}

/**
 * The space the agent home a terminal click records is registered for, when its live registration
 * names another space than `space`: a session there could not use TTasks. Undefined when the home
 * may use `space`, has no live registration, or its registrations could not be read.
 */
export type RegisteredElsewhere = (
  app: string,
  home: string | undefined,
  space: string,
) => string | undefined;

export class LaunchUnavailable extends Error {
  override readonly name = "LaunchUnavailable";
  readonly reason: UnavailableReason;
  /** `other_space`: the name of the space the home is registered for, when it is served. */
  readonly works: string | undefined;
  /** `t3`: why T3 Code cannot open it now. */
  readonly t3: T3Unavailable | undefined;
  constructor(reason: UnavailableReason, works?: string, t3?: T3Unavailable) {
    super(`This instance cannot open the task here: ${reason}`);
    this.reason = reason;
    this.works = works;
    this.t3 = t3;
  }
}

/** What a launch reads about its task (the request path reads it, in one snapshot). */
export interface LaunchTask {
  /** `t_` ID. */
  readonly id: string;
  /** Its reference, such as `M-14`. */
  readonly ref: string;
  /** Its title as the space holds it: the brief sanitises it. */
  readonly title: string;
  readonly version: number;
  /** Where it opens on this machine: its own folder, its project's, another machine or none. */
  readonly folder: TaskFolder;
}

/** A click on Open or Copy (`launch.open`). */
export interface OpenTaskRequest {
  readonly space: string;
  /**
   * The space's writer the call checked and read the task through: the launch is made through it
   * or not at all, so it never lands in a copy the call did not read.
   */
  readonly writer: SpaceWriterHandle;
  readonly task: LaunchTask;
  /**
   * The task's readable file on this machine, where the space keeps one. Asked only by the brief
   * that names it: Copy's.
   */
  readonly file?: () => Promise<string | undefined>;
  /** The instance's key; undefined is Copy (A4 3.4.6). */
  readonly instance: string | undefined;
  /**
   * The person's own words for the agent (A5 3.8): an Open route saves them on the task as the
   * launch's request (`saveNote`), Copy puts them on the clipboard.
   */
  readonly composer: string | undefined;
  /**
   * Open with a note of the person's already on the task as the request, its entry reference: the
   * request path read it, and `composer` holds its text. Nothing new is saved.
   */
  readonly requestNote?: string;
  /** The click's request ID (A1 3.8): a repeat replays the same intent. */
  readonly requestId: string;
  /**
   * Saves the person's words as a note of theirs on the task, before the intent is recorded, and
   * gives its entry reference: an Open route's request, or Copy's words over its budget addressed to
   * agents (A4 3.15.3). The request path saves it under a request ID the click's derives, so a
   * repeated click gets the same note.
   */
  readonly saveNote: (text: string, forAgents: boolean) => Promise<string>;
  /**
   * Shift+Copy (A4 3.15.5): the task's text as the request path read it, for the context pack in
   * place of the pointer brief. Only with Copy (no instance).
   */
  readonly pack?: PackContent;
  /**
   * The person chose to open the task in its folder although its marker named another owner or
   * was gone: the folder is marked as this task's or its project's, and opens.
   */
  readonly markFolder?: boolean;
  /**
   * The person chose "Open another": a second session of the app on the task, although one runs
   * here. Without it, an Open of an app that runs the task here is that session.
   */
  readonly another?: boolean;
  /**
   * Continue: this background run's own conversation opens again in its instance's terminal, in
   * the folder it worked in, in place of a new one with a brief. A run that may still work is
   * stopped first, once every check passed.
   */
  readonly continues?: string;
}

/** Whether Continue can open a run's conversation here, and why not (RunService.continuable). */
export type Continuable =
  | { readonly ok: true; readonly conversation: string; readonly folder: string }
  | {
      readonly ok: false;
      readonly why: "conversation" | "machine" | "folder" | "instance" | "home";
    };

/** What the context pack takes of the task (A4 3.15.5); the launch adds its reference and folder. */
export type PackContent = Omit<
  PackInput,
  "task" | "title" | "reference" | "folder" | "budget" | "composer"
>;

/** What the click gives back. */
export interface OpenTaskResult {
  readonly intent: LaunchIntent;
  /** Text for the person's clipboard: Copy's pointer brief, a link's brief its app may drop. */
  readonly copy: string | undefined;
  /** Where the composer text went: `request` is the note the launch names, which the agent reads. */
  readonly composer: BriefComposer;
  /** The note that holds the words, for `request` and `note`. */
  readonly note?: string;
  /** The sanitiser removed something from the composer text (A4 3.15.6's quiet notice). */
  readonly removed: boolean;
  /** T3 Code: whether the thread came up; false when it exists and its link did not open. */
  readonly linkOpened?: boolean;
  /** Claude Code too old to hold the brief in its prompt box: the brief was sent. */
  readonly briefSent?: true;
}

/** The route an instance takes for a click, and its brief. */
export interface Choice {
  readonly route: Route;
  readonly kind: BriefKind;
  /** The route's budget (A4 3.15.3). */
  readonly budget: number;
  /** The brief goes on the clipboard as well (Copy, a link whose app may drop it). */
  readonly copy: boolean;
  /** The app is too old to hold the brief unsent (RouteDef `since`): it is sent, and Open says so. */
  readonly briefSent?: true;
  /** What the instance sets that the route cannot carry: said to the person, never sent. */
  readonly leftOut: readonly LeftOut[];
}

/**
 * A setting an Open could not carry, as its receipt names it: a permission by its own name
 * (`read-only`), the others by theirs.
 */
export type LeftOut = Exclude<Permission, "inherit"> | Exclude<Setting, "permission">;

const LEFT_OUT: readonly string[] = [
  ...PERMISSIONS.filter((p) => p !== "inherit"),
  ...SETTINGS.filter((s) => s !== "permission"),
];

/** A launch's `left_out` evidence for what its click left out; undefined for nothing. */
export const leftOutEvidence = (codes: readonly LeftOut[]): string | undefined =>
  codes.length === 0 ? undefined : codes.join(".");

/** What a launch's evidence says its click left out: the codes it knows, in their order. */
export function leftOutOf(evidence: Readonly<Record<string, unknown>>): LeftOut[] {
  const kept = evidence["left_out"];
  if (typeof kept !== "string") return [];
  return kept.split(".").filter((code): code is LeftOut => LEFT_OUT.includes(code));
}

/** Copy (A4 3.4.6): the pointer brief on the clipboard, a launch with route `clipboard`. */
export const COPY: Choice = {
  route: "clipboard",
  kind: "pointer",
  budget: routeOf("clipboard", "clipboard")?.budget ?? 20_000,
  copy: true,
  leftOut: [],
};

/** The instance key a Copy launch records (the catalogue's single clipboard target). */
export const COPY_INSTANCE = "clipboard";

/**
 * The route a click takes on an instance (A4 3.4), the one place that decides it for the tiles and
 * for Open: the first of its target's routes usable here that carries everything the instance sets
 * (settingsOf). When none carries it all, the usable route that leaves the prompt unsent and leaves
 * out the least, naming what it leaves out: the person reads that before anything reaches the
 * agent. A prompt is sent only on a route that carries it all. A fallback is never chosen after a
 * dispatch.
 *
 * Throws LaunchUnavailable: `not_for_space` (servesSpace); `no_terminal` (or `not_set_up` without
 * a command) when only a terminal route opens the target, `own_home` when only a terminal opens it
 * with its home; `no_route` when the target has none this choice opens (T3 opens through its own).
 */
export function chooseRoute(
  instance: Instance,
  options: {
    readonly terminal: boolean;
    readonly home: string | undefined;
    readonly platform: NodeJS.Platform;
    readonly space: { readonly id: string; readonly name?: string | undefined };
  },
): Choice {
  if (!instance.enabled || !isBuiltInTarget(instance.target)) {
    throw new LaunchUnavailable("not_set_up");
  }
  if (!servesSpace(instance, options.space)) throw new LaunchUnavailable("not_for_space");
  // T3 Code opens through its own paired route, with the brief in the thread's composer and the
  // permission as the thread's runtime mode; whether T3 can open it now is the click's to ask.
  const t3 = instance.target === "t3" ? routeOf("t3", "t3-mcp") : undefined;
  if (t3 !== undefined) {
    return { route: "t3-mcp", kind: "prefilled", budget: t3.budget, copy: false, leftOut: [] };
  }
  const settings = settingsOf(instance, options.home, options.platform);
  const lost = (route: RouteDef): Setting[] => settings.filter((s) => !route.carries.includes(s));
  const target = targetDef(instance.target);
  const routes = target.routes.filter((r) => r.kind === "terminal" || r.kind === "link");
  const terminal = options.terminal && instance.exec !== undefined;
  const usable = routes.filter((r) => r.kind === "link" || terminal);
  // An app that keeps its accounts in homes opens another account's session on a route that
  // leaves the home out: what the person types there goes to that account, so it is never taken.
  const otherAccount = (r: RouteDef): boolean =>
    target.detect.homes !== undefined && lost(r).includes("home");
  const fallbacks = usable.filter((r) => r.prompt !== "sent");
  const route =
    usable.find((r) => lost(r).length === 0) ??
    fallbacks
      .filter((r) => !otherAccount(r))
      .reduce<RouteDef | undefined>(
        (best, r) => (best === undefined || lost(r).length < lost(best).length ? r : best),
        undefined,
      );
  if (route === undefined) {
    if (routes.length === 0) throw new LaunchUnavailable("no_route");
    if (instance.exec === undefined) throw new LaunchUnavailable("not_set_up");
    throw new LaunchUnavailable(fallbacks.some(otherAccount) ? "own_home" : "no_terminal");
  }
  const permission = instance.openPermission;
  const leftOut = lost(route).flatMap((s): LeftOut[] =>
    s !== "permission" ? [s] : permission === "inherit" ? [] : [permission],
  );
  if (route.kind === "link") {
    return {
      route: "link",
      kind: "prefilled",
      budget: route.budget,
      copy: route.copyBriefToo,
      leftOut,
    };
  }
  return {
    route: "terminal",
    kind: route.prompt === "sent" ? "sent" : "prefilled",
    budget: route.budget,
    copy: route.copyBriefToo,
    leftOut,
  };
}

/** The glyph a target shows on its tile (A4 3.2: a neutral monogram). */
export const glyphOf = (instance: Instance): string =>
  isBuiltInTarget(instance.target) ? targetDef(instance.target).glyph : "Cu";

/** The names the brief takes from the registry (A4 3.15.1): the read tool and its CLI verb. */
export function briefNames(): BriefNames {
  const entry = findEntry("task.get");
  const tool = entry?.faces.mcp?.tool ?? "get_task";
  const verb = entry === undefined ? undefined : cliFaces(entry)[0]?.verb;
  return { server: MCP_SERVER_KEY, tool, command: `${CLI_NAME} ${verb ?? "show"}` };
}

/**
 * The Codex home an instance's agent uses (instanceHome, the rule setup shares): the `CODEX_HOME`
 * its env sets (in any case on Windows), else its config home, else the default.
 */
export function codexHomeOf(
  instance: Instance,
  home: string | undefined,
  platform: NodeJS.Platform,
): string | undefined {
  return instanceHome(instance, home, platform)?.path;
}

/**
 * Whether TTasks's MCP entry in a Codex home declares the ticket in `env_vars` (A4 3.4.3): read
 * only, one key of `<home>/config.toml`, through the bounded reader machine.toml uses. Nothing of
 * the file is kept or logged but the names the entry lists, which the override must repeat (a
 * `-c` override replaces the whole list). `unknown` when it cannot be read, or lists something
 * other than plain variable names: the launch then adds nothing, since an override on a home
 * without the entry would make an entry without a command, and one that drops a name would change
 * what the person's entry passes.
 */
export function codexEntryOf(
  home: string,
):
  | { readonly kind: "has_env_vars" | "absent" | "unknown" }
  | { readonly kind: "lacks_env_vars"; readonly names: readonly string[] } {
  const read = readConfigFile(join(home, "config.toml"));
  if (read.kind === "missing") return { kind: "absent" };
  if (read.kind !== "bytes") return { kind: "unknown" };
  const decoded = decodeConfig(read.bytes);
  if (!decoded.ok) return { kind: "unknown" };
  const parsed = parseToml(decoded.text);
  if (!parsed.ok) return { kind: "unknown" };
  const servers = parsed.doc["mcp_servers"];
  if (typeof servers !== "object" || servers === null || Array.isArray(servers)) {
    return { kind: "absent" };
  }
  const entry = (servers as Record<string, unknown>)[MCP_SERVER_KEY];
  if (typeof entry !== "object" || entry === null || Array.isArray(entry))
    return { kind: "absent" };
  const names = (entry as Record<string, unknown>)["env_vars"];
  if (names === undefined) return { kind: "lacks_env_vars", names: [] };
  if (!Array.isArray(names) || !isToolEnvList(names)) return { kind: "unknown" };
  return names.includes(envVar("TICKET"))
    ? { kind: "has_env_vars" }
    : { kind: "lacks_env_vars", names };
}

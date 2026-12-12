// New space and Open folder in the page: the same `space/create` and `space/open` as the command
// line, with the folder as the person reads it (the home as `~`) and the name's own proposal for
// the reference prefix and the folder, so one field and one button make a space. The spaces in the
// folder new spaces go to that this machine does not list, offered by name wherever a space is
// opened. Use it on this computer: `space/claim` of the copy the tab shows. Try again, Try the
// upgrade again and Recover: `space/open` and `space/recover` of the folder the page shows, while
// the space is still in the state the button is for. Restore, for a damaged space: the backup it
// would take (`space/restore_offer`), and once the person agreed, that backup in place. Close:
// `space/close` of the copy the page shows, which first answers with the space's background runs
// it would cut short, as Update does, and closes only with `stop`; a closed space in the spaces
// folder is then offered again by name. Forget: `space/forget` of an entry the page shows not
// open, which takes it off this computer's list and touches no file. Back up now: `space/backup` of
// the copy of the space that is open, the backup the command makes. And Settings' readable files:
// where they are, and their refresh, the same `view/rebuild` as the command line. The tutorial:
// its folder in the spaces folder opened, or made and filled when it is not there.
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { posix, win32 } from "node:path";
import type { JsonObject } from "@ttasks/bridge/protocol";
import { SHIPPED_FOLDERS, TUTORIAL_FOLDER, TUTORIAL_SPACE } from "@ttasks/brand";
import { AppError } from "@ttasks/contracts";
import { defaultRefPrefix } from "@ttasks/storage";
import type { ConnectionClass } from "../local/index.ts";
import { defaultSpaceFolder, shownPath, type Layout } from "./paths.ts";
import { spaceVerbs, type SpaceVerbsHost } from "./space-verbs.ts";
import type { SpaceReason } from "./log.ts";
import { isReplacedFolder, pageWayOf, wayOutOf, type PageWay } from "./space-ways.ts";
import { standardSpace } from "./standard-space.ts";
import type { OpsHost } from "../ops/index.ts";
import type { DefaultSpace } from "./default-space.ts";
import { fillTutorial } from "./tutorial.ts";

export interface PageSpacesHost {
  readonly layout: Pick<Layout, "platform" | "spaces">;
  /** The account's home folder: `~` in a folder the page shows or sends. */
  readonly userHome: string | undefined;
  readonly spaces: SpaceVerbsHost;
  /** The copy in a registered space's folder, as the list names it (SpaceManager.copyOf). */
  readonly copyOf: (entry: number) => string | undefined;
  /** The background runs working now, with their spaces (RunService.blocking). */
  readonly blocking: () => Promise<readonly { readonly space: string }[]>;
  /** The operations the tutorial is filled with, as the page sends them. */
  readonly ops: OpsHost;
  /** The machine's default space, which the tutorial keeps where it was. */
  readonly defaults?: Pick<DefaultSpace, "get" | "make">;
}

type Verb = (params: JsonObject, cls: ConnectionClass) => Promise<unknown>;

/** At most this many folders in the spaces folder are looked at. */
const FOUND_MAX = 100;

const invalid = (path: string, message: string): AppError =>
  new AppError({
    code: "invalid_input",
    message: `${message}.`,
    data: { issues: [{ path, message }] },
  });

const nameOf = (params: JsonObject): string => {
  const name = params["name"];
  if (typeof name !== "string" || name.trim() === "" || name.length > 100) {
    throw invalid("name", "Expected a name of at most 100 characters");
  }
  return name.trim();
};

/**
 * A space as the page needs it: its ID and name, the copy the folder is served as, which the tab
 * that loads it next asks for, and when machine.toml could not record it, the line that says a
 * restart will not reopen it and what to do.
 */
function described(
  result: unknown,
  copyOf: (entry: number) => string | undefined,
): { id: string; name: string; copy?: string; not_remembered?: string } {
  const { space, not_remembered: line } = result as {
    space?: { id?: unknown; name?: unknown; entry?: unknown };
    not_remembered?: unknown;
  };
  if (typeof space?.id !== "string" || typeof space.name !== "string") {
    throw new AppError({ code: "internal", message: "The space has no ID." });
  }
  const copy = typeof space.entry === "number" ? copyOf(space.entry) : undefined;
  return {
    id: space.id,
    name: space.name,
    ...(copy === undefined ? {} : { copy }),
    ...(typeof line === "string" ? { not_remembered: line } : {}),
  };
}

/**
 * A folder whose space the service took on its list but could not serve, such as one whose
 * database is damaged: the refusal says why and the way out, as the space menu says it, and that
 * the button is there: the place that asked has none.
 */
function served(result: unknown): unknown {
  const { space } = result as { space?: { id?: unknown; state?: unknown; reason?: unknown } };
  if (typeof space?.id === "string") return result;
  const reason = typeof space?.reason === "string" ? (space.reason as SpaceReason) : undefined;
  const state = typeof space?.state === "string" ? space.state : "unavailable";
  const words = wayOutOf(state, reason, "page");
  throw new AppError({
    code: "space_unavailable",
    message:
      words === undefined
        ? "The space could not be opened."
        : pageWayOf(state, reason) === undefined
          ? words
          : `${words} It is in the space menu now, with that button.`,
    data: { reason: reason ?? "not_served", retryable: false },
  });
}

/** The page acted on a space as it showed it, and the space is not that any more. */
const changed = (): AppError =>
  new AppError({
    code: "space_unavailable",
    message: "This space changed since the page showed it. Load it again.",
    data: { reason: "replaced", retryable: false },
  });

/**
 * A refusal as the page shows it: the folders it names under the person's home read with `~`, as
 * the page shows folders everywhere else.
 */
function shownIn(error: unknown, home: string | undefined, platform: NodeJS.Platform): unknown {
  if (!(error instanceof AppError) || home === undefined || home === "") return error;
  const p = platform === "win32" ? win32 : posix;
  const prefix = `${p.resolve(home)}${p.sep}`;
  const shown = (text: string) => text.replaceAll(prefix, `~${p.sep}`);
  const body = error.toBody();
  return new AppError({
    ...body,
    message: shown(body.message),
    ...(body.hint === undefined ? {} : { hint: shown(body.hint) }),
  });
}

/**
 * A new space's folder that holds a space already: the page offers to open it where the person
 * is, so the answer names the folder as they read it instead of the command that opens it.
 */
function inPlace(error: unknown, folder: string): unknown {
  if (!(error instanceof AppError) || error.data["holds_space"] !== true) return error;
  const body = error.toBody();
  return new AppError({
    code: body.code,
    message: body.message,
    data: { ...body.data, folder },
  });
}

export function pageSpaceVerbs(host: PageSpacesHost): {
  readonly propose: Verb;
  readonly create: Verb;
  readonly open: Verb;
  readonly found: Verb;
  readonly files: Verb;
  readonly refresh: Verb;
  readonly claim: Verb;
  readonly again: Verb;
  readonly recover: Verb;
  readonly restoreOffer: Verb;
  readonly restore: Verb;
  readonly close: Verb;
  readonly forget: Verb;
  readonly backup: Verb;
  readonly tutorial: Verb;
} {
  const { platform } = host.layout;
  const p = platform === "win32" ? win32 : posix;
  const verbs = spaceVerbs(host.spaces);
  const verb = (name: string): Verb => {
    const found = verbs[name];
    if (found === undefined) throw new Error(`No verb ${name}`);
    return found;
  };
  /** A folder as the person typed it: `~` is their home, and nothing else is relative. */
  const folderOf = (params: JsonObject, key: string): string | undefined => {
    const value = params[key];
    if (value === undefined || value === "") return undefined;
    if (typeof value !== "string" || value.length > 4096) throw invalid(key, "Expected a folder");
    const text = value.trim();
    const home = host.userHome;
    const expanded =
      home !== undefined && (text === "~" || text.startsWith("~/") || text.startsWith("~\\"))
        ? p.join(home, text.slice(1))
        : text;
    if (!p.isAbsolute(expanded)) {
      throw invalid(key, "Expected a full folder path, such as ~/work/tasks");
    }
    return p.resolve(expanded);
  };
  const spaceOf = (params: JsonObject): string => {
    const space = params["space"];
    if (typeof space !== "string" || space === "" || space.length > 200) {
      throw invalid("space", "Expected a space");
    }
    return space;
  };
  const taken = () =>
    host.spaces.manager
      .list()
      .flatMap((view) => (view.ref_prefix === undefined ? [] : [view.ref_prefix]));
  const entryFolder = (entry: number): string => host.spaces.manager.folderOf(entry);
  /** A space verb's refusal in the page's words: the home as `~`. */
  const run = async (name: string, params: JsonObject, cls: ConnectionClass) => {
    try {
      return await verb(name)(params, cls);
    } catch (error) {
      throw shownIn(error, host.userHome, platform);
    }
  };
  /**
   * The entry the page shows a way out for: the space's ID and its folder as the page shows it,
   * still in the state the button it pressed gets out of (`action`, one of `ways`). Its folder is
   * the entry: a space that is not open has no copy to name.
   */
  const waiting = (params: JsonObject, ways: readonly PageWay[]) => {
    const space = spaceOf(params);
    const folder = params["folder"];
    const action = params["action"];
    for (const view of host.spaces.manager.list()) {
      if ((view.id ?? view.registered) !== space) continue;
      if (shownPath(platform, host.userHome, entryFolder(view.entry)) !== folder) continue;
      const way = host.spaces.manager.pageWay(view.entry);
      if (way !== undefined && way === action && ways.includes(way)) {
        return { space, entry: view.entry, way };
      }
    }
    throw changed();
  };
  /** What the space is now, which the tab loads: its state and the copy it is served as. */
  const now = (space: string, result: unknown) => {
    const { space: view } = result as {
      space?: { state?: unknown; reason?: unknown; entry?: unknown };
    };
    const served = typeof view?.entry === "number" ? host.copyOf(view.entry) : undefined;
    return {
      id: space,
      ...(typeof view?.state === "string" ? { state: view.state } : {}),
      ...(typeof view?.reason === "string" ? { reason: view.reason } : {}),
      ...(served === undefined ? {} : { copy: served }),
    };
  };
  return {
    propose: (params) => {
      const name = nameOf(params);
      return Promise.resolve({
        ref_prefix: defaultRefPrefix(name, taken()),
        folder: shownPath(platform, host.userHome, defaultSpaceFolder(host.layout, name)),
      });
    },
    create: async (params, cls) => {
      const name = nameOf(params);
      const prefix = params["ref_prefix"];
      if (prefix !== undefined && typeof prefix !== "string") {
        throw invalid("ref_prefix", "Expected 1 to 6 capital letters");
      }
      const path = folderOf(params, "folder") ?? defaultSpaceFolder(host.layout, name);
      try {
        const result = await verb("space/create")(
          { name, path, ...(prefix === undefined || prefix === "" ? {} : { ref_prefix: prefix }) },
          cls,
        );
        return described(result, host.copyOf);
      } catch (error) {
        throw shownIn(
          inPlace(error, shownPath(platform, host.userHome, path)),
          host.userHome,
          platform,
        );
      }
    },
    files: (params) => {
      const space = spaceOf(params);
      const open = host.spaces.manager
        .list()
        .find((view) => view.id === space && view.state === "open");
      const files = open === undefined ? undefined : host.spaces.manager.viewFiles(open.entry);
      if (files === undefined) return Promise.resolve({ files: null });
      return Promise.resolve({
        files: {
          folder: shownPath(platform, host.userHome, files.folder),
          rendered_at:
            files.renderedAt === undefined ? null : new Date(files.renderedAt).toISOString(),
        },
      });
    },
    refresh: (params, cls) => verb("view/rebuild")({ space: spaceOf(params) }, cls),
    found: async () => {
      const spaces = host.layout.spaces;
      let entries;
      try {
        entries = await readdir(spaces, { withFileTypes: true });
      } catch {
        return { spaces: [] };
      }
      // A forgotten or closed space is not on the page's list, so it is offered again, never
      // opened by itself.
      const listed = host.spaces.manager
        .list()
        .filter((view) => view.forgotten !== true && view.state !== "closed");
      const keyOf = (folder: string) => {
        const resolved = p.resolve(folder);
        return platform === "win32" || platform === "darwin" ? resolved.toLowerCase() : resolved;
      };
      const here = new Set(listed.map((view) => keyOf(host.spaces.manager.folderOf(view.entry))));
      const ids = new Set<string | undefined>(listed.flatMap((view) => [view.id, view.registered]));
      const found: { name: string; folder: string; shipped?: true }[] = [];
      for (const entry of entries.slice(0, FOUND_MAX)) {
        // The space as a restore in place found it is named in the restore's answer and the space
        // list: offered here, it is a second space of the same name beside the person's own.
        if (!entry.isDirectory() || entry.name.startsWith(".") || isReplacedFolder(entry.name)) {
          continue;
        }
        const folder = p.join(spaces, entry.name);
        if (here.has(keyOf(folder))) continue;
        const space = standardSpace(folder, entry.name);
        // Another copy of a space this machine lists is a space the person has here already.
        if (space === undefined || (space.id !== undefined && ids.has(space.id))) continue;
        found.push({
          name: space.name,
          folder: shownPath(platform, host.userHome, folder),
          ...(SHIPPED_FOLDERS.includes(entry.name) ? { shipped: true as const } : {}),
        });
      }
      found.sort(
        (a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) ||
          a.folder.localeCompare(b.folder),
      );
      return { spaces: found };
    },
    claim: async (params, cls) => {
      const space = spaceOf(params);
      const copy = params["copy"];
      // The copy the tab shows, and no other folder that serves the space by now.
      const shown = host.spaces.manager
        .list()
        .find(
          (view) => view.id === space && copy !== undefined && host.copyOf(view.entry) === copy,
        );
      if (shown === undefined) throw changed();
      const result = await run("space/claim", { space: entryFolder(shown.entry) }, cls);
      // The claim is committed: it is the answer whatever its reopen found, which the tab loads.
      const { backup } = result as { backup?: unknown };
      return { ...now(space, result), ...(typeof backup === "string" ? { backup } : {}) };
    },
    again: async (params, cls) => {
      const { space, entry, way } = waiting(params, ["again", "upgrade"]);
      const path = entryFolder(entry);
      const result = await run(
        "space/open",
        way === "upgrade" ? { path, retry_migration: true } : { path },
        cls,
      );
      return now(space, result);
    },
    recover: async (params, cls) => {
      const { space, entry } = waiting(params, ["recover"]);
      return now(space, await run("space/recover", { space: entryFolder(entry) }, cls));
    },
    restoreOffer: async (params, cls) => {
      const { entry } = waiting(params, ["restore"]);
      const before = params["before"];
      return run(
        "space/restore_offer",
        { space: entryFolder(entry), ...(typeof before === "string" ? { before } : {}) },
        cls,
      );
    },
    restore: async (params, cls) => {
      const { space, entry } = waiting(params, ["restore"]);
      const backup = params["backup"];
      if (typeof backup !== "string" || !/^[A-Za-z0-9._-]{1,200}$/u.test(backup)) {
        throw invalid("backup", "Expected the backup the page showed");
      }
      const result = await run("space/restore", { backup, space: entryFolder(entry) }, cls);
      // The folder that keeps the damaged space, as the person reads it.
      const { replaced } = result as { replaced?: unknown };
      return {
        ...now(space, result),
        ...(typeof replaced === "string"
          ? { replaced: shownPath(platform, host.userHome, replaced) }
          : {}),
      };
    },
    close: async (params, cls) => {
      const space = spaceOf(params);
      const copy = params["copy"];
      // The copy the page showed, or, for a space it showed not served, its one entry not closed.
      const candidates = host.spaces.manager
        .list()
        .filter((view) => (view.id ?? view.registered) === space && view.state !== "closed");
      const shown =
        copy === undefined
          ? candidates.length === 1
            ? candidates[0]
            : undefined
          : candidates.find((view) => host.copyOf(view.entry) === copy);
      if (shown === undefined) throw changed();
      if (params["stop"] !== true) {
        const runs = (await host.blocking()).filter((run) => run.space === space).length;
        if (runs > 0) return { id: space, closed: false, runs };
      }
      const folder = entryFolder(shown.entry);
      const { not_remembered: line } = (await run("space/close", { space: folder }, cls)) as {
        not_remembered?: unknown;
      };
      // What Open folder takes to open it again, and when machine.toml could not record it, the
      // line that says a restart may open it again and what to do.
      return {
        id: space,
        name: shown.name ?? "",
        folder: shownPath(platform, host.userHome, folder),
        ...(typeof line === "string" ? { not_remembered: line } : {}),
      };
    },
    forget: async (params, cls) => {
      const space = spaceOf(params);
      const folder = params["folder"];
      // The entry the page showed not open, by its folder as the page shows it, while it still is.
      const shown = host.spaces.manager
        .list()
        .find(
          (view) =>
            (view.id ?? view.registered) === space &&
            view.state === "unavailable" &&
            view.forgotten !== true &&
            shownPath(platform, host.userHome, entryFolder(view.entry)) === folder,
        );
      if (shown === undefined) throw changed();
      await run("space/forget", { space: entryFolder(shown.entry) }, cls);
      return { id: space, folder };
    },
    backup: async (params, cls) => {
      const space = spaceOf(params);
      const views = host.spaces.manager
        .list()
        .filter((view) => (view.id ?? view.registered) === space && view.forgotten !== true);
      // The copy that is open; else any, whose refusal says why it is not.
      const shown =
        views.find((view) => view.state === "open" || view.state === "read_only") ?? views[0];
      if (shown === undefined) throw changed();
      const done = (await run("space/backup", { space: entryFolder(shown.entry) }, cls)) as {
        readonly missing?: readonly string[];
      };
      // The files the space has lost, which the backup leaves out: the page names them.
      return { id: space, ...(done.missing === undefined ? {} : { missing: done.missing }) };
    },
    tutorial: async (_params, cls) => {
      const path = p.join(host.layout.spaces, TUTORIAL_FOLDER);
      // Beside the person's one space, the tutorial keeps that one the default (space-verbs.ts).
      try {
        // Asked again, it is the one there: opened as it was left, or as it is when open.
        if (existsSync(path))
          return described(served(await verb("space/open")({ path }, cls)), host.copyOf);
        const made = described(
          await verb("space/create")({ name: TUTORIAL_SPACE, path }, cls),
          host.copyOf,
        );
        await fillTutorial(host.ops, made.id, made.copy);
        return made;
      } catch (error) {
        throw shownIn(error, host.userHome, platform);
      }
    },
    open: async (params, cls) => {
      const path = folderOf(params, "folder");
      if (path === undefined) throw invalid("folder", "Expected a folder");
      try {
        return described(served(await verb("space/open")({ path }, cls)), host.copyOf);
      } catch (error) {
        throw shownIn(error, host.userHome, platform);
      }
    },
  };
}

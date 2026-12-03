// New space and Open folder in the page: the same `space/create` and `space/open` as the command
// line, with the folder as the person reads it (the home as `~`) and the name's own proposal for
// the reference prefix and the folder, so one field and one button make a space. The spaces in the
// folder new spaces go to that this machine does not list, offered by name wherever a space is
// opened. And Settings' readable files: where they are, and their refresh, the same
// `view/rebuild` as the command line.
import { lstat, readdir } from "node:fs/promises";
import { posix, win32 } from "node:path";
import type { JsonObject } from "@ttasks/bridge/protocol";
import { AppError } from "@ttasks/contracts";
import { defaultRefPrefix, MANIFEST_FILE, readManifest, type ManifestRead } from "@ttasks/storage";
import type { ConnectionClass } from "../local/index.ts";
import { shownPath } from "./agent-apps.ts";
import { defaultSpaceFolder, type Layout } from "./paths.ts";
import { spaceVerbs, type SpaceVerbsHost } from "./space-verbs.ts";

export interface PageSpacesHost {
  readonly layout: Pick<Layout, "platform" | "spaces">;
  /** The account's home folder: `~` in a folder the page shows or sends. */
  readonly userHome: string | undefined;
  readonly spaces: SpaceVerbsHost;
  /** The copy a registered space is served as now (SpaceManager.copyOf). */
  readonly copyOf: (entry: number) => string | undefined;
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
      // A forgotten space is not on the list, so it is offered again, never opened by itself.
      const listed = host.spaces.manager.list().filter((view) => view.forgotten !== true);
      const keyOf = (folder: string) => {
        const resolved = p.resolve(folder);
        return platform === "win32" || platform === "darwin" ? resolved.toLowerCase() : resolved;
      };
      const here = new Set(listed.map((view) => keyOf(host.spaces.manager.folderOf(view.entry))));
      const ids = new Set<string | undefined>(listed.flatMap((view) => [view.id, view.registered]));
      const found: { name: string; folder: string }[] = [];
      for (const entry of entries.slice(0, FOUND_MAX)) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        const folder = p.join(spaces, entry.name);
        if (here.has(keyOf(folder))) continue;
        // Only a regular file is read: a link could name a space elsewhere, and a pipe would hold
        // the read.
        const file = await lstat(p.join(folder, MANIFEST_FILE)).catch(() => undefined);
        if (file?.isFile() !== true) continue;
        let read: ManifestRead;
        try {
          read = readManifest(folder);
        } catch {
          continue;
        }
        // Only a folder whose space.json names its space is offered: one that names none does not
        // open as a space.
        if (read.state === "missing") continue;
        if (read.state === "present") {
          const id = read.safety.space_id;
          // Another copy of a space this machine lists is a space the person has here already.
          if (id === undefined || ids.has(id)) continue;
        }
        // A description that needs a rebuild, or a newer build's space, goes by its folder's name.
        const name = read.state === "present" ? (read.manifest?.name ?? entry.name) : entry.name;
        found.push({ name, folder: shownPath(platform, host.userHome, folder) });
      }
      found.sort(
        (a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) ||
          a.folder.localeCompare(b.folder),
      );
      return { spaces: found };
    },
    open: async (params, cls) => {
      const path = folderOf(params, "folder");
      if (path === undefined) throw invalid("folder", "Expected a folder");
      try {
        return described(await verb("space/open")({ path }, cls), host.copyOf);
      } catch (error) {
        throw shownIn(error, host.userHome, platform);
      }
    },
  };
}

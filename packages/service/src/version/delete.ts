// `ttasks uninstall --delete-settings` and `--delete-data`: what the uninstall deletes of the
// person's data folder besides the program, planned before the one question and deleted after the
// service stopped and before the program goes.
//
// - settings: `config/`, `state/` and `cache/`. The spaces, their backups, `skills/` and an agent
//   work folder that is not empty stay.
// - data: that, `skills/`, the agent work folders, and each space in the data folder's own
//   `spaces/` with the backups of its own ID. A space is a folder there whose `space.json` is a
//   regular file that names it, registered here or not: what goes never depends on the
//   registration, so a run again after any stop finds the same spaces and touches no other backup.
//   The registration only names what stays.
//
// Nothing is swept: what is not one of those stays and is named. A backup folder a person chose
// is never deleted, nor anything above it while it is there. A link or a junction is removed as
// the link; `spaces/` or the backups folder that is one keeps what it leads to. Only a data folder
// that is the install's own is deleted from: the daily `~/.ttasks`, or a separate install's home
// that its install made. The deletion stops at the first failure, before the program goes, so the
// command is still there to run again.
import { lstatSync, readdirSync, readlinkSync, realpathSync, rmdirSync, rmSync } from "node:fs";
import { basename, join, posix, resolve, sep } from "node:path";
import { PRODUCT_ID } from "@ttasks/brand";
import { isId, MANIFEST_FILE, readManifest, type Id } from "@ttasks/storage";
import { fatalProblems, loadMachineConfig, MACHINE_TOML } from "../config/machine-toml.ts";
import { MACHINE_FILE } from "../hub/machine.ts";
import { removeMarkersOf, MARKS_FILE } from "../ops/marker.ts";
import { readSpaceSettings, SPACES_FOLDER } from "../hub/space-settings.ts";
import { standardSpace } from "../hub/standard-space.ts";
import { canonicalStatePath, installId, RUN_USER_BASE, type Layout } from "../hub/paths.ts";
import { INSTALL_FILE } from "./switch.ts";

export type Deletion = "settings" | "data";

/** A space in the data folder's `spaces/`: it goes with `data`, and stays with `settings`. */
interface FoundSpace {
  /** Undefined for a newer build's space, whose ID this build cannot read: its backups stay. */
  readonly id: Id<"sp"> | undefined;
  /** From its space.json; its folder's name when that cannot be read. */
  readonly name: string;
  readonly folder: string;
  /**
   * `<backups>/<id>`, when it is there, no folder a person chose is in it or around it, and no copy
   * of the space elsewhere keeps it.
   */
  readonly backups: string | undefined;
}

/** A space registered here outside `spaces/`: it stays, with its backups. */
interface ElsewhereSpace {
  readonly id: Id<"sp">;
  readonly name: string;
  readonly folder: string;
}

export interface DeletionPlan {
  readonly what: Deletion;
  readonly home: string;
  /** The data folder is the install's own to delete from. False: nothing of it is deleted. */
  readonly own: boolean;
  readonly spaces: readonly FoundSpace[];
  readonly elsewhere: readonly ElsewhereSpace[];
  /** Backup folders a person chose, with the space's name where it is known: they stay. */
  readonly chosen: readonly { readonly name: string | undefined; readonly dir: string }[];
  /** The folders that go, in the order they are named: `config`, `cache`, `skills`, `state`. */
  readonly folders: readonly { readonly name: string; readonly path: string }[];
  /** The backups folder beside the data folder, when it is one (not a link). */
  readonly backups: string | undefined;
  /** `data`: the backups folder also holds what belongs to no space that goes, which stays. */
  readonly backupsLeft: boolean;
  /** `spaces/` or the backups folder as a link: the link goes, what it leads to stays. */
  readonly links: readonly { readonly path: string; readonly target: string }[];
  /**
   * `settings`: this computer's identity, which the spaces it kept name as their writer. It stays,
   * so a new install works in them again instead of opening them read-only.
   */
  readonly identity: string | undefined;
  /** `settings`: the skills folder, when it holds something. It stays. */
  readonly skills: string | undefined;
  /** Agent work folders that are not empty: `data` deletes them, `settings` keeps them. */
  readonly workdirs: readonly string[];
  /** In the data folder or in `spaces/`, not TTasks's: it stays. */
  readonly strangers: readonly string[];
  /** `machine.toml` cannot be read, so the spaces elsewhere are not named. */
  readonly unreadable: string | undefined;
  /** A pairing whose other side keeps its record: T3 Code's, a phone's. */
  readonly pairings: { readonly t3: boolean; readonly phone: boolean };
  /** Linux: the per-user runtime folder of this install. */
  readonly runtimeDir: string | undefined;
  readonly spacesFolder: string;
  readonly state: string;
}

const lstatOf = (path: string) => {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
};

const exists = (path: string): boolean => lstatOf(path) !== undefined;

/** A folder itself, not a link or a junction to one. */
const isFolder = (path: string): boolean => lstatOf(path)?.isDirectory() === true;

const entries = (folder: string): string[] => {
  try {
    if (!isFolder(folder)) return [];
    return readdirSync(folder).sort();
  } catch {
    return [];
  }
};

/** Whether `path` is `folder` itself or below it, as the OS compares names. */
function within(path: string, folder: string, platform: NodeJS.Platform): boolean {
  const fold = (p: string) => (platform === "linux" ? resolve(p) : resolve(p).toLowerCase());
  const a = fold(path);
  const b = fold(folder);
  return a === b || a.startsWith(b.endsWith(sep) ? b : `${b}${sep}`);
}

function runtimeDirOf(layout: Layout, platform: NodeJS.Platform): string | undefined {
  const uid = process.getuid?.();
  if (platform !== "linux" || uid === undefined) return undefined;
  try {
    const id = installId(canonicalStatePath(realpathSync.native(layout.state), "linux"));
    const dir = posix.join(RUN_USER_BASE, String(uid), `${PRODUCT_ID}-${id}`);
    return exists(dir) ? dir : undefined;
  } catch {
    return undefined;
  }
}

/** The spaces in `spaces/`, as the welcome offers them. A link is never followed. */
function spacesIn(folder: string): { folder: string; id: Id<"sp"> | undefined; name: string }[] {
  return entries(folder).flatMap((name) => {
    const path = join(folder, name);
    const space = name.startsWith(".") || !isFolder(path) ? undefined : standardSpace(path, name);
    return space === undefined ? [] : [{ folder: path, ...space }];
  });
}

/**
 * The folder of each space's backups in a backups folder the person chose, for the space or as the
 * default, by space ID. Only the space's own folder in it: a chosen folder that is a home or a
 * drive's root would otherwise keep the install's own data.
 */
function chosenFolders(
  state: string,
  chosenDefault: string | undefined,
  known: Iterable<string | undefined>,
): Map<string, string> {
  const ids = new Set(known);
  for (const file of entries(join(state, SPACES_FOLDER))) {
    ids.add(file.endsWith(".json") ? file.slice(0, -".json".length) : undefined);
  }
  const chosen = new Map<string, string>();
  for (const id of ids) {
    if (!isId(id, "sp")) continue;
    const root = readSpaceSettings(state, id).backupsFolder ?? chosenDefault;
    if (root !== undefined) chosen.set(id, join(root, id));
  }
  return chosen;
}

const linkOf = (path: string) => {
  if (lstatOf(path)?.isSymbolicLink() !== true) return undefined;
  try {
    return { path, target: resolve(path, "..", readlinkSync(path)) };
  } catch {
    return { path, target: path };
  }
};

/**
 * What `what` deletes of this install's data folder. `created` is the install record's list (a
 * separate install's home is its own only when it holds "."); `program` the paths the program's
 * removal takes, which are not the person's.
 */
export function planDeletion(
  layout: Layout,
  what: Deletion,
  created: ReadonlySet<string>,
  program: readonly string[],
): DeletionPlan {
  const platform = layout.platform;
  const own = layout.home === undefined || created.has(".");
  const data = what === "data";
  // The registration names what stays elsewhere: a copy there keeps its backups. Which folders in
  // `spaces/` go never depends on it.
  const loaded = own ? loadMachineConfig(layout.config, platform) : undefined;
  const inSpaces = own ? spacesIn(layout.spaces) : [];
  const chosenById = own
    ? chosenFolders(layout.state, loaded?.config.backups.folder, [
        ...inSpaces.map((s) => s.id),
        ...(loaded?.config.spaces ?? []).map((s) => s.id),
      ])
    : new Map<string, string>();
  const chosenDirs = [...chosenById.values()];
  const unreadable =
    loaded !== undefined &&
    (loaded.unsafe !== undefined || fatalProblems(loaded.problems).length > 0)
      ? join(layout.config, MACHINE_TOML)
      : undefined;
  const elsewhere: ElsewhereSpace[] =
    loaded === undefined || unreadable !== undefined
      ? []
      : loaded.config.spaces
          .filter((s) => !within(s.path, layout.spaces, platform))
          .map((s) => {
            const read = readManifest(s.path);
            const name =
              read.state === "present" && read.manifest !== undefined
                ? read.manifest.name
                : basename(s.path);
            return { id: s.id, name, folder: s.path };
          });

  const spaces: FoundSpace[] = inSpaces.map((s) => {
    const backups = s.id === undefined ? undefined : join(layout.backups, s.id);
    const stat = backups === undefined ? undefined : lstatOf(backups);
    const keep =
      backups === undefined ||
      !isFolder(layout.backups) ||
      (stat?.isDirectory() !== true && stat?.isSymbolicLink() !== true) ||
      elsewhere.some((e) => e.id === s.id) ||
      chosenDirs.some((dir) => within(dir, backups, platform) || within(backups, dir, platform));
    return { ...s, backups: keep ? undefined : backups };
  });
  const nameOf = (id: string): string | undefined =>
    spaces.find((s) => s.id === id)?.name ?? elsewhere.find((s) => s.id === id)?.name;
  const chosen = [...chosenById].map(([id, dir]) => ({ name: nameOf(id), dir }));

  const candidates: [string, string][] = data
    ? [
        ["config", layout.config],
        ["cache", layout.cache],
        ["skills", layout.skills],
        ["state", layout.state],
      ]
    : [
        ["config", layout.config],
        ["cache", layout.cache],
        ["state", layout.state],
      ];
  const folders = own
    ? candidates.filter(([, path]) => exists(path)).map(([name, path]) => ({ name, path }))
    : [];
  const workdirs = own
    ? entries(layout.workdirs)
        .map((name) => join(layout.workdirs, name))
        .filter((path) => entries(path).length > 0)
    : [];
  const identity = join(layout.state, MACHINE_FILE);
  const going = new Set(spaces.map((s) => s.backups).filter((b) => b !== undefined));
  const backups = own && data && isFolder(layout.backups) ? layout.backups : undefined;
  const links = own && data ? [linkOf(layout.spaces), linkOf(layout.backups)] : [];
  // What is in the data folder and is not TTasks's stays, and is named.
  const known = new Set(
    [layout.config, layout.cache, layout.skills, layout.state, layout.spaces, ...program].map((p) =>
      resolve(p),
    ),
  );
  const strangers =
    own && data
      ? [
          ...entries(layout.data)
            .map((name) => join(layout.data, name))
            .filter(
              (path) =>
                !known.has(resolve(path)) && !program.some((p) => within(p, path, platform)),
            ),
          ...entries(layout.spaces)
            .map((name) => join(layout.spaces, name))
            .filter((path) => !spaces.some((s) => s.folder === path)),
        ]
      : [];
  return {
    what,
    home: layout.data,
    own,
    spaces,
    elsewhere,
    chosen,
    folders,
    backups,
    backupsLeft:
      backups !== undefined && entries(backups).some((name) => !going.has(join(backups, name))),
    links: links.filter((l) => l !== undefined),
    identity: own && !data && lstatOf(identity)?.isFile() === true ? identity : undefined,
    skills: own && !data && entries(layout.skills).length > 0 ? layout.skills : undefined,
    workdirs,
    strangers,
    unreadable,
    pairings: {
      t3: own && exists(join(layout.state, "t3", "pairing.json")),
      phone: own && exists(join(layout.state, "link.json")),
    },
    runtimeDir: own ? runtimeDirOf(layout, platform) : undefined,
    spacesFolder: layout.spaces,
    state: layout.state,
  };
}

/** What a deletion did: what went, in order, and where it stopped, when it did. */
export interface Deleted {
  readonly deleted: string[];
  readonly failed?: { readonly path: string; readonly code: string | undefined };
}

class Stop extends Error {
  readonly path: string;
  readonly code: string | undefined;
  constructor(path: string, code: string | undefined) {
    super(path);
    this.path = path;
    this.code = code;
  }
}

/** Runs one removal of `path`; its failure stops the deletion there. */
function attempt(path: string, done: string[], work: () => void): void {
  try {
    work();
  } catch (error) {
    throw new Stop(path, (error as NodeJS.ErrnoException).code);
  }
  done.push(path);
}

/**
 * Removes `path`, a link as the link (rmSync never follows one, a junction included). A folder a
 * person chose for backups stays with all that is in it, and so does each folder around it: there
 * only the rest goes.
 */
function remove(path: string, done: string[], keep: readonly string[], platform: NodeJS.Platform) {
  const stat = lstatOf(path);
  if (stat === undefined || keep.some((dir) => within(path, dir, platform))) return;
  if (!keep.some((dir) => within(dir, path, platform))) {
    attempt(path, done, () => {
      rmSync(path, { recursive: true, force: true, maxRetries: 3 });
    });
    return;
  }
  if (!stat.isDirectory()) return;
  for (const name of entries(path)) remove(join(path, name), done, keep, platform);
}

/** Removes `path` when it is an empty folder; a folder with anything in it stays. */
function removeIfEmpty(path: string, done: string[]): void {
  if (!isFolder(path) || entries(path).length > 0) return;
  attempt(path, done, () => {
    rmdirSync(path);
  });
}

/**
 * The deletion, once the service stopped and before the program goes: the markers and each space
 * with its backups, then the rest, keeping in `state` only what the program's removal still needs
 * (its receipt) and, with `settings`, this computer's identity and the agent work. Stops at the
 * first failure.
 */
export async function deleteData(
  plan: DeletionPlan,
  layout: Layout,
  personHome?: string,
): Promise<Deleted> {
  const deleted: string[] = [];
  if (!plan.own) return { deleted };
  const platform = layout.platform;
  const keep = plan.chosen.map((c) => c.dir);
  const gone = (path: string) => {
    remove(path, deleted, keep, platform);
  };
  try {
    if (plan.what === "data") {
      // Before `state` goes: what this machine marked is kept there.
      const ids = plan.spaces.map((s) => s.id).filter((id) => id !== undefined);
      deleted.push(
        ...(await removeMarkersOf(
          join(plan.state, MARKS_FILE),
          new Set(ids),
          platform,
          personHome,
        )),
      );
      for (const space of plan.spaces) {
        // Its backups first, and its space.json last: a run again still finds what is left of it.
        if (space.backups !== undefined) gone(space.backups);
        for (const name of entries(space.folder)) {
          if (name !== MANIFEST_FILE) gone(join(space.folder, name));
        }
        gone(join(space.folder, MANIFEST_FILE));
        removeIfEmpty(space.folder, deleted);
      }
      for (const link of plan.links) {
        attempt(link.path, deleted, () => {
          rmSync(link.path, { force: true });
        });
      }
      if (plan.backups !== undefined) removeIfEmpty(plan.backups, deleted);
    }
    if (plan.runtimeDir !== undefined) gone(plan.runtimeDir);
    for (const name of entries(layout.tmp)) gone(join(layout.tmp, name));
    for (const folder of plan.folders) {
      if (folder.name === "config") continue;
      if (folder.name !== "state") {
        gone(folder.path);
        continue;
      }
      for (const name of entries(folder.path)) {
        const path = join(folder.path, name);
        if (name === INSTALL_FILE || path === layout.tmp || path === plan.identity) continue;
        if (path === layout.workdirs && plan.what === "settings") {
          // The person's work stays: only the empty ones go.
          for (const work of entries(path)) removeIfEmpty(join(path, work), deleted);
          removeIfEmpty(path, deleted);
        } else gone(path);
      }
    }
    if (plan.what === "data") removeIfEmpty(layout.spaces, deleted);
    const config = plan.folders.find((f) => f.name === "config");
    if (config !== undefined) gone(config.path);
    return { deleted };
  } catch (error) {
    if (error instanceof Stop) return { deleted, failed: { path: error.path, code: error.code } };
    throw error;
  }
}

/**
 * Last, once the program went: `state/tmp`, `state` and, with `data`, the data folder, each only
 * when empty. `holding` (Windows), the folder of the program's files still in use, stays: the
 * folders around it are named for the helper that removes it once those processes ended.
 */
export function deleteBookkeeping(
  plan: DeletionPlan,
  layout: Layout,
): Deleted & { readonly later: readonly string[] } {
  const deleted: string[] = [];
  if (!plan.own) return { deleted, later: [] };
  const around = [layout.tmp, plan.state, ...(plan.what === "data" ? [plan.home] : [])];
  try {
    for (const folder of around) removeIfEmpty(folder, deleted);
  } catch (error) {
    if (error instanceof Stop) {
      return { deleted, failed: { path: error.path, code: error.code }, later: [] };
    }
    throw error;
  }
  return { deleted, later: around.filter(exists) };
}

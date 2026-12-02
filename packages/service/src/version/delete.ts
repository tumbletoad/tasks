// `ttasks uninstall --delete-settings` and `--delete-data`: what the uninstall deletes of the
// person's data folder besides the program, planned before the one question and deleted after the
// service stopped and before the program goes.
//
// - settings: what TTasks keeps about this machine and the person's choices, `config/`, `state/`
//   and `cache/`. The spaces, their backups and `skills/` stay.
// - data: that, `skills/`, each registered space whose folder is in `spaces/` with its backups, the
//   markers this machine wrote for those spaces, and the backups folder. A space registered
//   elsewhere stays with its backups, and so does a backup folder a person chose, and anything in
//   the data folder or in `spaces/` that is not TTasks's: each is named.
//
// Only a data folder that is the install's own is deleted from: the daily `~/.ttasks`, or a separate
// install's home that its install made. A home that was a folder before the install keeps all of it.
// Nothing is followed through a link or a junction: one is removed as the link. The deletion stops
// at the first failure, before the program goes, so the command is still there to run again.
import { lstatSync, readdirSync, realpathSync, rmdirSync, rmSync } from "node:fs";
import { basename, join, posix, resolve, sep } from "node:path";
import { PRODUCT_ID } from "@ttasks/brand";
import { readManifest, type Id } from "@ttasks/storage";
import { fatalProblems, loadMachineConfig, MACHINE_TOML } from "../config/machine-toml.ts";
import { removeMarkersOf, MARKS_FILE } from "../ops/marker.ts";
import { backupsFolderOf, readSpaceSettings } from "../hub/space-settings.ts";
import { canonicalStatePath, installId, RUN_USER_BASE, type Layout } from "../hub/paths.ts";
import { INSTALL_FILE } from "./switch.ts";

export type Deletion = "settings" | "data";

/** A registered space, as the deletion sees it. */
export interface PlannedSpace {
  readonly id: Id<"sp">;
  /** From its space.json; its folder's name when that cannot be read. */
  readonly name: string;
  readonly folder: string;
  /** In the data folder's `spaces/`: deleted with `data`. */
  readonly inside: boolean;
  /** Where its backups go on this machine. */
  readonly backups: string;
  /** A folder the person chose (`backup.dir`): never deleted, and forgotten with the settings. */
  readonly chosen: boolean;
}

export interface DeletionPlan {
  readonly what: Deletion;
  readonly home: string;
  /** The data folder is the install's own to delete from. False: nothing of it is deleted. */
  readonly own: boolean;
  readonly spaces: readonly PlannedSpace[];
  /** The folders that go, in their order: `config`, `cache`, `skills`, `state`, as present. */
  readonly folders: readonly { readonly name: string; readonly path: string }[];
  /** `data`: the backups folder beside the data folder, when there is one. */
  readonly backups: string | undefined;
  /** Agent work folders that are not empty: what an agent made there may be the only copy. */
  readonly workdirs: readonly string[];
  /** In the data folder or in `spaces/`, not TTasks's: it stays. */
  readonly strangers: readonly string[];
  /** A pairing whose other side keeps its record: T3 Code's, a phone's. */
  readonly pairings: { readonly t3: boolean; readonly phone: boolean };
  /** Linux: the per-user runtime folder of this install. */
  readonly runtimeDir: string | undefined;
  readonly state: string;
}

/** The registration cannot be read, so nothing is known about which spaces are where. */
export class RegistrationUnreadable extends Error {
  override readonly name = "RegistrationUnreadable";
  readonly file: string;
  constructor(file: string) {
    super(`${file} cannot be read`);
    this.file = file;
  }
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

const entries = (folder: string): string[] => {
  try {
    if (!lstatSync(folder).isDirectory()) return [];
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

/**
 * What `what` deletes of this install's data folder. `created` is the install record's list (a
 * separate install's home is its own only when it holds "."); `program` the paths the program's
 * removal takes, which are not the person's. Throws RegistrationUnreadable before anything else.
 */
export function planDeletion(
  layout: Layout,
  what: Deletion,
  created: ReadonlySet<string>,
  program: readonly string[],
): DeletionPlan {
  const platform = layout.platform;
  const own = layout.home === undefined || created.has(".");
  const loaded = loadMachineConfig(layout.config, platform);
  if (loaded.unsafe !== undefined || fatalProblems(loaded.problems).length > 0) {
    throw new RegistrationUnreadable(join(layout.config, MACHINE_TOML));
  }
  const spaces: PlannedSpace[] = loaded.config.spaces.map((s) => {
    const read = readManifest(s.path);
    const name =
      read.state === "present" && read.manifest !== undefined
        ? read.manifest.name
        : basename(s.path);
    const backups = backupsFolderOf(readSpaceSettings(layout.state, s.id), layout.backups, s.id);
    return {
      id: s.id,
      name,
      folder: s.path,
      inside: within(s.path, layout.spaces, platform),
      backups: backups.dir,
      chosen: backups.set,
    };
  });
  const data = what === "data";
  const candidates =
    what === "data"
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
    ? candidates
        .filter(([, path]) => exists(path ?? ""))
        .map(([name, path]) => ({
          name: name ?? "",
          path: path ?? "",
        }))
    : [];
  const workdirs = own
    ? entries(layout.workdirs)
        .map((name) => join(layout.workdirs, name))
        .filter((path) => entries(path).length > 0)
    : [];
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
            .filter((path) => !spaces.some((s) => s.inside && within(s.folder, path, platform))),
        ]
      : [];
  return {
    what,
    home: layout.data,
    own,
    spaces,
    folders,
    backups: own && data && exists(layout.backups) ? layout.backups : undefined,
    workdirs,
    strangers,
    pairings: {
      t3: own && exists(join(layout.state, "t3", "pairing.json")),
      phone: own && exists(join(layout.state, "link.json")),
    },
    runtimeDir: own ? runtimeDirOf(layout, platform) : undefined,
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

/** Removes `path`, a link as the link: rmSync never follows one, a junction included. */
function remove(path: string, done: string[]): void {
  if (!exists(path)) return;
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    throw new Stop(path, (error as NodeJS.ErrnoException).code);
  }
  done.push(path);
}

/** Removes `path` when it is an empty folder; a folder with anything in it stays. */
function removeIfEmpty(path: string, done: string[]): void {
  if (!exists(path) || entries(path).length > 0) return;
  try {
    rmdirSync(path);
  } catch (error) {
    throw new Stop(path, (error as NodeJS.ErrnoException).code);
  }
  done.push(path);
}

/**
 * The deletion, once the service stopped and before the program goes: the spaces, their
 * backups, the markers, then the folders, keeping in `state` only what the program's removal still
 * needs (its receipt, and `tmp` for its files in use), and the registration last. Stops at the
 * first failure.
 */
export async function deleteData(
  plan: DeletionPlan,
  layout: Layout,
  personHome?: string,
): Promise<Deleted> {
  const deleted: string[] = [];
  if (!plan.own) return { deleted };
  try {
    if (plan.what === "data") {
      const going = plan.spaces.filter((s) => s.inside);
      for (const space of going) remove(space.folder, deleted);
      for (const space of going) if (!space.chosen) remove(space.backups, deleted);
      // Before `state` goes: what this machine marked is kept there.
      deleted.push(
        ...(await removeMarkersOf(
          join(plan.state, MARKS_FILE),
          new Set(going.map((s) => s.id)),
          layout.platform,
          personHome,
        )),
      );
      if (plan.backups !== undefined) {
        // A kept space keeps its backups; everything else in the backups folder goes with it.
        const kept = new Set<string>(
          plan.spaces.filter((s) => !s.inside && !s.chosen).map((s) => s.id),
        );
        for (const name of entries(plan.backups)) {
          if (!kept.has(name)) remove(join(plan.backups, name), deleted);
        }
        removeIfEmpty(plan.backups, deleted);
      }
    }
    if (plan.runtimeDir !== undefined) remove(plan.runtimeDir, deleted);
    for (const folder of plan.folders) {
      if (folder.name === "state") {
        for (const name of entries(folder.path)) {
          if (name !== INSTALL_FILE && name !== "tmp") remove(join(folder.path, name), deleted);
        }
      } else if (folder.name !== "config") remove(folder.path, deleted);
    }
    if (plan.what === "data") removeIfEmpty(layout.spaces, deleted);
    // The registration goes last: a run again after a failure still knows which spaces stay, so
    // their backups stay too.
    const config = plan.folders.find((f) => f.name === "config");
    if (config !== undefined) {
      for (const name of entries(config.path)) {
        if (name !== MACHINE_TOML) remove(join(config.path, name), deleted);
      }
      remove(join(config.path, MACHINE_TOML), deleted);
      removeIfEmpty(config.path, deleted);
    }
    return { deleted };
  } catch (error) {
    if (error instanceof Stop) return { deleted, failed: { path: error.path, code: error.code } };
    throw error;
  }
}

/**
 * Last, once the program went: what is left of `state` and, with `data`, the data folder itself,
 * each only when empty. `holding` (Windows), the folder of the program's files still in use, stays:
 * the folders around it are named for the helper that removes it once those processes ended.
 */
export function deleteBookkeeping(
  plan: DeletionPlan,
  layout: Layout,
  holding: string | undefined,
): Deleted & { readonly later: readonly string[] } {
  const deleted: string[] = [];
  if (!plan.own) return { deleted, later: [] };
  const tmp = layout.tmp;
  const around = [tmp, plan.state, ...(plan.what === "data" ? [plan.home] : [])];
  try {
    for (const name of entries(tmp)) {
      const path = join(tmp, name);
      if (holding === undefined || resolve(path) !== resolve(holding)) remove(path, deleted);
    }
    for (const folder of around) removeIfEmpty(folder, deleted);
  } catch (error) {
    if (error instanceof Stop) {
      return { deleted, failed: { path: error.path, code: error.code }, later: [] };
    }
    throw error;
  }
  return { deleted, later: around.filter(exists) };
}

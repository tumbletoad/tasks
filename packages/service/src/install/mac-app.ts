// The daily macOS install's app: a copy of the version folder's TTasks.app at
// `~/Applications/TTasks.app`, where Spotlight, Launchpad and Finder find it and where a Dock pin
// keeps pointing. A copy, not a link: the Dock and Launch Services hold on to an app by its path,
// and a link into `current` would show the folder it names once an update switched it.
//
// The copy is this install's own only while it is exactly what this install put there: its record
// (`<state>/mac-app.json`) holds the copy's path and a digest of every file, link and folder in it.
// An app this install did not make, or one that changed since, is left as it is.
//
// The copy follows the version `current` names: `ttasks open` and the install put the new one in
// place when they differ and no window runs from it, and a copy that starts on an older build hands
// over to `ttasks open` (apps/desktop). Updates and rollbacks never touch it. It is an APFS clone of
// the version's app where the volume can make one, with the same links and modes, swapped in by two
// renames, so a Dock pin stays lit.
import { createHash, randomBytes } from "node:crypto";
import {
  constants,
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { PRODUCT_NAME } from "@ttasks/brand";
import { atomicWrite, makeDir } from "@ttasks/files";
import { readVersionManifest, sha256File } from "../version/folder.ts";
import { runningPrograms, runsFrom } from "../version/retire.ts";

/** The app's folder name, in a version folder's `app/` and in `~/Applications`. */
export const MAC_APP = `${PRODUCT_NAME}.app`;

/** Where the daily install's copy goes: `~/Applications/TTasks.app`. */
export const macAppPath = (home: string): string => join(home, "Applications", MAC_APP);

/** A version folder's own app. */
export const versionApp = (versionFolder: string): string => join(versionFolder, "app", MAC_APP);

const RECORD = "mac-app.json";

interface MacAppRecord {
  readonly path: string;
  readonly digest: string;
  /** Whether the install made `~/Applications`, which then goes with the copy when empty. */
  readonly folder_made: boolean;
}

function readRecord(state: string): MacAppRecord | undefined {
  try {
    const json = JSON.parse(readFileSync(join(state, RECORD), "utf8")) as Record<string, unknown>;
    const { path, digest, folder_made: made } = json;
    if (typeof path !== "string" || typeof digest !== "string") return undefined;
    return { path, digest, folder_made: made === true };
  } catch {
    return undefined;
  }
}

/**
 * A digest of a folder as it is: every folder, link (with its target) and file (with its mode and
 * SHA-256) by its path in it, in one order. Nothing is followed.
 */
export function treeDigest(folder: string): string {
  const hash = createHash("sha256");
  const walk = (dir: string, prefix: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const rel = `${prefix}${name}`;
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) hash.update(`l ${rel} ${readlinkSync(path)}\n`);
      else if (stat.isDirectory()) {
        hash.update(`d ${rel} ${(stat.mode & 0o7777).toString(8)}\n`);
        walk(path, `${rel}/`);
      } else if (stat.isFile()) {
        hash.update(`f ${rel} ${(stat.mode & 0o7777).toString(8)} ${sha256File(path)}\n`);
      } else hash.update(`o ${rel}\n`);
    }
  };
  walk(folder, "");
  return hash.digest("hex");
}

/** The version and build an app was made for, from its own package.json; undefined if unreadable. */
export function appBuild(app: string): string | undefined {
  try {
    const pkg = JSON.parse(
      readFileSync(join(app, "Contents", "Resources", "app", "package.json"), "utf8"),
    ) as { version?: unknown; build?: unknown };
    return typeof pkg.version === "string" && typeof pkg.build === "string"
      ? `${pkg.version} (${pkg.build})`
      : undefined;
  } catch {
    return undefined;
  }
}

/** The version and build of a version folder, from its manifest; undefined if unreadable. */
export function folderBuild(versionFolder: string): string | undefined {
  try {
    const manifest = readVersionManifest(versionFolder);
    return `${manifest.version} (${manifest.build})`;
  } catch {
    return undefined;
  }
}

const present = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/** Whether the copy at `copy` is exactly what this install put there. */
export function isOwnCopy(state: string, copy: string): boolean {
  const record = readRecord(state);
  if (record?.path !== copy) return false;
  try {
    const stat = lstatSync(copy);
    return stat.isDirectory() && !stat.isSymbolicLink() && treeDigest(copy) === record.digest;
  } catch {
    return false;
  }
}

/** Whether a window runs from the app at `app`, as `ps` lists it; any doubt is yes. */
export function windowRuns(app: string): boolean {
  const programs = runningPrograms();
  return programs === undefined || runsFrom(programs, join(app, "Contents", "MacOS"));
}

/**
 * Puts a copy of `source` at `copy`: cloned beside it under a name that is no app, then renamed in,
 * the copy it replaces renamed away first and removed after. Records it as this install's own.
 */
export function placeCopy(source: string, copy: string, state: string): void {
  const parent = dirname(copy);
  const before = readRecord(state);
  let made = before?.path === copy && before.folder_made;
  if (!existsSync(parent)) {
    makeDir(parent, 0o700, { recursive: false });
    made = true;
  }
  const hex = randomBytes(6).toString("hex");
  const staged = join(parent, `.${PRODUCT_NAME}-${hex}`);
  try {
    cpSync(source, staged, {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    });
    const digest = treeDigest(staged);
    const old = present(copy) ? join(parent, `.${PRODUCT_NAME}-old-${hex}`) : undefined;
    if (old !== undefined) renameSync(copy, old);
    try {
      renameSync(staged, copy);
    } catch (error) {
      if (old !== undefined) renameSync(old, copy);
      throw error;
    }
    atomicWrite(
      join(state, RECORD),
      `${JSON.stringify({ path: copy, digest, folder_made: made }, null, 2)}\n`,
      0o600,
    );
    if (old !== undefined) rmSync(old, { recursive: true, force: true });
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
}

/** What the daily install's copy is, against the version `current` names. */
export type CopyState =
  /** No app at the copy's path. */
  | "absent"
  /** The copy is of the version current names. */
  | "current"
  /** This install's own copy, of another version. */
  | "stale"
  /** Not this install's, or changed since: it is left as it is. */
  | "foreign";

/**
 * `current` needs only the record to name the copy and the build to match, with no digest, so an
 * open does not read the whole app; an own copy a person changed by hand then still counts as the
 * install's. Replacing or removing it needs the digest too.
 */
export function copyState(copy: string, versionFolder: string, state: string): CopyState {
  if (!present(copy)) return "absent";
  if (readRecord(state)?.path !== copy) return "foreign";
  const build = appBuild(copy);
  if (build !== undefined && build === folderBuild(versionFolder)) return "current";
  return isOwnCopy(state, copy) ? "stale" : "foreign";
}

/** What `refreshCopy` did, and the app to start. */
export interface Refreshed {
  readonly state: CopyState | "placed";
  /** The copy, unless it is not the version's own: then the version folder's app. */
  readonly app: string;
}

/**
 * Brings the copy in line with `versionFolder` (current's): puts it there when it is absent, or
 * this install's own copy of another version that no window runs from. A copy that is not this
 * install's stays, and the version folder's own app is the one to start. A version folder with no
 * app gives undefined.
 */
export function refreshCopy(
  copy: string,
  versionFolder: string,
  state: string,
  runs: (app: string) => boolean = windowRuns,
): Refreshed | undefined {
  const own = versionApp(versionFolder);
  if (!existsSync(own)) return undefined;
  const found = copyState(copy, versionFolder, state);
  if (found === "current") return { state: found, app: copy };
  if (found === "foreign") return { state: found, app: own };
  // A window of the old copy runs: it takes the request and, its service now another build's,
  // starts again through `ttasks open` once it is closed.
  if (found === "stale" && runs(copy)) return { state: found, app: copy };
  try {
    placeCopy(own, copy, state);
    return { state: "placed", app: copy };
  } catch {
    // Never the stale copy: it would hand over to `ttasks open` again.
    return { state: found, app: own };
  }
}

/** What `removeCopy` did. */
export type CopyRemoved = "removed" | "absent" | "foreign";

/**
 * Removes this install's own copy, and `~/Applications` when the install made it and it is empty
 * now. A copy that is not this install's, or changed, stays. The record goes either way.
 */
export function removeCopy(copy: string, state: string): CopyRemoved {
  const record = readRecord(state);
  let outcome: CopyRemoved;
  if (!present(copy)) outcome = "absent";
  else if (!isOwnCopy(state, copy)) outcome = "foreign";
  else {
    const aside = join(dirname(copy), `.${PRODUCT_NAME}-old-${randomBytes(6).toString("hex")}`);
    renameSync(copy, aside);
    rmSync(aside, { recursive: true, force: true });
    outcome = "removed";
  }
  if (outcome !== "foreign" && record?.folder_made === true && record.path === copy) {
    try {
      rmdirSync(dirname(copy));
    } catch {
      // Something else is in it: it stays.
    }
  }
  rmSync(join(state, RECORD), { force: true });
  return outcome;
}

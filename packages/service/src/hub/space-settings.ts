// What this machine keeps about each space, outside every space folder:
// `<state>/spaces/<space_id>.json`. These entries matter to the service now:
//
// - `backups.folder`: the backups folder the person chose for this space on Settings > Backups, in
//   place of the default. Its backups go to `<folder>/<space ID>` (backupsFolderOf).
// - `seen`: the `spaces_seen` entry, `{epoch, incarnation}`: the highest epoch this machine
//   has seen for the space. A claim and a restore in place go above it
//   (`knownEpochs`). The service records it when a writer opens the space as its authority and
//   after a claim or a restore. A stale-restore detection would add `last_seq`.
// - `synced_folder_confirmed`: the folder the person confirmed is excluded from sync ("It
//   is excluded, open anyway"), by its canonical real path, and when. Per machine and per path: a
//   space in another folder (renamed, or restored there) asks again.
// - `writer_folder`: the folder of the copy that last opened as this machine's writer, by its
//   canonical real path, and when. Copies of one space (a restored copy, claimed) share
//   this file, and at a start the copy in this folder opens first, so the copy the person last
//   wrote to keeps the writer when another copy could take it. Written at every writer open and by
//   `space open` of the copy that writes; when its folder is not listed, `seen` decides (spaces.ts).
// - `failed_migrations`: the migrations that failed on this machine, each with the
//   product build that tried, the revision it was to reach, the state of the database it was tried
//   on (its revision, epoch, incarnation and last_seq), its code, its barrier backup's name and
//   when. No path and no text of the person. A later open by the same build on the same state does
//   not try again (spaces.ts). A list rather than one entry: two folders can hold one space (a
//   restored copy, claimed), and each state that failed is remembered on its own. Only the newest
//   MAX_FAILED_MIGRATIONS of the current build are kept. An entry that does not read back whole is
//   no entry: the open then tries again, behind a new barrier backup, which is the safe direction.
// - `last_migration`: the newest migration that succeeded here: its revisions, when, and its
//   barrier backup's name and folder. The space list and doctor show it, so a person who misses
//   something after an update knows what changed and which backup is from just before.
//
// Beside this file, in the same folder, the readable files keep their record for each folder that
// holds the space (`<space_id>.<folder key>.files.json`, filesRecordOf): the files' worker of that
// folder writes it, nothing else. Per folder, because the record says what was placed in one
// folder's `view/`: two folders that hold one space (a restored copy, claimed) never share one.
//
// Fields this module does not know are kept when it writes the file.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
  isId,
  makeDurableFolder,
  NODE_IO,
  type FileIo,
  type Id,
  type MigrationAttempt,
} from "@ttasks/storage";
import { atomicWrite, makeDir } from "./files.ts";

export const SPACES_FOLDER = "spaces";
const MAX_BYTES = 64 * 1024;
const MAX_PATH = 4096;
/** The failed migrations kept for a space: the newest, all of one build. */
const MAX_FAILED_MIGRATIONS = 8;

export interface Seen {
  readonly epoch: number;
  readonly incarnation: Id<"ai">;
}

/** A product build: its version and its build label (hub/build.ts). */
export interface BuildIdentity {
  readonly version: string;
  readonly build: string;
}

/**
 * A migration that failed on this machine: the build that tried it, and the state
 * of the database it was tried on as the migration runner reported it (MigrationAttempt).
 * Revisions are user_version values.
 */
export interface FailedMigration {
  readonly build: BuildIdentity;
  readonly from: number;
  readonly to: number;
  readonly epoch: number;
  readonly incarnation: Id<"ai">;
  readonly lastSeq: number;
  /** The code it failed with, one of FAILED_MIGRATION_CODES. */
  readonly code: string;
  /** The barrier backup's name, when one was taken. */
  readonly backup?: string;
}

/** The codes of a failed migration: the writer's refusals the hub serves as migration_failed. */
const FAILED_MIGRATION_CODES: readonly string[] = [
  "BACKUP_FAILED",
  "BUNDLE_LIMIT_EXCEEDED",
  "MIGRATION_FAILED",
  "SPACE_CHANGED",
];

export interface SpaceSettings {
  /** The backups folder the person chose for this space, when one is set and is an absolute path. */
  readonly backupsFolder?: string;
  readonly seen?: Seen;
  /** The canonical folder the person confirmed is excluded from sync. */
  readonly syncedFolderConfirmed?: string;
  /** The canonical folder of the copy that last opened as this machine's writer. */
  readonly writerFolder?: string;
  /** The migrations that failed here and read back whole, oldest first. */
  readonly failedMigrations?: readonly FailedMigration[];
  /** The newest migration this machine ran on the space. */
  readonly lastMigration?: LastMigration;
}

/**
 * A migration that succeeded here: the revisions (`major.minor`), when, and the barrier backup
 * taken just before it, by name, so a person who misses something knows there is one to go back to.
 */
export interface LastMigration {
  readonly from: string;
  readonly to: string;
  readonly at: string;
  readonly backup?: string;
  /** The folder that backup went to. */
  readonly backup_folder?: string;
}

/**
 * The backups folders of this computer: TTasks' own, beside its home (paths.ts), and the default the
 * person chose (machine.toml `[backups] folder`), when they chose one.
 */
export interface BackupRoots {
  readonly own: string;
  readonly chosen?: string | undefined;
}

/**
 * Where a space's backups go: `<backups folder>/<space ID>`, in every backups folder, so two spaces
 * never share one. `own`: the backups folder is TTasks' own, which this service alone writes.
 */
export interface SpaceBackups {
  /** The backups folder. */
  readonly root: string;
  /** The space's folder in it. */
  readonly dir: string;
  readonly own: boolean;
}

/**
 * The folder a person is told of when backups cannot go: a chosen folder as they chose it, which
 * TTasks never makes, else the space's folder in TTasks' own.
 */
export const missingFolderOf = (folder: SpaceBackups): string =>
  folder.own ? folder.dir : folder.root;

/** The space's folder in its own backups folder, else in the chosen default, else in TTasks' own. */
export function backupsFolderOf(
  settings: SpaceSettings,
  roots: BackupRoots,
  spaceId: Id<"sp">,
): SpaceBackups {
  const root = settings.backupsFolder ?? roots.chosen ?? roots.own;
  return { root, dir: join(root, spaceId), own: root === roots.own };
}

/**
 * The folder a backup is about to be written to, made when it is not there yet, with each new
 * folder's entry synced in its parent, so a power loss cannot keep an upgrade and lose the folder of
 * the backup from before it. A chosen backups folder is never made: it may be on a drive that is not
 * connected, and a folder made in its place is one nobody looks in. When the folder cannot be had:
 * undefined, and the backups folder is not there.
 */
export function readyBackupsFolder(folder: SpaceBackups, io: FileIo = NODE_IO): string | undefined {
  try {
    if (!folder.own && !isFolder(folder.root)) return undefined;
    // In a chosen folder, only the space's own folder is made: never the chosen one in its place.
    makeDurableFolder(folder.dir, io, folder.own);
    return folder.dir;
  } catch {
    return undefined;
  }
}

/** Whether a backups folder is there now: a chosen one on a drive that is away is not. */
export function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

const fileOf = (state: string, spaceId: Id<"sp">): string =>
  join(state, SPACES_FOLDER, `${spaceId}.json`);

/**
 * The key of a space's folder for its readable files' record: the start of the SHA-256 of its full
 * path, compared as the service compares folders (without case on Windows and macOS). No path is
 * stored, so the state folder never holds one.
 */
function folderKey(folder: string, platform: NodeJS.Platform = process.platform): string {
  const full = resolve(folder);
  const text = platform === "win32" || platform === "darwin" ? full.toLowerCase() : full;
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

/** The space's readable files' record (@ttasks/projection), one per folder that holds the space. */
export const filesRecordOf = (state: string, spaceId: Id<"sp">, folder: string): string =>
  join(state, SPACES_FOLDER, `${spaceId}.${folderKey(folder)}.files.json`);

/** The file's object, or an empty one when it is missing, too large or not an object. */
function readRecord(path: string): Record<string, unknown> {
  try {
    const text = readFileSync(path, "utf8");
    if (text.length > MAX_BYTES) return {};
    const value = JSON.parse(text) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** A build's version or label: short and plain (scripts/build checks the real ones). */
const BUILD_WORD = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
/** A revision, `major.minor` (schema.ts encodes it as major × 1000 + minor). */
const REVISION = /^(0|[1-9][0-9]{0,6})\.(0|[1-9][0-9]{0,2})$/;
/** A barrier backup's name (storage's backup names), never a path. */
const BACKUP_NAME = /^pre-migrate-[0-9A-Za-z.-]{1,100}$/;

const revisionText = (userVersion: number): string =>
  `${String(Math.floor(userVersion / 1000))}.${String(userVersion % 1000)}`;

function revisionOf(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = REVISION.exec(value);
  if (match === null) return undefined;
  const userVersion = Number(match[1]) * 1000 + Number(match[2]);
  return userVersion > 0 ? userVersion : undefined;
}

/** One `failed_migrations` entry, or undefined when any part of it is missing or wrong. */
function failedMigrationOf(value: unknown): FailedMigration | undefined {
  if (!isRecord(value)) return undefined;
  const build = value["build"];
  const version = isRecord(build) ? build["version"] : undefined;
  const label = isRecord(build) ? build["build"] : undefined;
  const from = revisionOf(value["from"]);
  const to = revisionOf(value["to"]);
  const { epoch, incarnation, code, backup } = value;
  const lastSeq = value["last_seq"];
  if (
    typeof version !== "string" ||
    !BUILD_WORD.test(version) ||
    typeof label !== "string" ||
    !BUILD_WORD.test(label) ||
    from === undefined ||
    to === undefined ||
    to <= from ||
    !isCount(epoch) ||
    !isId(incarnation, "ai") ||
    !isCount(lastSeq) ||
    typeof code !== "string" ||
    !FAILED_MIGRATION_CODES.includes(code) ||
    (backup !== undefined && (typeof backup !== "string" || !BACKUP_NAME.test(backup)))
  ) {
    return undefined;
  }
  return {
    build: { version, build: label },
    from,
    to,
    epoch,
    incarnation,
    lastSeq,
    code,
    ...(backup === undefined ? {} : { backup }),
  };
}

/** `last_migration`, or undefined when any part of it is missing or wrong. */
function lastMigrationOf(value: unknown): LastMigration | undefined {
  if (!isRecord(value)) return undefined;
  const { from, to, at, backup, backup_folder: folder } = value;
  const fromRevision = revisionOf(from);
  const toRevision = revisionOf(to);
  if (
    typeof from !== "string" ||
    typeof to !== "string" ||
    fromRevision === undefined ||
    toRevision === undefined ||
    toRevision <= fromRevision ||
    typeof at !== "string" ||
    !Number.isFinite(Date.parse(at)) ||
    (backup !== undefined && (typeof backup !== "string" || !BACKUP_NAME.test(backup)))
  ) {
    return undefined;
  }
  return {
    from,
    to,
    at: new Date(Date.parse(at)).toISOString(),
    ...(backup === undefined ? {} : { backup }),
    ...(backup !== undefined &&
    typeof folder === "string" &&
    folder.length <= MAX_PATH &&
    isAbsolute(folder)
      ? { backup_folder: folder }
      : {}),
  };
}

/**
 * Records a migration that succeeded on this machine: from and to (user_version values), its
 * barrier backup's name and folder. Other fields are kept.
 */
export function recordMigration(
  state: string,
  spaceId: Id<"sp">,
  migration: {
    readonly from: number;
    readonly to: number;
    readonly backup?: string;
    readonly backupFolder?: string;
  },
  now: Date = new Date(),
): void {
  const path = fileOf(state, spaceId);
  const record = readRecord(path);
  makeDir(join(state, SPACES_FOLDER), 0o700);
  const next = {
    format: 1,
    ...record,
    last_migration: {
      from: revisionText(migration.from),
      to: revisionText(migration.to),
      at: now.toISOString(),
      ...(migration.backup === undefined ? {} : { backup: migration.backup }),
      ...(migration.backupFolder === undefined ? {} : { backup_folder: migration.backupFolder }),
    },
  };
  atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`);
}

/** The entries of `failed_migrations` that read back whole, at most MAX_FAILED_MIGRATIONS. */
function failedMigrationsOf(value: unknown): FailedMigration[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(-MAX_FAILED_MIGRATIONS)
    .map(failedMigrationOf)
    .filter((entry) => entry !== undefined);
}

/** A space's machine-local settings, each field checked; a bad field is left out. */
export function readSpaceSettings(state: string, spaceId: Id<"sp">): SpaceSettings {
  const record = readRecord(fileOf(state, spaceId));
  const backups = record["backups"];
  const dir = isRecord(backups) ? backups["folder"] : undefined;
  const seen = record["seen"];
  const epoch = isRecord(seen) ? seen["epoch"] : undefined;
  const incarnation = isRecord(seen) ? seen["incarnation"] : undefined;
  const confirmed = record["synced_folder_confirmed"];
  const confirmedPath = isRecord(confirmed) ? confirmed["path"] : undefined;
  const writer = record["writer_folder"];
  const writerPath = isRecord(writer) ? writer["path"] : undefined;
  const failed = failedMigrationsOf(record["failed_migrations"]);
  const migrated = lastMigrationOf(record["last_migration"]);
  return {
    ...(typeof dir === "string" && dir.length <= MAX_PATH && isAbsolute(dir)
      ? { backupsFolder: dir }
      : {}),
    ...(typeof epoch === "number" &&
    Number.isSafeInteger(epoch) &&
    epoch >= 0 &&
    isId(incarnation, "ai")
      ? { seen: { epoch, incarnation } }
      : {}),
    ...(typeof confirmedPath === "string" &&
    confirmedPath.length <= MAX_PATH &&
    isAbsolute(confirmedPath)
      ? { syncedFolderConfirmed: confirmedPath }
      : {}),
    ...(typeof writerPath === "string" && writerPath.length <= MAX_PATH && isAbsolute(writerPath)
      ? { writerFolder: writerPath }
      : {}),
    ...(failed.length === 0 ? {} : { failedMigrations: failed }),
    ...(migrated === undefined ? {} : { lastMigration: migrated }),
  };
}

/**
 * Records that the copy in the folder `canonicalPath` (canonicalFolder in spaces.ts) opened as this
 * machine's writer. Writes only when another folder was recorded; other fields are kept. Returns
 * whether the file changed.
 */
export function recordWriterFolder(
  state: string,
  spaceId: Id<"sp">,
  canonicalPath: string,
  now: Date = new Date(),
): boolean {
  if (readSpaceSettings(state, spaceId).writerFolder === canonicalPath) return false;
  const path = fileOf(state, spaceId);
  const record = readRecord(path);
  makeDir(join(state, SPACES_FOLDER), 0o700);
  const next = {
    format: 1,
    ...record,
    writer_folder: { path: canonicalPath, at: now.toISOString() },
  };
  atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`);
  return true;
}

/**
 * Records that the person confirmed the folder `canonicalPath` (canonicalFolder in spaces.ts) is
 * excluded from sync, for this space on this machine. Other fields are kept.
 */
export function recordSyncedConfirmed(
  state: string,
  spaceId: Id<"sp">,
  canonicalPath: string,
  now: Date = new Date(),
): void {
  const path = fileOf(state, spaceId);
  const record = readRecord(path);
  makeDir(join(state, SPACES_FOLDER), 0o700);
  const next = {
    format: 1,
    ...record,
    synced_folder_confirmed: { path: canonicalPath, at: now.toISOString() },
  };
  atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`);
}

/**
 * Records the backups folder the person chose for this space, or none: the space then follows the
 * default. Other fields are kept.
 */
export function recordBackupsFolder(
  state: string,
  spaceId: Id<"sp">,
  folder: string | undefined,
): void {
  const path = fileOf(state, spaceId);
  const record = readRecord(path);
  makeDir(join(state, SPACES_FOLDER), 0o700);
  const next: Record<string, unknown> = { format: 1, ...record };
  if (folder === undefined) delete next["backups"];
  else next["backups"] = { folder };
  atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`);
}

/** The epochs to pass a claim or a restore in place as `knownEpochs`. */
export const knownEpochs = (settings: SpaceSettings): number[] =>
  settings.seen === undefined ? [] : [settings.seen.epoch];

/**
 * Records an authority this machine has seen for the space, when its epoch is at least the one
 * recorded: the highest epoch only ever goes up. Returns whether the file changed.
 */
export function recordSeen(state: string, spaceId: Id<"sp">, seen: Seen): boolean {
  const path = fileOf(state, spaceId);
  const record = readRecord(path);
  const known = readSpaceSettings(state, spaceId).seen;
  if (known !== undefined) {
    if (known.epoch > seen.epoch) return false;
    if (known.epoch === seen.epoch && known.incarnation === seen.incarnation) return false;
  }
  makeDir(join(state, SPACES_FOLDER), 0o700);
  const next = {
    format: 1,
    ...record,
    seen: { epoch: seen.epoch, incarnation: seen.incarnation },
  };
  atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`);
  return true;
}

/** The state of a database a migration was tried on: what a failed migration's entry names. */
export interface TriedState {
  readonly from: number;
  readonly epoch: number;
  readonly incarnation: string;
  readonly lastSeq: number;
}

const sameBuild = (a: BuildIdentity, b: BuildIdentity): boolean =>
  a.version === b.version && a.build === b.build;

/** Whether `failure` records a migration that `build` tried on the state `on`. */
export const failedOn = (failure: FailedMigration, build: BuildIdentity, on: TriedState): boolean =>
  sameBuild(failure.build, build) &&
  failure.from === on.from &&
  failure.epoch === on.epoch &&
  failure.incarnation === on.incarnation &&
  failure.lastSeq === on.lastSeq;

/**
 * Records that `build` tried to migrate the space on the state `attempt` names and that it failed
 * with `code`. The entries of other builds go, an entry for the same state is
 * replaced, and the newest MAX_FAILED_MIGRATIONS stay. Other fields are kept.
 */
export function recordFailedMigration(
  state: string,
  spaceId: Id<"sp">,
  build: BuildIdentity,
  attempt: MigrationAttempt,
  code: string,
  now: Date = new Date(),
): void {
  const path = fileOf(state, spaceId);
  const record = readRecord(path);
  const listed: unknown = record["failed_migrations"];
  const entries: readonly unknown[] = Array.isArray(listed) ? (listed as unknown[]) : [];
  // Kept as they are, with the time each was recorded.
  const kept = entries.filter((value) => {
    const entry = failedMigrationOf(value);
    return entry !== undefined && sameBuild(entry.build, build) && !failedOn(entry, build, attempt);
  });
  const entry = {
    build: { version: build.version, build: build.build },
    from: revisionText(attempt.from),
    to: revisionText(attempt.to),
    epoch: attempt.epoch,
    incarnation: attempt.incarnation,
    last_seq: attempt.lastSeq,
    code,
    ...(attempt.backup === undefined ? {} : { backup: attempt.backup }),
    at: now.toISOString(),
  };
  makeDir(join(state, SPACES_FOLDER), 0o700);
  const next = {
    format: 1,
    ...record,
    failed_migrations: [...kept, entry].slice(-MAX_FAILED_MIGRATIONS),
  };
  atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`);
}

/**
 * Forgets the space's failed migrations: after a successful migration or a restore in place.
 * Writes only when the file names some; other fields are kept. Returns whether
 * the file changed.
 */
export function clearFailedMigrations(state: string, spaceId: Id<"sp">): boolean {
  const path = fileOf(state, spaceId);
  const record = readRecord(path);
  if (!Object.hasOwn(record, "failed_migrations")) return false;
  const next = Object.fromEntries(
    Object.entries(record).filter(([key]) => key !== "failed_migrations"),
  );
  atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`);
  return true;
}

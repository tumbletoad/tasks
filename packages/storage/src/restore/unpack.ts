// Unpacking a backup or an export bundle into a new database file,
// with every check a restore makes before its first write. Nothing is used before every check
// passed. No space.json is written here: the restore writes it from the database after its first
// write (restore.ts), because the database wins and a bundle's is checked, never kept.
//
// A backup (`.db.gz` beside its sidecar) is read through both files held open (backup/read.ts:
// the files, the sidecar, the BundlePolicy while it streams, both digests). An export bundle
// (`.zip`) is read with bundle/read.ts, which checks the archive, its layout and every file against
// export.json while it streams; `space.db` and the attachments are unpacked, everything else only
// verified, and its space.json must name the space its database holds.
//
// Then one function decides for both (acceptRestored): the database passes integrity_check and
// agrees with what its source records (space, epoch, incarnation, last commit, revision, rows per
// table), its space row holds at most SPACE_ROW_MAX_BYTES, the revision is one this build knows and
// not newer, the space's format is its
// revision's, and its tables, indexes and views are exactly its revision's (backup/snapshot.ts
// requireOwnSchema).
//
// Last, the files the database names (attachments/named.ts) are brought into the copy's folder: a
// backup's from the store its backups folder keeps, a bundle's from the archive, and for a restore
// in place, a file either lacks from the live space's store. A file found nowhere whole stops
// nothing: the rows are restored, and the result names those files. A trial restore only checks a
// backup's files where they are.
import { basename, dirname, join } from "node:path";
import { misuse, StorageError, type MissingFile } from "../errors.ts";
import { removeQuietly } from "../files.ts";
import { DATABASE_FILE, MANIFEST_FILE } from "../manifest.ts";
import { stepPosition } from "../migrate/steps.ts";
import { openReader } from "../open.ts";
import type { SpaceRow } from "../rows.ts";
import type { Revision, SchemaStep } from "../schema.ts";
import type { CheckedDriver } from "../startup-check.ts";
import { SCHEMA_STEPS } from "../../migrations/index.ts";
import { BUNDLE_POLICY, checkFreeSpace, freeBytes, type BundlePolicy } from "../backup/policy.ts";
import { missingFiles, namedFiles, type NamedFile } from "../attachments/named.ts";
import { fillStore, holdsWhole, storedName, storedSize } from "../attachments/store.ts";
import { holdBackup, inflateBackup } from "../backup/read.ts";
import { DATA_SUFFIX, readSidecar, SIDECAR_SUFFIX, type BackupSidecar } from "../backup/sidecar.ts";
import { checkSnapshot, requireOwnSchema, type SnapshotFacts } from "../backup/snapshot.ts";
import type { ExportManifest } from "../bundle/export-file.ts";
import { bundleInvalid, readBundle } from "../bundle/read.ts";
import { backupFault } from "./fault.ts";

export interface UnpackSeams {
  policy?: BundlePolicy;
  steps?: readonly SchemaStep[];
  /** Free bytes for the folder. Default: the file system's. */
  freeBytes?: (folder: string) => number;
  /**
   * Runs once a backup's two files are both open, before either is read (backup/read.ts): a test
   * removes them there, as retention could.
   */
  held?: (backupFile: string) => void | Promise<void>;
}

/** What a restore came from: a backup with its sidecar, or a bundle with its export.json. */
export type RestoreSource =
  { kind: "backup"; sidecar: BackupSidecar } | { kind: "bundle"; manifest: ExportManifest };

export interface Unpacked {
  space: SpaceRow;
  revision: Revision;
  step: SchemaStep;
  source: RestoreSource;
  /** The rows whose file was found nowhere whole, by name. */
  missing: readonly MissingFile[];
}

/** What becomes of the files the copy's database names (see the header). */
export interface FilesTo {
  /** Copied into the copy's folder; false for a trial, which checks a backup's where they are. */
  readonly copy: boolean;
  /** The live space's folder, whose store gives a file the backup or bundle lacks. */
  readonly live?: string;
}

export interface UnpackOptions {
  busyTimeoutMs?: number;
}

/**
 * Where an unpacked copy goes: its new database file, and for a bundle the folder its attachments
 * go to, which is the database's own folder (`db` is `<folder>/space.db`).
 */
export interface CopyPlace {
  db: string;
  folder: string;
}

/** A copy's place in a staging folder: `<staging>/space.db`. */
export const inFolder = (staging: string): CopyPlace => ({
  db: join(staging, DATABASE_FILE),
  folder: staging,
});

/** Whether a file is an export bundle, by its name: a backup is a `.db.gz`. */
export const isBundleFile = (file: string): boolean => /\.zip$/i.test(file);

/**
 * Unpacks the backup or bundle `file` into `place` and verifies it. On failure the caller removes
 * what it unpacked: the database and its side files, and a bundle's attachments.
 */
export async function unpackAny(
  checked: CheckedDriver,
  file: string,
  place: CopyPlace,
  options: UnpackOptions,
  seams: UnpackSeams,
  files: FilesTo,
): Promise<Unpacked> {
  return isBundleFile(file)
    ? unpackBundle(checked, file, place, options, seams, files)
    : unpackBackup(checked, file, place, options, seams, files);
}

const backupInvalid = (why: string): StorageError =>
  new StorageError("BACKUP_INVALID", `The backup does not verify: ${why}`);

const busy = (options: UnpackOptions): { busyTimeoutMs?: number } =>
  options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs };

/**
 * Unpacks the backup `backupFile` (a `.db.gz` beside its sidecar) into `place`, its two files held
 * open until the database is done.
 */
export async function unpackBackup(
  checked: CheckedDriver,
  backupFile: string,
  place: CopyPlace,
  options: UnpackOptions,
  seams: UnpackSeams = {},
  files: FilesTo = { copy: false },
): Promise<Unpacked> {
  const { db } = place;
  const policy = seams.policy ?? BUNDLE_POLICY;
  const steps = seams.steps ?? SCHEMA_STEPS;
  const held = holdBackup(backupFile, policy);
  try {
    // An older build's backup is refused from its sidecar, before it costs an inflation.
    if (stepPosition(steps, held.sidecar.user_version).state === "unknown") {
      throw olderBackup("backup");
    }
    await seams.held?.(backupFile);
    await inflateBackup(held, db, {
      policy,
      ...(seams.freeBytes === undefined ? {} : { freeBytes: seams.freeBytes }),
    });
    const { sidecar } = held;
    const facts = factsOf(checked, db, options, backupInvalid);
    const step = acceptRestored(checked, facts, sidecar, steps, {
      noun: "backup",
      record: "its sidecar",
      invalid: backupInvalid,
    });
    const store = dirname(backupFile);
    const missing = files.copy
      ? bringFiles(checked, place, options, seams, files, [store], () => false)
      : bringFiles(checked, place, options, seams, files, [], (f) =>
          holdsWhole(store, f.sha256, f.size),
        );
    return {
      space: facts.space,
      revision: step.revision,
      step,
      source: { kind: "backup", sidecar },
      missing,
    };
  } finally {
    held.close();
  }
}

/** Unpacks the export bundle `bundleFile` (a `.zip`) into `place`. */
async function unpackBundle(
  checked: CheckedDriver,
  bundleFile: string,
  place: CopyPlace,
  options: UnpackOptions,
  seams: UnpackSeams,
  files: FilesTo,
): Promise<Unpacked> {
  if (place.db !== join(place.folder, DATABASE_FILE)) {
    throw misuse("A bundle unpacks its database into its attachments' folder");
  }
  const policy = seams.policy ?? BUNDLE_POLICY;
  const { db, folder } = place;
  const { manifest, kept, damaged } = await readBundle(bundleFile, policy, {
    extractTo: (name, kind) =>
      kind === "database"
        ? db
        : kind === "attachment"
          ? join(folder, ...name.split("/"))
          : undefined,
    keep: [MANIFEST_FILE],
    freeFolder: folder,
    ...(seams.freeBytes === undefined ? {} : { freeBytes: seams.freeBytes }),
  });
  if (!Object.hasOwn(manifest.files, DATABASE_FILE)) throw bundleInvalid("it holds no space.db");
  const spaceJson = kept.get(MANIFEST_FILE);
  if (spaceJson === undefined) throw bundleInvalid("it holds no space.json");

  const facts = factsOf(checked, db, options, bundleInvalid);
  const step = acceptRestored(
    checked,
    facts,
    {
      space_id: manifest.space_id,
      epoch: manifest.epoch,
      incarnation: manifest.incarnation,
      seq: manifest.seq,
      user_version: manifest.user_version,
      counts: manifest.counts,
    },
    seams.steps ?? SCHEMA_STEPS,
    { noun: "bundle", record: "export.json", invalid: bundleInvalid },
  );
  let named: unknown;
  try {
    named = (JSON.parse(UTF8.decode(spaceJson)) as Record<string, unknown> | null)?.["space_id"];
  } catch {
    named = undefined;
  }
  if (named !== facts.space.spaceId) throw bundleInvalid("its space.json names another space");
  // read.ts checked each file's content against the hash its name carries; a damaged one is not
  // brought, and comes from the live space when restoring in place.
  const missing = bringFiles(checked, place, options, seams, files, [], (f) => {
    const name = storedName(f.sha256);
    return manifest.files[name]?.size === f.size && !damaged.has(name);
  });
  return {
    space: facts.space,
    revision: step.revision,
    step,
    source: { kind: "bundle", manifest },
    missing,
  };
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * The unpacked database's facts. Its bytes matched what the source records, so a finding about its
 * content (fault.ts) means the source was bad when written; any other failure passes on as itself.
 */
function factsOf(
  checked: CheckedDriver,
  db: string,
  options: UnpackOptions,
  invalid: (why: string) => StorageError,
): SnapshotFacts {
  try {
    return checkSnapshot(checked, db, options.busyTimeoutMs);
  } catch (error) {
    if (backupFault(error) !== "damaged") throw error;
    throw invalid(`its database does not check (${(error as StorageError).code})`);
  }
}

/** What a backup's sidecar or a bundle's export.json records of the database. */
interface Recorded {
  space_id: string;
  epoch: number;
  incarnation: string;
  seq: number;
  user_version: number;
  counts: Record<string, number>;
}

const sameCounts = (a: Record<string, number>, b: Record<string, number>): boolean => {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
  );
};

/**
 * The most a space row may hold for a restore to take it: the restore's
 * first write rewrites the row, twice with its trial claim, so the log and the growth of that write
 * stay a few MiB, which the free-space reserve covers. TTasks's own writes keep the row far smaller:
 * a name of at most 100 characters and about 260 bytes of lineage per claim.
 */
export const SPACE_ROW_MAX_BYTES = 1024 * 1024;

/**
 * The checks every restore makes of an unpacked database before it writes to it, for a backup and
 * a bundle alike (see the header). Returns the revision's step.
 */
function acceptRestored(
  checked: CheckedDriver,
  facts: SnapshotFacts,
  recorded: Recorded,
  steps: readonly SchemaStep[],
  source: { noun: string; record: string; invalid: (why: string) => StorageError },
): SchemaStep {
  const { space } = facts;
  if (
    facts.userVersion !== recorded.user_version ||
    space.spaceId !== recorded.space_id ||
    space.authority.epoch !== recorded.epoch ||
    space.authority.incarnation !== recorded.incarnation ||
    space.lastSeq !== recorded.seq ||
    !sameCounts(facts.counts, recorded.counts)
  ) {
    throw source.invalid(`its database differs from ${source.record}`);
  }
  if (facts.spaceRowBytes > SPACE_ROW_MAX_BYTES) {
    throw source.invalid("its space row is larger than a space's");
  }
  const position = stepPosition(steps, facts.userVersion);
  if (position.state === "newer") {
    throw new StorageError(
      "SPACE_TOO_NEW",
      `The ${source.noun}'s schema is newer than this build writes`,
    );
  }
  if (position.state === "unknown") throw olderBackup(source.noun);
  const { step } = position;
  if (space.format.major !== step.format.major || space.format.minor !== step.format.minor) {
    throw new StorageError("SPACE_INVALID", "The space format does not match its schema revision");
  }
  try {
    requireOwnSchema(checked, facts.schema, facts.userVersion, steps);
  } catch (error) {
    if (!(error instanceof StorageError) || error.code !== "SPACE_SCHEMA_FOREIGN") throw error;
    throw source.invalid("its database's schema is not its revision's");
  }
  return step;
}

/**
 * The rows of the files the database at `place.db` names that `have` does not find, nor do the
 * stores `from` and, when restoring in place, the live space's (see the header) bring. Before the
 * first copy, the free disk space, less the policy's reserve, must hold every file a store offers.
 */
function bringFiles(
  checked: CheckedDriver,
  place: CopyPlace,
  options: UnpackOptions,
  seams: UnpackSeams,
  files: FilesTo,
  from: readonly string[],
  have: (file: NamedFile) => boolean,
): MissingFile[] {
  const conn = openReader(checked, place.db, busy(options));
  try {
    const wanted = namedFiles(conn).filter((f) => !have(f));
    if (wanted.length === 0) return [];
    const stores = files.copy ? [...from, ...(files.live === undefined ? [] : [files.live])] : [];
    const offered = wanted.filter((f) => stores.some((s) => storedSize(s, f.sha256) === f.size));
    if (offered.length > 0) {
      checkFreeSpace(
        offered.reduce((sum, f) => sum + f.size, 0),
        (seams.freeBytes ?? freeBytes)(place.folder),
        seams.policy ?? BUNDLE_POLICY,
      );
    }
    const lost = wanted
      .filter((f) => !stores.some((s) => fillStore(s, place.folder, f.sha256, f.size) === "copied"))
      .map((f) => f.sha256);
    return missingFiles(conn, lost);
  } finally {
    conn.close();
    for (const path of [`${place.db}-wal`, `${place.db}-shm`]) removeQuietly(path);
  }
}

/** Removes an unpacked database file and the files SQLite keeps beside it. */
export function removeDatabase(db: string): void {
  for (const path of [db, `${db}-wal`, `${db}-shm`, `${db}-journal`]) removeQuietly(path);
}

/** A backup or bundle of a revision no registered step made: an older build's. */
const olderBackup = (noun: string): StorageError =>
  new StorageError(
    "SPACE_VERSION_UNKNOWN",
    `An older build made this ${noun}, in a format this build does not restore: that build still restores it`,
  );

/**
 * Refuses a backup whose own sidecar names a revision no registered step made, before a restore in
 * place takes the destination's lock: an older build's backup is never restored, and its space's
 * folder is not touched for it. A sidecar that does not read is left to the restore's own checks.
 */
export function refuseOlderBackup(backupFile: string, steps: readonly SchemaStep[]): void {
  const name = basename(backupFile);
  if (!name.endsWith(DATA_SUFFIX)) return;
  const sidecar = join(
    dirname(backupFile),
    `${name.slice(0, -DATA_SUFFIX.length)}${SIDECAR_SUFFIX}`,
  );
  const read = readSidecar(sidecar, BUNDLE_POLICY.maxOtherFileBytes);
  if (read.state !== "ok") return;
  if (stepPosition(steps, read.sidecar.user_version).state === "unknown") {
    throw olderBackup("backup");
  }
}

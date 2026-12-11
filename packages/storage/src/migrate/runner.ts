// The migration runner on PRAGMA user_version, behind a barrier backup.
//
// Where it runs. A space is migrated only by its own writer, before that writer takes any request:
// the storage worker's openSpaceWriter (worker/client.ts, worker/host.ts) claims the space for its
// process, opens the writer, and when the space's revision is older than the build's, runs
// migrateOpened on that writer's connection before it attaches the write path. So a migration
// never runs beside the space's writer, and the service's hub has one call that opens a space for
// writing
// and migrates it first. migrateSpace opens its own writer in the calling thread, without a claim,
// as openSpace does: for tests and tools that work on a closed space.
//
// When a space's revision is older than the build's latest:
// 1. The runner notes PRAGMA data_version on the writer's connection, then takes the barrier backup
//    through a separate read-only connection and trial restores it (backup/barrier.ts). If either
//    fails, nothing starts: the outcome is `failed` at the `backup` stage with BACKUP_FAILED (or
//    BUNDLE_LIMIT_EXCEEDED for a full disk), and the space stays as it was.
// 2. PRAGMA foreign_keys = OFF (it cannot change inside a transaction), then BEGIN IMMEDIATE. Inside,
//    the runner first proves the backup is the state it is about to change: data_version is as
//    noted (no other connection committed since before the snapshot), and user_version, last_seq,
//    the space ID and the incarnation equal the sidecar's. Otherwise SPACE_CHANGED, and nothing ran.
// 3. Each pending step in order: its `up`, its `verify`, one system commit (kind `migration`,
//    origin `migration`, written by the writer's writeSystemCommit), the space row's format,
//    undo_floor_seq when the step sets `undoFloor`, and user_version. A step's `verify` runs right
//    after its own `up`, because it checks the schema that step promises, which a later step may
//    extend. Then, when the schema holds the search index, the index is rebuilt from the tasks.
// 4. PRAGMA foreign_key_check (no row), integrity_check ("ok") and the domain invariants (the space
//    row decodes, its format is the last step's, last_seq is the newest commit). Any failure rolls
//    the whole transaction back: the space stays at its revision, MIGRATION_FAILED.
// 5. COMMIT, foreign_keys = ON, and space.json rewritten for the new revision. If that rewrite
//    fails, the space is migrated anyway and the next writer's open rebuilds space.json.
//
// Every attempt takes its own barrier backup: the runner never lists, reuses or removes one. A
// failure's error carries the state it was tried on (`attempt`: the revisions, epoch, incarnation,
// last_seq and the backup's name), so the service can leave that state alone until something that
// could change the outcome has changed.
//
// All steps share one transaction, so a crash at any point inside it leaves the old revision: WAL
// frames of an uncommitted transaction are never read. A crash after COMMIT leaves the new revision
// with a stale space.json, which the next writer rebuilds and a reader reads past. The barrier
// backup's own crash windows are in backup/backup.ts.
import { SCHEMA_STEPS } from "../../migrations/index.ts";
import { BackupsFolderAway, type BackupRecord, type BackupSeams } from "../backup/backup.ts";
import { provenBackup } from "../backup/barrier.ts";
import { FREE_DISK_SPACE } from "../backup/policy.ts";
import { misuse, StorageError, type MigrationAttempt } from "../errors.ts";
import { osRandom, type RandomSource } from "../ids.ts";
import { manifestFor, writeManifest } from "../manifest.ts";
import { decodeSpaceRow } from "../rows.ts";
import { encodeRevision, type Revision, type SchemaStep } from "../schema.ts";
import { openSpaceWith, SOURCE_APP_VERSION, type OpenedSpace } from "../space.ts";
import type { CheckedDriver } from "../startup-check.ts";
import { foreignKeysOn, runSteps } from "./apply.ts";
import { stepPosition } from "./steps.ts";

export interface MigrateOptions {
  appVersion?: string;
  busyTimeoutMs?: number;
  /**
   * The space's backups folder, where the barrier backup goes. Without one, or when it is not
   * there (a drive away, or a folder that could not be made), nothing is migrated.
   */
  backupDir?: string;
  /** Milliseconds since 1970. Default: Date.now. */
  now?: () => number;
  /** The source of commit IDs. Default: the OS. */
  random?: RandomSource;
}

/** The points the crash harness kills at. Tests also throw there. */
export type MigrationPoint =
  /** The barrier backup is complete and verified. Nothing has started. */
  | "backed-up"
  /** A step's `up`, `verify` and commit ran, inside the transaction. */
  | "step-applied"
  /** Every check passed, just before COMMIT. */
  | "checked"
  /** COMMIT returned. space.json is not rewritten yet. A throw here is not a failed migration. */
  | "committed";

/** What tests inject. Not part of the package's interface. */
export interface MigrateSeams {
  /** The registered schema steps. Default: SCHEMA_STEPS. Tests pass stand-in steps. */
  steps?: readonly SchemaStep[];
  backup?: BackupSeams;
  at?: (point: MigrationPoint, step?: SchemaStep) => void;
}

export type MigrationOutcome =
  /** The space was at the latest revision already. */
  | { state: "current"; revision: Revision }
  | {
      state: "migrated";
      from: Revision;
      to: Revision;
      backup: BackupRecord;
      /** The seq of each step's system commit, in order. */
      seqs: number[];
      /** False when space.json could not be rewritten: the next writer's open does it. */
      manifestWritten: boolean;
    }
  | {
      state: "failed";
      /** `backup`: the barrier backup failed and nothing started. `migration`: rolled back. */
      stage: "backup" | "migration";
      from: Revision;
      to: Revision;
      /**
       * BACKUP_FAILED, BUNDLE_LIMIT_EXCEEDED, MIGRATION_FAILED or SPACE_CHANGED. Its message names
       * both revisions, the cause's code and, after the backup, the barrier backup's name,
       * never a path.
       */
      error: StorageError;
      /** The verified barrier backup, when it was taken. */
      backup: BackupRecord | undefined;
    };

const WAITS = "This space waits for its upgrade";

const sentence = (text: string): string => (/[.!?]$/u.test(text) ? text : `${text}.`);

/** Why the upgrade's backup was not made, where the one step is about its backups folder. */
export type BackupShortfall = "away" | "full";

/**
 * The words for an upgrade whose backup was not made for want of its backups folder or of room:
 * what happened, and the one step. `folder`, as the person reads it, names the folder; storage
 * names no path, and the service, which knows it, passes it.
 */
export function backupShortWords(why: BackupShortfall, folder?: string): string {
  const named = folder === undefined ? "its backups folder" : `its backups folder (${folder})`;
  return why === "away"
    ? `${WAITS}, which makes a backup first, and ${named} is missing. Reconnect the drive it is on.`
    : `${WAITS}, which makes and checks a backup first, and there is not enough free disk space for that. Free up space on the drive of ${named}.`;
}

/**
 * What a person reads when the upgrade's backup failed: what happened, and what they do before they
 * try the upgrade again. No path, no value.
 */
function backupFailedWords(error: unknown): string {
  if (error instanceof BackupsFolderAway) return backupShortWords("away");
  if (error instanceof StorageError && error.limit === FREE_DISK_SPACE) {
    return backupShortWords("full");
  }
  const detail = error instanceof StorageError ? ` ${sentence(error.message)}` : "";
  return `${WAITS}, which makes and checks a backup first, and that failed.${detail}`;
}

const causeOf = (error: unknown): string =>
  error instanceof StorageError ? error.code : "an unexpected error";

/** migrateSpace with test seams. */
export async function migrateSpaceWith(
  checked: CheckedDriver,
  folder: string,
  options: MigrateOptions,
  seams: MigrateSeams,
): Promise<MigrationOutcome> {
  const opened = openSpaceWith(
    checked,
    folder,
    {
      role: "writer",
      ...(options.appVersion === undefined ? {} : { appVersion: options.appVersion }),
      ...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
    },
    { ...(seams.steps === undefined ? {} : { steps: seams.steps }), allow: ["older_revision"] },
  );
  try {
    return await migrateOpened(checked, opened, options, seams);
  } finally {
    opened.conn.close();
  }
}

/**
 * Migrates the space that `opened` holds as its writer, on that writer's connection, which stays
 * open: the caller owns it. `opened` is the writer's open of the space with the reason
 * `older_revision` allowed (space.ts), and nothing else may write through the connection while
 * this runs. The storage worker calls this before it attaches the write path.
 */
export async function migrateOpened(
  checked: CheckedDriver,
  opened: OpenedSpace,
  options: MigrateOptions,
  seams: MigrateSeams,
): Promise<MigrationOutcome> {
  if (opened.role !== "writer") throw misuse("A space is migrated by its writer");
  const steps = seams.steps ?? SCHEMA_STEPS;
  const appVersion = options.appVersion ?? SOURCE_APP_VERSION;
  const now = options.now ?? Date.now;
  const random = options.random ?? osRandom;
  const { conn } = opened;
  const position = stepPosition(steps, encodeRevision(opened.revision));
  if (position.state !== "known") throw misuse("The writer opened a revision it does not know");
  const last = position.pending.at(-1);
  if (last === undefined) return { state: "current", revision: opened.revision };
  const from = opened.revision;
  const to = last.revision;
  // The state this attempt is tried on, read by the writer's open under the space's lock: a failure
  // reports it, so the caller can tell a later open on the same state.
  const attempt = (backup?: BackupRecord): MigrationAttempt => ({
    from: encodeRevision(from),
    to: encodeRevision(to),
    epoch: opened.space.authority.epoch,
    incarnation: opened.space.authority.incarnation,
    lastSeq: opened.space.lastSeq,
    ...(backup === undefined ? {} : { backup: backup.name }),
  });

  // Another connection's commit after this point changes data_version (checked inside BEGIN).
  const dataVersion = conn.pragma("data_version");
  const barrier = (backupDir: string | undefined): Promise<BackupRecord> =>
    backupDir === undefined
      ? Promise.reject(new BackupsFolderAway())
      : provenBackup(
          checked,
          opened.folder,
          {
            kind: "pre-migrate",
            appVersion,
            now,
            backupDir,
            ...(options.busyTimeoutMs === undefined
              ? {}
              : { busyTimeoutMs: options.busyTimeoutMs }),
          },
          { ...seams.backup, steps },
        );
  let backup: BackupRecord;
  try {
    backup = await barrier(options.backupDir);
  } catch (error) {
    const code =
      error instanceof StorageError && error.code === "BUNDLE_LIMIT_EXCEEDED"
        ? "BUNDLE_LIMIT_EXCEEDED"
        : "BACKUP_FAILED";
    // A backups folder that is away says nothing about the database: no attempt is reported, so
    // the next open tries again once the folder is back.
    const away = error instanceof BackupsFolderAway;
    const failure = new StorageError(code, backupFailedWords(error), {
      ...(away ? {} : { attempt: attempt() }),
      // Which limit the backup met, so the service can name the folder to free up.
      ...(error instanceof StorageError && error.limit !== undefined ? { limit: error.limit } : {}),
      // What the backup met, so the service can check the live database when it was damage.
      ...(error instanceof StorageError ? { causeCode: error.causeCode ?? error.code } : {}),
    });
    return { state: "failed", stage: "backup", from, to, error: failure, backup: undefined };
  }

  let seqs: number[];
  try {
    seams.at?.("backed-up");
    const { sidecar } = backup;
    seqs = runSteps(conn, position.pending, {
      check: (c, start) => {
        if (
          c.pragma("data_version") !== dataVersion ||
          c.pragma("user_version") !== sidecar.user_version ||
          start.lastSeq !== sidecar.seq ||
          start.spaceId !== sidecar.space_id ||
          start.authority.incarnation !== sidecar.incarnation
        ) {
          throw new StorageError("SPACE_CHANGED", "The space changed after its barrier backup");
        }
      },
      now: now(),
      random,
      machine: opened.space.authority.machineId,
      at: seams.at,
    });
  } catch (error) {
    const changed = error instanceof StorageError && error.code === "SPACE_CHANGED";
    const failure = new StorageError(
      changed ? "SPACE_CHANGED" : "MIGRATION_FAILED",
      changed
        ? `${WAITS}: it changed after the backup made for the upgrade, so the upgrade did not start. The backup is ${backup.name}.`
        : `${WAITS}: the upgrade failed (${causeOf(error)}) and was undone, so nothing in it changed. The backup from just before it is ${backup.name}.`,
      { attempt: attempt(backup) },
    );
    return { state: "failed", stage: "migration", from, to, error: failure, backup };
  }
  // The database committed. A failure from here on is no failed migration: it throws, and the
  // owner closes the connection.
  foreignKeysOn(conn);
  seams.at?.("committed");

  // A failed rewrite of space.json is repaired by the next writer's open.
  let manifestWritten = true;
  try {
    const space = decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get());
    writeManifest(opened.folder, manifestFor(space, last, appVersion));
  } catch {
    manifestWritten = false;
  }
  return {
    state: "migrated",
    from,
    to,
    backup,
    seqs,
    manifestWritten,
  };
}

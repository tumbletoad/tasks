// A migration rehearsed on a snapshot, for an update's trial before its switch (the service's
// version/trial.ts): the space's own writer, an older build's, keeps serving and writing meanwhile.
//
// 1. The space is judged as a writer of this build judges it in phase 1 (space.ts judgeAsWriter,
//    the reason `older_revision` allowed), on read-only connections: identity, space.json against
//    the database, a known revision. Nothing is written; SQLite may leave an empty -wal and the
//    -shm a reader needs.
// 2. A space already at this build's revision is done. Otherwise the disk must hold what the real
//    migration's barrier backup will need there (the backup's own check, backup.ts), and one
//    consistent snapshot is copied, through SQLite's backup API on a read-only connection in one
//    step (backup/snapshot.ts), into `<scratch>/.backup.tmp-<16 hex>.db`, a backup's temporary
//    name, which listing, retention and restore pass over. The 16 hex come from the space's ID, so
//    a copy that an interrupted trial left is replaced by the next trial of that space.
// 3. On the snapshot, the shared migration transaction (runner.ts applySteps: every pending step,
//    the search index, the foreign-key, integrity and invariant checks), then ROLLBACK.
// 4. The snapshot and SQLite's files beside it are deleted, whatever happened.
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { SCHEMA_STEPS } from "../../migrations/index.ts";
import { backupPeak } from "../backup/backup.ts";
import { BACKUP_TEMP_PREFIX } from "../backup/sidecar.ts";
import { BUNDLE_POLICY, checkFreeSpace, freeBytes } from "../backup/policy.ts";
import { copySnapshot, databaseBytes } from "../backup/snapshot.ts";
import { StorageError } from "../errors.ts";
import { osRandom } from "../ids.ts";
import { DATABASE_FILE, readManifest } from "../manifest.ts";
import { openReader } from "../open.ts";
import { encodeRevision, formatRevision, type Revision, type SchemaStep } from "../schema.ts";
import { judgeAsWriter } from "../space.ts";
import type { CheckedDriver } from "../startup-check.ts";
import { applySteps } from "./runner.ts";
import { stepPosition } from "./steps.ts";

/** The space as the judgement read it: its ID and the machine that is its authority. */
export interface RehearsedSpace {
  readonly spaceId: string;
  readonly machineId: string;
}

export type RehearsalOutcome =
  /** At this build's revision: nothing to rehearse. */
  | { readonly state: "current"; readonly revision: Revision; readonly space: RehearsedSpace }
  /** Every pending step ran on the snapshot and its checks held; then it was rolled back. */
  | {
      readonly state: "rehearsed";
      readonly space: RehearsedSpace;
      readonly from: Revision;
      readonly to: Revision;
    }
  /** No room for the migration's backup, or the steps failed on the snapshot: the real one would too. */
  | {
      readonly state: "failed";
      readonly space: RehearsedSpace;
      readonly from: Revision;
      readonly to: Revision;
      readonly error: StorageError;
    };

export interface RehearseOptions {
  /**
   * Where the snapshot goes: the space's backups folder, which has room for its copies. Asked only
   * when there is something to rehearse.
   */
  readonly scratch: () => string;
  readonly appVersion?: string;
  readonly busyTimeoutMs?: number;
}

/** What tests inject. */
export interface RehearseSeams {
  readonly steps?: readonly SchemaStep[];
  /** Runs once the snapshot is complete, before the steps. */
  readonly snapshotted?: () => void;
  readonly freeBytes?: (folder: string) => number;
}

/** Bytes as a person reads them, in GB with one decimal. */
const gigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;

/** The snapshot's file and the files SQLite may make beside it. */
const sqliteFiles = (db: string): string[] => [db, `${db}-journal`, `${db}-wal`, `${db}-shm`];

/**
 * Rehearses the migration of the space in `folder` (step 1's refusals throw, as a writer's open
 * would refuse). Never writes to the space.
 */
export async function rehearseMigration(
  checked: CheckedDriver,
  folder: string,
  options: RehearseOptions,
  seams: RehearseSeams = {},
): Promise<RehearsalOutcome> {
  const steps = seams.steps ?? SCHEMA_STEPS;
  const live = join(folder, DATABASE_FILE);
  const timeout =
    options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs };
  const verdict = judgeAsWriter(checked, live, readManifest(folder), {
    allow: ["older_revision"],
    steps,
    ...(options.appVersion === undefined ? {} : { appVersion: options.appVersion }),
    ...timeout,
  });
  const position = stepPosition(steps, encodeRevision(verdict.revision));
  const last = position.state === "known" ? position.pending.at(-1) : undefined;
  const space = {
    spaceId: verdict.space.spaceId,
    machineId: verdict.space.authority.machineId,
  };
  if (position.state !== "known" || last === undefined) {
    return { state: "current", revision: verdict.revision, space };
  }
  const from = verdict.revision;
  const to = last.revision;
  const scratch = options.scratch();
  const tag = createHash("sha256").update(space.spaceId).digest("hex").slice(0, 16);
  const snapshot = join(scratch, `${BACKUP_TEMP_PREFIX}${tag}.db`);
  try {
    for (const file of sqliteFiles(snapshot)) rmSync(file, { force: true });
    const source = openReader(checked, live, timeout);
    try {
      // The real migration's barrier backup goes to this folder and needs this much at its peak:
      // the same check, so a trial never passes a migration whose backup has no room.
      const needed = backupPeak(databaseBytes(source));
      const free = (seams.freeBytes ?? freeBytes)(scratch);
      try {
        checkFreeSpace(needed, free, BUNDLE_POLICY);
      } catch (error) {
        if (!(error instanceof StorageError) || error.code !== "BUNDLE_LIMIT_EXCEEDED") throw error;
        return {
          state: "failed",
          space,
          from,
          to,
          error: new StorageError(
            "BUNDLE_LIMIT_EXCEEDED",
            `Moving it to the new format starts with a backup, which needs ${gigabytes(needed + BUNDLE_POLICY.freeSpaceReserveBytes)} free on the drive of its backups folder; it has ${gigabytes(free)}. Free some space there and update again.`,
          ),
        };
      }
      await copySnapshot(checked, source, snapshot, BUNDLE_POLICY);
    } finally {
      source.close();
    }
    seams.snapshotted?.();
    const conn = checked.driver.open(snapshot, {
      readOnly: false,
      busyTimeoutMs: options.busyTimeoutMs ?? 5000,
    });
    try {
      conn.pragma("foreign_keys", "OFF");
      try {
        conn.transaction("immediate", () => {
          applySteps(conn, position.pending, {
            now: Date.now(),
            random: osRandom,
            machine: verdict.space.authority.machineId,
          });
          // The steps and their checks held: nothing of them stays, even on this copy.
          throw new Rehearsed();
        });
      } catch (error) {
        if (!(error instanceof Rehearsed)) {
          const cause = error instanceof StorageError ? error.code : "an unexpected error";
          return {
            state: "failed",
            space,
            from,
            to,
            error: new StorageError(
              "MIGRATION_FAILED",
              `The migration from ${formatRevision(from)} to ${formatRevision(to)} failed on a copy of the space (${cause}). The space itself was not changed.`,
            ),
          };
        }
      }
    } finally {
      conn.close();
    }
    return { state: "rehearsed", space, from, to };
  } finally {
    for (const file of sqliteFiles(snapshot)) rmSync(file, { force: true });
  }
}

/** The end of a rehearsal that held: thrown to roll its transaction back. */
class Rehearsed extends Error {}

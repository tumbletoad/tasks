// A migration rehearsed on a snapshot, for an update's trial before its switch (the service's
// version/trial.ts): the space's own writer, an older build's, keeps serving and writing meanwhile.
//
// 1. The space is judged as a writer of this build judges it in phase 1 (space.ts judgeAsWriter,
//    the reason `older_revision` allowed), on read-only connections: identity, space.json against
//    the database, a known revision. Nothing is written; SQLite may leave an empty -wal and the
//    -shm a reader needs.
// 2. A space already at this build's revision is done. Otherwise one consistent snapshot is copied,
//    through SQLite's backup API on a read-only connection in one step (backup/snapshot.ts), into
//    `<scratch>/.backup.tmp-<16 hex>.db`: the name of a backup's own temporary copy, which the
//    start-up cleanup removes from a backups folder (backup/list.ts) if a crash leaves it.
// 3. On the snapshot, the shared migration transaction (runner.ts applySteps: every pending step,
//    the search index, the foreign-key, integrity and invariant checks), then ROLLBACK.
// 4. The snapshot and SQLite's files beside it are deleted, whatever happened.
import { randomBytes } from "node:crypto";
import { rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { SCHEMA_STEPS } from "../../migrations/index.ts";
import { BACKUP_TEMP_PREFIX } from "../backup/sidecar.ts";
import { BUNDLE_POLICY } from "../backup/policy.ts";
import { copySnapshot } from "../backup/snapshot.ts";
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
      /** The snapshot's size, and how long the copy and the steps took. */
      readonly bytes: number;
      readonly copyMs: number;
      readonly stepsMs: number;
    }
  /** The steps failed on the snapshot: a real migration would fail too. */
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
}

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
  const snapshot = join(
    options.scratch(),
    `${BACKUP_TEMP_PREFIX}${randomBytes(8).toString("hex")}.db`,
  );
  try {
    const copied = Date.now();
    const source = openReader(checked, live, timeout);
    try {
      await copySnapshot(checked, source, snapshot, BUNDLE_POLICY);
    } finally {
      source.close();
    }
    const copyMs = Date.now() - copied;
    seams.snapshotted?.();
    const ran = Date.now();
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
    return {
      state: "rehearsed",
      space,
      from,
      to,
      bytes: statSync(snapshot).size,
      copyMs,
      stepsMs: Date.now() - ran,
    };
  } finally {
    for (const file of sqliteFiles(snapshot)) rmSync(file, { force: true });
  }
}

/** The end of a rehearsal that held: thrown to roll its transaction back. */
class Rehearsed extends Error {}

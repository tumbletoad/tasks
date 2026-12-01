// The schema steps applied on a writer's connection (A1 3.17), in one transaction, with the checks
// after them, in one place (applySteps): what a space's writer runs behind its barrier backup
// (runner.ts), what an update rehearses on a snapshot and takes back (rehearse.ts), and what a
// restore runs on its copy in a staging folder (migrateCopy), whose barrier is the backup it came
// from.
import type { Connection } from "../driver.ts";
import { misuse, StorageError } from "../errors.ts";
import type { RandomSource } from "../ids.ts";
import { decodeSpaceRow, inRange, type SpaceRow } from "../rows.ts";
import { decodeRevision, encodeRevision, formatRevision, type SchemaStep } from "../schema.ts";
import { rebuildTreeIndex } from "../tree/search.ts";
import { writeSystemCommit } from "../tree/system.ts";
import { stepPosition } from "./steps.ts";

/** What the steps' system commits are written with. */
export interface StepCommits {
  now: number;
  random: RandomSource;
  machine: SpaceRow["authority"]["machineId"];
  at?: ((point: "step-applied" | "checked", step?: SchemaStep) => void) | undefined;
}

export interface StepRun extends StepCommits {
  /**
   * Inside the transaction, before the first step: throws when the space is not the state the
   * caller holds a barrier for.
   */
  check?: (conn: Connection, start: SpaceRow) => void;
}

/** Runs the pending steps in one transaction (A1 3.17). Returns each commit's seq. */
export function runSteps(conn: Connection, pending: readonly SchemaStep[], run: StepRun): number[] {
  conn.pragma("foreign_keys", "OFF");
  try {
    if (conn.pragma("foreign_keys") !== 0) {
      throw new StorageError("STORAGE_UNSUPPORTED", "PRAGMA foreign_keys did not turn off");
    }
    return conn.transaction("immediate", () => {
      run.check?.(conn, decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get()));
      return applySteps(conn, pending, run);
    });
  } catch (error) {
    // Rolled back: the connection goes back to how the writer configured it.
    try {
      conn.pragma("foreign_keys", "ON");
    } catch {
      // The rollback's cause is the error to report. A connection that cannot take a pragma is
      // closed by its owner after a failed migration.
    }
    throw error;
  }
}

/**
 * The pending steps, the search index and the checks after them (A1 3.17), inside a transaction
 * the caller holds with foreign keys off. Returns each step's commit seq.
 */
export function applySteps(
  conn: Connection,
  pending: readonly SchemaStep[],
  run: StepCommits,
): number[] {
  const start = decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get());
  const seqs: number[] = [];
  let current = Number(conn.pragma("user_version"));
  for (const step of pending) {
    if (step.from !== current) throw misuse("The schema steps do not form a chain");
    step.up(conn);
    step.verify(conn);
    const next = encodeRevision(step.revision);
    const { seq } = writeSystemCommit(conn, {
      kind: "migration",
      origin: "migration",
      // One migration to a revision per incarnation: a lower revision comes back only through a
      // restore, and a restore is claimed (a new incarnation) before anything writes to it.
      request: `migrate-${String(next)}-${start.authority.incarnation.slice(3)}`,
      ops: [
        {
          v: 1,
          op: "schema.migrate",
          target: start.spaceId,
          input: {
            step: step.id,
            from: formatRevision(decodeRevision(current) ?? { major: 0, minor: 0 }),
            to: formatRevision(step.revision),
          },
        },
      ],
      epoch: start.authority.epoch,
      incarnation: start.authority.incarnation,
      machine: run.machine,
      now: run.now,
      random: run.random,
    });
    conn
      .prepare("UPDATE space SET format_major = $major, format_minor = $minor WHERE one = 1")
      .run({ major: step.format.major, minor: step.format.minor });
    if (step.undoFloor) {
      conn.prepare("UPDATE space SET undo_floor_seq = $seq WHERE one = 1").run({ seq });
    }
    current = next;
    conn.pragma("user_version", current);
    seqs.push(seq);
    run.at?.("step-applied", step);
  }
  // The search index is derived from the tasks, so it is filled here, once the schema is this
  // build's, by this build's documents, and never by a step: a frozen step cannot know what a
  // later build's documents hold, and a later step may change what they read.
  rebuildTreeIndex(conn);
  checkAfter(conn, pending, seqs);
  run.at?.("checked");
  return seqs;
}

/** Foreign keys back on after COMMIT, before the writer takes requests on the connection. */
export function foreignKeysOn(conn: Connection): void {
  conn.pragma("foreign_keys", "ON");
  if (conn.pragma("foreign_keys") !== 1) {
    throw new StorageError("STORAGE_UNSUPPORTED", "PRAGMA foreign_keys did not turn on");
  }
}

/** A1 3.17: the checks after every step ran, inside the transaction. */
function checkAfter(
  conn: Connection,
  pending: readonly SchemaStep[],
  seqs: readonly number[],
): void {
  const last = pending.at(-1);
  if (last === undefined) return;
  if (conn.prepare("PRAGMA foreign_key_check").all().length > 0) {
    throw new StorageError("STORAGE_CONSTRAINT", "The migrated space breaks a foreign key");
  }
  if (conn.pragma("integrity_check") !== "ok") {
    throw new StorageError("STORAGE_CORRUPT", "The migrated space fails its integrity check");
  }
  const space = decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get());
  const newest = conn.prepare("SELECT max(seq) AS seq FROM commits").get()?.["seq"];
  if (
    space.format.major !== last.format.major ||
    space.format.minor !== last.format.minor ||
    !inRange(newest, "seq") ||
    space.lastSeq !== newest ||
    space.lastSeq !== seqs.at(-1) ||
    conn.pragma("user_version") !== encodeRevision(last.revision)
  ) {
    throw new StorageError("SPACE_INVALID", "The migrated space breaks a domain invariant");
  }
}

/**
 * Brings a restored copy to the build's revision on `conn`, its own writer in a staging folder that
 * nothing else opens: the steps a space's writer runs, without a barrier backup, because the backup
 * the copy came from is the state before them. Every reader of the copy expects the build's schema.
 * Returns the step the copy is at.
 */
export function migrateCopy(
  conn: Connection,
  steps: readonly SchemaStep[],
  now: number,
  random: RandomSource,
): SchemaStep {
  const position = stepPosition(steps, Number(conn.pragma("user_version")));
  if (position.state !== "known") throw misuse("A restored copy is at a revision the build knows");
  const last = position.pending.at(-1);
  if (last === undefined) return position.step;
  const start = decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get());
  runSteps(conn, position.pending, { now, random, machine: start.authority.machineId });
  foreignKeysOn(conn);
  return last;
}

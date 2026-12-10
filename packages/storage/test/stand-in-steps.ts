// Stand-in schema steps after the tree's, for the migration runner's tests and the restore's (a
// schema whose restore fails at its first write). They never ship. The made-up 1.5 does what a
// later tree step will: a table, a column on the tasks and an index, and it raises the undo floor.
// It also empties the search index, as a step that changes what the documents read leaves it
// stale: only the runner's rebuild after the steps fills it again.
// A tree space made by this build migrates to it on its writer's open. The failing variants
// of 1.5 fail midway through their `up`, in their `verify`, or leave a broken foreign key behind.
// A failing 1.6 after the 1.5 serves the tests of an update whose second migration fails.
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, type SchemaStep } from "../src/schema.ts";
import { SCHEMA_STEPS } from "../migrations/index.ts";
import {
  ROUTINE_CHOICE_STEP,
  ROUTINE_CHOICE_USER_VERSION,
} from "../migrations/1004-routine-choice.ts";

const TABLES_1_5 = [...ROUTINE_CHOICE_STEP.tables, "test_labels"];

/** The plain tables: an FTS5 table's shadow tables are SQLite's business. */
function tableNames(conn: Connection): string[] {
  return conn
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' " +
        "AND name NOT LIKE 'search_fts_%' ORDER BY name",
    )
    .all<{ name: string }>()
    .map((row) => row.name);
}

export const standIn0105: SchemaStep = {
  id: 9101,
  from: ROUTINE_CHOICE_USER_VERSION,
  revision: { major: 1, minor: 5 },
  kind: "additive",
  format: { major: 1, minor: 5 },
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: true,
  tables: TABLES_1_5,
  up(conn) {
    conn.exec(
      "CREATE TABLE test_labels (id TEXT PRIMARY KEY, node_id TEXT REFERENCES nodes(id), " +
        "name TEXT NOT NULL) STRICT; " +
        "ALTER TABLE tasks ADD COLUMN test_flag INTEGER NOT NULL DEFAULT 0; " +
        "CREATE INDEX test_labels_name ON test_labels(name); " +
        "DELETE FROM search_fts; DELETE FROM search_docs",
    );
  },
  verify(conn) {
    if (tableNames(conn).join() !== [...TABLES_1_5].sort().join()) {
      throw new StorageError("SPACE_INVALID", "The stand-in step's tables are not as promised");
    }
  },
};

/** This build's steps, then the made-up 1.5. */
export const STEPS_1_5: readonly SchemaStep[] = [...SCHEMA_STEPS, standIn0105];

/** A 1.5 that creates its table, then fails before it finishes. */
export const failingMidway: SchemaStep = {
  ...standIn0105,
  up(conn) {
    conn.exec(
      "CREATE TABLE test_labels (id TEXT PRIMARY KEY, node_id TEXT REFERENCES nodes(id), " +
        "name TEXT NOT NULL) STRICT",
    );
    throw new StorageError("STORAGE_SQL", "The stand-in step failed midway");
  },
};

/** A 1.5 whose own verify refuses what its up did. */
const failingVerify: SchemaStep = {
  ...standIn0105,
  verify() {
    throw new StorageError("SPACE_INVALID", "The stand-in step's verify refused");
  },
};

/** A 1.5 that leaves a label pointing at a node that does not exist (foreign keys are off). */
const brokenForeignKey: SchemaStep = {
  ...standIn0105,
  up(conn) {
    standIn0105.up(conn);
    conn.exec("INSERT INTO test_labels (id, node_id, name) VALUES ('lb_x', 'n_missing', 'x')");
  },
};

/** A 1.6 after the 1.5 that fails at once, after its barrier backup. */
const failing0105: SchemaStep = {
  ...standIn0105,
  id: 9102,
  from: encodeRevision(standIn0105.revision),
  revision: { major: 1, minor: 6 },
  format: { major: 1, minor: 6 },
  undoFloor: false,
  up() {
    throw new StorageError("STORAGE_SQL", "The stand-in 1.6 failed");
  },
};

/**
 * A 1.5 whose schema refuses a restore's first write once the space has three commits: an index on
 * `space` whose expression overflows when `transfer` is set. The exact-schema rule passes it (its
 * own steps made it), so only a restore that runs its first write finds it (the trial restore).
 * Backups taken before the third commit restore; later ones do not.
 */
const markGuard0105: SchemaStep = {
  ...standIn0105,
  id: 9111,
  up(conn) {
    standIn0105.up(conn);
    conn.exec(
      "CREATE INDEX space_mark_guard ON space ((CASE WHEN transfer IS NOT NULL AND last_seq >= 3 " +
        "THEN abs(-9223372036854775808) ELSE 0 END))",
    );
  },
};

/** This build's steps, then the 1.5 whose schema refuses a later restore's first write. */
export const STEPS_MARK_GUARD: readonly SchemaStep[] = [...SCHEMA_STEPS, markGuard0105];

/**
 * How long a "slow-…" worker's barrier backup holds still once its snapshot is checked
 * (stand-in-steps-worker.ts): far past the reduced open bound of the service's tests.
 */
export const SLOW_BARRIER_MS = 3_000;

/** The step lists a test storage worker can serve (stand-in-steps-worker.ts), by name. */
export const STEP_SETS = {
  /** A build one tree step on: it migrates a 1.4 space to 1.5 on its writer's open. */
  "1.5": STEPS_1_5,
  midway: [...SCHEMA_STEPS, failingMidway],
  verify: [...SCHEMA_STEPS, failingVerify],
  "foreign-key": [...SCHEMA_STEPS, brokenForeignKey],
  /** A 1.6 build whose 1.6 fails at once: a 1.5 space stays at 1.4. */
  "failing-1.6": [...STEPS_1_5, failing0105],
  /** A 1.5 build whose barrier backup is slow (SLOW_BARRIER_MS) and whose 1.5 then fails. */
  "slow-failing": [...SCHEMA_STEPS, failingMidway],
  /** A 1.5 build with a slow barrier backup (SLOW_BARRIER_MS): the migration succeeds. */
  "slow-real": STEPS_1_5,
} as const satisfies Record<string, readonly SchemaStep[]>;

export type StepSet = keyof typeof STEP_SETS;

/** The environment variable that names a test worker's step list. */
export const STEP_SET_VARIABLE = "TTASKS_TEST_STEP_SET";

// Stand-in schema steps after the tree's, for the migration runner's tests and the restore's (a
// schema whose restore fails at its first write). They never ship. The made-up 1.1 does what a
// later tree step will: a table, a column on the tasks and an index, and it raises the undo floor.
// It also empties the search index, as a step that changes what the documents read leaves it
// stale: only the runner's rebuild after the steps fills it again.
// A tree space made by this build (1.0) migrates to it on its writer's open. The failing variants
// of 1.1 fail midway through their `up`, in their `verify`, or leave a broken foreign key behind.
// A failing 1.2 after the 1.1 serves the tests of an update whose second migration fails.
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, type SchemaStep } from "../src/schema.ts";
import { TREE_STEP, TREE_USER_VERSION } from "../src/tree/schema.ts";
import { STEPS_0_6 } from "./revisions.ts";

const TABLES_1_1 = [...TREE_STEP.tables, "test_labels"];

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

export const standIn0101: SchemaStep = {
  id: 9101,
  from: TREE_USER_VERSION,
  revision: { major: 1, minor: 1 },
  kind: "additive",
  format: { major: 1, minor: 1 },
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: true,
  tables: TABLES_1_1,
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
    if (tableNames(conn).join() !== [...TABLES_1_1].sort().join()) {
      throw new StorageError("SPACE_INVALID", "The stand-in step's tables are not as promised");
    }
  },
};

/** The tree's step, then the made-up 1.1. */
export const STEPS_1_1: readonly SchemaStep[] = [TREE_STEP, standIn0101];

/** A 1.1 that creates its table, then fails before it finishes. */
export const failingMidway: SchemaStep = {
  ...standIn0101,
  up(conn) {
    conn.exec(
      "CREATE TABLE test_labels (id TEXT PRIMARY KEY, node_id TEXT REFERENCES nodes(id), " +
        "name TEXT NOT NULL) STRICT",
    );
    throw new StorageError("STORAGE_SQL", "The stand-in step failed midway");
  },
};

/** A 1.1 whose own verify refuses what its up did. */
const failingVerify: SchemaStep = {
  ...standIn0101,
  verify() {
    throw new StorageError("SPACE_INVALID", "The stand-in step's verify refused");
  },
};

/** A 1.1 that leaves a label pointing at a node that does not exist (foreign keys are off). */
const brokenForeignKey: SchemaStep = {
  ...standIn0101,
  up(conn) {
    standIn0101.up(conn);
    conn.exec("INSERT INTO test_labels (id, node_id, name) VALUES ('lb_x', 'n_missing', 'x')");
  },
};

/** A 1.2 after the 1.1 that fails at once, after its barrier backup. */
const failing0102: SchemaStep = {
  ...standIn0101,
  id: 9102,
  from: encodeRevision(standIn0101.revision),
  revision: { major: 1, minor: 2 },
  format: { major: 1, minor: 2 },
  undoFloor: false,
  up() {
    throw new StorageError("STORAGE_SQL", "The stand-in 1.2 failed");
  },
};

/**
 * A 1.1 whose schema refuses a restore's first write once the space has three commits: an index on
 * `space` whose expression overflows when `transfer` is set. The exact-schema rule passes it (its
 * own steps made it), so only a restore that runs its first write finds it (the trial restore).
 * Backups taken before the third commit restore; later ones do not.
 */
const markGuard0101: SchemaStep = {
  ...standIn0101,
  id: 9111,
  up(conn) {
    standIn0101.up(conn);
    conn.exec(
      "CREATE INDEX space_mark_guard ON space ((CASE WHEN transfer IS NOT NULL AND last_seq >= 3 " +
        "THEN abs(-9223372036854775808) ELSE 0 END))",
    );
  },
};

/** The tree's step, then the 1.1 whose schema refuses a later restore's first write. */
export const STEPS_MARK_GUARD: readonly SchemaStep[] = [TREE_STEP, markGuard0101];

/**
 * How long a "slow-…" worker's barrier backup holds still once its snapshot is checked
 * (stand-in-steps-worker.ts): far past the reduced open bound of the service's tests.
 */
export const SLOW_BARRIER_MS = 3_000;

/** The step lists a test storage worker can serve (stand-in-steps-worker.ts), by name. */
export const STEP_SETS = {
  /** Today's chain, for the tests of today's writer until it goes. */
  "0.6": STEPS_0_6,
  /** A build one tree step on: it migrates a 1.0 space to 1.1 on its writer's open. */
  "1.1": STEPS_1_1,
  midway: [TREE_STEP, failingMidway],
  verify: [TREE_STEP, failingVerify],
  "foreign-key": [TREE_STEP, brokenForeignKey],
  /** A 1.2 build whose 1.2 fails at once: a 1.1 space stays at 1.1. */
  "failing-1.2": [...STEPS_1_1, failing0102],
  /** A 1.1 build whose barrier backup is slow (SLOW_BARRIER_MS) and whose 1.1 then fails. */
  "slow-failing": [TREE_STEP, failingMidway],
  /** A 1.1 build with a slow barrier backup (SLOW_BARRIER_MS): the migration succeeds. */
  "slow-real": STEPS_1_1,
} as const satisfies Record<string, readonly SchemaStep[]>;

export type StepSet = keyof typeof STEP_SETS;

/** The environment variable that names a test worker's step list. */
export const STEP_SET_VARIABLE = "TTASKS_TEST_STEP_SET";

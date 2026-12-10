// Stand-in schema steps after this build's newest, for the migration runner's tests and the
// restore's (a schema whose restore fails at its first write). They never ship, and their numbers
// follow the newest real step, so a new real step renumbers no test. The made-up next step does
// what a later real step will: a table, a column on the tasks and an index, and it raises the undo
// floor.
// It also empties the search index, as a step that changes what the documents read leaves it
// stale: only the runner's rebuild after the steps fills it again.
// A space made by this build migrates to it on its writer's open. The failing variants of the next
// step fail midway through their `up`, in their `verify`, or leave a broken foreign key behind. A
// failing step after the next one serves the tests of an update whose second migration fails.
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, formatRevision, type Revision, type SchemaStep } from "../src/schema.ts";
import { LATEST_REVISION } from "../src/space.ts";
import { SCHEMA_STEPS } from "../migrations/index.ts";

const oneOn = ({ major, minor }: Revision): Revision => ({ major, minor: minor + 1 });

/** The revision this build makes and writes, as a Revision, a user_version and a text. */
export const THIS_BUILD: Revision = LATEST_REVISION;
export const THIS_BUILD_VERSION = encodeRevision(THIS_BUILD);
export const THIS_BUILD_TEXT = formatRevision(THIS_BUILD);

/** The made-up revision one step on, which the stand-in step reaches. */
export const NEXT: Revision = oneOn(THIS_BUILD);
export const NEXT_VERSION = encodeRevision(NEXT);
export const NEXT_TEXT = formatRevision(NEXT);

/** The table the stand-in step adds, with a column on the tasks and an index. */
export const STAND_IN_TABLE = "test_labels";
const NEXT_TABLES = [...(SCHEMA_STEPS.at(-1)?.tables ?? []), STAND_IN_TABLE];
const CREATE_TABLE =
  `CREATE TABLE ${STAND_IN_TABLE} (id TEXT PRIMARY KEY, node_id TEXT REFERENCES nodes(id), ` +
  "name TEXT NOT NULL) STRICT";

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

export const standInNext: SchemaStep = {
  id: 9101,
  from: THIS_BUILD_VERSION,
  revision: NEXT,
  kind: "additive",
  format: NEXT,
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: true,
  tables: NEXT_TABLES,
  up(conn) {
    conn.exec(
      `${CREATE_TABLE}; ` +
        "ALTER TABLE tasks ADD COLUMN test_flag INTEGER NOT NULL DEFAULT 0; " +
        `CREATE INDEX ${STAND_IN_TABLE}_name ON ${STAND_IN_TABLE}(name); ` +
        "DELETE FROM search_fts; DELETE FROM search_docs",
    );
  },
  verify(conn) {
    if (tableNames(conn).join() !== [...NEXT_TABLES].sort().join()) {
      throw new StorageError("SPACE_INVALID", "The stand-in step's tables are not as promised");
    }
  },
};

/** This build's steps, then the made-up next step. */
export const STEPS_NEXT: readonly SchemaStep[] = [...SCHEMA_STEPS, standInNext];

/** A next step that creates its table, then fails before it finishes. */
export const failingMidway: SchemaStep = {
  ...standInNext,
  up(conn) {
    conn.exec(CREATE_TABLE);
    throw new StorageError("STORAGE_SQL", "The stand-in step failed midway");
  },
};

/** A next step whose own verify refuses what its up did. */
const failingVerify: SchemaStep = {
  ...standInNext,
  verify() {
    throw new StorageError("SPACE_INVALID", "The stand-in step's verify refused");
  },
};

/** A next step that leaves a label pointing at a node that does not exist (foreign keys off). */
const brokenForeignKey: SchemaStep = {
  ...standInNext,
  up(conn) {
    standInNext.up(conn);
    conn.exec(
      `INSERT INTO ${STAND_IN_TABLE} (id, node_id, name) VALUES ('lb_x', 'n_missing', 'x')`,
    );
  },
};

/** A step after the next one that fails at once, after its barrier backup. */
const failingAfterNext: SchemaStep = {
  ...standInNext,
  id: 9102,
  from: NEXT_VERSION,
  revision: oneOn(NEXT),
  format: oneOn(NEXT),
  undoFloor: false,
  up() {
    throw new StorageError("STORAGE_SQL", "The stand-in step after the next failed");
  },
};

/**
 * A next step whose schema refuses a restore's first write once the space has three commits: an
 * index on `space` whose expression overflows when `transfer` is set. The exact-schema rule passes
 * it (its own steps made it), so only a restore that runs its first write finds it (the trial
 * restore). Backups taken before the third commit restore; later ones do not.
 */
const markGuardNext: SchemaStep = {
  ...standInNext,
  id: 9111,
  up(conn) {
    standInNext.up(conn);
    conn.exec(
      "CREATE INDEX space_mark_guard ON space ((CASE WHEN transfer IS NOT NULL AND last_seq >= 3 " +
        "THEN abs(-9223372036854775808) ELSE 0 END))",
    );
  },
};

/** This build's steps, then the next step whose schema refuses a later restore's first write. */
export const STEPS_MARK_GUARD: readonly SchemaStep[] = [...SCHEMA_STEPS, markGuardNext];

/**
 * How long a "slow-…" worker's barrier backup holds still once its snapshot is checked
 * (stand-in-steps-worker.ts): far past the reduced open bound of the service's tests.
 */
export const SLOW_BARRIER_MS = 3_000;

/** The step lists a test storage worker can serve (stand-in-steps-worker.ts), by name. */
export const STEP_SETS = {
  /** A build one step on: it migrates a space of this build on its writer's open. */
  next: STEPS_NEXT,
  midway: [...SCHEMA_STEPS, failingMidway],
  verify: [...SCHEMA_STEPS, failingVerify],
  "foreign-key": [...SCHEMA_STEPS, brokenForeignKey],
  /** A build two steps on whose second step fails at once, which takes the first back with it. */
  "failing-after-next": [...STEPS_NEXT, failingAfterNext],
  /** A build one step on whose barrier backup is slow (SLOW_BARRIER_MS), then whose step fails. */
  "slow-failing": [...SCHEMA_STEPS, failingMidway],
  /** A build one step on with a slow barrier backup (SLOW_BARRIER_MS): the migration succeeds. */
  "slow-real": STEPS_NEXT,
} as const satisfies Record<string, readonly SchemaStep[]>;

export type StepSet = keyof typeof STEP_SETS;

/** The environment variable that names a test worker's step list. */
export const STEP_SET_VARIABLE = "TTASKS_TEST_STEP_SET";

// 1.1: a launch and a run belong to a node (a task, a routine, a project or the space), not only to
// a task. Both tables are made again with `node_id` pointing at `nodes` and `node_version` in place
// of `task_id` and `task_version`; every row is copied as it was, IDs, versions and a removed
// task's empty link included. A task's ID is its node's, so nothing else changes. Their change
// rows and field versions are renamed the same way, so each row is still its history played back.
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, type SchemaStep } from "../src/schema.ts";
import { TREE_STEP, TREE_USER_VERSION, VERSIONS } from "../src/tree/schema.ts";

export const NODE_LAUNCHES_FORMAT = { major: 1, minor: 1 } as const;

const launchesTable = (name: string): string => `CREATE TABLE ${name} (
  id TEXT PRIMARY KEY, reference TEXT NOT NULL CHECK (length(reference) = 6 AND reference GLOB 'L*'),
  node_id TEXT REFERENCES nodes(id), session_id TEXT, instance_id TEXT NOT NULL,
  machine_id TEXT NOT NULL REFERENCES machines(id), route TEXT NOT NULL,
  folder_id TEXT REFERENCES folders(id), node_version INTEGER, brief_hash TEXT,
  state TEXT NOT NULL CHECK (state IN ('prepared','dispatching','dispatched','confirmed','failed','unknown')),
  reason TEXT, detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  ${VERSIONS}
) STRICT`;

// A run outlives the redaction of its task, which leaves it without one. A routine's run holds its
// due time in `spec`.
const runsTable = (name: string): string => `CREATE TABLE ${name} (
  id TEXT PRIMARY KEY, node_id TEXT REFERENCES nodes(id), session_id TEXT,
  instance_id TEXT NOT NULL, machine_id TEXT NOT NULL REFERENCES machines(id),
  adapter TEXT NOT NULL, folder_id TEXT REFERENCES folders(id), request TEXT,
  spec TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(spec)),
  state TEXT NOT NULL, reason TEXT, attempt INTEGER NOT NULL DEFAULT 1,
  detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
  result TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(result)),
  queued_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER,
  ${VERSIONS}
) STRICT`;

/** The indexes of the two tables, made once the tables have their names. */
const INDEXES: readonly string[] = [
  "CREATE INDEX launches_node ON launches(node_id, created_at)",
  "CREATE INDEX launches_open ON launches(machine_id, created_at) " +
    "WHERE state IN ('prepared','dispatching','dispatched')",
  "CREATE INDEX runs_node ON runs(node_id, queued_at)",
];

const LAUNCH_COLUMNS =
  "id, reference, %task_id%, session_id, instance_id, machine_id, route, folder_id, " +
  "%task_version%, brief_hash, state, reason, detail, created_at, updated_at, created_seq, " +
  "version, fv, fp";
const RUN_COLUMNS =
  "id, %task_id%, session_id, instance_id, machine_id, adapter, folder_id, request, spec, state, " +
  "reason, attempt, detail, result, queued_at, started_at, ended_at, created_seq, version, fv, fp";

const columns = (list: string, task: string, version: string): string =>
  list.replace("%task_id%", task).replace("%task_version%", version);

/** `value`'s key `from` as `to`, when `value` is a JSON object that has it; else `value`. */
const renamed = (value: string, from: string, to: string): string =>
  `CASE WHEN json_valid(${value}) AND json_type(${value}, '$.${from}') IS NOT NULL ` +
  `THEN json_set(json_remove(${value}, '$.${from}'), '$.${to}', json_extract(${value}, '$.${from}')) ` +
  `ELSE ${value} END`;

const bothRenamed = (value: string): string =>
  renamed(renamed(value, "task_id", "node_id"), "task_version", "node_version");

const ENTITIES = "entity IN ('launches', 'runs')";

function up(conn: Connection): void {
  // SQLite's way to change a table: the new one beside it, the rows copied, the old one dropped,
  // the new one renamed. Renaming the old one instead would point occurrences at it.
  const copies = [
    { table: "launches", make: launchesTable, list: LAUNCH_COLUMNS },
    { table: "runs", make: runsTable, list: RUN_COLUMNS },
  ];
  for (const { table, make, list } of copies) {
    conn.exec(make(`${table}_1_1`));
    conn.exec(
      `INSERT INTO ${table}_1_1 (${columns(list, "node_id", "node_version")}) ` +
        `SELECT ${columns(list, "task_id", "task_version")} FROM ${table}`,
    );
    conn.exec(`DROP TABLE ${table}`);
    conn.exec(`ALTER TABLE ${table}_1_1 RENAME TO ${table}`);
  }
  for (const statement of INDEXES) conn.exec(statement);
  // Each row's field versions and its history, under the new names.
  for (const table of ["launches", "runs"]) {
    conn.exec(`UPDATE ${table} SET fv = ${bothRenamed("fv")}, fp = ${bothRenamed("fp")}`);
  }
  conn.exec(
    `UPDATE changes SET field = CASE field WHEN 'task_id' THEN 'node_id' ` +
      `WHEN 'task_version' THEN 'node_version' ELSE field END, ` +
      `before = ${bothRenamed("before")}, after = ${bothRenamed("after")} WHERE ${ENTITIES}`,
  );
}

/** The two tables' columns and where their node points, after the step. */
function verify(conn: Connection): void {
  for (const table of ["launches", "runs"]) {
    const names = conn
      .prepare(`SELECT name FROM pragma_table_info('${table}')`)
      .all<{ name: string }>()
      .map((row) => row.name);
    const target = conn
      .prepare(
        `SELECT "table" AS t FROM pragma_foreign_key_list('${table}') WHERE "from" = 'node_id'`,
      )
      .get<{ t: string }>()?.t;
    if (!names.includes("node_id") || names.includes("task_id") || target !== "nodes") {
      throw new StorageError("SPACE_INVALID", `The ${table} table does not point at its node`);
    }
  }
  const left = conn
    .prepare(
      `SELECT count(*) AS n FROM changes WHERE ${ENTITIES} AND (field IN ('task_id', 'task_version') ` +
        "OR json_type(after, '$.task_id') IS NOT NULL OR json_type(after, '$.task_version') IS NOT NULL)",
    )
    .get<{ n: number }>()?.n;
  if (left !== 0)
    throw new StorageError("SPACE_INVALID", "A change row keeps a task's column name");
}

export const NODE_LAUNCHES_STEP: SchemaStep = {
  id: 1001,
  from: TREE_USER_VERSION,
  revision: NODE_LAUNCHES_FORMAT,
  // A build of 1.0 reads `task_id`: it cannot read this.
  kind: "breaking",
  format: NODE_LAUNCHES_FORMAT,
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: false,
  tables: TREE_STEP.tables,
  up,
  verify,
};

/** The user_version of a space at this step. */
export const NODE_LAUNCHES_USER_VERSION = encodeRevision(NODE_LAUNCHES_FORMAT);

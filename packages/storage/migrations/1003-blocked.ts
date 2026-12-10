// 1.3: the status `waiting` is `blocked`, and `waiting_on` beside it is `blocked_on`. The tasks, their
// field versions and every change row are renamed alike, so the history still plays back, and an
// Undo across the step writes a status this build knows. A stored `tasks.statuses` and its
// history get the new key in the same place.
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, type SchemaStep } from "../src/schema.ts";
import { ATTACHMENTS_STEP, ATTACHMENTS_USER_VERSION } from "./1002-attachments.ts";

const BLOCKED_FORMAT = { major: 1, minor: 3 } as const;

/**
 * The key `waiting_on` of a JSON object as `blocked_on`, in its place: an object's keys keep their
 * order. In JSON text a quote followed by a colon ends a key, never a value.
 */
const keyRenamed = (value: string): string => `replace(${value}, '"waiting_on":', '"blocked_on":')`;

/** A task's whole row as a change row holds it, with the new names. */
const rowRenamed = (value: string): string => {
  const keyed = keyRenamed(value);
  return (
    `CASE WHEN json_valid(${value}) AND json_extract(${value}, '$.status') = 'waiting' ` +
    `THEN json_set(${keyed}, '$.status', 'blocked') ELSE ${keyed} END`
  );
};

/** A status as a change row holds it: a JSON string. */
const statusRenamed = (value: string): string =>
  `CASE WHEN ${value} = '"waiting"' THEN '"blocked"' ELSE ${value} END`;

/**
 * The statuses of a stored `tasks.statuses`: in its row a JSON list, in its change rows that list's
 * text inside a JSON string, where each quote stands escaped.
 */
const listRenamed = (value: string): string => `replace(${value}, '"waiting"', '"blocked"')`;
const listTextRenamed = (value: string): string =>
  `replace(${value}, '\\"waiting\\"', '\\"blocked\\"')`;

function up(conn: Connection): void {
  conn.exec("ALTER TABLE tasks RENAME COLUMN waiting_on TO blocked_on");
  conn.exec(
    "UPDATE tasks SET status = CASE status WHEN 'waiting' THEN 'blocked' ELSE status END, " +
      `fv = ${keyRenamed("fv")}, fp = ${keyRenamed("fp")}`,
  );
  conn.exec(
    "UPDATE changes SET " +
      "before = CASE WHEN field IS NULL THEN " +
      `${rowRenamed("before")} WHEN field = 'status' THEN ${statusRenamed("before")} ELSE before END, ` +
      "after = CASE WHEN field IS NULL THEN " +
      `${rowRenamed("after")} WHEN field = 'status' THEN ${statusRenamed("after")} ELSE after END, ` +
      "field = CASE field WHEN 'waiting_on' THEN 'blocked_on' ELSE field END " +
      "WHERE entity = 'tasks'",
  );
  conn.exec(`UPDATE preferences SET value = ${listRenamed("value")} WHERE key = 'tasks.statuses'`);
  conn.exec(
    `UPDATE changes SET before = ${listTextRenamed("before")}, after = ${listTextRenamed("after")} ` +
      "WHERE entity = 'preferences' AND entity_id = 'tasks.statuses'",
  );
}

/** No task, field version or change row keeps the older names. */
function verify(conn: Connection): void {
  const names = conn
    .prepare("SELECT name FROM pragma_table_info('tasks')")
    .all<{ name: string }>()
    .map((row) => row.name);
  if (!names.includes("blocked_on") || names.includes("waiting_on")) {
    throw new StorageError("SPACE_INVALID", "The tasks table keeps waiting_on");
  }
  const left = conn
    .prepare(
      "SELECT (SELECT count(*) FROM tasks WHERE status = 'waiting' " +
        "OR json_type(fv, '$.waiting_on') IS NOT NULL OR json_type(fp, '$.waiting_on') IS NOT NULL) + " +
        "(SELECT count(*) FROM changes WHERE entity = 'tasks' AND (field = 'waiting_on' " +
        `OR (field = 'status' AND '"waiting"' IN (before, after)) ` +
        "OR (field IS NULL AND (json_extract(after, '$.status') = 'waiting' " +
        "OR json_type(after, '$.waiting_on') IS NOT NULL)))) + " +
        `(SELECT count(*) FROM preferences WHERE key = 'tasks.statuses' AND instr(value, '"waiting"')) + ` +
        "(SELECT count(*) FROM changes WHERE entity = 'preferences' AND entity_id = 'tasks.statuses' " +
        `AND (instr(before, '\\"waiting\\"') OR instr(after, '\\"waiting\\"'))) AS n`,
    )
    .get<{ n: number }>()?.n;
  if (left !== 0) throw new StorageError("SPACE_INVALID", "A task keeps the status waiting");
}

export const BLOCKED_STEP: SchemaStep = {
  id: 1003,
  from: ATTACHMENTS_USER_VERSION,
  revision: BLOCKED_FORMAT,
  // A build of 1.2 reads `waiting_on`: it cannot read this.
  kind: "breaking",
  format: BLOCKED_FORMAT,
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: false,
  tables: ATTACHMENTS_STEP.tables,
  up,
  verify,
  renamesStatuses: { waiting: "blocked" },
};

/** The user_version of a space at this step. */
export const BLOCKED_USER_VERSION = encodeRevision(BLOCKED_FORMAT);

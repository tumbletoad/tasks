// What the Trash holds: the tasks someone removed on purpose. A task's tombstone holds the
// provenance of the commit whose write it is (A1 3.10). A creation an earlier version undid holds
// the undo of the very commit that created the task: that task is not in the Trash, as it was not
// when it was undone. Undo of a restore writes its tombstone as an ordinary removal, so only the
// undo of the creating commit counts. The Trash's listing and a read of one task decide it here.
import { TASK_NODE } from "../search/rows.ts";

/**
 * The seq of the commit whose write the tombstone of a task holds, its creation's without one: the
 * task's node is `n` and its task row `t`, one alias for a row that holds both.
 */
export const removalSeqSql = (n: string, t: string): string =>
  `coalesce(json_extract(${n}.fp, '$.deleted'), ${t}.created_seq)`;

/** Whether the task of node `n` and task row `t` was removed on purpose: 1 or 0. */
export const inTrashSql = (n: string, t: string): string =>
  `(${n}.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM main.commits trash_c WHERE ` +
  `trash_c.seq = ${removalSeqSql(n, t)} AND trash_c.undo_of = ${t}.created_seq))`;

/**
 * How many tasks hold each effort size, by state: live ones and those in the Trash. One whose
 * creation was undone holds nothing.
 */
export const EFFORT_HOLDERS_SQL =
  "SELECT t.effort, sum(n.deleted_at IS NULL AND t.lifecycle = 'active') AS active, " +
  "sum(n.deleted_at IS NULL AND t.lifecycle <> 'active') AS finished, " +
  `sum(n.deleted_at IS NOT NULL) AS trash FROM main.tasks t ${TASK_NODE} ` +
  `WHERE t.effort IS NOT NULL AND (n.deleted_at IS NULL OR ${inTrashSql("n", "t")}) ` +
  "GROUP BY t.effort";

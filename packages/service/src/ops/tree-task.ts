// A task as the reads name it, from the tree's own tables: its task row `t`, its node `n`
// (storage's TASK_NODE), and the projects above it (`TASK_LEVELS`). A task's summary and context
// are its node's brief and description; its area is the top-level project it is in, its project
// the project inside one that holds it.
import { formatTaskRef, TASK_NODE, UNDER_PATH } from "@ttasks/storage";
export { UNDER_PATH, UNDER } from "@ttasks/storage";

/**
 * Project `id`'s (an SQL expression) path, which a call takes back; NULL where no path names it
 * alone (UNDER_PATH gives its ID then).
 */
export const PROJECT_PATH = (id: string): string => `nullif(${UNDER_PATH(id)}, ${id})`;

/** A project's `path` (PROJECT_PATH) as an answer's field: none where no path names it. */
export const pathOf = (
  row: Readonly<Record<string, unknown>> | undefined,
  column = "path",
): { path?: string } => (typeof row?.[column] === "string" ? { path: row[column] } : {});

/** A task's field versions or provenance: its task row's, with its node's under the task's names. */
const fieldsOf = (map: "fp" | "fv"): string =>
  `json_patch(t.${map}, json_object('title', json_extract(n.${map}, '$.title'), ` +
  `'brief', json_extract(n.${map}, '$.brief'), ` +
  `'description', json_extract(n.${map}, '$.description'), ` +
  `'under', json_extract(n.${map}, '$.place'), ` +
  `'deleted', json_extract(n.${map}, '$.deleted')))`;

/**
 * The project `tp` the task is right under, and the project `tg` above that one. A task under
 * another task is in no project.
 */
export const TASK_LEVELS =
  "LEFT JOIN main.nodes tp ON tp.id = n.parent_id AND tp.kind = 'project' " +
  "LEFT JOIN main.nodes tg ON tg.id = tp.parent_id AND tg.kind = 'project'";

/** The task's area's ID: the top-level project it is in. */
export const AREA_ID = "coalesce(tg.id, tp.id)";
/** The task's project's ID: the project inside an area that holds it. */
export const PROJECT_ID = "CASE WHEN tg.id IS NOT NULL THEN tp.id END";

/** A task's row under the names its reads give it (`TASK_NODE`, `TASK_LEVELS`). */
export const TASK_ROW =
  "t.id, t.ref, n.title, n.brief, n.description, t.lifecycle, t.status, " +
  "t.inbox, t.priority, t.effort, t.due_date, t.due_at, t.due_tz, t.planned_for, t.focus_on, " +
  "t.blocked_on, t.source_at, t.completed_at, t.completed_by, t.outcome, t.archived_reason, " +
  "t.wrap_state, t.reviewed_at, n.touched, max(n.version, t.version) AS version, n.deleted_at, " +
  "n.deleted_by, n.created_at, n.created_by, t.created_seq, " +
  `${fieldsOf("fp")} AS fp, ${fieldsOf("fv")} AS fv, n.position, ` +
  `${AREA_ID} AS area_id, ${PROJECT_ID} AS project_id`;

/** A task's `under` as answers give it, from its `UNDER` columns; none in no project. */
export function underOf(
  row: Readonly<Record<string, unknown>>,
  prefix: string,
): { under?: string } {
  const ref = row["under_ref"];
  if (typeof ref === "number" || typeof ref === "bigint") {
    return { under: formatTaskRef(prefix, Number(ref)) };
  }
  const path = row["under_path"];
  return typeof path === "string" && path !== "" ? { under: path } : {};
}

/** The tasks with what a row reads of them: `FROM ${TASKS}`. */
export const TASKS = `main.tasks t ${TASK_NODE} ${TASK_LEVELS}`;

/** The reference of the task `id` (an SQL expression) names; none for a routine or no task. */
export const taskRefOf = (id: string): string =>
  `(SELECT rt.ref FROM main.tasks rt JOIN main.nodes rn ON rn.id = rt.id AND rn.kind = 'task' ` +
  `WHERE rt.id = ${id})`;

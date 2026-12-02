// What the readers of a tree's changes ask of a change row (`main.changes c`), in the tree's own
// terms: the task it belongs to, whether it is of a task's or a project's own node, and a place as
// the area and project an answer names. A node is joined as `nk`, a project's parent as `pk`, a
// note as `nt` (CHANGE_JOINS).

/** The node a change is of, its parent, and the note it is of. */
export const CHANGE_JOINS =
  "LEFT JOIN main.nodes nk ON c.entity = 'nodes' AND nk.id = c.entity_id " +
  "LEFT JOIN main.nodes pk ON pk.id = nk.parent_id " +
  "LEFT JOIN main.notes nt ON c.entity = 'notes' AND nt.id = c.entity_id";

/**
 * A commit's kind as answers name it: an Undo, a Redo, or else operations, whatever command or
 * system step wrote it.
 */
export const COMMIT_KIND = (c: string): string =>
  `CASE WHEN ${c}.kind IN ('undo', 'redo') THEN ${c}.kind ELSE 'ops' END`;

/** The task a change belongs to: the node it is written under, when that is a task's. */
export const TASK_OF = "CASE WHEN substr(c.node_id, 1, 2) = 't_' THEN c.node_id END";

/** A task's creation is its node's: its task row's own create row is not one more change. */
export const COUNTED = "NOT (c.entity = 'tasks' AND c.action = 'create')";

/** A node's texts: written beside it, not one of its own fields. */
const TEXT = "coalesce(c.field, '') IN ('description', 'for_agents')";

/** A change of a task's own node or row, its texts aside. */
export const OF_TASK =
  `((c.entity = 'nodes' AND nk.kind = 'task' AND NOT ${TEXT}) OR ` +
  "(c.entity = 'tasks' AND c.action <> 'create'))";

/** A change of a project's own node at either level, its texts aside; `top`: an area's. */
export const OF_PROJECT = (top?: boolean): string =>
  `(c.entity = 'nodes' AND nk.kind = 'project' AND NOT ${TEXT}` +
  (top === undefined ? ")" : ` AND ${top ? "" : "NOT "}coalesce(pk.kind = 'space', 0))`);

/** A change of a node's texts: a task's, a project's, or the space's brief and texts. */
export const OF_TEXTS = `(c.entity = 'nodes' AND (${TEXT} OR (nk.kind = 'space' AND c.field = 'brief')))`;

/**
 * A task's or a project's field by the name answers give it: a place is where it is `under`, an
 * archive its lifecycle.
 */
export const FIELD =
  "CASE WHEN c.entity = 'nodes' AND nk.kind IN ('task', 'project') THEN CASE c.field " +
  "WHEN 'place' THEN 'under' WHEN 'archived' THEN 'lifecycle' ELSE c.field END " +
  "ELSE c.field END";

/**
 * The area and project of node `$p` (an SQL expression), as JSON: a task under a project at the top
 * is in that area; under a project inside one, in both.
 */
const GROUPING = (p: string) =>
  `(SELECT json_object('area_id', CASE WHEN g.kind = 'project' THEN g.id ELSE x.id END, ` +
  `'project_id', CASE WHEN g.kind = 'project' THEN x.id END) FROM main.nodes x ` +
  `LEFT JOIN main.nodes g ON g.id = x.parent_id WHERE x.id = ${p} AND x.kind = 'project')`;

/** A step's place: the reference number of the task it is under. */
const STEP_OF = (p: string) =>
  `(SELECT json_object('task_ref', t.ref) FROM main.tasks t WHERE t.id = ${p})`;

/** A place before or after a change: its area and project, the task it is a step of, or neither. */
export const AS_GROUPING = (side: "before" | "after"): string =>
  `coalesce(${GROUPING(`json_extract(c.${side}, '$.parent_id')`)}, ` +
  `${STEP_OF(`json_extract(c.${side}, '$.parent_id')`)}, ` +
  `json_object('area_id', NULL, 'project_id', NULL))`;

/** A value before or after a change of a task's or a project's node, as answers give it. */
export const VALUE = (side: "before" | "after"): string =>
  `CASE WHEN c.entity = 'nodes' AND c.field = 'place' THEN ${AS_GROUPING(side)} ` +
  "WHEN c.entity = 'nodes' AND c.field = 'archived' THEN " +
  `CASE WHEN json_extract(c.${side}, '$') IS NULL THEN '"active"' ELSE '"archived"' END ` +
  `ELSE c.${side} END`;

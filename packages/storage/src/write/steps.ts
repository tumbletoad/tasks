// The undo stack as the service reads it before an undo: the step an undo takes and
// when its commit was last applied, by Undo's one rule (undo-rule.ts) over the tree's change rows,
// with the service's own kinds. They differ from the writer's (tree/steps.ts): a routine's time
// done or skipped and a source removed are no step here, and a link removed with a task's deletion
// is one by this check's own predicate. Making them one rule would change which commit a warning
// names; the two stay as they are. Its statements run on a reader whose `tasks`, `notes` and
// others may be views, so the tree's own tables are named `main.`.
import { ROUTINE_ROWS, SETTINGS, undoRule, type KindRows } from "../undo-rule.ts";

/** The kind of the node change row `a` is of. */
const kindOf = (a: string): string => `(SELECT kind FROM main.nodes WHERE id = ${a}.entity_id)`;
/** The task change row `c` belongs to. */
const TASK_OF = "CASE WHEN substr(c.node_id, 1, 2) = 't_' THEN c.node_id END";

/** A task node's field by the name a task's change goes by: its place and its archive. */
const NODE_FIELD: Readonly<Record<string, string | undefined>> = {
  under: "place",
  lifecycle: "archived",
  place: undefined,
  archived: undefined,
  description: undefined,
  for_agents: undefined,
};

/**
 * Change row `a` set task field `field` by the name a task's change goes by: of its task row, or
 * of its node (a task's texts aside, which are its texts' own).
 */
const taskField = (a: string, field: string): string => {
  const node = field in NODE_FIELD ? NODE_FIELD[field] : field;
  return (
    `((${a}.entity = 'tasks' AND ${a}.action <> 'create' AND ${a}.field = '${field}')` +
    (node === undefined
      ? ")"
      : ` OR (${a}.entity = 'nodes' AND ${a}.field = '${node}' AND ${kindOf(a)} = 'task'))`)
  );
};

/** A change row of commit `c.seq` that set field `field` of `c`'s task too. */
const sameTask = (field: string): string =>
  "EXISTS (SELECT 1 FROM main.changes d WHERE d.seq = c.seq " +
  `AND d.entity_id = ${TASK_OF} AND ${taskField("d", field)})`;

/** A project's own node at either level, its texts aside; `inside`: one inside another project. */
const project = (a: string, inside = false): string =>
  `(${a}.entity = 'nodes' AND ${kindOf(a)} = 'project' AND coalesce(${a}.field, '') ` +
  "NOT IN ('description', 'for_agents')" +
  (inside
    ? ` AND coalesce((SELECT p.kind FROM main.nodes x JOIN main.nodes p ON p.id = x.parent_id ` +
      `WHERE x.id = ${a}.entity_id), '') <> 'space')`
    : ")");

/** A node's texts: a node's description and text for agents, and the space's brief. */
const TEXTS =
  "(c.entity = 'nodes' AND (c.field IN ('description', 'for_agents') " +
  `OR (c.field = 'brief' AND ${kindOf("c")} = 'space')))`;

/** A note, or a log entry: a lesson is neither. */
const note = (kinds: "note" | "entry"): string =>
  "(c.entity = 'notes' AND " +
  `${kinds === "note" ? "" : "coalesce("}(SELECT kind FROM main.notes WHERE id = c.entity_id)` +
  (kinds === "note" ? " = 'note')" : ", '') <> 'learning')");

/** A project node's change row `c` of commit `c.seq` that also moved it. */
const PROJECT_MOVED =
  "EXISTS (SELECT 1 FROM main.changes d WHERE d.seq = c.seq AND d.entity = 'nodes' " +
  "AND d.entity_id = c.entity_id AND d.field = 'place')";

/** How the tree's change rows show each kind the service's check takes (undo-rule.ts). */
const KINDS: KindRows = {
  finish: `${taskField("c", "lifecycle")} OR (${taskField("c", "wrap")} AND ${sameTask("lifecycle")})`,
  trash:
    `${taskField("c", "deleted")} OR (c.entity = 'pages' AND c.field = 'deleted') ` +
    `OR ((${taskField("c", "under")} OR ${taskField("c", "inbox")} OR ${taskField("c", "removed")} ` +
    "OR (c.entity = 'links' AND c.field = 'removed')) " +
    `AND ${sameTask("deleted")})`,
  note: `${note("note")} AND c.field = 'deleted'`,
  words:
    `${taskField("c", "title")} OR ${taskField("c", "brief")} ` +
    `OR (${project("c")} AND c.field = 'title') ` +
    `OR (${note("entry")} AND c.field = 'body') ` +
    // A page's words; a node's texts, the words alone.
    `OR (c.entity = 'pages' AND c.field IN ('title', 'brief', 'body')) OR ${TEXTS}`,
  setting: `c.entity = 'tasks' AND c.field IN (${SETTINGS}) AND ${kindOf("c")} = 'task'`,
  add:
    `(c.entity IN ('nodes', 'tasks', 'routines') AND c.action = 'create' ` +
    `AND ${kindOf("c")} IN ('task', 'routine')) ` +
    "OR (c.entity = 'notes' AND c.action = 'create' AND json_extract(c.after, '$.kind') = 'note') " +
    "OR (c.entity = 'attachments' AND c.action = 'create' AND EXISTS (SELECT 1 FROM main.changes d " +
    "WHERE d.seq = c.seq AND d.action = 'create' AND d.entity IN ('nodes', 'notes')))",
  // A routine's move too, as the writer takes it.
  move:
    `${taskField("c", "under")} OR (c.entity = 'nodes' AND c.field = 'place' ` +
    `AND ${kindOf("c")} = 'routine') OR (${project("c")} AND (c.field = 'place' ` +
    `OR (c.field = 'slug' AND ${PROJECT_MOVED})))`,
  group:
    `(${project("c")} AND (c.action = 'create' OR (c.field = 'archived' ` +
    "AND (json_extract(c.before, '$') IS NOT NULL OR json_extract(c.after, '$') IS NOT NULL)))) " +
    "OR (c.entity = 'folders' AND c.action = 'create' AND EXISTS (SELECT 1 FROM main.changes p " +
    `WHERE p.seq = c.seq AND p.action = 'create' AND ${project("p", true)}))`,
  dismissal: taskField("c", "reviewed_at"),
  // As the writer takes it: the kind, and what changed with it on the same node.
  repeat:
    "(c.entity = 'nodes' AND c.field = 'kind') OR EXISTS (SELECT 1 FROM main.changes d " +
    "WHERE d.seq = c.seq AND d.entity = 'nodes' AND d.field = 'kind' AND d.entity_id = c.node_id " +
    "AND (c.entity IN ('routines', 'runs') OR (c.entity = 'tasks' " +
    "AND c.field IN ('due', 'planned_for', 'inbox'))))",
  routine: ROUTINE_ROWS,
};

const RULE = undoRule(KINDS);

/**
 * When the person last applied commit `seq` before commit `before` (SQL expressions): its newest
 * redo before then that wrote something again, else the commit itself.
 */
export const appliedSql = (seq: string, before: string): string =>
  `(SELECT coalesce(max(r.seq), ${seq}) FROM main.commits r WHERE r.seq > ${seq} ` +
  `AND r.seq < ${before} AND r.redo_of = ${seq} ` +
  "AND EXISTS (SELECT 1 FROM changes c WHERE c.seq = r.seq))";

/**
 * The step an undo of principal `$principal` takes, with `applied`, the commit that last applied
 * it: the service's question before an undo.
 */
export const UNDO_TARGET_SQL = RULE.undoTarget;

// The undo stack as the service reads it before an undo (A1 3.10.1): the step an undo takes and
// when its commit was last applied, by Undo's one rule (undo-rule.ts) over the tree's change rows,
// with the service's own kinds. They differ from the writer's (tree/steps.ts): a routine's time
// done or skipped and a source removed are no step here, and a link removed with a task's deletion
// is one by this check's own predicate. Making them one rule would change which commit a warning
// names; the two stay as they are. Its statements run on a reader whose `tasks`, `notes` and
// others may be views, so the tree's own tables are named `main.`.
import { filedIntoNewGroup, undoRule, type KindRows } from "../undo-rule.ts";

/** The kind of the node change row `a` is of. */
const kindOf = (a: string): string => `(SELECT kind FROM main.nodes WHERE id = ${a}.entity_id)`;
/** The task change row `c` belongs to. */
const TASK_OF = "CASE WHEN substr(c.node_id, 1, 2) = 't_' THEN c.node_id END";

/** A task node's field by the name a task's change goes by: its brief, place and archive. */
const NODE_FIELD: Readonly<Record<string, string | undefined>> = {
  summary: "brief",
  grouping: "place",
  lifecycle: "archived",
  brief: undefined,
  place: undefined,
  archived: undefined,
  context: undefined,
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

/** The project a place is under, and the project above that one: the area and project it names. */
const PLACE_PARENT = "json_extract(c.after, '$.parent_id')";
const INTO =
  `CASE WHEN (SELECT kind FROM main.nodes WHERE id = ${PLACE_PARENT}) = 'project' ` +
  `THEN ${PLACE_PARENT} END, (SELECT up.id FROM main.nodes x JOIN main.nodes up ` +
  `ON up.id = x.parent_id WHERE x.id = ${PLACE_PARENT} AND x.kind = 'project' AND up.kind = 'project')`;

/** A task's move into an area or project that the same person's commit right before made. */
const INTO_NEW_GROUP = filedIntoNewGroup(INTO, project("g"));

/** How the tree's change rows show each kind the service's check takes (undo-rule.ts). */
const KINDS: KindRows = {
  finish: `${taskField("c", "lifecycle")} OR (${taskField("c", "wrap")} AND ${sameTask("lifecycle")})`,
  trash:
    `${taskField("c", "deleted")} OR (c.entity = 'pages' AND c.field = 'deleted') ` +
    `OR ((${taskField("c", "grouping")} OR ${taskField("c", "inbox")} OR ${taskField("c", "removed")} ` +
    "OR (c.entity = 'links' AND c.field IN ('grouping', 'inbox', 'removed'))) " +
    `AND ${sameTask("deleted")})`,
  note: `${note("note")} AND c.field = 'deleted'`,
  words:
    `${taskField("c", "title")} OR ${taskField("c", "summary")} ` +
    `OR (${note("entry")} AND c.field = 'body') ` +
    // A page's words; a node's texts, the words alone.
    `OR (c.entity = 'pages' AND c.field IN ('title', 'brief', 'body')) OR ${TEXTS}`,
  inbox: `${taskField("c", "inbox")} OR (${taskField("c", "status")} AND ${sameTask("inbox")})`,
  // A task's first filing: from under no project.
  filing:
    `(${taskField("c", "grouping")} AND coalesce((SELECT kind FROM main.nodes ` +
    "WHERE id = json_extract(c.before, '$.parent_id')), '') <> 'project') " +
    `OR (${taskField("c", "grouping")} AND ${INTO_NEW_GROUP})`,
  group:
    `(${project("c")} AND (c.action = 'create' OR (c.field = 'archived' ` +
    "AND (json_extract(c.before, '$') IS NOT NULL OR json_extract(c.after, '$') IS NOT NULL)))) " +
    "OR (c.entity = 'folders' AND c.action = 'create' AND EXISTS (SELECT 1 FROM main.changes p " +
    `WHERE p.seq = c.seq AND p.action = 'create' AND ${project("p", true)}))`,
  dismissal: taskField("c", "reviewed_at"),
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

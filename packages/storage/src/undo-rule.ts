// Undo's one rule: which of a person's commits are steps
// on their stack, and which step Undo and Redo take. A commit is a step when it changed something
// and every row it changed is of one of the kinds below; each schema says, kind by kind, how its
// change rows show that kind, so a kind added to one writer cannot be forgotten in the other.

/** The changes a person takes back with Undo. */
const UNDO_KINDS = [
  /** A check-off, a drop or a reopen, with the wrap-up that comes with it. */
  "finish",
  /** A move to the Trash or out of it, with what comes along with the task; a source removed or put back. */
  "trash",
  /** A note removed or put back. */
  "note",
  /** Words: a task's title, brief or description, a note's or a page's, a project's name. */
  "words",
  /** A task's own setting: its status, New, priority, effort, due date, star and what blocks it. */
  "setting",
  /** A new task, routine, note, page or source, with the pictures it placed. */
  "add",
  /**
   * A task's or a project's move to another parent, with the free name a project took there; a
   * source's move to another node, with the links that moved with it.
   */
  "move",
  /** A new group or project, and its archive and unarchive. */
  "group",
  /** Questions set aside. */
  "dismissal",
  /** A task that became a routine ("Repeat…"), or a routine a task again, with what came along. */
  "repeat",
  /** A routine paused or resumed, its schedule, who does it and an agent's words, with its open time. */
  "routine",
  /** A link from a node to a page or a source, added or taken off. */
  "link",
  /** A folder set, changed or cleared, with the folders inside the old one that moved along. */
  "folder",
] as const;

type UndoKind = (typeof UNDO_KINDS)[number];

/** A person's Stop of a run: a queued run straight to cancelled, a working one into cancelling. */
const STOP =
  "(c.entity = 'runs' AND c.field = 'state' AND (" +
  "(json_extract(c.before, '$.state') = 'queued' AND json_extract(c.after, '$.state') = 'cancelled') " +
  "OR (json_extract(c.after, '$.state') = 'cancelling' " +
  "AND json_extract(c.before, '$.state') <> 'cancelling')))";

/** A run's own change: every move of its state but a person's Stop. Its queue is the person's. */
const RUN_WORK = `(c.entity = 'runs' AND c.action = 'set' AND NOT ${STOP})`;

/** A run of task `$task` is work on it. */
export const RUNS_OF_TASK =
  " OR (c.entity = 'runs' AND c.entity_id IN (SELECT id FROM main.runs WHERE node_id = $task))";

/**
 * Who changed, after `$since`, field `$field` of row `$entity` `$id` (every field when it is
 * null), or anything of task `$task`: each author once with the time of their newest change. With
 * `$anyone` 0 the principal's own changes do not count, but for a run's own work, which the run
 * machine writes with the person's credential. `of`: the column of a change row that names its
 * task, in each writer's schema.
 */
export const newerSql = (of: string, runs: string): string =>
  `SELECT coalesce(${of}, CASE c.entity WHEN 'runs' THEN $task END) AS task, ` +
  `(c.entity = 'runs' AND NOT ${STOP}) AS run, k.author_id AS actor, a.kind AS kind, ` +
  "a.label AS label, k.origin AS origin, max(k.at) AS at " +
  "FROM changes c JOIN main.commits k ON k.seq = c.seq JOIN actors a ON a.id = k.author_id " +
  `WHERE c.seq > $since AND ($anyone = 1 OR NOT (k.principal_id = $principal AND NOT ${RUN_WORK})) ` +
  "AND ((c.entity = $entity AND c.entity_id = $id AND ($field IS NULL OR c.field = $field)) " +
  `OR ($task IS NOT NULL AND (${of} = $task${runs}))) ` +
  "GROUP BY 1, 2, k.author_id, k.origin";

/** A task's own settings, by the names its change rows give them in either writer's schema. */
export const SETTINGS = "'status', 'inbox', 'priority', 'effort', 'due', 'focus', 'blocked_on'";

/** For each kind, an SQL condition on change row `c`: that row is of the kind. */
export type KindRows = Readonly<Record<UndoKind, string>>;

/**
 * A routine's own setting, in either writer's schema: the open time only beside a new pause,
 * schedule or doer, since the service's clock moves it on alone.
 */
export const ROUTINE_ROWS =
  "c.entity = 'routines' AND c.action = 'set' AND (c.field IN ('paused', 'schedule', 'instance', " +
  "'instruction', 'choice') OR (c.field = 'open' AND EXISTS (SELECT 1 FROM main.changes d WHERE d.seq = c.seq " +
  "AND d.entity = 'routines' AND d.entity_id = c.entity_id AND d.field IN ('paused', 'schedule', " +
  "'instance'))))";

export interface UndoRule {
  /** Whether commit `seq` (an SQL expression) is a step. */
  step: (seq: string) => string;
  /** The step an undo of `$principal` takes, with `applied`: the commit that last applied it. */
  undoTarget: string;
  /** The step a redo of `$principal` takes: the one undone last, answered through its undo. */
  redoTarget: string;
}

export function undoRule(kinds: KindRows): UndoRule {
  const kept = UNDO_KINDS.map((kind) => `(${kinds[kind]})`).join(" OR ");
  const step = (seq: string): string =>
    `(EXISTS (SELECT 1 FROM changes c WHERE c.seq = ${seq}) AND NOT EXISTS (SELECT 1 FROM changes c ` +
    `WHERE c.seq = ${seq} AND NOT coalesce(${kept}, 0)))`;
  // Of the principal's done steps, the one applied last: by its newest redo, else by its own seq.
  const undoTarget =
    "WITH newest AS (SELECT seq, id, undo_status, undone_by, seq AS applied FROM main.commits k " +
    `WHERE principal_id = $principal AND undo_status = 'done' AND ${step("k.seq")} ` +
    "ORDER BY seq DESC LIMIT 1) " +
    "SELECT * FROM (SELECT t.seq AS seq, t.id AS id, t.undo_status AS undo_status, " +
    "t.undone_by AS undone_by, r.seq AS applied FROM main.commits r JOIN main.commits t ON t.seq = r.redo_of " +
    "WHERE r.seq > coalesce((SELECT seq FROM newest), 0) AND r.principal_id = $principal " +
    `AND r.kind = 'redo' AND t.undo_status = 'done' AND ${step("t.seq")} ` +
    "ORDER BY r.seq DESC LIMIT 1) " +
    "UNION ALL SELECT * FROM newest ORDER BY applied DESC LIMIT 1";
  const redoTarget =
    "SELECT seq, id, undo_status, undone_by, undone_by AS applied FROM main.commits k " +
    `WHERE principal_id = $principal AND undo_status = 'undone' AND ${step("k.seq")} ` +
    "ORDER BY undone_by DESC LIMIT 1";
  return { step, undoTarget, redoTarget };
}

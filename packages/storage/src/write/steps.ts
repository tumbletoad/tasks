// The undo stack as the service reads it under today's names (A1 3.10.1): the step an undo takes
// and when its commit was last applied, by Undo's one rule (undo-rule.ts) over today's change rows.
// The tree's own Undo and Redo are tree/steps.ts.
import { filedIntoNewGroup, undoRule, type KindRows } from "../undo-rule.ts";

/** A change row of commit `c` whose task `c` also changed `field`. */
const sameTask = (field: string): string =>
  "EXISTS (SELECT 1 FROM changes d WHERE d.seq = c.seq AND d.entity = 'tasks' " +
  `AND d.entity_id = c.task_id AND d.field = '${field}')`;

/**
 * A move of task row `c` into an area or project that the same person's commit right before made:
 * the page's new area or project, made and then filed into.
 */
const INTO_NEW_GROUP = filedIntoNewGroup(
  "json_extract(c.after, '$.area_id'), json_extract(c.after, '$.project_id')",
  "g.entity IN ('areas', 'projects')",
);

/** How this schema's change rows show each kind Undo is for (undo-rule.ts). */
const KINDS: KindRows = {
  finish:
    "(c.entity = 'tasks' AND c.field = 'lifecycle') " +
    `OR (c.entity = 'tasks' AND c.field = 'wrap' AND ${sameTask("lifecycle")})`,
  trash:
    "(c.entity = 'tasks' AND c.field = 'deleted') " +
    "OR (c.entity = 'pages' AND c.field = 'deleted') " +
    "OR (c.entity IN ('tasks', 'task_sources') AND c.field IN ('grouping', 'inbox', 'removed') " +
    `AND ${sameTask("deleted")})`,
  note: "c.entity = 'notes' AND c.field = 'deleted'",
  words:
    "(c.entity = 'tasks' AND c.field IN ('title', 'summary', 'context')) " +
    "OR (c.entity IN ('notes', 'log_entries') AND c.field = 'body') " +
    // A page's words; a node's texts, the words alone.
    "OR (c.entity = 'pages' AND c.field IN ('title', 'brief', 'body')) " +
    "OR (c.entity = 'node_texts')",
  inbox:
    "(c.entity = 'tasks' AND c.field = 'inbox') " +
    `OR (c.entity = 'tasks' AND c.field = 'status' AND ${sameTask("inbox")})`,
  filing:
    "(c.entity = 'tasks' AND c.field = 'grouping' " +
    "AND json_extract(c.before, '$.area_id') IS NULL AND json_extract(c.before, '$.project_id') IS NULL) " +
    `OR (c.entity = 'tasks' AND c.field = 'grouping' AND ${INTO_NEW_GROUP})`,
  group:
    "(c.entity IN ('areas', 'projects') " +
    "AND (c.action = 'create' OR (c.field = 'lifecycle' " +
    "AND '\"archived\"' IN (c.before, c.after)))) " +
    "OR (c.entity IN ('folders', 'places') AND c.action = 'create' AND EXISTS (SELECT 1 FROM changes p " +
    "WHERE p.seq = c.seq AND p.entity = 'projects' AND p.action = 'create'))",
  dismissal: "c.entity = 'tasks' AND c.field = 'reviewed_at'",
};

const RULE = undoRule(KINDS);

/**
 * When the person last applied commit `seq` before commit `before` (SQL expressions): its newest
 * redo before then that wrote something again, else the commit itself.
 */
export const appliedSql = (seq: string, before: string): string =>
  `(SELECT coalesce(max(r.seq), ${seq}) FROM commits r WHERE r.seq > ${seq} ` +
  `AND r.seq < ${before} AND r.redo_of = ${seq} ` +
  "AND EXISTS (SELECT 1 FROM changes c WHERE c.seq = r.seq))";

/**
 * The step an undo of principal `$principal` takes, with `applied`, the commit that last applied
 * it: the service's question before an undo.
 */
export const UNDO_TARGET_SQL = RULE.undoTarget;

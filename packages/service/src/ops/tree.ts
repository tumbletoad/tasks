// A tree space, served by the same handlers as today's: its writer takes today's requests
// (storage's tree/plan.ts), and its reader shows the tree's tables under today's names, so one
// handler per entry decides, plans and answers for both backends. Only test and trial spaces are
// trees until the switch; an entry, a field or an operation whose family has not moved yet is
// refused on them by name.
import { AppError, type AnyEntry } from "@ttasks/contracts";
import type { Operation, Query, SpaceWriterHandle, WorkerConnection } from "@ttasks/storage";
import { planGap } from "@ttasks/storage";
import { parseQuery, termsOf } from "../search/query.ts";
import { invalid } from "./errors.ts";

/** Whether a space is a tree: its writer or its reader says so. */
export const isTree = (space: {
  readonly writer?: Pick<SpaceWriterHandle, "backend"> | undefined;
  readonly reader?: Pick<WorkerConnection, "backend"> | undefined;
}): boolean => space.writer?.backend === "tree" || space.reader?.backend === "tree";

/** The refusal of an entry, a field or a form whose family has not moved to the tree yet. */
export const notOnTreeYet = (what: string): AppError =>
  new AppError({
    code: "op_unknown",
    message: `${what} does not work on a tree space yet.`,
    hint: "Use a space made before the tree, or wait for the step that moves it.",
  });

/** The entries a tree space serves, with the fields of each whose family has not moved yet. */
const ON_TREE: Readonly<Record<string, readonly string[]>> = {
  "task.add": [],
  "task.update": [],
  "folder.manage": [],
  "prefs.manage": [],
  "task.finish": [],
  "task.reopen": [],
  "task.delete": [],
  "task.get": [],
  "launch.open": [],
  "activity.list": [],
  "task.trash": [],
  "entry.add": [],
  "entry.edit": [],
  "note.remove": [],
  "node.instruct": [],
  "history.undo": [],
  "history.redo": [],
  "page.write": [],
  "page.read": [],
  "page.history": [],
  "page.trashed": [],
  "receipt.get": [],
  "task.search": [],
  "space.status": [],
  "task.finished": [],
  "routine.manage": [],
  "group.manage": [],
};

/**
 * The search filters a tree space answers now: words, a task's status, size, priority, due date
 * and dates, its area and project, its folder and the machines it has one on, its sources, the
 * Inbox, the star, overdue, finished and wrapped, live sessions, and `id:`. The others read what a
 * tree keeps elsewhere (its notes, learnings and proposals), and come with their families.
 */
const FILTERS: ReadonlySet<string> = new Set([
  "in",
  "status",
  "effort",
  "area",
  "project",
  "p",
  "due",
  "created",
  "completed",
  "id",
  "folder",
  "on",
  "source",
  "by",
  "updated",
  "sort",
]);
const IS: ReadonlySet<string> = new Set([
  "inbox",
  "focus",
  "overdue",
  "completed",
  "archived",
  "unwrapped",
  "bound",
]);

const HAS: ReadonlySet<string> = new Set(["folder", "sources", "notes", "questions", "learnings"]);

/** A search's part the tree does not answer yet, by its name. */
function searchGap(input: Record<string, unknown>): string | undefined {
  if (typeof input["q"] !== "string") return undefined;
  for (const term of termsOf(parseQuery(input["q"]))) {
    if (term.type !== "filter") continue;
    const value = term.value.toLowerCase();
    if (
      term.key === "is"
        ? IS.has(value)
        : term.key === "has"
          ? HAS.has(value)
          : FILTERS.has(term.key)
    ) {
      continue;
    }
    return `${term.key}:${term.key === "is" || term.key === "has" ? term.value : ""}`;
  }
  return undefined;
}

/** Refuses on a tree space an entry, or a field of one, that the tree does not take yet. */
export function checkOnTree(entry: AnyEntry, input: Record<string, unknown>): void {
  const later = ON_TREE[entry.name];
  if (later === undefined) throw notOnTreeYet(entry.name);
  // A tree space keeps its lessons in pages. A session on a skill older than the library still
  // sends them with its finish, and is told what to send.
  const lessons = entry.name === "task.finish" ? input["learnings"] : undefined;
  if (Array.isArray(lessons) && lessons.length > 0) {
    throw invalid(
      "learnings",
      "This space keeps its lessons in pages, and a finish takes no learnings",
      'Write each lesson into a page with write_page, then finish with library: the pages you updated, such as library: ["<page-ref>"], or library: "nothing reusable".',
    );
  }
  const field =
    later.find((key) => input[key] !== undefined) ??
    (entry.name === "task.search" ? searchGap(input) : undefined);
  if (field !== undefined) throw notOnTreeYet(`${entry.name} with ${field}`);
}

/** Whether a search names `in:`, a place at any depth, which only a tree has. */
function searchesIn(input: Record<string, unknown>): boolean {
  if (typeof input["q"] !== "string") return false;
  try {
    return termsOf(parseQuery(input["q"])).some((t) => t.type === "filter" && t.key === "in");
  } catch {
    // The search refuses a query it cannot read itself.
    return false;
  }
}

/** The entries that write a note, which a tree space also takes `on` a project, the space or a page. */
const NOTE_ENTRIES: ReadonlySet<string> = new Set(["entry.add", "entry.edit", "note.remove"]);

/**
 * Refuses on a space on today's storage what only the tree has: a routine, a task's `repeat`, a
 * search `in:` a place, and a note `on` something other than a task,
 * a source on a project or the space, and a link. Every space a person has is
 * on today's storage until the switch.
 */
export function checkOnToday(entry: AnyEntry, input: Record<string, unknown>): void {
  const drafted = (key: string) =>
    Array.isArray(input[key]) &&
    (input[key] as unknown[]).some((d) => typeof d === "object" && d !== null && "under" in d);
  if (
    (entry.name === "task.update" && input["under"] !== undefined) ||
    (entry.name === "task.add" && drafted("tasks")) ||
    (entry.name === "task.finish" && drafted("follow_ups"))
  ) {
    throw new AppError({
      code: "invalid_input",
      message:
        "A task under a task is only on a space on the new storage, and this one is on today's.",
      hint: "Leave out under: name its area or project.",
      data: { issues: [{ path: "under", message: "under is for the new storage" }] },
    });
  }
  if (NOTE_ENTRIES.has(entry.name) && input["on"] !== undefined) {
    throw new AppError({
      code: "invalid_input",
      message:
        "A note on a project, the space or a page is only on a space on the new storage, and this one is on today's.",
      hint: "Leave out on: name the task it belongs to.",
      data: { issues: [{ path: "on", message: "on is for the new storage" }] },
    });
  }
  const linking = input["action"] === "link" || input["action"] === "unlink";
  if (entry.name === "page.write" && (linking || input["source"] !== undefined)) {
    const field = linking ? "action" : "source";
    throw new AppError({
      code: "invalid_input",
      message:
        "A source on a project or the space, and a link, are only on a space on the new storage, and this one is on today's.",
      hint: linking
        ? "Move the page up to the level both need it at."
        : "Put the source on the task it belongs to with update_task add_sources.",
      data: { issues: [{ path: field, message: `${field} is for the new storage` }] },
    });
  }
  if (entry.name === "task.finish" && input["subtasks"] !== undefined) {
    throw new AppError({
      code: "invalid_input",
      message: "Subtasks are only on a space on the new storage, and this one is on today's.",
      hint: "Leave out subtasks.",
      data: { issues: [{ path: "subtasks", message: "subtasks is for the new storage" }] },
    });
  }
  if (entry.name === "task.search" && searchesIn(input)) {
    throw new AppError({
      code: "invalid_input",
      message: "in: works only on a space on the new storage, and this one is on today's.",
      hint: "Use area: or project: here.",
      data: { issues: [{ path: "q", message: "in: is for the new storage" }] },
    });
  }
  const drafts = Array.isArray(input["tasks"]) ? (input["tasks"] as unknown[]) : [];
  const repeats =
    entry.name === "routine.manage" ||
    (entry.name === "task.update" && input["repeat"] !== undefined) ||
    (entry.name === "task.add" &&
      drafts.some((d) => typeof d === "object" && d !== null && "repeat" in d));
  if (!repeats) return;
  throw new AppError({
    code: "op_unknown",
    message: "Routines work only on a space on the new storage, and this one is on today's.",
    hint: "Add it as a task with a due date for now.",
  });
}

/** Refuses a plan with an operation, or a field of one, that the tree does not take yet. */
export function checkPlan(entry: AnyEntry, ops: readonly Operation[]): void {
  for (const op of ops) {
    const gap = planGap(op);
    if (gap !== undefined) throw notOnTreeYet(`${entry.name} with ${gap}`);
  }
}

// The tree's tables under the names today's reads use. Each statement is prefixed with common
// table expressions named as today's tables; inside them `main.` names the tree's own. A task under
// a top-level project is in that project as its area; under a project inside one, in both.

/** A task's field versions or provenance: its node row's under today's names, with its task row's. */
const FIELD_SEQS = (map: "fp" | "fv") =>
  `json_patch(t.${map}, json_object('title', json_extract(n.${map}, '$.title'), ` +
  `'summary', json_extract(n.${map}, '$.brief'), ` +
  `'context', json_extract(n.${map}, '$.description'), ` +
  `'grouping', json_extract(n.${map}, '$.place'), ` +
  `'deleted', json_extract(n.${map}, '$.deleted')))`;

/** What a search presents as tasks besides the tasks: a tree's routines, or its projects. */
export type Presented = "routine" | "project";

/** Whether node `n` or a project above it is archived: an archive stamps only the project itself. */
const ARCHIVED_HERE_OR_ABOVE = (n: string) =>
  `EXISTS (WITH RECURSIVE above(id) AS (SELECT ${n}.id UNION ALL SELECT x.parent_id ` +
  "FROM main.nodes x JOIN above ON x.id = above.id WHERE x.parent_id IS NOT NULL) " +
  "SELECT 1 FROM above JOIN main.nodes a ON a.id = above.id WHERE a.archived_at IS NOT NULL)";

/**
 * A node's lifecycle as a task's, from node `n` and its task row `t`: a routine or a project under
 * an archived project is archived with it, and an active search leaves it out.
 */
const lifecycleOf = (kind: "task" | Presented, n: string, t: string): string =>
  kind === "task"
    ? `${t}.lifecycle`
    : `CASE WHEN ${ARCHIVED_HERE_OR_ABOVE(n)} THEN 'archived' ELSE ` +
      `${kind === "project" ? "'active'" : `${t}.lifecycle`} END`;

/**
 * A routine is due at its open time only while the person does it: an agent's routine and a paused
 * one wait on nobody.
 */
const ROUTINE_DUE =
  "CASE WHEN r.instance IS NULL AND r.paused = 0 AND r.due_at IS NULL THEN r.due_date END AS due_date, " +
  "CASE WHEN r.instance IS NULL AND r.paused = 0 THEN r.due_at END AS due_at, r.tz AS due_tz";

/** Today's `tasks` over the tree's nodes of `kind`, with what a task's row holds where it has one. */
const tasksOf = (kind: "task" | Presented): string =>
  "tasks AS (SELECT n.id, t.ref, n.title, n.brief AS summary, n.description AS context, " +
  `${lifecycleOf(kind, "n", "t")} AS lifecycle, ` +
  "t.status, t.inbox, t.priority, t.effort, " +
  `${kind === "routine" ? ROUTINE_DUE : "t.due_date, t.due_at, t.due_tz"}, ` +
  "t.planned_for, NULL AS owner, t.focus_on, t.waiting_on, t.source_at, t.completed_at, t.completed_by, t.outcome, t.archived_reason, " +
  `t.wrap_state, t.reviewed_at, n.touched, ${kind === "project" ? "n.version" : "max(n.version, t.version)"} AS version, ` +
  "n.deleted_at, n.deleted_by, n.created_at, n.created_by, " +
  `${kind === "project" ? "n" : "t"}.created_seq, ${FIELD_SEQS("fp")} AS fp, ` +
  `${FIELD_SEQS("fv")} AS fv, n.position, ` +
  "CASE WHEN p.kind = 'project' THEN coalesce(g.id, p.id) END AS area_id, " +
  "CASE WHEN p.kind = 'project' AND g.id IS NOT NULL THEN p.id END AS project_id " +
  (kind === "project"
    ? "FROM main.nodes n LEFT JOIN main.tasks t ON t.id = n.id "
    : "FROM main.tasks t JOIN main.nodes n ON n.id = t.id ") +
  (kind === "routine" ? "JOIN main.routines r ON r.id = t.id " : "") +
  "LEFT JOIN main.nodes p ON p.id = n.parent_id " +
  `LEFT JOIN main.nodes g ON g.id = p.parent_id AND g.kind = 'project' WHERE n.kind = '${kind}')`;

const GROUP_COLUMNS =
  "n.id, n.slug, n.title, n.brief, n.color, n.position, n.deleted_at, n.created_seq, n.version, " +
  "n.fv, n.fp, CASE WHEN n.archived_at IS NULL THEN 'active' ELSE 'archived' END AS lifecycle";

/** What a node is by today's kinds: the space, an area at the top, or a project inside one. */
const KIND_OF = (n: string, above: string) =>
  `CASE ${n}.kind WHEN 'project' THEN CASE ${above}.kind WHEN 'space' THEN 'area' ` +
  `ELSE 'project' END ELSE ${n}.kind END`;

const PAGES =
  `pages AS (SELECT p.id, p.ref, ${KIND_OF("o", "a")} AS owner_kind, p.owner_id, p.title, ` +
  "p.brief, p.body, p.created_at, p.created_by, p.deleted_at, p.deleted_by, p.created_seq, " +
  "p.version, p.fv, p.fp FROM main.pages p JOIN main.nodes o ON o.id = p.owner_id " +
  "LEFT JOIN main.nodes a ON a.id = o.parent_id)";

/** The commit that last wrote field `$f` of node `n`, 0 for one never written. */
const WRITTEN = (f: string) => `coalesce(json_extract(n.fv, '$.${f}'), 0)`;

/**
 * A node's texts, once they were written: the space's brief is here, an area's and a project's in
 * their own rows. Their version is that of the texts alone, as today's row of them has it.
 */
const NODE_TEXTS =
  `node_texts AS (SELECT n.id AS owner_id, ${KIND_OF("n", "a")} AS owner_kind, ` +
  "CASE n.kind WHEN 'space' THEN n.brief ELSE '' END AS brief, n.description, n.for_agents, " +
  `n.created_seq, max(${WRITTEN("description")}, ${WRITTEN("for_agents")}, ` +
  `CASE n.kind WHEN 'space' THEN ${WRITTEN("brief")} ELSE 0 END) AS version, n.fv, n.fp ` +
  "FROM main.nodes n LEFT JOIN main.nodes a " +
  "ON a.id = n.parent_id WHERE (n.kind = 'space' AND json_type(n.fv, '$.brief') IS NOT NULL) " +
  "OR (n.kind IN ('space', 'project') AND (json_type(n.fv, '$.description') IS NOT NULL " +
  "OR json_type(n.fv, '$.for_agents') IS NOT NULL)))";

const AREAS =
  `areas AS (SELECT ${GROUP_COLUMNS} FROM main.nodes n JOIN main.nodes s ON s.id = n.parent_id ` +
  "WHERE n.kind = 'project' AND s.kind = 'space')";

const PROJECTS =
  `projects AS (SELECT ${GROUP_COLUMNS}, n.parent_id AS area_id FROM main.nodes n ` +
  "JOIN main.nodes a ON a.id = n.parent_id WHERE n.kind = 'project' AND a.kind = 'project')";

/**
 * Today's area and project of the tree's node `$p` (an SQL expression), as JSON: a task under a
 * project at the top is in that area; under a project inside one, in both.
 */
const GROUPING = (p: string) =>
  `(SELECT json_object('area_id', CASE WHEN g.kind = 'project' THEN g.id ELSE x.id END, ` +
  `'project_id', CASE WHEN g.kind = 'project' THEN x.id END) FROM main.nodes x ` +
  `LEFT JOIN main.nodes g ON g.id = x.parent_id WHERE x.id = ${p} AND x.kind = 'project')`;

/** A place's change as today's `grouping`: the area and project before or after it. */
const AS_GROUPING = (side: "before" | "after") =>
  `coalesce(${GROUPING(`json_extract(c.${side}, '$.parent_id')`)}, ` +
  `json_object('area_id', NULL, 'project_id', NULL))`;

/**
 * The tree's changes under today's names: a task's node row and its task row are today's `tasks`,
 * a project's node row an area's or a project's, a node's texts its `node_texts`, a note by its
 * kind, a link a task's source. A place is today's `grouping`, an archive its lifecycle, a task's
 * brief and description its summary and context. A task's create is one row, as today's, and a
 * task's and a project's say the area and project they were made in.
 */
const CHANGES =
  "changes AS (SELECT c.seq, c.n, c.op, CASE " +
  "WHEN c.entity = 'nodes' AND c.field IN ('description', 'for_agents') THEN 'node_texts' " +
  "WHEN c.entity = 'nodes' AND nk.kind = 'space' AND c.field = 'brief' THEN 'node_texts' " +
  "WHEN c.entity = 'nodes' AND nk.kind = 'task' THEN 'tasks' " +
  "WHEN c.entity = 'nodes' AND nk.kind = 'project' THEN " +
  "CASE pk.kind WHEN 'space' THEN 'areas' ELSE 'projects' END " +
  "WHEN c.entity = 'notes' THEN CASE nt.kind WHEN 'note' THEN 'notes' " +
  "WHEN 'learning' THEN 'learnings' ELSE 'log_entries' END " +
  "WHEN c.entity = 'links' THEN 'task_sources' ELSE c.entity END AS entity, " +
  "c.entity_id, CASE WHEN substr(c.node_id, 1, 2) = 't_' THEN c.node_id END AS task_id, " +
  "c.node_id, c.action, CASE WHEN c.entity = 'nodes' AND nk.kind IN ('task', 'project') THEN " +
  "CASE c.field WHEN 'brief' THEN CASE nk.kind WHEN 'task' THEN 'summary' ELSE 'brief' END " +
  "WHEN 'description' THEN CASE nk.kind WHEN 'task' THEN 'context' ELSE 'description' END " +
  "WHEN 'place' THEN 'grouping' WHEN 'archived' THEN 'lifecycle' ELSE c.field END " +
  "ELSE c.field END AS field, " +
  "CASE WHEN c.entity = 'nodes' AND c.field = 'place' THEN " +
  `${AS_GROUPING("before")} WHEN c.entity = 'nodes' AND c.field = 'archived' THEN ` +
  "CASE WHEN json_extract(c.before, '$') IS NULL THEN '\"active\"' ELSE '\"archived\"' END " +
  "ELSE c.before END AS before, " +
  "CASE WHEN c.entity = 'nodes' AND c.field = 'place' THEN " +
  `${AS_GROUPING("after")} WHEN c.entity = 'nodes' AND c.field = 'archived' THEN ` +
  "CASE WHEN json_extract(c.after, '$') IS NULL THEN '\"active\"' ELSE '\"archived\"' END " +
  "WHEN c.entity = 'nodes' AND c.action = 'create' AND nk.kind IN ('task', 'project') THEN " +
  `json_patch(c.after, ${AS_GROUPING("after")}) ELSE c.after END AS after, ` +
  "c.before_ver, c.before_prov, c.after_prov FROM main.changes c " +
  "LEFT JOIN main.nodes nk ON c.entity = 'nodes' AND nk.id = c.entity_id " +
  "LEFT JOIN main.nodes pk ON pk.id = nk.parent_id " +
  "LEFT JOIN main.notes nt ON c.entity = 'notes' AND nt.id = c.entity_id " +
  "WHERE NOT (c.entity = 'tasks' AND c.action = 'create'))";

/**
 * A search document's task: the node of `kind` that holds it. A project's own document counts as a
 * task's, so the search that finds tasks finds a project by its name and brief too.
 */
const docsOf = (kind: "task" | Presented): string =>
  "search_docs AS (SELECT d.doc, " +
  (kind === "project"
    ? "CASE d.kind WHEN 'project' THEN 'task' ELSE d.kind END AS kind"
    : "d.kind") +
  ", d.entity_id, d.seq, " +
  `CASE WHEN h.kind = '${kind}' THEN d.node_id END AS task_id, ` +
  `CASE WHEN h.kind = '${kind}' THEN ${lifecycleOf(kind, "h", "ht")} END AS lifecycle, ` +
  "'all' AS audience FROM main.search_docs d JOIN main.nodes h ON h.id = d.node_id " +
  "LEFT JOIN main.tasks ht ON ht.id = h.id)";

/** A task's log: the entries of its one thread that are not notes. */
const LOG_ENTRIES =
  "log_entries AS (SELECT e.id, e.owner_id AS task_id, e.ordinal, e.author_id, e.session_id, " +
  "e.run_id, e.kind, e.body, e.created_at, e.deleted_at, e.created_seq, e.version, e.fv, e.fp " +
  "FROM main.notes e JOIN main.nodes h ON h.id = e.owner_id AND h.kind = 'task' " +
  "WHERE e.kind NOT IN ('note', 'learning'))";

/** A task's notes: the entries of its one thread that are notes. */
const NOTES =
  "notes AS (SELECT e.id, e.owner_id AS task_id, e.ordinal, e.author_id, e.session_id, " +
  "e.run_id, CASE e.for_agents WHEN 1 THEN 'agents' ELSE 'self' END AS addressee, e.body, " +
  "'all' AS audience, e.created_at, e.edited_at, e.deleted_at, e.created_seq, e.version, e.fv, " +
  "e.fp FROM main.notes e JOIN main.nodes h ON h.id = e.owner_id AND h.kind = 'task' " +
  "WHERE e.kind = 'note')";

/** A task's learnings: the entries of its one thread that are learnings. */
const LEARNINGS =
  "learnings AS (SELECT e.id, e.owner_id AS task_id, printf('%012d', e.ordinal) AS position, " +
  "e.body, e.author_id AS created_by, e.created_at, e.deleted_at, e.created_seq, e.version, " +
  "e.fv, e.fp FROM main.notes e JOIN main.nodes h ON h.id = e.owner_id AND h.kind = 'task' " +
  "WHERE e.kind = 'learning')";

const SOURCES =
  "sources AS (SELECT s.id, s.source_key, s.kind, s.title, s.who, s.outside_ref AS ref, s.url, " +
  "s.at, s.created_at, s.created_by, s.deleted_at, s.created_seq, s.version, s.fv, s.fp, " +
  "'{}' AS ext FROM main.sources s)";

/** A task's sources: its links to them, held (`origin`) or made by hand, as today's links. */
const TASK_SOURCES =
  "task_sources AS (SELECT l.owner_id AS task_id, l.target_id AS source_id, " +
  "CASE l.origin WHEN 1 THEN 'origin' ELSE 'related' END AS role, l.position, l.added_by, " +
  "l.removed_at, l.created_seq, l.version, l.fv, l.fp FROM main.links l " +
  "JOIN main.sources s ON s.id = l.target_id)";

/** A node's folder on each machine: its default one. */
const FOLDERS =
  "folders AS (SELECT f.id, CASE o.kind WHEN 'task' THEN 'task' ELSE 'project' END " +
  "AS owner_kind, f.owner_id, f.machine_id, f.path, f.created_at, f.deleted_at, f.created_seq, " +
  "f.version, f.fv, f.fp FROM main.folders f JOIN main.nodes o ON o.id = f.owner_id " +
  "WHERE f.is_default = 1)";

/** A commit by today's kinds: an Undo, a Redo, or operations, as the space's own system commits are. */
const COMMITS =
  "commits AS (SELECT c.seq, c.id, c.epoch, c.incarnation, c.at, c.actor_kind, c.principal_id, " +
  "c.author_id, c.scope_id, c.machine_id, c.session_id, c.run_id, c.origin, c.request_id, " +
  "CASE WHEN c.kind IN ('undo', 'redo') THEN c.kind ELSE 'ops' END AS kind, c.ops, c.affected, " +
  "c.reason, c.undo_status, c.undone_by, c.undo_of, c.redo_of FROM main.commits c)";

/** A run as today's row has it: the tree names a folder where today's names a place. */
const RUNS = "runs AS (SELECT r.*, NULL AS place_id FROM main.runs r)";

/** A tree space keeps no aliases: none is found. */
const ALIASES =
  "aliases AS (SELECT NULL AS namespace, NULL AS alias, NULL AS entity_kind, NULL AS entity_id " +
  "WHERE 0)";

const viewsOf = (kind: "task" | Presented): string =>
  [
    tasksOf(kind),
    AREAS,
    PROJECTS,
    PAGES,
    NODE_TEXTS,
    CHANGES,
    COMMITS,
    docsOf(kind),
    LOG_ENTRIES,
    NOTES,
    LEARNINGS,
    SOURCES,
    TASK_SOURCES,
    FOLDERS,
    RUNS,
    ALIASES,
  ].join(", ");

const VIEWS = viewsOf("task");

const withViews = (views: string, sql: string): string => {
  const own = /^\s*WITH(\s+RECURSIVE)?\s/iu.exec(sql);
  if (own === null) return `WITH ${views} ${sql}`;
  return `WITH${own[1] ?? ""} ${views}, ${sql.slice(own[0].length)}`;
};

/** A statement of today's reads as it runs on a tree space. */
export const treeSql = (sql: string): string => withViews(VIEWS, sql);

/**
 * A search's statement over a tree's routines or projects in place of its tasks, for the tree's own
 * tables (`treeTables`): the one search finds them by the same words and filters.
 */
export const presentedSql = (sql: string, kind: Presented): string => withViews(viewsOf(kind), sql);

const views = new WeakMap<WorkerConnection, WorkerConnection>();
/** A served reader answers it with the tree's own tables, also through a wrapper that passes it on. */
const TABLES = Symbol("tree tables");

/**
 * A space's reader as the request path reads it: a tree space's with its tables under today's
 * names, the same connection for each call; today's as it is. It reads; a write goes through the
 * writer.
 */
export function servedReader(reader: WorkerConnection): WorkerConnection {
  if (reader.backend !== "tree") return reader;
  const known = views.get(reader);
  if (known !== undefined) return known;
  const named = (q: Query): Query => ({ ...q, sql: treeSql(q.sql) });
  const view = new Proxy(reader, {
    get(target, key) {
      switch (key) {
        case TABLES:
          return target;
        case "transaction":
          return (mode: Parameters<WorkerConnection["transaction"]>[0], queries: Query[]) =>
            target.transaction(mode, queries.map(named));
        case "get":
          return (sql: string, params?: Parameters<WorkerConnection["get"]>[1]) =>
            target.get(treeSql(sql), params);
        case "all":
          return (sql: string, params?: Parameters<WorkerConnection["all"]>[1]) =>
            target.all(treeSql(sql), params);
        default: {
          // Its own methods run on the reader itself, whose fields are private.
          const value = Reflect.get(target, key) as unknown;
          return typeof value === "function" ? (value as () => unknown).bind(target) : value;
        }
      }
    },
  });
  views.set(reader, view);
  return view;
}

/** The tree's own tables behind a served reader, for the reads written for the tree. */
export const treeTables = (reader: WorkerConnection): WorkerConnection =>
  (reader as WorkerConnection & { [TABLES]?: WorkerConnection })[TABLES] ?? reader;

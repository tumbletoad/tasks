// Undo and Redo on the tree, by the one rule of undo-rule.ts: a person's commit is a step when every
// row it changed is of the kinds Undo is for (undo-rule.ts names them). Undo takes a step back with
// the ordinary commands that write what its change rows held before, and Redo does the same to the
// undo's own commit. Neither writes over a change made since, by anyone: only where every field it
// writes still stands as the step left it, and never taking a task or a note out of sight that
// someone else worked on since. A step that newer work keeps, or whose opposite cannot be applied,
// leaves the stack, and the answer says whose work or why.
import { newerBy } from "@ttasks/contracts/newer-work";
import type { Connection, Row, SqlValue } from "../driver.ts";
import { misuse } from "../errors.ts";
import { formatTaskRef } from "../refs.ts";
import { columnsValue, fieldJson } from "../write/fields.ts";
import type { Back } from "./back.ts";
import type { HistoryRun, Tx } from "./tx.ts";
import { columnsOf, isEntity, TreeProblem } from "./fields.ts";
import {
  newerSql,
  ROUTINE_ROWS,
  RUNS_OF_TASK,
  SETTINGS,
  undoRule,
  type KindRows,
} from "../undo-rule.ts";

/** A change row `c` of commit `c.seq` whose node the same commit also changed `field` of. */
const sameNode = (field: string): string =>
  "EXISTS (SELECT 1 FROM changes d WHERE d.seq = c.seq AND d.entity IN ('nodes', 'tasks') " +
  `AND d.node_id = c.node_id AND d.field = '${field}')`;

const IS_TASK = "EXISTS (SELECT 1 FROM tasks k WHERE k.id = c.entity_id)";
/** Row `c` is a task's own, not a routine's. */
const TASK_NODE = "(SELECT kind FROM nodes WHERE id = c.node_id) = 'task'";
/** Row `c` is a task's or a routine's own. */
const TASK_OR_ROUTINE = "(SELECT kind FROM nodes WHERE id = c.node_id) IN ('task', 'routine')";
const IS_PROJECT = "EXISTS (SELECT 1 FROM nodes p WHERE p.id = c.entity_id AND p.kind = 'project')";

/** How the tree's change rows show each kind Undo is for (undo-rule.ts). */
const KINDS: KindRows = {
  // A routine's time done or skipped is its check-off, with the open time it moves on and the
  // queued run it cancels.
  finish:
    "(c.entity = 'tasks' AND c.field = 'lifecycle') " +
    `OR (c.entity = 'tasks' AND c.field = 'wrap' AND ${sameNode("lifecycle")}) ` +
    "OR c.entity = 'occurrences' " +
    `OR (c.entity IN ('routines', 'runs') AND c.field IN ('open', 'state') ` +
    `AND EXISTS (SELECT 1 FROM changes d WHERE d.seq = c.seq AND d.entity = 'occurrences' ` +
    "AND d.node_id = c.node_id))",
  trash:
    `(c.entity = 'nodes' AND c.field = 'deleted' AND ${IS_TASK}) ` +
    "OR (c.entity = 'pages' AND c.field = 'deleted') " +
    // A source the person removed from a project or the space, and put back.
    "OR (c.entity = 'sources' AND c.field = 'deleted') " +
    `OR (c.entity = 'routines' AND c.field = 'paused' AND ${sameNode("deleted")})`,
  note: "c.entity = 'notes' AND c.field = 'deleted'",
  words:
    `(c.entity = 'nodes' AND c.field IN ('title', 'brief', 'description') AND ${IS_TASK}) ` +
    "OR (c.entity = 'notes' AND c.field = 'body') " +
    // A page's words; the space's and a project's words and their text for agents.
    "OR (c.entity = 'pages' AND c.field IN ('title', 'brief', 'body')) " +
    `OR (c.entity = 'nodes' AND c.field IN ('brief', 'description', 'for_agents') AND NOT ${IS_TASK}) ` +
    `OR (c.entity = 'nodes' AND c.field = 'title' AND ${IS_PROJECT}) ` +
    // A picture a description or a page's body placed as it was saved: its file stays on Undo.
    "OR (c.entity = 'attachments' AND c.action = 'create' AND EXISTS (SELECT 1 FROM attachments a " +
    "WHERE a.id = c.entity_id AND a.note_id IS NULL AND a.run_id IS NULL) AND EXISTS (SELECT 1 " +
    "FROM changes d WHERE d.seq = c.seq AND ((d.entity = 'nodes' AND d.field = 'description') " +
    "OR (d.entity = 'pages' AND d.field = 'body'))))",
  setting: `c.entity = 'tasks' AND c.field IN (${SETTINGS}) AND ${TASK_NODE}`,
  // A new task or routine with its pictures, a new note with its files, a new page or source.
  add:
    `(c.entity IN ('nodes', 'tasks', 'routines') AND c.action = 'create' AND ${TASK_OR_ROUTINE}) ` +
    "OR (c.entity = 'notes' AND c.action = 'create' AND json_extract(c.after, '$.kind') = 'note') " +
    "OR (c.entity IN ('pages', 'sources') AND c.action = 'create') " +
    "OR (c.entity = 'attachments' AND c.action = 'create' AND EXISTS (SELECT 1 FROM changes d " +
    "WHERE d.seq = c.seq AND d.action = 'create' AND d.entity IN ('nodes', 'notes')))",
  move:
    `(c.entity = 'nodes' AND c.field = 'place' AND (${IS_TASK} OR ${IS_PROJECT})) ` +
    `OR (c.entity = 'nodes' AND c.field = 'slug' AND ${IS_PROJECT} AND ${sameNode("place")}) ` +
    "OR (c.entity = 'sources' AND c.field = 'owner')",
  // An archive pauses the routines in its project, and an unarchive leaves them paused.
  group:
    `(c.entity = 'nodes' AND ${IS_PROJECT} AND (c.action = 'create' OR c.field = 'archived')) ` +
    "OR (c.entity = 'routines' AND c.field = 'paused' AND EXISTS (SELECT 1 FROM changes d " +
    "WHERE d.seq = c.seq AND d.entity = 'nodes' AND d.field = 'archived'))",
  dismissal: "c.entity = 'tasks' AND c.field = 'reviewed_at'",
  repeat:
    "(c.entity = 'nodes' AND c.field = 'kind') " +
    `OR ((c.entity = 'routines' OR (c.entity = 'tasks' AND c.field IN ('due', 'planned_for', 'inbox'))) ` +
    `AND ${sameNode("kind")}) ` +
    `OR (c.entity = 'runs' AND c.field = 'state' AND ${sameNode("kind")})`,
  routine: ROUTINE_ROWS,
  link: "c.entity = 'links'",
  folder: "c.entity = 'folders'",
};

const RULE = undoRule(KINDS);

/** The task's fields that change with its kind. */
const KIND_TASK_FIELDS: ReadonlySet<string> = new Set(["due", "planned_for", "inbox"]);

/** Whether commit `seq` (an SQL expression) is a step. */
export const STEP_SQL = RULE.step;

const SQL = {
  commit: "SELECT seq FROM commits WHERE id = $id",
  changes: "SELECT * FROM changes WHERE seq = $seq ORDER BY n",
  node: "SELECT kind, parent_id FROM nodes WHERE id = $id",
  inbox: "SELECT inbox FROM tasks WHERE id = $id",
  noteKind: "SELECT kind FROM notes WHERE id = $id",
  /** The live tasks below `$id`, at any depth. */
  below:
    "WITH RECURSIVE down(id) AS (SELECT id FROM nodes WHERE parent_id = $id AND kind = 'task' " +
    "AND deleted_at IS NULL UNION ALL SELECT n.id FROM nodes n JOIN down ON n.parent_id = down.id " +
    "WHERE n.kind = 'task' AND n.deleted_at IS NULL) SELECT id FROM down",
  ref: "SELECT ref FROM tasks WHERE id = $id",
  enabledBy: "SELECT enabled_by FROM routines WHERE id = $id",
  comments: "SELECT id FROM notes WHERE owner_id = $id",
  sourceHome: "SELECT owner_id FROM sources WHERE id = $id",
  linkTarget: "SELECT target_id FROM links WHERE id = $id",
  trashed: "SELECT 1 FROM nodes WHERE id = $id AND deleted_at IS NOT NULL",
  folder: "SELECT * FROM folders WHERE id = $id",
  /** A folder's `$field` as the first change after `$since` found it. */
  folderSince:
    "SELECT before FROM changes WHERE entity = 'folders' AND entity_id = $id AND field = $field " +
    "AND seq > $since ORDER BY seq, n LIMIT 1",
  /** Who changed, after `$since`, field `$field` of row `$entity` `$id` (every field when null), or anything of node `$task`. */
  // Today's rule (undo-rule.ts): a background run on the task is work on it.
  newer: newerSql("c.node_id", RUNS_OF_TASK),
} as const;

interface Stored {
  entity: string;
  id: string;
  node: string | null;
  action: "create" | "set";
  field: string | null;
  before: string | null;
  after: string;
}

const parsed = (json: string | null): unknown => (json === null ? null : JSON.parse(json));

const columns = (json: string | null): Record<string, unknown> => {
  const value = parsed(json);
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
};

/** A due date as `task.patch` takes it, from the columns a change row kept: its instant and zone exactly. */
const dueInput = (due: Record<string, unknown>): unknown =>
  due["due_at"] != null
    ? { at: due["due_at"], tz: due["due_tz"] }
    : due["due_date"] != null
      ? { date: due["due_date"] }
      : null;

/** Whether change row `c` made a task or a routine. */
const newTaskOrRoutine = (c: Stored): boolean =>
  c.entity === "nodes" &&
  c.action === "create" &&
  ["task", "routine"].includes(String(columns(c.after)["kind"]));

/** Whether a `deleted` value holds a tombstone: a node's has its author beside it, a note's not. */
const tombstoned = (json: string | null): boolean => {
  const value = parsed(json);
  return (
    (typeof value === "object" && value !== null ? columns(json)["deleted_at"] : value) != null
  );
};

function readChanges(conn: Connection, seq: number): Stored[] {
  return conn
    .prepare(SQL.changes)
    .all({ seq })
    .map((row) => ({
      entity: String(row["entity"]),
      id: String(row["entity_id"]),
      node: typeof row["node_id"] === "string" ? row["node_id"] : null,
      action: row["action"] === "create" ? "create" : "set",
      field: typeof row["field"] === "string" ? row["field"] : null,
      before: typeof row["before"] === "string" ? row["before"] : null,
      after: String(row["after"]),
    }));
}

type Call = HistoryRun["calls"][number];

/** The operation an opposite stands for, where a task's history names one. */
const OPPOSITES: Readonly<Record<string, string>> = {
  "task.delete": "task.delete",
  "task.restore": "task.restore",
  "task.reopen": "task.reopen",
  "task.move": "task.move",
  "task.patch": "task.patch",
  "note.remove": "note.delete",
  "note.put_back": "note.restore",
  "page.trash": "page.trash",
  "page.restore": "page.restore",
  "page.set": "page.set",
  "source.remove": "source.remove",
  "source.put_back": "source.put_back",
};

/**
 * An opposite's name in its commit's record: what a task's history calls the Undo of a restore
 * (`task.delete`), of a finish, of an edit. An opposite only a tree has is named by its command.
 */
export function oppositeName(conn: Connection, call: Call): { op?: string } {
  if (call.op !== undefined) return { op: call.op };
  if (call.command === "task.finish") {
    return { op: call.input["status"] === "dropped" ? "task.archive" : "task.complete" };
  }
  if (call.command === "note.edit") {
    const note = conn.prepare(SQL.noteKind).get({ id: String(call.input["note"]) });
    return { op: note?.["kind"] === "note" ? "note.patch" : "log.patch" };
  }
  const op = OPPOSITES[call.command];
  return op === undefined ? {} : { op };
}

/**
 * The command that turns node `id` back to the kind it was before `changes`, with the task's and
 * the routine's fields that changed with it as they were kept. A routine's row "Repeat…" made
 * stays, paused, while the node is a task.
 */
function kindBack(conn: Connection, changes: readonly Stored[], id: string): Call {
  const kind = changes.find((c) => c.entity === "nodes" && c.id === id && c.field === "kind");
  const was = parsed(kind?.before ?? null);
  const tasks: Record<string, unknown> = {};
  const routines: Record<string, unknown> = {};
  for (const c of changes) {
    if (c.id !== id || c.field === null) continue;
    if (c.entity === "tasks" && KIND_TASK_FIELDS.has(c.field)) tasks[c.field] = parsed(c.before);
    else if (c.entity === "routines") routines[c.field] = parsed(c.before);
  }
  const made = changes.some((c) => c.entity === "routines" && c.id === id && c.action === "create");
  if (was === "task" && made) {
    const r = conn.prepare(SQL.enabledBy).get({ id });
    routines["paused"] = { paused: 1, enabled_by: r?.["enabled_by"] ?? null };
  }
  return {
    command: "routine.back",
    input: {
      node: id,
      kind: was,
      ...(Object.keys(tasks).length > 0 ? { tasks } : {}),
      ...(Object.keys(routines).length > 0 ? { routines } : {}),
    },
  };
}

/**
 * The nodes `changes` made or moved in or out of the Trash: their links and folders come along with
 * them. A restore leaves a key another open task took with that task, so the link it removed stays
 * removed when the task goes back to the Trash; a folder made with its project stays with it.
 */
const madeOrTrashed = (changes: readonly Stored[]): ReadonlySet<string> =>
  new Set(
    changes
      .filter((c) => c.entity === "nodes" && (c.action === "create" || c.field === "deleted"))
      .map((c) => c.id),
  );

/** Whether link or folder row `c` came along with its node, made or trashed by the same commit. */
const cameAlong = (c: Stored, nodes: ReadonlySet<string>): boolean =>
  (c.entity === "links" || c.entity === "folders") && c.node !== null && nodes.has(c.node);

/** Whether `changes` moved a source: its links went with it, and go back with it. */
const sourceMoved = (changes: readonly Stored[]): boolean =>
  changes.some((c) => c.entity === "sources" && c.field === "owner");

/** A row as `row.back` writes it back: a new one tombstoned, else its fields as they were. */
function backOf(group: readonly Stored[]): Back {
  const [first] = group as [Stored];
  const entity = first.entity as Back["entity"];
  if (group.some((c) => c.action === "create")) return { entity, id: first.id, gone: true };
  const set: Record<string, SqlValue> = {};
  for (const c of group) if (c.field !== null) set[c.field] = parsed(c.before) as SqlValue;
  return { entity, id: first.id, set };
}

/** A change that a routine's pause or open time came along with: an entry, the Trash, an archive. */
const along = (c: Stored): boolean =>
  c.entity === "occurrences" ||
  (c.entity === "nodes" && (c.field === "deleted" || c.field === "archived"));

/** The ordinary commands that write back what `changes` held before, row by row. */
function oppositeOf(conn: Connection, changes: readonly Stored[]): Call[] {
  const rows = new Map<string, Stored[]>();
  for (const c of changes)
    rows.set(`${c.entity}|${c.id}`, [...(rows.get(`${c.entity}|${c.id}`) ?? []), c]);
  // A Trash, a restore or a new task's Undo of a subtree is one command on the subtree's top task.
  const trashed = new Set(
    changes
      .filter((c) => c.entity === "nodes" && (c.field === "deleted" || newTaskOrRoutine(c)))
      .map((c) => c.id),
  );
  const nodes = madeOrTrashed(changes);
  const moved = sourceMoved(changes);
  const back: Back[] = [];
  const calls: Call[] = [];
  // A kind changed: one command turns it back, with what came along with the change.
  const kinds = new Set(
    changes.filter((c) => c.entity === "nodes" && c.field === "kind").map((c) => c.id),
  );
  for (const id of kinds) calls.push(kindBack(conn, changes, id));
  for (const group of rows.values()) {
    const [first] = group;
    if (first === undefined) continue;
    const id = first.id;
    if (kinds.has(id) || (first.node !== null && kinds.has(first.node))) continue;
    const of = (field: string) => group.find((c) => c.field === field);
    if (first.entity === "nodes") {
      const node = conn.prepare(SQL.node).get({ id });
      const routine = node?.["kind"] === "routine";
      if (node?.["kind"] !== "task" && !routine) {
        // A project's name, and the space's or a project's words and text for agents, are written
        // back as they were.
        const title = of("title");
        if (title !== undefined) {
          calls.push({
            command: "project.set",
            input: { project: id, title: parsed(title.before) },
          });
        }
        const words: Record<string, unknown> = {};
        for (const field of ["brief", "description"]) {
          const c = of(field);
          if (c !== undefined) words[field] = parsed(c.before);
        }
        if (Object.keys(words).length > 0) {
          calls.push({ command: "node.set", input: { node: id, ...words } });
        }
        // Back under its parent, at its place there. The free name it took there stays its name.
        const place = of("place");
        if (place !== undefined) {
          const was = columns(place.before);
          calls.push({
            command: "project.move",
            input: { project: id, under: was["parent_id"], position: was["position"] },
          });
        }
        const agents = of("for_agents");
        if (agents !== undefined) {
          calls.push({
            command: "node.instruct",
            input: { node: id, text: parsed(agents.before) },
          });
        }
        if (first.action !== "create" && of("archived") === undefined) continue;
        // A new project is undone by its archive; an archive by an unarchive, and back.
        const archiveAgain =
          first.action === "create" || parsed(of("archived")?.before ?? null) !== null;
        calls.push({
          command: archiveAgain ? "project.archive" : "project.unarchive",
          input: { project: id },
        });
        continue;
      }
      const deleted = of("deleted");
      // A new task or routine goes to the Trash, and back out of it on Redo.
      if (first.action === "create") {
        if (!trashed.has(String(node["parent_id"])))
          calls.push({ command: "task.delete", input: { task: id } });
        continue;
      }
      if (deleted !== undefined) {
        if (!trashed.has(String(node["parent_id"]))) {
          const command = tombstoned(deleted.before) ? "task.delete" : "task.restore";
          // The Trash paused a routine: its Undo brings it back as it was, its open time kept.
          const pause = changes.find(
            (c) => c.entity === "routines" && c.id === id && c.field === "paused",
          );
          const was =
            command === "task.restore" &&
            pause !== undefined &&
            columns(pause.before)["paused"] === 0;
          calls.push({ command, input: { task: id, ...(was ? { paused: false } : {}) } });
        }
        continue;
      }
      const set: Record<string, unknown> = {};
      for (const c of group) {
        if (c.field === "place") {
          const was = columns(c.before);
          calls.push({
            command: "task.move",
            input: { task: id, under: was["parent_id"], position: was["position"] },
          });
        } else if (c.field !== null) set[c.field] = parsed(c.before);
      }
      if (Object.keys(set).length > 0)
        calls.push(
          routine
            ? { command: "routine.set", input: { routine: id, ...set } }
            : { command: "task.patch", input: { task: id, set } },
        );
      continue;
    }
    if (first.entity === "tasks") {
      const life = of("lifecycle");
      if (life !== undefined && conn.prepare(SQL.node).get({ id })?.["kind"] === "routine") {
        const reopen = columns(life.before)["lifecycle"] === "active";
        calls.push({
          command: reopen ? "routine.reopen" : "routine.finish",
          input: { routine: id },
        });
        continue;
      }
      if (life !== undefined) {
        const was = columns(life.before);
        const wrap = columns(of("wrap")?.before ?? null);
        const outcome =
          wrap["wrap_state"] === "wrapped" && typeof wrap["outcome"] === "string"
            ? { outcome: wrap["outcome"] }
            : {};
        if (was["lifecycle"] === "active")
          calls.push({ command: "task.reopen", input: { task: id } });
        else if (was["lifecycle"] === "archived") {
          const reason =
            typeof was["archived_reason"] === "string" ? { reason: was["archived_reason"] } : {};
          calls.push({
            command: "task.finish",
            input: { task: id, status: "dropped", subtasks: "only", ...reason },
          });
          // A dropped task that was wrapped up goes back with its outcome, as a wrap-up of its
          // own: a task's history names both.
          if (outcome.outcome !== undefined) {
            calls.push({
              command: "task.finish",
              input: { task: id, ...outcome },
              op: "task.wrap_up",
            });
          }
        } else {
          // A wrap-up done without an outcome, as a subtask finished with its task has, is done
          // again so: it never waits again.
          const wrapped =
            wrap["wrap_state"] === "wrapped" && outcome.outcome === undefined
              ? { wrapped: true }
              : {};
          calls.push({
            command: "task.finish",
            input: { task: id, at: was["completed_at"], subtasks: "only", ...outcome, ...wrapped },
          });
        }
        continue;
      }
      const set: Record<string, unknown> = {};
      for (const c of group) {
        if (c.field === "inbox") set["inbox"] = parsed(c.before) === 1;
        else if (c.field === "due") set["due"] = dueInput(columns(c.before));
        else if (c.field !== null) set[c.field] = parsed(c.before);
      }
      // A status alone would take the task out of New: New stays as it is now.
      if (set["status"] !== undefined && set["inbox"] === undefined)
        set["inbox"] = conn.prepare(SQL.inbox).get({ id })?.["inbox"] === 1;
      if (Object.keys(set).length > 0)
        calls.push({ command: "task.patch", input: { task: id, set } });
      continue;
    }
    // A time's entry is taken back or put back with the open time it moved.
    if (first.entity === "occurrences") {
      const deleted = of("deleted");
      const open = changes.find(
        (c) => c.entity === "routines" && c.id === first.node && c.field === "open",
      );
      calls.push({
        command: "routine.entry",
        input: {
          entry: id,
          removed: deleted === undefined || tombstoned(deleted.before),
          ...(open === undefined ? {} : { open: columns(open.before) }),
        },
      });
      continue;
    }
    // A routine's own settings go back as they were kept, beside its words when one request changed
    // both. Beside an entry, the Trash or an archive, its open time goes back with the entry, and
    // its pause and a cancelled run stay.
    if (first.entity === "routines" && first.action !== "create" && !changes.some(along)) {
      const routines: Record<string, unknown> = {};
      for (const c of group) if (c.field !== null) routines[c.field] = parsed(c.before);
      calls.push({ command: "routine.back", input: { node: id, routines } });
      continue;
    }
    if (first.entity === "routines" || first.entity === "runs") continue;
    // A placed picture's file stays, which an earlier version and a Redo still show.
    if (first.entity === "attachments") continue;
    // A folder, and a moved source with its links, go back row by row.
    if (
      (first.entity === "folders" && !cameAlong(first, nodes)) ||
      (moved &&
        (first.entity === "links" || (first.entity === "sources" && of("owner") !== undefined)))
    ) {
      back.push(backOf(group));
      continue;
    }
    if (first.entity === "folders") continue;
    if (first.entity === "pages") {
      // A new page goes to the Trash, as a new task does.
      if (first.action === "create") {
        calls.push({ command: "page.trash", input: { page: id } });
        continue;
      }
      const deleted = of("deleted");
      if (deleted !== undefined) {
        const command = tombstoned(deleted.before) ? "page.trash" : "page.restore";
        calls.push({ command, input: { page: id } });
        continue;
      }
      const set: Record<string, unknown> = {};
      for (const field of ["title", "brief", "body"]) {
        const c = of(field);
        if (c !== undefined) set[field] = parsed(c.before);
      }
      if (Object.keys(set).length > 0)
        calls.push({ command: "page.set", input: { page: id, ...set } });
      continue;
    }
    if (first.entity === "sources") {
      // A new source is removed from the project or the space it was added to. On a task the
      // task's link is what Undo takes off; a task made with it takes it to the Trash.
      if (first.action === "create") {
        const on = String(columns(first.after)["owner_id"]);
        const kind = conn.prepare(SQL.node).get({ id: on })?.["kind"];
        if (!nodes.has(on) && kind !== "task" && kind !== "routine")
          calls.push({ command: "source.remove", input: { source: id, on } });
        continue;
      }
      const deleted = of("deleted");
      if (deleted !== undefined) {
        // A removal again takes it from where it lies now, and only from there.
        const on = conn.prepare(SQL.sourceHome).get({ id })?.["owner_id"];
        calls.push(
          tombstoned(deleted.before)
            ? { command: "source.remove", input: { source: id, on } }
            : { command: "source.put_back", input: { source: id } },
        );
      }
      continue;
    }
    // A link added is taken off, and one taken off is added again.
    if (first.entity === "links") {
      if (cameAlong(first, nodes)) continue;
      const removed = of("removed");
      const was = first.action === "set" && removed !== undefined && !tombstoned(removed.before);
      const target = conn.prepare(SQL.linkTarget).get({ id })?.["target_id"];
      calls.push({
        command: was ? "link.add" : "link.remove",
        input: { on: first.node, target },
      });
      continue;
    }
    if (first.entity === "notes") {
      if (first.action === "create") {
        calls.push({ command: "note.remove", input: { note: id } });
        continue;
      }
      const deleted = of("deleted");
      if (deleted !== undefined) {
        calls.push({
          command: tombstoned(deleted.before) ? "note.remove" : "note.put_back",
          input: { note: id },
        });
      }
      const body = of("body");
      if (body !== undefined)
        calls.push({
          command: "note.edit",
          input: { note: id, body: columns(body.before)["body"] },
        });
    }
  }
  if (back.length > 0) calls.push({ command: "row.back", input: { rows: back } });
  if (calls.length === 0) throw misuse("A step's change rows have no opposite");
  return calls;
}

/** The change rows whose fields an opposite writes: not what comes along with them. */
function written(changes: readonly Stored[]): Stored[] {
  const deleted = new Set(
    changes.filter((c) => c.field === "deleted" && c.entity === "nodes").map((c) => c.id),
  );
  const nodes = madeOrTrashed(changes);
  const finished = new Set(changes.filter((c) => c.field === "lifecycle").map((c) => c.id));
  return changes.filter((c) => {
    if (!isEntity(c.entity) || c.entity === "attachments") return false;
    if (cameAlong(c, nodes)) return false;
    // A routine's row made by "Repeat…" and a folder are weighed whole in newerOn; a new task by
    // its node.
    if (c.action === "create" && (c.entity === "routines" || c.entity === "tasks")) return false;
    if (c.entity === "folders") return false;
    if (c.entity === "nodes" && deleted.has(c.id)) return c.field === "deleted";
    if (c.entity === "tasks" && finished.has(c.id))
      return c.field === "lifecycle" || c.field === "wrap";
    return true;
  });
}

/**
 * The field a create's Undo writes: a new project's archive, a new link's removal; a time's entry,
 * a task, a note, a page or a source taken back.
 */
const createdField = (c: Stored): "archived" | "deleted" | "removed" =>
  c.entity === "links"
    ? "removed"
    : c.entity === "nodes" && columns(c.after)["kind"] === "project"
      ? "archived"
      : "deleted";

/** What `c`'s field holds now, as a change row writes it; undefined for a row that is gone. */
function valueNow(conn: Connection, c: Stored): string | undefined {
  if (!isEntity(c.entity)) return undefined;
  const row = conn.prepare(`SELECT * FROM ${c.entity} WHERE id = $id`).get({ id: c.id });
  if (row === undefined) return undefined;
  const field = c.action === "create" ? createdField(c) : (c.field ?? "");
  return fieldJson(columnsValue(row, columnsOf(c.entity, field)));
}

const wrote = (c: Stored): string =>
  c.action === "create" && isEntity(c.entity)
    ? fieldJson(columnsValue(columns(c.after), columnsOf(c.entity, createdField(c))))
    : c.after;

/** The state a value stands for, as a person sees it: never when it was written. */
function stateOf(c: Stored, json: string | undefined): string | undefined {
  if (json === undefined || c.action === "create") return json;
  const value = columns(json);
  switch (c.field) {
    case "deleted":
    case "removed":
      return String(tombstoned(json));
    case "lifecycle":
      return String(value["lifecycle"]);
    case "wrap":
      return fieldJson([value["wrap_state"] ?? null, value["outcome"] ?? null]);
    case "place":
      // Its parent: a person's own Undo may have put it at another place among the same children.
      return fieldJson(value["parent_id"] ?? null);
    case "body":
      // A note's words, not when they were edited; a page's body is its words alone.
      return c.entity === "notes" ? fieldJson(value["body"] ?? null) : json;
    case "archived":
      return String(parsed(json) !== null);
    default:
      return json;
  }
}

/**
 * Whether a change row's opposite takes its row out of sight: a task done again, a removal, a new
 * task, routine, note or page taken back.
 */
const hides = (c: Stored): boolean =>
  (c.field === "deleted" && !tombstoned(c.after)) ||
  newTaskOrRoutine(c) ||
  (c.action === "create" && (c.entity === "notes" || c.entity === "pages")) ||
  (c.entity === "tasks" && c.field === "lifecycle" && columns(c.after)["lifecycle"] === "active");

interface WorkItem {
  task?: string;
  ref?: string;
  by: { actor: string; kind: string; label: string; origin: string };
  run: boolean;
  at: number;
}

/** Who worked since: each node and author once, with their newest time. */
class Work {
  readonly #conn: Connection;
  readonly #prefix: string;
  readonly #work = new Map<string, WorkItem>();
  constructor(conn: Connection, prefix: string) {
    this.#conn = conn;
    this.#prefix = prefix;
  }

  add(p: {
    since: number;
    principal: string;
    anyone: boolean;
    entity: string;
    id: string;
    field: string | null;
    task: string | null;
  }): boolean {
    const rows = this.#conn.prepare(SQL.newer).all({ ...p, anyone: p.anyone ? 1 : 0 });
    for (const row of rows) {
      const by = {
        actor: String(row["actor"]),
        kind: String(row["kind"]),
        label: String(row["label"]),
        origin: String(row["origin"]),
      };
      const at = Number(row["at"]);
      const run = row["run"] === 1;
      const task = typeof row["task"] === "string" ? row["task"] : undefined;
      const key = `${task ?? ""}|${newerBy(by, run)}`;
      if ((this.#work.get(key)?.at ?? -1) >= at) continue;
      const ref =
        task === undefined ? undefined : this.#conn.prepare(SQL.ref).get({ id: task })?.["ref"];
      this.#work.set(key, {
        ...(task === undefined ? {} : { task }),
        ...(typeof ref === "number" ? { ref: formatTaskRef(this.#prefix, ref) } : {}),
        by,
        run,
        at,
      });
    }
    return rows.length > 0;
  }

  get list(): WorkItem[] {
    return [...this.#work.values()];
  }
}

/** A folder's two fields a step's Undo or Redo may write. */
const FOLDER_FIELDS = ["path", "deleted"] as const;

/**
 * The fields of folder `id` that stand otherwise now than step `group` left them: its path and its
 * removal both, whichever of the two the step wrote, so that neither goes back over a newer choice.
 */
function folderMoved(conn: Connection, id: string, group: readonly Stored[], since: number) {
  const now = conn.prepare(SQL.folder).get({ id });
  const made = group.find((c) => c.action === "create");
  return FOLDER_FIELDS.filter((field) => {
    const left =
      made !== undefined
        ? fieldJson(columnsValue(columns(made.after), columnsOf("folders", field)))
        : (group.find((c) => c.field === field)?.after ??
          conn.prepare(SQL.folderSince).get({ id, field, since })?.["before"]);
    // A field the step did not write and nothing wrote since stands as the step left it.
    if (typeof left !== "string") return false;
    const value =
      now === undefined ? undefined : fieldJson(columnsValue(now, columnsOf("folders", field)));
    const c: Stored = {
      entity: "folders",
      id,
      node: null,
      action: "set",
      field,
      before: null,
      after: left,
    };
    return stateOf(c, value) !== stateOf(c, left);
  });
}

/** Whose change since stands in the way of undoing `changes`; undefined when none does. */
function newerOn(
  conn: Connection,
  changes: readonly Stored[],
  since: number,
  principal: string,
  prefix: string,
): WorkItem[] | undefined {
  const work = new Work(conn, prefix);
  let moved = false;
  for (const c of written(changes)) {
    if (stateOf(c, valueNow(conn, c)) === stateOf(c, wrote(c))) continue;
    moved = true;
    work.add({
      since,
      principal,
      anyone: true,
      entity: c.entity,
      id: c.id,
      field: c.action === "create" ? null : c.field,
      task: null,
    });
  }
  // A folder's path or removal changed since, by anyone, the person's own retired steps included,
  // keeps the step; so does the Trash since of the node a folder or a moved source goes back to.
  const along = madeOrTrashed(changes);
  const folders = new Map<string, Stored[]>();
  for (const c of changes)
    if (c.entity === "folders" && !cameAlong(c, along))
      folders.set(c.id, [...(folders.get(c.id) ?? []), c]);
  for (const [id, group] of folders)
    for (const field of folderMoved(conn, id, group, since)) {
      moved = true;
      work.add({ since, principal, anyone: true, entity: "folders", id, field, task: null });
    }
  for (const c of changes) {
    const folder = c.entity === "folders" && !cameAlong(c, along);
    const home = folder
      ? c.node
      : c.entity === "sources" && c.field === "owner"
        ? String(parsed(c.before))
        : null;
    if (home === null || conn.prepare(SQL.trashed).get({ id: home }) === undefined) continue;
    const node = { entity: "nodes", id: home, field: "deleted", task: null };
    if (work.add({ since, principal, anyone: true, ...node })) moved = true;
  }
  // The kind turned back writes only what changed with it (above); a routine done, skipped or
  // changed since, by anyone, keeps it a routine all the same.
  for (const c of changes) {
    if (c.entity !== "nodes" || c.field !== "kind") continue;
    const routine = { entity: "routines", id: c.id, field: null, task: null };
    if (work.add({ since, principal, anyone: true, ...routine })) moved = true;
  }
  // An entry's open time written back under a schedule changed since, even back to what it was,
  // would follow the old one. A step that set the schedule itself is held by its own fields above.
  for (const c of changes) {
    if (c.entity !== "routines" || c.field !== "open") continue;
    if (!changes.some((d) => d.entity === "occurrences" && d.node === c.id)) continue;
    const schedule = { entity: "routines", id: c.id, field: "schedule", task: null };
    if (work.add({ since, principal, anyone: true, ...schedule })) moved = true;
  }
  // A finish that left no wrap-up of its own: one written since is newer work a reopen would clear.
  for (const c of changes) {
    if (
      c.entity !== "tasks" ||
      c.field !== "lifecycle" ||
      columns(c.after)["lifecycle"] === "active"
    )
      continue;
    if (changes.some((d) => d.id === c.id && d.field === "wrap")) continue;
    if (
      conn.prepare("SELECT wrap_state FROM tasks WHERE id = $id").get({ id: c.id })?.[
        "wrap_state"
      ] == null
    )
      continue;
    moved = true;
    work.add({
      since,
      principal,
      anyone: true,
      entity: "tasks",
      id: c.id,
      field: "wrap",
      task: null,
    });
  }
  let hidden = false;
  const stepRows = new Set(changes.map((c) => c.id));
  for (const c of changes.filter(hides)) {
    const task = c.entity === "nodes" || c.entity === "tasks" ? c.id : null;
    const own = { since, principal, anyone: false, field: null };
    if (work.add({ ...own, entity: c.entity, id: c.id, task })) hidden = true;
    // A page put back in the Trash takes its comments along, as a task takes its notes: one someone
    // else wrote or changed since keeps the step.
    if (c.entity === "pages") {
      for (const note of conn.prepare(SQL.comments).all({ id: c.id })) {
        const id = String(note["id"]);
        if (work.add({ ...own, entity: "notes", id, task: null })) hidden = true;
      }
      continue;
    }
    // A task put back in the Trash takes the tasks below it along: one someone else made or
    // changed since, outside what the step wrote, keeps the step.
    if (c.entity !== "nodes") continue;
    for (const below of conn.prepare(SQL.below).all({ id: c.id })) {
      const id = String(below["id"]);
      if (stepRows.has(id)) continue;
      if (work.add({ ...own, entity: "nodes", id, task: id })) hidden = true;
    }
  }
  return moved || hidden ? work.list : undefined;
}

function target(conn: Connection, kind: "undo" | "redo", principal: string): Row | undefined {
  return conn.prepare(kind === "undo" ? RULE.undoTarget : RULE.redoTarget).get({ principal });
}

const FACTS = {
  id: "SELECT id FROM commits WHERE seq = $seq",
  // In the order the step changed them, as a person selected them.
  tasks:
    "SELECT t.ref FROM changes c JOIN tasks t ON t.id = c.node_id WHERE c.seq = $seq " +
    "GROUP BY t.ref ORDER BY min(c.n)",
  lifecycles:
    "SELECT t.ref FROM changes c JOIN tasks t ON t.id = c.entity_id WHERE c.seq = $seq " +
    "AND c.entity = 'tasks' AND c.field = 'lifecycle' GROUP BY t.ref ORDER BY min(c.n)",
} as const;

/** Most tasks an answer names of a step. */
const NAMED_TASKS = 50;

/**
 * What an answer names of the step Undo or Redo takes, at `seq`: its commit, the tasks it changed
 * (the first 50, and how many), and those it finished or reopened.
 */
export function stepFacts(conn: Connection, seq: number, prefix: string) {
  const refs = (sql: string) =>
    conn
      .prepare(sql)
      .all({ seq })
      .map((r) => formatTaskRef(prefix, Number(r["ref"])));
  const tasks = refs(FACTS.tasks);
  const lifecycles = refs(FACTS.lifecycles);
  return {
    commit: String(conn.prepare(FACTS.id).get({ seq })?.["id"]),
    tasks: tasks.slice(0, NAMED_TASKS),
    task_count: tasks.length,
    ...(lifecycles.length === 0 ? {} : { lifecycles: lifecycles.slice(0, NAMED_TASKS) }),
  };
}

/** What an undo or a redo runs, or why it runs nothing. */
export function planHistory(
  tx: Tx,
  kind: "undo" | "redo",
  input: Record<string, unknown>,
): HistoryRun {
  const principal = tx.request.actor.principal_id;
  const named = typeof input["commit"] === "string" ? input["commit"] : undefined;
  if (named !== undefined && tx.get(SQL.commit, { id: named }) === undefined) {
    throw new TreeProblem("NOT_FOUND", "The space has no change with this ID", "commit");
  }
  const step = target(tx.conn, kind, principal);
  if (step === undefined) {
    throw kind === "undo"
      ? new TreeProblem("NOTHING_TO_UNDO", "Nothing of yours is left to undo here")
      : new TreeProblem("NOTHING_TO_REDO", "Nothing of yours is left to redo here");
  }
  if (named !== undefined && named !== step["id"]) {
    throw new TreeProblem(
      "INVALID_TRANSITION",
      "That change is not the one Undo or Redo takes now: read again",
      "commit",
    );
  }
  const seq = Number(step["seq"]);
  const applied = Number(step["applied"]);
  const answered = readChanges(tx.conn, applied);
  const work = newerOn(tx.conn, answered, applied, principal, tx.space.refPrefix);
  if (work !== undefined) {
    throw new TreeProblem("STEP_KEPT", "A change since stands in the way", undefined, {
      target: seq,
      work,
    });
  }
  return { kind, target: seq, calls: oppositeOf(tx.conn, answered) };
}

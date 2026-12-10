// The tree's named commands. Each reads what it needs and writes through its Tx, statement by
// statement, so every statement sees the ones before it; nothing is predicted in memory. A command
// returns what it did, which the receipt stores. Its input is checked first, by the command's check
// below and before any transaction: storage never trusts a caller with the space.
import type { Row, SqlValue } from "../driver.ts";
import { formatEntryRef, formatTaskRef, parseTaskRef } from "../refs.ts";
import { isPosition, positionBetween } from "../write/positions.ts";
import { folderForm, freeSlug } from "../write/slugs.ts";
import { listPreference, type ScaleKey } from "../preferences.ts";
import type { Id } from "../ids.ts";
import { Dedupe, type DedupeReads, type Match } from "../write/dedupe.ts";
import { alreadyThere } from "../write/pages.ts";
import {
  Fields,
  NO_SUCH_ENTRY,
  NO_SUCH_TASK,
  OTHER_SPACE_TASK,
  sourceFields,
  TASK_DELETED,
  WRITE_LIMITS,
} from "../write/request.ts";
import type { Command, Tx } from "./tx.ts";

type Run = Command["run"];
import {
  linkFiles,
  mintFiles,
  placedFiles,
  recordFiles,
  readUploads,
  textUploads,
  type Upload,
} from "./attachments.ts";
import { TreeProblem } from "./fields.ts";

export type Input = Record<string, unknown>;

const NOTE_KINDS = [
  "note",
  "progress",
  "evidence",
  "blocker",
  "decision",
  "question",
  "handoff",
  "learning",
] as const;

const SQL = {
  node: "SELECT * FROM nodes WHERE id = $id",
  /** Where a task is: its parent's kind, and its grandparent's. */
  groups:
    "SELECT p.id AS parent, p.kind AS kind, g.id AS grand, g.kind AS above FROM nodes n " +
    "JOIN nodes p ON p.id = n.parent_id LEFT JOIN nodes g ON g.id = p.parent_id WHERE n.id = $id",
  sameLog:
    "SELECT 1 FROM notes WHERE owner_id = $owner AND body = $body AND deleted_at IS NULL " +
    "AND kind NOT IN ('note', 'learning')",
  holders:
    "SELECT l.id, l.owner_id, l.created_seq, t.ref FROM links l JOIN tasks t ON t.id = l.owner_id " +
    "JOIN nodes n ON n.id = l.owner_id WHERE l.target_id = $target AND l.origin = 1 " +
    "AND l.removed_at IS NULL AND l.owner_id <> $owner AND n.deleted_at IS NULL " +
    "AND t.lifecycle = 'active' ORDER BY t.ref",
  /** The keyed sources an open task holds. */
  keyed:
    "SELECT l.id, l.target_id FROM links l JOIN sources s ON s.id = l.target_id " +
    "JOIN tasks t ON t.id = l.owner_id WHERE l.owner_id = $task AND l.origin = 1 " +
    "AND l.removed_at IS NULL AND s.source_key IS NOT NULL AND s.deleted_at IS NULL " +
    "AND t.lifecycle = 'active' ORDER BY l.position",
  commitSeq: "SELECT seq FROM commits WHERE id = $id",
  /** A node's own live pages: hidden while it is in the Trash, and back with it. */
  pagesOn: "SELECT count(*) AS n FROM pages WHERE owner_id = $id AND deleted_at IS NULL",
  taskByRef: "SELECT id FROM tasks WHERE ref = $ref",
  refOf: "SELECT ref FROM tasks WHERE id = $id",
  /** A project inside another project. */
  projectIn:
    "SELECT p.title FROM nodes p JOIN nodes g ON g.id = p.parent_id " +
    "WHERE p.id = $id AND p.kind = 'project' AND g.kind = 'project'",
  child:
    "SELECT * FROM nodes WHERE parent_id = $parent AND kind = 'project' AND lower(title) = $title",
  projectsIn: "SELECT * FROM nodes WHERE parent_id = $parent AND kind = 'project'",
  /** Another project in `$parent` of the name `$title`, both sides folded by SQLite alike. */
  titled:
    "SELECT archived_at FROM nodes WHERE parent_id = $parent AND kind = 'project' " +
    "AND id <> $id AND lower(title) = lower($title)",
  lastPosition: "SELECT max(position) AS p FROM nodes WHERE parent_id = $parent AND kind = $kind",
  positionHeld:
    "SELECT 1 FROM nodes WHERE parent_id = $parent AND kind = $kind AND position = $position",
  positionBefore:
    "SELECT max(position) AS p FROM nodes WHERE parent_id = $parent AND kind = $kind " +
    "AND position < $position",
  slugTaken: "SELECT 1 FROM nodes WHERE parent_id = $parent AND kind = 'project' AND slug = $slug",
  slugHeld:
    "SELECT 1 FROM nodes WHERE parent_id = $parent AND kind = 'project' AND slug = $slug AND id <> $id",
  liveProjects:
    "SELECT id, parent_id, title, slug FROM nodes WHERE kind = 'project' AND deleted_at IS NULL " +
    "ORDER BY parent_id, position, id",
  task:
    "SELECT n.id, n.kind, n.parent_id, n.title, n.brief, n.description, n.deleted_at, n.fp AS node_fp, " +
    "n.created_seq AS node_seq, t.* FROM nodes n JOIN tasks t ON t.id = n.id WHERE n.id = $id",
  /** The live tasks below a node, at any depth, nearest first. */
  subtree:
    "WITH RECURSIVE down(id, depth) AS (SELECT id, 1 FROM nodes WHERE parent_id = $id AND kind = 'task' " +
    "AND deleted_at IS NULL UNION ALL SELECT n.id, depth + 1 FROM nodes n JOIN down ON n.parent_id = down.id " +
    "WHERE n.kind = 'task' AND n.deleted_at IS NULL) " +
    "SELECT n.id, n.title, t.ref, t.lifecycle FROM down JOIN nodes n ON n.id = down.id " +
    "JOIN tasks t ON t.id = down.id ORDER BY down.depth, n.position",
  /** The tasks a trash of `$id` took along: deleted by the same commit. */
  trashedWith:
    "WITH RECURSIVE down(id) AS (SELECT id FROM nodes WHERE parent_id = $id AND kind = 'task' " +
    "UNION ALL SELECT n.id FROM nodes n JOIN down ON n.parent_id = down.id WHERE n.kind = 'task') " +
    "SELECT n.id FROM down JOIN nodes n ON n.id = down.id WHERE n.deleted_at IS NOT NULL " +
    "AND coalesce(json_extract(n.fp, '$.deleted'), n.created_seq) = $seq",
  /** Whether `$under` is `$id` or below it. */
  below:
    "WITH RECURSIVE up(id) AS (SELECT $under UNION ALL SELECT n.parent_id FROM nodes n JOIN up " +
    "ON n.id = up.id WHERE n.parent_id IS NOT NULL) SELECT 1 FROM up WHERE id = $id",
  lastOrdinal: "SELECT max(ordinal) AS o FROM notes WHERE owner_id = $owner",
  note: "SELECT * FROM notes WHERE id = $id",
  noteAt: "SELECT * FROM notes WHERE owner_id = $owner AND ordinal = $ordinal",
  /** A page, with whether what holds it lives: one under a task in the Trash is hidden. */
  page:
    "SELECT p.*, o.deleted_at IS NULL AS shown FROM pages p JOIN nodes o ON o.id = p.owner_id " +
    "WHERE p.id = $id OR p.ref = $ref",
  pageOwner: "SELECT owner_id FROM pages WHERE id = $id",
  /** The routines not paused in project `$id` and the projects below it. */
  unpausedRoutines:
    "WITH RECURSIVE down(id) AS (SELECT $id UNION ALL SELECT n.id FROM nodes n JOIN down " +
    "ON n.parent_id = down.id WHERE n.kind = 'project') SELECT r.id FROM routines r " +
    "JOIN nodes n ON n.id = r.id WHERE r.paused = 0 AND n.parent_id IN (SELECT id FROM down)",
} as const;

export const problem = (code: string, message: string, field?: string, data?: unknown): never => {
  throw new TreeProblem(code, message, field, data);
};

/** A text the input holds, as check() left it. */
export const str = (input: Input, key: string): string | undefined => {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
};

/** A node by ID, or a task by its reference (`M-14`). Undefined when the space has none. */
export function findNode(tx: Tx, key: unknown): Row | undefined {
  if (typeof key !== "string") return undefined;
  const ref = parseTaskRef(key);
  if (ref !== undefined) {
    if (ref.prefix !== tx.space.refPrefix) return undefined;
    const id = tx.get(SQL.taskByRef, { ref: ref.ref })?.["id"];
    return typeof id === "string" ? tx.get(SQL.node, { id }) : undefined;
  }
  if (key === "space") return tx.get(SQL.node, { id: tx.space.spaceId });
  const byId = tx.get(SQL.node, { id: key });
  if (byId !== undefined) return byId;
  // A project path: each part is a project's title, ignoring case and the spaces around it, or its
  // title as a folder name; a line break or a control character stays, and names no project.
  let at: Row | undefined = tx.get(SQL.node, { id: tx.space.spaceId });
  for (const part of key.split("/")) {
    const wanted = part.replace(/^ +| +$/gu, "").toLowerCase();
    const parent = String(at?.["id"]);
    at =
      tx.get(SQL.child, { parent, title: wanted }) ??
      (wanted === ""
        ? undefined
        : tx
            .all(SQL.projectsIn, { parent })
            .find((row) => folderForm(String(row["title"])) === wanted));
    if (at === undefined) return undefined;
  }
  return at;
}

/**
 * A task by its key: live, in the Trash (`deleted` true), or either. `kinds` adds a routine, which
 * the Trash and a move take; every other task command refuses one.
 */
function liveTask(
  tx: Tx,
  key: unknown,
  field = "task",
  deleted: boolean | "either" = false,
  kinds: readonly string[] = ["task"],
): Row {
  const parsed = typeof key === "string" ? parseTaskRef(key) : undefined;
  if (parsed !== undefined && parsed.prefix !== tx.space.refPrefix) {
    problem("SPACE_MISMATCH", OTHER_SPACE_TASK, field);
  }
  const found = findNode(tx, key);
  if (found === undefined || !kinds.includes(String(found["kind"])))
    return problem("NOT_FOUND", "The space has no such task", field);
  const task = tx.get(SQL.task, { id: String(found["id"]) }) as Row;
  if (deleted !== "either" && (task["deleted_at"] !== null) !== deleted) {
    problem(
      deleted ? "INVALID_TRANSITION" : "DELETED",
      deleted ? "The task is not in the Trash" : "The task is in the Trash",
      field,
    );
  }
  return task;
}

/** A due date, or a due time with its zone, as a task's columns hold it; none clears it. */
function dueColumns(due: unknown): {
  due_date: string | null;
  due_at: number | null;
  due_tz: string | null;
} {
  const value = (due ?? {}) as Record<string, unknown>;
  return {
    due_date: typeof value["date"] === "string" ? value["date"] : null,
    due_at: typeof value["at"] === "number" ? value["at"] : null,
    due_tz: typeof value["tz"] === "string" ? value["tz"] : null,
  };
}

/** The end of a parent's children of one kind. */
export const endOf = (tx: Tx, parent: string, kind: string): string => {
  const last = tx.get(SQL.lastPosition, { parent, kind })?.["p"];
  return positionBetween(typeof last === "string" ? last : undefined, undefined);
};

/**
 * Where a move puts a child of `kind` under `parent`: at the end, or at `position`, the place it
 * had there. A child that took that place since keeps it, and the moved one goes just before it.
 */
function placeOf(tx: Tx, parent: string, kind: string, position: string | undefined): string {
  if (position === undefined) return endOf(tx, parent, kind);
  const at = { parent, kind, position };
  if (tx.get(SQL.positionHeld, at) === undefined) return position;
  const before = tx.get(SQL.positionBefore, at)?.["p"];
  return positionBetween(typeof before === "string" ? before : undefined, position);
}

export const refText = (tx: Tx, ref: unknown): string =>
  formatTaskRef(tx.space.refPrefix, Number(ref));

/** Where a new or moved task goes: a live project, a live task, or the space; never a routine. */
export function parentFor(tx: Tx, under: unknown, field: string): Row {
  const found =
    under === undefined ? tx.get(SQL.node, { id: tx.space.spaceId }) : findNode(tx, under);
  if (found === undefined)
    return problem("NOT_FOUND", "Nothing of that name to put it under", field);
  if (found["kind"] === "routine") problem("VALIDATION_FAILED", "A routine holds no tasks", field);
  if (found["deleted_at"] !== null) problem("DELETED", "That task is in the Trash", field);
  // A task can still be filed into an archived project: nothing of the person's is refused.
  return found;
}

function addNote(
  tx: Tx,
  owner: string,
  node: string,
  body: string,
  kind = "note",
  agents = false,
  at = tx.at,
) {
  const last = tx.get(SQL.lastOrdinal, { owner })?.["o"];
  const ordinal = (typeof last === "number" ? last : 0) + 1;
  const id = tx.newId("n");
  tx.create(
    "notes",
    {
      id,
      owner_id: owner,
      ordinal,
      kind,
      for_agents: agents ? 1 : 0,
      author_id: tx.author,
      session_id: tx.request.actor.session_id ?? null,
      run_id: tx.request.actor.run_id ?? null,
      body,
      created_at: at,
    },
    node,
  );
  return { id, ordinal };
}

/** A status or an effort the space's own list holds, refused naming the field otherwise. */
function known(tx: Tx, list: ScaleKey, value: unknown, field: string): string {
  const keys = listPreference(tx.conn, list);
  if (typeof value !== "string" || !keys.includes(value)) {
    return problem(
      "VALIDATION_FAILED",
      list === "tasks.statuses" ? "Not a status of this space" : "Not an effort of this space",
      field,
    );
  }
  return value;
}

/**
 * What dedupe reads of a tree (write/dedupe.ts): a key's holders are the tasks whose link holds
 * its source, and a source held without its key keeps the key as its reference.
 */
const DEDUPE: DedupeReads = {
  sourceByKey: "SELECT id FROM sources WHERE source_key = $key AND deleted_at IS NULL",
  holders:
    "SELECT l.target_id AS source_id, l.owner_id AS task_id FROM links l " +
    "JOIN tasks t ON t.id = l.owner_id WHERE l.removed_at IS NULL AND l.origin = 1 " +
    "AND l.target_id IN (SELECT value FROM json_each($sources))",
  task:
    "SELECT t.ref, t.lifecycle, n.deleted_at, t.created_seq, t.fp FROM tasks t " +
    "JOIN nodes n ON n.id = t.id WHERE t.id = $id",
  keysOf:
    "SELECT coalesce(s.source_key, s.outside_ref) AS k FROM links l " +
    "JOIN sources s ON s.id = l.target_id WHERE l.owner_id = $task AND l.removed_at IS NULL " +
    "AND l.origin = 1 AND s.deleted_at IS NULL AND coalesce(s.source_key, s.outside_ref) IS NOT NULL",
};

/** The open tasks out of the Trash that hold source `target`, other than `owner`, by reference. */
export const otherHolders = (tx: Tx, target: string, owner: string): Row[] =>
  tx.all(SQL.holders, { target, owner });

/** What a draft does when its keys find a task: nothing more, its sources there, or a new task. */
const ON_EXISTING = ["return", "add_sources", "create_new"] as const;

/**
 * What a draft's keys find, by write/dedupe.ts's rules on the tree as the request has
 * left it: the task it is, and the keys an open task holds that a new task takes only as a plain
 * reference. A task this request finished or wrapped up is no match, also when that changed
 * nothing: the request says it is done, and a draft after it is new work.
 */
export function matchOf(
  tx: Tx,
  keys: readonly string[],
  onExisting: unknown,
): { match?: Match; held: ReadonlyMap<string, Id<"t">> } {
  if (keys.length === 0) return { held: new Map() };
  const dedupe = new Dedupe(tx.conn, tx.at, keys, DEDUPE);
  for (const id of tx.done) dedupe.wrapped(id as Id<"t">);
  if (onExisting === "create_new") return { held: dedupe.held(keys) };
  const found = dedupe.decide(keys, onExisting === "add_sources");
  return { ...(found.match === undefined ? {} : { match: found.match }), held: found.held };
}

/** The keys of a draft's sources, each once, in their order. */
export const keysOf = (sources: readonly { readonly key?: unknown }[]): string[] => [
  ...new Set(sources.flatMap((source) => (typeof source.key === "string" ? [source.key] : []))),
];

/**
 * The project a task's result names: its parent, when that is a project inside another one. A
 * task directly under a top-level project names that project as its area alone.
 */
function projectTitle(tx: Tx, parent: string): { project?: string } {
  const row = tx.get(SQL.projectIn, { id: parent });
  return typeof row?.["title"] === "string" ? { project: row["title"] } : {};
}

const tasksAdd: Run = (tx, input) => {
  const drafts = input["tasks"] as Input[];
  return {
    tasks: drafts.map((draft, i) => {
      const at = (field: string) => `tasks.${String(i)}.${field}`;
      const log = str(draft, "log");
      const sources = (draft["sources"] as Input[] | undefined) ?? [];
      // Each draft is decided as the ones before it left the space: two drafts of one key are
      // one task.
      const { match, held } = matchOf(tx, keysOf(sources), draft["on_existing"]);
      // A draft's status and size are the space's, also when it finds its task: every draft is
      // checked before it matches one.
      const status = known(tx, "tasks.statuses", draft["status"] ?? "open", at("status"));
      const effort =
        draft["effort"] === undefined
          ? null
          : known(tx, "tasks.effort_scale", draft["effort"], at("effort"));
      if (match !== undefined) {
        const id = match.task;
        const task = tx.get(SQL.task, { id }) as Row;
        // As today: the log follows one open match only, and once; its sources when it says so.
        const follows =
          match.follows && tx.get(SQL.sameLog, { owner: id, body: log ?? "" }) === undefined;
        if (log !== undefined && follows) addNote(tx, id, id, log, "progress");
        const linked =
          match.follows && match.linkSources
            ? sources.map((source) => tx.call("source.add", { on: id, source }) as Input)
            : [];
        tx.named.push({ entity: "task", id, status: "existing" });
        return {
          status: "exists",
          id,
          ref: refText(tx, task["ref"]),
          title: task["title"],
          lifecycle: match.lifecycle,
          ...(match.ambiguous === undefined
            ? {}
            : { ambiguous: match.ambiguous.map((other) => refOf(tx, other)) }),
          ...projectTitle(tx, String(task["parent_id"])),
          log_added: log !== undefined && follows,
          ...(linked.length === 0 ? {} : { sources: linked }),
        };
      }
      const parent = parentFor(tx, draft["under"], at("under"));
      const minted = mintFiles(tx, draft["uploads"] as Upload[] | undefined, at("uploads"));
      const id = str(draft, "id") ?? tx.newId("t");
      const ref = tx.ref();
      const priority = typeof draft["priority"] === "number" ? draft["priority"] : 4;
      tx.create(
        "nodes",
        {
          id,
          kind: "task",
          parent_id: String(parent["id"]),
          position: endOf(tx, String(parent["id"]), "task"),
          title: str(draft, "title") ?? "",
          brief: str(draft, "brief") ?? "",
          description: linkFiles(str(draft, "description") ?? "", minted),
          created_at: typeof draft["created_at"] === "number" ? draft["created_at"] : tx.at,
          created_by: tx.author,
        },
        id,
      );
      tx.create(
        "tasks",
        {
          id,
          ref,
          status,
          effort,
          inbox: draft["inbox"] === true ? 1 : 0,
          priority,
          ...dueColumns(draft["due"]),
          focus_on: typeof draft["focus"] === "string" ? draft["focus"] : null,
          blocked_on: str(draft, "blocked_on") ?? null,
          created_session: tx.request.actor.session_id ?? null,
        },
        id,
      );
      recordFiles(tx, placedFiles(str(draft, "description") ?? "", minted), id, undefined, id);
      if (log !== undefined) addNote(tx, id, id, log, "progress");
      // The task holds its sources. A key an open task holds stays there: the new task takes that
      // source without the key, which stays as its plain reference, so the person sees which item
      // it is and the same draft sent again finds this task.
      const added = sources.map((source) => {
        const key = str(source, "key");
        const by = key === undefined ? undefined : held.get(key);
        if (key === undefined || by === undefined) {
          return tx.call("source.add", { on: id, source }) as Input;
        }
        const plain = Object.fromEntries(Object.entries(source).filter(([k]) => k !== "key"));
        const made = tx.call("source.add", {
          on: id,
          source: plain["ref"] === undefined ? { ...plain, ref: key } : plain,
        }) as Input;
        return { ...made, held_by: refOf(tx, by) };
      });
      tx.named.push({ entity: "task", id, status: "created" });
      return {
        status: "created",
        id,
        ref: refText(tx, ref),
        title: str(draft, "title") ?? "",
        lifecycle: "active",
        ...projectTitle(tx, String(parent["id"])),
        log_added: log !== undefined,
        ...(added.length === 0 ? {} : { sources: added }),
      };
    }),
  };
};

const taskUpdate: Run = (tx, input) => {
  const task = liveTask(tx, input["task"]);
  const id = String(task["id"]);
  const set = (input["set"] ?? {}) as Input;
  const node: Record<string, SqlValue> = {};
  if (set["title"] !== undefined) node["title"] = str(set, "title") ?? "";
  if (set["brief"] !== undefined) node["brief"] = str(set, "brief") ?? "";
  const minted = mintFiles(tx, input["uploads"] as Upload[] | undefined);
  if (set["description"] !== undefined) {
    node["description"] = linkFiles(str(set, "description") ?? "", minted);
  }
  const fields: Record<string, SqlValue> = {};
  // A stale save is a conflict first, whatever the space's list holds now.
  const listed = (list: ScaleKey, field: "status" | "effort") =>
    tx.held("tasks", id, id, [field])
      ? (set[field] as SqlValue)
      : known(tx, list, set[field], `set.${field}`);
  if (set["status"] !== undefined) fields["status"] = listed("tasks.statuses", "status");
  if (set["effort"] !== undefined) {
    fields["effort"] = set["effort"] === null ? null : listed("tasks.effort_scale", "effort");
  }
  // Choosing a status labels the task: it is no longer New, unless the same change says it is.
  if (set["inbox"] !== undefined) fields["inbox"] = set["inbox"] === true ? 1 : 0;
  else if (set["status"] !== undefined) fields["inbox"] = 0;
  if (set["priority"] !== undefined) fields["priority"] = Number(set["priority"]);
  if (set["reviewed_at"] !== undefined) fields["reviewed_at"] = set["reviewed_at"] as SqlValue;
  if (set["blocked_on"] !== undefined) fields["blocked_on"] = str(set, "blocked_on") ?? null;
  if (set["focus"] !== undefined) fields["focus"] = str(set, "focus") ?? null;
  if (Object.keys(node).length > 0) tx.set("nodes", id, id, node);
  recordFiles(tx, placedFiles(str(set, "description") ?? "", minted), id, undefined, id);
  const due = set["due"] === undefined ? {} : { due: dueColumns(set["due"]) };
  if (Object.keys(fields).length > 0 || set["due"] !== undefined) {
    tx.set("tasks", id, id, { ...fields, ...due });
  }
  // The fields it changed, in the order they were given: a value it already held is no change.
  const changed = Object.keys(set).filter((key) => {
    if (key === "due") {
      const want = dueColumns(set["due"]);
      return Object.entries(want).some(([column, value]) => task[column] !== value);
    }
    const column = { focus: "focus_on" }[key] ?? key;
    const now = key in node ? node[key] : fields[key];
    return now !== undefined && now !== task[column];
  });
  if (set["inbox"] === undefined && set["status"] !== undefined && task["inbox"] === 1) {
    changed.push("inbox");
  }
  return { task: { id, ref: refText(tx, task["ref"]) }, fields: changed };
};

const taskMove: Run = (tx, input) => {
  const task = liveTask(tx, input["task"], "task", false, ["task", "routine"]);
  const id = String(task["id"]);
  tx.named.push({ entity: "task", id });
  const kind = String(task["kind"]);
  const parent = parentFor(tx, input["under"], "under");
  const to = String(parent["id"]);
  if (kind === "routine" && parent["kind"] === "task") {
    problem("VALIDATION_FAILED", "A routine sits in the space or a project", "under");
  }
  if (tx.get(SQL.below, { under: to, id }) !== undefined) {
    problem("INVALID_TRANSITION", "A task cannot go under itself or its subtasks", "under");
  }
  const moved = task["parent_id"] !== to;
  const position = placeOf(tx, to, kind, str(input, "position"));
  if (moved) tx.set("nodes", id, id, { place: { parent_id: to, position } });
  return { task: { id, ref: refText(tx, task["ref"]) }, moved };
};

/**
 * A task completed, or archived when `dropped`. A completed one waits for its wrap-up, unless it
 * is `wrapped` at once: a subtask its task's finish took along, whose ending that task's wrap-up
 * covers, or a redo of such a finish. Its outcome is left as it is: no words are written over.
 */
function finishOne(
  tx: Tx,
  id: string,
  dropped: boolean,
  at: number,
  reason: string | null,
  wrapped = false,
) {
  tx.set("tasks", id, id, {
    lifecycle: dropped
      ? { lifecycle: "archived", completed_at: null, completed_by: null, archived_reason: reason }
      : {
          lifecycle: "completed",
          completed_at: at,
          completed_by: tx.request.actor.principal_id,
          archived_reason: null,
        },
    ...(dropped
      ? {}
      : {
          wrap: wrapped
            ? { wrap_state: "wrapped", wrapped_at: at, wrapped_by: tx.author }
            : { wrap_state: "pending" },
        }),
  });
}

const taskFinish: Run = (tx, input) => {
  const task = liveTask(tx, input["task"]);
  const id = String(task["id"]);
  tx.done.add(id);
  const dropped = input["status"] === "dropped";
  const outcome = str(input, "outcome");
  const reason = str(input, "reason") ?? null;
  const at = typeof input["at"] === "number" ? input["at"] : tx.at;
  const open = tx.all(SQL.subtree, { id }).filter((t) => t["lifecycle"] === "active");
  const choice = input["subtasks"];
  if (open.length > 0 && choice !== "only" && choice !== "all") {
    const subtasks = open.map((t) => ({ ref: refText(tx, t["ref"]), title: t["title"] }));
    problem("OPEN_SUBTASKS", "The task has open subtasks: say only or all", "subtasks", {
      subtasks,
    });
  }
  // A task finished already, by the person first or by a resend, is left as it is.
  const finishing = task["lifecycle"] === "active";
  if (finishing) finishOne(tx, id, dropped, at, reason, input["wrapped"] === true);
  // "All" finishes every open task below, whether or not the task itself was still open.
  if (choice === "all") {
    for (const t of open) finishOne(tx, String(t["id"]), dropped, at, null, true);
  }
  if (outcome !== undefined) {
    const wrapped = task["wrap_state"] === "wrapped" && !finishing;
    if (wrapped && task["outcome"] !== outcome) {
      problem(
        "INVALID_TRANSITION",
        "The task was wrapped up already with another outcome",
        "outcome",
      );
    }
    if (!wrapped) {
      tx.set("tasks", id, id, {
        wrap: { wrap_state: "wrapped", outcome, wrapped_at: at, wrapped_by: tx.author },
      });
    }
  }
  const follow = input["follow_ups"];
  const made =
    Array.isArray(follow) && follow.length > 0
      ? tx.call("tasks.add", { tasks: follow })
      : undefined;
  // The task as this command left it.
  const now = tx.get(SQL.task, { id }) as Row;
  return {
    task: {
      id,
      ref: refText(tx, task["ref"]),
      finished: finishing,
      lifecycle: now["lifecycle"],
      wrap_state: now["wrap_state"] ?? null,
    },
    ...(choice === "all" ? { subtasks: open.length } : {}),
    ...(made === undefined ? {} : { follow_ups: (made as { tasks: unknown[] }).tasks }),
  };
};

/** A finished task open again: what `task.reopen` writes once it found the task. */
export const taskReopen: Run = (tx, input) => {
  const task = liveTask(tx, input["task"]);
  const id = String(task["id"]);
  if (task["lifecycle"] === "active") problem("INVALID_TRANSITION", "The task is open", "task");
  tx.set("tasks", id, id, {
    lifecycle: {
      lifecycle: "active",
      completed_at: null,
      completed_by: null,
      archived_reason: null,
    },
    wrap: { wrap_state: null },
  });
  return {
    task: { id, ref: refText(tx, task["ref"]), lifecycle: "active", status: task["status"] },
  };
};

const TRASHED = ["task", "routine"] as const;

/** What goes to the Trash with a task, or comes back with it: the tasks below it and the pages. */
function along(tx: Tx, ids: readonly string[]): { steps: number; pages: number } {
  let pages = 0;
  for (const id of ids) pages += Number(tx.get(SQL.pagesOn, { id })?.["n"] ?? 0);
  return { steps: ids.length - 1, pages };
}

/** A task or a routine to the Trash, with the tasks below it: what `task.delete` writes. */
export const nodesTrash: Run = (tx, input) => {
  const task = liveTask(tx, input["task"], "task", "either", TRASHED);
  // A routine leaves only by the person's hand: its Trash pauses it, and the Trash lists no routine.
  if (task["kind"] === "routine" && tx.request.actor.actor_kind !== "human") {
    problem("USER_ONLY", "Only the person moves a routine to the Trash", "task");
  }
  // A task in the Trash already is no change: two tabs that both asked get the same answer.
  if (task["deleted_at"] !== null)
    return { task: { id: task["id"], ref: refText(tx, task["ref"]) }, tasks: 0 };
  const ids = [
    String(task["id"]),
    ...tx.all(SQL.subtree, { id: String(task["id"]) }).map((t) => String(t["id"])),
  ];
  // A task goes to the Trash as the person saw it: any field of it, or of a task below it, changed
  // since the base makes the request a conflict, so work someone did meanwhile never leaves unseen.
  for (const id of ids) {
    tx.guard("nodes", id, id);
    tx.guard("tasks", id, id);
    tx.set("nodes", id, id, { deleted: { deleted_at: tx.at, deleted_by: tx.author } });
  }
  // A routine in the Trash is paused, and Restore brings it back paused.
  if (task["kind"] === "routine") {
    const id = String(task["id"]);
    tx.set("routines", id, id, { paused: { paused: 1 } });
  }
  return {
    task: { id: ids[0], ref: refText(tx, task["ref"]) },
    tasks: ids.length,
    along: along(tx, ids),
  };
};

/** A task or a routine back from the Trash: what `task.restore` writes. */
export const nodesRestore: Run = (tx, input) => {
  const task = liveTask(tx, input["task"], "task", "either", TRASHED);
  const named = { id: String(task["id"]), ref: refText(tx, task["ref"]) };
  if (task["deleted_at"] === null) return { task: named, tasks: 0 };
  const trashedAt = (fp: unknown, made: unknown): number =>
    (JSON.parse(String(fp)) as Record<string, number>)["deleted"] ?? Number(made);
  const seq = trashedAt(task["node_fp"], task["node_seq"]);
  // By its change: only what that change put in the Trash and is still there from it. One that
  // went there again since stays with the later change. The change guards it, in place of a base.
  const change = str(input, "change");
  if (change !== undefined && tx.get(SQL.commitSeq, { id: change })?.["seq"] !== seq) {
    return { task: named, tasks: 0, later: true };
  }
  // A change brings back the whole of what it took, from its top, whichever of its tasks is
  // named: a task below comes back with the one above it, and only that way.
  let id = named.id;
  let parent = tx.get(SQL.node, { id: String(task["parent_id"]) });
  while (
    change !== undefined &&
    parent !== undefined &&
    parent["deleted_at"] !== null &&
    trashedAt(parent["fp"], parent["created_seq"]) === seq
  ) {
    id = String(parent["id"]);
    parent = tx.get(SQL.node, { id: String(parent["parent_id"]) });
  }
  if (parent?.["deleted_at"] !== null) {
    problem("INVALID_TRANSITION", "The task above it is in the Trash: restore that one", "task");
  }
  const ids = [id, ...tx.all(SQL.trashedWith, { id, seq }).map((t) => String(t["id"]))];
  // An open task holds its keys again, except one another open task took meanwhile: that link is
  // left removed, and captures of the item go on to that task.
  const held: { source: string; by: string }[] = [];
  for (const one of ids) {
    tx.set(
      "nodes",
      one,
      one,
      { deleted: { deleted_at: null, deleted_by: null } },
      change === undefined,
    );
    for (const link of tx.all(SQL.keyed, { task: one })) {
      const source = String(link["target_id"]);
      const [by] = otherHolders(tx, source, one);
      if (by === undefined) continue;
      tx.set("links", String(link["id"]), one, { removed: tx.at }, false);
      held.push({ source, by: refText(tx, by["ref"]) });
    }
  }
  // The Undo of the Trash brings a routine back as it was (`paused: false`); a Restore leaves it
  // paused, to be resumed from its next time.
  if (task["kind"] === "routine" && input["paused"] === false) {
    tx.set("routines", named.id, named.id, { paused: { paused: 0 } });
  }
  return {
    task: named,
    tasks: ids.length,
    restored: ids,
    along: along(tx, ids),
    ...(held.length === 0 ? {} : { held_links: held }),
  };
};

/** A page by its reference or ID while what holds it lives, or undefined. */
export function findPage(tx: Tx, key: unknown): Row | undefined {
  if (typeof key !== "string") return undefined;
  const parsed = parseTaskRef(key);
  const ref = parsed !== undefined && parsed.prefix === tx.space.refPrefix ? parsed.ref : -1;
  const row = tx.get(SQL.page, { id: key, ref });
  return row?.["shown"] === 1 ? row : undefined;
}

/** What a note is on (a node, or a page), and the node its change rows belong to. */
function noteHolder(tx: Tx, key: unknown): { owner: string; node: string } {
  const page = findPage(tx, key);
  if (page !== undefined) {
    if (page["deleted_at"] !== null) problem("DELETED", "The page is in the Trash", "on");
    return { owner: String(page["id"]), node: String(page["owner_id"]) };
  }
  const node = findNode(tx, key);
  if (node === undefined || node["deleted_at"] !== null) {
    return problem("NOT_FOUND", "Nothing of that name to write on", "on");
  }
  return { owner: String(node["id"]), node: String(node["id"]) };
}

/** The node a note's change rows belong to: its owner, or the node that holds its page. */
const nodeOf = (tx: Tx, note: Row): string => {
  const owner = String(note["owner_id"]);
  const page = tx.get(SQL.pageOwner, { id: owner })?.["owner_id"];
  return typeof page === "string" ? page : owner;
};

/**
 * A task something is written on, by its ID or reference, refused in the words of the service's
 * operations on a task (`field`: the input that named it).
 */
export function taskByKey(tx: Tx, key: unknown, field = "task", trashed = false): Row {
  const parsed = typeof key === "string" ? parseTaskRef(key) : undefined;
  if (parsed !== undefined && parsed.prefix !== tx.space.refPrefix) {
    problem("SPACE_MISMATCH", OTHER_SPACE_TASK, field);
  }
  const id = parsed === undefined ? key : tx.get(SQL.taskByRef, { ref: parsed.ref })?.["id"];
  const task = typeof id === "string" ? tx.get(SQL.task, { id }) : undefined;
  if (task === undefined) return problem("NOT_FOUND", NO_SUCH_TASK, field);
  if (task["deleted_at"] !== null && !trashed) problem("DELETED", TASK_DELETED, field);
  return task;
}

/**
 * A note by ID, or by what it is on and its number there. On a task (`task`), it is an entry of
 * `kind`, a note or one of the log, and a live one unless a removed note is looked for (`removed`).
 */
function findNote(tx: Tx, input: Input, kind?: "note" | "log", removed = false): Row {
  if (input["task"] !== undefined) {
    const task = taskByKey(tx, input["task"]);
    const note = tx.get(SQL.noteAt, {
      owner: String(task["id"]),
      ordinal: Number(input["ordinal"]),
    });
    if (
      note === undefined ||
      (note["kind"] === "note") !== (kind === "note") ||
      (!removed && note["deleted_at"] !== null)
    ) {
      return problem("NOT_FOUND", NO_SUCH_ENTRY[removed ? "note" : "entry"], "ordinal");
    }
    return note;
  }
  const on = input["on"];
  const row =
    typeof input["note"] === "string"
      ? tx.get(SQL.note, { id: input["note"] })
      : tx.get(SQL.noteAt, {
          owner: String(findPage(tx, on)?.["id"] ?? findNode(tx, on)?.["id"]),
          ordinal: Number(input["ordinal"]),
        });
  return row ?? problem("NOT_FOUND", "The space has no such note", "note");
}

/** A task's reference, as text. */
const refOf = (tx: Tx, id: string): string => refText(tx, tx.get(SQL.refOf, { id })?.["ref"]);

/** The task a note is on, by its reference, when it is on a task. */
function taskOfNote(tx: Tx, owner: string): { task?: string } {
  const ref = tx.get(SQL.refOf, { id: owner })?.["ref"];
  return ref === undefined ? {} : { task: refText(tx, ref) };
}

/** On a task, a note command stands for the service's operation of that entry (`op`). */
const onTask = (op: (input: Input) => string): Pick<Command, "stands"> => ({
  stands: (input) => (input["task"] === undefined ? undefined : [op(input)]),
});

/**
 * A task's entry in its slot: the note, its task and its number, `n2` for a note and `l3` for an
 * entry of the log. Nothing for a note on anything else.
 */
function entrySlot(
  tx: Tx,
  note: { id: string; ordinal: number },
  kind: string,
  owner: string,
  on: { task?: string },
): void {
  if (on.task === undefined) return;
  tx.say({
    id: note.id,
    task: owner as Id<"t">,
    ref: on.task,
    entry: formatEntryRef(kind === "note" ? "note" : "log", note.ordinal),
    row: { entity: "note", id: note.id },
  });
}

const noteAdd: Run = (tx, input) => {
  const onTask =
    input["task"] === undefined ? undefined : String(taskByKey(tx, input["task"])["id"]);
  const { owner, node } =
    onTask === undefined ? noteHolder(tx, input["on"]) : { owner: onTask, node: onTask };
  const kind = str(input, "kind") ?? "note";
  const minted = mintFiles(tx, input["uploads"] as Upload[] | undefined);
  const body = linkFiles(String(input["body"]), minted);
  const at = typeof input["at"] === "number" ? input["at"] : tx.at;
  const note = addNote(tx, owner, node, body, kind, input["for_agents"] === true, at);
  const files = recordFiles(tx, minted, node, { note_id: note.id }, node);
  const on = taskOfNote(tx, owner);
  entrySlot(tx, note, kind, owner, on);
  return { note, ...(files.length === 0 ? {} : { files }), ...on };
};

/** A note's words, and its removal, are the person's to correct: an agent writes a new note. */
function personsNote(tx: Tx, input: Input, kind?: "note" | "log", removed = false): Row {
  if (tx.request.actor.actor_kind !== "human") {
    problem("USER_ONLY", "Only a person corrects or removes a note", "note");
  }
  return findNote(tx, input, kind, removed);
}

const noteEdit: Run = (tx, input) => {
  const note = personsNote(tx, input, input["kind"] === "log" ? "log" : "note");
  const body = String(input["body"]);
  const edited = note["body"] !== body;
  if (edited) {
    tx.set("notes", String(note["id"]), nodeOf(tx, note), { body: { body, edited_at: tx.at } });
  }
  const on = taskOfNote(tx, String(note["owner_id"]));
  const facts = { id: String(note["id"]), ordinal: Number(note["ordinal"]) };
  entrySlot(tx, facts, String(note["kind"]), String(note["owner_id"]), on);
  return {
    note: { id: note["id"], ordinal: note["ordinal"], kind: note["kind"] },
    edited,
    ...on,
  };
};

const noteGone =
  (gone: boolean): Run =>
  (tx, input) => {
    const note = personsNote(tx, input, "note", true);
    // A log entry is a record of the work: it is corrected, never taken back.
    if (note["kind"] !== "note") problem("NOT_FOUND", "The space has no such note", "note");
    // As today: a note removed already, or there already, changes nothing.
    const done = alreadyThere(note["deleted_at"] !== null, !gone);
    if (!done) {
      tx.set("notes", String(note["id"]), nodeOf(tx, note), { deleted: gone ? tx.at : null });
    }
    const on = taskOfNote(tx, String(note["owner_id"]));
    const facts = { id: String(note["id"]), ordinal: Number(note["ordinal"]) };
    entrySlot(tx, facts, "note", String(note["owner_id"]), on);
    return { note: { id: note["id"], ordinal: note["ordinal"] }, changed: !done, ...on };
  };

/** A new project in `under` at `position`, its slug free there. */
function newProject(
  tx: Tx,
  under: string,
  title: string,
  brief: string,
  id: string,
  position = endOf(tx, under, "project"),
): string {
  const slug = freeSlug(
    title,
    "project",
    (s) => tx.get(SQL.slugTaken, { parent: under, slug: s }) !== undefined,
  );
  tx.create(
    "nodes",
    {
      id,
      kind: "project",
      parent_id: under,
      position,
      title,
      brief,
      slug,
      created_at: tx.at,
      created_by: tx.author,
    },
    id,
  );
  return slug;
}

/**
 * Just before the project `before` names, which must stand where the new one goes: the place a
 * person points at among its siblings.
 */
function placeBefore(tx: Tx, under: string, before: unknown): string {
  const next = projectOf(tx, before);
  if (next["parent_id"] !== under) {
    problem("VALIDATION_FAILED", "That project is not where the new one goes", "before");
  }
  const position = String(next["position"]);
  const above = tx.get(SQL.positionBefore, { parent: under, kind: "project", position })?.["p"];
  return positionBetween(typeof above === "string" ? above : undefined, position);
}

/**
 * A project, and first the new projects `above` it names, top down, each inside the one before. It
 * goes last among its siblings, or just before the one `before` names.
 */
const projectCreate: Run = (tx, input) => {
  const parent = parentFor(tx, input["under"], "under");
  if (parent["kind"] === "task")
    problem("VALIDATION_FAILED", "A project sits in the space or a project", "under");
  let under = String(parent["id"]);
  for (const title of (input["above"] as string[] | undefined) ?? []) {
    const made = tx.newId("p");
    newProject(tx, under, title, "", made);
    tx.named.push({ entity: "node", id: made, status: "created" });
    under = made;
  }
  const id = str(input, "id") ?? tx.newId("p");
  const position =
    input["before"] === undefined ? undefined : placeBefore(tx, under, input["before"]);
  const slug = newProject(
    tx,
    under,
    str(input, "title") ?? "",
    str(input, "brief") ?? "",
    id,
    position,
  );
  tx.named.push({ entity: "node", id, status: "created" });
  return { project: { id, slug } };
};

/** A project by its key, refused by name when the space has none. */
function projectOf(tx: Tx, key: unknown): Row {
  const project = findNode(tx, key);
  if (project?.["kind"] !== "project")
    return problem("NOT_FOUND", "The space has no such project", "project");
  return project;
}

/**
 * Refuses `title` in `parent` when another project there has it, A to Z in any case (a path names
 * a project so), and says when that one is archived: the page shows it only under Archived.
 */
function nameFree(
  tx: Tx,
  parent: string,
  title: string,
  id: string,
  ...refusal: ["VALIDATION_FAILED" | "INVALID_TRANSITION", string]
): void {
  const taken = tx.get(SQL.titled, { parent, title, id });
  if (taken === undefined) return;
  const archived = taken["archived_at"] !== null ? ": it is archived" : "";
  problem(refusal[0], `A project there has this name already${archived}`, refusal[1]);
}

/** A project renamed, to a name no other project beside it has; its own in other letters too. */
const projectSet: Run = (tx, input) => {
  const project = projectOf(tx, input["project"]);
  const id = String(project["id"]);
  tx.named.push({ entity: "node", id });
  const title = str(input, "title") ?? "";
  const renamed = project["title"] !== title;
  if (renamed) {
    nameFree(tx, String(project["parent_id"]), title, id, "VALIDATION_FAILED", "title");
    tx.set("nodes", id, id, { title });
  }
  return { project: { id }, renamed };
};

/**
 * A project moves with everything under it, to the end of the space's or another project's, or to
 * the `position` it had there. Only a project of the same name there refuses it; a slug taken there
 * becomes a free one.
 */
const projectMove: Run = (tx, input) => {
  const project = projectOf(tx, input["project"]);
  const id = String(project["id"]);
  tx.named.push({ entity: "node", id });
  const parent = parentFor(tx, input["under"], "under");
  if (parent["kind"] === "task")
    problem("VALIDATION_FAILED", "A project sits in the space or a project", "under");
  const to = String(parent["id"]);
  if (tx.get(SQL.below, { under: to, id }) !== undefined) {
    problem("INVALID_TRANSITION", "A project cannot go inside itself or a project in it", "under");
  }
  if (project["parent_id"] === to) return { project: { id }, moved: false };
  const title = String(project["title"]);
  nameFree(tx, to, title, id, "INVALID_TRANSITION", "under");
  const taken = (slug: string) => tx.get(SQL.slugTaken, { parent: to, slug }) !== undefined;
  const slug = taken(String(project["slug"])) ? freeSlug(title, "project", taken) : undefined;
  tx.set("nodes", id, id, {
    place: { parent_id: to, position: placeOf(tx, to, "project", str(input, "position")) },
    ...(slug === undefined ? {} : { slug }),
  });
  return { project: { id }, moved: true };
};

/**
 * Every live project's slug made from its title as it is now, free among its siblings: the
 * readable files then give each project's folder its current name. Siblings are taken in their
 * order, so the first of two with one name keeps the plain slug. Each project renamed is a row.
 */
const projectsRefreshNames: Run = (tx) => {
  let renamed = 0;
  for (const project of tx.all(SQL.liveProjects, {})) {
    const id = String(project["id"]);
    const parent = String(project["parent_id"]);
    const slug = freeSlug(
      String(project["title"]),
      "project",
      (s) => tx.get(SQL.slugHeld, { parent, slug: s, id }) !== undefined,
    );
    if (slug === project["slug"]) continue;
    tx.set("nodes", id, id, { slug });
    tx.named.push({ entity: "node", id });
    renamed += 1;
  }
  return { renamed };
};

const projectArchived =
  (archived: boolean): Run =>
  (tx, input) => {
    const project = projectOf(tx, input["project"]);
    const id = String(project["id"]);
    tx.named.push({ entity: "node", id });
    if ((project["archived_at"] !== null) === archived) return { project: { id } };
    tx.set("nodes", id, id, { archived: archived ? tx.at : null });
    // An archive pauses the routines in the project, and an unarchive leaves them paused.
    if (archived) {
      for (const r of tx.all(SQL.unpausedRoutines, { id })) {
        tx.set("routines", String(r["id"]), String(r["id"]), { paused: { paused: 1 } });
      }
    }
    return { project: { id } };
  };

// ---------------------------------------------------------------------------------------------
// The checks: each reads a command's input through the one `Fields` (write/request.ts), so text is normalised the same way, limits are the same, and a key the
// command does not know is refused without its text.

/** A node's key: an ID, a task's reference, `space`, or a project's path. */
export const TITLE = { chars: WRITE_LIMITS.title, line: true } as const;
export const BRIEF = { chars: WRITE_LIMITS.brief, line: true, empty: true } as const;
export const DESCRIPTION = { bytes: WRITE_LIMITS.description, empty: true } as const;
export const NOTE = { bytes: WRITE_LIMITS.note } as const;
/** A task's log entry is a line of the work's record, not a document. */
const LOG = { bytes: WRITE_LIMITS.log } as const;

export type Check = Command["check"];

/** Copies the keys present, each read by its own reader, and refuses any other. */
export function read(f: Fields, readers: Record<string, (key: string) => unknown>): Input {
  const out: Input = {};
  for (const [key, reader] of Object.entries(readers)) if (f.has(key)) out[key] = reader(key);
  f.done();
  return out;
}

export const required = (f: Fields, key: string): void => {
  if (!f.has(key)) f.fail("VALIDATION_FAILED", "This field is needed", key);
};

/** A task draft as `tasks.add` takes it, its log and sources too: the one reader of a draft. */
export function draftFields(f: Fields): Input {
  required(f, "title");
  return read(f, {
    id: (k) => f.id(k, "t"),
    under: (k) => f.name(k),
    title: (k) => f.text(k, TITLE),
    brief: (k) => f.text(k, BRIEF),
    description: (k) => f.text(k, DESCRIPTION),
    uploads: () => textUploads(f, f.has("description")).uploads,
    status: (k) => f.key(k),
    inbox: (k) => f.boolean(k),
    priority: (k) => f.int(k, 1, 4),
    effort: (k) => f.level(k),
    due: (k) => f.due(k),
    focus: (k) => f.dateOrNull(k),
    blocked_on: (k) => f.nullableText(k, { chars: WRITE_LIMITS.line, line: true }),
    log: (k) => f.text(k, { bytes: WRITE_LIMITS.log }),
    sources: (k) => f.each(k, 10).map((source) => ({ ...sourceFields(source) })),
    on_existing: (k) => f.oneOf(k, ON_EXISTING),
    created_at: (k) => f.instant(k),
  });
}

/** 1 to 25 task drafts at `key`, each refused under its own path (`tasks.0.title`). */
function drafts(f: Fields, key: string): Input[] {
  const list = f.raw(key);
  if (!Array.isArray(list) || list.length === 0 || list.length > 25) {
    return f.fail("VALIDATION_FAILED", "Expected 1 to 25 tasks", key);
  }
  return list.map((value: unknown, i) => draftFields(new Fields(value, `${key}.${String(i)}`)));
}

const checkTasksAdd: Check = (f) => {
  const tasks = drafts(f, "tasks");
  f.done();
  return { tasks };
};

const checkUpdate: Check = (f) => {
  required(f, "task");
  const task = f.name("task");
  const s = f.sub("set");
  const set = read(s, {
    title: (k) => s.text(k, TITLE),
    brief: (k) => s.text(k, BRIEF),
    description: (k) => s.text(k, DESCRIPTION),
    status: (k) => s.key(k),
    inbox: (k) => s.boolean(k),
    priority: (k) => s.int(k, 1, 4),
    effort: (k) => (s.raw(k) === null ? null : s.level(k)),
    reviewed_at: (k) => s.instantOrNull(k),
    blocked_on: (k) => s.nullableText(k, { chars: WRITE_LIMITS.line, line: true }),
    due: (k) => s.due(k),
    focus: (k) => s.dateOrNull(k),
  });
  const uploads = textUploads(f, set["description"] !== undefined);
  f.done();
  return { task, set, ...uploads };
};

/** Where among its new siblings a move puts it: its own place again, for an Undo. */
const position = (f: Fields) => (k: string) => {
  const value = f.raw(k);
  return isPosition(value) ? value : f.fail("VALIDATION_FAILED", "Expected a position", k);
};

const checkFile: Check = (f) => {
  required(f, "task");
  return read(f, { task: (k) => f.name(k), under: (k) => f.name(k) });
};

const checkMove: Check = (f) => {
  required(f, "task");
  return read(f, { task: (k) => f.name(k), under: (k) => f.name(k), position: position(f) });
};

const checkFinish: Check = (f) => {
  required(f, "task");
  const out = read(f, {
    task: (k) => f.name(k),
    status: (k) => f.oneOf(k, ["done", "dropped"]),
    reason: (k) => f.text(k, { chars: WRITE_LIMITS.line, line: true }),
    outcome: (k) => f.text(k, { bytes: WRITE_LIMITS.outcome }),
    at: (k) => f.instant(k),
    subtasks: (k) => f.oneOf(k, ["only", "all"]),
    // A redo of a finish whose wrap-up was done without an outcome: done so again.
    wrapped: (k) => f.boolean(k),
    follow_ups: (k) => drafts(f, k),
  });
  return out;
};

/** A note by its ID, or by what it is on and its number there. */
const noteKey = (f: Fields) => ({
  note: (k: string) => f.id(k, "n"),
  on: (k: string) => f.name(k),
  task: (k: string) => f.reference(k),
  ordinal: (k: string) => f.int(k, 1, 1_000_000_000),
});

const checkNoteAdd: Check = (f) => {
  if (!f.has("task")) required(f, "on");
  required(f, "body");
  const log = f.has("task") && f.raw("kind") !== undefined && f.raw("kind") !== "note";
  return read(f, {
    on: (k) => f.name(k),
    task: (k) => f.reference(k),
    body: (k) => f.text(k, log ? LOG : NOTE),
    kind: (k) => f.oneOf(k, NOTE_KINDS),
    for_agents: (k) => f.boolean(k),
    uploads: (k) => readUploads(f, k),
    at: (k) => f.instant(k),
  });
};

const checkNoteEdit: Check = (f) => {
  required(f, "body");
  // On a task, the entry's kind: its number is a note's (`n2`) or the log's (`l3`).
  const log = f.raw("kind") === "log";
  return read(f, {
    ...noteKey(f),
    kind: (k) => f.oneOf(k, ["note", "log"]),
    body: (k) => f.text(k, log ? LOG : NOTE),
  });
};

const checkNote: Check = (f) => read(f, noteKey(f));

const checkProjectCreate: Check = (f) => {
  required(f, "title");
  return read(f, {
    id: (k) => f.id(k, "p"),
    under: (k) => f.name(k),
    above: (k) => {
      const list = f.raw(k);
      if (!Array.isArray(list) || list.length > 20) {
        return f.fail("VALIDATION_FAILED", "Expected at most 20 names", k);
      }
      const names = new Fields(Object.fromEntries(list.map((v, i) => [String(i), v])), k);
      return list.map((_, i) => names.text(String(i), TITLE));
    },
    title: (k) => f.text(k, TITLE),
    brief: (k) => f.text(k, BRIEF),
    before: (k) => f.name(k),
  });
};

const checkProject: Check = (f) => {
  required(f, "project");
  return read(f, { project: (k) => f.name(k) });
};

const checkProjectSet: Check = (f) => {
  required(f, "project");
  required(f, "title");
  return read(f, { project: (k) => f.name(k), title: (k) => f.text(k, TITLE) });
};

const checkProjectMove: Check = (f) => {
  required(f, "project");
  return read(f, {
    project: (k) => f.name(k),
    under: (k) => f.name(k),
    position: position(f),
  });
};

const checkNothing: Check = (f) => read(f, {});

/** An undo or a redo: of the newest step, or of the one change it names. */
export const checkHistory: Check = (f) => read(f, { commit: (k) => f.id(k, "op") });

/** The task a tool's command writes on, by its input. */
const onTheTask = (input: Input): string | undefined =>
  typeof input["task"] === "string" ? input["task"] : undefined;

/** A tool's slot on a task: the task by its ID and reference, and the fields it changed. */
function taskSlot(
  tx: Tx,
  id: string,
  ref: unknown,
  fields: readonly string[] = [],
  status?: "created",
): void {
  tx.say({
    id,
    ref: refText(tx, ref),
    ...(fields.length === 0 ? {} : { fields: [...fields] }),
    ...(status === undefined ? {} : { status }),
    row: { entity: "task", id },
  });
}

/** Whether node `id`, or the project it is in, was made by this request. */
function madeNow(tx: Tx, id: unknown): boolean {
  const node = typeof id === "string" ? tx.get(SQL.node, { id }) : undefined;
  if (node === undefined) return false;
  if (node["created_seq"] === tx.seq) return true;
  const above = tx.get(SQL.node, { id: String(node["parent_id"]) });
  return above?.["kind"] === "project" && above["created_seq"] === tx.seq;
}

/** An update of a task's fields, which stands for `task.patch` when a tool sends it. */
const update: Run = (tx, input) => {
  const said = taskUpdate(tx, input) as { task: { id: string; ref: string }; fields: string[] };
  if (tx.tool) {
    const { id } = said.task;
    taskSlot(tx, id, tx.get(SQL.task, { id })?.["ref"], said.fields);
  }
  return said;
};

/** Where a task is as its result names it: its area and project, the tree's two levels above it. */
function groupsOf(tx: Tx, id: string): { area: string | null; project: string | null } {
  const at = tx.get(SQL.groups, { id });
  if (at?.["kind"] !== "project") return { area: null, project: null };
  return at["above"] === "project"
    ? { area: String(at["grand"]), project: String(at["parent"]) }
    : { area: String(at["parent"]), project: null };
}

/**
 * A task moved by a tool's `task.move`: held to the base whether or not it moves, its
 * slot naming the area and project it changed.
 */
const move: Run = (tx, input) => {
  if (!tx.tool) return taskMove(tx, input);
  const task = taskByKey(tx, input["task"]);
  const id = String(task["id"]);
  const before = groupsOf(tx, id);
  tx.held("nodes", id, id, ["place"]);
  const said = taskMove(tx, input);
  const now = groupsOf(tx, id);
  // A move into an area or project the request made says it created, as the move that made
  // them said it.
  taskSlot(
    tx,
    id,
    task["ref"],
    (["area", "project"] as const).filter((f) => before[f] !== now[f]),
    madeNow(tx, input["under"]) ? "created" : undefined,
  );
  return said;
};

/**
 * Text added to a task's description, without a base: two appends both land, and the field's
 * version still moves.
 */
const taskAppend: Run = (tx, input) => {
  const task = taskByKey(tx, input["task"]);
  const id = String(task["id"]);
  const text = String(input["text"]);
  const current = typeof task["description"] === "string" ? task["description"] : "";
  const description =
    current === ""
      ? text
      : `${current}

${text}`;
  if (Buffer.byteLength(description, "utf8") > WRITE_LIMITS.description) {
    problem("TOO_LARGE", "The description would be larger than 64 KiB", "text");
  }
  tx.set("nodes", id, id, { description }, false);
  if (tx.tool) taskSlot(tx, id, task["ref"], ["description"]);
  return { task: { id } };
};

const checkAppend: Check = (f) => {
  required(f, "task");
  required(f, "text");
  return read(f, {
    task: (k) => f.name(k),
    text: (k) => f.text(k, { bytes: WRITE_LIMITS.description }),
  });
};

/**
 * An update as a tool sends it: with the order its fields were given in, set ones
 * first and cleared ones after, which is the order its conflicts are named in.
 */
const checkPatch: Check = (f) => {
  const given = f.raw("set");
  const out = checkUpdate(f);
  const set = (out["set"] ?? {}) as Input;
  const order = typeof given === "object" && given !== null ? Object.keys(given) : [];
  return { ...out, order: order.filter((k) => k in set) };
};

/** A project made by a tool: its slot names it by the ID it was given. */
const create: Run = (tx, input) => {
  const said = projectCreate(tx, input) as { project: { id: string } };
  if (tx.tool) tx.say({ id: said.project.id, row: { entity: "node", id: said.project.id } });
  return said;
};

export const TASK_COMMANDS: Readonly<Record<string, Command>> = {
  "tasks.add": { check: checkTasksAdd, run: tasksAdd },
  "task.move": { check: checkMove, run: move },
  "task.finish": { check: checkFinish, run: taskFinish },
  "note.add": {
    check: checkNoteAdd,
    run: noteAdd,
    ...onTask((input) =>
      input["kind"] === undefined || input["kind"] === "note" ? "note.add" : "log.add",
    ),
  },
  "note.edit": {
    check: checkNoteEdit,
    run: noteEdit,
    ...onTask((input) => (input["kind"] === "log" ? "log.patch" : "note.patch")),
  },
  "note.remove": { check: checkNote, run: noteGone(true), ...onTask(() => "note.delete") },
  "note.put_back": { check: checkNote, run: noteGone(false), ...onTask(() => "note.restore") },
  "project.create": { check: checkProjectCreate, run: create },
  "project.set": { check: checkProjectSet, run: projectSet },
  "project.move": { check: checkProjectMove, run: projectMove },
  "project.archive": { check: checkProject, run: projectArchived(true) },
  "project.unarchive": { check: checkProject, run: projectArchived(false) },
  "projects.refresh_names": { check: checkNothing, run: projectsRefreshNames },
  // A tool's commands on a task, a slot each (`Command.stands`).
  "task.patch": {
    check: checkPatch,
    run: update,
    stands: () => ["task.patch"],
    task: onTheTask,
    // Its conflicts in the order its fields were given.
    orders: (input) => [(input["order"] ?? []) as string[]],
  },
  "task.context_append": {
    check: checkAppend,
    run: taskAppend,
    stands: () => ["task.context_append"],
    task: onTheTask,
  },
  "task.file": { check: checkFile, run: move, stands: () => ["task.move"], task: onTheTask },
  "project.make": { check: checkProjectCreate, run: create, stands: () => ["project.create"] },
};

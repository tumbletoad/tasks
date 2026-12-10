// The request path's reads: through a space's reader connection, never its
// writer. Every read is one deferred transaction of constant statements on the reader, so
// it sees one snapshot, and its `as_of` is that snapshot's. Values are bound as parameters.
//
// What a read returns is plain rows; task-view.ts makes the digest v0 and the pages of a sections
// read from them, and the handlers the registry's results. A task's notes the user addressed to
// agents are read apart from its other notes (only those are instructions), each list
// newest first from an ordinal down, so a page can start where the last one ended.
import {
  decideLaunchFolder,
  decodeReceipt,
  decodeSpaceRow,
  folderView,
  formatAsOf,
  formatTaskRef,
  appliedSql,
  EFFORT_HOLDERS_SQL,
  inTrashSql,
  isId,
  RECEIPT_SQL,
  removalSeqSql,
  runAsked,
  TASK_NODE,
  UNDO_TARGET_SQL,
  storedPreference,
  type FolderView,
  type Receipt,
  type ReceiptLookup,
  type Row,
  type WorkerConnection,
} from "@ttasks/storage";
import {
  AppError,
  CAPTURES_TO_MAX,
  dayOf,
  effortLevels,
  type EffortLevel,
  PREFERENCES,
  weekLastDay,
  type DayClock,
  preferenceValue,
  readPreference,
  REQUEST_LAUNCHES,
  type PreferenceRead,
} from "@ttasks/contracts";
import { sessionRecord } from "@ttasks/contracts/launches";
import { byOf, FIND_TASK } from "./errors.ts";
import { filesOf } from "./node-notes.ts";
import { COUNTED, TASK_OF } from "./tree-changes.ts";
import {
  AREA_ID,
  PROJECT_ID,
  TASK_ROW,
  TASKS,
  taskRefOf,
  UNDER,
  UNDER_PATH,
  underOf,
} from "./tree-task.ts";
import type { FoldersHere } from "./here.ts";

/** One statement of a read. Only the parameters the statement names are bound. */
export interface Statement {
  readonly sql: string;
  readonly mode: "get" | "all";
}

const PARAM = /\$([A-Za-z_][A-Za-z0-9_]*)/g;

function bindFor(sql: string, params: Readonly<Record<string, string | number | null>>) {
  const bound: Record<string, string | number | null> = {};
  for (const match of sql.matchAll(PARAM)) {
    const name = match[1] ?? "";
    bound[name] = params[name] ?? null;
  }
  return bound;
}

/** Runs the statements in one deferred transaction on the reader: one snapshot. */
export async function snapshot(
  reader: WorkerConnection,
  statements: readonly Statement[],
  params: Readonly<Record<string, string | number | null>> = {},
): Promise<unknown[]> {
  return reader.transaction(
    "deferred",
    statements.map((s) => ({ sql: s.sql, mode: s.mode, params: bindFor(s.sql, params) })),
  );
}

// ---------------------------------------------------------------------------------------------
// The space

export interface SpaceFacts {
  readonly id: string;
  readonly name: string;
  readonly refPrefix: string;
  readonly asOf: string;
}

const SPACE: Statement = { sql: "SELECT * FROM space WHERE one = 1", mode: "get" };

export function spaceFacts(row: unknown): SpaceFacts {
  const space = decodeSpaceRow(row as Row);
  return {
    id: space.spaceId,
    name: space.name,
    refPrefix: space.refPrefix,
    asOf: formatAsOf({
      epoch: space.authority.epoch,
      incarnation: space.authority.incarnation,
      seq: space.lastSeq,
    }),
  };
}

const PLACES: Statement = {
  sql:
    "SELECT x.value AS id, (SELECT pr.ref FROM main.tasks pr WHERE pr.id = x.value) AS under_ref, " +
    `${UNDER_PATH("x.value")} AS under_path FROM json_each($ids) x`,
  mode: "all",
};

/**
 * Each node of `ids` as a task's `under` names it when it sits there: a task's reference, a
 * project's path or its ID where no path names it, else `space`, as a caller sends it back.
 */
export async function readPlaces(
  reader: WorkerConnection,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const [space, rows] = await snapshot(reader, [SPACE, PLACES], { ids: JSON.stringify(ids) });
  const prefix = spaceFacts(space).refPrefix;
  return new Map(
    (rows as Row[]).map((row) => [String(row["id"]), underOf(row, prefix).under ?? "space"]),
  );
}

/** The space's name, prefix and current `as_of`. */
export async function readSpace(reader: WorkerConnection): Promise<SpaceFacts> {
  const [row] = await snapshot(reader, [SPACE]);
  return spaceFacts(row);
}

// ---------------------------------------------------------------------------------------------
// Tasks

/** A task reference as it resolves for a read: an ID, a reference, or a legacy alias. */
interface TaskKey {
  readonly id: string | null;
  readonly ref: number | null;
  readonly prefix: string | null;
  readonly alias: string | null;
}

const TASK_REF = /^([A-Z]{1,6})-([1-9][0-9]{0,9})$/;

export function taskKey(text: string): TaskKey {
  if (isId(text, "t")) return { id: text, ref: null, prefix: null, alias: null };
  const match = TASK_REF.exec(text);
  if (match !== null) {
    return { id: null, ref: Number(match[2]), prefix: match[1] ?? null, alias: null };
  }
  return { id: null, ref: null, prefix: null, alias: text };
}

/** The ID of the task a key names, as a subquery. A tree space keeps no aliases. */
const MATCH =
  "(SELECT mt.id FROM main.tasks mt JOIN main.nodes mn ON mn.id = mt.id AND mn.kind = 'task' " +
  "WHERE mt.id = $id OR mt.ref = $ref LIMIT 1)";

/** A deleted task's removal: the change that moved it to the Trash. */
export interface Removal {
  /** The change's commit. */
  readonly change?: string;
  readonly at: number;
  /** As people read it: user, import or the actor's label. */
  readonly by: string;
  /**
   * The tombstone is an undone creation, not a removal: it is not in the Trash, and Redo brings the
   * task back with its notes and links together.
   */
  readonly undone: boolean;
}

/** The removal of a task row read by `TASK`, or undefined when it is not deleted. */
function removalOf(row: Row): Removal | undefined {
  const deletedAt = row["deleted_at"];
  if (typeof deletedAt !== "number") return undefined;
  const change = row["x_removed_change"];
  const at = row["x_removed_at"];
  return {
    ...(typeof change === "string" ? { change } : {}),
    at: typeof at === "number" ? at : deletedAt,
    by:
      typeof row["x_removed_kind"] === "string"
        ? byOf({
            kind: row["x_removed_kind"],
            label: String(row["x_removed_label"]),
            origin: String(row["x_removed_origin"]),
          })
        : "user",
    undone: row["x_in_trash"] !== 1,
  };
}

const TASK: Statement = {
  sql:
    `SELECT ${TASK_ROW}, ${UNDER}, c.id AS x_removed_change, c.at AS x_removed_at, ` +
    `${inTrashSql("n", "t")} AS x_in_trash, c.origin AS x_removed_origin, ` +
    `x.kind AS x_removed_kind, x.label AS x_removed_label FROM ${TASKS} ` +
    `LEFT JOIN main.commits c ON n.deleted_at IS NOT NULL AND c.seq = ${removalSeqSql("n", "t")} ` +
    `LEFT JOIN actors x ON x.id = c.author_id WHERE t.id = ${MATCH}`,
  mode: "get",
};
/**
 * Whether the commit that created entry `e` (a note or a log entry) brought it in through an
 * import ("Text that arrived through a file import is labelled [import] although the
 * user applied it"). Commit rows always stay.
 */
const imported = (e: string): string =>
  `EXISTS (SELECT 1 FROM main.commits k WHERE k.seq = ${e}.created_seq AND k.origin = 'import')`;
/**
 * A note the user addressed to agents: the only stored text presented as instructions.
 * Written by the space's human directly, never through an import; a note for agents by anyone
 * else, or imported, is a note like the others.
 */
const INSTRUCTION = `(n.for_agents = 1 AND x.kind = 'human' AND NOT ${imported("n")})`;
/**
 * Where captures of a source's item go when this link does not decide it: for a source linked as
 * plain context (its key kept as its reference) and for a detached keyed link, every active task a
 * live link to the key's source joins, the read's own task included when another of its links
 * holds the key, by reference, as a JSON array. Several make a capture ask which. Read each time,
 * so it holds after any change of a holder.
 */
const CAPTURES_TO =
  "CASE WHEN ts.removed_at IS NOT NULL OR s.source_key IS NULL THEN (SELECT json_group_array(r) " +
  "FROM (SELECT (SELECT ref_prefix FROM space WHERE one = 1) || '-' || h.ref AS r " +
  "FROM main.sources k JOIN main.links hl ON hl.target_id = k.id " +
  "JOIN main.tasks h ON h.id = hl.owner_id JOIN main.nodes hn ON hn.id = h.id AND hn.kind = 'task' " +
  "WHERE k.source_key = coalesce(s.source_key, s.outside_ref) AND k.deleted_at IS NULL " +
  "AND hl.removed_at IS NULL AND hn.deleted_at IS NULL AND h.lifecycle = 'active' " +
  "ORDER BY h.ref)) END";
/** A task's link `ts` to a source `s`, as its read lists it. */
const SOURCE_COLUMNS =
  "s.id, s.source_key, s.kind, s.title, s.who, s.url, s.at, s.outside_ref AS ref, " +
  `ts.owner_id AS task_id, ts.version, ts.removed_at, ${CAPTURES_TO} AS captures_to`;
const SOURCES: Statement = {
  sql:
    `SELECT ${SOURCE_COLUMNS} FROM main.links ts ` +
    `JOIN main.sources s ON s.id = ts.target_id WHERE ts.owner_id = ${MATCH} ` +
    "AND ts.removed_at IS NULL AND s.deleted_at IS NULL ORDER BY ts.position",
  mode: "all",
};
/**
 * The links detached from the task, newest first, with who detached them. A link whose creation an
 * earlier version undid is not one.
 */
const REMOVED_SOURCES: Statement = {
  sql:
    `SELECT ${SOURCE_COLUMNS}, ` +
    "CASE WHEN c.origin = 'import' THEN 'import' WHEN x.kind = 'human' THEN 'user' " +
    "ELSE x.label END AS removed_by FROM main.links ts JOIN main.sources s ON s.id = ts.target_id " +
    "JOIN main.commits c ON c.seq = json_extract(ts.fp, '$.removed') " +
    `JOIN actors x ON x.id = c.author_id WHERE ts.owner_id = ${MATCH} ` +
    "AND ts.removed_at IS NOT NULL AND s.deleted_at IS NULL AND c.undo_of IS NOT ts.created_seq " +
    "ORDER BY ts.removed_at DESC, s.id",
  mode: "all",
};

const iso = (ms: unknown): string => new Date(Number(ms)).toISOString();
/** A stored text column, or "" for none. */
export const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** `{key: value}` when the value is text that is not empty, else nothing. */
export function present<K extends string>(key: K, value: unknown): Partial<Record<K, string>> {
  return typeof value === "string" && value !== "" ? ({ [key]: value } as Record<K, string>) : {};
}

/** The task row. */
export function taskRow(row: Row, prefix: string): Record<string, unknown> {
  const dueAt = row["due_at"];
  const due =
    typeof row["due_date"] === "string"
      ? { due: row["due_date"] }
      : typeof dueAt === "number" && typeof row["due_tz"] === "string"
        ? { due: { at: iso(dueAt), tz: row["due_tz"] } }
        : {};
  return {
    id: row["id"],
    ref: formatTaskRef(prefix, Number(row["ref"])),
    title: text(row["title"]),
    lifecycle: row["lifecycle"],
    status: row["status"],
    inbox: row["inbox"] === 1,
    priority: Number(row["priority"]),
    ...present("effort", row["effort"]),
    ...due,
    ...underOf(row, prefix),
    ...trashOf(row),
  };
}

/** `deleted` of a task row read with its removal (`TASK`): who moved it to the Trash, and when. */
function trashOf(row: Row): { deleted?: Record<string, string> } {
  if (!("x_removed_change" in row)) return {};
  const removal = removalOf(row);
  if (removal === undefined) return {};
  return {
    deleted: {
      at: iso(removal.at),
      by: removal.by,
      ...(removal.change === undefined ? {} : { change: removal.change }),
    },
  };
}

/**
 * A note as the results show it: `text` is its body, in full, and `request_for` the launches it
 * was the person's request for, the newest REQUEST_LAUNCHES.
 */
export const noteOf = (row: Row) => {
  const launches = requestFor(row["request_for"]);
  return {
    ref: `n${String(row["ordinal"])}`,
    author: text(row["author"]),
    for_agents: row["addressee"] === "agents",
    at: iso(row["created_at"]),
    text: text(row["body"]),
    ...editedOf(row["edited"]),
    ...(launches.length === 0 ? {} : { request_for: launches }),
    ...filesOf(row["files"]),
    ...(typeof row["deleted_at"] === "number"
      ? { removed: { at: iso(row["deleted_at"]), by: text(row["removed_by"]) } }
      : {}),
  };
};

/** A row of a task's changes (tree-read.ts `changes`) as the digest gives it to the person. */
export const changeOf = (row: Row) => ({
  at: iso(row["at"]),
  by: text(row["actor"]),
  what: text(row["what"]),
  ...(typeof row["name"] === "string" ? { name: row["name"] } : {}),
  ...(typeof row["place"] === "string" ? { to: row["place"] } : {}),
});

function requestFor(value: unknown): { launch: string; instance: string }[] {
  let list: unknown;
  try {
    list = typeof value === "string" ? JSON.parse(value) : [];
  } catch {
    list = [];
  }
  if (!Array.isArray(list)) return [];
  return list
    .flatMap((pair: unknown) =>
      Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string"
        ? [{ launch: pair[0], instance: pair[1] }]
        : [],
    )
    .slice(-REQUEST_LAUNCHES);
}

export const logOf = (row: Row) => ({
  ref: `l${String(row["ordinal"])}`,
  kind: row["kind"] as string,
  author: text(row["author"]),
  at: iso(row["created_at"]),
  text: text(row["body"]),
  ...editedOf(row["edited"]),
  ...filesOf(row["files"]),
});

/** An entry's `edited`, from its EDITED column: none for words as they were written. */
function editedOf(value: unknown): { edited?: { at: string; by: string } } {
  if (typeof value !== "string") return {};
  const { at, by } = JSON.parse(value) as { at?: unknown; by?: unknown };
  return typeof at === "number" ? { edited: { at: iso(at), by: text(by) } } : {};
}

/** The tasks a read names as holding a source's key, when any do, and how many more there are. */
function capturesTo(value: unknown): { captures_to?: string[]; captures_more?: number } {
  if (typeof value !== "string") return {};
  const refs = (JSON.parse(value) as unknown[]).filter((r): r is string => typeof r === "string");
  if (refs.length === 0) return {};
  const more = refs.length - CAPTURES_TO_MAX;
  return {
    captures_to: refs.slice(0, CAPTURES_TO_MAX),
    ...(more > 0 ? { captures_more: more } : {}),
  };
}

export const sourceOf = (row: Row) => ({
  id: text(row["id"]),
  ...present("key", row["source_key"]),
  kind: row["kind"] as string,
  title: text(row["title"]),
  ...present("who", row["who"]),
  ...present("url", row["url"]),
  ...(typeof row["at"] === "number" ? { at: iso(row["at"]) } : {}),
  ...present("ref", row["ref"]),
  ...capturesTo(row["captures_to"]),
  ...(typeof row["removed_at"] === "number"
    ? { removed: { at: iso(row["removed_at"]), by: text(row["removed_by"]) } }
    : {}),
});

/** An entry's ordinal, for paging. */
export const ordinalOf = (row: Row): number => Number(row["ordinal"]);

export function historyOf(row: Row): { seq: number; actor: string; what: string } {
  const list = (value: unknown) =>
    typeof value === "string" && value !== "" ? value.split(",") : [];
  const parts = [list(row["ops"]).join(", "), list(row["fields"]).join(", ")];
  const entries = list(row["entries"]).join(", ");
  const along = typeof row["with_task"] === "string" ? `with its task ${row["with_task"]}` : "";
  const what = [...parts, entries, along].filter((part) => part !== "").join(" ");
  const kind = row["kind"];
  return {
    seq: Number(row["seq"]),
    actor: text(row["actor"]),
    what: kind === "undo" || kind === "redo" ? `${kind} of ${String(row["step"])}: ${what}` : what,
  };
}

export const notFound = (): AppError =>
  new AppError({
    code: "not_found",
    message: "No task has this reference in this space.",
    hint: FIND_TASK,
  });

/** Which entries of a list a read takes: newest first, from ordinal `upto` down, at most `limit`. */
export interface EntryRange {
  /** The newest ordinal to take; null: from the newest. */
  readonly upto: number | null;
  readonly limit: number;
}

export interface TaskRead {
  readonly space: SpaceFacts;
  readonly row: Row;
  /** The notes the user addressed to agents, newest first, as `instructions` asked. */
  readonly instructions: Row[];
  /** The other notes, newest first, as `notes` asked. */
  readonly notes: Row[];
  /** The notes `named` asked for by ordinal, of either kind, newest first. */
  readonly named: Row[];
  readonly log: Row[];
  readonly sources: Row[];
  /** The links detached from it, newest first: the card's Removed line. */
  readonly removedSources: Row[];
  /** The notes taken back from it, newest first, when `removed` asked for them. */
  readonly removedNotes: Row[];
  /** Where the task opens on the read's machine. */
  readonly folder: TaskFolder;
  /**
   * On a tree, the other folders on the read's machine of the levels above the task, nearest
   * first, at most FOLDER_HINTS: where else its work may lie.
   */
  readonly hints?: readonly FolderHint[];
  /** A tree task's subtasks, the open ones first: at most SUBTASKS, and how many in all. */
  readonly subtasks?: { readonly rows: readonly Row[]; readonly total: number };
  readonly history: Row[];
  /** Its creation and changes as its thread shows them, oldest first: none unless asked for. */
  readonly changes: Row[];
  /** The task's own learnings in their order, each with its rank among all of them (`key`). */
  readonly learnings: readonly { readonly key: number; readonly text: string }[];
  /** How many of each the task holds in all. */
  readonly counts: {
    readonly instructions: number;
    readonly notes: number;
    readonly log: number;
    readonly sources: number;
  };
}

/**
 * The removal of the deleted task a reference names, with its reference: who moved it to the Trash,
 * or that its creation was undone (`undone`). None for a live task or no task.
 */
export async function readRemoval(
  reader: WorkerConnection,
  ref: string,
): Promise<{ readonly ref: string; readonly removal: Removal } | undefined> {
  const key = taskKey(ref);
  const [space, row] = await snapshot(reader, [SPACE, TASK], {
    id: key.id,
    ref: key.ref,
    alias: key.alias,
  });
  const task = row as Row | null;
  const removal = task === null ? undefined : removalOf(task);
  if (task === null || removal === undefined) return undefined;
  return { ref: formatTaskRef(spaceFacts(space).refPrefix, Number(task["ref"])), removal };
}

/** A task's live links, then those detached from it, as its read lists them. */
export async function readTaskLinks(reader: WorkerConnection, ref: string): Promise<Row[]> {
  const { id, ref: number, alias } = taskKey(ref);
  const [live, removed] = await snapshot(reader, [SOURCES, REMOVED_SOURCES], {
    id,
    ref: number,
    alias,
  });
  return [...(live as Row[]), ...(removed as Row[])];
}

/**
 * The question `$question` of the task (a log entry `l3`, or a run that ended asking), if it is
 * one: when it arrived, whether a later question arrived in the same millisecond, and the task's
 * `reviewed_at`.
 */
const QUESTION_ARRIVAL: Statement = (() => {
  const asked =
    "SELECT l.owner_id AS task, 'l' || l.ordinal AS ref, l.created_seq AS seq FROM main.notes l " +
    "WHERE l.kind = 'question' AND l.deleted_at IS NULL" +
    ` UNION ALL SELECT r.node_id, r.id, ${runAsked("r")} FROM main.runs r WHERE r.state = 'failed' ` +
    "AND r.reason = 'needs_input' AND r.node_id IS NOT NULL";
  return {
    sql:
      `WITH asked AS (${asked}) SELECT k.at AS at, t.reviewed_at AS reviewed, EXISTS (SELECT 1 ` +
      "FROM asked l JOIN main.commits c ON c.seq = l.seq WHERE l.task = q.task AND l.seq > q.seq " +
      "AND c.at = k.at) AS tied FROM asked q JOIN main.commits k ON k.seq = q.seq " +
      `JOIN main.tasks t ON t.id = q.task WHERE q.task = ${MATCH} AND q.ref = $question`,
    mode: "get",
  };
})();

/**
 * The task's `reviewed_at` once the person dismissed its question `question` and those before it:
 * that question's arrival (storage's `WAITS`), a millisecond before it when a later question
 * arrived in the same millisecond, so the one the person did not see still waits. Never earlier
 * than the mark the task has. A log reference names its entry by number, l01 as l1; a run by its
 * exact ID. `mark` is undefined when it is no question of the task; `asOf` is the read's.
 */
export async function readReviewedMark(
  reader: WorkerConnection,
  ref: string,
  question: string,
): Promise<{ readonly mark: number | undefined; readonly asOf: string }> {
  const { id, ref: number, alias } = taskKey(ref);
  const [space, found] = await snapshot(reader, [SPACE, QUESTION_ARRIVAL], {
    id,
    ref: number,
    alias,
    question: /^l[0-9]+$/u.test(question) ? `l${String(Number(question.slice(1)))}` : question,
  });
  const { asOf } = spaceFacts(space);
  if (found === undefined || found === null) return { mark: undefined, asOf };
  const row = found as Row;
  const mark = Number(row["at"]) - (Number(row["tied"]) === 1 ? 1 : 0);
  const reviewed = row["reviewed"];
  return { mark: typeof reviewed === "number" && reviewed > mark ? reviewed : mark, asOf };
}

// ---------------------------------------------------------------------------------------------
// Launches and the bound task

/** A launch by its reference: the newest with it; launches 90 days apart may share one. */
const LAUNCH_BY_REF: Statement = {
  sql:
    "SELECT l.id, l.reference, l.node_id, l.state, l.route, l.machine_id, l.created_at, " +
    `l.detail, ${taskRefOf("l.node_id")} AS task_ref FROM launches l ` +
    "WHERE l.reference = $reference ORDER BY l.created_at DESC, l.id DESC LIMIT 1",
  mode: "get",
};

/** A launch as a reference finds it, with what binding decides by. */
export interface LaunchRow {
  readonly id: string;
  readonly reference: string;
  readonly task: string | null;
  readonly taskRef: string | undefined;
  readonly state: string;
  readonly route: string;
  readonly machine: string;
  /** When the person clicked, on the wall clock (`detail.at.prepared`), else the commit instant. */
  readonly clickedAt: number;
  readonly evidence: Readonly<Record<string, unknown>>;
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The launch the reference names in this space, or undefined. */
export async function readLaunch(
  reader: WorkerConnection,
  reference: string,
): Promise<{ space: SpaceFacts; launch: LaunchRow | undefined }> {
  const [space, row] = await snapshot(reader, [SPACE, LAUNCH_BY_REF], { reference });
  const facts = spaceFacts(space);
  if (!isPlain(row)) return { space: facts, launch: undefined };
  let detail: unknown;
  try {
    detail = JSON.parse(text(row["detail"]));
  } catch {
    detail = {};
  }
  const at = isPlain(detail) && isPlain(detail["at"]) ? detail["at"] : {};
  const evidence = isPlain(detail) && isPlain(detail["evidence"]) ? detail["evidence"] : {};
  const prepared = at["prepared"];
  const taskRef = row["task_ref"];
  return {
    space: facts,
    launch: {
      id: text(row["id"]),
      reference: text(row["reference"]),
      task: typeof row["node_id"] === "string" ? row["node_id"] : null,
      taskRef: typeof taskRef === "number" ? formatTaskRef(facts.refPrefix, taskRef) : undefined,
      state: text(row["state"]),
      route: text(row["route"]),
      machine: text(row["machine_id"]),
      clickedAt: typeof prepared === "number" ? prepared : Number(row["created_at"]),
      evidence,
    },
  };
}

/** A note the space's human wrote on a node, not imported and not removed, by its ordinal. */
const PERSONS_NOTE: Statement = {
  sql:
    "SELECT n.body FROM main.notes n JOIN main.nodes h ON h.id = n.owner_id AND h.kind IN ('task', 'project', 'space') " +
    "JOIN actors x ON x.id = n.author_id WHERE n.owner_id = $task AND n.kind = 'note' " +
    "AND n.ordinal = $ordinal AND n.deleted_at IS NULL AND x.kind = 'human' " +
    `AND NOT ${imported("n")}`,
  mode: "get",
};

/**
 * The text of a note the person wrote on node `task` (a task's, a project's or the space's ID), by
 * its reference such as `n2`: undefined when it has none, or it was removed or written by anyone
 * else.
 */
export async function readPersonsNote(
  reader: WorkerConnection,
  task: string,
  ref: string,
): Promise<string | undefined> {
  const ordinal = /^n([1-9][0-9]{0,5})$/u.exec(ref)?.[1];
  if (ordinal === undefined) return undefined;
  const [row] = await snapshot(reader, [PERSONS_NOTE], { task, ordinal: Number(ordinal) });
  return isPlain(row) ? text(row["body"]) : undefined;
}

/** The bound task's reference and how many notes the user addressed to agents it has. */
const BOUND: Statement = {
  sql:
    "SELECT t.ref, (SELECT count(*) FROM main.notes n JOIN actors x ON x.id = n.author_id " +
    "WHERE n.owner_id = t.id AND n.kind = 'note' AND n.deleted_at IS NULL " +
    `AND ${INSTRUCTION}) AS instructions FROM main.tasks t ${TASK_NODE} WHERE t.id = $bound`,
  mode: "get",
};

const TITLES: Statement = {
  sql:
    `SELECT t.id, n.title, ${UNDER} ` +
    `FROM ${TASKS} WHERE t.id IN (SELECT value FROM json_each($ids))`,
  mode: "all",
};

/** The titles of the tasks `ids` names, and where each is, by ID. */
export async function readTitles(
  reader: WorkerConnection,
  ids: readonly string[],
): Promise<Map<string, { title: string; under?: string }>> {
  const [space, rows] = await snapshot(reader, [SPACE, TITLES], { ids: JSON.stringify(ids) });
  const prefix = spaceFacts(space).refPrefix;
  return new Map(
    (rows as Row[]).map((row) => [
      String(row["id"]),
      { title: String(row["title"]), ...underOf(row, prefix) },
    ]),
  );
}

// The asked references of the space's prefix, by number; another prefix names nothing here.
const HELD: Statement = {
  sql:
    "WITH asked AS (SELECT x.value AS ref, CAST(substr(x.value, length(s.ref_prefix) + 2) AS " +
    "INTEGER) AS num FROM json_each($refs) x JOIN space s ON s.one = 1 " +
    "WHERE x.value LIKE s.ref_prefix || '-%') " +
    "SELECT a.ref, n.kind, n.title FROM asked a JOIN main.tasks t ON t.ref = a.num " +
    "JOIN main.nodes n ON n.id = t.id WHERE n.kind = 'task' OR n.deleted_at IS NULL " +
    "UNION ALL SELECT a.ref, 'page' AS kind, p.title FROM asked a JOIN main.pages p ON p.ref = a.num",
  mode: "all",
};

/**
 * What the references name that a link can open: a task (also finished or in the Trash), a page
 * (its screen says when it is in the Trash) or a routine out of the Trash, with its title.
 */
export async function readHeld(
  reader: WorkerConnection,
  refs: readonly string[],
): Promise<{ ref: string; kind: "task" | "page" | "routine"; title: string }[]> {
  const [rows] = await snapshot(reader, [HELD], { refs: JSON.stringify(refs) });
  return (rows as Row[]).map((row) => ({
    ref: String(row["ref"]),
    kind: row["kind"] === "page" ? "page" : row["kind"] === "routine" ? "routine" : "task",
    title: String(row["title"]),
  }));
}

/** A task's reference by its ID, or undefined when there is no such task. */
export async function readTaskRef(
  reader: WorkerConnection,
  id: string,
): Promise<string | undefined> {
  const [space, row] = await snapshot(reader, [SPACE, BOUND], { bound: id });
  const ref = isPlain(row) ? row["ref"] : undefined;
  return typeof ref === "number" ? formatTaskRef(spaceFacts(space).refPrefix, ref) : undefined;
}

// A tree space's project at the top reads as an area: a task right under it is in that project.
const TASK_PROJECT: Statement = {
  sql: `SELECT tp.id AS project_id FROM ${TASKS} WHERE t.id = $id`,
  mode: "get",
};

/**
 * The project a task is in now, or right under at the top of a tree, or undefined when it is in
 * none or there is no such task.
 */
export async function readTaskProject(
  reader: WorkerConnection,
  id: string,
): Promise<string | undefined> {
  const [row] = await snapshot(reader, [TASK_PROJECT], { id });
  const project = isPlain(row) ? row["project_id"] : undefined;
  return typeof project === "string" ? project : undefined;
}

// ---------------------------------------------------------------------------------------------
// Agent sessions this machine started

// Only what the space's current authority made links a session: a record a claim or a restore in
// place brought back from a backup (made before `authority_since`) is history, whatever its state,
// and its session ID names a conversation of the copy it was made in.
// A session's anchor: a task, a project or the space; a routine's is none.
const ANCHOR_OF = (column: string): string =>
  `JOIN main.nodes n ON n.id = ${column} AND n.kind IN ('task', 'project', 'space') ` +
  `LEFT JOIN main.tasks t ON t.id = ${column} `;
const ANCHOR = "n.kind AS node_kind, n.title AS node_title, t.ref AS task_ref";
const AGENT_LAUNCHES: Statement = {
  sql:
    `SELECT l.id, l.node_id, l.detail, ${ANCHOR} FROM launches l ${ANCHOR_OF("l.node_id")}` +
    "JOIN space s ON s.one = 1 AND l.created_seq >= s.authority_since " +
    "WHERE l.machine_id = $machine AND l.route = 'terminal' " +
    "AND (l.updated_at >= $since OR l.id IN (SELECT value FROM json_each($running)))",
  mode: "all",
};
const AGENT_RUNS: Statement = {
  sql:
    `SELECT r.id, r.node_id, r.adapter, r.detail, r.ended_at, ${ANCHOR} FROM main.runs r ` +
    ANCHOR_OF("r.node_id") +
    "JOIN space s ON s.one = 1 AND r.created_seq >= s.authority_since " +
    "WHERE r.machine_id = $machine AND r.started_at IS NOT NULL " +
    "AND (r.ended_at IS NULL OR r.ended_at >= $since)",
  mode: "all",
};

/**
 * A terminal launch or a background run of this machine, with its agent app, the home it started
 * the app in and the app's session ID, all as its record holds them.
 */
export interface AgentSessionRow {
  readonly started: "terminal" | "run";
  /** The `la_` or `ru_` ID. */
  readonly id: string;
  /** The ID of the node it started on: a task, a project or the space. */
  readonly task: string;
  readonly kind: AnchorKind;
  /** A task's reference, a project's title; empty for the space. */
  readonly ref: string;
  readonly provider: "claude" | "codex";
  /** The agent home's digest, as the click or the run's start recorded it (`homeDigest`). */
  readonly home: string;
  /** Claude Code's preset session or Codex's thread for a launch, the reported one for a run. */
  readonly sessionId: string;
  /** A launch whose record says its agent ended. */
  readonly ended: boolean;
}

/** What a launch or a run started on. */
type AnchorKind = "task" | "project" | "space";

/** A launch's or a run's anchor as ANCHOR reads it: its kind, and the words that name it. */
function anchorOf(row: Row, refPrefix: string): { kind: AnchorKind; ref: string } {
  const kind =
    row["node_kind"] === "space" ? "space" : row["node_kind"] === "project" ? "project" : "task";
  if (kind === "task") return { kind, ref: formatTaskRef(refPrefix, Number(row["task_ref"])) };
  return { kind, ref: kind === "project" ? text(row["node_title"]) : "" };
}

const evidenceOf = (detail: unknown): Readonly<Record<string, unknown>> => {
  try {
    const parsed: unknown = JSON.parse(String(detail));
    const evidence = isPlain(parsed) ? parsed["evidence"] : undefined;
    return isPlain(evidence) ? evidence : {};
  } catch {
    return {};
  }
};

/**
 * The terminal launches and background runs of `machine` whose record holds the agent app, its
 * home and its session ID: those that changed or ended since `since`, and the launches `running`
 * names whatever their age. A record without its home is left out. One of a task in the Trash is
 * kept: its agent may still work, and the Agents page shows it with Stop.
 */
export async function readAgentSessions(
  reader: WorkerConnection,
  query: { readonly machine: string; readonly since: number; readonly running: readonly string[] },
): Promise<{ space: SpaceFacts; rows: AgentSessionRow[] }> {
  const [space, launches, runs] = await snapshot(reader, [SPACE, AGENT_LAUNCHES, AGENT_RUNS], {
    machine: query.machine,
    since: query.since,
    running: JSON.stringify(query.running),
  });
  const facts = spaceFacts(space);
  const rows: AgentSessionRow[] = [];
  const add = (
    row: Row,
    held: Pick<AgentSessionRow, "started" | "provider" | "ended">,
    evidence: Readonly<Record<string, unknown>>,
    sessionId: unknown,
  ): void => {
    const home = evidence["home"];
    if (typeof sessionId !== "string" || sessionId === "") return;
    if (typeof home !== "string" || home === "") return;
    rows.push({
      ...held,
      id: text(row["id"]),
      task: text(row["node_id"]),
      ...anchorOf(row, facts.refPrefix),
      home,
      sessionId,
    });
  };
  for (const row of launches as Row[]) {
    const evidence = evidenceOf(row["detail"]);
    const ended = sessionRecord(evidence) !== "open";
    // A terminal launch's session ID says which app it started: the click presets Claude Code's,
    // and Codex's thread is found in its session files.
    const preset = evidence["preset"];
    const thread = evidence["thread"];
    if (preset !== undefined) {
      add(row, { started: "terminal", provider: "claude", ended }, evidence, preset);
    } else if (thread !== undefined) {
      add(row, { started: "terminal", provider: "codex", ended }, evidence, thread);
    }
  }
  for (const row of runs as Row[]) {
    const evidence = evidenceOf(row["detail"]);
    const provider = row["adapter"] === "claude-print" ? "claude" : "codex";
    const ended = row["ended_at"] !== null;
    add(row, { started: "run", provider, ended }, evidence, evidence["native_id"]);
  }
  return { space: facts, rows };
}

/** How many of a machine's newest T3 launches the space's list looks at, for the Agents page. */
const T3_LOOKED_AT = 20;

const T3_LAUNCHES =
  `SELECT l.id, l.node_id, l.instance_id, l.detail, ${ANCHOR} FROM launches l ` +
  ANCHOR_OF("l.node_id") +
  "JOIN space s ON s.one = 1 AND l.created_seq >= s.authority_since " +
  "WHERE l.machine_id = $machine AND l.route = 't3-mcp' AND l.state = 'confirmed' " +
  "AND json_extract(l.detail, '$.evidence.lost_at') IS NULL ";
const T3_THREADS_OF_TASK: Statement = {
  sql: `${T3_LAUNCHES}AND l.node_id = $task ORDER BY l.created_at DESC, l.id DESC`,
  mode: "all",
};
const T3_THREADS_NEWEST: Statement = {
  sql: `${T3_LAUNCHES}ORDER BY l.created_at DESC, l.id DESC LIMIT ${String(T3_LOOKED_AT)}`,
  mode: "all",
};

/** A node's T3 Code thread: the newest Confirmed T3 launch of the node and instance. */
export interface T3ThreadRow {
  /** The `la_` ID. */
  readonly launch: string;
  /** The ID of the node it started on: a task, a project or the space. */
  readonly task: string;
  readonly kind: AnchorKind;
  /** A task's reference, a project's title; empty for the space. */
  readonly ref: string;
  readonly instance: string;
  readonly thread: string;
}

/**
 * The T3 threads of `machine`'s launches, of one task (all of them) or among the space's newest
 * launches: per task and instance the newest Confirmed launch, unless the service found its thread
 * gone. A launch from before the space's last claim or restore is history and holds none.
 */
export async function readT3Threads(
  reader: WorkerConnection,
  query: { readonly machine: string; readonly task?: string },
): Promise<T3ThreadRow[]> {
  const [space, rows] = await snapshot(
    reader,
    [SPACE, query.task === undefined ? T3_THREADS_NEWEST : T3_THREADS_OF_TASK],
    { machine: query.machine, task: query.task ?? null },
  );
  const facts = spaceFacts(space);
  const seen = new Set<string>();
  const out: T3ThreadRow[] = [];
  for (const row of rows as Row[]) {
    const thread = evidenceOf(row["detail"])["thread"];
    const task = text(row["node_id"]);
    const instance = text(row["instance_id"]);
    const key = `${task}\n${instance}`;
    if (typeof thread !== "string" || seen.has(key)) continue;
    seen.add(key);
    out.push({
      launch: text(row["id"]),
      task,
      ...anchorOf(row, facts.refPrefix),
      instance,
      thread,
    });
  }
  return out;
}

const T3_THREAD: Statement = {
  sql:
    "SELECT l.id, l.node_id, l.session_id FROM launches l " +
    "JOIN space s ON s.one = 1 AND l.created_seq >= s.authority_since " +
    "WHERE l.machine_id = $machine AND l.route = 't3-mcp' AND l.state = 'confirmed' " +
    "AND json_extract(l.detail, '$.evidence.lost_at') IS NULL " +
    "AND json_extract(l.detail, '$.evidence.thread') = $thread " +
    "ORDER BY l.created_at DESC, l.id DESC LIMIT 1",
  mode: "get",
};

/**
 * The newest Confirmed T3 Code launch of `machine` that made `thread`, unless the service found the
 * thread gone: its ID, the node it was opened on and the session it continues, if any.
 */
export async function readT3Launch(
  reader: WorkerConnection,
  query: { readonly machine: string; readonly thread: string },
): Promise<{ launch: string; node: string; session: string | null } | undefined> {
  const [row] = await snapshot(reader, [T3_THREAD], {
    machine: query.machine,
    thread: query.thread,
  });
  if (row === undefined || row === null) return undefined;
  const found = row as Row;
  return {
    launch: text(found["id"]),
    node: text(found["node_id"]),
    session: textOrNull(found["session_id"]),
  };
}

// ---------------------------------------------------------------------------------------------
// Runs

/** How many runs a list reads at most: the newest. */
const RUNS_LISTED = 50;

const RUNS_ALL: Statement = {
  sql:
    `SELECT r.*, ${taskRefOf("r.node_id")} AS task_ref FROM main.runs r ` +
    `ORDER BY r.queued_at DESC, r.id DESC LIMIT ${String(RUNS_LISTED)}`,
  mode: "all",
};
const RUNS_OF_TASK: Statement = {
  sql:
    `SELECT r.*, ${taskRefOf("r.node_id")} AS task_ref FROM main.runs r WHERE r.node_id = $task ` +
    `ORDER BY r.queued_at DESC, r.id DESC LIMIT ${String(RUNS_LISTED)}`,
  mode: "all",
};

const RUN_BY_ID: Statement = {
  sql: `SELECT r.*, ${taskRefOf("r.node_id")} AS task_ref FROM main.runs r WHERE r.id = $run`,
  mode: "get",
};

/** One run's row, with its task's reference, as RUNS_ALL reads it; undefined when there is none. */
export async function readRunRow(
  reader: WorkerConnection,
  run: string,
): Promise<{ row: Row; ref: string | null } | undefined> {
  const [space, row] = await snapshot(reader, [SPACE, RUN_BY_ID], { run });
  if (row === undefined || row === null) return undefined;
  const ref = (row as Row)["task_ref"];
  return {
    row: row as Row,
    ref: typeof ref === "number" ? formatTaskRef(spaceFacts(space).refPrefix, ref) : null,
  };
}

/**
 * The space's newest runs, or a task's (`task`, a `t_` ID), newest first, each row with its task's
 * reference (`task_ref`, formatted). Rows as the runs table holds them.
 */
export async function readRunRows(
  reader: WorkerConnection,
  task?: string,
): Promise<{ row: Row; ref: string | null }[]> {
  const [space, rows] = await snapshot(
    reader,
    [SPACE, task === undefined ? RUNS_ALL : RUNS_OF_TASK],
    { task: task ?? null },
  );
  const prefix = spaceFacts(space).refPrefix;
  return (rows as Row[]).map((row) => {
    const ref = row["task_ref"];
    return { row, ref: typeof ref === "number" ? formatTaskRef(prefix, ref) : null };
  });
}

/**
 * The open runs that the space's current authority did not make: recorded before its claim
 * (`authority_since`), so a claim or a restore in place brought them back from a backup, whichever
 * machine made them.
 */
const RUNS_RESTORED: Statement = {
  sql:
    "SELECT r.id FROM main.runs r, space s WHERE s.one = 1 " +
    "AND r.created_seq < s.authority_since AND (r.state IN ('queued','starting','running'," +
    "'waiting_for_input','cancelling','reconciling') " +
    "OR (r.state = 'unknown' AND r.reason = 'stop_timed_out'))",
  mode: "all",
};

/** The IDs of RUNS_RESTORED: open runs a claim or a restore brought back. */
export async function readRestoredRuns(reader: WorkerConnection): Promise<Set<string>> {
  const [rows] = await snapshot(reader, [RUNS_RESTORED]);
  return new Set(
    (rows as Row[]).flatMap((row) => (typeof row["id"] === "string" ? [row["id"]] : [])),
  );
}

/**
 * The launches that were open (isOpenLaunch) when the backup a claim or a restore in place brought
 * back was made, whichever machine made them: still opening, or a terminal session whose end is not
 * recorded. Each is ended before the space is served (LaunchService.settleRestored).
 */
const LAUNCHES_RESTORED: Statement = {
  sql:
    "SELECT l.id FROM launches l, space s WHERE s.one = 1 AND l.created_seq < s.authority_since " +
    "AND (l.state IN ('prepared','dispatching') OR (l.route = 'terminal' AND (l.state = 'dispatched' " +
    "OR (l.state = 'confirmed' AND json_extract(l.detail, '$.evidence.ran_ms') IS NULL " +
    "AND json_extract(l.detail, '$.evidence.exit_code') IS NULL " +
    "AND json_extract(l.detail, '$.evidence.restored_at') IS NULL " +
    "AND json_extract(l.detail, '$.evidence.lost_at') IS NULL))))",
  mode: "all",
};

/** The IDs of LAUNCHES_RESTORED: open launches a claim or a restore brought back. */
export async function readRestoredLaunches(reader: WorkerConnection): Promise<Set<string>> {
  const [rows] = await snapshot(reader, [LAUNCHES_RESTORED]);
  return new Set(
    (rows as Row[]).flatMap((row) => (typeof row["id"] === "string" ? [row["id"]] : [])),
  );
}

// ---------------------------------------------------------------------------------------------
// Status

const STATUS_ORDER: Statement = {
  sql: "SELECT value, schema_ver FROM preferences WHERE key = 'tasks.statuses'",
  mode: "get",
};
/** A task counts once, as on the page: as New by its flag, else under its status (day.ts). */
const COUNTS: Statement = {
  sql:
    `SELECT t.status, count(*) AS n FROM main.tasks t ${TASK_NODE} WHERE t.lifecycle = 'active' ` +
    "AND n.deleted_at IS NULL AND t.inbox = 0 GROUP BY t.status",
  mode: "all",
};
const NEW: Statement = {
  sql:
    `SELECT count(*) AS n FROM main.tasks t ${TASK_NODE} WHERE t.lifecycle = 'active' ` +
    "AND n.deleted_at IS NULL AND t.inbox = 1",
  mode: "get",
};
const ROW_SQL = `SELECT ${TASK_ROW}, ${UNDER} FROM ${TASKS} WHERE n.deleted_at IS NULL AND `;

/** Rows per section. */
const SECTION_ROWS = 8;

/**
 * The sections `include` asks for. A task appears once, in its first section, so each
 * statement reads enough rows to fill its section after the earlier sections took theirs: at most
 * 8 rows for each of the 6 other sections, plus its own 8. One row more says whether there are
 * more than it counts.
 */
const SECTION_READ = SECTION_ROWS * 7;
const SECTION_LIMIT = `LIMIT ${String(SECTION_READ + 1)}`;
/** A New task is in New only, as the counts and the page have it. */
const SECTION_SQL: Readonly<Record<string, Statement>> = {
  review: {
    sql:
      ROW_SQL +
      "t.lifecycle = 'active' AND t.inbox = 0 AND t.status = 'review' " +
      `ORDER BY n.touched DESC ${SECTION_LIMIT}`,
    mode: "all",
  },
  blocked: {
    sql:
      ROW_SQL +
      "t.lifecycle = 'active' AND t.inbox = 0 AND t.status = 'blocked' " +
      `ORDER BY n.touched DESC ${SECTION_LIMIT}`,
    mode: "all",
  },
  new: {
    sql: ROW_SQL + `t.lifecycle = 'active' AND t.inbox = 1 ORDER BY t.ref DESC ${SECTION_LIMIT}`,
    mode: "all",
  },
  unwrapped: {
    sql: ROW_SQL + `t.wrap_state = 'pending' ORDER BY n.touched DESC ${SECTION_LIMIT}`,
    mode: "all",
  },
  changes: {
    sql:
      ROW_SQL +
      "n.touched IN (SELECT seq FROM main.commits WHERE at >= $since) " +
      `ORDER BY n.touched DESC ${SECTION_LIMIT}`,
    mode: "all",
  },
};

/**
 * The active tasks Today or the week may hold: starred, or due or planned up to the week's last
 * day. A due time is read up to `$until`, past that day in any time zone. The rule that decides
 * is the page's (day.ts), so these sections hold what the person sees there, in that order.
 */
const DAY_CANDIDATES: Statement = {
  sql:
    ROW_SQL +
    "t.lifecycle = 'active' AND (t.focus_on IS NOT NULL OR t.due_date <= $last " +
    "OR t.planned_for <= $last OR t.due_at < $until)",
  mode: "all",
};
const DAY_SECTIONS = new Set(["today", "week"]);

/**
 * On a tree, the routines you do that Today or the week may hold, as the page's Today places them:
 * active and not paused, by their open time as a task's due counts. An agent's routine is its own.
 */
const DAY_ROUTINES: Statement = {
  sql:
    "SELECT n.id, t.ref, n.title, t.priority, r.due_date, r.due_at FROM main.nodes n " +
    "JOIN main.tasks t ON t.id = n.id JOIN routines r ON r.id = n.id WHERE n.kind = 'routine' " +
    "AND n.deleted_at IS NULL AND t.lifecycle = 'active' AND r.paused = 0 " +
    "AND r.instance IS NULL AND ((r.due_at IS NULL AND r.due_date <= $last) OR r.due_at < $until) " +
    "ORDER BY n.position, n.id",
  mode: "all",
};

/** Today's and the week's routines, each in the day's order: a status section's fields of them. */
function dayRoutines(
  rows: readonly Row[],
  clock: DayClock,
  prefix: string,
): Record<"today" | "week", Record<string, unknown>> {
  const day = dayOf(
    rows.map((row) => ({
      row,
      id: String(row["id"]),
      lifecycle: "active",
      status: "open",
      inbox: false,
      priority: numberOrNull(row["priority"]),
      ...(typeof row["due_at"] === "number"
        ? { due_at: row["due_at"] }
        : { due_date: textOrNull(row["due_date"]) }),
      created_at: 0,
    })),
    clock,
  );
  const listed = (list: readonly { row: Row }[]) => {
    if (list.length === 0) return {};
    const more = list.length - SECTION_ROWS;
    return {
      routines: list.slice(0, SECTION_ROWS).map(({ row }) => ({
        ref: formatTaskRef(prefix, Number(row["ref"])),
        title: String(row["title"]),
        due: String(row["due_date"]),
        ...(typeof row["due_at"] === "number" ? { at: new Date(row["due_at"]).toISOString() } : {}),
      })),
      ...(more > 0 ? { routines_more: more } : {}),
    };
  };
  return { today: listed(day.today), week: listed(day.week) };
}

const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === "number" ? value : null);

/** Today's and the week's rows, each in its order. */
function daySections(rows: readonly Row[], clock: DayClock): Record<"today" | "week", Row[]> {
  const day = dayOf(
    rows.map((row) => ({
      row,
      id: String(row["id"]),
      lifecycle: String(row["lifecycle"]),
      status: String(row["status"]),
      inbox: row["inbox"] === 1,
      priority: numberOrNull(row["priority"]),
      due_date: textOrNull(row["due_date"]),
      due_at: numberOrNull(row["due_at"]),
      planned_for: textOrNull(row["planned_for"]),
      focus_on: textOrNull(row["focus_on"]),
      created_at: Number(row["created_at"]),
    })),
    clock,
  );
  return { today: day.today.map((t) => t.row), week: day.week.map((t) => t.row) };
}

/** Each node's folder `f` on a machine, its default one, with the node `o` that owns it. */
const FOLDERS = "main.folders f JOIN main.nodes o ON o.id = f.owner_id AND f.is_default = 1";

/** Whose a folder is, as a folder row names it: a task's, or else a project's. */
const OWNER_KIND = "CASE o.kind WHEN 'task' THEN 'task' ELSE 'project' END";

/** A folder's row (`FOLDERS`) as storage's `folderView` reads it. */
const FOLDER_ROW =
  `f.id, ${OWNER_KIND} AS owner_kind, f.owner_id, f.machine_id, f.path, f.created_at, ` +
  "f.deleted_at, f.created_seq, f.version, f.fv, f.fp";

/** A project's lifecycle: archived when it is archived itself. */
const LIFECYCLE = (project: string): string =>
  `CASE WHEN ${project}.archived_at IS NULL THEN 'active' ELSE 'archived' END AS lifecycle`;

/** The live folders on `$machine` of projects: `here`'s project folders. */
const PROJECT_FOLDERS_ON: Statement = {
  sql:
    `SELECT f.owner_id AS project, f.path AS path FROM ${FOLDERS} AND o.kind = 'project' ` +
    "WHERE f.machine_id = $machine AND f.deleted_at IS NULL",
  mode: "all",
};
/** The live folders on `$machine` of tasks that are not deleted. */
const TASK_FOLDERS_ON: Statement = {
  sql:
    `SELECT f.owner_id AS task, f.path AS path FROM ${FOLDERS} AND o.kind = 'task' ` +
    "WHERE f.machine_id = $machine AND f.deleted_at IS NULL AND o.deleted_at IS NULL",
  mode: "all",
};

/** The folders on `machine` that `here` compares with a working folder (here.ts). */
export async function readFoldersHere(
  reader: WorkerConnection,
  machine: string,
): Promise<FoldersHere> {
  const [projects, tasks] = await snapshot(reader, [PROJECT_FOLDERS_ON, TASK_FOLDERS_ON], {
    machine,
  });
  return { projects: projects as Row[], tasks: tasks as Row[] };
}

/** Task `t`'s own live folder on `$machine`: such a task works there, never in its project's. */
const OWN_FOLDER_HERE =
  "EXISTS (SELECT 1 FROM main.folders f WHERE f.owner_id = t.id AND f.is_default = 1 " +
  "AND f.machine_id = $machine AND f.deleted_at IS NULL)";

/**
 * The active tasks `here` names: those in `$tasks` (JSON), by their own folder, and those of the
 * projects in `$projects` that have no folder of their own here.
 */
const HERE_TASKS: Statement = {
  sql:
    `SELECT ${TASK_ROW}, ${UNDER}, ` +
    `CASE WHEN ${OWN_FOLDER_HERE} THEN 1 END AS x_own_here FROM ${TASKS} ` +
    "WHERE n.deleted_at IS NULL AND t.lifecycle = 'active' AND (t.id IN " +
    `(SELECT value FROM json_each($tasks)) OR ${PROJECT_ID} IN (SELECT value FROM ` +
    `json_each($projects)))`,
  mode: "all",
};

/** What `here` matched, as the reads take it: task IDs and project IDs. */
export interface HereIds {
  readonly machine: string;
  readonly tasks: readonly string[];
  readonly projects: readonly string[];
}

const hereParams = (ids: HereIds) => ({
  machine: ids.machine,
  tasks: JSON.stringify(ids.tasks),
  projects: JSON.stringify(ids.projects),
});

/** The active tasks of `ids`, with the space's facts: the candidates of a call with no task. */
export async function readHereTasks(
  reader: WorkerConnection,
  ids: HereIds,
): Promise<{ space: SpaceFacts; rows: Row[] }> {
  const [space, rows] = await snapshot(reader, [SPACE, HERE_TASKS], hereParams(ids));
  return { space: spaceFacts(space), rows: rows as Row[] };
}

/** A preference's row as a read returned it, for the registry. */
const storedOf = (row: unknown) => storedPreference(isPlain(row) ? row : undefined);

/**
 * The keys of `tasks.statuses` or `tasks.effort_scale` from its row (`value`, `schema_ver`), as the
 * registry reads them.
 */
export function keysOf(key: "tasks.statuses" | "tasks.effort_scale", row: unknown): string[] {
  const { value } = readPreference(key, storedOf(row));
  return Array.isArray(value)
    ? value.map((item: unknown) =>
        typeof item === "string" ? item : String((item as { key?: unknown }).key),
      )
    : [];
}

const EFFORT_SCALE: Statement = {
  sql: "SELECT value, schema_ver FROM preferences WHERE key = 'tasks.effort_scale'",
  mode: "get",
};

/** The space's effort levels, smallest first, each with its time and line when it has them. */
export async function readEffortLevels(reader: WorkerConnection): Promise<EffortLevel[]> {
  const [row] = await snapshot(reader, [EFFORT_SCALE]);
  return effortLevels(readPreference("tasks.effort_scale", storedOf(row)).value) ?? [];
}

/** The status keys and the effort keys a task of the space may take, in their order. */
export async function readTaskKeys(
  reader: WorkerConnection,
): Promise<{ status: string[]; effort: string[] }> {
  const [statuses, efforts] = await snapshot(reader, [STATUS_ORDER, EFFORT_SCALE]);
  return {
    status: keysOf("tasks.statuses", statuses),
    effort: keysOf("tasks.effort_scale", efforts),
  };
}

/** How many tasks hold each effort size, by state: the levels' sizes first, in their order. */
export async function readEffortHeld(
  reader: WorkerConnection,
): Promise<{ effort: string; active: number; finished: number; trash: number }[]> {
  const [scale, rows] = await snapshot(reader, [
    EFFORT_SCALE,
    { sql: EFFORT_HOLDERS_SQL, mode: "all" },
  ]);
  const order = keysOf("tasks.effort_scale", scale);
  const rank = (effort: string) => (order.includes(effort) ? order.indexOf(effort) : order.length);
  return (rows as Row[])
    .map((row) => ({
      effort: String(row["effort"]),
      active: Number(row["active"]),
      finished: Number(row["finished"]),
      trash: Number(row["trash"]),
    }))
    .sort((a, b) => rank(a.effort) - rank(b.effort));
}

/** space.status for a connection that is not bound. */
export async function readStatus(
  reader: WorkerConnection,
  options: {
    readonly clock: DayClock;
    readonly since: number;
    readonly include: readonly string[];
    /** Read the active tasks `here` matched, for `here`. */
    readonly here?: HereIds;
    /** The bound task's ID: its reference and notes for agents, for the session line. */
    readonly bound?: string;
  },
): Promise<{
  space: SpaceFacts;
  statuses: { status: string; count: number }[];
  new: number;
  sections: {
    name: string;
    tasks: Record<string, unknown>[];
    routines?: Record<string, unknown>[];
    routines_more?: number;
    total: number;
    more?: true;
    above?: number;
  }[];
  /** The task rows `here` asked for, each with `x_own_here`. */
  here: Row[];
  /** The bound task, when one was asked for and it exists. */
  bound: { ref: string; instructions: number } | undefined;
}> {
  const include = [...new Set(options.include)].filter(
    (name) => DAY_SECTIONS.has(name) || Object.hasOwn(SECTION_SQL, name),
  );
  const queried = include.filter((name) => !DAY_SECTIONS.has(name));
  const day = include.some((name) => DAY_SECTIONS.has(name));
  const { clock } = options;
  const results = await snapshot(
    reader,
    [
      SPACE,
      STATUS_ORDER,
      COUNTS,
      NEW,
      ...(options.bound === undefined ? [] : [BOUND]),
      ...(options.here === undefined ? [] : [HERE_TASKS]),
      ...(day ? [DAY_CANDIDATES] : []),
      ...(day ? [DAY_ROUTINES] : []),
      ...queried.map((name) => SECTION_SQL[name] as Statement),
    ],
    {
      last: weekLastDay(clock),
      // The week's last day ends less than 8 days from now, in any time zone.
      until: clock.now + 8 * 86_400_000,
      since: options.since,
      ...hereParams(options.here ?? { machine: "", tasks: [], projects: [] }),
      bound: options.bound ?? null,
    },
  );
  const [space, order, counts, fresh, ...rest] = results;
  const boundRow = options.bound === undefined ? undefined : rest.shift();
  const here = options.here === undefined ? [] : ((rest.shift() ?? []) as Row[]);
  const days = day ? daySections((rest.shift() ?? []) as Row[], clock) : undefined;
  const dayRoutineRows = day ? ((rest.shift() ?? []) as Row[]) : undefined;
  const found = new Map(queried.map((name, i) => [name, (rest[i] ?? []) as Row[]]));
  if (days !== undefined) found.set("today", days.today).set("week", days.week);
  const facts = spaceFacts(space);
  const dated =
    dayRoutineRows === undefined ? undefined : dayRoutines(dayRoutineRows, clock, facts.refPrefix);
  const byStatus = new Map(
    (counts as Row[]).map((row) => [String(row["status"]), Number(row["n"])] as const),
  );
  const keys = keysOf("tasks.statuses", order);
  for (const key of byStatus.keys()) if (!keys.includes(key)) keys.push(key);
  // A task appears once, in its first section.
  const shown = new Set<unknown>();
  const sections = include.map((name) => {
    // Today and the week are read whole; the other sections up to their statement's limit.
    const read = found.get(name) ?? [];
    const more = read.length > SECTION_READ && !DAY_SECTIONS.has(name);
    const all = more ? read.slice(0, SECTION_READ) : read;
    const rows = all.filter((row) => !shown.has(row["id"]));
    const kept = rows.slice(0, SECTION_ROWS);
    for (const row of kept) shown.add(row["id"]);
    const above = all.length - rows.length;
    return {
      name,
      tasks: kept.map((row) => taskRow(row, facts.refPrefix)),
      ...(name === "today" || name === "week" ? dated?.[name] : {}),
      total: rows.length,
      // The statement's own limit cut the section: its count is a lower bound.
      ...(more ? { more: true as const } : {}),
      ...(above === 0 ? {} : { above }),
    };
  });
  return {
    space: facts,
    statuses: keys.map((status) => ({ status, count: byStatus.get(status) ?? 0 })),
    new: Number((fresh as Row | null)?.["n"] ?? 0),
    sections,
    here,
    bound:
      isPlain(boundRow) && typeof boundRow["ref"] === "number"
        ? {
            ref: formatTaskRef(facts.refPrefix, boundRow["ref"]),
            instructions: Number(boundRow["instructions"] ?? 0),
          }
        : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// What a commit changed

/** A task's references come from its row; the first 50 a commit changed, in its order. */
/** The changes of a commit that belong to a task, as `c`, its task as `task_id`. */
const TASK_CHANGES =
  `(SELECT c.*, ${TASK_OF} AS task_id FROM main.changes c WHERE ${COUNTED} ` +
  `AND ${TASK_OF} IS NOT NULL)`;
const COMMIT_TASKS: Statement = {
  sql:
    `SELECT t.ref AS ref FROM (SELECT task_id, min(n) AS first FROM ${TASK_CHANGES} WHERE ` +
    `seq = $seq GROUP BY task_id) c JOIN main.tasks t ON t.id = c.task_id ${TASK_NODE} ` +
    "ORDER BY c.first LIMIT 50",
  mode: "all",
};
const COMMIT_TASK_COUNT: Statement = {
  sql: `SELECT count(DISTINCT task_id) AS n FROM ${TASK_CHANGES} WHERE seq = $seq`,
  mode: "get",
};

/**
 * The tasks commit `seq` changed, from history in one snapshot: the references of the first 50 in
 * the order it changed them, and how many there are.
 */
async function readCommitTasks(
  reader: WorkerConnection,
  seq: number,
): Promise<{ refs: string[]; count: number }> {
  const [space, rows, total] = await snapshot(reader, [SPACE, COMMIT_TASKS, COMMIT_TASK_COUNT], {
    seq,
  });
  const { refPrefix } = spaceFacts(space);
  return {
    refs: (rows as Row[]).map((row) => formatTaskRef(refPrefix, Number(row["ref"]))),
    count: Number((total as Row | null)?.["n"] ?? 0),
  };
}

/**
 * The change an undo of `$principal` would take back (storage's UNDO_TARGET_SQL, which the writer
 * reads too), with the kind of the first operation that changed a task.
 */
const UNDO_TARGET: Statement = {
  sql:
    "SELECT u.id AS id, u.seq AS seq, (SELECT json_extract(k.ops, '$[' || c.op || '].op') " +
    `FROM main.commits k JOIN ${TASK_CHANGES} c ON c.seq = k.seq WHERE k.seq = u.seq ` +
    `ORDER BY c.n LIMIT 1) AS change FROM (${UNDO_TARGET_SQL}) u`,
  mode: "get",
};

/** What an undo would take back now, when the actor `principal` has a change on its stack. */
export async function readUndoTarget(
  reader: WorkerConnection,
  principal: string,
): Promise<
  { commit: string; seq: number; change?: string; tasks: string[]; count: number } | undefined
> {
  const [row] = await snapshot(reader, [UNDO_TARGET], { principal });
  const found = row as Row | null;
  if (found === null || typeof found["id"] !== "string") return undefined;
  const seq = Number(found["seq"]);
  const tasks = await readCommitTasks(reader, seq);
  return {
    commit: found["id"],
    seq,
    ...(typeof found["change"] === "string" ? { change: found["change"] } : {}),
    tasks: tasks.refs,
    count: tasks.count,
  };
}

/**
 * The newest commit under writer scope `$scope` before `$seq` and after `$undone` was last applied
 * before it (appliedSql), with the first task it changed and the kind of the
 * operation that changed it (`commits.ops[op].op`).
 */
const SCRIPT_CHANGE: Statement = {
  sql:
    "SELECT k.at AS at, t.ref AS ref, json_extract(k.ops, '$[' || c.op || '].op') AS change " +
    `FROM main.commits k JOIN ${TASK_CHANGES} c ON c.seq = k.seq ` +
    `JOIN main.tasks t ON t.id = c.task_id ${TASK_NODE} WHERE k.scope_id = $scope AND k.seq < $seq ` +
    `AND k.seq > ${appliedSql("(SELECT seq FROM main.commits WHERE id = $undone)", "$seq")} ` +
    "ORDER BY k.seq DESC, c.n LIMIT 1",
  mode: "get",
};

/**
 * A change a script of the same person made after the change an undo took back was last applied:
 * the newest under the script's writer scope between then and the undo's own commit,
 * so a replay of the undo answers the same. Undefined when there is none.
 */
export async function readScriptChange(
  reader: WorkerConnection,
  query: { readonly scope: string; readonly undone: string; readonly seq: number },
): Promise<{ task: string; change: string; at: string } | undefined> {
  const [space, row] = await snapshot(reader, [SPACE, SCRIPT_CHANGE], { ...query });
  const found = row as Row | null;
  if (found === null || typeof found["change"] !== "string") return undefined;
  const { refPrefix } = spaceFacts(space);
  return {
    task: formatTaskRef(refPrefix, Number(found["ref"])),
    change: found["change"],
    at: iso(found["at"]),
  };
}

// ---------------------------------------------------------------------------------------------
// A task to launch (`launch.open`)

/** The task's own live folders, newest first: the task named as `MATCH` names it. */
const OWN_FOLDERS_OF_MATCH: Statement = {
  sql:
    `SELECT ${FOLDER_ROW}, m.name AS machine_name FROM ${FOLDERS} AND o.kind = 'task' ` +
    "JOIN main.machines m ON m.id = f.machine_id " +
    `WHERE f.deleted_at IS NULL AND f.owner_id = ${MATCH} ORDER BY f.created_seq DESC, f.id`,
  mode: "all",
};
/**
 * On a tree, the folders of the levels above task `task` (an SQL expression), nearest level first,
 * each level's newest first: the first on a machine is the one the task opens in there.
 */
export const foldersAbove = (task: string): string =>
  "(SELECT f.id, f.machine_id, f.owner_id, f.path, f.version, f.created_seq, up.depth FROM " +
  `${levelsAbove(task)} up JOIN main.folders f ON f.owner_id = up.id ` +
  "WHERE f.deleted_at IS NULL AND f.is_default = 1)";

/** On a tree, the nodes above task `task` (an SQL expression), with their distance from it. */
export const levelsAbove = (task: string): string =>
  "(WITH RECURSIVE up(id, depth) AS (SELECT a.parent_id, 1 FROM main.nodes a WHERE a.id = " +
  `${task} UNION ALL SELECT a.parent_id, up.depth + 1 FROM main.nodes a JOIN up ON a.id = up.id ` +
  "WHERE a.parent_id IS NOT NULL) SELECT id, depth FROM up)";

/** On a tree, the live folders of the levels above the task `MATCH` names, nearest first. */
const FOLDERS_ABOVE_MATCH: Statement = {
  sql:
    `SELECT ${FOLDER_ROW}, m.name AS machine_name FROM ${foldersAbove(MATCH)} a ` +
    "JOIN main.folders f ON f.id = a.id JOIN main.nodes o ON o.id = f.owner_id " +
    "JOIN main.machines m ON m.id = f.machine_id ORDER BY a.depth, f.created_seq DESC, f.id",
  mode: "all",
};

/** A project or the space as a launch reads it, with its folders and those of the levels above. */
const NODE_LAUNCH = {
  node:
    "SELECT n.id, n.kind, n.title, n.version, n.archived_at FROM main.nodes n " +
    "WHERE n.id = coalesce($id, (SELECT s.id FROM main.nodes s WHERE s.kind = 'space'))",
  own:
    `SELECT ${FOLDER_ROW}, m.name AS machine_name FROM ${FOLDERS} ` +
    "JOIN main.machines m ON m.id = f.machine_id WHERE f.owner_id = $node " +
    "AND f.deleted_at IS NULL ORDER BY f.created_seq DESC, f.id",
  above:
    `SELECT ${FOLDER_ROW}, m.name AS machine_name FROM ${foldersAbove("$node")} a ` +
    "JOIN main.folders f ON f.id = a.id JOIN main.nodes o ON o.id = f.owner_id " +
    "JOIN main.machines m ON m.id = f.machine_id ORDER BY a.depth, f.created_seq DESC, f.id",
} as const;

/**
 * What a run works on, as a launch reads it: a task by its reference or ID (`readLaunchTask`), a
 * project by its ID, or the space by `space` or its ID (`readLaunchNode`).
 */
export function readRunTarget(
  reader: WorkerConnection,
  key: string,
  machine: string,
  options: { readonly trash?: boolean } = {},
): Promise<LaunchTaskRead> {
  if (key === "space" || key.startsWith("sp_")) return readLaunchNode(reader, undefined, machine);
  if (key.startsWith("p_")) return readLaunchNode(reader, key, machine);
  return readLaunchTask(reader, key, machine, options);
}

/**
 * A project (`id`) or the space (none) as a launch reads it: its key (the project's ID or
 * "space"), title and version, and the folder it opens in: its own here, else the nearest above,
 * else none (the space's work folder).
 */
export async function readLaunchNode(
  reader: WorkerConnection,
  id: string | undefined,
  machine: string,
): Promise<LaunchTaskRead> {
  const [space, node] = await reader.transaction("deferred", [
    { sql: SPACE.sql, mode: "get", params: {} },
    { sql: NODE_LAUNCH.node, mode: "get", params: { id: id ?? null } },
  ]);
  const row = node as Row | null | undefined;
  if (row === null || row === undefined) throw notFound();
  const facts = spaceFacts(space);
  const at = String(row["id"]);
  const [own, above] = await reader.transaction("deferred", [
    { sql: NODE_LAUNCH.own, mode: "all", params: { node: at } },
    { sql: NODE_LAUNCH.above, mode: "all", params: { node: at } },
  ]);
  const isSpace = row["kind"] === "space";
  return {
    space: facts,
    id: at,
    ref: isSpace ? "space" : at,
    title: isSpace ? facts.name : text(row["title"]),
    version: Number(row["version"]),
    active: row["archived_at"] === null,
    folder: taskFolderOf(own as Row[], above as Row[], machine),
  };
}

/** What a launch reads about a task, in one snapshot: the task and the folder it opens in. */
export interface LaunchTaskRead {
  readonly space: SpaceFacts;
  readonly id: string;
  readonly ref: string;
  readonly title: string;
  readonly version: number;
  /** Not finished or archived. */
  readonly active: boolean;
  readonly folder: TaskFolder;
}

/**
 * Where a task opens on one machine (storage's `decideLaunchFolder`), as the launch, the digest and
 * the row read it: its own folder or its project's there, in stored form; the name of the machine
 * where one is; or none, when it uses the space's work folder.
 */
export type TaskFolder =
  | {
      readonly kind: "task" | "project";
      readonly path: string;
      /** The task's or the project's ID: whose folder it is. */
      readonly owner: string;
      /** On a tree, the title of the level above that it comes from. */
      readonly level?: string;
    }
  | { readonly kind: "other_machine"; readonly machine: string }
  | { readonly kind: "none" };

/** A folder of a level above a task, by the level's title. */
interface FolderHint {
  readonly path: string;
  readonly level: string;
}

/** A launch folder decided from the task's and its project's folder rows, read newest first. */
export function taskFolderOf(
  own: readonly Row[],
  project: readonly Row[],
  machine: string,
): TaskFolder {
  const ownRows = own.map(ownerFolder);
  const projectRows = project.map(ownerFolder);
  const names = new Map([...ownRows, ...projectRows].map((f) => [f.machine, f.machineName]));
  const owners = new Map([...own, ...project].map((r) => [text(r["id"]), text(r["owner_id"])]));
  const decided = decideLaunchFolder(ownRows, projectRows, machine, (id) => names.get(id));
  switch (decided.kind) {
    case "task":
    case "project":
      return {
        kind: decided.kind,
        path: decided.folder.path,
        owner: owners.get(decided.folder.id) ?? "",
      };
    case "other_machine":
      return { kind: "other_machine", machine: decided.machine.name };
    case "none":
      return { kind: "none" };
  }
}

/**
 * The questions the run `run` replies to, in the order it was queued with them, each as the agent
 * asked it: those that waited when it was queued (storage's `REPLIED_SQL`), also once answered.
 */
export async function readReplied(reader: WorkerConnection, run: string): Promise<string[]> {
  const [rows] = await snapshot(
    reader,
    [
      {
        sql:
          "SELECT COALESCE(json_extract(r.result, '$.text'), '') AS text FROM main.runs x, " +
          "json_each(x.spec, '$.replies') j JOIN main.runs r ON r.id = j.value WHERE x.id = $run " +
          "ORDER BY j.key",
        mode: "all",
      },
    ],
    { run },
  );
  return (rows as Row[]).map((row) => String(row["text"]));
}

/**
 * The task a launch names, as `readTask` resolves a reference: another space's prefix and a
 * deleted task are `not_found`, unless `trash` asks for one in the Trash (its runs). With it, the
 * folder it opens in on `machine`.
 */
export async function readLaunchTask(
  reader: WorkerConnection,
  ref: string,
  machine: string,
  options: { readonly trash?: boolean } = {},
): Promise<LaunchTaskRead> {
  const key = taskKey(ref);
  const params = { id: key.id, ref: key.ref, alias: key.alias, prefix: key.prefix, machine };
  const [space, row, own, project] = await snapshot(
    reader,
    [SPACE, TASK, OWN_FOLDERS_OF_MATCH, FOLDERS_ABOVE_MATCH],
    params,
  );
  const facts = spaceFacts(space);
  if (key.prefix !== null && key.prefix !== facts.refPrefix) throw notFound();
  const task = row as Row | null;
  if (task === null) return routineLaunch(reader, facts, params, machine);
  const removal = removalOf(task);
  if (removal !== undefined && (options.trash !== true || removal.undone)) throw notFound();
  return {
    space: facts,
    id: String(task["id"]),
    ref: formatTaskRef(facts.refPrefix, Number(task["ref"])),
    title: String(task["title"]),
    version: Number(task["version"]),
    active: task["lifecycle"] === "active",
    folder: taskFolderOf(own as Row[], project as Row[], machine),
  };
}

/** A tree's routine as a launch reads it, by the key's ID or reference. */
const ROUTINE_LAUNCH = {
  routine:
    "SELECT t.id, t.ref, t.lifecycle, n.title, n.parent_id, p.kind AS above, " +
    "max(n.version, t.version) AS version FROM main.tasks t JOIN main.nodes n ON n.id = t.id " +
    "JOIN main.nodes p ON p.id = n.parent_id WHERE n.kind = 'routine' AND n.deleted_at IS NULL " +
    "AND (t.id = $id OR t.ref = $ref)",
  folders:
    `SELECT ${FOLDER_ROW}, m.name AS machine_name FROM ${FOLDERS} ` +
    "JOIN main.machines m ON m.id = f.machine_id WHERE f.owner_id = $owner " +
    "AND f.deleted_at IS NULL ORDER BY f.created_seq DESC, f.id",
} as const;

/** A routine's launch read: its own folder, else its project's, as a task's. */
async function routineLaunch(
  reader: WorkerConnection,
  space: SpaceFacts,
  key: Readonly<Record<string, string | number | null>>,
  machine: string,
): Promise<LaunchTaskRead> {
  const routine = await reader.get(ROUTINE_LAUNCH.routine, {
    id: key["id"] ?? null,
    ref: key["ref"] ?? null,
  });
  if (routine === undefined) throw notFound();
  const id = String(routine["id"]);
  const own = await reader.all(ROUTINE_LAUNCH.folders, { owner: id });
  const project =
    routine["above"] === "project"
      ? await reader.all(ROUTINE_LAUNCH.folders, { owner: String(routine["parent_id"]) })
      : [];
  return {
    space,
    id,
    ref: formatTaskRef(space.refPrefix, Number(routine["ref"])),
    title: String(routine["title"]),
    version: Number(routine["version"]),
    active: routine["lifecycle"] === "active",
    folder: taskFolderOf(own, project, machine),
  };
}

// ---------------------------------------------------------------------------------------------
// Areas and projects

/**
 * Active tasks of a group, its projects' included for an area: those whose area or project
 * (`AREA_ID`, `PROJECT_ID`) is `owner`. Tombstoned tasks never count.
 */
const ACTIVE_IN = (group: string, owner: string): string =>
  `(SELECT count(*) FROM ${TASKS} WHERE ${group} = ${owner}.id AND t.lifecycle = 'active' ` +
  "AND n.deleted_at IS NULL)";

/** The areas `a`: the projects at the top of the space. */
const AREAS =
  "main.nodes a JOIN main.nodes s ON s.id = a.parent_id AND s.kind = 'space' " +
  "WHERE a.kind = 'project'";
/** The projects `p` inside another project, which they name as their area. */
const PROJECTS =
  "main.nodes p JOIN main.nodes up ON up.id = p.parent_id AND up.kind = 'project' " +
  "WHERE p.kind = 'project'";

const AREA_LIST: Statement = {
  sql:
    `SELECT a.id, a.title, ${LIFECYCLE("a")}, a.position, ` +
    `${ACTIVE_IN(AREA_ID, "a")} AS active FROM ${AREAS} ORDER BY a.position, a.id`,
  mode: "all",
};
const PROJECT_LIST: Statement = {
  sql:
    `SELECT p.id, p.title, ${LIFECYCLE("p")}, p.position, p.parent_id AS area_id, ` +
    `${ACTIVE_IN(PROJECT_ID, "p")} AS active FROM ${PROJECTS} ORDER BY p.position, p.id`,
  mode: "all",
};

/** The space's areas and projects that are not deleted, archived ones too, in the space's order. */
export async function readGroups(
  reader: WorkerConnection,
): Promise<{ space: SpaceFacts; areas: Row[]; projects: Row[] }> {
  const [space, areas, projects] = await snapshot(reader, [SPACE, AREA_LIST, PROJECT_LIST]);
  return { space: spaceFacts(space), areas: areas as Row[], projects: projects as Row[] };
}

/** One area or project as a name resolves against it (groups.ts). */
interface GroupName {
  readonly id: string;
  readonly title: string;
  /** A project's area. */
  readonly area: string | null;
  readonly archived?: boolean;
}

/** Every area and project. */
export interface GroupNames {
  readonly areas: readonly GroupName[];
  readonly projects: readonly GroupName[];
}

const AREA_NAMES: Statement = {
  sql: `SELECT a.id, a.title, ${LIFECYCLE("a")} FROM ${AREAS} ORDER BY a.position, a.id`,
  mode: "all",
};
const PROJECT_NAMES: Statement = {
  sql:
    `SELECT p.id, p.parent_id AS area_id, p.title, ${LIFECYCLE("p")} FROM ${PROJECTS} ` +
    "ORDER BY p.position, p.id",
  mode: "all",
};

const nameOf = (row: Row): GroupName => ({
  id: text(row["id"]),
  title: text(row["title"]),
  area: typeof row["area_id"] === "string" ? row["area_id"] : null,
  ...(row["lifecycle"] === "active" ? {} : { archived: true }),
});

/** The names a draft's area and project resolve against, in one snapshot. */
export async function readGroupNames(reader: WorkerConnection): Promise<GroupNames> {
  const [areas, projects] = await snapshot(reader, [AREA_NAMES, PROJECT_NAMES]);
  return { areas: (areas as Row[]).map(nameOf), projects: (projects as Row[]).map(nameOf) };
}

// ---------------------------------------------------------------------------------------------
// Folders (schema 0.5)

/** A live folder of an owner, with the name of the machine it is on. */
interface OwnerFolder extends FolderView {
  readonly machineName: string;
}

const ownerFolder = (row: Row): OwnerFolder => ({
  ...folderView(row),
  machineName: text(row["machine_name"]),
});

/** A live project's live folder on one machine. */
export interface ProjectFolderRow {
  readonly project: string;
  readonly name: string;
  readonly stored: string;
  readonly archived: boolean;
}

/** What binding a folder on this machine reads first (folders.ts in ops). */
export interface BindRead {
  readonly space: SpaceFacts;
  /** The owner's live folder on this machine. */
  readonly current: FolderView | undefined;
  /** Every live project's live folder on this machine, with the project's name. */
  readonly projects: readonly ProjectFolderRow[];
  /** A project's tasks' live folders on this machine, with each task's reference. */
  readonly tasks: readonly { id: string; ref: string; path: string }[];
}

const FOLDER_HERE: Statement = {
  sql:
    `SELECT ${FOLDER_ROW} FROM ${FOLDERS} WHERE ${OWNER_KIND} = $kind AND f.owner_id = $owner ` +
    "AND f.machine_id = $machine AND f.deleted_at IS NULL",
  mode: "get",
};
const PROJECT_FOLDERS_HERE: Statement = {
  sql:
    `SELECT f.owner_id AS project, o.title AS name, f.path AS path, ${LIFECYCLE("o")} ` +
    `FROM ${FOLDERS} AND o.kind = 'project' WHERE f.machine_id = $machine ` +
    "AND f.deleted_at IS NULL ORDER BY f.created_seq, f.id",
  mode: "all",
};
/** The folders here of the tasks in project `$owner`, those in the Trash too. */
const TASK_FOLDERS_HERE: Statement = {
  sql:
    `SELECT t.id AS id, t.ref AS ref, f.path AS path FROM ${TASKS} JOIN main.folders f ` +
    "ON f.owner_id = t.id AND f.is_default = 1 WHERE f.machine_id = $machine " +
    `AND f.deleted_at IS NULL AND ${PROJECT_ID} = $owner ORDER BY t.ref`,
  mode: "all",
};

const projectFolderRow = (r: Row): ProjectFolderRow => ({
  project: text(r["project"]),
  name: text(r["name"]),
  stored: text(r["path"]),
  archived: r["lifecycle"] === "archived",
});

/** Every live project's live folder on `machine`, oldest first. */
export async function readProjectFolders(
  reader: WorkerConnection,
  machine: string,
): Promise<ProjectFolderRow[]> {
  const [rows] = await snapshot(reader, [PROJECT_FOLDERS_HERE], { machine });
  return (rows as Row[]).map(projectFolderRow);
}

const PROJECT_FOLDERS_ALL: Statement = {
  sql:
    "SELECT f.machine_id AS machine, m.name AS machine_name, f.path AS path " +
    `FROM ${FOLDERS} AND o.kind = 'project' JOIN main.machines m ON m.id = f.machine_id ` +
    "WHERE f.owner_id = $project AND f.deleted_at IS NULL ORDER BY m.name, f.id",
  mode: "all",
};

/** A live project's live folders on every machine, with each machine's name. */
export async function readProjectFolderAll(
  reader: WorkerConnection,
  project: string,
): Promise<{ machine: string; machineName: string; stored: string }[]> {
  const [rows] = await snapshot(reader, [PROJECT_FOLDERS_ALL], { project });
  return (rows as Row[]).map((r) => ({
    machine: text(r["machine"]),
    machineName: text(r["machine_name"]),
    stored: text(r["path"]),
  }));
}

/** One snapshot of what a folder's bind on `machine` checks (BindRead). */
export async function readBind(
  reader: WorkerConnection,
  owner: { kind: "project" | "task"; id: string },
  machine: string,
): Promise<BindRead> {
  const [space, current, projects, tasks] = await snapshot(
    reader,
    [SPACE, FOLDER_HERE, PROJECT_FOLDERS_HERE, TASK_FOLDERS_HERE],
    { kind: owner.kind, owner: owner.id, machine },
  );
  const facts = spaceFacts(space);
  return {
    space: facts,
    current: current === null || current === undefined ? undefined : folderView(current as Row),
    projects: (projects as Row[]).map(projectFolderRow),
    tasks:
      owner.kind === "project"
        ? (tasks as Row[]).map((r) => ({
            id: text(r["id"]),
            ref: formatTaskRef(facts.refPrefix, Number(r["ref"])),
            path: text(r["path"]),
          }))
        : [],
  };
}

/** A live folder on this machine with its owner, as a move's answer names it. */
interface FolderHere {
  readonly kind: "project" | "task";
  readonly owner: string;
  /** A project's name, or a task's reference. */
  readonly label: string;
  readonly path: string;
}

/** What a folder change on this machine reads first: the owner's folder and every live one here. */
export interface MoveRead {
  readonly current: string | undefined;
  /** The owner's ID, when it has a folder here. */
  readonly owner: string | undefined;
  readonly here: readonly FolderHere[];
}

const FOLDERS_ON: Statement = {
  sql:
    `SELECT ${OWNER_KIND} AS kind, f.owner_id AS owner, f.path AS path, ` +
    "CASE o.kind WHEN 'project' THEN o.title END AS name, t.ref AS ref " +
    `FROM ${FOLDERS} LEFT JOIN main.tasks t ON o.kind = 'task' AND t.id = f.owner_id ` +
    "WHERE f.machine_id = $machine AND f.deleted_at IS NULL ORDER BY f.id",
  mode: "all",
};
const TASK_FOLDER_HERE_OF_MATCH: Statement = {
  sql:
    `SELECT f.owner_id, f.path FROM ${FOLDERS} AND o.kind = 'task' ` +
    `WHERE f.machine_id = $machine AND f.deleted_at IS NULL AND f.owner_id = ${MATCH}`,
  mode: "get",
};
const PROJECT_FOLDER_HERE: Statement = {
  sql:
    `SELECT f.owner_id, f.path FROM ${FOLDERS} AND o.kind <> 'task' ` +
    "WHERE f.owner_id = $owner AND f.machine_id = $machine AND f.deleted_at IS NULL",
  mode: "get",
};

/**
 * One snapshot of what a folder change on `machine` reads: the owner's folder there (a project by
 * ID, a task by reference or ID) and every live folder there.
 */
export async function readMove(
  reader: WorkerConnection,
  owner: { readonly kind: "project" | "task"; readonly id: string },
  machine: string,
): Promise<MoveRead> {
  const key = taskKey(owner.id);
  const [space, current, here] = await snapshot(
    reader,
    [SPACE, owner.kind === "task" ? TASK_FOLDER_HERE_OF_MATCH : PROJECT_FOLDER_HERE, FOLDERS_ON],
    { owner: owner.id, machine, id: key.id, ref: key.ref, alias: key.alias },
  );
  const facts = spaceFacts(space);
  const found = current as Row | null | undefined;
  const path = found?.["path"];
  const id = found?.["owner_id"];
  return {
    current: typeof path === "string" ? path : undefined,
    owner: typeof id === "string" ? id : undefined,
    here: (here as Row[]).map((r) => ({
      kind: r["kind"] === "task" ? "task" : "project",
      owner: text(r["owner"]),
      label:
        r["kind"] === "task" ? formatTaskRef(facts.refPrefix, Number(r["ref"])) : text(r["name"]),
      path: text(r["path"]),
    })),
  };
}

/** Where a new task lands, as a duplicate check compares it (similar.ts). */
export interface Destination {
  /** The project a task sits in directly, whatever level it is at: none at the top. */
  readonly project: string | null;
  readonly inbox: boolean;
}

/** The newest active tasks a duplicate check reads per call: enough for any one group. */
export const SIBLING_LIMIT = 2000;

/** An active task as a duplicate check sees it: its reference, title and group. */
export interface Sibling {
  readonly ref: string;
  readonly title: string;
  readonly destination: Destination;
}

// ---------------------------------------------------------------------------------------------
// Preferences

/** Every preferences row: unknown keys are skipped by the readers, never dropped from the table. */
export const PREFERENCE_ROWS = "SELECT key, value, schema_ver FROM preferences";

/** Every space preference and flag the registry declares, in its order, from the stored rows. */
export function spacePreferencesOf(rows: readonly Row[]): PreferenceRead[] {
  const byKey = new Map<string, Row>();
  for (const row of rows) if (typeof row["key"] === "string") byKey.set(row["key"], row);
  return PREFERENCES.filter((spec) => spec.scope === "space").map((spec) =>
    preferenceValue(spec, storedPreference(byKey.get(spec.key))),
  );
}

/**
 * Every space preference as the registry reads it (`spacePreferencesOf`: the value when it fits
 * its shape, else the default), with the space's facts, in one snapshot: the `preferences` tool.
 */
export async function readSpacePreferences(
  reader: WorkerConnection,
): Promise<{ space: SpaceFacts; reads: Map<string, PreferenceRead> }> {
  const [space, rows] = await snapshot(reader, [SPACE, { sql: PREFERENCE_ROWS, mode: "all" }]);
  return {
    space: spaceFacts(space),
    reads: new Map(spacePreferencesOf(rows as Row[]).map((read) => [read.key, read])),
  };
}

// ---------------------------------------------------------------------------------------------
// Receipts

/**
 * A request's receipt in a writer scope: `receipt.get`, a read like any other, so through the
 * reader. It works on a read-only space too, whose receipts came with it from its backup.
 * The writer's own lookup (receipts.ts) is the same query.
 */
export async function readReceipt(
  reader: WorkerConnection,
  lookup: ReceiptLookup,
): Promise<Receipt | undefined> {
  const [row] = (await reader.transaction("deferred", [
    {
      sql: RECEIPT_SQL,
      mode: "get" as const,
      params: { scope: lookup.scope_id, request: lookup.request_id },
    },
  ])) as (Row | null)[];
  return row === undefined || row === null ? undefined : decodeReceipt(row);
}

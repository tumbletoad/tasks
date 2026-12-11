// A routine as the service reads and answers it, on a tree space: one task that comes back on a
// schedule, its open time and its entries, read from the tree's own tables.
// An agent reads its schedule in English words (contracts' repeat.ts); the page says it in its own.
import { AppError } from "@ttasks/contracts";
import { UNDER_PATH } from "@ttasks/storage";
import { byOf as changedBy, way, type Face } from "./errors.ts";
import { placedIn } from "./files.ts";
import { filesOf, NOTE_FILES } from "./node-notes.ts";
import { repeatWords } from "@ttasks/contracts/repeat";
import { OPEN_RUN_STATES, routineChoiceOf, type RoutineChoice } from "@ttasks/contracts/runs";
import { parseRule } from "@ttasks/contracts/schedule";
import {
  formatTaskRef,
  parseTaskRef,
  treeQuestionWaits,
  type Row,
  type WorkerConnection,
} from "@ttasks/storage";

/** At most this many of a routine's entries come with it, newest first (contracts' ROUTINE_ENTRIES). */
const ENTRIES = 10;

/** A routine's columns, from the tree's own tables: `main.tasks`, as a served reader names them. */
const COLUMNS =
  "n.id, n.title, n.brief, n.description, n.parent_id, n.position, n.deleted_at, t.ref, " +
  "t.lifecycle, t.completed_at, t.priority, max(n.version, t.version, r.version) AS version, r.rule, r.start, " +
  "r.tz, r.due_date, r.due_at, r.paused, r.instance, r.instruction, r.choice, r.role, " +
  "(SELECT count(*) FROM occurrences o " +
  "WHERE o.routine_id = n.id AND o.deleted_at IS NULL) AS entries";
const FROM =
  "FROM nodes n JOIN main.tasks t ON t.id = n.id JOIN routines r ON r.id = n.id " +
  "WHERE n.kind = 'routine'";

/** The newest live entry of routine `n`, as JSON: the one written last, as the history's first. */
const LAST =
  "(SELECT json_object('state', o.state, 'due_date', o.due_date, 'due_at', o.due_at, 'at', o.at) " +
  "FROM occurrences o WHERE o.routine_id = n.id AND o.deleted_at IS NULL " +
  "ORDER BY o.created_seq DESC, o.id DESC LIMIT 1) AS last";

/**
 * The latest run of routine `n`, for its open time or not (`own`), as JSON: one still working, or
 * one that ended and that no entry has settled since (a done, or the person's Skip or Done). And
 * whether a question waits for the person by the writer's rule: what its line says of it, Today
 * and Refresh. "Since" is by commit, not by clock: the service's claim skips the time before and
 * queues the next time's run in one commit, and that skip settles only the runs before it.
 */
const RUN =
  "(SELECT json_object('state', u.state, 'reason', u.reason, 'ended_at', u.ended_at, " +
  "'own', json_extract(u.spec, '$.due_at') IS r.due_at) FROM main.runs u WHERE u.node_id = n.id " +
  `AND (u.state IN (${OPEN_RUN_STATES.map((s) => `'${s}'`).join(", ")}) OR u.created_seq >= ` +
  "coalesce((SELECT max(o.created_seq) FROM occurrences o WHERE o.routine_id = n.id " +
  "AND o.deleted_at IS NULL), 0)) ORDER BY u.queued_at DESC, u.attempt DESC LIMIT 1) AS run, " +
  `CASE WHEN ${treeQuestionWaits("main.")} THEN 1 ELSE 0 END AS asks`;

const SQL = {
  byId: `SELECT ${COLUMNS} ${FROM} AND n.id = $id`,
  byRef: `SELECT ${COLUMNS} ${FROM} AND t.ref = $ref`,
  prefix: "SELECT ref_prefix FROM space WHERE one = 1",
  /** A routine's thread, newest first: its notes and its log, as a task's. */
  thread:
    "SELECT e.ordinal, e.kind, e.for_agents, e.body, e.created_at, a.kind AS by_kind, " +
    `a.label AS by_label, ${NOTE_FILES} AS files FROM main.notes e ` +
    "JOIN actors a ON a.id = e.author_id " +
    "WHERE e.owner_id = $id AND e.deleted_at IS NULL ORDER BY e.ordinal DESC",
  /** A routine's newest done, and when the run that did it began: none for the person's. */
  report:
    "SELECT o.at, o.note, u.started_at FROM occurrences o LEFT JOIN main.runs u ON u.id = o.run_id " +
    "WHERE o.routine_id = $id AND o.deleted_at IS NULL AND o.state = 'done' " +
    "ORDER BY o.created_seq DESC, o.id DESC LIMIT 1",
  /** When the routine's first run other than `$run` began, or was queued if it never began. */
  tried:
    "SELECT min(coalesce(started_at, queued_at)) AS at FROM main.runs WHERE node_id = $id AND id <> $run",
  entries:
    "SELECT o.due_date, o.due_at, o.state, o.at, o.why, o.note, a.kind AS by_kind, " +
    "a.label AS by_label FROM occurrences o JOIN actors a ON a.id = o.actor_id " +
    "WHERE o.routine_id = $id AND o.deleted_at IS NULL ORDER BY o.created_seq DESC, o.id DESC LIMIT $n",
} as const;

/** Every routine out of the Trash, finished ones too (Completed lists them), as the snapshot sends it. */
export const LIVE_ROUTINES = `SELECT ${COLUMNS}, ${LAST}, ${RUN} ${FROM} AND n.deleted_at IS NULL ORDER BY n.position, n.id`;

/**
 * The routines a batch's commits changed, also those gone to the Trash or finished, and those whose
 * runs moved: a run's own change names no node.
 */
export const ROUTINE_ROWS =
  `SELECT ${COLUMNS}, ${LAST}, ${RUN} ${FROM} AND (n.id IN (SELECT c.node_id FROM main.changes c ` +
  "WHERE c.seq > $after AND c.seq <= $upto) OR n.id IN (SELECT u.node_id " +
  "FROM main.runs u JOIN main.changes c ON c.entity = 'runs' AND c.entity_id = u.id " +
  "WHERE c.seq > $after AND c.seq <= $upto))";

const iso = (ms: number): string => new Date(ms).toISOString();

const time = (date: unknown, at: unknown): { date: string; at?: string } => ({
  date: String(date),
  ...(typeof at === "number" ? { at: iso(at) } : {}),
});

/** A routine's schedule in words, from its stored rule. */
function wordsOf(rule: unknown): string {
  const parsed = parseRule(String(rule));
  return parsed === undefined ? String(rule) : repeatWords(parsed);
}

const stateOf = (row: Row): "active" | "paused" | "finished" =>
  row["lifecycle"] !== "active" ? "finished" : row["paused"] === 1 ? "paused" : "active";

/** A routine's row by its reference (`M-21`) or ID, in or out of the Trash; undefined for none. */
export async function readRoutine(
  reader: WorkerConnection,
  key: string,
): Promise<{ row: Row; prefix: string } | undefined> {
  const [prefixRow, byId] = await reader.transaction("deferred", [
    { sql: SQL.prefix, mode: "get" },
    { sql: SQL.byId, mode: "get", params: { id: key } },
  ]);
  const prefix = String((prefixRow as Row | undefined)?.["ref_prefix"]);
  if (byId !== undefined && byId !== null) return { row: byId as Row, prefix };
  const ref = parseTaskRef(key);
  if (ref === undefined || ref.prefix !== prefix) return undefined;
  const byRef = await reader.get(SQL.byRef, { ref: ref.ref });
  return byRef === undefined ? undefined : { row: byRef, prefix };
}

/** The refusal of a key that names no routine. */
export const noRoutine = (key: string): AppError =>
  new AppError({
    code: "not_found",
    message: `The space has no routine ${key}.`,
    hint: "Name a routine by its reference, such as M-21.",
    data: { field: "routine" },
  });

/** A routine as an answer shows it (contracts' Routine). */
export async function routineView(
  reader: WorkerConnection,
  row: Row,
  prefix: string,
): Promise<Record<string, unknown>> {
  const [last] = await entriesOf(reader, String(row["id"]), 1);
  const model = routineChoiceOf(row["choice"])?.model;
  return {
    id: String(row["id"]),
    ref: formatTaskRef(prefix, Number(row["ref"])),
    title: String(row["title"]),
    repeat: wordsOf(row["rule"]),
    rule: String(row["rule"]),
    tz: String(row["tz"]),
    by: typeof row["instance"] === "string" ? row["instance"] : "you",
    ...(model === undefined ? {} : { model }),
    state: stateOf(row),
    next: time(row["due_date"], row["due_at"]),
    entries: Number(row["entries"]),
    ...(last === undefined ? {} : { last }),
  };
}

/** Who wrote an entry: the person, or the agent by its label, which a session's already starts with. */
function byOf(e: Row): string {
  if (e["by_kind"] === "human") return "user";
  const label = String(e["by_label"]);
  return label.startsWith("agent:") ? label : `agent:${label}`;
}

/** A routine's newest entries, newest first (contracts' RoutineEntry). */
async function entriesOf(
  reader: WorkerConnection,
  id: string,
  n = ENTRIES,
): Promise<Record<string, unknown>[]> {
  const rows = await reader.all(SQL.entries, { id, n });
  return rows.map((e) => ({
    ...(e["due_date"] === null ? {} : { due: time(e["due_date"], e["due_at"]) }),
    state: String(e["state"]),
    at: iso(Number(e["at"])),
    by: byOf(e),
    ...(typeof e["why"] === "string" ? { why: e["why"] } : {}),
    ...(typeof e["note"] === "string" ? { note: e["note"] } : {}),
  }));
}

/** Where run `run` of routine `id` takes up: after the last finished run, or none finished yet. */
export type RoutineSince =
  | {
      readonly kind: "report";
      /** When the last finished run began (the person's check-off: when they made it). */
      readonly began: number;
      readonly at: number;
      readonly note?: string;
    }
  | {
      readonly kind: "none";
      /** When the first run that was tried began; undefined when this run is the first. */
      readonly tried?: number;
    };

/**
 * Where a run of routine `id` takes up. What came in while the last finished run read its sources
 * belongs to the next period, so that period begins when that run began, not at its report.
 */
export async function routineSince(
  reader: WorkerConnection,
  id: string,
  run: string,
): Promise<RoutineSince> {
  const row = await reader.get(SQL.report, { id });
  if (row !== undefined) {
    const note = row["note"];
    const at = Number(row["at"]);
    return {
      kind: "report",
      began: typeof row["started_at"] === "number" ? row["started_at"] : at,
      at,
      ...(typeof note === "string" && note.trim() !== "" ? { note } : {}),
    };
  }
  const tried = (await reader.get(SQL.tried, { id, run }))?.["at"];
  return { kind: "none", ...(typeof tried === "number" ? { tried } : {}) };
}

/** Resuming a routine is the person's alone: the operation refuses everyone else. */
export const RESUMED_BY_PERSON = "Only the person resumes it, with Resume in the app.";

/** What get_task says of a routine, and what an agent may do with it. */
export async function routineGet(
  reader: WorkerConnection,
  row: Row,
  prefix: string,
  asOf: string,
  sections: readonly string[] = [],
  /** An agent instance's label by its key, as machine.toml names it. */
  labelOf: (key: string) => string | undefined = () => undefined,
  /** A command line's text call reads the next calls as commands; every other reader as tools. */
  face: Face = "mcp",
): Promise<Record<string, unknown>> {
  const routine = await routineView(reader, row, prefix);
  const ref = String(routine["ref"]);
  const next = routine["next"] as { date: string; at?: string };
  const state = routine["state"];
  const when = next.at ?? next.date;
  const key = String(routine["by"]);
  const agents = key !== "you";
  const by = agents ? (labelOf(key) ?? key) : key;
  const finish =
    `${typeof face === "object" ? `Run ${String(way(face, "task.finish", ref))}` : "Call complete_task"} when its work is done, also when there was nothing to do; it ` +
    `marks this time, never the routine, and takes no follow-ups: add them with ${typeof face === "object" ? String(way(face, "task.add", "<title>")) : "add_tasks"} first. ` +
    "Only the person changes, pauses or finishes it.";
  const say =
    state === "finished"
      ? `A routine, finished for good: ${String(routine["repeat"])}, by ${by}.`
      : state === "paused" && agents
        ? // A paused agent's routine still runs when the person starts it: the space's Refresh
          // is made so, and runs on its schedule only once the person resumes it.
          `A routine, paused, by ${by}: it runs only when the person starts a run, until they press Resume. Its schedule then: ${String(routine["repeat"])}. ${finish}`
        : state === "paused"
          ? `A routine, paused: ${String(routine["repeat"])}, by ${by}. ${RESUMED_BY_PERSON}`
          : agents
            ? `A routine: ${String(routine["repeat"])}, by ${by}. This time is due ${when}. ${finish}`
            : `A routine: ${String(routine["repeat"])}, by you. This time is due ${when}. ` +
              "Checking it off is the person's, in the app; it never finishes the routine. " +
              (typeof face === "object"
                ? `${String(way(face, "task.update", `${ref} --repeat <rule>`))} changes its schedule, and ${String(way(face, "task.update", `${ref} --repeat=`))} pauses it.`
                : 'update_task with repeat changes its schedule, and repeat "" pauses it.');
  const brief = String(row["brief"]);
  const description = String(row["description"]);
  // A routine's notes are few and say how it is done: a read with no sections has them.
  const asked = sections.length === 0 ? ["instructions", "notes"] : sections;
  return {
    view: "routine",
    as_of: asOf,
    say,
    routine: {
      ...routine,
      ...(brief === "" ? {} : { brief }),
      ...(description === "" ? {} : { description }),
      ...(typeof row["instruction"] === "string" ? { words: row["instruction"] } : {}),
    },
    history: await entriesOf(reader, String(row["id"])),
    sections: await sectionsOf(reader, String(row["id"]), description, asked),
  };
}

/** The kinds of a thread's entries that are no log entry. */
const NOTE_KINDS = new Set(["note", "learning"]);

/**
 * The sections of a task that a routine has: the person's notes to agents, the other notes, the
 * log and the description, so what was written on a task before it became a routine is read on it.
 */
async function sectionsOf(
  reader: WorkerConnection,
  id: string,
  description: string,
  asked: readonly string[],
): Promise<Record<string, unknown>> {
  const rows = await reader.all(SQL.thread, { id });

  const note = (e: Row) => ({
    ref: `n${String(e["ordinal"])}`,
    author: byOf(e),
    for_agents: e["for_agents"] === 1,
    at: iso(Number(e["created_at"])),
    text: String(e["body"]),
    ...filesOf(e["files"]),
  });
  const notes = rows.filter((e) => e["kind"] === "note");
  const out: Record<string, unknown> = {};
  if (asked.includes("instructions")) {
    out["instructions"] = notes.filter((e) => e["for_agents"] === 1).map(note);
  }
  if (asked.includes("notes")) out["notes"] = notes.filter((e) => e["for_agents"] !== 1).map(note);
  if (asked.includes("log")) {
    out["log"] = rows
      .filter((e) => !NOTE_KINDS.has(String(e["kind"])))
      .map((e) => ({
        ref: `l${String(e["ordinal"])}`,
        kind: String(e["kind"]),
        author: byOf(e),
        at: iso(Number(e["created_at"])),
        text: String(e["body"]),
      }));
  }
  if (asked.includes("description") && description !== "") {
    out["description"] = description;
    const files = await placedIn(reader, description);
    if (files !== undefined) out["description_files"] = files;
  }
  return out;
}

/** A routine as the feed sends it: the page's row of it, with its newest entry. */
export function compactRoutine(
  row: Row,
  prefix: string,
): Record<string, string | number | boolean | RoutineChoice> {
  const last =
    typeof row["last"] === "string" ? (JSON.parse(row["last"]) as Record<string, unknown>) : {};
  const out: Record<string, string | number | boolean | RoutineChoice> = {
    id: String(row["id"]),
    ref: formatTaskRef(prefix, Number(row["ref"])),
    kind: "routine",
    title: String(row["title"]),
    parent: String(row["parent_id"]),
    position: String(row["position"]),
    priority: Number(row["priority"]),
    lifecycle: String(row["lifecycle"]),
    rule: String(row["rule"]),
    start: String(row["start"]),
    tz: String(row["tz"]),
    due_date: String(row["due_date"]),
    paused: row["paused"] === 1,
    by: typeof row["instance"] === "string" ? row["instance"] : "you",
    entries: Number(row["entries"]),
    version: Number(row["version"]),
  };
  if (typeof row["due_at"] === "number") out["due_at"] = row["due_at"];
  if (typeof row["deleted_at"] === "number") out["deleted_at"] = row["deleted_at"];
  if (typeof row["completed_at"] === "number") out["completed_at"] = row["completed_at"];
  if (typeof row["brief"] === "string" && row["brief"] !== "") out["brief"] = row["brief"];
  if (typeof row["instruction"] === "string") out["words"] = row["instruction"];
  const choice = routineChoiceOf(row["choice"]);
  if (choice !== undefined) out["choice"] = choice;
  if (row["role"] === "refresh") out["role"] = "refresh";
  if (typeof last["state"] === "string") {
    out["last_state"] = last["state"];
    out["last_at"] = Number(last["at"]);
    if (typeof last["due_date"] === "string") out["last_due"] = last["due_date"];
  }
  if (row["asks"] === 1) out["asks"] = true;
  const run =
    typeof row["run"] === "string" ? (JSON.parse(row["run"]) as Record<string, unknown>) : {};
  if (typeof run["state"] === "string") {
    out["run_state"] = run["state"];
    if (typeof run["reason"] === "string") out["run_reason"] = run["reason"];
    if (typeof run["ended_at"] === "number") out["run_ended"] = run["ended_at"];
    if (run["own"] !== 1) out["run_extra"] = true;
  }
  return out;
}

/**
 * The routines in the Trash, newest change first: those someone moved there, not one whose making
 * was undone. Where each was is named as a task's: its project's path.
 */
const TRASHED =
  "SELECT n.id, t.ref, n.title, r.rule, max(n.version, t.version, r.version) AS version, " +
  `${UNDER_PATH("n.parent_id")} AS under, ` +
  "c.id AS change, c.at, c.reason, c.origin, x.kind AS by_kind, x.label AS by_label, " +
  "count(*) OVER (PARTITION BY c.seq) AS count FROM nodes n JOIN main.tasks t ON t.id = n.id " +
  "JOIN routines r ON r.id = n.id JOIN main.commits c ON c.seq = json_extract(n.fp, '$.deleted') " +
  "LEFT JOIN actors x ON x.id = c.author_id WHERE n.kind = 'routine' AND n.deleted_at IS NOT NULL " +
  "AND c.undo_of IS NOT n.created_seq ORDER BY c.seq DESC, t.ref";

/**
 * What finds a routine in the Trash: every word in its title, or its reference's number, typed
 * with this space's prefix or none.
 */
export interface TrashFind {
  readonly words: readonly string[];
  readonly ref?: number | undefined;
  readonly prefix?: string | undefined;
}

/** The routines in the Trash that `find` finds, as task.trash answers them (contracts' TrashRoutine). */
export async function trashedRoutines(
  reader: WorkerConnection,
  find: TrashFind,
): Promise<Record<string, unknown>[]> {
  const [prefixRow, rows] = await reader.transaction("deferred", [
    { sql: SQL.prefix, mode: "get" },
    { sql: TRASHED, mode: "all" },
  ]);
  const prefix = String((prefixRow as Row | undefined)?.["ref_prefix"]);
  const ref = find.prefix === undefined || find.prefix === prefix.toUpperCase() ? find.ref : -1;
  const found = (rows as Row[]).filter((row) => {
    const title = String(row["title"]).toLowerCase();
    const named = find.words.length > 0 && find.words.every((w) => title.includes(w));
    const nothing = find.words.length === 0 && find.ref === undefined;
    return nothing || named || Number(row["ref"]) === ref;
  });
  return found.map((row) => ({
    id: String(row["id"]),
    ref: formatTaskRef(prefix, Number(row["ref"])),
    title: String(row["title"]),
    repeat: wordsOf(row["rule"]),
    version: Number(row["version"]),
    ...(typeof row["under"] === "string" ? { under: row["under"] } : {}),
    removed: {
      id: String(row["change"]),
      at: iso(Number(row["at"])),
      by: changedBy({
        kind: String(row["by_kind"]),
        label: String(row["by_label"]),
        origin: String(row["origin"]),
      }),
      ...(typeof row["reason"] === "string" && row["reason"] !== ""
        ? { reason: row["reason"] }
        : {}),
      count: Number(row["count"]),
    },
  }));
}

/** Routines `ids` as a search names them beside its tasks, in the order given. */
export async function routinesListed(
  reader: WorkerConnection,
  ids: readonly string[],
): Promise<Record<string, unknown>[]> {
  const [prefixRow, rows] = await reader.transaction("deferred", [
    { sql: SQL.prefix, mode: "get" },
    {
      sql: `SELECT ${COLUMNS} ${FROM} AND n.id IN (SELECT value FROM json_each($ids))`,
      mode: "all",
      params: { ids: JSON.stringify(ids) },
    },
  ]);
  const prefix = String((prefixRow as Row | undefined)?.["ref_prefix"]);
  const byId = new Map((rows as Row[]).map((row) => [String(row["id"]), row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined
      ? []
      : [
          {
            ref: formatTaskRef(prefix, Number(row["ref"])),
            title: String(row["title"]),
            repeat: wordsOf(row["rule"]),
            state: stateOf(row),
            next: String(row["due_date"]),
          },
        ];
  });
}

/** A task's ID by its reference or ID, of any kind, in or out of the Trash; undefined for none. */
export async function readTaskId(
  reader: WorkerConnection,
  key: string,
): Promise<string | undefined> {
  const [prefixRow, byId] = await reader.transaction("deferred", [
    { sql: SQL.prefix, mode: "get" },
    { sql: "SELECT id FROM main.tasks WHERE id = $id", mode: "get", params: { id: key } },
  ]);
  if (byId !== undefined && byId !== null) return String((byId as Row)["id"]);
  const ref = parseTaskRef(key);
  if (ref === undefined || ref.prefix !== String((prefixRow as Row | undefined)?.["ref_prefix"])) {
    return undefined;
  }
  const row = await reader.get("SELECT id FROM main.tasks WHERE ref = $ref", { ref: ref.ref });
  return row === undefined ? undefined : String(row["id"]);
}

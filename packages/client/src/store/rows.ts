// The rows the live store holds and the feed's messages as a page or an app reads them
// (the service's forms are packages/service/src/http/feed.ts and ws.ts). Everything that arrives
// over the socket is checked by its shape here, once, before the store sees it: a message or row
// that does not read is no message or row. The page's own messages, the Agent Monitor's view and
// this machine's settings, are read in packages/web/src/store/messages.ts.
//
// Rows are the service's compact rows: a field that is null in the space is absent.
import {
  DEFAULT_STATUSES,
  EFFORT_LEVELS,
  effortLevels,
  type EffortLevel,
} from "@ttasks/contracts/preferences";
import {
  FINAL_RUN_STATES,
  lastUsed,
  ROUTINE_RETRIED,
  type Instance,
  type LastUsed,
  type RoutineChoice,
} from "@ttasks/contracts/runs";

export interface TaskRow {
  readonly id: string;
  readonly ref: string;
  readonly title: string;
  readonly brief?: string;
  readonly status: string;
  readonly inbox: boolean;
  readonly lifecycle: string;
  readonly priority?: number;
  readonly effort?: string;
  readonly due_date?: string;
  /** A due time, in milliseconds since the epoch (with `due_tz`). */
  readonly due_at?: number;
  readonly due_tz?: string;
  readonly planned_for?: string;
  readonly focus_on?: string;
  readonly owner?: string;
  readonly blocked_on?: string;
  /** The node it sits under: a project, or the space; a subtask's, the nearest project above it. */
  readonly parent: string;
  /** On a tree, the task it is a step of. */
  readonly above?: string;
  readonly position: string;
  readonly wrap_state?: string;
  readonly completed_at?: number;
  /** When a finished task was completed or dropped (a dropped one keeps no completion time). */
  readonly finished_at?: number;
  /**
   * The day it was completed, as a search gives it (`task.search`'s `completed`) for a finished
   * task the live store does not hold. Not a compact row's column: `finished_at` wins when present.
   */
  readonly completed_on?: string;
  /**
   * When its current wait began, in milliseconds since the epoch: the Blocked view's
   * age. Absent until the service's compact row carries it.
   */
  readonly blocked_since?: number;
  /**
   * How a finished task ended, one line: why it was dropped, or its outcome once wrapped up. Only
   * a read gives it (Completed, a search); the feed's rows never carry it, so a feed row leaves it
   * while the task stays finished the same way (`withTaskRow`).
   */
  readonly ending?: string;
  readonly deleted_at?: number;
  readonly created_at: number;
  readonly version: number;
  readonly touched?: number;
  /** Its first three sources, with their own text and URL. Absent: none. */
  readonly sources?: readonly RowSource[];
  /** How many more sources it has than `sources` shows. */
  readonly sources_more?: number;
  /** Its place's state on this machine. Absent: it has no place. */
  readonly place?: RowPlace;
  /** Its background run that works, else the one whose question waits for the person. */
  readonly run?: RowRun;
  /** Its newest background run, once that ended. */
  readonly ran?: RowRan;
  /** The agent instances it was last opened in (an Open the service took) and last ran with. */
  readonly last?: LastUsed;
  /** The questions agents asked on it that wait for the person, newest first. */
  readonly questions?: readonly RowQuestion[];
  /** How many more questions wait than `questions` holds. */
  readonly questions_more?: number;
  /**
   * Its agents in a terminal that TTasks started on this machine and holds open. Only a read of
   * the Trash gives it: a removed task has no other row that shows them.
   */
  readonly terminals?: number;
}

/**
 * How many questions wait for the person on the task. The service decides which wait, for every
 * lifecycle (its task-rows.ts); a deleted task asks nothing.
 */
export const questionsWaiting = (row: TaskRow): number =>
  row.deleted_at === undefined ? (row.questions?.length ?? 0) + (row.questions_more ?? 0) : 0;

/**
 * An agent's question that waits: its log entry or the run that ended with it, its agent (a run's
 * by its instance), and its start (the thread has it all).
 */
export interface RowQuestion {
  readonly ref: string;
  readonly by: string;
  readonly instance?: string;
  readonly text: string;
  readonly at: number;
}

/** A task's newest run as its row shows it, and on the computer the instance it runs with. */
export interface RowRun {
  readonly id: string;
  /**
   * `working` or `needs_you`; `recorded` in a restored copy, where it was open when the backup was
   * made and nothing of it runs now; another state is one this page does not know.
   */
  readonly state: string;
  /** The computer's own: a phone's feed leaves it out. */
  readonly instance?: string;
}

/** How a task's newest background run ended, and when. */
export interface RowRan {
  readonly id: string;
  /** `succeeded`, `failed`, `timed_out` or `cancelled`. */
  readonly state: string;
  /** Why it failed or timed out: the run's code. */
  readonly reason?: string;
  readonly instance: string;
  readonly at: number;
  /** It ended with its agent's final answer; a success without one finished. */
  readonly answered?: true;
  /** The start of its agent's error, on one line. Untrusted text. */
  readonly error?: string;
}

/** A source as the row shows it: its kind and its own text, never a label. */
export interface RowSource {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly who?: string;
  /** Its key in its own system ("LUM-212"). */
  readonly ref?: string;
  readonly url?: string;
}

/** A task's place on this machine: here and found, here and not found, or on another machine. */
export type RowPlace =
  | { readonly state: "here" | "missing" }
  | { readonly state: "elsewhere"; readonly machine: string };

/**
 * A task's logical fields and their columns. A feed entity's `changed` names logical
 * fields, never columns: clearing `due` clears `due_date`, `due_at` and `due_tz` together. This is
 * storage's TASK_FIELDS as the page needs it; a test holds the two equal.
 */
export const TASK_FIELD_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  title: ["title"],
  brief: ["brief"],
  description: ["description"],
  status: ["status"],
  inbox: ["inbox"],
  priority: ["priority"],
  effort: ["effort"],
  planned_for: ["planned_for"],
  focus: ["focus_on"],
  owner: ["owner"],
  blocked_on: ["blocked_on"],
  source_at: ["source_at"],
  reviewed_at: ["reviewed_at"],
  due: ["due_date", "due_at", "due_tz"],
  under: ["parent", "position"],
  lifecycle: ["lifecycle", "completed_at", "completed_by", "archived_reason"],
  wrap: ["wrap_state", "outcome", "wrapped_at", "wrapped_by"],
  deleted: ["deleted_at", "deleted_by"],
};

/**
 * Every column a logical field of a task stands for, what the compact row carries of the task's
 * children, and the times it derives: each is the compact row's, present or left out.
 */
const TASK_COLUMNS: ReadonlySet<string> = new Set([
  ...Object.values(TASK_FIELD_COLUMNS).flat(),
  "sources",
  "sources_more",
  "place",
  "run",
  "ran",
  "questions",
  "questions_more",
  "blocked_since",
  "finished_at",
]);

/**
 * A row a paged query shows, brought up to a task's post-change compact row from the feed. The
 * compact row leaves out what is null, so each task column is taken from it or removed; what else
 * the shown row carries (a search snippet) stays. Its `ending` and `completed_on` stay only while
 * the task is finished the same way: a reopen or a new wrap-up makes them an earlier finish's, which
 * the feed cannot replace. A row at a newer version than the feed's stays as it is: the feed brings the newer change
 * too.
 */
export function withTaskRow<R>(shown: R, after: Readonly<Record<string, unknown>>): R {
  const row = shown as Readonly<Record<string, unknown>>;
  const have = row["version"];
  const next = after["version"];
  if (typeof have === "number" && typeof next === "number" && have >= next) return shown;
  const same = row["lifecycle"] === after["lifecycle"] && row["wrap_state"] === after["wrap_state"];
  const kept = Object.entries(row).filter(
    ([column]) =>
      !TASK_COLUMNS.has(column) && (same || (column !== "ending" && column !== "completed_on")),
  );
  return { ...Object.fromEntries(kept), ...after } as R;
}

/** A node of the space's tree: the space, or a project under the space or another project. */
export interface NodeRow {
  readonly id: string;
  readonly kind: "space" | "project";
  /** None for the space. */
  readonly parent?: string;
  readonly title: string;
  /** A project's one line: what it is. None when it has none. */
  readonly brief?: string;
  /** Its order among its siblings; none for the space. */
  readonly position?: string;
  readonly color?: string;
  /** `archived`: kept, with its tasks, but out of the places new work is filed into. */
  readonly state: string;
  readonly deleted_at?: number;
  /** A project's runs' questions that wait for the person, newest first. */
  readonly questions?: readonly RowQuestion[];
}

/**
 * A knowledge page as the feed carries it: everything but its body, which the page's own screen
 * reads. Its owner is the space, a project or a task (then `task` names it); `under` is the node it
 * lies under, also through its task.
 */
export interface PageRow {
  readonly id: string;
  readonly ref: string;
  readonly title: string;
  readonly brief: string;
  readonly owner_id: string;
  /** The task it is on, as the task is now. */
  readonly task?: { readonly ref: string; readonly title: string; readonly lifecycle: string };
  readonly under: string;
  /** The commit that changed it last. */
  readonly version: number;
  /** Who changed it last: `user`, `import` or `agent:<instance>`. */
  readonly by: string;
  /** When, in milliseconds since 1970. */
  readonly at: number;
  /** The last change's one line of what changed and why. */
  readonly why?: string;
  /** It, or what holds it, is in the Trash: it leaves the live lists. */
  readonly deleted_at?: number;
}

export interface SpaceHead {
  readonly id: string;
  readonly name: string;
  readonly ref_prefix: string;
  /**
   * The copy of the space the snapshot was read from (the service's copy token). A tab's calls
   * name the copy it loaded, and the service refuses them once another copy is served.
   */
  readonly copy?: string;
  /** The space's folder, as the person reads it (the home as `~`). */
  readonly folder?: string;
  /**
   * The space takes no change: why, a fixed word, the service's words with the way out, and the
   * page's button that gets it out when one press does (Restore, for a damaged space).
   */
  readonly read_only?: {
    readonly reason: string;
    readonly message?: string;
    readonly action?: string;
  };
  /** A restored copy not claimed: when it was restored, and the backup file it came from. */
  readonly restored?: { readonly at: string; readonly backup?: string };
}

/** A restored copy's record, checked by its shape. */
function restoredOf(value: unknown): SpaceHead["restored"] {
  if (!isRecord(value) || !isString(value["at"])) return undefined;
  return {
    at: value["at"],
    ...(isString(value["backup"]) ? { backup: value["backup"] } : {}),
  };
}

/** Why the space takes no change, checked by its shape. */
function readOnlyOf(value: unknown): SpaceHead["read_only"] {
  if (!isRecord(value) || !isString(value["reason"])) return undefined;
  return {
    reason: value["reason"],
    ...(isString(value["message"]) ? { message: value["message"] } : {}),
    ...(isString(value["action"]) ? { action: value["action"] } : {}),
  };
}

/** The `space` of a snapshot, checked by its shape. */
function headOf(space: Record<string, unknown> & { id: string }): SpaceHead {
  const readOnly = readOnlyOf(space["read_only"]);
  const restored = restoredOf(space["restored"]);
  return {
    id: space.id,
    name: isString(space["name"]) ? space["name"] : "",
    ref_prefix: isString(space["ref_prefix"]) ? space["ref_prefix"] : "",
    ...(isString(space["copy"]) ? { copy: space["copy"] } : {}),
    ...(isString(space["folder"]) ? { folder: space["folder"] } : {}),
    ...(readOnly === undefined ? {} : { read_only: readOnly }),
    ...(restored === undefined ? {} : { restored }),
  };
}

/** The applied-through cursor: the space's authority and the last seq accounted for. */
export interface Cursor {
  readonly epoch: number;
  readonly incarnation: string;
  readonly seq: number;
}

/** The kinds of row the open working set holds. */
export type RowType = "task" | "node" | "page" | "routine";

export type AnyRow = TaskRow | NodeRow | PageRow | RoutineRow;

interface FeedEntity {
  readonly type: string;
  readonly id: string;
  /** The task a child entity (a note, a log entry, a launch) belongs to. */
  readonly task?: string;
  /**
   * The compact post-change row as of the batch's `through`, for a task, a node or a page. Null
   * for the other kinds, and for a working-set row the service withholds.
   */
  readonly row: Readonly<Record<string, unknown>> | null;
  readonly changed: readonly string[];
  readonly created: boolean;
}

export interface FeedEvent {
  readonly seq: number;
  /** The commit's time, in milliseconds since 1970. */
  readonly at?: number;
  /** The commit's ID (`op_`): what a toast's Undo names. */
  readonly op_id?: string;
  readonly request_id: string;
  readonly actor: { readonly kind: string; readonly label: string };
  readonly kind: string;
  readonly entities: readonly FeedEntity[];
}

/** A task an agent or a routine changed: who of them changed it last, and when. */
export interface AgentChange {
  readonly task: string;
  /** The actor's label ("Codex"). */
  readonly actor: string;
  /** When, in milliseconds since 1970. */
  readonly at: number;
  /**
   * The task's newest row the page has, for a task the live rows do not hold: one the agent
   * finished is still what the person comes back to see.
   */
  readonly row?: TaskRow;
}

export interface SnapshotMessage {
  readonly type: "snapshot";
  readonly space: SpaceHead;
  readonly cursor: Cursor;
  readonly tasks: readonly TaskRow[];
  /** The tasks agents changed in the service's recent days, newest change first. */
  readonly agent_changes?: readonly AgentChange[];
  /** The finished and dropped tasks on which a question waits for the person. */
  readonly asking?: readonly TaskRow[];
  /** The space and its projects, each under its parent. */
  readonly nodes: readonly NodeRow[];
  /** Every page of the space that is shown. */
  readonly pages?: readonly PageRow[];
  /** The space's routines that are not finished. */
  readonly routines?: readonly RoutineRow[];
  readonly instances: readonly Instance[];
  /** The space's statuses and effort scale; the defaults when the snapshot carries none. */
  readonly scales?: Scales;
}

/** The status keys a task may take, and its effort levels, in the space's order. */
export interface Scales {
  readonly statuses: readonly string[];
  readonly efforts: readonly EffortLevel[];
  /**
   * Why this build only shows the effort levels: a newer build wrote them, or they do not read and
   * the defaults stand in for them. A write over either would lose what the space holds.
   */
  readonly effortsFixed?: "newer" | "unreadable";
}

/** A preference's read state (contracts' `PreferenceRead`) that leaves its value to be read only. */
const FIXED: Readonly<Record<string, Scales["effortsFixed"]>> = {
  newer: "newer",
  invalid: "unreadable",
};

/** A space's scales until its preferences say otherwise (`tasks.statuses`, `tasks.effort_scale`). */
export const DEFAULT_SCALES: Scales = {
  statuses: DEFAULT_STATUSES,
  efforts: EFFORT_LEVELS,
};

/** The levels a task's card offers: the space's, then the task's own if the scale lost it. */
export function effortOptions(scales: Scales, effort: string | undefined): EffortLevel[] {
  const options = [...scales.efforts];
  if (effort !== undefined && effort !== "" && !options.some((level) => level.key === effort)) {
    options.push({ key: effort });
  }
  return options;
}

/** A status key as the preference allows it (contracts' `STATUS_KEY`). */
const STATUS_KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;

/** The status keys read from a preference's value: undefined unless every item is one. */
function statusesOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) return undefined;
  return value.every((k): k is string => typeof k === "string" && STATUS_KEY.test(k))
    ? [...new Set(value)]
    : undefined;
}

/** The scales the snapshot's preferences set; each one that does not read is its default. */
export function scalesOf(list: unknown): Scales {
  const readOf = (key: string): Record<string, unknown> | undefined => {
    if (!Array.isArray(list)) return undefined;
    const found: unknown = list.find((p: unknown) => isRecord(p) && p["key"] === key);
    return isRecord(found) ? found : undefined;
  };
  const efforts = readOf("tasks.effort_scale");
  const fixed = FIXED[String(efforts?.["state"])];
  return {
    statuses: statusesOf(readOf("tasks.statuses")?.["value"]) ?? DEFAULT_SCALES.statuses,
    efforts: effortLevels(efforts?.["value"]) ?? DEFAULT_SCALES.efforts,
    ...(fixed === undefined ? {} : { effortsFixed: fixed }),
  };
}

export interface BatchMessage {
  readonly type: "batch";
  readonly space_id: string;
  readonly epoch: number;
  readonly incarnation: string;
  readonly from: number;
  readonly through: number;
  readonly events: readonly FeedEvent[];
}

interface ErrorMessage {
  readonly type: "error";
  readonly code: string;
  /** `replaced`: the tab was opened for another copy of the space than the one served. */
  readonly reason?: string;
}

interface HelloMessage {
  readonly type: "hello";
  readonly build: string;
  /** The service's version. */
  readonly version: string | undefined;
  /** The installed version, when the service runs another one. */
  readonly installed: string | undefined;
}

/** The install's version changed while the service runs: undefined when it is the service's again. */
interface InstalledMessage {
  readonly type: "installed";
  readonly version: string | undefined;
}

export type FeedMessage =
  SnapshotMessage | BatchMessage | ErrorMessage | HelloMessage | InstalledMessage;

const VERSION = /^[0-9A-Za-z.+-]{1,64}$/;
const versionOf = (value: unknown): string | undefined =>
  isString(value) && VERSION.test(value) ? value : undefined;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isSeq = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isString = (v: unknown): v is string => typeof v === "string";
const optional = (v: unknown, check: (v: unknown) => boolean): boolean =>
  v === undefined || check(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const isSource = (v: unknown): boolean =>
  isRecord(v) &&
  isString(v["kind"]) &&
  isString(v["title"]) &&
  optional(v["who"], isString) &&
  optional(v["ref"], isString) &&
  optional(v["url"], isString);

const isSources = (v: unknown): boolean => Array.isArray(v) && v.every(isSource);

const isPlace = (v: unknown): boolean =>
  isRecord(v) &&
  (v["state"] === "here" ||
    v["state"] === "missing" ||
    (v["state"] === "elsewhere" && isString(v["machine"])));

/** A state the page does not know yet is shown as no run, never an unreadable row. */
const isRun = (v: unknown): boolean =>
  isRecord(v) && isString(v["id"]) && isString(v["state"]) && optional(v["instance"], isString);

const isRan = (v: unknown): boolean =>
  isRecord(v) &&
  isString(v["id"]) &&
  isString(v["state"]) &&
  optional(v["reason"], isString) &&
  isString(v["instance"]) &&
  isNumber(v["at"]) &&
  optional(v["answered"], (x) => x === true) &&
  optional(v["error"], isString);

const isLast = (v: unknown): boolean =>
  isRecord(v) && optional(v["open"], isString) && optional(v["run"], isString);

const isQuestion = (v: unknown): boolean =>
  isRecord(v) &&
  isString(v["ref"]) &&
  isString(v["by"]) &&
  optional(v["instance"], isString) &&
  isString(v["text"]) &&
  isNumber(v["at"]);

/**
 * A task's compact row, when it has the fields the page relies on with their types. Its other
 * fields are the service's and are taken as they come: a column the page does not read yet must
 * not make a row unreadable, or every change to it would cost a fresh snapshot.
 */
export function taskRow(value: unknown): TaskRow | undefined {
  if (!isRecord(value)) return undefined;
  const v = value;
  if (
    !isString(v["id"]) ||
    !isString(v["ref"]) ||
    !isString(v["title"]) ||
    !isString(v["status"]) ||
    !isString(v["lifecycle"]) ||
    !isString(v["position"]) ||
    typeof v["inbox"] !== "boolean" ||
    !isNumber(v["created_at"]) ||
    !isNumber(v["version"]) ||
    !isString(v["parent"]) ||
    !optional(v["above"], isString) ||
    !optional(v["deleted_at"], isNumber) ||
    !optional(v["touched"], isNumber) ||
    !optional(v["blocked_since"], isNumber) ||
    !optional(v["finished_at"], isNumber) ||
    !optional(v["ending"], isString) ||
    !optional(v["sources"], isSources) ||
    !optional(v["sources_more"], isNumber) ||
    !optional(v["place"], isPlace) ||
    !optional(v["run"], isRun) ||
    !optional(v["ran"], isRan) ||
    !optional(v["last"], isLast) ||
    !optional(v["questions"], (q) => Array.isArray(q) && q.every(isQuestion)) ||
    !optional(v["questions_more"], isNumber) ||
    !optional(v["terminals"], isNumber)
  ) {
    return undefined;
  }
  return v as unknown as TaskRow;
}

function nodeRow(value: unknown): NodeRow | undefined {
  if (!isRecord(value)) return undefined;
  const v = value;
  if (
    !isString(v["id"]) ||
    (v["kind"] !== "space" && v["kind"] !== "project") ||
    !isString(v["title"]) ||
    !isString(v["state"]) ||
    !optional(v["parent"], isString) ||
    !optional(v["brief"], isString) ||
    !optional(v["position"], isString) ||
    !optional(v["color"], isString) ||
    !optional(v["deleted_at"], isNumber) ||
    !optional(v["questions"], (q) => Array.isArray(q) && q.every(isQuestion))
  ) {
    return undefined;
  }
  return v as unknown as NodeRow;
}

const isPageTask = (v: unknown): boolean =>
  isRecord(v) && isString(v["ref"]) && isString(v["title"]) && isString(v["lifecycle"]);

function pageRow(value: unknown): PageRow | undefined {
  if (!isRecord(value)) return undefined;
  const v = value;
  if (
    !isString(v["id"]) ||
    !isString(v["ref"]) ||
    !isString(v["title"]) ||
    !isString(v["brief"]) ||
    !isString(v["owner_id"]) ||
    !isString(v["under"]) ||
    !isNumber(v["version"]) ||
    !isString(v["by"]) ||
    !isNumber(v["at"]) ||
    !optional(v["task"], isPageTask) ||
    !optional(v["why"], isString) ||
    !optional(v["deleted_at"], isNumber)
  ) {
    return undefined;
  }
  return v as unknown as PageRow;
}

/**
 * A routine as the feed sends it on a tree space: one task that comes back on a schedule, with its
 * open time (the next, or the one still to do), whether it is paused, who does it (`you`, or an
 * agent instance) and its newest entry.
 */
export interface RoutineRow {
  readonly id: string;
  readonly ref: string;
  readonly kind: "routine";
  readonly title: string;
  readonly brief?: string;
  readonly parent: string;
  readonly position: string;
  readonly priority: number;
  readonly lifecycle: string;
  /** Its schedule as stored: RRULE text (contracts' schedule.ts). */
  readonly rule: string;
  readonly start: string;
  readonly tz: string;
  /** Its open time's date, on its own calendar. */
  readonly due_date: string;
  /** Its open time, when it has a time of day: milliseconds since the epoch. */
  readonly due_at?: number;
  readonly paused: boolean;
  readonly by: string;
  readonly entries: number;
  readonly version: number;
  readonly deleted_at?: number;
  readonly last_state?: "done" | "skipped";
  readonly last_at?: number;
  readonly last_due?: string;
  /** When it was finished for good, for Completed. */
  readonly completed_at?: number;
  /**
   * An agent's routine: its latest run, working or ended and not settled since by a done, a Skip or
   * the person's Done; its state, why it ended and when.
   */
  readonly run_state?: string;
  readonly run_reason?: string;
  readonly run_ended?: number;
  /** That run is not for its open time: an extra one, which nothing tries again. */
  readonly run_extra?: true;
  /** An agent's routine's words: what its agent does each time. */
  readonly words?: string;
  /** An agent's routine's choice for its runs: none is the app's defaults and full access. */
  readonly choice?: RoutineChoice;
  /** A question waits for the person on it, by the writer's rule: a reply or a dismissal ends it. */
  readonly asks?: true;
  /** The space's Refresh: the top bar's button runs it. */
  readonly role?: "refresh";
}

/**
 * What an agent's routine waits on: a question for the person, by the writer's rule, else its
 * latest run not settled since: the run works, it could not start and is tried again (a run for
 * its open time, while it is on), or it ended without its done (also one whose question was
 * answered). Undefined for a routine you do, and for one with no question and no such run.
 */
export type RoutineWait = "working" | "retry" | "asks" | "unfinished";

export function routineWait(row: RoutineRow): RoutineWait | undefined {
  if (row.by === "you") return undefined;
  if (row.asks === true) return "asks";
  if (row.run_state === undefined) return undefined;
  if (!(FINAL_RUN_STATES as readonly string[]).includes(row.run_state)) return "working";
  // Only a run for its open time, of a routine that is on, is tried again.
  if (
    row.run_extra !== true &&
    !row.paused &&
    (ROUTINE_RETRIED as readonly (string | undefined)[]).includes(row.run_reason)
  ) {
    return "retry";
  }
  return "unfinished";
}

function routineRow(value: unknown): RoutineRow | undefined {
  if (!isRecord(value)) return undefined;
  const v = value;
  if (
    v["kind"] !== "routine" ||
    !isString(v["id"]) ||
    !isString(v["ref"]) ||
    !isString(v["title"]) ||
    !isString(v["parent"]) ||
    !isString(v["position"]) ||
    !isNumber(v["priority"]) ||
    !isString(v["lifecycle"]) ||
    !isString(v["rule"]) ||
    !isString(v["start"]) ||
    !isString(v["tz"]) ||
    !isString(v["due_date"]) ||
    typeof v["paused"] !== "boolean" ||
    !isString(v["by"]) ||
    !isNumber(v["entries"]) ||
    !isNumber(v["version"]) ||
    !optional(v["due_at"], isNumber) ||
    !optional(v["deleted_at"], isNumber) ||
    !optional(v["last_at"], isNumber) ||
    !optional(v["run_state"], isString) ||
    !optional(v["run_reason"], isString) ||
    !optional(v["run_ended"], isNumber) ||
    !optional(v["run_extra"], (x) => x === true) ||
    !optional(v["words"], isString) ||
    !optional(v["choice"], isRecord) ||
    !optional(v["asks"], (x) => x === true) ||
    !optional(v["role"], (x) => x === "refresh")
  ) {
    return undefined;
  }
  const choice = isRecord(v["choice"])
    ? lastUsed({ ...v["choice"], open: undefined, run: undefined })
    : undefined;
  const row = v as unknown as RoutineRow;
  return choice === undefined ? row : { ...row, choice };
}

/** The checker for each kind of row the working set holds. */
export const ROW_OF: Readonly<Record<RowType, (value: unknown) => AnyRow | undefined>> = {
  task: taskRow,
  node: nodeRow,
  page: pageRow,
  routine: routineRow,
};

export const isRowType = (type: string): type is RowType =>
  type === "task" || type === "node" || type === "page" || type === "routine";

/**
 * Whether a row belongs to the open working set, exactly as the service's snapshot chooses it:
 * active tasks that are not deleted, routines out of the Trash (a finished one is in Completed), and
 * live nodes and pages.
 */
export function inWorkingSet(type: RowType, row: AnyRow): boolean {
  if (row.deleted_at !== undefined) return false;
  return type !== "task" || (row as TaskRow).lifecycle === "active";
}

function cursorOf(value: unknown): Cursor | undefined {
  if (!isRecord(value)) return undefined;
  const { epoch, incarnation, seq } = value;
  return isSeq(epoch) && isString(incarnation) && isSeq(seq)
    ? { epoch, incarnation, seq }
    : undefined;
}

/** The agent instances a feed message names, each checked by its shape. */
export function instancesOf(value: unknown): Instance[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (i): i is Instance =>
      isRecord(i) &&
      isString(i["key"]) &&
      isString(i["app"]) &&
      isString(i["label"]) &&
      isString(i["target"]) &&
      // One that cannot be opened here is still listed when it runs: Run offers it.
      (isString(i["route"]) || (i["route"] === undefined && i["runs"] === true)),
  );
}

function rowsOf<T>(value: unknown, check: (v: unknown) => T | undefined): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const item of value) {
    const row = check(item);
    if (row !== undefined) out.push(row);
  }
  return out;
}

function entityOf(value: unknown): FeedEntity | undefined {
  if (!isRecord(value) || !isString(value["type"]) || !isString(value["id"])) return undefined;
  const { type, id, task, row, changed } = value;
  if (!optional(task, isString)) return undefined;
  if (row !== null && row !== undefined && !isRecord(row)) return undefined;
  const fields = Array.isArray(changed) ? changed.filter(isString) : [];
  return {
    type,
    id,
    ...(isString(task) ? { task } : {}),
    row: isRecord(row) ? row : null,
    changed: fields,
    created: value["created"] === true,
  };
}

function eventOf(value: unknown): FeedEvent | undefined {
  if (!isRecord(value) || !isSeq(value["seq"])) return undefined;
  const actor = isRecord(value["actor"]) ? value["actor"] : {};
  const entities: FeedEntity[] = [];
  for (const item of Array.isArray(value["entities"]) ? value["entities"] : []) {
    const entity = entityOf(item);
    // An entity the page cannot read makes the event unreadable: applying the rest would apply
    // part of a commit.
    if (entity === undefined) return undefined;
    entities.push(entity);
  }
  return {
    seq: value["seq"],
    ...(isNumber(value["at"]) ? { at: value["at"] } : {}),
    ...(isString(value["op_id"]) ? { op_id: value["op_id"] } : {}),
    request_id: isString(value["request_id"]) ? value["request_id"] : "",
    actor: {
      kind: isString(actor["kind"]) ? actor["kind"] : "",
      label: isString(actor["label"]) ? actor["label"] : "",
    },
    kind: isString(value["kind"]) ? value["kind"] : "",
    entities,
  };
}

/** The snapshot's agents' changes that read: one that does not is left out, as an unread row is. */
function agentChangesOf(value: unknown): AgentChange[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown): AgentChange[] => {
    if (!isRecord(item) || !isString(item["task"]) || !isNumber(item["at"])) return [];
    const row = item["row"] === undefined ? undefined : taskRow(item["row"]);
    return [
      {
        task: item["task"],
        actor: isString(item["actor"]) ? item["actor"] : "",
        at: item["at"],
        ...(row === undefined ? {} : { row }),
      },
    ];
  });
}

/** A message's JSON text as a value, or undefined when it is not JSON. */
export function jsonOf(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * A message from the feed, checked by its shape, or undefined when it is none the store takes. A
 * batch that does not read in full is `unreadable`: its coverage may hide a gap, so the store takes
 * a fresh snapshot rather than apply part of it.
 */
export const parseMessage = (text: unknown): FeedMessage | { type: "unreadable" } | undefined =>
  messageOf(jsonOf(text));

/** `parseMessage` of a message already read from its JSON. */
export function messageOf(value: unknown): FeedMessage | { type: "unreadable" } | undefined {
  if (!isRecord(value)) return undefined;
  switch (value["type"]) {
    case "hello":
      return {
        type: "hello",
        build: isString(value["build"]) ? value["build"] : "",
        version: versionOf(value["version"]),
        installed: versionOf(value["installed"]),
      };
    case "installed":
      return { type: "installed", version: versionOf(value["version"]) };
    case "error":
      return {
        type: "error",
        code: isString(value["code"]) ? value["code"] : "",
        ...(value["reason"] === "replaced" ? { reason: "replaced" } : {}),
      };
    case "snapshot": {
      const space = value["space"];
      const cursor = cursorOf(value["cursor"]);
      if (!isRecord(space) || !isString(space["id"]) || cursor === undefined) return undefined;
      return {
        type: "snapshot",
        space: headOf({ ...space, id: space["id"] }),
        cursor,
        tasks: rowsOf(value["tasks"], taskRow),
        agent_changes: agentChangesOf(value["agent_changes"]),
        asking: rowsOf(value["asking"], taskRow),
        nodes: rowsOf(value["nodes"], nodeRow),
        pages: rowsOf(value["pages"], pageRow),
        routines: rowsOf(value["routines"], routineRow),
        instances: instancesOf(value["instances"]),
        scales: scalesOf(value["preferences"]),
      };
    }
    case "batch": {
      const { space_id, epoch, incarnation, from, through } = value;
      if (
        !isString(space_id) ||
        !isSeq(epoch) ||
        !isString(incarnation) ||
        !isSeq(from) ||
        !isSeq(through) ||
        !Array.isArray(value["events"])
      ) {
        // A batch whose coverage the page cannot read: it may hide a gap.
        return { type: "unreadable" };
      }
      const events: FeedEvent[] = [];
      for (const item of value["events"]) {
        const event = eventOf(item);
        if (event === undefined) return { type: "unreadable" };
        events.push(event);
      }
      return { type: "batch", space_id, epoch, incarnation, from, through, events };
    }
    default:
      return undefined;
  }
}

// A person's edits, check-offs, undo and redo: the one code path for "a person
// changes a field", whatever control they used (the star, the title, a fact).
// Plain code without React, one per live session (`editsOf`), so every view of the tab shares it
// and what it holds survives a switch of view, a collapsed card and a fresh snapshot.
//
// What it protects, in this order (PLAN D27):
// - What the person chose is never lost. An edit the service refused stays here, per task and
//   field, with the person's value ready to apply again with one click: after a conflict ("Changed
//   by Codex just now · Apply mine") and after a failed call ("Not saved · Try again"). Nothing is
//   overwritten silently: "Apply mine" is the person's explicit choice.
// - Undo takes back the person's changes to their work one at a time, newest first. Storage alone
//   decides what is a step (undo-rule.ts), and a write's answer names its commit as `step`: every
//   write of the person's holds a place on Undo from when it is sent until its decision says
//   (`#stepped`). Ctrl+Z takes, once the writes before it are decided, the newest step from before
//   the key; a toast offers Undo once its write is a step. A change made elsewhere ends nothing
//   here: each Undo names its own commit, and the service keeps a step that newer work stands in
//   the way of, saying whose it was.
// - A check-off by mistake is undone with one action. The row shows checked and struck through for
//   a moment, then leaves at once; its toast's Undo names its own commit.
// - Two windows, or a person and an agent, on one task: every edit carries a base, so the
//   service refuses a write over a change the person did not see, and the conflict names who made it.
//
// Bases. A control's change takes what its row showed when the person acts (`seen`): the applied
// cursor for the store's own row, the row's version for a row the screen holds from earlier (held
// under focus, kept by a card); an editor that stays open while the person types (the title, a
// date) takes it when it opens. That is what the person saw.
// Edits of one task go out one after another: the next waits for the answer to the one before, and
// for an undo or redo asked before it. A base moves past what the screen showed only over the
// tab's own commits that directly follow it, or to the tab's own newest write of every field the
// edit writes (one commit that wrote them all), so the person's quick choices never conflict with
// each other, and a change someone else made to any of those fields meanwhile still does.
// Writes go through the live store, so each shows at once as an overlay and settles only through
// the feed.
//
// The queue waits for outcomes, never for ever: a request that gets no answer is asked about by
// its own ID, and what waits behind a request whose outcome cannot be learned stays with the
// person as not saved, never sent out of order (calls.ts). What still waits when the page goes is
// kept in the browser and shown on its task when the page next opens: a field edit as not saved; a
// check-off, a reopen, a move to or from the Trash, an undo or a redo as "Not done yet", whose Try
// again is the person's own action with the request ID it had (`KeptAction`). Nothing kept is sent
// without the person asking.
import type { Client } from "@ttasks/contracts/generated/client.ts";
import { newerSaid, type NewerWorkEntry, type ShortList } from "@ttasks/contracts/newer-work";
import type { Instance } from "@ttasks/contracts/runs";
import { actorOf, whoValues } from "../actor.ts";
import type { Msg } from "../row/model.ts";
import {
  type Change as FeedChange,
  type Overlay,
  questionsWaiting,
  type TaskRow,
  type Nodes,
} from "@ttasks/client/store";
import { placeMsg } from "../task/place.ts";
import type { Changes, Sent } from "../store/store.ts";
import {
  allOf,
  ASK_MS,
  Call,
  NotSent,
  Unanswered,
  type Decision,
  type Timers,
  type Turn,
} from "./calls.ts";
import { changeTo, joinChanges, type Change, type Field } from "./change.ts";
import { readOnlyReason, readOnlyWhy } from "./read-only.ts";

/** What a toast says of a write the space refused because it takes no change; else undefined. */
function readOnlyText(error: unknown): Msg | undefined {
  const reason = readOnlyReason(error);
  return reason === undefined
    ? undefined
    : { id: "edit.notSavedReadOnly", values: { why: readOnlyWhy(reason) } };
}

/** How long a checked-off row stays where it is: long enough to see the check land. */
export const HOLD_MS = 300;
/** A row whose undo answered waits this long at most for the feed to bring it back. */
const RETURN_MS = 10_000;

export type ToastKind = "undo" | "info" | "error";

export interface ToastAction {
  readonly label: Msg;
  readonly run: () => void;
  /** Shown in its place, with nothing to do now: Undo after the last step was undone. */
  readonly disabled?: boolean;
}

/** One toast: a short sentence and its action; after an Undo or a Redo, Undo and Redo side by side. */
export interface Toast {
  readonly key: number;
  readonly kind: ToastKind;
  readonly text: Msg;
  readonly action?: ToastAction;
  readonly second?: ToastAction;
}

/** An edit the service did not take: the person's value waits here. */
export interface Unsaved {
  /**
   * Its own, until a save of it is acknowledged: a Try again refused again keeps it, and two tabs
   * whose edits of one field are both refused keep two (unsent.ts).
   */
  readonly id: string;
  readonly task: string;
  readonly ref: string;
  readonly field: Field;
  readonly change: Change;
  readonly reason: "conflict" | "failed";
  /**
   * What the screen showed when the person made it: Try again sends it with this base, so a change
   * someone made since is a conflict, never overwritten. Apply mine takes the screen's now.
   */
  readonly base?: string;
  /** Who changed the field since (a conflict): the actor's label, `user` or `import`. */
  readonly by?: string;
  readonly at?: number;
}

/** A row that leaves its view and stays for the hold. */
export interface Leaving {
  readonly row: TaskRow;
  /** Checked and struck through; false once its check-off was undone. */
  readonly done: boolean;
  /** Who completed it, when it was not this tab (an agent, another window). */
  readonly by?: string;
  readonly at?: number;
}

/** Where the edits that wait are kept across a reload (unsent.ts). */
export interface UnsavedKeeper {
  /** The space's kept edits, each once. */
  load(): Unsaved[];
  /** The tab's edits that wait now, as the edits' state holds them (one under each field). */
  save(unsaved: ReadonlyMap<string, Unsaved>): void;
  /** Tells of each edit this tab kept or read that the browser holds no more: let go elsewhere. */
  onGone(listener: (unsaved: Unsaved) => void): () => void;
}

export interface EditState {
  readonly unsaved: ReadonlyMap<string, Unsaved>;
  /**
   * The kept edits sent again by Try again or Apply mine, by task and field, until their request
   * is decided: the browser keeps them meanwhile, so a page that goes before the answer loses none.
   */
  readonly retrying: ReadonlyMap<string, Unsaved>;
  readonly leaving: ReadonlyMap<string, Leaving>;
  /**
   * The tasks this tab checked off or moved to the Trash, as that write leaves them, until it is
   * confirmed or refused: every view of such a task shows it so, never an older copy of its own.
   */
  readonly finishing: ReadonlyMap<string, TaskRow>;
}

/** Someone else changed a field while an editor was open. */
export interface Remote {
  readonly by: string;
  readonly kind: string;
  readonly mark: number;
}

export interface EditDeps {
  readonly client: Pick<Client, "task" | "history" | "receipt">;
  /** `request` fixes the request ID: a kept action sent again. */
  readonly write: <T>(
    send: (request: string) => Promise<T>,
    overlay?: Overlay,
    request?: string,
  ) => Sent<T>;
  /** The applied cursor as an `as_of`: what the rows on screen show. */
  readonly asOf: () => string | undefined;
  /** The service refused the token or the build: the page's state says so already. */
  readonly failed: (error: unknown) => boolean;
  readonly onChanges: (listener: (changes: Changes) => void) => () => void;
  /** The live row of a task, by its reference (a conflict names tasks by reference). */
  readonly rowOf: (ref: string) => TaskRow | undefined;
  /** The instances this machine has: a toast names an agent by its instance's label. */
  readonly instances: () => readonly Instance[];
  /** The space's tree: a toast names a place as the page does. */
  readonly nodes?: () => Nodes;
  /** The effort levels the screen shows, keyed as a kept size remembers them (levelsKey). */
  readonly levels?: () => string;
  readonly newRequest: () => string;
  /** False once the tab's session stopped: an unanswered request is not asked about any more. */
  readonly alive?: () => boolean;
  /** Runs `then` once the tab is offline or stopped, at once when it is; returns its stop. */
  readonly gone?: (then: () => void) => () => void;
  readonly timers?: Timers;
  readonly keeper?: UnsavedKeeper;
  readonly actions?: ActionKeeper;
  /** Resolves when the page goes away (`pageGone`). */
  readonly leaving?: () => Promise<unknown>;
  /** The page moves its lists with the change that follows, until the returned function is called. */
  readonly moves?: () => () => void;
  /** The person's own check-off of the task ends its hold: its row leaves, also under focus. */
  readonly left?: (task: string) => void;
  /** An undo or a redo is on its way, until the returned function is called: a row it brings back takes the focus. */
  readonly returns?: () => () => void;
}

/** The task a kept action is shown on, and the request ID its Try again sends. */
interface KeptOn {
  readonly request: string;
  readonly task: string;
  readonly ref: string;
}

/**
 * A check-off, a reopen, a move to or from the Trash, an undo or a redo that still waited behind
 * another request when the page went. It is shown on its task until the person tries it again or
 * discards it; Try again sends it with the request ID it got when the person acted, so the service
 * applies it once, also when the request reached it before.
 */
export type KeptAction = KeptOn &
  (
    | { readonly kind: "finish" | "reopen" | "trash" | "restore"; readonly base?: string }
    | { readonly kind: "undo" | "redo"; readonly commit: string }
    /** An undo of a write whose commit the page did not know yet: its receipt names it. */
    | { readonly kind: "undo"; readonly of: string }
  );

/** Where those actions are kept until they are decided or discarded (unsent.ts). */
export interface ActionKeeper {
  keep(action: KeptAction): void;
  /** The action is decided: it goes. */
  done(request: string): void;
  /** The task's state is what some of its kept actions asked: they go (unsent.ts `alreadyDone`). */
  settle(task: TaskRow): void;
}

/** A kept action tried again: its own request ID, and for a lifecycle write the base it had. */
interface Again {
  readonly request: string;
  readonly base?: string | undefined;
}

/** An undo's commit: named, or the place of the tab's own write, whose decision names its step. */
export type Named = string | Pick<Sent<unknown>, "request">;

/**
 * The step an undo or a redo takes in its turn, with its commit: null when its write made no step,
 * undefined when the page cannot learn it.
 */
interface Taken {
  readonly step: Named;
  readonly commit: string | null | undefined;
}

/** A wait that ends with the answer, whatever it is. */
const answered = (): boolean => true;

/**
 * A check-off, a reopen, the Trash and out of it, a new task or note: what Undo and Redo of one say
 * they did.
 */
type Act = "finish" | "reopen" | "trash" | "restore" | "add" | "note";

/**
 * The task a step changed, as its row was when the person acted, and what the step did to it: an
 * act, or the one field it set.
 */
interface StepOn {
  readonly task: string;
  readonly ref: string;
  readonly title?: string;
  readonly act?: Act;
  readonly field?: Field;
}

/** The call that carries a request once it is sent (none when it was not). */
type Carried<T> = Promise<Pick<Call<T>, "decided"> | undefined>;

/** How `#sendWith` sends: an overlay, a kept action's own request ID, and what is kept if the page goes. */
interface SendOptions {
  readonly overlay?: Overlay;
  readonly request?: string;
  readonly kept?: (request: string) => KeptAction;
}

/** A write of the tab's, with its call. */
type Write<T> = Sent<T> & { readonly call: Carried<T> };

/** Where an outcome's toast goes (`#outcome`); undefined takes away the toast it showed. */
type Say = (toast: Omit<Toast, "key"> | undefined) => void;

/** A toast's write whose commit the page cannot learn: its Undo says so and changes nothing. */
class UnknownCommit extends Error {}

/** The step was undone, or redone, by an earlier request that got its answer late: nothing to send. */
class AlreadyDone extends Error {}

/**
 * No step left in the undo's or redo's turn, or the write a toast or a box named made none. Behind
 * another undo or redo, which said what happened, it says nothing.
 */
class NothingLeft extends Error {
  readonly quiet: boolean;
  constructor(quiet: boolean) {
    super();
    this.quiet = quiet;
  }
}

/**
 * The codes of a refusal that is no decision: the request may still be decided (busy,
 * a timeout, a space that is opening). `internal` is a bug, refused the same way every time.
 */
const UNDECIDED = new Set(["service_unavailable", "space_unavailable"]);

/** The results of a write that made no commit: another project had the folder, or nothing changed. */
const WROTE_NOTHING: ReadonlySet<string> = new Set(["no_change", "exists"]);

/** A place in the space's history: an `as_of`'s epoch and sequence number. */
type Position = readonly [number, number];

const positionOf = (asOf: string): Position => {
  const [epoch, seq] = asOf.split(".");
  return [Number(epoch), Number(seq)];
};

/** Whether `a` comes before `b`; an unknown place comes before nothing. */
const earlier = (a: Position | undefined, b: Position | undefined): boolean =>
  a !== undefined && b !== undefined && (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]));

/** A conflict as the service names it. */
interface Conflict {
  readonly task?: string;
  readonly entity?: string;
  readonly field: string;
  /** What is there now. */
  readonly value?: unknown;
  readonly by: string;
  readonly at: string;
}

interface Problem {
  readonly code: string;
  readonly cause: string;
  readonly conflicts: readonly Conflict[];
}

/**
 * Resolves when the page goes away: a reload, a close, another site, the back-forward cache. A
 * page that comes back from that cache waits anew. A switch to another tab is no leaving.
 */
let pageGone: Promise<void> = new Promise(() => undefined);
if (typeof window !== "undefined") {
  let go: () => void = () => undefined;
  const arm = () => {
    pageGone = new Promise((resolve) => {
      go = resolve;
    });
  };
  arm();
  window.addEventListener("pagehide", () => {
    go();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) arm();
  });
}

/**
 * Whether a refusal says the part's value is already there: a conflict on each of its fields
 * whose present value is the one the part writes.
 */
function inPlace(part: Change, error: unknown): boolean {
  const problem = problemOf(error);
  if (problem?.code !== "conflict") return false;
  return part.fields.every((field) => {
    const conflict = problem.conflicts.find((c) => c.field === field);
    if (conflict === undefined || !Object.hasOwn(conflict, "value")) return false;
    const there = changeTo(field, conflict.value);
    return there !== undefined && effectOf(there) === effectOf(part);
  });
}

/** An error the service sent (the generated client's AppError), read by its shape. */
/** The open subtasks, by reference, a finish was refused for (OPEN_SUBTASKS), if that was why. */
function openSubtasksOf(error: unknown): readonly string[] | undefined {
  if (problemOf(error)?.cause !== "OPEN_SUBTASKS") return undefined;
  const data = (error as Error & { data?: { subtasks?: unknown } }).data;
  const list = data?.subtasks;
  return Array.isArray(list) ? list.filter((r): r is string => typeof r === "string") : undefined;
}

function problemOf(error: unknown): Problem | undefined {
  if (!(error instanceof Error)) return undefined;
  const { code, data } = error as Error & { code?: unknown; data?: unknown };
  if (typeof code !== "string") return undefined;
  const record = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const list = Array.isArray(record["conflicts"]) ? record["conflicts"] : [];
  const conflicts = list.filter(
    (c): c is Conflict =>
      typeof c === "object" &&
      c !== null &&
      typeof (c as Conflict).field === "string" &&
      typeof (c as Conflict).by === "string" &&
      typeof (c as Conflict).at === "string",
  );
  return {
    code,
    cause: typeof record["cause"] === "string" ? record["cause"] : "",
    conflicts,
  };
}

type HistoryResult =
  Awaited<ReturnType<Client["history"]["undo"]>> | Awaited<ReturnType<Client["history"]["redo"]>>;

const AS_OF = /^(\d+)\.(\d+)\.([0-9a-z]+)$/u;

/** The later of two `as_of`s of one authority; the store's when they differ in authority. */
function newer(store: string | undefined, answer: string | undefined): string | undefined {
  if (answer === undefined) return store;
  if (store === undefined) return answer;
  const a = AS_OF.exec(store);
  const b = AS_OF.exec(answer);
  if (a === null || b === null || a[1] !== b[1] || a[3] !== b[3]) return store;
  return Number(b[2]) > Number(a[2]) ? answer : store;
}

/**
 * Whether `base` is of the history the screen shows at `now`: one epoch and incarnation. A base a
 * little ahead of the screen is of it (an answer's as-of comes before the feed applies it).
 */
function sameHistory(base: string, now: string): boolean {
  const a = AS_OF.exec(base);
  const b = AS_OF.exec(now);
  return a !== null && b !== null && a[1] === b[1] && a[3] === b[3];
}

/** A one-field change's effect on the row, the same for one value however it was made. */
const effectOf = (change: Change): string =>
  JSON.stringify([
    Object.entries(change.overlay.set).sort(([a], [b]) => (a < b ? -1 : 1)),
    [...(change.overlay.clear ?? [])].sort(),
  ]);

type Restored = NonNullable<Awaited<ReturnType<Client["task"]["delete"]>>["restored"]>[number];

/** The list a status's open task is in: its own view, or Open for a status of the space's own. */
const STATUS_LIST: Readonly<Record<string, Msg["id"]>> = {
  open: "nav.open",
  review: "nav.review",
  blocked: "nav.blocked",
  backlog: "nav.backlog",
};

/**
 * Where a restored task is back, as its toast says it: the list, its area and project, and why it
 * moved there or which task kept one of its sources.
 */
function backIn(task: Restored, title: string, nodes: Nodes): Msg {
  const place: Msg = {
    id:
      task.lifecycle !== "active"
        ? "nav.completed"
        : task.inbox
          ? "nav.inbox"
          : (STATUS_LIST[task.status] ?? "nav.open"),
  };
  const holder = task.held?.[0]?.by;
  if (holder !== undefined) {
    return { id: "toast.restoredHeld", values: { thing: title, place, holder } };
  }
  if (task.regrouped === "inbox") return { id: "toast.restoredInbox", values: { thing: title } };
  const group = placeMsg(nodes, task.under);
  if (group !== undefined && task.regrouped === "above") {
    return { id: "toast.restoredArea", values: { thing: title, place, group } };
  }
  return group === undefined
    ? { id: "toast.restoredIn", values: { thing: title, place } }
    : { id: "toast.restoredInGroup", values: { thing: title, place, group } };
}

/** The fields whose edit says so in a toast: words, and a place the person would not remember. */
const TOAST_FIELDS: ReadonlySet<string> = new Set(["title", "brief", "under"]);

/**
 * Whether an edit of `task` says so in a toast with its Undo: words, a move, or the end of New (a
 * status chosen ends it too), which takes the task out of the Inbox. Any other value shows on the
 * row at once, and Ctrl+Z takes it back.
 */
function toasted(task: Pick<TaskRow, "inbox">, change: Change): boolean {
  if (change.fields.every((field) => TOAST_FIELDS.has(field))) return true;
  return task.inbox && change.overlay.set["inbox"] === false;
}

/** The task a `task.add` made, by its answer: what its Undo names. */
export function madeTask(answer: {
  readonly tasks: readonly {
    readonly result: string;
    readonly id?: string | undefined;
    readonly ref?: string | undefined;
    readonly title?: string | undefined;
  }[];
}): (Pick<TaskRow, "id" | "ref"> & { readonly title: string }) | undefined {
  const [made] = answer.tasks;
  if (made?.result !== "created" || made.id === undefined || made.ref === undefined)
    return undefined;
  return { id: made.id, ref: made.ref, title: made.title ?? "" };
}

/** The key of a task's field in the maps of unsaved edits and others' changes. */
export const keyOf = (task: string, field: string) => `${task}\u0000${field}`;

/** "the due date", "the priority": a field as a toast or a button names it. */
const FIELD_WORDS: Readonly<Record<string, Msg["id"]>> = {
  title: "field.title",
  brief: "field.brief",
  status: "field.status",
  inbox: "field.inbox",
  priority: "field.priority",
  effort: "field.effort",
  due: "field.due",
  blocked_on: "field.blockedOn",
  under: "field.project",
  focus: "field.focus",
  lifecycle: "field.lifecycle",
  wrap: "field.lifecycle",
};

export const fieldWords = (field: string): Msg["id"] => FIELD_WORDS[field] ?? "field.other";

/** A short list as a message: "A", "A and B", "A, B and C", "A, B and 4 more". */
function listText({ shown, more }: ShortList, name: (item: string) => string | Msg): Msg {
  const [a = "", b = "", c = ""] = shown.map(name);
  return { id: "toast.list", values: { count: shown.length + more, a, b, c, rest: more } };
}

/**
 * The toast of an undo or redo that someone's newer work kept: who changed which tasks
 * since, the tasks by their numbers and the authors by their names, as the command line says it
 * (newerSaid), or why it cannot be put back now. The step stays as it is and is gone from Undo.
 */
function keptToast(
  kind: "undo" | "redo",
  newer: readonly { by: string; at: string; task?: string | undefined }[] | undefined,
  why: string | undefined,
  instances: readonly Instance[],
): Omit<Toast, "key"> {
  // Two sessions of one agent are one author: the list names each once.
  const work = (newer ?? []).map(({ by, at, task }): NewerWorkEntry => ({
    by: by.replace(/^(agent:[^:]*):.*$/u, "$1"),
    at,
    ...(task === undefined ? {} : { task }),
  }));
  if (work.length === 0) {
    if (why === undefined)
      return { kind: "error", text: { id: "toast.notDoneOwn", values: { kind } } };
    // The reason is a sentence of its own; here it follows a colon.
    const reason = why.replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase());
    return { kind: "error", text: { id: "toast.notApplied", values: { kind, why: reason } } };
  }
  const { who, tasks } = newerSaid(work);
  const it: Msg = { id: "toast.it" };
  const values = {
    kind,
    who: listText(who, (by) => ({
      id: "toast.whoName",
      values: { who: by, by: actorOf(by, instances).name },
    })),
    tasks: tasks.shown.length === 0 ? it : listText(tasks, (ref) => ref),
  };
  return { kind: "error", text: { id: "toast.notDone", values } };
}

interface EditOptions {
  readonly base?: string | undefined;
  readonly refused?: (why: Msg) => Msg;
  /**
   * The service holds the change, or this tab keeps it as not saved (a refusal, no answer): the
   * caller's own copy of the words can go.
   */
  readonly settled?: () => void;
}

export class Edits {
  readonly #deps: EditDeps;
  readonly #instances = (): readonly Instance[] => this.#deps.instances();
  readonly #listeners = new Set<() => void>();
  readonly #toastListeners = new Set<(toast: Toast | undefined) => void>();
  #state: EditState = {
    unsaved: new Map(),
    retrying: new Map(),
    leaving: new Map(),
    finishing: new Map(),
  };
  /** The newest write's turn per task, until its outcome is known: the next edit waits for it. */
  readonly #chains = new Map<string, Turn>();
  /**
   * Per task and field, the `as_of` of the tab's own newest write of it that changed something:
   * how far a later edit's base may move past what the screen showed (`#baseFor`).
   */
  readonly #own = new Map<string, string>();
  /** The `as_of` of every commit the tab made itself (edits, check-offs, undo, redo). */
  readonly #ownCommits = new Set<string>();
  /** The undo or redo on its way: edits made after it go out after it (`#history`). */
  #gate: Turn | undefined;
  /** The gates that are an undo or a redo: one behind them that finds nothing left says nothing. */
  readonly #histories = new WeakSet<Turn>();
  /** The requests whose decision the page has not seen: the feed naming one is news (`Call.heard`). */
  readonly #calls = new Map<string, Call<unknown>>();
  /** Per task and field, the number of the person's newest edit of it: an older one's refusal is moot. */
  readonly #latest = new Map<string, number>();
  #edits = 0;
  /** The commit each redo made, by task reference: a click on a redone row's box undoes it. */
  readonly #redone = new Map<string, string>();
  /** This tab's own request IDs: their feed events are not someone else's change. */
  readonly #mine = new Set<string>();
  /** The last change to each field by someone else, for an editor that is open. */
  readonly #remote = new Map<string, Remote>();
  /** The timers of the rows that leave, per task. */
  readonly #holds = new Map<string, unknown[]>();
  /** An undo's or a redo's request, until the feed brings its commit: the page moves with it. */
  readonly #moving = new Map<string, () => void>();
  /**
   * Per task and field, the newest edit of the tab's whose value the screen shows until its write
   * settles, with what it was made against: a newer value behind it is not on the screen.
   */
  readonly #showing = new Map<
    string,
    { readonly number: number; readonly seen: string | undefined }
  >();
  #marks = 0;
  #toasts = 0;
  /** Kept edits let go elsewhere while they are sent again from here: a refusal keeps none. */
  readonly #letGo = new Set<Unsaved>();
  /**
   * The task of each step that has one: a kept undo or redo of it is shown there, and its Undo and
   * Redo name it and what they did to it.
   */
  readonly #stepTask = new Map<Named, StepOn>();
  /** What the Undo of a step says instead of naming it, when its write gave words for it. */
  readonly #undoneWords = new Map<Named, Msg>();
  /**
   * This tab's places on Undo, oldest first: its steps, and its writes still waiting for their
   * decision. A write that made no step leaves.
   */
  #undoable: Named[] = [];
  /** Each place's decision: its step's commit, or null when its write made no step. */
  readonly #stepOf = new Map<Named, string | null>();
  /** Settles the place of a request in the queue, from its first decision (`#call`). */
  readonly #places = new Map<string, (decision: Decision<unknown>) => void>();
  /** The new tasks and notes sent through the store, until their answer: Undo waits for them. */
  readonly #adding = new Set<Turn>();
  /** Where each answered step stands in the space's history: its write's `as_of`. */
  readonly #stepAt = new Map<Named, Position>();
  /** The steps undone from here since the last new one, oldest first: Redo brings back the last. */
  #redoable: string[] = [];
  /**
   * Counts the steps storage confirmed: an undo's or redo's answer offers Undo and Redo, or puts a
   * step back after a failure, only while none came after the action it answers.
   */
  #era = 0;
  /** The toast shown that offers Undo or Redo: it goes once there is nothing for it to take back. */
  #offer: Toast | undefined;
  /** The toast shown for a write still waiting for its decision: it offers Undo once a step. */
  #waiting: { readonly place: Named; readonly toast: Toast } | undefined;

  constructor(deps: EditDeps) {
    this.#deps = deps;
    // What waited when the page was last closed or reloaded waits again, each under its fields.
    const restored = new Map<string, Unsaved>();
    for (const unsaved of deps.keeper?.load() ?? []) {
      for (const field of unsaved.change.fields) restored.set(keyOf(unsaved.task, field), unsaved);
    }
    if (restored.size > 0) this.#state = { ...this.#state, unsaved: restored };
    // Let go in another tab or at the foot of the Trash: the line goes here too, if it still shows.
    deps.keeper?.onGone((line) => {
      if (this.unsaved(line.task, line.field) === line) this.#forget(line.task, line.field);
      else if ([...this.#state.retrying.values()].includes(line)) this.#letGo.add(line);
    });
    deps.onChanges(({ changes }) => {
      this.#heard(changes);
      this.#inPlace();
    });
    this.#inPlace();
  }

  /**
   * A kept edit whose value the task already has is done: its answer came after the page that sent
   * it went (a slow answer, then a reload), or someone set the same value. It is never offered again.
   */
  #inPlace(): void {
    for (const line of new Set(this.#state.unsaved.values())) {
      const row = this.#deps.rowOf(line.ref) as unknown as Record<string, unknown> | undefined;
      if (row === undefined || this.sendingKept(line.id)) continue;
      const there = line.change.fields.every((field) => {
        const now = changeTo(field, row[field]);
        return now !== undefined && effectOf(now) === effectOf(line.change);
      });
      if (there) this.#forget(line.task, line.field);
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getState = (): EditState => this.#state;

  /** The toast to show; undefined takes it away. One at a time: a new one replaces the old. */
  onToast(listener: (toast: Toast | undefined) => void): () => void {
    this.#toastListeners.add(listener);
    return () => {
      this.#toastListeners.delete(listener);
    };
  }

  unsaved(task: string, field: Field): Unsaved | undefined {
    return this.#state.unsaved.get(keyOf(task, field));
  }

  /** A mark for an editor that opens now: `changedSince` names later changes by others. */
  mark(): number {
    return this.#marks;
  }

  /** Who else changed the field after `mark`, if anyone did. */
  changedSince(task: string, field: Field, mark: number): Remote | undefined {
    const remote = this.#remote.get(keyOf(task, field));
    return remote !== undefined && remote.mark > mark ? remote : undefined;
  }

  /**
   * A person's edit of a task: shown at once, sent with a base, and on a refusal kept
   * with the person's value. `base` is what the person saw when they chose: an editor's, taken
   * when it opened; a control leaves it out. `refused` says a refusal after what came before it.
   */
  edit(task: TaskRow, change: Change, options: EditOptions = {}): void {
    const { settled } = options;
    void this.#edit(task, change, options).finally(settled);
  }

  /**
   * The base of a change of the task's fields the person begins now, from `task`, the row the
   * control showed: what the person saw of them. While an edit of theirs is on its way its value
   * shows, and a newer one behind it does not, so it is what that edit was made against. A row
   * that is the store's row of the task shows it as of the screen's now. A row that is not (held
   * under focus, kept by an expanded card, read apart from the feed, a search's) shows the task as
   * of its own version: nothing changed it between that version and when the row was read.
   */
  seen(
    task: Pick<TaskRow, "id" | "ref" | "version">,
    fields: readonly string[],
  ): string | undefined {
    for (const field of fields) {
      const own = this.#showing.get(keyOf(task.id, field));
      if (own !== undefined) return own.seen;
    }
    const now = this.#deps.asOf();
    const parts = now === undefined ? null : AS_OF.exec(now);
    if (parts === null || this.#deps.rowOf(task.ref)?.version === task.version) return now;
    return `${String(parts[1])}.${String(task.version)}.${String(parts[3])}`;
  }

  /** Whether a write of the task's is on its way from this tab. */
  sending(task: string): boolean {
    return this.#chains.has(task);
  }

  /** `edit`, resolved once its request is decided, or kept as not saved for want of an answer. */
  #edit(
    task: TaskRow,
    change: Change,
    options: EditOptions,
    retried: readonly Unsaved[] = [],
  ): Promise<void> {
    // A new edit of the field takes the place of a line sent again before it.
    const retrying = new Map(this.#state.retrying);
    for (const field of change.fields) {
      const key = keyOf(task.id, field);
      const sending = retrying.get(key);
      if (sending !== undefined && !retried.includes(sending)) retrying.delete(key);
    }
    if (retrying.size !== this.#state.retrying.size) this.#set({ ...this.#state, retrying });
    for (const field of change.fields) this.#forget(task.id, field);
    this.#edits += 1;
    const number = this.#edits;
    for (const field of change.fields) this.#latest.set(keyOf(task.id, field), number);
    // What the person saw: the editor's base, or what the screen shows of the fields now.
    const seen = options.base ?? this.seen(task, change.fields);
    const sent = this.#send(task.id, change, seen);
    for (const field of change.fields) this.#showing.set(keyOf(task.id, field), { number, seen });
    const shown = () => {
      for (const field of change.fields) {
        const key = keyOf(task.id, field);
        if (this.#showing.get(key)?.number === number) this.#showing.delete(key);
      }
    };
    void sent.settled.then(shown, shown);
    // An edit that shows on its row needs no toast.
    const field = change.fields.length === 1 ? change.fields[0] : undefined;
    this.#stepped(sent, task, field === undefined ? {} : { field });
    const saved: Omit<Toast, "key"> | undefined = toasted(task, change)
      ? { kind: "undo", text: change.said }
      : undefined;
    const toast = saved === undefined ? undefined : this.#offered(sent, saved);
    // The parts kept for want of an answer, each with its line: a later decision settles only the
    // ones still showing it, so a part the person edited, applied or discarded since stays theirs.
    let interim: ReadonlyMap<Change, Unsaved> = new Map();
    const stillShown = () =>
      [...interim]
        .filter(([part, line]) => this.unsaved(task.id, part.fields[0] ?? "title") === line)
        .map(([part]) => part);
    return this.#outcome(
      sent.answer,
      sent.call,
      (decision, say, late) => {
        if (decision.ok) {
          // Saved after all (a late answer, or the feed named it): the parts still waiting go.
          if (late) {
            for (const part of stillShown()) this.#forget(task.id, part.fields[0] ?? "title");
          }
          // Nothing changed (the value was already so): there is nothing to undo. Saved after all:
          // its Undo, or for a change without one nothing, takes its "not saved" toast away.
          if ((decision.value as { result?: unknown }).result === "no_change") say(undefined);
          else if (late) say(saved);
          return;
        }
        // Kept part by part: a part whose field the person edited again since gives way to that
        // newer choice, and the others still wait for the person.
        const waiting = late
          ? stillShown()
          : (change.parts ?? [change]).filter((part) =>
              part.fields.every((field) => this.#latest.get(keyOf(task.id, field)) === number),
            );
        // A conflict with the person's own value (saved after all, before a reload or from
        // another tab) is no conflict: that part is saved.
        const there = waiting.filter((part) => inPlace(part, decision.error));
        if (late) for (const part of there) this.#forget(task.id, part.fields[0] ?? "title");
        const kept = waiting.filter((part) => !there.includes(part));
        if (kept.length > 0) {
          interim = this.#refused(
            task,
            kept,
            seen,
            decision.error,
            (toast) => {
              say(
                toast === undefined || options.refused === undefined
                  ? toast
                  : { ...toast, text: options.refused(toast.text) },
              );
            },
            retried,
          );
        } else if (late || there.length > 0) say(undefined);
      },
      toast,
      sent,
    );
  }

  /** Whether a kept size was chosen from effort levels the screen no longer shows (levelsKey). */
  relevelled(unsaved: Unsaved): boolean {
    const { source } = unsaved.change;
    const now = this.#deps.levels?.();
    if (source?.kind !== "effort" || source.effort === undefined || now === undefined) return false;
    return source.levels !== now;
  }

  /**
   * Whether a kept edit was made against a history the screen no longer shows: its base is of
   * another history (the space was restored since), or a failed edit has none. No base makes
   * sending it again an informed choice, so it is not sent: its value can be copied or discarded.
   */
  restored(unsaved: Unsaved): boolean {
    if (unsaved.base === undefined) return unsaved.reason === "failed";
    const now = this.#deps.asOf();
    return now !== undefined && !sameHistory(unsaved.base, now);
  }

  /** "Apply mine" or "Try again": this tab's kept value of the field, sent again (`#again`). */
  apply(task: string, field: Field): void {
    const unsaved = this.unsaved(task, field);
    if (unsaved === undefined || this.restored(unsaved) || this.relevelled(unsaved)) return;
    this.#again({ id: unsaved.task, ref: unsaved.ref }, unsaved.change, [unsaved]);
  }

  /** Whether a kept edit of this tab's is on its way: sent again and not decided yet. */
  sendingKept(id: string): boolean {
    return [...this.#state.retrying.values()].some((line) => line.id === id);
  }

  /**
   * Kept values sent again: after a conflict (Apply mine) over the other value the screen shows
   * now; after a failure (Try again) with the base the person made it at. The lines move to
   * the ones on their way, so the browser keeps them as they are until the request is decided,
   * and then lets go of only what it still holds of them: another tab's newer value stays.
   */
  #again(task: Pick<TaskRow, "id" | "ref">, change: Change, lines: readonly Unsaved[]): void {
    const row = this.#deps.rowOf(task.ref) ?? ({ ...task } as TaskRow);
    const kept = lines[0];
    const base = kept?.reason === "failed" ? kept.base : undefined;
    const keys = lines.flatMap((line) =>
      line.change.fields.map((field) => [keyOf(line.task, field), line] as const),
    );
    this.#set({ ...this.#state, retrying: new Map([...this.#state.retrying, ...keys]) });
    const decided = this.#edit(row, change, base === undefined ? {} : { base }, lines);
    void decided.then(() => {
      const retrying = new Map(this.#state.retrying);
      for (const [key, line] of keys) if (retrying.get(key) === line) retrying.delete(key);
      for (const line of lines) this.#letGo.delete(line);
      this.#set({ ...this.#state, retrying });
    });
  }

  /** The person keeps the other value: their own goes. */
  dismiss(task: string, field: Field): void {
    this.#forget(task, field);
  }

  /**
   * Check-off: final at once, no model. The row stays checked and struck through
   * for the hold, then leaves; the toast's Undo names the commit.
   */
  checkOff(
    task: TaskRow,
    again?: Again,
    subtasks?: "only" | "all",
    /** The service named open subtasks the check-off did not choose for: the page asks. */
    asked?: (open: readonly string[]) => void,
  ): void {
    const entry = this.#state.leaving.get(task.id);
    if (entry?.done === true) return;
    // Checked again after its undo: the row that waited to come back holds again.
    if (entry !== undefined) this.#drop(task.id);
    this.#leave(task, {});
    // The store's row goes with the write, so the row never shows open again while it is on its
    // way, however late the feed confirms it.
    const sent = this.#lifecycle(
      "finish",
      task,
      again ?? { base: this.seen(task, ["lifecycle"]) },
      subtasks,
    );
    this.#checks.set(task.id, sent);
    this.#checkedOff.add(sent.request);
    this.#finishing(sent, { ...task, lifecycle: "completed", completed_at: Date.now() });
    this.#stepped(sent, task, { act: "finish" });
    const done: Omit<Toast, "key"> = {
      kind: "undo",
      text: { id: "toast.done", values: { thing: task.title } },
    };
    const toast = this.#offered(sent, done);
    void this.#outcome(
      sent.answer,
      sent.call,
      (decision, say, late) => {
        // Done after all: the feed takes the row away, and the toast offers its Undo again.
        if (decision.ok) {
          if (late) say(done);
          return;
        }
        // The row came back when no answer came; a hold since is the person's new check-off.
        if (!late) this.#drop(task.id);
        if (this.#deps.failed(decision.error)) return;
        const open = openSubtasksOf(decision.error);
        if (open !== undefined && asked !== undefined) {
          say(undefined);
          asked(open);
          return;
        }
        const conflict = problemOf(decision.error)?.conflicts[0];
        say({
          kind: "error",
          text:
            readOnlyText(decision.error) ??
            (conflict === undefined
              ? { id: "toast.checkFailed" }
              : { id: "toast.checkConflict", values: whoValues(conflict.by, this.#instances()) }),
        });
      },
      toast,
      sent,
    );
  }

  /**
   * Reopen a finished task (the facts' Reopen): one action, with a base, and an Undo that
   * finishes it again by its own commit. Its earlier outcome and learnings stay with it.
   */
  reopen(task: TaskRow, again?: Again): void {
    const sent = this.#lifecycle("reopen", task, again ?? { base: this.seen(task, ["lifecycle"]) });
    this.#stepped(sent, task, { act: "reopen" });
    const reopened: Omit<Toast, "key"> = { kind: "undo", text: { id: "toast.reopened" } };
    const toast = this.#offered(sent, reopened);
    void this.#outcome(
      sent.answer,
      sent.call,
      (decision, say, late) => {
        if (decision.ok) {
          if (decision.value.result === "no_change") say(undefined);
          else if (late) say(reopened);
          return;
        }
        if (this.#deps.failed(decision.error)) return;
        const conflict = problemOf(decision.error)?.conflicts[0];
        say({
          kind: "error",
          text:
            readOnlyText(decision.error) ??
            (conflict === undefined
              ? { id: "toast.reopenFailed" }
              : { id: "toast.reopenConflict", values: whoValues(conflict.by, this.#instances()) }),
        });
      },
      toast,
      sent,
    );
  }

  /**
   * Move to Trash (the card's button): in the task's turn, so this tab's edit of it still on its
   * way lands first, with a base, and an Undo that takes back this change and no other. A run that
   * works on the task goes on: the toast says so.
   */
  trash(task: TaskRow, again?: Again): void {
    const sent = this.#trashing("trash", task, again ?? { base: this.seen(task, ["deleted"]) });
    this.#finishing(sent, { ...task, deleted_at: Date.now() });
    const moved: Omit<Toast, "key"> = {
      kind: "undo",
      text: {
        id: task.run?.state === "working" ? "toast.trashedWorking" : "toast.trashed",
        values: { thing: task.title },
      },
    };
    this.#stepped(sent, task, { act: "trash" });
    const toast = this.#offered(sent, moved);
    void this.#outcome(
      sent.answer,
      sent.call,
      (decision, say, late) => {
        if (decision.ok) {
          if (decision.value.result === "no_change") say(undefined);
          else if (late) say(moved);
          return;
        }
        if (this.#deps.failed(decision.error)) return;
        // Someone changed the task since the person looked: nothing moved, and the card shows the
        // task as it is now, with Move to Trash.
        const conflict = problemOf(decision.error)?.conflicts[0];
        say({
          kind: "error",
          text:
            readOnlyText(decision.error) ??
            (conflict === undefined
              ? { id: "toast.trashFailed", values: { thing: task.title } }
              : {
                  id: "toast.trashConflict",
                  values: { title: task.title, ...whoValues(conflict.by, this.#instances()) },
                }),
        });
      },
      toast,
      sent,
    );
  }

  /**
   * Restore from the Trash: one action, with a base, and an Undo that moves it back by its own
   * commit. The toast names where it is back, once the service said.
   */
  restore(task: Pick<TaskRow, "id" | "ref" | "title" | "version">, again?: Again): void {
    const sent = this.#trashing("restore", task, again ?? { base: this.seen(task, ["deleted"]) });
    this.#stepped(sent, task, { act: "restore" });
    const toast = this.#offered(sent, {
      kind: "undo",
      text: { id: "toast.restoredTask", values: { thing: task.title } },
    });
    void this.#outcome(
      sent.answer,
      sent.call,
      (decision, say) => {
        if (decision.ok) {
          const value = decision.value;
          if (value.result === "no_change") {
            say({
              kind: "info",
              text: { id: "toast.restoredAlready", values: { thing: task.title } },
            });
            return;
          }
          const back = "restored" in value ? value.restored?.[0] : undefined;
          say({
            kind: "undo",
            text:
              back === undefined
                ? { id: "toast.restoredTask", values: { thing: task.title } }
                : backIn(back, task.title, this.#deps.nodes?.() ?? new Map()),
          });
          return;
        }
        if (this.#deps.failed(decision.error)) return;
        say({
          kind: "error",
          text: readOnlyText(decision.error) ?? {
            id: "toast.restoreFailed",
            values: { thing: task.title },
          },
        });
      },
      toast,
      sent,
    );
  }

  /**
   * The person sets aside the questions agents asked on a task without answering them: one
   * action, gone from the row at once, and an Undo that brings them back. It names `newest`, the
   * newest question the row showed: one asked after it still waits. The service decides the mark
   * from its own read and never moves it back, so it needs no base: another tab's dismissal in
   * between is no conflict.
   */
  dismissQuestions(task: TaskRow, newest: string): void {
    const count = questionsWaiting(task);
    const sent = this.#sendWith(
      task.id,
      ["reviewed_at"],
      undefined,
      (_base, request) =>
        this.#deps.client.task.update({
          task: task.id,
          set: { reviewed: newest },
          request_id: request,
        }),
      // A run that waits for an answer waits no more once its question is set aside.
      {
        overlay: {
          tasks: [
            {
              id: task.id,
              set: {},
              clear: [
                "questions",
                "questions_more",
                ...(task.run?.state === "needs_you" ? (["run"] as const) : []),
              ],
            },
          ],
        },
      },
    );
    this.#stepped(sent, task);
    const dismissed: Omit<Toast, "key"> = {
      kind: "undo",
      text: { id: "toast.questionDismissed", values: { count } },
    };
    const toast = this.#offered(sent, dismissed);
    void this.#outcome(
      sent.answer,
      sent.call,
      (decision, say, late) => {
        if (decision.ok) {
          if (late) say(dismissed);
          return;
        }
        if (this.#deps.failed(decision.error)) return;
        say({ kind: "error", text: { id: "toast.dismissFailed", values: { count } } });
      },
      toast,
      sent,
    );
  }

  /** The check-offs of this tab still in their hold, with their writes. */
  readonly #checks = new Map<string, Named>();
  /** This tab's check-off requests: the row left already, and their feed event holds it no more. */
  readonly #checkedOff = new Set<string>();

  /**
   * The box clicked again during the hold: the check-off is undone, by its commit, or for a redone
   * check-off by the redo's commit. Never the person's newest change unnamed: that may be another
   * task's edit. A hold whose commit the tab does not know says so and changes nothing.
   */
  uncheck(task: string): void {
    const leaving = this.#state.leaving.get(task);
    if (leaving === undefined || !leaving.done || leaving.by !== undefined) return;
    const named = this.#checks.get(task) ?? this.#redone.get(leaving.row.ref);
    if (named === undefined) {
      this.#toast({ kind: "info", text: { id: "toast.undoUnknown" } });
      return;
    }
    void this.undo(named);
  }

  /** Whether a feed event is one of this tab's own writes. */
  isMine(request: string): boolean {
    return this.#mine.has(request);
  }

  /**
   * A task the view shows was completed by a write the tab did not hold yet: another
   * actor's (it strikes through, says who, and leaves after the hold), or the tab's own redo.
   */
  hold(row: TaskRow, by: string | undefined, at: number, request?: string): void {
    if (request !== undefined && this.#checkedOff.has(request)) return;
    const entry = this.#state.leaving.get(row.id);
    if (entry?.done === true) return;
    // A row back from an undo that is completed again (a redo) holds again, checked.
    if (entry !== undefined) this.#drop(row.id);
    this.#leave(row, by === undefined ? {} : { by, at });
  }

  /**
   * Undo: the step a toast or a checked box names, or this tab's newest step (Ctrl+Z), always by
   * its commit. It takes its place in the queue when the person acts, and once every write before
   * it is decided takes its step: Ctrl+Z the newest step from before the key, a named Undo its own
   * write's step or none. A commit the page cannot learn is not guessed.
   */
  undo(commit?: Named, again?: Pick<Again, "request">): Promise<void> {
    if (commit === undefined && this.#undoable.length === 0 && this.#gate === undefined) {
      this.#toast({ kind: "info", text: { id: "toast.nothingToUndo" } });
      return Promise.resolve();
    }
    const era = this.#era;
    const before = new Set(this.#undoable);
    let named: Named | undefined;
    let at = -1;
    /** The place Ctrl+Z reaches now: the newest from before the key that may still be a step. */
    const peek = (): Named | undefined =>
      commit ??
      this.#undoable.findLast((step) => before.has(step) && this.#stepOf.get(step) !== null);
    const take = async (): Promise<Taken | undefined> => {
      for (;;) {
        const step = peek();
        if (step === undefined) return undefined;
        const found = await this.#commitOf(step);
        // Ctrl+Z passes over a write that made no step; a named Undo takes none in its place.
        if (found === null && commit === undefined) continue;
        named = step;
        // A step the page cannot learn stays on Undo: its receipt may say next time.
        if (found !== undefined) {
          at = this.#undoable.indexOf(step);
          this.#undoable = this.#undoable.filter((other) => other !== step);
        }
        return { step, commit: found };
      }
    };
    const asked: { commit?: string; request?: string } =
      again === undefined ? {} : { request: again.request };
    const { answer, call } = this.#history("undo", peek, take, asked);
    return this.#outcome(answer, call, (decision, say) => {
      if (!decision.ok) {
        if (decision.error instanceof AlreadyDone) return;
        if (decision.error instanceof NothingLeft) {
          if (!decision.error.quiet) say({ kind: "info", text: { id: "toast.nothingToUndo" } });
          return;
        }
        if (named !== undefined && at >= 0 && era === this.#era) {
          if (this.#retryable(decision.error)) this.#undoable.splice(at, 0, named);
          else if (problemOf(decision.error)?.cause === "INVALID_TRANSITION") {
            // Not the step the service takes now. The undo went out after the tab's earlier
            // writes answered, so each has its place: one the service made later comes first
            // and the step waits below it; with none, the service never takes it, and it goes.
            this.#undoable.splice(at, 0, named);
            this.#inOrder(named);
            if (this.#undoable.at(-1) === named) this.#undoable.pop();
          }
        }
        if (decision.error instanceof UnknownCommit) {
          say({ kind: "info", text: { id: "toast.undoUnknown" } });
        } else {
          this.#historyFailed(decision.error, say);
        }
        return;
      }
      const result = decision.value;
      // Done after all, when no answer had come at first.
      this.#undoable = this.#undoable.filter((step) => step !== named);
      if (result.result === "kept") {
        say(keptToast("undo", result.newer_work, result.why, this.#instances()));
        return;
      }
      // Only a row whose check-off this undid comes back unchecked.
      this.#undone(result.lifecycles ?? [], true);
      this.#sameTask(named, result.commit);
      // Redo has it until a step storage confirms after it ends Redo (`#confirmed`).
      this.#redoable.push(result.commit);
      // A step confirmed since the Undo was asked is what Ctrl+Z reaches now: no buttons here.
      const fresh = era === this.#era;
      const offer = fresh ? this.#pair() : {};
      // A write's own words for its Undo win: they say what the step's name alone leaves out.
      const words = named === undefined ? undefined : this.#undoneWords.get(named);
      if (named !== undefined) this.#undoneWords.delete(named);
      const text = words ?? this.#did("undo", named, result);
      say({ kind: fresh ? "undo" : "info", text, ...offer });
    });
  }

  /** Redo: the step a toast names, or the last one this tab undid since the person's last step. */
  redo(commit?: string, again?: Pick<Again, "request">): Promise<void> {
    if (commit === undefined && this.#redoable.length === 0 && this.#gate === undefined) {
      this.#toast({ kind: "info", text: { id: "toast.nothingToRedo" } });
      return Promise.resolve();
    }
    const era = this.#era;
    let named: string | undefined;
    let at = -1;
    const peek = (): string | undefined => commit ?? this.#redoable.at(-1);
    const take = (): Promise<Taken | undefined> => {
      const step = peek();
      if (step === undefined) return Promise.resolve(undefined);
      named = step;
      at = this.#redoable.indexOf(step);
      this.#redoable = this.#redoable.filter((other) => other !== step);
      return Promise.resolve({ step, commit: step });
    };
    const { answer, call } = this.#history(
      "redo",
      peek,
      take,
      again === undefined ? {} : { request: again.request },
    );
    return this.#outcome(answer, call, (decision, say) => {
      if (!decision.ok) {
        if (decision.error instanceof AlreadyDone) return;
        if (decision.error instanceof NothingLeft) {
          if (!decision.error.quiet) say({ kind: "info", text: { id: "toast.nothingToRedo" } });
          return;
        }
        if (named !== undefined && at >= 0 && era === this.#era) {
          if (this.#retryable(decision.error)) this.#redoable.splice(at, 0, named);
        }
        this.#historyFailed(decision.error, say);
        return;
      }
      const result = decision.value;
      if (result.result === "kept") {
        this.#redoable = this.#redoable.filter((step) => step !== named);
        say(keptToast("redo", result.newer_work, result.why, this.#instances()));
        return;
      }
      // A checked row's box undoes only the commit that checked that task off: a redo of anything
      // else names the task too, and never becomes its target or ends its hold.
      for (const ref of result.lifecycles ?? []) this.#redone.set(ref, result.commit);
      this.#undone(result.lifecycles ?? [], false);
      this.#redoable = this.#redoable.filter((step) => step !== named);
      this.#sameTask(named, result.commit);
      this.#undoable.push(result.commit);
      const fresh = era === this.#era;
      const offer = fresh ? this.#pair() : {};
      say({ kind: fresh ? "undo" : "info", text: this.#did("redo", named, result), ...offer });
    });
  }

  /**
   * A person's write that is no field of one task (a new project, a folder): in turn after the
   * writes already on their way, and before any made after it. Once it changed something, its
   * toast says `said`, with an Undo of its own commit when storage made it a step; `undone` is what
   * that Undo says, when "Undone" alone would leave out something.
   * The caller reads the answer, a refusal included, and says what a refusal means. Its base is
   * `base`, what a dialog showed when it opened, or else the screen's now, moved past the tab's own
   * commits since. An `overlay` shows its effect at once, until the feed does.
   * It rejects with `Unanswered` only once the tab is offline: until then it waits for a decision.
   * With `kept`, the caller keeps what the person typed, so it rejects with `Unanswered` as soon as
   * the outcome is unknown, or `NotSent` behind a request whose outcome is: the person is told.
   */
  write<T extends { as_of?: string; result?: unknown }>(
    send: (request: string, base: string | undefined) => Promise<T>,
    said: (value: T) => Msg | undefined,
    options: {
      readonly base?: string | undefined;
      readonly overlay?: Overlay;
      readonly undone?: Msg;
      readonly kept?: boolean;
    } = {},
  ): Promise<T> {
    const seen = options.base ?? this.#deps.asOf();
    const ahead = allOf(this.#ahead());
    const { turn, made } = this.#turn<T>(ahead);
    const sent = this.#deps.write(async (request) => {
      try {
        if (!(await ahead.wait())) throw new NotSent();
        // The same base for a second send with the same request ID: one intent, sent again.
        const base = this.#ownRun(seen);
        const one = this.#call<T>(
          request,
          () => send(request, base),
          (result) => {
            // `as_of` of an answer that wrote nothing is only the head, which may be another's.
            if (typeof result.as_of === "string" && !WROTE_NOTHING.has(String(result.result))) {
              this.#ownCommits.add(result.as_of);
            }
          },
        );
        made(one);
        return await (options.kept === true ? one.answer : this.#awaited(one));
      } catch (error) {
        made(undefined);
        throw error;
      }
    }, options.overlay);
    this.#mine.add(sent.request);
    this.#gate = turn;
    this.#release(sent.answer, () => {
      if (this.#gate === turn) this.#gate = undefined;
    });
    this.#stepped(sent);
    if (options.undone !== undefined) this.#undoneWords.set(sent, options.undone);
    return sent.answer.then((value) => {
      // A write that changed nothing has nothing to say.
      const text = WROTE_NOTHING.has(String(value.result)) ? undefined : said(value);
      if (text !== undefined) this.#offered(sent, { kind: "undo", text });
      return value;
    });
  }

  /**
   * A new task or note the person sent through the live store, with its own request ID and the
   * feed's confirmation: a place on Undo, without a toast of its own, until its answer says
   * whether it is a step. Its Undo names it by the task `on` finds in the answer.
   */
  added<T>(
    sent: Pick<Sent<T>, "request" | "answer">,
    act: "add" | "note",
    on: (answer: T) => (Pick<TaskRow, "id" | "ref"> & { readonly title: string }) | undefined,
  ): void {
    this.#stepped(sent);
    const turn: Turn = { wait: () => sent.answer.then(answered, answered) };
    this.#adding.add(turn);
    sent.answer.then(
      (answer) => {
        this.#adding.delete(turn);
        const task = on(answer);
        if (task === undefined) return;
        this.#stepTask.set(sent, { task: task.id, ref: task.ref, title: task.title, act });
      },
      () => {
        this.#adding.delete(turn);
      },
    );
  }

  /**
   * The call's decision, also one that comes after the page stopped waiting for it (`Unanswered`):
   * a dialog then stays on its way, as a slow answer is not a failed one. It fails for want of an
   * answer only once the tab is offline or stopped.
   */
  async #awaited<T>(one: Call<T>): Promise<T> {
    try {
      return await one.answer;
    } catch (error) {
      if (!(error instanceof Unanswered)) throw error;
    }
    let stop: (() => void) | undefined;
    const gone = new Promise<undefined>((resolve) => {
      stop = this.#deps.gone?.(() => {
        resolve(undefined);
      });
    });
    const decision = await Promise.race([one.decided, gone]);
    stop?.();
    if (decision === undefined) throw new Unanswered();
    if (decision.ok) return decision.value;
    throw decision.error;
  }

  // -------------------------------------------------------------------------------------------

  /**
   * An undo or redo of the step `take` gives in its turn, in the order the person asked: after the
   * writes already on their way, new tasks and notes included, once each is decided, and before any
   * edit made after it, which waits for it (`#sendWith`). `peek` names the step without taking it,
   * for the page that goes before its turn.
   */
  #history(
    kind: "undo" | "redo",
    peek: () => Named | undefined,
    take: () => Promise<Taken | undefined>,
    asked: { commit?: string; readonly request?: string } = {},
  ): { answer: Promise<HistoryResult>; call: Carried<HistoryResult> } {
    const ahead = allOf([...this.#ahead(), ...this.#adding]);
    const behind = this.#gate !== undefined && this.#histories.has(this.#gate);
    const { turn, made, call: carried } = this.#turn<HistoryResult>(ahead);
    this.#histories.add(turn);
    // Fixed when the person acts: a kept undo sent again by the next load is applied once.
    const request = asked.request ?? this.#deps.newRequest();
    this.#mine.add(request);
    const moved = this.#deps.moves?.();
    const back = this.#deps.returns?.();
    this.#moving.set(request, () => {
      moved?.();
      back?.();
    });
    // Through the store, so its change in the feed reads as this tab's own.
    const sent = this.#deps.write(
      async (): Promise<HistoryResult> => {
        try {
          const known = await this.#turnOf(ahead, (): KeptAction | undefined => {
            const step = peek();
            const on = step === undefined ? undefined : this.#stepTask.get(step);
            if (step === undefined || on === undefined) return undefined;
            if (typeof step === "string") return { kind, request, ...on, commit: step };
            const commit = this.#stepOf.get(step);
            if (typeof commit === "string") return { kind, request, ...on, commit };
            return kind === "undo" ? { kind, request, ...on, of: step.request } : undefined;
          });
          if (!known) throw new NotSent();
          const taken = await take();
          if (taken?.commit === null && asked.request !== undefined) {
            this.#deps.actions?.done(asked.request);
          }
          if (taken === undefined || taken.commit === null) throw new NothingLeft(behind);
          const named = taken.commit;
          if (named === undefined) throw new UnknownCommit();
          if ((kind === "undo" ? this.#redoable : this.#undoable).includes(named)) {
            throw new AlreadyDone();
          }
          asked.commit = named;
          const input = { commit: named, request_id: request };
          const call = this.#call<HistoryResult>(
            request,
            (): Promise<HistoryResult> =>
              kind === "undo"
                ? this.#deps.client.history.undo(input)
                : this.#deps.client.history.redo(input),
            (result) => {
              this.#ownCommits.add(result.as_of);
            },
          );
          made(call);
          if (asked.request !== undefined) this.#decidedKept(request, call);
          const result = await call.answer;
          // Kept by newer work: no change of it will come through the feed.
          if (result.result === "kept") this.#landed(request);
          return result;
        } catch (error) {
          made(undefined);
          this.#landed(request);
          throw error;
        }
      },
      undefined,
      request,
    );
    const run = sent.answer;
    this.#gate = turn;
    this.#release(run, () => {
      if (this.#gate === turn) this.#gate = undefined;
    });
    return { answer: run, call: carried };
  }

  /**
   * Whether `ahead`'s outcome is known. The page going away first ends the wait as false, and
   * `kept` is kept for the next load to send: sent now, the request could arrive before the one it
   * waits for.
   */
  #turnOf(ahead: Turn, kept: () => KeptAction | undefined): Promise<boolean> {
    let waiting = true;
    const gone = (this.#deps.leaving ?? (() => pageGone))().then(() => {
      const action = waiting ? kept() : undefined;
      if (action !== undefined) this.#deps.actions?.keep(action);
      return false;
    });
    const known = Promise.race([ahead.wait(), gone]);
    void known.then(() => {
      waiting = false;
    });
    return known;
  }

  /**
   * Try again on an action a page kept when it went: the person's own action again, with the
   * request ID it got then (and a lifecycle write's base), so it is applied once. An undo or redo
   * names its commit, so it never takes back another step. It goes once decided.
   */
  retryKept(action: KeptAction, row: TaskRow): void {
    const again = { request: action.request };
    if ("of" in action || "commit" in action) {
      const step: Named = "of" in action ? { request: action.of } : action.commit;
      this.#stepTask.set(step, { task: action.task, ref: action.ref });
      if (action.kind === "redo" && typeof step === "string") void this.redo(step, again);
      else void this.undo(step, again);
      return;
    }
    const kept = { ...again, base: action.base };
    if (action.kind === "finish") this.checkOff(row, kept);
    else if (action.kind === "reopen") this.reopen(row, kept);
    else if (action.kind === "trash") this.trash(row, kept);
    else this.restore(row, kept);
  }

  /** A kept action's request sent again: the browser lets it go once the service decided it. */
  #decidedKept(request: string, call: Pick<Call<unknown>, "decided">): void {
    void call.decided.then(() => {
      this.#deps.actions?.done(request);
    });
  }

  /**
   * What an undo or redo of `step` did, by its task: "Reopened Fit the prototype", with how many
   * more tasks it changed. A step of no task, or of one the page no longer holds, says "Undone".
   */
  #did(kind: "undo" | "redo", step: Named | undefined, result: HistoryResult): Msg {
    const on = step === undefined ? undefined : this.#stepTask.get(step);
    const title = on === undefined ? undefined : (on.title ?? this.#deps.rowOf(on.ref)?.title);
    if (title === undefined) return { id: kind === "undo" ? "toast.undone" : "toast.redone" };
    const thing: Msg = {
      id: "toast.thingMore",
      values: { title, others: Math.max(0, result.task_count - 1) },
    };
    if (on?.act === undefined && on?.field !== undefined) {
      return {
        id: kind === "undo" ? "toast.undidField" : "toast.redidField",
        values: { field: { id: fieldWords(on.field) }, thing },
      };
    }
    return {
      id: kind === "undo" ? "toast.undid" : "toast.redid",
      values: { act: on?.act ?? "other", thing },
    };
  }

  /** The commit an undo or redo of `step` made is a step of the same task. */
  #sameTask(step: Named | undefined, commit: string): void {
    const on = step === undefined ? undefined : this.#stepTask.get(step);
    if (on !== undefined) this.#stepTask.set(commit, on);
  }

  /** What an undo or redo waits for: every task's newest write, and the undo or redo before it. */
  #ahead(): Turn[] {
    return [...this.#chains.values(), ...(this.#gate === undefined ? [] : [this.#gate])];
  }

  /**
   * A place in the queue behind `ahead`, for a request made once `ahead` is known: its call's
   * outcome, or, when nothing was sent, `ahead`'s again.
   */
  #turn<T>(ahead: Turn): {
    turn: Turn;
    made: (call: Call<T> | undefined) => void;
    call: Promise<Call<T> | undefined>;
  } {
    let made!: (call: Call<T> | undefined) => void;
    const call = new Promise<Call<T> | undefined>((resolve) => {
      made = resolve;
    });
    const turn: Turn = {
      wait: async () => {
        const sent = await call;
        return sent === undefined ? ahead.wait() : sent.wait();
      },
    };
    return { turn, made, call };
  }

  /** Runs `free` once `answer` has an outcome; a request whose outcome is unknown keeps its place. */
  #release(answer: Promise<unknown>, free: () => void): void {
    answer.then(free, (error: unknown) => {
      if (!(error instanceof Unanswered) && !(error instanceof NotSent)) free();
    });
  }

  /**
   * A request's outcome, the one place that acts on it.
   * `settle` runs once for `answer`: the decision, or, when no answer came (`Unanswered`), the
   * interim outcome the person sees as not saved. A decision that comes after that interim runs
   * `settle` once more (`late`), and only then: `Call` decides once, so a second answer
   * of the same request changes nothing. The late run reconciles against what the page showed:
   * its toast replaces the interim one only while that is still the one shown (the person has moved
   * on otherwise), and `settle` keeps what the person did since. `shown` is a toast shown before
   * the answer (an edit's words). A toast of `place`'s write that offers Undo offers it once the
   * write is a step (`#offered`). Resolves once the first run is done.
   */
  #outcome<T>(
    answer: Promise<T>,
    call: Carried<T>,
    settle: (decision: Decision<T>, say: Say, late: boolean) => void,
    shown?: Toast,
    place?: Named,
  ): Promise<void> {
    let current = shown;
    const sayer =
      (late: boolean): Say =>
      (toast) => {
        const showing = current !== undefined && current.key === this.#toasts;
        if (toast === undefined) {
          if (showing && current !== undefined) this.#untoast(current);
          return;
        }
        if (late && !showing) return;
        current =
          toast.kind === "undo" && place !== undefined
            ? this.#offered(place, toast)
            : this.#toast(toast);
      };
    return answer.then(
      (value) => {
        settle({ ok: true, value }, sayer(false), false);
      },
      (error: unknown) => {
        settle({ ok: false, error }, sayer(false), false);
        if (!(error instanceof Unanswered)) return;
        void call.then(async (sent) => {
          const decision = await sent?.decided;
          if (decision !== undefined) settle(decision, sayer(true), true);
        });
      },
    );
  }

  /**
   * One request through `Call`: its answer, to the first send or to the same request sent again
   * (calls.ts). `note` reads the decided success once, before anything that waits for the request
   * goes on, so a later base can move past it; a later answer of the same request is not read again.
   * The request's place on Undo settles there too, from a decision that comes late as well.
   */
  #call<T>(request: string, post: () => Promise<T>, note: (value: T) => void): Call<T> {
    const call = new Call<T>(
      {
        timers: this.#timers,
        decided: (error) => this.#decided(error),
        alive: () => this.#deps.alive?.() ?? true,
      },
      post,
      (decision) => {
        if (decision.ok) note(decision.value);
        this.#places.get(request)?.(decision);
      },
    );
    this.#calls.set(request, call as Call<unknown>);
    void call.decided.then(() => {
      this.#calls.delete(request);
    });
    return call;
  }

  /** Whether an error carries the service's decision (or the page's state says what happened). */
  #decided(error: unknown): boolean {
    if (this.#deps.failed(error)) return true;
    const code = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
    return typeof code === "string" && !UNDECIDED.has(code);
  }

  /**
   * The commit an undo names, in its turn: a string as it is; a write's from its decision, null when
   * it made no step. A write whose decision the page never saw (a new task whose answer was lost, an
   * undo a page kept when it went) asks its receipt: found, it settles; not found, it waits.
   */
  async #commitOf(named: Named): Promise<string | null | undefined> {
    if (typeof named === "string") return named;
    const decided = this.#stepOf.get(named);
    if (decided !== undefined) return decided;
    try {
      const receipt = await this.#within(this.#deps.client.receipt.get({ request: named.request }));
      if (receipt?.found !== true) return undefined;
      const step = receipt.step ?? null;
      this.#stepOf.set(named, step);
      if (step === null) this.#undoable = this.#undoable.filter((other) => other !== named);
      return step;
    } catch {
      return undefined;
    }
  }

  /** `promise`'s value, or undefined after `ASK_MS`. */
  async #within<T>(promise: Promise<T>): Promise<T | undefined> {
    let handle: unknown;
    const timeout = new Promise<undefined>((resolve) => {
      handle = this.#timers.set(() => {
        resolve(undefined);
      }, ASK_MS);
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      this.#timers.clear(handle);
    }
  }

  /** An undo or redo the service refused: nothing left, a newer step first, or a change gone. */
  #historyFailed(
    error: unknown,
    say: Say = (toast) => {
      if (toast !== undefined) say(toast);
    },
  ): void {
    if (this.#deps.failed(error)) return;
    const readOnly = readOnlyText(error);
    switch (readOnly === undefined ? problemOf(error)?.cause : undefined) {
      case "NOTHING_TO_UNDO":
        say({ kind: "info", text: { id: "toast.nothingToUndo" } });
        return;
      case "NOTHING_TO_REDO":
        say({ kind: "info", text: { id: "toast.nothingToRedo" } });
        return;
      case "INVALID_TRANSITION":
        say({ kind: "info", text: { id: "toast.newerFirst" } });
        return;
      // The named change is not in the space now: nothing was undone, whatever is newest.
      case "NOT_FOUND":
        say({ kind: "info", text: { id: "toast.undoGone" } });
        return;
      default:
        say({ kind: "error", text: readOnly ?? { id: "toast.undoFailed" } });
    }
  }

  /** Sends one `task.update` after the task's earlier writes have answered. */
  #send(task: string, change: Change, seen: string | undefined): Write<unknown> {
    const { set, clear } = change.overlay;
    return this.#sendWith(
      task,
      change.fields,
      seen,
      (base, request) =>
        this.#deps.client.task.update({
          task,
          ...(change.set === undefined && change.under === undefined
            ? {}
            : {
                set: {
                  ...change.set,
                  ...(change.under === undefined ? {} : { under: change.under }),
                },
              }),
          ...(change.clear === undefined ? {} : { clear: [...change.clear] }),
          ...(base === undefined ? {} : { base }),
          request_id: request,
        }),
      { overlay: { tasks: [{ id: task, set, ...(clear === undefined ? {} : { clear }) }] } },
    );
  }

  /**
   * The base of an edit of `fields` the person made seeing `seen`: the later of two points, each
   * of which nobody else wrote those fields after.
   * - The end of the run of the tab's own commits that directly follow `seen` (seq + 1, + 2, ...):
   *   every commit in between is the tab's, so nobody else wrote anything.
   * - The tab's own newest write of those fields, when one commit wrote them all: that write
   *   passed its own base check, so nobody else wrote them between what the person saw and it.
   * Otherwise it stays `seen`, so a change the person did not see is a conflict, never overwritten.
   */
  #baseFor(task: string, fields: readonly string[], seen: string | undefined): string | undefined {
    return newer(this.#ownRun(seen), this.#ownWrite(task, fields));
  }

  #ownRun(seen: string | undefined): string | undefined {
    const parts = seen === undefined ? null : AS_OF.exec(seen);
    if (parts === null) return seen;
    const [, epoch, seq, tag] = parts;
    let at = Number(seq);
    while (this.#ownCommits.has(`${String(epoch)}.${String(at + 1)}.${String(tag)}`)) at += 1;
    return `${String(epoch)}.${String(at)}.${String(tag)}`;
  }

  #ownWrite(task: string, fields: readonly string[]): string | undefined {
    let own: string | undefined;
    for (const field of fields) {
      const at = this.#own.get(keyOf(task, field));
      if (at === undefined || (own !== undefined && at !== own)) return undefined;
      own = at;
    }
    return own;
  }

  /**
   * A check-off or a reopen: one write of the task's lifecycle, kept as an action when the page
   * goes before its turn. `again` is its base, and a kept action's own request ID.
   */
  #lifecycle(
    kind: "finish" | "reopen",
    task: Pick<TaskRow, "id" | "ref">,
    again: Partial<Again>,
    subtasks?: "only" | "all",
  ) {
    const { client } = this.#deps;
    type Result =
      Awaited<ReturnType<Client["task"]["finish"]>> | Awaited<ReturnType<Client["task"]["reopen"]>>;
    return this.#sendWith<Result>(
      task.id,
      ["lifecycle"],
      again.base,
      (base, id) => {
        const input = { task: task.id, base: base ?? "", request_id: id };
        return kind === "finish"
          ? client.task.finish({ ...input, ...(subtasks === undefined ? {} : { subtasks }) })
          : client.task.reopen(input);
      },
      this.#keptAs(kind, task, again),
    );
  }

  /** A move to the Trash or out of it, as `#lifecycle`. */
  #trashing(kind: "trash" | "restore", task: Pick<TaskRow, "id" | "ref">, again: Partial<Again>) {
    return this.#sendWith(
      task.id,
      ["deleted"],
      again.base,
      (base, id) =>
        this.#deps.client.task.delete({
          tasks: [task.id],
          ...(kind === "restore" ? { restore: true } : {}),
          base: base ?? "",
          request_id: id,
        }),
      this.#keptAs(kind, task, again),
    );
  }

  /** How a lifecycle write is sent and kept: a check-off and a move to the Trash take the row away. */
  #keptAs(
    kind: "finish" | "reopen" | "trash" | "restore",
    task: Pick<TaskRow, "id" | "ref">,
    { base: seen, request }: Partial<Again>,
  ): SendOptions {
    return {
      ...(kind === "finish" || kind === "trash"
        ? { overlay: { tasks: [{ id: task.id, remove: true }] } }
        : {}),
      ...(request === undefined ? {} : { request }),
      kept: (id) => ({
        kind,
        request: id,
        task: task.id,
        ref: task.ref,
        ...(seen === undefined ? {} : { base: seen }),
      }),
    };
  }

  /**
   * A write of one task through the store, in turn after the task's earlier writes. `call` gets the
   * base (`#baseFor`, decided when it is sent) and the store's request ID. `kept` is the action the
   * next load sends when the page goes before its turn.
   */
  #sendWith<T extends { as_of?: string; result?: unknown }>(
    task: string,
    fields: readonly string[],
    seen: string | undefined,
    call: (base: string | undefined, request: string) => Promise<T>,
    options: SendOptions = {},
  ): Write<T> {
    // Sent once the task's earlier writes and any undo or redo before it have their outcome.
    const waits = [this.#chains.get(task), this.#gate].filter((turn) => turn !== undefined);
    const ahead = allOf(waits);
    const { turn, made, call: mine } = this.#turn<T>(ahead);
    const note = (result: T) => {
      // A write that changed nothing wrote no field: its `as_of` is only the head.
      if (typeof result.as_of !== "string" || result.result === "no_change") return;
      this.#ownCommits.add(result.as_of);
      // The task's writes answer in turn, so this is its newest.
      for (const field of fields) this.#own.set(keyOf(task, field), result.as_of);
    };
    const sent = this.#deps.write(
      async (request) => {
        try {
          if (waits.length > 0 && !(await this.#turnOf(ahead, () => options.kept?.(request)))) {
            throw new NotSent();
          }
          // The same base for a second send with the same request ID: one intent, sent again.
          const base = this.#baseFor(task, fields, seen);
          const one = this.#call(request, () => call(base, request), note);
          made(one);
          if (options.request !== undefined) this.#decidedKept(request, one);
          return await one.answer;
        } catch (error) {
          made(undefined);
          throw error;
        }
      },
      options.overlay,
      options.request,
    );
    this.#mine.add(sent.request);
    this.#chains.set(task, turn);
    this.#release(sent.answer, () => {
      if (this.#chains.get(task) === turn) this.#chains.delete(task);
    });
    return { ...sent, call: mine };
  }

  /**
   * Keeps refused parts as not saved and says so; returns each part's line. A part of a kept edit
   * sent again (`retried`) stays that edit, with its ID and the base it was made at.
   */
  #refused(
    task: TaskRow,
    parts: readonly Change[],
    seen: string | undefined,
    error: unknown,
    say: Say,
    retried: readonly Unsaved[] = [],
  ): ReadonlyMap<Change, Unsaved> {
    const signedOut = this.#deps.failed(error);
    const problem = problemOf(error);
    const conflictOf = (change: Change) =>
      problem?.code === "conflict"
        ? (problem.conflicts.find((c) => change.fields.some((f) => f === c.field)) ??
          problem.conflicts[0])
        : undefined;
    // Each part under each field it writes: the control of any of them shows it, and a newer edit
    // of one field drops only its own part.
    const next = new Map(this.#state.unsaved);
    const lines = new Map<Change, Unsaved>();
    const sentAgain = (change: Change) =>
      retried.find((line) => line.change.fields.some((f) => change.fields.includes(f)));
    // Discarded elsewhere while it was on its way: the person let those words go.
    const discarded = (change: Change) => {
      const before = sentAgain(change);
      return before !== undefined && this.#letGo.has(before);
    };
    if (parts.length > 0 && parts.every(discarded)) {
      say(undefined);
      return lines;
    }
    parts = parts.filter((change) => !discarded(change));
    for (const change of parts) {
      const conflict = conflictOf(change);
      const before = sentAgain(change);
      const base = before === undefined ? seen : before.base;
      const unsaved: Unsaved = {
        id: before?.id ?? crypto.randomUUID(),
        task: task.id,
        ref: task.ref,
        field: change.fields[0] ?? "title",
        change,
        reason: conflict === undefined ? "failed" : "conflict",
        ...(base === undefined ? {} : { base }),
        ...(conflict === undefined ? {} : { by: conflict.by, at: Date.parse(conflict.at) }),
      };
      lines.set(change, unsaved);
      for (const each of change.fields) next.set(keyOf(task.id, each), unsaved);
    }
    this.#set({ ...this.#state, unsaved: next });
    if (signedOut) return lines;
    const first = parts[0];
    if (first === undefined) return lines;
    const conflict = conflictOf(first);
    const field = first.fields[0] ?? "title";
    const words = fieldWords(field);
    const text: Msg =
      conflict === undefined
        ? { id: "toast.notSaved", values: { field: { id: words } } }
        : {
            id: "toast.changedBy",
            values: { ...whoValues(conflict.by, this.#instances()), field: { id: words } },
          };
    // A finished task takes no edit until it is reopened, nor a deleted one until it is restored,
    // nor a space that takes no change at all: no action that would only fail again. The value
    // waits under its fact or the title, with Copy (Facts.tsx, Row.tsx, Unsaved.tsx).
    const readOnly = readOnlyText(error);
    if (readOnly !== undefined) {
      say({ kind: "error", text: readOnly });
      return lines;
    }
    if (problem?.cause === "TASK_NOT_ACTIVE" || problem?.cause === "DELETED") {
      say({ kind: "error", text });
      return lines;
    }
    say({
      kind: "error",
      text,
      action: {
        label: { id: conflict === undefined ? "toast.tryAgain" : "toast.applyMine" },
        run: () => {
          // Every part that still waits as this refusal kept it, as one edit again.
          const waiting = parts.filter(
            (part) => this.unsaved(task.id, part.fields[0] ?? "title") === lines.get(part),
          );
          const again = joinChanges(waiting);
          const kept = waiting.flatMap((part) => lines.get(part) ?? []);
          if (again === undefined || kept.length === 0) return;
          if (kept.some((line) => this.restored(line) || this.relevelled(line))) return;
          this.#again(task, again, kept);
        },
      },
    });
    return lines;
  }

  /** Drops the unsaved edit of a field, under every field it was kept for. */
  #forget(task: string, field: Field): void {
    const unsaved = this.#state.unsaved.get(keyOf(task, field));
    if (unsaved === undefined) return;
    const next = new Map(this.#state.unsaved);
    for (const each of unsaved.change.fields) next.delete(keyOf(task, each));
    next.delete(keyOf(task, field));
    this.#set({ ...this.#state, unsaved: next });
  }

  /** `row` is how the views show the task until `sent` is confirmed or refused. */
  #finishing(sent: Pick<Sent<unknown>, "settled">, row: TaskRow): void {
    this.#set({ ...this.#state, finishing: new Map(this.#state.finishing).set(row.id, row) });
    const done = () => {
      if (this.#state.finishing.get(row.id) !== row) return;
      const finishing = new Map(this.#state.finishing);
      finishing.delete(row.id);
      this.#set({ ...this.#state, finishing });
    };
    sent.settled.then(done, done);
  }

  #leave(row: TaskRow, who: { by?: string; at?: number }): void {
    const leaving = new Map(this.#state.leaving);
    leaving.set(row.id, { row, done: true, ...who });
    this.#set({ ...this.#state, leaving });
    const gone = this.#timers.set(() => {
      if (this.#state.leaving.get(row.id)?.done !== true) return;
      // The person's own check-off moves the list as the row leaves; another's leaves still.
      const moved = who.by === undefined ? this.#deps.moves?.() : undefined;
      if (who.by === undefined) this.#deps.left?.(row.id);
      this.#drop(row.id);
      moved?.();
    }, HOLD_MS);
    this.#holds.set(row.id, [gone]);
  }

  /** The deps' timers, or the window's. */
  get #timers(): NonNullable<EditDeps["timers"]> {
    return (
      this.#deps.timers ?? {
        set: (run: () => void, ms: number) => setTimeout(run, ms),
        clear: (handle: unknown) => {
          clearTimeout(handle as ReturnType<typeof setTimeout>);
        },
      }
    );
  }

  #drop(task: string): void {
    for (const handle of this.#holds.get(task) ?? []) this.#timers.clear(handle);
    this.#holds.delete(task);
    this.#checks.delete(task);
    if (!this.#state.leaving.has(task)) return;
    const next = new Map(this.#state.leaving);
    next.delete(task);
    this.#set({ ...this.#state, leaving: next });
  }

  /**
   * An undo or redo answered for these tasks (by reference). A row in its hold comes back
   * unchecked at once and stays until the feed brings its row back; a redone check-off holds
   * again.
   */
  #undone(refs: readonly string[], undone: boolean): void {
    const wanted = new Set(refs);
    for (const [id, entry] of this.#state.leaving) {
      if (!wanted.has(entry.row.ref)) continue;
      if (!undone) continue;
      // The feed brought the row back before the answer came: the live row shows it.
      if (this.#deps.rowOf(entry.row.ref)?.lifecycle === "active") {
        this.#drop(id);
        continue;
      }
      const next = new Map(this.#state.leaving);
      next.set(id, { ...entry, done: false });
      this.#set({ ...this.#state, leaving: next });
      for (const handle of this.#holds.get(id) ?? []) this.#timers.clear(handle);
      const back = this.#timers.set(() => {
        if (this.#state.leaving.get(id)?.done === false) this.#drop(id);
      }, RETURN_MS);
      this.#holds.set(id, [back]);
      this.#checks.delete(id);
    }
  }

  /** An undo or redo landed, or will not: the page stops moving with it. */
  #landed(request: string): void {
    this.#moving.get(request)?.();
    this.#moving.delete(request);
  }

  /** What the feed brought: others' changes for open editors, and rows back from an undo. */
  #heard(changes: readonly FeedChange[]): void {
    for (const change of changes) {
      this.#landed(change.request_id);
      // A request of this tab's whose outcome was unknown is decided: its outcome can be read.
      this.#calls.get(change.request_id)?.heard();
      if (change.type !== "task" || change.task === undefined) continue;
      const leaving = this.#state.leaving.get(change.task);
      const after = change.after as TaskRow | undefined;
      if (leaving !== undefined && !leaving.done && after?.lifecycle === "active") {
        this.#drop(change.task);
      }
      if (after !== undefined) this.#deps.actions?.settle(after);
      if (this.#mine.has(change.request_id)) continue;
      this.#marks += 1;
      for (const field of change.changed) {
        this.#remote.set(keyOf(change.task, field), {
          by: change.actor.label,
          kind: change.actor.kind,
          mark: this.#marks,
        });
      }
    }
  }

  /** Hands the browser what waits: the lines shown, and those sent again until decided. */
  #keep(): void {
    if (this.#deps.keeper === undefined) return;
    const { unsaved, retrying } = this.#state;
    this.#deps.keeper.save(retrying.size === 0 ? unsaved : new Map([...retrying, ...unsaved]));
  }

  /**
   * The one place a write of the person's gets its place on Undo: at once, in the order the person
   * acted, until its decision settles it (`#settle`). A refusal, or a request that was never sent,
   * made no step; one whose outcome is unknown keeps its place until its decision comes late.
   */
  #stepped(
    sent: Pick<Sent<unknown>, "request" | "answer">,
    task?: Pick<TaskRow, "id" | "ref"> & { readonly title?: string },
    did: Pick<StepOn, "act" | "field"> = {},
  ): void {
    this.#undoable.push(sent);
    if (task !== undefined) {
      this.#stepTask.set(sent, {
        task: task.id,
        ref: task.ref,
        ...(task.title === undefined ? {} : { title: task.title }),
        ...did,
      });
    }
    const settle = (decision: Decision<unknown>) => {
      this.#settle(sent, decision);
    };
    this.#places.set(sent.request, settle);
    sent.answer.then(
      (value) => {
        settle({ ok: true, value });
      },
      (error: unknown) => {
        if (error instanceof NotSent || this.#decided(error)) settle({ ok: false, error });
      },
    );
  }

  /**
   * A write's decision, once: its commit when storage made it the person's newest step on Undo, in
   * the place the service took it; else it leaves Undo.
   */
  #settle(place: Named, decision: Decision<unknown>): void {
    if (typeof place === "string" || this.#stepOf.has(place)) return;
    if (typeof place !== "string") this.#places.delete(place.request);
    const value = decision.ok ? (decision.value as { step?: unknown; as_of?: unknown }) : {};
    if (typeof value.step !== "string") {
      this.#stepOf.set(place, null);
      this.#undoable = this.#undoable.filter((step) => step !== place);
      return;
    }
    this.#stepOf.set(place, value.step);
    if (!this.#undoable.includes(place)) return;
    if (typeof value.as_of === "string") this.#inOrder(place, positionOf(value.as_of));
    this.#confirmed(place);
  }

  /**
   * A new step: it ends Redo, as storage did. A toast's Undo names its own step, which is no longer
   * the newest: its words stay, its buttons go, and Ctrl+Z still reaches it. The step's own toast,
   * if it still shows, offers its Undo now.
   */
  #confirmed(place: Named): void {
    this.#era += 1;
    this.#redoable = [];
    const offer = this.#offer;
    this.#offer = undefined;
    if (offer !== undefined && offer.key === this.#toasts) {
      for (const listener of this.#toastListeners) {
        listener({ key: offer.key, kind: "info", text: offer.text });
      }
    }
    const waiting = this.#waiting;
    if (waiting?.place !== place || waiting.toast.key !== this.#toasts) return;
    this.#waiting = undefined;
    this.#offer = { ...waiting.toast, action: this.#undoOf(place) };
    for (const listener of this.#toastListeners) listener(this.#offer);
  }

  /**
   * Shows `toast` for the write of `place`: with its Undo while that write is the newest step;
   * without, until its decision, when it gets its Undo if it still shows; as words alone once the
   * write made no step or a newer step came.
   */
  #offered(place: Named, toast: Omit<Toast, "key">): Toast {
    const decided = typeof place === "string" ? place : this.#stepOf.get(place);
    if (decided === undefined) {
      const shown = this.#toast(toast);
      this.#waiting = { place, toast: shown };
      return shown;
    }
    const newest = this.#undoable.findLast(
      (step) => typeof step === "string" || typeof this.#stepOf.get(step) === "string",
    );
    return this.#toast(
      decided !== null && newest === place
        ? { ...toast, action: this.#undoOf(place) }
        : { kind: "info", text: toast.text },
    );
  }

  /** A toast's Undo of `place`'s step. */
  #undoOf(place: Named): ToastAction {
    return {
      label: { id: "toast.undo" },
      run: () => {
        void this.undo(place);
      },
    };
  }

  /**
   * Steps are made in the order the service takes them, which is not always the order they were
   * sent: a new task goes out at once, while an edit waits behind the same task's earlier one. The
   * list follows the service, so Ctrl+Z asks for the step the service has as the newest.
   */
  #inOrder(step: Named, at = this.#stepAt.get(step)): void {
    if (at === undefined) return;
    this.#stepAt.set(step, at);
    let i = this.#undoable.indexOf(step);
    if (i < 0) return;
    const list = this.#undoable.filter((other) => other !== step);
    const pos = (n: number) => (list[n] === undefined ? undefined : this.#stepAt.get(list[n]));
    while (i > 0 && earlier(at, pos(i - 1))) i -= 1;
    while (i < list.length && earlier(pos(i), at)) i += 1;
    list.splice(i, 0, step);
    this.#undoable = list;
  }

  /** Whether an undo or a redo got no decision from the service: its step stays to try again. */
  #retryable(error: unknown): boolean {
    return (
      !(error instanceof UnknownCommit || error instanceof AlreadyDone) && !this.#decided(error)
    );
  }

  /** After an Undo or a Redo: the two side by side, each in its place also when it has no step. */
  #pair(): Pick<Toast, "action" | "second"> {
    return {
      action: {
        label: { id: "toast.undo" },
        run: () => {
          void this.undo();
        },
        ...(this.#undoable.length === 0 ? { disabled: true } : {}),
      },
      second: {
        label: { id: "toast.redo" },
        run: () => {
          void this.redo();
        },
        ...(this.#redoable.length === 0 ? { disabled: true } : {}),
      },
    };
  }

  #toast(toast: Omit<Toast, "key">): Toast {
    this.#toasts += 1;
    const shown: Toast = { ...toast, key: this.#toasts };
    this.#offer = shown.action === undefined && shown.second === undefined ? undefined : shown;
    this.#waiting = undefined;
    for (const listener of this.#toastListeners) listener(shown);
    return shown;
  }

  /** Takes a toast away, if it is still the one shown. */
  #untoast(toast: Toast): void {
    if (toast.key !== this.#toasts) return;
    for (const listener of this.#toastListeners) listener(undefined);
  }

  #set(state: EditState): void {
    const before = this.#state;
    this.#state = state;
    if (state.unsaved !== before.unsaved || state.retrying !== before.retrying) this.#keep();
    for (const listener of this.#listeners) listener();
  }
}

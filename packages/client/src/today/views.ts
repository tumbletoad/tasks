// The views of the side menu as pure functions of the live rows, so membership and the counts are
// unit tests. Today's numbers are `dayNumbersOf`, its sections `todayOf`; each list's grouping is
// `VIEW_LIST`.
//
// - The lists of open tasks each hold what one rule says (`holds`). A task's kind is New by its
//   flag, else its status: Open, Review, Blocked and Backlog (Open also a status with no list of
//   its own). The Inbox holds what is New or in Review, All every open task.
// - Completed, Agents, Activity and the Trash read data the live store does not hold (completed and
//   removed tasks are never in it): Completed and the Trash are paged queries, Agents the tab's
//   change log, Activity the service's lines of what agents did.
//
// A view's name, a Today section's heading and a view's empty line are keys, never words: each app
// maps them to its own.
import { routineWait, type AgentChange, type RoutineRow, type TaskRow } from "../store/rows.ts";
import { isUnder, trail, type Nodes } from "../store/tree.ts";
import { flatGroups, groupTasks, personGroups, type Group, type GroupTasks } from "./groups.ts";
import {
  byDue,
  byText,
  countedStatus,
  dateOf,
  dayNumber,
  dayOf,
  dueDayOf,
  dueKey,
  localDate,
  priorityOf,
} from "@ttasks/contracts/day";
import type { Clock } from "./dates.ts";
import { DEFAULT_STATUSES } from "@ttasks/contracts/preferences";

/** The status lists, in the order of the statuses. */
const STATUS_VIEWS = DEFAULT_STATUSES;
type StatusView = (typeof STATUS_VIEWS)[number];

/**
 * The side menu's pages: the lists used all day, then More with the other lists, then the pages
 * that are not lists of tasks.
 */
export const MENU = {
  top: ["today", "inbox", "open"],
  more: [
    "all",
    "new",
    ...STATUS_VIEWS.filter((view): view is Exclude<StatusView, "open"> => view !== "open"),
    "completed",
    "trash",
  ],
  pages: ["routines", "agents", "activity", "library"],
} as const;

/** Every view, in the side menu's order. */
export const VIEWS = [...MENU.top, ...MENU.more, ...MENU.pages] as const;
export type View = (typeof VIEWS)[number];

/** The landing view of a space: Today, a preference later. */
export const LANDING: View = "today";

/** The lists of open tasks: each is a filter of the live rows, and shows its count. */
export const COUNTED = ["inbox", "all", "new", ...STATUS_VIEWS] as const;
export type CountedView = (typeof COUNTED)[number];

export const VIEW_LABEL: { readonly [V in View]: `nav.${V}` } = {
  today: "nav.today",
  inbox: "nav.inbox",
  open: "nav.open",
  all: "nav.all",
  new: "nav.new",
  blocked: "nav.blocked",
  review: "nav.review",
  backlog: "nav.backlog",
  routines: "nav.routines",
  completed: "nav.completed",
  agents: "nav.agents",
  activity: "nav.activity",
  library: "nav.library",
  trash: "nav.trash",
};

export const isView = (value: string): value is View =>
  (VIEWS as readonly string[]).includes(value);

export const isCounted = (view: View): view is CountedView =>
  (COUNTED as readonly string[]).includes(view);

/**
 * A task's kind: New by its flag, else its status's list. A status of the space's own that has no
 * list of its own is Open, so no open task is in no list.
 */
function kindOf(task: TaskRow): "new" | StatusView {
  const status = countedStatus(task);
  return status === null ? "new" : (STATUS_VIEWS.find((view) => view === status) ?? "open");
}

/** Whether a list holds a task: the one rule of each list. */
export function holds(view: CountedView, task: TaskRow): boolean {
  switch (view) {
    case "all":
      return true;
    case "inbox": {
      const kind = kindOf(task);
      return kind === "new" || kind === "review";
    }
    default:
      return kindOf(task) === view;
  }
}

/** The side menu's counts, from the open tasks. */
export function viewCounts(tasks: Iterable<TaskRow>): Readonly<Record<CountedView, number>> {
  const counts = Object.fromEntries(COUNTED.map((view) => [view, 0])) as Record<
    CountedView,
    number
  >;
  for (const task of tasks) {
    for (const view of COUNTED) if (holds(view, task)) counts[view] += 1;
  }
  return counts;
}

/**
 * What a list's content area lists: the tasks it holds. Undefined for a view whose list is not a
 * filter of the open tasks: Today has sections (`todayOf`), Completed and Agents read data the live
 * store does not hold.
 */
export function viewFilter(view: View): ((task: TaskRow) => boolean) | undefined {
  if (isCounted(view)) return (task) => holds(view, task);
  return undefined;
}

/**
 * The open tasks under each area and each project, by ID: what their views list (`underFilter`).
 * An area's count holds its projects' tasks.
 */
export function groupCounts(tasks: Iterable<TaskRow>, nodes: Nodes): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const task of tasks) {
    for (const node of trail(nodes, task.parent))
      counts.set(node.id, (counts.get(node.id) ?? 0) + 1);
  }
  return counts;
}

/** What a view's sidebar entry shows besides its name and icon. */
export interface SidebarEntry {
  /** Counted views only, and only once the rows are known. */
  readonly count?: number;
  /** Shown quieter, without a count: it holds nothing. */
  readonly empty: boolean;
}

/**
 * Every view's entry, in `VIEWS` order, whatever it holds: people find these by position. Without
 * counts (no snapshot yet) no entry claims a number or emptiness it does not know.
 */
export function sidebarEntries(
  counts: Readonly<Record<CountedView, number>> | undefined,
): ReadonlyMap<View, SidebarEntry> {
  return new Map(
    VIEWS.map((view): [View, SidebarEntry] => {
      if (counts === undefined || !isCounted(view)) return [view, { empty: false }];
      const count = counts[view];
      return [view, { count, empty: count === 0 }];
    }),
  );
}

/** How a list groups its rows: each grouping states some facts in its headings. */
export type Grouping =
  /** One flat list, or Today's sections: no fact is stated. */
  | "flat"
  /** Area headings, then project labels (All, Open, Backlog, the skeleton's lists). */
  | "area"
  /** Project labels inside one area (the area view). */
  | "project"
  /** Person labels (Blocked). */
  | "person";

/** How a list shows what it holds, and the line it shows when it holds nothing. */
export interface ViewList {
  /** What the grouping states, so the rows leave it out. */
  readonly grouping: Grouping;
  readonly group: GroupTasks;
  /** The empty line's key. */
  readonly empty: `view.empty.${CountedView}`;
}

/**
 * The Inbox: what is New, then what waits in Review, each newest first under its list's name, so a
 * person sees which rows wait to be sorted and which wait for their look.
 */
export const inboxGroups: GroupTasks = (tasks, nodes) => {
  const list = [...tasks];
  return (["new", "review"] as const).flatMap((kind): Group[] =>
    flatGroups(
      list.filter((task) => kindOf(task) === kind),
      nodes,
    ).map((group) => ({
      key: kind,
      kind: "label",
      label: VIEW_LABEL[kind],
      ...(kind === "review" ? { implies: ["status"] } : {}),
      sections: group.sections.map((section) => ({ ...section, key: kind })),
    })),
  );
};

export const VIEW_LIST: Readonly<Record<CountedView, ViewList>> = {
  inbox: { grouping: "flat", group: inboxGroups, empty: "view.empty.inbox" },
  // As Open: area headings, then project labels.
  all: { grouping: "area", group: groupTasks, empty: "view.empty.all" },
  // Flat, newest first: quick captures wait here to be sorted.
  new: { grouping: "flat", group: flatGroups, empty: "view.empty.new" },
  open: { grouping: "area", group: groupTasks, empty: "view.empty.open" },
  // By who or what blocks it, the group's heading.
  blocked: { grouping: "person", group: personGroups, empty: "view.empty.blocked" },
  // Flat, newest first.
  review: { grouping: "flat", group: flatGroups, empty: "view.empty.review" },
  backlog: { grouping: "area", group: groupTasks, empty: "view.empty.backlog" },
};

/**
 * An area's or a project's view: every open task under it, its projects' included, whatever area
 * its address names.
 */
export function underFilter(nodes: Nodes, node: string): (task: TaskRow) => boolean {
  return (task) => isUnder(nodes, task.parent, node);
}

// ---------------------------------------------------------------------------------------------
// Today: a few numbers about the day, then Focus, This week, Next and Changes. A task appears in the
// first section that selects it and in no other, so the sections are disjoint by construction:
// each section takes only what the sections before it left. Computed from the task rows in the
// client, never by a model: Today reads what the space holds (a star is `focus_on`, a plan is
// `planned_for`) and decides nothing about it. Focus and This week are day.ts's Today and week,
// the rule an agent's status follows too.

export type TodaySection = "focus" | "week" | "next" | "changes";

export const TODAY_LABEL: { readonly [S in TodaySection]: `today.${S}` } = {
  focus: "today.focus",
  week: "today.week",
  next: "today.next",
  changes: "today.changes",
};

/** Next's length until the preference `today.next_limit` reaches the page. */
const NEXT_LIMIT = 3;
/** Changes shows at most this many lines. */
export const CHANGES_LIMIT = 5;
/** A change older than this drops off Changes. */
export const CHANGES_DAYS = 7;

const DAY_MS = 86_400_000;

/** An agent's change to a task, as far as the page knows it. */
export type TaskChange = AgentChange;

export interface TodayOptions {
  /** Next's length (`today.next_limit`). */
  readonly nextLimit?: number;
  /** Agents' changes, newest first: Changes lists the tasks no section above holds. */
  readonly changes?: readonly TaskChange[];
  /** The routines the page holds: those you do, by their open time, in Focus and This week. */
  readonly routines?: Iterable<RoutineRow>;
}

interface TodaySectionRows {
  readonly key: TodaySection;
  readonly tasks: readonly TaskRow[];
  /** Focus's and This week's routines, in the day's order, when it has any. */
  readonly routines?: readonly RoutineRow[];
}

export interface Today {
  /** The sections that have rows, in order. */
  readonly sections: readonly TodaySectionRows[];
}

type Order = (a: TaskRow, b: TaskRow) => number;

/** Next selects it (when no section above does): open, not in the Inbox. */
export const inNext = (task: TaskRow): boolean =>
  task.lifecycle === "active" && task.status === "open" && !task.inbox;

/** Next: priority, then due date (undated last), then the space's order, then age. */
const nextOrder =
  (clock: Clock): Order =>
  (a, b) =>
    priorityOf(a) - priorityOf(b) ||
    byDue(dueKey(a, clock), dueKey(b, clock)) ||
    byText(a.position, b.position) ||
    a.created_at - b.created_at ||
    byText(a.id, b.id);

/**
 * The first `n` of a list in an order, in that order: one pass that keeps the best `n`, so Next
 * costs a scan of the open tasks, not a sort of them.
 */
function first(list: readonly TaskRow[], n: number, order: Order): TaskRow[] {
  const best: TaskRow[] = [];
  if (n <= 0) return best;
  for (const task of list) {
    const last = best.at(-1);
    if (best.length === n && last !== undefined && order(task, last) >= 0) continue;
    let at = best.length;
    while (at > 0) {
      const before = best[at - 1];
      if (before === undefined || order(task, before) >= 0) break;
      at -= 1;
    }
    best.splice(at, 0, task);
    if (best.length > n) best.pop();
  }
  return best;
}

/** Today's numbers that the open tasks give: each counts what the page it links to lists. */
export interface DayNumbers {
  /** Due before today: what `is:overdue` finds. */
  readonly late: number;
  /** The routines you do that Today shows as late: their open time's day has passed. */
  readonly lateRoutines: number;
  /** Due today, at any time of it: what `due:today` finds open. */
  readonly dueToday: number;
  /** The routines you do that Today shows whose time is today. */
  readonly dueRoutines: number;
  /** What the Blocked view lists. */
  readonly blocked: number;
}

export function dayNumbersOf(
  tasks: Iterable<TaskRow>,
  clock: Clock,
  routines: Iterable<RoutineRow> = [],
): DayNumbers {
  // An agent's routine that needs the person stands on Today, but its time is the agent's to do.
  const shown = routinesOf(routines, clock).today.filter((r) => r.by === "you");
  const lateRoutines = shown.filter((r) => (dueDayOf(r, clock) ?? "") < clock.today).length;
  const dueRoutines = shown.filter((r) => dueDayOf(r, clock) === clock.today).length;
  let late = 0;
  let dueToday = 0;
  let blocked = 0;
  for (const task of tasks) {
    if (task.lifecycle !== "active") continue;
    const due = dueDayOf(task, clock);
    if (due !== undefined && due < clock.today) late += 1;
    else if (due === clock.today) dueToday += 1;
    if (holds("blocked", task)) blocked += 1;
  }
  return { late, lateRoutines, dueToday, dueRoutines, blocked };
}

/** The first day of the week `today` is in: Monday. */
export function weekStartOf(today: string): string {
  const day = dayNumber(today) ?? 0;
  // Day 0 (1970-01-01) was a Thursday: Monday is 3 days after it in the cycle.
  return dateOf(day - ((day + 3) % 7));
}

/**
 * Today from the open tasks: Focus, This week, then the first `nextLimit` open tasks left as Next,
 * and Changes, the tasks agents changed that no section above holds, newest first.
 */
export function todayOf(tasks: Iterable<TaskRow>, clock: Clock, options: TodayOptions = {}): Today {
  const nextLimit = options.nextLimit ?? NEXT_LIMIT;
  const all = new Map<string, TaskRow>();
  for (const task of tasks) if (task.lifecycle === "active") all.set(task.id, task);
  const { today: focus, week } = dayOf(all.values(), clock);
  const dated = new Set([...focus, ...week]);
  const open = [...all.values()].filter((task) => !dated.has(task) && inNext(task));

  // A task keeps its one section: Next's candidates are the open tasks outside the Inbox that
  // neither section above selected, and Changes takes none of the sections above.
  const next = first(open, nextLimit, nextOrder(clock));
  const above = new Set([...focus, ...week, ...next].map((t) => t.id));
  const since = clock.now - CHANGES_DAYS * DAY_MS;
  const changed: TaskRow[] = [];
  for (const change of options.changes ?? []) {
    if (changed.length >= CHANGES_LIMIT) break;
    if (change.at < since || above.has(change.task)) continue;
    const task = all.get(change.task);
    if (task === undefined) continue;
    above.add(change.task);
    changed.push(task);
  }

  const days = routinesOf(options.routines ?? [], clock);
  const sections: TodaySectionRows[] = [];
  const add = (
    key: TodaySection,
    rows: readonly TaskRow[],
    routines: readonly RoutineRow[] = [],
  ) => {
    if (rows.length > 0 || routines.length > 0) {
      sections.push({ key, tasks: rows, ...(routines.length === 0 ? {} : { routines }) });
    }
  };
  add("focus", focus, days.today);
  add("week", week, days.week);
  add("next", next);
  add("changes", changed);
  return { sections };
}

/**
 * The routines you do on Today, by their open time as a task's due date counts: in This week before
 * its day, on Today on the day, and late there until it is checked off or skipped. However many
 * times were missed, it is one row: its open time is the oldest still to do. A paused or finished
 * routine is on neither. An agent's is on Today only while its time needs you: its run asked you, or
 * ended without its done.
 */
function routinesOf(
  routines: Iterable<RoutineRow>,
  clock: Clock,
): { today: RoutineRow[]; week: RoutineRow[] } {
  const days = new Map<string, RoutineRow>();
  const asDays = [];
  const needed: RoutineRow[] = [];
  for (const r of routines) {
    if (r.lifecycle !== "active" || r.paused || r.deleted_at !== undefined) continue;
    if (r.by !== "you") {
      const wait = routineWait(r);
      // An extra run's end leaves its place by its time: only its own time's run puts it here.
      if (wait === "asks" || (wait === "unfinished" && r.run_extra !== true)) needed.push(r);
      continue;
    }
    days.set(r.id, r);
    asDays.push({
      id: r.id,
      lifecycle: "active",
      status: "open",
      inbox: false,
      priority: r.priority,
      ...(r.due_at === undefined ? { due_date: r.due_date } : { due_at: r.due_at }),
      created_at: 0,
    });
  }
  const { today, week } = dayOf(asDays, clock);
  const rows = (list: readonly { id: string }[]) =>
    list.flatMap((d) => {
      const row = days.get(d.id);
      return row === undefined ? [] : [row];
    });
  return { today: [...needed, ...rows(today)], week: rows(week) };
}

// ---------------------------------------------------------------------------------------------
// Agents' "Recent": the tasks an agent or a routine changed in the last seven days (the change log
// Today's Changes reads) and those whose newest background run ended in them (the row's `ran`: a run
// that changes nothing writes no change), newest first, one group per day of the later of the two.
// A task the agent finished stays, with the newest row the page has of it; a deleted one leaves.

export interface RecentDay {
  /** `YYYY-MM-DD` on the viewer's calendar. */
  readonly date: string;
  readonly tasks: readonly TaskRow[];
}

/** The tasks agents changed or ran on, by the day of the newest of that, newest first. */
export function recentOf(
  changes: readonly TaskChange[],
  tasks: ReadonlyMap<string, TaskRow>,
  clock: Pick<Clock, "now" | "timeZone">,
): RecentDay[] {
  const since = clock.now - CHANGES_DAYS * DAY_MS;
  const newest = new Map<string, { readonly task: TaskRow; readonly at: number }>();
  const add = (task: TaskRow, at: number): void => {
    if (task.deleted_at !== undefined || at < since) return;
    const held = newest.get(task.id);
    if (held === undefined || at > held.at) newest.set(task.id, { task, at });
  };
  for (const change of changes) {
    const task = tasks.get(change.task) ?? change.row;
    if (task !== undefined) add(task, Math.max(change.at, task.ran?.at ?? change.at));
  }
  for (const task of tasks.values()) if (task.ran !== undefined) add(task, task.ran.at);
  const days: { date: string; tasks: TaskRow[] }[] = [];
  for (const { task, at } of [...newest.values()].sort((a, b) => b.at - a.at)) {
    const date = localDate(at, clock.timeZone);
    const last = days.at(-1);
    if (last?.date === date) last.tasks.push(task);
    else days.push({ date, tasks: [task] });
  }
  return days;
}

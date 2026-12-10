// The row function: every row in every view comes from `renderRow(row, ctx)`, a pure
// function of one task's data and the view it is shown in. It decides what the row shows, in which
// order, and what it leaves out because the view or its group already says it (`ctx.implied`); the
// accessible description leaves the same facts out. Its result holds message IDs with their values,
// never formatted text, so the catalogue decides the words and the cases are tests of
// plain data.
//
// Anatomy, inline start to end: marker, check, title (+ status chip) and summary (+ area dot and
// project on views that mix areas), then fixed columns: due, age, priority, effort, sources,
// folder, star, launch. Every column keeps its width when it is empty, so columns line up on every row.
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import type { MessageId } from "../i18n/intl.tsx";
import type { TaskRow } from "@ttasks/client/store";
import type { EffortLevel } from "@ttasks/contracts/preferences";
import { dayNumber, isStarred, localDate } from "@ttasks/contracts/day";
import { formatDay, formatInstant, type Clock, type Grouping } from "@ttasks/client/today";
import { LINK_SCHEMES } from "../links.ts";
import { launchOf, type BusyOf, type LaunchBlock, type LaunchModel } from "./launch.ts";

/** A message's values: plain values, or other messages that are formatted first. */
type MsgValues = Readonly<Record<string, string | number | Msg>>;

/** A message of the catalogue with its values. */
export interface Msg {
  readonly id: MessageId;
  readonly values?: MsgValues;
}

const STATUS_WORDS: Readonly<Record<string, Msg["id"]>> = {
  open: "status.open",
  blocked: "status.blocked",
  review: "status.review",
  backlog: "status.backlog",
};

/** A status in words: the catalogue's for the four of every space, else its own key. */
export const statusWords = (status: string): Msg | string => {
  const id = STATUS_WORDS[status];
  return id === undefined ? status : { id };
};

/** The views a row appears in. Search joins with its step. */
export type RowView =
  | "today"
  | "inbox"
  | "all"
  | "new"
  | "open"
  | "blocked"
  | "review"
  | "backlog"
  | "area"
  | "completed"
  | "agents"
  | "trash";

/** A fact a view or group may already state, so the row leaves it out. */
export type Fact = "area" | "project" | "status" | "blocked_on" | "due";

export interface RowContext {
  readonly view: RowView;
  /** What the view or the row's group already states. */
  readonly implied: ReadonlySet<Fact>;
  /** The view mixes areas: the summary line starts with the area dot and the project. */
  readonly mixesAreas: boolean;
  readonly clock: Clock;
  /** The space's effort levels, whose time and line a task's effort tip says. */
  readonly efforts: readonly EffortLevel[];
}

/** A level's name, time and line, as its tip says them: "M, about 4 hours. One long sitting". */
export function levelMsg(level: EffortLevel): Msg {
  return {
    id: "effort.level",
    values: {
      name: level.key,
      timed: level.time === undefined ? "no" : "yes",
      time:
        level.time === undefined
          ? ""
          : { id: "effort.time", values: { amount: level.time.amount, unit: level.time.unit } },
      described: level.about === undefined ? "no" : "yes",
      about: level.about ?? "",
    },
  };
}

/** A task's level: the space's of its name, a bare name the space lost, none when unsized. */
export const effortLevelOf = (
  effort: string | undefined,
  efforts: readonly EffortLevel[],
): EffortLevel | undefined =>
  effort === undefined || effort === ""
    ? undefined
    : (efforts.find((level) => level.key === effort) ?? { key: effort });

/** The status a view lists, which its rows therefore never repeat. */
const VIEW_STATUS: Readonly<Partial<Record<RowView, string>>> = {
  open: "open",
  blocked: "blocked",
  review: "review",
  backlog: "backlog",
};

/**
 * The row context of a view with its grouping. A status view states its status;
 * area headings state the area and project, project labels the project (and the area view its
 * area), person labels the blocked person. A view whose rows come from several areas without area
 * headings mixes areas.
 */
export function contextFor(
  view: RowView,
  grouping: Grouping,
  clock: Clock,
  efforts: readonly EffortLevel[],
  extra: readonly Fact[] = [],
): RowContext {
  const implied = new Set<Fact>(extra);
  if (VIEW_STATUS[view] !== undefined) implied.add("status");
  if (grouping === "area") implied.add("area").add("project");
  if (grouping === "project") implied.add("project");
  if (view === "area") implied.add("area");
  if (grouping === "person") implied.add("blocked_on");
  return {
    view,
    implied,
    mixesAreas: !implied.has("area"),
    clock,
    efforts,
  };
}

/** A source of the task, as the page will get it with its row. */
export interface SourceFact {
  /** mail, chat, ticket, pr, issue, doc, calendar, crash, book, session or link. */
  readonly kind: string;
  /** The source's own text: "Wrong appointment times since Sunday · Ana Reyes". */
  readonly text: string;
  readonly url?: string;
}

/** Where the task's folder is on this machine (place resolution). */
export type PlaceFact =
  | { readonly kind: "here" }
  | { readonly kind: "missing" }
  | { readonly kind: "elsewhere"; readonly machine: string }
  | { readonly kind: "work_folder" };

/**
 * The row's marker: an agent changed the task, a run needs the person's input, or a run
 * works on it in the background.
 */
export type MarkerFact =
  | {
      readonly kind: "changed";
      readonly by: string | Msg;
      readonly what?: string;
      readonly at: number;
    }
  | { readonly kind: "needs_input"; readonly by: string | Msg }
  | { readonly kind: "working"; readonly by: string | Msg };

/** Everything the row function reads about one task. */
export interface RowInput {
  readonly task: TaskRow;
  /** The task's area: its title and colour slot. */
  readonly area?: { readonly title: string; readonly slot: number };
  readonly project?: { readonly title: string };
  /** A subtask's task above it, when the page holds it. */
  readonly above?: { readonly title: string };
  /** Drawn indented under its task in the list: that row names the place. */
  readonly nested?: boolean;
  /** The instances for the space, in Settings' order. */
  readonly instances: readonly Instance[];
  /** The instances the space last opened a task in and ran one with here. */
  readonly last?: LastUsed;
  /** What busies each agent app with the task on this machine; none: every one is ready. */
  readonly busy?: BusyOf;
  readonly sources?: readonly SourceFact[];
  /** How many sources the task has beyond `sources` (the compact row carries the first three). */
  readonly sourcesMore?: number;
  readonly place?: PlaceFact;
  readonly marker?: MarkerFact;
  /** The task's composer holds words the person has not sent. */
  readonly draft?: boolean;
  /** Something the person did to the task waits as not done yet (edit/KeptActions.tsx). */
  readonly notDone?: boolean;
  readonly launchBlock?: LaunchBlock;
  /** When the task's current wait began, in ms since the epoch: Blocked's age column counts from it. */
  readonly blockedSince?: number;
}

/** Late, due today, within the week, later; finished in Completed. */
type DueTone = "late" | "today" | "soon" | "later" | "done";

/**
 * A visible button on the row that moves the task out of the view: "Move to Blocked" in the
 * Inbox clears the flag and keeps the status, "Back to Open" in Review sets the status to open.
 */
export type RowMove = "triage" | "reopen";

export interface RowModel {
  readonly id: string;
  readonly ref: string;
  readonly title: string;
  /** The checkbox's name: "Done: <title>" and its priority, or "Dropped: <title>" for a dropped task. */
  readonly done: Msg;
  /** At most one: a run's or an agent's state first, then the person's own unsent words. */
  readonly marker?: { readonly kind: MarkerFact["kind"] | "draft"; readonly tip: Msg };
  /** The inline status chip, when the view does not imply the status. */
  readonly chip?: {
    readonly kind: "blocked" | "review" | "backlog" | "other";
    readonly text: Msg;
    /** A blocked chip names its person, with the person glyph. */
    readonly person: boolean;
  };
  /** The summary line's prefix on views that mix areas: the area dot and the project or area. */
  readonly prefix?: { readonly slot?: number; readonly text: string };
  readonly summary?: string;
  /** A finished task's line in the place of the summary: how it ended (`TaskRow.ending`). */
  readonly ending?: string;
  readonly due?: {
    readonly text: Msg;
    readonly tone: DueTone;
    readonly tip: Msg;
  };
  /** Absent in Completed, whose row shows the completion date instead. */
  readonly age?: { readonly text: Msg; readonly tip: Msg };
  /** Drawn on the check circle, and said in its name and its tip. */
  readonly priority?: Priority;
  /** The effort estimate's key, as the space's scale names it. */
  readonly effort?: { readonly key: string; readonly tip: Msg };
  /** The view's own move out of it, as a visible button. */
  readonly move?: { readonly kind: RowMove; readonly text: Msg };
  readonly sources: {
    readonly shown: readonly (SourceFact & { readonly href?: string; readonly tip: Msg })[];
    readonly more?: Msg;
  };
  readonly folder: {
    readonly state: "empty" | PlaceFact["kind"];
    readonly tip?: Msg;
  };
  readonly starred: boolean;
  readonly launch: LaunchModel & { readonly tip: Msg };
  /** The accessible description, in a fixed order. */
  readonly description: readonly Msg[];
}

const msg = (id: MessageId, values?: MsgValues): Msg =>
  values === undefined ? { id } : { id, values };

const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

/**
 * A date's parts as the catalogue orders them (the compact forms come from the catalogue
 * per locale): Intl gives the names, the message gives the order.
 */
function parts(date: string, clock: Clock) {
  return {
    day: Number(date.slice(8, 10)),
    year: date.slice(0, 4),
    sameYear: date.slice(0, 4) === clock.today.slice(0, 4),
    weekday: formatDay(date, clock.locale, { weekday: "long" }),
    weekdayShort: formatDay(date, clock.locale, { weekday: "short" }),
    month: formatDay(date, clock.locale, { month: "long" }),
    monthShort: formatDay(date, clock.locale, { month: "short" }),
  };
}

/** "Friday 13 November", with the year when it is not this year. */
function fullDate(date: string, clock: Clock): Msg {
  const p = parts(date, clock);
  return p.sameYear
    ? msg("row.fullDate", { weekday: p.weekday, day: p.day, month: p.month })
    : msg("row.fullDateYear", { weekday: p.weekday, day: p.day, month: p.month, year: p.year });
}

/**
 * How many days off a date shows its month and year instead of its day and month: a day and month
 * alone read as the coming one, and past ten months the month says more than the day. The year
 * form is also what keeps every date inside the due column.
 */
const FAR_DAYS = 300;

/**
 * The compact day of a date relative to today: "Today", "Tomorrow", "Sat 14" within
 * six days, "21 Nov" later, "Sep 2027" from ten months off. Past days give their date.
 */
function compactDay(date: string, clock: Clock): { text: Msg; days: number } {
  const day = dayNumber(date) ?? 0;
  const days = day - (dayNumber(clock.today) ?? 0);
  if (days === 0) return { text: msg("row.today"), days };
  if (days === 1) return { text: msg("row.tomorrow"), days };
  const p = parts(date, clock);
  if (days > 1 && days <= 6) {
    return { text: msg("row.weekday", { weekday: p.weekdayShort, day: p.day }), days };
  }
  return {
    text:
      Math.abs(days) < FAR_DAYS
        ? msg("row.date", { day: p.day, month: p.monthShort })
        : msg("row.monthYear", { month: p.monthShort, year: p.year }),
    days,
  };
}

type DueModel = NonNullable<RowModel["due"]>;

/** The due column: never colour alone, the text says late or soon. */
function dueOf(task: TaskRow, ctx: RowContext): { model: DueModel; describe: Msg } | undefined {
  const { clock } = ctx;
  if (task.due_at !== undefined) {
    const date = localDate(task.due_at, clock.timeZone);
    const full = fullDate(date, clock);
    const time = formatInstant(task.due_at, clock, TIME);
    const days = (dayNumber(date) ?? 0) - (dayNumber(clock.today) ?? 0);
    const tip = msg("row.dueAtTip", { date: full, time });
    if (days === 0) {
      const late = task.due_at < clock.now;
      return {
        model: { text: msg("row.time", { time }), tone: late ? "late" : "today", tip },
        describe: msg(late ? "row.desc.lateToday" : "row.desc.dueAt", { date: full, time }),
      };
    }
    return dueDay(date, full, days, tip, clock);
  }
  if (task.due_date !== undefined && dayNumber(task.due_date) !== undefined) {
    const full = fullDate(task.due_date, clock);
    const days = (dayNumber(task.due_date) ?? 0) - (dayNumber(clock.today) ?? 0);
    return dueDay(task.due_date, full, days, msg("row.dueTip", { date: full }), clock);
  }
  return undefined;
}

/**
 * How late, in at most two digits so it fits the due column: days, then weeks from 100 days, then
 * years. The description says the days in full.
 */
function lateText(days: number): Msg {
  if (days < 100) return msg("row.late", { days });
  if (days < 700) return msg("row.lateWeeks", { weeks: Math.floor(days / 7) });
  return msg("row.lateYears", { years: Math.floor(days / 365) });
}

function dueDay(
  date: string,
  full: Msg,
  days: number,
  tip: Msg,
  clock: Clock,
): { model: DueModel; describe: Msg } {
  if (days < 0) {
    return {
      model: { text: lateText(-days), tone: "late", tip },
      describe: msg("row.desc.late", { days: -days, date: full }),
    };
  }
  return {
    model: {
      text: compactDay(date, clock).text,
      tone: days === 0 ? "today" : days <= 6 ? "soon" : "later",
      tip,
    },
    describe: msg("row.desc.due", { date: full }),
  };
}

/**
 * The age column: none on the day the task was made (beside a due date of today it read as a second
 * date), then "1d"–"6d", "1w"–"8w", months and years. In Blocked it is the time spent blocked, when
 * the wait's start is known. A screen reader hears the date in every case.
 */
function ageOf(
  row: RowInput,
  ctx: RowContext,
): { model?: NonNullable<RowModel["age"]>; describe: Msg } {
  const { clock } = ctx;
  const blocked =
    ctx.view === "blocked" && row.task.status === "blocked" ? row.blockedSince : undefined;
  const since = localDate(blocked ?? row.task.created_at, clock.timeZone);
  const days = Math.max(0, (dayNumber(clock.today) ?? 0) - (dayNumber(since) ?? 0));
  const full = fullDate(since, clock);
  const describe =
    blocked === undefined
      ? msg("row.desc.created", { date: full })
      : msg("row.desc.blockedSince", { date: full });
  if (days === 0) return { describe };
  let text: Msg;
  if (days < 7) text = msg("row.ageDays", { n: days });
  else if (days < 63) text = msg("row.ageWeeks", { n: Math.floor(days / 7) });
  else if (days < 365) text = msg("row.ageMonths", { n: Math.max(2, Math.floor(days / 30.4375)) });
  else text = msg("row.ageYears", { n: Math.max(1, Math.floor(days / 365.25)) });
  const tip =
    blocked === undefined
      ? msg("row.createdTip", { date: full })
      : msg("row.blockedTip", { date: full });
  return { model: { text, tip }, describe };
}

/**
 * The day a finished task was completed or dropped: its instant on the viewer's calendar, or the
 * day a search gave for it.
 */
export function finishedDayOf(task: TaskRow, timeZone: string): string | undefined {
  const at = task.finished_at ?? task.completed_at;
  if (at !== undefined) return localDate(at, timeZone);
  return task.completed_on !== undefined && dayNumber(task.completed_on) !== undefined
    ? task.completed_on
    : undefined;
}

/** Completed's due column: the day it was completed or dropped, never a due date. */
function completedOf(
  task: TaskRow,
  ctx: RowContext,
): { model: DueModel; describe: Msg } | undefined {
  const day = finishedDayOf(task, ctx.clock.timeZone);
  if (day === undefined) return undefined;
  const full = fullDate(day, ctx.clock);
  const dropped = task.lifecycle === "archived";
  return {
    model: {
      text: compactDay(day, ctx.clock).text,
      tone: "done",
      tip: msg(dropped ? "row.droppedTip" : "row.completedTip", { date: full }),
    },
    describe: msg(dropped ? "row.desc.dropped" : "row.desc.completed", { date: full }),
  };
}

/** The list's visible move out of it: a new task in the Inbox or New, one in Review there too. */
function moveOf(task: TaskRow, ctx: RowContext): RowModel["move"] {
  if (task.lifecycle !== "active" || task.deleted_at !== undefined) return undefined;
  const inInbox = ctx.view === "inbox";
  if ((inInbox || ctx.view === "new") && task.inbox) {
    return { kind: "triage", text: msg("fact.moveTo", { status: statusWords(task.status) }) };
  }
  if ((inInbox || ctx.view === "review") && task.status === "review" && !task.inbox) {
    return { kind: "reopen", text: msg("row.backToOpen") };
  }
  return undefined;
}

/** A link a source or any text may open, or undefined: only `https:`, `http:` and `mailto:`. */
export function safeHref(url: string): { href: string; domain?: string } | undefined {
  try {
    const parsed = new URL(url);
    if (!LINK_SCHEMES.includes(parsed.protocol)) return undefined;
    return parsed.protocol === "mailto:"
      ? { href: parsed.href }
      : { href: parsed.href, domain: parsed.hostname };
  } catch {
    // Not a URL: it shows as text.
    return undefined;
  }
}

/** Up to three sources, then "+2". */
function sourcesOf(sources: readonly SourceFact[], more = 0): RowModel["sources"] {
  const shown = sources.slice(0, 3).map((source) => {
    const link = source.url === undefined ? undefined : safeHref(source.url);
    const tip =
      link?.domain === undefined
        ? msg("row.sourceTip", { text: source.text })
        : msg("row.sourceTipDomain", { text: source.text, domain: link.domain });
    return { ...source, ...(link === undefined ? {} : { href: link.href }), tip };
  });
  const rest = sources.length - shown.length + Math.max(0, more);
  return rest > 0 ? { shown, more: msg("row.moreSources", { n: rest }) } : { shown };
}

function folderOf(place: PlaceFact | undefined): RowModel["folder"] {
  switch (place?.kind) {
    case undefined:
      return { state: "empty" };
    case "here":
      return { state: "here", tip: msg("folder.open") };
    case "missing":
      return { state: "missing", tip: msg("row.folderMissing") };
    case "elsewhere":
      return { state: "elsewhere", tip: msg("row.folderElsewhere", { machine: place.machine }) };
    case "work_folder":
      return { state: "work_folder", tip: msg("row.workFolder") };
  }
}

function chipOf(task: TaskRow, ctx: RowContext): RowModel["chip"] {
  // A finished task's status is history, not state: Completed shows no chip.
  if (task.status === "open" || ctx.view === "completed") return undefined;
  // The person is the blocked chip's text, unless the row's group already names them. A view that
  // implies the status still shows the person when no group does.
  const person =
    task.status === "blocked" &&
    task.blocked_on !== undefined &&
    task.blocked_on !== "" &&
    !ctx.implied.has("blocked_on");
  if (ctx.implied.has("status") && !person) return undefined;
  switch (task.status) {
    case "blocked": {
      return {
        kind: "blocked",
        text: person
          ? msg("row.chipBlockedOn", { person: task.blocked_on ?? "" })
          : msg("row.chipBlocked"),
        person,
      };
    }
    case "review":
      return { kind: "review", text: msg("row.chipReview"), person: false };
    case "backlog":
      return { kind: "backlog", text: msg("row.chipBacklog"), person: false };
    default:
      return { kind: "other", text: msg("row.chipStatus", { status: task.status }), person: false };
  }
}

const LAUNCH_TIP: Readonly<Record<string, MessageId>> = {
  ready: "row.tile.ready",
  opening: "row.tile.opening",
  running: "row.tile.running",
  unavailable: "row.tile.unavailable",
  elsewhere: "row.tile.elsewhere",
  copy_only: "row.tile.copyOnly",
  none: "row.tile.none",
};

/** The row of one task in one view. Pure: the same row and context give the same model. */
/** A priority the check circle shows: 1, 2 or 3. None set (4, or nothing) is the plain circle. */
export type Priority = 1 | 2 | 3;

export function priorityOf(value: number | undefined): Priority | undefined {
  return value === 1 || value === 2 || value === 3 ? value : undefined;
}

/**
 * A task's check's name, the one place it is made: every caller says the task's priority, or that
 * it has none, so a name never lacks what the circle shows.
 */
export function checkName(title: string, priority: Priority | undefined, dropped: boolean): Msg {
  return dropped
    ? msg("row.dropped", { title })
    : msg("row.done", { title, priority: priority ?? "none" });
}

/** A routine's check's name, with its priority as a task's. */
export function routineCheckName(title: string, priority: Priority | undefined): Msg {
  return msg("routine.done", { title, priority: priority ?? "none" });
}

/** A day's tone beside today, as a due date shows it in a row and in every window. */
export function dayTone(date: string, today: string): "late" | "today" | undefined {
  return date < today ? "late" : date === today ? "today" : undefined;
}

/** What the circle's tip says of its priority. */
export function priorityTip(priority: Priority | undefined): Msg | undefined {
  return priority === undefined ? undefined : msg("row.priorityTip", { level: priority });
}

export function renderRow(row: RowInput, ctx: RowContext): RowModel {
  const { task } = row;
  const description: Msg[] = [];

  // Line 2's prefix on views that mix areas: the area dot and the project, or the area alone.
  let prefix: RowModel["prefix"];
  if (row.nested === true) {
    // The row of the task it belongs to, just above, names the place.
  } else if (ctx.mixesAreas && row.area !== undefined) {
    const text =
      row.project !== undefined && !ctx.implied.has("project") ? row.project.title : row.area.title;
    prefix = { slot: row.area.slot, text };
  } else if (!ctx.implied.has("project") && row.project !== undefined) {
    prefix = { text: row.project.title };
  }
  // A subtask where its place is named: the task it belongs to, after the place, or alone for a
  // task in no project.
  if (row.above !== undefined && row.nested !== true) {
    if (prefix !== undefined) prefix = { ...prefix, text: `${prefix.text} › ${row.above.title}` };
    else if (ctx.mixesAreas || !ctx.implied.has("project")) prefix = { text: row.above.title };
  }
  if (prefix !== undefined) description.push(msg("row.desc.project", { name: prefix.text }));

  const chip = chipOf(task, ctx);
  if (chip !== undefined) {
    description.push(
      chip.person ? msg("row.desc.blockedOn", { person: task.blocked_on ?? "" }) : chip.text,
    );
  }

  // Completed shows the completion date in the due column, and neither age nor priority. A task
  // finished anywhere else is never late: its due column shows the day it ended, as Completed's.
  const finished = ctx.view === "completed";
  const due = finished
    ? completedOf(task, ctx)
    : ctx.implied.has("due")
      ? undefined
      : task.lifecycle === "active"
        ? dueOf(task, ctx)
        : completedOf(task, ctx);
  if (due !== undefined) description.push(due.describe);

  const level = priorityOf(task.priority);
  const priority = finished ? undefined : level;
  if (priority !== undefined) description.push(msg("row.desc.priority", { level: priority }));

  const sized = finished ? undefined : effortLevelOf(task.effort, ctx.efforts);
  const effort: RowModel["effort"] =
    sized === undefined
      ? undefined
      : { key: sized.key, tip: msg("row.effortTip", { level: levelMsg(sized) }) };
  if (sized !== undefined) description.push(msg("row.desc.effort", { level: levelMsg(sized) }));

  const age = finished ? undefined : ageOf(row, ctx);
  if (age !== undefined) description.push(age.describe);

  const move = moveOf(task, ctx);

  const starred = isStarred(task, ctx.clock.today);
  if (starred) description.push(msg("row.desc.starred"));

  let marker: RowModel["marker"];
  if (row.marker?.kind === "needs_input") {
    marker = { kind: "needs_input", tip: msg("row.markerNeedsInput", { by: row.marker.by }) };
    description.push(msg("row.desc.needsInput"));
  } else if (row.marker?.kind === "working") {
    marker = { kind: "working", tip: msg("row.markerWorking", { by: row.marker.by }) };
    description.push(msg("row.desc.working", { by: row.marker.by }));
  } else if (row.marker?.kind === "changed") {
    const time = formatInstant(row.marker.at, ctx.clock, TIME);
    marker = {
      kind: "changed",
      tip:
        row.marker.what === undefined
          ? msg("row.markerChanged", { by: row.marker.by, time })
          : msg("row.markerChangedWhat", { what: row.marker.what, time }),
    };
    description.push(msg("row.desc.changed", { by: row.marker.by }));
  } else if (row.notDone === true) {
    marker = { kind: "draft", tip: msg("row.markerNotDone") };
    description.push(msg("row.desc.notDone"));
  } else if (row.draft === true) {
    marker = { kind: "draft", tip: msg("row.markerDraft") };
    description.push(msg("row.desc.draft"));
  }

  // A task in the Trash opens in no agent: Restore comes first.
  const launch = launchOf(
    task,
    row.instances,
    row.last ?? {},
    row.busy,
    task.deleted_at === undefined ? row.launchBlock : { kind: "none" },
  );
  const label = launch.instance?.label ?? "";
  const tip = msg(LAUNCH_TIP[launch.state] ?? "row.tile.ready", {
    label,
    reason: launch.reason ?? "",
    machine: launch.machine ?? "",
  });
  if (launch.state !== "ready" && launch.state !== "none") description.push(tip);

  const summary = task.brief !== undefined && task.brief !== "" ? task.brief : undefined;
  const ending =
    task.lifecycle !== "active" && task.ending !== undefined && task.ending !== ""
      ? task.ending
      : undefined;
  return {
    id: task.id,
    ref: task.ref,
    title: task.title,
    done: checkName(task.title, priority, task.lifecycle === "archived"),
    ...(marker === undefined ? {} : { marker }),
    ...(chip === undefined ? {} : { chip }),
    ...(prefix === undefined ? {} : { prefix }),
    ...(summary === undefined ? {} : { summary }),
    ...(ending === undefined ? {} : { ending }),
    ...(due === undefined ? {} : { due: due.model }),
    ...(age?.model === undefined ? {} : { age: age.model }),
    ...(priority === undefined ? {} : { priority }),
    ...(effort === undefined ? {} : { effort }),
    ...(move === undefined ? {} : { move }),
    sources: sourcesOf(row.sources ?? [], row.sourcesMore),
    folder: folderOf(row.place),
    starred,
    launch: { ...launch, tip },
    description,
  };
}

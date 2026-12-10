// What the page shows of a routine, as plain data: the Routines page's groups (Due, Coming, Paused)
// and the words of its line, its schedule and who does it, when its open time is, and its newest
// entry. A routine's schedule words come from the calculator's (row/schedule.ts).
import { localDate } from "@ttasks/contracts/day";
import { parseRule } from "@ttasks/contracts/schedule";
import { ROUTINE_RETRY_MS, type Instance } from "@ttasks/contracts/runs";
import {
  childrenOf,
  placeOf,
  routineWait,
  type Nodes,
  type RoutineRow,
} from "@ttasks/client/store";
import { formatDay, formatInstant, type Clock } from "@ttasks/client/today";
import type { MessageId, Translate } from "../i18n/intl.tsx";
import { scheduleWords, type ScheduleWording } from "../row/schedule.ts";

export interface RoutineGroups {
  /** Its open time has come: today, or late. Oldest first. */
  readonly due: readonly RoutineRow[];
  /** Its open time is still to come. Soonest first. */
  readonly coming: readonly RoutineRow[];
  readonly paused: readonly RoutineRow[];
}

/** Each node from `from` (the space by default) down, numbered in the side menu's order. */
function treeOrder(nodes: Nodes, from?: string): Map<string, number> {
  const order = new Map<string, number>();
  const walk = (node: string) => {
    order.set(node, order.size);
    for (const child of childrenOf(nodes, node)) walk(child.id);
  };
  const root = from ?? [...nodes.values()].find((node) => node.kind === "space")?.id;
  if (root !== undefined) walk(root);
  return order;
}

const before = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** Where they are filed, in the side menu's order, then their order there. */
const byPlace =
  (order: ReadonlyMap<string, number>) =>
  (a: RoutineRow, b: RoutineRow): number =>
    (order.get(a.parent) ?? 0) - (order.get(b.parent) ?? 0) ||
    before(a.position, b.position) ||
    before(a.id, b.id);

/**
 * The active routines by where the Routines page lists them; a finished one is in none. Those due
 * at one time with one title come in the order of their places in the tree of `nodes`.
 */
export function routineGroups(
  routines: Iterable<RoutineRow>,
  clock: Clock,
  nodes: Nodes = new Map(),
): RoutineGroups {
  const place = byPlace(treeOrder(nodes));
  const byTime = (a: RoutineRow, b: RoutineRow): number =>
    a.due_date.localeCompare(b.due_date) ||
    (a.due_at ?? 0) - (b.due_at ?? 0) ||
    a.title.localeCompare(b.title) ||
    place(a, b);
  const due: RoutineRow[] = [];
  const coming: RoutineRow[] = [];
  const paused: RoutineRow[] = [];
  for (const r of routines) {
    if (r.lifecycle !== "active" || r.deleted_at !== undefined) continue;
    if (r.paused) paused.push(r);
    else if (r.due_date <= clock.today) due.push(r);
    else coming.push(r);
  }
  return {
    due: due.sort(byTime),
    coming: coming.sort(byTime),
    paused: paused.sort((a, b) => a.title.localeCompare(b.title) || place(a, b)),
  };
}

/** A message and its values: what a line of the page says. */
export interface Said {
  readonly id: MessageId;
  readonly values?: Readonly<Record<string, string | number>>;
}

/** A day as a routine names it, such as Thu 3 Dec, held on one line: a wrapped line never splits it. */
export const routineDay = (date: string, clock: Clock): string =>
  formatDay(date, clock.locale, { weekday: "short", day: "numeric", month: "short" }).replace(
    /\s/gu,
    "\u00a0",
  );

/** When its open time is: late since a day, today, or next on a day; or when it was finished. */
export function whenOf(row: RoutineRow, clock: Clock): Said {
  if (row.lifecycle !== "active") {
    return row.completed_at === undefined
      ? { id: "routine.finished" }
      : {
          id: "routine.finishedOn",
          values: { date: routineDay(localDate(row.completed_at, clock.timeZone), clock) },
        };
  }
  if (row.due_date < clock.today) {
    return { id: "routine.late", values: { date: routineDay(row.due_date, clock) } };
  }
  if (row.due_date === clock.today) return { id: "routine.today" };
  return { id: "routine.next", values: { date: routineDay(row.due_date, clock) } };
}

/** Its newest entry, when it has one: last done or skipped on the day it was, not its scheduled day. */
export function lastOf(row: RoutineRow, clock: Clock): Said | undefined {
  if (row.last_state === undefined || row.last_at === undefined) return undefined;
  const date = localDate(row.last_at, clock.timeZone);
  return {
    id: row.last_state === "done" ? "routine.lastDone" : "routine.lastSkipped",
    values: { date: routineDay(date, clock) },
  };
}

/**
 * Who does it: you, or the agent by its label, or by its key with a word that it is not set up on
 * this computer, where its times cannot run.
 */
export function whoOf(row: RoutineRow, instances: readonly Instance[], t: Translate): string {
  if (row.by === "you") return t("routine.byYou");
  const label = instances.find((i) => i.key === row.by)?.label;
  return label ?? t("routine.agentMissing", { label: row.by });
}

/** Its schedule in words, and who does it: "Every Saturday · you". */
export function lineOf(
  row: RoutineRow,
  instances: readonly Instance[],
  t: Translate,
  wording: ScheduleWording,
): string {
  const rule = parseRule(row.rule);
  // A paused Refresh runs when it is pressed, whatever schedule waits for its Resume.
  const schedule =
    row.role === "refresh" && row.paused && row.lifecycle === "active"
      ? t("refresh.pressed")
      : rule === undefined
        ? row.rule
        : scheduleWords(rule, wording);
  return t("routine.line", { schedule, by: whoOf(row, instances, t) });
}

const clockTime = (ms: number, clock: Clock): string =>
  formatInstant(ms, clock, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/**
 * What an agent's routine's open time waits on, in words: its run works, could not start and is
 * tried again a quarter of an hour on, asked you, or ended without its done.
 */
export function runOf(row: RoutineRow, clock: Clock): Said | undefined {
  const wait = routineWait(row);
  if (wait === undefined) return undefined;
  if (wait === "retry" && row.due_at !== undefined && row.run_ended !== undefined) {
    return {
      id: "routine.couldNotStart",
      values: {
        time: clockTime(row.due_at, clock),
        at: clockTime(row.run_ended + ROUTINE_RETRY_MS, clock),
      },
    };
  }
  return {
    id:
      wait === "working"
        ? "routine.running"
        : wait === "asks"
          ? "routine.asks"
          : wait === "retry"
            ? "routine.retries"
            : "routine.unfinished",
  };
}

/** Where a routine is filed, as a task's row names it: the area's dot and the project, or the area. */
export interface RoutinePlace {
  readonly slot?: number | undefined;
  readonly text: string;
}

/**
 * A routine's place on a view that mixes projects; none for one filed in the space itself. `slots`
 * are the areas' colour slots, as the task rows have them.
 */
export function routinePlace(
  nodes: Nodes,
  slots: ReadonlyMap<string, number>,
  routine: Pick<RoutineRow, "parent">,
): RoutinePlace | undefined {
  const [area, project] = placeOf(nodes, routine.parent);
  if (area === undefined) return undefined;
  return { slot: slots.get(area.id), text: (project ?? area).title };
}

/**
 * A project's routines and those of the projects in it, as its tasks are: its own first, then each
 * project's in the tree's order, each of those naming the project it is filed in.
 */
export function projectRoutines(
  nodes: Nodes,
  routines: Iterable<RoutineRow>,
  project: string,
): { readonly routine: RoutineRow; readonly place: RoutinePlace | undefined }[] {
  const order = treeOrder(nodes, project);
  return [...routines]
    .filter((r) => order.has(r.parent) && r.lifecycle === "active" && r.deleted_at === undefined)
    .sort(byPlace(order))
    .map((routine) => ({
      routine,
      place:
        routine.parent === project ? undefined : { text: nodes.get(routine.parent)?.title ?? "" },
    }));
}

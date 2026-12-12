// A view's task list: the view's tasks, grouped as the view groups them (by
// area and project unless it says otherwise, Today's sections, Completed's months), drawn by the one list
// (list/List.tsx) and the one row (row/Row.tsx). The rows are read from the store's state and never
// copied: the list derives its items from the published rows and keeps no rows of its own.
//
// What it holds itself: which row is current (the task window's, when one is open; in the side
// panel its own), the rows an agent has just added (they fade in), and the screen reader's summary
// of agents' changes in the view. The task window over it is the shell's (task/Tasks.tsx).
import { actorName } from "../actor.ts";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Instance } from "@ttasks/contracts/runs";
import type { TaskRow } from "@ttasks/client/store";
import {
  areaSlots,
  groupTasks,
  type GroupTasks,
  type Grouping,
  type Clock,
} from "@ttasks/client/today";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { useEditState, useEdits } from "../edit/useEdits.ts";
import { useT } from "../i18n/intl.tsx";
import { type Group, itemsOf, type RowItem } from "../list/items.ts";
import { List, type Place } from "../list/List.tsx";
import type { RowActions } from "../row/actions.ts";
import { contextFor, type RowView } from "../row/model.ts";
import { Row } from "../row/Row.tsx";
import { useClock } from "../row/useClock.ts";
import { useLive, useServes } from "../store/hooks.ts";
import { useAgentApps, useFollowWrites } from "../task/follow.tsx";
import { InPanel } from "../panel/context.ts";
import { useListBeneath, useShownTask } from "../task/Tasks.tsx";
import css from "./TaskList.module.css";

const styles = classes(css, ["line", "announce"]);

const NO_INSTANCES: readonly Instance[] = [];
/** How long a row an agent added keeps its accent. */
const FRESH_MS = 1_200;
/** Agents' changes are announced once the burst has been quiet this long. */
const QUIET_MS = 2_000;
/** A view's groups from the live rows: a view hands its rows to the list. */
export type GroupsOf = (tasks: ReadonlyMap<string, TaskRow>) => readonly Group[];

export interface TaskListProps {
  /** The view the list is shown in: what its rows leave out. */
  readonly view: RowView;
  /** What the view's grouping states, so its rows leave it out. Default: by area. */
  readonly grouping?: Grouping;
  /**
   * Which open tasks the view may hold: the rows an agent adds there fade in, and its changes are
   * announced. Without `groups`, also what the list shows, grouped by area and project.
   */
  readonly filter: (task: TaskRow) => boolean;
  /** How the view groups the tasks `filter` gives it. Default: by area and project. */
  readonly group?: GroupTasks;
  /** The view's own groups, from every row (Today's sections, Completed's months). */
  readonly groups?: GroupsOf;
  /** The view's clock, when the view reads it too (Today's sections and strip). */
  readonly clock?: Clock;
  /** The line an empty view shows; none while the view does not know yet (a query on its way). */
  readonly empty: ReactNode | undefined;
  /** Tasks whose place in the view comes from a picture that is not current: their rows are muted. */
  readonly muted?: ReadonlySet<string>;
  /**
   * What a task's row shows beneath its line, such as the agents that work on it; `depth` is how
   * many tasks above it in the list it is a step of.
   */
  readonly beneath?: (task: TaskRow, depth: number) => ReactNode;
}

export function TaskList({
  view,
  grouping = "area",
  filter,
  group = groupTasks,
  groups: groupsOf,
  clock: viewClock,
  empty,
  muted,
  beneath,
}: TaskListProps) {
  const t = useT();
  const { live } = useContext(Session);
  const state = useLive();
  // A space that cannot open or run tasks yet says so for its first read of what is busy: then its
  // rows offer no agent, and nothing of Open and Run is read again.
  const launches = useServes("launch/busy");
  const edits = useEdits();
  // Rows checked off, or completed by others, stay where they are for the hold.
  const { leaving: holding } = useEditState();
  const { shown: windowTask, actions: windowActions } = useShownTask();
  // The window's task is the current row, also when the address opened it; a list in the side
  // panel keeps its own.
  const docked = useContext(InPanel) !== undefined;
  const shown = docked ? undefined : windowTask;
  const [current, setCurrent] = useState<string | undefined>(shown);
  const [seen, setSeen] = useState(shown);
  if (seen !== shown) {
    setSeen(shown);
    if (shown !== undefined) setCurrent(shown);
  }
  // A row another completed leaves when its hold ends: a change from elsewhere, for the list.
  const departed = useRef({ holding, count: 0 });
  if (departed.current.holding !== holding) {
    const was = departed.current.holding;
    const gone = [...was].some(([id, entry]) => entry.by !== undefined && !holding.has(id));
    departed.current = { holding, count: departed.current.count + (gone ? 1 : 0) };
  }
  const tasks = useMemo(() => {
    let merged: Map<string, TaskRow> | undefined;
    for (const [id, entry] of holding) {
      if (state.tasks.has(id)) continue;
      merged ??= new Map(state.tasks);
      merged.set(id, entry.row);
    }
    return merged ?? state.tasks;
  }, [state.tasks, holding]);
  const { busy, last } = useAgentApps();
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  // The view's rows, grouped, as one sequence of items. Recomputed when the published rows change.
  // The window's task is not among them unless the view holds it: the list does not change when a
  // window opens.
  const groups = useMemo(
    () =>
      groupsOf !== undefined
        ? groupsOf(tasks)
        : group([...tasks.values()].filter(filter), state.nodes),
    [tasks, state.nodes, filter, group, groupsOf],
  );
  const items = useMemo(
    () => itemsOf(groups, state.nodes, areaSlots(state.nodes)),
    [groups, state.nodes],
  );
  // The main view's rows, as the list shows them, are the window's way to the next task.
  const rows = useMemo(
    () =>
      docked ? undefined : items.items.flatMap((item) => (item.kind === "row" ? [item.task] : [])),
    [items, docked],
  );
  useListBeneath(rows);

  const timed = useMemo(
    () => items.items.some((item) => item.kind === "row" && item.task.due_at !== undefined),
    [items],
  );
  const ownClock = useClock(timed && viewClock === undefined);
  const clock = viewClock ?? ownClock;
  const efforts = state.scales.efforts;
  const ctx = useMemo(
    () => contextFor(view, grouping, clock, efforts),
    [view, grouping, clock, efforts],
  );
  // A group that states more than its view, such as the Inbox's Review, gives its rows their own.
  const groupCtx = useMemo(
    () =>
      new Map(
        groups.flatMap((g) =>
          g.implies === undefined
            ? []
            : [[g.key, contextFor(view, grouping, clock, efforts, g.implies)] as const],
        ),
      ),
    [groups, view, grouping, clock, efforts],
  );
  const finishedCtx = useMemo(
    () => contextFor("completed", grouping, clock, efforts),
    [grouping, clock, efforts],
  );

  // Whenever the tab is live, on mount and again after it was offline, it reads what busies the
  // agent apps: a launch may have started or ended while it heard nothing.
  const phase = state.phase;
  const { loadBusy } = useFollowWrites();
  useEffect(() => {
    if (phase === "live") loadBusy();
  }, [phase, loadBusy]);

  // Rows an agent adds fade in; agents' changes to the view's tasks are announced once the burst
  // settles, by actor ("3 tasks updated by Codex").
  const inView = useRef(filter);
  inView.current = filter;

  // A task someone else completes while the view shows it strikes through, says who, and leaves
  // after the hold. This tab's own check-off holds already.
  useEffect(
    () =>
      live.onChanges(({ changes }) => {
        for (const change of changes) {
          if (change.type !== "task" || change.before === undefined) continue;
          const before = change.before as TaskRow;
          const after = change.after as TaskRow | undefined;
          if (before.lifecycle !== "active" || after === undefined) continue;
          if (after.lifecycle === "active" || after.deleted_at !== undefined) continue;
          if (!inView.current(before)) continue;
          // The tab's own write that it holds no row for yet (a redo) holds without an actor.
          const by = edits.isMine(change.request_id)
            ? undefined
            : change.actor.kind === "human"
              ? "user"
              : change.actor.label;
          edits.hold(before, by, Date.now(), change.request_id);
        }
      }),
    [live, edits],
  );
  useEffect(() => {
    const burst = new Map<string, Set<string>>();
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const stop = live.onChanges(({ changes }) => {
      const added: string[] = [];
      for (const change of changes) {
        const { kind, label } = change.actor;
        if (kind === "human" || kind === "system" || change.task === undefined) continue;
        // Two sessions of one agent are one name: the announcement says it once.
        const name = actorName(label, live.getState().instances, t);
        // The store has published this frame's rows before it tells its listeners.
        const task = live.getState().tasks.get(change.task);
        if (task === undefined || !inView.current(task)) continue;
        if (change.type === "task" && change.created) added.push(change.task);
        const tasks = burst.get(name) ?? new Set<string>();
        tasks.add(change.task);
        burst.set(name, tasks);
      }
      if (added.length > 0) {
        setFresh((known) => new Set([...known, ...added]));
        const timer = setTimeout(() => {
          timers.delete(timer);
          setFresh((known) => {
            const next = new Set(known);
            for (const id of added) next.delete(id);
            return next;
          });
        }, FRESH_MS);
        timers.add(timer);
      }
      if (burst.size > 0) {
        clearTimeout(quiet);
        quiet = setTimeout(() => {
          const lines = [...burst].map(([actor, tasks]) =>
            t("list.updated", { count: tasks.size, actor }),
          );
          burst.clear();
          setAnnouncement(lines.join("\n"));
        }, QUIET_MS);
      }
    });
    return () => {
      stop();
      clearTimeout(quiet);
      for (const timer of timers) clearTimeout(timer);
    };
  }, [live, t]);

  const actions = useMemo<RowActions>(
    () => ({
      ...windowActions,
      current: (task) => {
        setCurrent(task.id);
      },
    }),
    [windowActions],
  );

  const onCurrent = useCallback((key: string) => {
    setCurrent(key);
  }, []);

  // The current row: the one chosen, or the first row when none is (or it left the view).
  let currentKey = current !== undefined && items.index.has(current) ? current : undefined;
  if (currentKey === undefined) currentKey = items.items.find((i) => i.kind === "row")?.key;

  const row = (item: RowItem, place: Place) => (
    <Row
      key={item.key}
      task={item.task}
      area={item.area}
      slot={item.slot}
      project={item.project}
      instances={launches ? state.instances : NO_INSTANCES}
      last={last}
      busy={busy.get(item.key)}
      ctx={
        item.finished && item.task.lifecycle !== "active"
          ? finishedCtx
          : (groupCtx.get(item.group) ?? ctx)
      }
      current={place.current}
      fresh={fresh.has(item.key)}
      posinset={item.posinset}
      setsize={item.setsize}
      depth={item.depth}
      actions={actions}
      leaving={holding.get(item.key)}
      muted={muted?.has(item.key) === true}
      beneath={beneath?.(item.task, item.depth)}
      {...(place.index === undefined ? {} : { index: place.index })}
      {...(place.start === undefined ? {} : { start: place.start })}
      measure={place.measure}
    />
  );

  return (
    <>
      <List
        items={items}
        current={currentKey}
        onCurrent={onCurrent}
        row={row}
        // A project's screen is the only area view: its subprojects' headings lead into them.
        tree={view === "area"}
        elsewhere={state.elsewhere + departed.current.count}
        // The empty line shows once the rows are live; the list keeps a row that holds focus.
        {...(state.phase === "live" && empty !== undefined
          ? { empty: <p className={styles.line}>{empty}</p> }
          : {})}
      />
      <div className={styles.announce} role="status" aria-live="polite">
        {announcement}
      </div>
    </>
  );
}

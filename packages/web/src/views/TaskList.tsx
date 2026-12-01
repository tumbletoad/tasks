// A view's task list: the view's tasks, grouped as the view groups them (by
// area and project unless it says otherwise, Today's sections, Completed's months), drawn by the one list
// (list/List.tsx) and the one row (row/Row.tsx). The rows are read from the store's state and never
// copied: the list derives its items from the published rows and keeps no rows of its own.
//
// What it holds itself: which task its window shows (one at a time, over the list, which stays as it
// is) and which row is current, the launch receipts of the tasks this tab follows, the rows an agent
// has just added (they fade in), and the screen reader's summary of agents' changes in the view.
import { actorName } from "../actor.ts";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Refused, requestId, type Receipt, type Run } from "../api.ts";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import { useToast, type ToastAction } from "../app/frame.ts";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { starChange, statusChange, triageChange } from "../edit/change.ts";
import { useEditState, useEdits } from "../edit/useEdits.ts";
import { askFor, savedWords } from "../task/composer.ts";
import {
  areaSlots,
  groupTasks,
  type GroupTasks,
  type Grouping,
  type Clock,
} from "@ttasks/client/today";
import { type Group, itemsOf, type RowItem } from "../list/items.ts";
import { useList, useT } from "../i18n/intl.tsx";
import { Latest } from "../latest.ts";
import { List, type Place } from "../list/List.tsx";
import { WindowOverlay } from "../window/Window.tsx";
import { behindNow } from "../window/history.ts";
import { TaskWindow } from "../task/TaskWindow.tsx";
import {
  busyByTask,
  folderRefusal,
  homeRefusal,
  continueRefusal,
  instanceRefusal,
  MARKER_REASONS,
  markerWords,
  t3Refusal,
  type BusyOf,
  type Cannot,
  type FolderRefusal,
} from "../row/launch.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { contextFor, type RowView } from "../row/model.ts";
import { sayMsg } from "../row/say.ts";
import type { OpenWith, RowActions } from "../row/actions.ts";
import { focusAfter, Row } from "../row/Row.tsx";
import { useClock } from "../row/useClock.ts";
import { useLive, useServes } from "../store/hooks.ts";
import { openBelow, type TaskRow } from "@ttasks/client/store";
import { FinishDialog } from "../task/FinishDialog.tsx";
import { rowOfFacts } from "../task/detail.ts";
import { mergeRuns, runRefusal, withStops } from "../task/runs.ts";
import css from "./TaskList.module.css";
import { openAsked, openName, runName, unansweredOpens, unansweredRuns } from "./unanswered.ts";

const styles = classes(css, ["line", "announce"]);

const NO_RECEIPTS: readonly Receipt[] = [];
const NO_RUNS: readonly Run[] = [];
const NO_INSTANCES: readonly Instance[] = [];
/** What the page says of an Open its instance cannot do here (instanceRefusal). */
const REFUSED_WORDS = {
  not_for_space: "row.openNotForSpace",
  no_terminal: "row.openNoTerminal",
  own_home: "row.openOwnHome",
} as const;
/** How long a row an agent added keeps its accent. */
const FRESH_MS = 1_200;
/** Agents' changes are announced once the burst has been quiet this long. */
const QUIET_MS = 2_000;
/**
 * What a working run says changes nothing in its record, so the runs of a task with one are read
 * again this often: how long it has said nothing stays true. A failed read is tried again as often:
 * what it would have brought may never be announced again.
 */
const WORKING_REREAD_MS = 60_000;
/**
 * A T3 Code thread the task may still have: its state is read again each minute while its window is
 * open, also while T3 Code did not answer, so it shows once T3 Code is back.
 */
const t3Open = (receipt: Receipt): boolean =>
  receipt.route === "t3-mcp" &&
  receipt.state === "confirmed" &&
  receipt.session !== "ended" &&
  receipt.session !== "restored";

/** The waits before a failed read of busy is tried again, the last one repeating. */
const BUSY_RETRY_MS = [1_000, 2_000, 5_000, 15_000] as const;

/**
 * The service answered with a refusal (the page's `Refused`, or the generated client's error, both
 * with a code): nothing was done. A lost reply, or the service's own failure, may follow a change.
 */
function without(set: ReadonlySet<string>, item: string): ReadonlySet<string> {
  const next = new Set(set);
  next.delete(item);
  return next;
}

/** The row a window opens from and the rows of its list in order, for focus to come back to. */
function rowsAround(key: string | undefined): { key: string | undefined; keys: readonly string[] } {
  const own =
    key === undefined
      ? null
      : document.querySelector(`[data-list] li[data-key="${CSS.escape(key)}"]`);
  const list = (own ?? document.activeElement)?.closest("[data-list]");
  const keys = [...(list?.querySelectorAll<HTMLElement>("li[data-key]") ?? [])].map(
    (row) => row.dataset["key"] ?? "",
  );
  return { key, keys };
}

/** Focus on the row a window was opened from, or else the nearest one left: the next, the one before. */
function focusNear({ key, keys }: { key: string | undefined; keys: readonly string[] }): void {
  const at = key === undefined ? -1 : keys.indexOf(key);
  if (at < 0) return;
  for (let step = 0; step < keys.length; step += 1) {
    for (const i of step === 0 ? [at] : [at + step, at - step]) {
      const near = keys[i];
      if (near === undefined) continue;
      const title = document.querySelector<HTMLElement>(
        `[data-list] li[data-key="${CSS.escape(near)}"] [data-part="title"]`,
      );
      if (title !== null) {
        title.focus({ preventScroll: true });
        return;
      }
    }
  }
}

function refusedBy(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as Error & { code?: unknown }).code;
  return typeof code === "string" && code !== "internal";
}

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
  readonly empty: string | undefined;
  /**
   * Rows checked off here stay, checked, after their hold: the list's rows are a search's, which
   * do not move under the pointer.
   */
  readonly keepsFinished?: boolean;
  /**
   * The task the URL names (a reference or an ID): its window opens once it is found. In the live
   * rows, or else read with `task.get`: a task of another lifecycle, or one the view's filter
   * leaves out. Undefined: no window.
   */
  readonly expand?: string | undefined;
  /**
   * The person opened a task, followed to another in its window, or closed it: the page puts it in
   * the URL. `gone`: the URL's task does not exist, and the URL drops it.
   */
  readonly onExpand?: (task: Pick<TaskRow, "ref"> | undefined, gone?: boolean) => void;
  /**
   * The window's task was read again, apart from the feed: a view that keeps its own rows (a
   * search's) shows the task as the read found it.
   */
  readonly onRead?: (task: TaskRow) => void;
  /** Tasks whose place in the view comes from a picture that is not current: their rows are muted. */
  readonly muted?: ReadonlySet<string>;
  /** What a task's row shows beneath its line, such as the agents that work on it. */
  readonly beneath?: (task: TaskRow) => ReactNode;
}

export function TaskList({
  view,
  grouping = "area",
  filter,
  group = groupTasks,
  groups: groupsOf,
  clock: viewClock,
  empty,
  keepsFinished = false,
  expand: wantedRef,
  onExpand,
  onRead,
  muted,
  beneath,
}: TaskListProps) {
  const t = useT();
  const list = useList();
  const say = useToast();
  const { api, live } = useContext(Session);
  const state = useLive();
  // A space that cannot open or run tasks yet says so for its first read of what is busy: then its
  // rows and windows offer no agent, and nothing of Open and Run is read again.
  const launches = useServes("launch/busy");
  const edits = useEdits();
  // Rows checked off, or completed by others, stay where they are for the hold.
  const { leaving: holding, finishing } = useEditState();
  const [showing, setShowing] = useState<string | undefined>(undefined);
  const [current, setCurrent] = useState<string | undefined>(undefined);
  // A check-off of a task with open subtasks waits for the person's choice in the dialog.
  const [toConfirm, setToConfirm] = useState<{
    task: TaskRow;
    open: readonly Pick<TaskRow, "id" | "ref" | "title">[];
    /** The box the person checked: focus moves on from it once the dialog is answered. */
    from?: HTMLElement;
  }>();
  // The dialog's answer, for the focus move: past the steps "all" took, else to the next row.
  const afterDialog = useRef<{ from: HTMLElement; leaving: ReadonlySet<string> }>(undefined);
  useEffect(() => {
    const next = afterDialog.current;
    if (toConfirm !== undefined || next === undefined) return;
    afterDialog.current = undefined;
    // The closed dialog gives focus back to the box in the next frame; the move comes after it.
    const frame = requestAnimationFrame(() => {
      focusAfter(next.from, next.leaving);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [toConfirm]);
  const tasks = useMemo(() => {
    let merged: Map<string, TaskRow> | undefined;
    for (const [id, entry] of holding) {
      if (state.tasks.has(id)) continue;
      merged ??= new Map(state.tasks);
      merged.set(id, entry.row);
    }
    return merged ?? state.tasks;
  }, [state.tasks, holding]);
  const [receipts, setReceipts] = useState<ReadonlyMap<string, readonly Receipt[]>>(new Map());
  /** What busies each task's agent apps on this machine, as the service last said. */
  const [busy, setBusy] = useState<ReadonlyMap<string, BusyOf>>(new Map());
  /** The agents the space last opened a task in and ran one with here: Open's and Run's default. */
  const [last, setLast] = useState<LastUsed>({});
  const used = useCallback((next: LastUsed) => {
    setLast((before) => (before.open === next.open && before.run === next.run ? before : next));
  }, []);
  /** Why an instance refused its last Open from here: its menu item says so until one goes through. */
  const [cannot, setCannot] = useState<Cannot>(new Map());
  const refusedIn = useCallback((instance: string, why: string | undefined) => {
    setCannot((before) => {
      if (before.get(instance) === why) return before;
      const next = new Map(before);
      if (why === undefined) next.delete(instance);
      else next.set(instance, why);
      return next;
    });
  }, []);
  const busyReads = useRef(new Latest());
  /** A failed read of busy is tried again: the timer and how many tries failed in a row. */
  const busyRetry = useRef<{ timer?: ReturnType<typeof setTimeout>; failed: number }>({
    failed: 0,
  });
  /** The runs of the tasks the tab follows, oldest first, as the service last said. */
  const [runs, setRuns] = useState<ReadonlyMap<string, readonly Run[]>>(new Map());
  /**
   * The runs whose Stop is on its way, each with its version when Stop was pressed and how many
   * reads of runs had begun then.
   */
  const [stops, setStops] = useState<
    ReadonlyMap<string, { readonly version: number; readonly reads: number }>
  >(new Map());
  /** How many reads of runs have begun. */
  const runReadsBegun = useRef(0);
  const runReads = useRef(new Latest());
  /** The tasks whose last read of their runs failed. */
  const [runsFailed, setRunsFailed] = useState<ReadonlySet<string>>(new Set());
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  /** The window's task, read with `task.get` because the live rows do not hold it. */
  const [injected, setInjected] = useState<TaskRow | undefined>(undefined);
  /** The tasks whose receipts the tab follows: the window's, and every one it launched. */
  const watched = useRef(new Set<string>());
  const receiptReads = useRef(new Latest());
  /** This tab's Opens still waiting for their answer, by task and instance. */
  const clicks = useRef(new Map<string, Promise<Receipt | undefined>>());
  const changed = useRef(onExpand);
  changed.current = onExpand;
  /** The window's task as last seen: the window keeps it, whatever the update did. */
  const held = useRef<TaskRow | undefined>(undefined);
  /** What the callbacks read: one object for every row, for good. */
  const latest = useRef<{
    showing: string | undefined;
    unresolved: string | undefined;
    today: string;
  }>({
    showing: undefined,
    unresolved: undefined,
    today: "",
  });
  /** The URL's task whose `task.get` is on its way: asked once, not at every frame. */
  const asking = useRef<string | undefined>(undefined);
  /** The URL's task this list has applied, or written itself. */
  const handled = useRef<string | undefined>(wantedRef === undefined ? undefined : "");
  /** The URL's task as this render reads it. */
  const wanted = useRef(wantedRef);
  wanted.current = wantedRef;
  /**
   * The URL's task the person has just left by opening or closing a window: until the router
   * puts the new URL in place, a frame that renders with the old one must not apply it again.
   */
  const leaving = useRef<{ ref: string | undefined } | undefined>(undefined);
  /** The URL's `task.get`: the newest one applies, and the person's own choice outdates it. */
  const lookups = useRef(new Latest());
  /** The window's task's read after a fresh snapshot left it out: the newest one applies. */
  const rereads = useRef(new Latest());
  /**
   * The window's task a fresh snapshot left out, until a read or the feed says how it is now; and
   * whether the last read of it failed.
   */
  const [unresolved, setUnresolved] = useState<{ id: string; failed: boolean } | undefined>();

  // The window's task, newest first: as this tab's check-off or move to the Trash leaves it while
  // that is on its way, else live, else the injected one, else the last one seen.
  const showingRow =
    showing === undefined
      ? undefined
      : (finishing.get(showing) ??
        state.tasks.get(showing) ??
        (injected?.id === showing ? injected : undefined) ??
        holding.get(showing)?.row ??
        (held.current?.id === showing ? held.current : undefined));

  // The view's rows, grouped, as one sequence of items. Recomputed when the published rows change.
  // The window's task is not among them unless the view holds it: the list does not change when a
  // window opens.
  const items = useMemo(() => {
    const groups =
      groupsOf !== undefined
        ? groupsOf(tasks)
        : group([...tasks.values()].filter(filter), state.nodes);
    return itemsOf(groups, state.nodes, areaSlots(state.nodes));
  }, [tasks, state.nodes, filter, group, groupsOf]);
  useLayoutEffect(() => {
    held.current = showingRow;
  });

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
  const finishedCtx = useMemo(
    () => contextFor("completed", grouping, clock, efforts),
    [grouping, clock, efforts],
  );

  const loadReceipts = useCallback(
    (task: string) => {
      const newest = receiptReads.current.begin(task);
      api
        .receipts(task)
        .then((list) => {
          // An older read that answers late never replaces a newer list.
          if (newest()) setReceipts((known) => new Map(known).set(task, list));
        })
        .catch((error: unknown) => {
          live.failed(error);
          // Read, if only as nothing: the window draws its thread all the same.
          setReceipts((known) => (known.has(task) ? known : new Map(known).set(task, [])));
        });
    },
    [api, live],
  );

  // A read that fails is tried again while the tab is live, so Open never stays held, or offered,
  // on what a tab last heard. An offline tab reads again once it is live.
  const loadBusy = useCallback(() => {
    const retry = busyRetry.current;
    const read = (): void => {
      clearTimeout(retry.timer);
      const newest = busyReads.current.begin("busy");
      api
        .busy()
        .then((reply) => {
          retry.failed = 0;
          if (!newest()) return;
          setBusy((known) => busyByTask(reply.busy, known));
          used(reply.last);
        })
        .catch((error: unknown) => {
          if (live.failed(error) || !newest() || api.unserved.has("launch/busy")) return;
          const wait = BUSY_RETRY_MS[Math.min(retry.failed, BUSY_RETRY_MS.length - 1)];
          retry.failed += 1;
          retry.timer = setTimeout(() => {
            if (live.getState().phase === "live") read();
          }, wait);
        });
    };
    read();
  }, [api, live, used]);

  // Whenever the tab is live, on mount and again after it was offline, it reads what busies the
  // agent apps: a launch may have started or ended while it heard nothing.
  const phase = state.phase;
  useEffect(() => {
    if (phase === "live") loadBusy();
  }, [phase, loadBusy]);
  useEffect(() => {
    const retry = busyRetry.current;
    return () => {
      clearTimeout(retry.timer);
    };
  }, []);

  const loadRuns = useCallback(
    (task: string) => {
      const newest = runReads.current.begin(task);
      const begun = ++runReadsBegun.current;
      api
        .runs(task)
        .then((list) => {
          if (!newest()) return;
          setRuns((known) => new Map(known).set(task, mergeRuns(known.get(task) ?? [], list)));
          setRunsFailed((known) => (known.has(task) ? without(known, task) : known));
          // A read that left after a Stop and still finds its run waiting or working: the Stop may
          // never arrive, so it is offered again.
          setStops((known) => {
            const unstopped = list.filter(
              (run) =>
                (run.state === "queued" || run.state === "running") &&
                (known.get(run.id)?.reads ?? begun) < begun,
            );
            if (unstopped.length === 0) return known;
            const next = new Map(known);
            for (const run of unstopped) next.delete(run.id);
            return next;
          });
        })
        .catch((error: unknown) => {
          live.failed(error);
          if (!newest()) return;
          // The thread draws all the same, and says what it shows of the runs may be old: of a
          // space that has no runs yet, it shows nothing of them.
          setRuns((known) => (known.has(task) ? known : new Map(known).set(task, [])));
          if (api.unserved.has("launch/runs")) return;
          setRunsFailed((known) => (known.has(task) ? known : new Set(known).add(task)));
        });
    },
    [api, live],
  );

  // The minute reads again the runs of every task with a working run, and while its window is open
  // what a read failed to bring: the task's runs, or the task a fresh snapshot left out, and the
  // receipts of a task with a T3 Code thread, whose state T3 Code tells only when asked. Keyed by
  // what it reads, not by each read: a read of another task's runs must not start the minute again.
  const again = useMemo(
    () =>
      [
        ...[...runs]
          .filter(
            ([task, list]) =>
              (runsFailed.has(task) && task === showing) ||
              list.some((run) => run.state === "running"),
          )
          .map(([task]) => `runs:${task}`),
        ...(unresolved?.failed === true && unresolved.id === showing
          ? [`task:${unresolved.id}`]
          : []),
        ...(showing !== undefined && receipts.get(showing)?.some(t3Open) === true
          ? [`receipts:${showing}`]
          : []),
      ]
        .sort()
        .join(" "),
    [runs, runsFailed, showing, unresolved, receipts],
  );

  // A launch event refreshes what busies the agent apps, for every row, and the receipts of its
  // task, which the tab follows from then on: a tile mirrors a launch made in another tab or at the
  // terminal. A run event refreshes the runs of a task the tab follows: every tab, and a reload,
  // shows a run as the service has it. A fresh snapshot refreshes all.
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        if (reset || changes.some((change) => change.type === "launch")) loadBusy();
        const named = new Set<string>(reset ? watched.current : []);
        const ran = new Set<string>(reset ? watched.current : []);
        for (const change of changes) {
          if (change.type === "run") {
            if (change.task !== undefined && watched.current.has(change.task)) ran.add(change.task);
            continue;
          }
          if (change.type !== "launch") continue;
          // A launch the feed does not tie to a task refreshes every task the tab follows.
          if (change.task === undefined) for (const task of watched.current) named.add(task);
          else named.add(change.task);
        }
        for (const task of named) {
          watched.current.add(task);
          loadReceipts(task);
        }
        for (const task of ran) loadRuns(task);
      }),
    [live, loadBusy, loadReceipts, loadRuns],
  );

  const readOut = useRef(onRead);
  readOut.current = onRead;

  /**
   * Reads the window's task a fresh snapshot left out: the window shows it as the read found it,
   * or closes and says so when it no longer exists. Until then it is unresolved: the window says so and
   * offers nothing. Only the newest read applies, and none once the feed said something newer.
   */
  const readAgain = useCallback(
    (id: string) => {
      const newest = rereads.current.begin("showing");
      const applies = () => newest() && latest.current.showing === id;
      setUnresolved((known) => (known?.id === id ? known : { id, failed: false }));
      api.client.task
        .get({ task: id })
        .then((answer) => {
          if (!applies() || answer.view !== "digest") return;
          const row = rowOfFacts(answer.task, live.getState().nodes, latest.current.today);
          setUnresolved(undefined);
          setInjected(row);
          readOut.current?.(row);
        })
        .catch((error: unknown) => {
          if (live.failed(error) || !applies()) return;
          if ((error as { code?: unknown } | null)?.code !== "not_found") {
            setUnresolved({ id, failed: true });
            return;
          }
          setUnresolved(undefined);
          setShowing(undefined);
          setInjected(undefined);
          say(t("task.gone"));
          changed.current?.(undefined, true);
        });
    },
    [api, live, say, t],
  );

  useEffect(() => {
    if (again === "") return;
    const timer = setInterval(() => {
      for (const key of again.split(" ")) {
        const [kind, task = ""] = key.split(":");
        if (kind === "task") readAgain(task);
        else if (kind === "receipts") loadReceipts(task);
        else loadRuns(task);
      }
    }, WORKING_REREAD_MS);
    return () => {
      clearInterval(timer);
    };
  }, [again, loadRuns, readAgain, loadReceipts]);

  // An update that takes the window's task out of the live rows (completed, archived) carries its
  // newest row: the window shows it until it closes, as an injected row. A fresh
  // snapshot that leaves it out carries none: it is read again. Whatever the feed says of the task
  // is newer than a read on its way.
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        const id = latest.current.showing;
        if (id === undefined) return;
        const inStore = live.getState().tasks.has(id);
        if (reset && !inStore) {
          readAgain(id);
          return;
        }
        // A task that became a routine is gone from the tasks: its window closes, as the routine's row
        // draws it now.
        if (changes.some((change) => change.type === "routine" && change.id === id)) {
          setShowing(undefined);
          setInjected(undefined);
          changed.current?.(undefined, true);
          return;
        }
        let named = reset;
        let left: TaskRow | undefined;
        for (const change of changes) {
          if (change.type !== "task" || change.id !== id) continue;
          named = true;
          left = inStore ? undefined : (change.after as TaskRow | undefined);
        }
        if (!named) return;
        if (inStore || left !== undefined) {
          rereads.current.begin("showing");
          setUnresolved(undefined);
        } else if (latest.current.unresolved === id) {
          readAgain(id);
        }
        if (left !== undefined) setInjected(left);
      }),
    [live, readAgain],
  );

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

  const showTask = useCallback(
    (task: TaskRow) => {
      setShowing(task.id);
      setCurrent(task.id);
      // An injected row belongs to its window: another task's window ends it. A row the live store
      // does not hold (a finished task in Completed) is kept as the window's, so the window keeps
      // it if the view's next read leaves it out.
      const inStore = live.getState().tasks.has(task.id);
      setInjected((known) => (known?.id === task.id ? known : inStore ? undefined : task));
      setUnresolved((known) => (known?.id === task.id ? known : undefined));
      watched.current.add(task.id);
      loadReceipts(task.id);
      loadRuns(task.id);
    },
    [loadReceipts, loadRuns, live],
  );

  /**
   * The person opened or closed a window: that is the URL's task now (`ref`). A lookup of the
   * URL's earlier task that is still on its way is outdated, and the earlier URL, until the
   * router replaces it, is not applied again.
   */
  const chosen = useCallback((ref: string | undefined) => {
    handled.current = ref;
    lookups.current.begin("target");
    asking.current = undefined;
    leaving.current = wanted.current === ref ? undefined : { ref: wanted.current };
  }, []);

  // The URL's task (a link, `ttasks open <task>`, a reload, Back and Forward) opens once it is
  // found: in the live rows, or read with `task.get` once the rows are live and do not hold it.
  // A URL without a task closes the window. A task that does not exist leaves the URL with a toast. Each
  // URL task is applied once (`handled`): the URL this list wrote itself, after the person
  // opened or closed a window, is already applied, so a frame in between never undoes a click.
  useEffect(() => {
    if (leaving.current !== undefined) {
      if (wantedRef === leaving.current.ref) return;
      leaving.current = undefined;
    }
    if (wantedRef === handled.current) return;
    if (wantedRef === undefined) {
      handled.current = undefined;
      asking.current = undefined;
      setShowing(undefined);
      setInjected(undefined);
      return;
    }
    const matches = (row: TaskRow) => row.ref === wantedRef || row.id === wantedRef;
    const row =
      [...state.tasks.values()].find(matches) ??
      (injected !== undefined && matches(injected) ? injected : undefined);
    if (row !== undefined) {
      handled.current = wantedRef;
      if (latest.current.showing !== row.id) showTask(row);
      return;
    }
    if (state.phase !== "live" || asking.current === wantedRef) return;
    asking.current = wantedRef;
    const newest = lookups.current.begin("target");
    // An answer applies only while it is the newest lookup and the URL still names its task: the
    // person may have chosen another row, or gone Back, while it was on its way.
    const applies = () => newest() && wanted.current === wantedRef;
    const settled = () => {
      if (asking.current === wantedRef) asking.current = undefined;
    };
    const { nodes } = state;
    api.client.task
      .get({ task: wantedRef })
      .then((read) => {
        settled();
        if (!applies() || read.view !== "digest") return;
        handled.current = wantedRef;
        const found = rowOfFacts(read.task, nodes, latest.current.today);
        setInjected(found);
        showTask(found);
      })
      .catch((error: unknown) => {
        if (live.failed(error)) return;
        settled();
        if (!applies()) return;
        handled.current = wantedRef;
        say(t("task.gone"));
        changed.current?.(undefined, true);
      });
  }, [wantedRef, state, injected, api, live, say, t, showTask]);

  /** Where focus goes back to when the window closes: the row it was opened from, or its neighbours. */
  const opener = useRef<{ key: string | undefined; keys: readonly string[] } | undefined>(
    undefined,
  );
  /** The task whose window opened with its title's editor (F2 on its row), by reference. */
  const [renaming, setRenaming] = useState<string | undefined>(undefined);
  // The window closed (Close, Escape, Back): focus goes back to the row it was opened from, or the
  // nearest row that is left, unless it already went somewhere in the page. After the overlay gave
  // focus back, which it does as it goes.
  // A window a link or a reload opened has no row it came from: its own row, if the list has it.
  // A row on its way out after a check-off leaves first: a focused row holds its place, so focus
  // put in the list sooner would keep a row where it no longer belongs, to move under the next click.
  const shownBefore = useRef<string | undefined>(undefined);
  const returning = useRef<{ key: string | undefined; keys: readonly string[] } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (showing !== undefined) {
      shownBefore.current = showing;
      returning.current = undefined;
      return;
    }
    const shown = shownBefore.current;
    if (shown !== undefined) {
      returning.current = opener.current ?? rowsAround(shown);
      opener.current = undefined;
      shownBefore.current = undefined;
      setRenaming(undefined);
    }
    const from = returning.current;
    if (from === undefined || [...holding.values()].some((entry) => entry.done)) return;
    const frame = requestAnimationFrame(() => {
      returning.current = undefined;
      const active = document.activeElement;
      if (active !== null && active !== document.body && active.closest("[data-list]") !== null) {
        return;
      }
      focusNear(from);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [showing, holding]);

  /** Closes the window; an injected task leaves with it (its route is left). */
  const closeWindow = useCallback(() => {
    chosen(undefined);
    setShowing(undefined);
    setInjected(undefined);
    setUnresolved(undefined);
    changed.current?.(undefined);
  }, [chosen]);

  /**
   * Shows a task in the window: one the live rows hold at once, another once the URL names it
   * (read with `task.get`). From a row, the window opens over the list; from the window, it follows.
   */
  const show = useCallback(
    (task: Pick<TaskRow, "ref">, how?: "rename") => {
      setRenaming(how === "rename" ? task.ref : undefined);
      // A row hands its whole task (a finished one the live rows may not hold); a link, its reference.
      const row =
        "id" in task
          ? (task as TaskRow)
          : [...live.getState().tasks.values()].find((r) => r.ref === task.ref);
      if (row !== undefined && latest.current.showing === row.id) return;
      if (latest.current.showing === undefined) opener.current = rowsAround(row?.id);
      if (row !== undefined) {
        chosen(row.ref);
        showTask(row);
      }
      changed.current?.(task);
    },
    [live, chosen, showTask],
  );

  /** The click's receipt shows at once, unless a list already holds it: that one is newer. */
  const shown = useCallback(
    (task: TaskRow, receipt: Receipt) => {
      setReceipts((known) => {
        const list = known.get(task.id) ?? [];
        if (list.some((r) => r.id === receipt.id)) return known;
        return new Map(known).set(task.id, [...list, receipt]);
      });
      loadReceipts(task.id);
    },
    [loadReceipts],
  );

  /**
   * A run as the service just answered for it shows at once, in its place among the task's runs,
   * unless a newer read has it further along; the task's runs are read again.
   */
  const showRun = useCallback(
    (task: string, run: Run, reload = true) => {
      setRuns((known) => {
        const list = known.get(task) ?? [];
        const at = list.findIndex((r) => r.id === run.id);
        if (at < 0) return new Map(known).set(task, [...list, run]);
        if ((list[at]?.version ?? -1) > run.version) return known;
        const next = [...list];
        next[at] = run;
        return new Map(known).set(task, next);
      });
      if (reload) loadRuns(task);
    },
    [loadRuns],
  );

  /** Each task's last Open refused on its folder, until an Open of it goes through. */
  const [refusals, setRefusals] = useState<ReadonlyMap<string, FolderRefusal>>(new Map());
  const refuse = useCallback((task: string, refused: FolderRefusal | undefined) => {
    setRefusals((known) => {
      if (known.get(task) === refused) return known;
      const next = new Map(known);
      if (refused === undefined) next.delete(task);
      else next.set(task, refused);
      return next;
    });
  }, []);

  /**
   * Puts a brief on the clipboard, in the person's click. True once it is there. `then`
   * is said after the copy's outcome, in the same toast when the copy failed, so neither hides it.
   */
  const toClipboard = useCallback(
    (text: string, pack = false, then?: string): Promise<boolean> =>
      navigator.clipboard.writeText(text).then(
        () => {
          say(t(pack ? "row.packCopied" : "row.promptCopied"));
          if (then !== undefined) say(then);
          return true;
        },
        () => {
          say(then === undefined ? t("row.copyFailed") : `${t("row.copyFailed")} ${then}`);
          return false;
        },
      ),
    [say, t],
  );

  // The row actions read the latest state through a ref: one object for every row, for good.
  latest.current = { showing, unresolved: unresolved?.id, today: clock.today };
  const actions = useMemo<RowActions>(() => {
    // A T3 launch's thread, brought up in T3 Code: its brief too when that never came up.
    const openInT3 = (launch: string): void => {
      api.t3("open", launch).then(
        ({ opened }) => {
          if (opened !== true) say(t("row.t3NotUp"));
        },
        (error: unknown) => {
          if (!live.failed(error)) say(t("row.t3NotUp"));
        },
      );
    };
    // What T3 Code's refusal offers: Start when it does not run (Pair needs its server), Pair when
    // TTasks is not paired, or the pairing ended or allows too little.
    const t3Next = (why: string, instance: string): ToastAction | undefined => {
      const act =
        why === "not_running"
          ? "start"
          : why === "not_paired" || why === "reconnect" || why === "pairing_denied"
            ? "pair"
            : undefined;
      if (act === undefined) return undefined;
      const answer = act === "start" ? "row.t3Starting" : "row.t3Pairing";
      return {
        label: { id: act === "start" ? "row.t3Start" : "row.t3Pair" },
        run: () => {
          refusedIn(instance, undefined);
          api.t3(act).then(
            ({ opened }) => {
              say(t(answer, { opened: opened === true ? "yes" : String(opened) }));
            },
            (error: unknown) => {
              if (!live.failed(error)) say(t(answer, { opened: "no" }));
            },
          );
        },
      };
    };
    return {
      show,
      // Open (A4's `launch.open`). A link whose app may drop the brief (Claude Desktop, the Codex
      // app) puts it on the clipboard too.
      // A folder whose marker says it may be another one opens only when the person says so: the
      // toast asks, and its action opens it there and marks it. The composer's words stay in its
      // field until then. Once the service saved them on the task the field clears, as for Note.
      // An Open without an answer may have saved them and opened: until the service answers, the
      // same Open (task, instance and what it carries, "Open anyway" included) carries the same
      // request ID, also after a reload and from another tab, so it neither saves the words twice
      // nor opens a second window. An Open the service answers with a session that already runs
      // starts nothing: the read of busy shows it Running.
      open: (
        task: TaskRow,
        instance: Instance,
        { text, draft, request, another = false, run }: OpenWith = {},
      ) => {
        const key = `open\n${task.id}\n${instance.key}`;
        const name = openName(live.spaceId ?? "", task.id, instance.key);
        const asked = openAsked(another, text, request, run);
        const launch = (markFolder: boolean): Promise<Receipt | undefined> => {
          watched.current.add(task.id);
          const id = unansweredOpens.idFor(name, asked);
          return api
            .openLaunch(task.id, instance.key, id, {
              markFolder,
              another,
              ...(text === undefined ? {} : { text }),
              ...(request === undefined ? {} : { request }),
              ...(run === undefined ? {} : { run }),
            })
            .then(async (opened) => {
              const { receipt, copy } = opened;
              unansweredOpens.answered(name, id);
              refuse(task.id, undefined);
              shown(task, receipt);
              refusedIn(
                instance.key,
                receipt.state === "failed" ? (receipt.reason ?? "") : undefined,
              );
              loadBusy();
              const space = live.spaceId;
              if (text !== undefined && space !== undefined && opened.note !== undefined) {
                savedWords(space, task.id, draft ?? text);
              }
              // What this way of opening could not carry is said before the person sends anything.
              // A second click while the first was opening got that launch: its words are a note.
              const said = [
                ...(opened.briefSent === true
                  ? [t("row.briefSent", { label: instance.label })]
                  : []),
                ...(opened.leftOut.length > 0
                  ? [
                      t("row.openedWithout", {
                        label: instance.label,
                        what: list(opened.leftOut.map((code) => t("row.leftOut", { what: code }))),
                      }),
                    ]
                  : []),
                ...(opened.text === "note"
                  ? [t("row.openedEarlier", { label: instance.label })]
                  : []),
              ];
              const then = said.length === 0 ? undefined : said.join(" ");
              // T3 Code refused before making a thread: why, and what to do.
              if (
                receipt.state === "failed" &&
                (receipt.reason === "model_unavailable" ||
                  receipt.reason === "no_default_model" ||
                  receipt.reason === "pairing_denied")
              ) {
                say(
                  t("row.openT3", { why: receipt.reason, label: instance.label }),
                  t3Next(receipt.reason, instance.key),
                );
              }
              // T3 Code made the thread and did not come forward: the same thread, brought up.
              if (opened.linkOpened === false) {
                say(t("row.t3NotUp"), {
                  label: { id: "row.openInT3" },
                  run: () => {
                    openInT3(receipt.id);
                  },
                });
              }
              // The app takes the brief by paste: it opens without it when the copy failed.
              if (copy !== undefined)
                return (await toClipboard(copy, false, then)) ? receipt : undefined;
              if (then !== undefined) say(then);
              return receipt;
            })
            .catch((error: unknown) => {
              const answered = refusedBy(error);
              if (answered) unansweredOpens.refused(name, id);
              if (live.failed(error)) return undefined;
              if (!answered) {
                say(t("row.openUnanswered", { label: instance.label }));
                loadReceipts(task.id);
                return undefined;
              }
              // A space that takes no change: why, and no Try again, which could not work.
              const readOnly = readOnlyReason(error);
              if (readOnly !== undefined) {
                refuse(task.id, undefined);
                say(t("row.openReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }));
                return undefined;
              }
              // Its agent could not use the tools in this space: Settings is where that changes.
              const home = homeRefusal(error);
              if (home !== undefined) {
                refuse(task.id, undefined);
                say(
                  t("row.openOtherSpace", {
                    label: instance.label,
                    space: home.works ?? t("apps.otherSpace"),
                  }),
                );
                return undefined;
              }
              // T3 Code cannot open it now: why, and Start or Pair where they help.
              const t3Why = t3Refusal(error);
              if (t3Why !== undefined) {
                refuse(task.id, undefined);
                refusedIn(instance.key, t3Why);
                say(
                  t("row.openT3", { why: t3Why, label: instance.label }),
                  t3Next(t3Why, instance.key),
                );
                return undefined;
              }
              // A Continue that could not open says why: nothing was stopped unless it says so.
              const notContinued = continueRefusal(error);
              if (notContinued !== undefined) {
                refuse(task.id, undefined);
                say(t("run.continueRefused", { why: notContinued }));
                return undefined;
              }
              const cannot = instanceRefusal(error);
              if (cannot !== undefined) {
                refuse(task.id, undefined);
                refusedIn(instance.key, cannot);
                say(
                  t(REFUSED_WORDS[cannot], {
                    label: instance.label,
                  }),
                );
                return undefined;
              }
              const found = folderRefusal(error);
              if (found === undefined) {
                refuse(task.id, undefined);
                say(t("row.openFailed"));
                return undefined;
              }
              // The window's folder line says what was found and offers the ways on: use
              // this folder (a marker's question), or choose another. The toast says it once.
              const marker = MARKER_REASONS.has(found.reason);
              const refused: FolderRefusal = marker
                ? {
                    ...found,
                    anyway: () => {
                      void launch(true);
                    },
                  }
                : found;
              refuse(task.id, refused);
              const chooseAnother = {
                label: { id: "row.chooseFolder" } as const,
                run: () => {
                  refuse(task.id, { ...refused, choose: true });
                  show(task);
                },
              };
              if (marker) {
                say(t("row.openMarker", markerWords(refused)), {
                  label: { id: "row.openAnyway" },
                  run: () => {
                    void launch(true);
                  },
                });
              } else if (refused.reason === "other_machine") {
                say(t("row.openElsewhere"), chooseAnother);
              } else if (refused.folder === undefined) {
                say(t("row.openWorkFolder"));
              } else {
                say(
                  t("row.openFolder", { reason: refused.reason, folder: refused.folder }),
                  chooseAnother,
                );
              }
              return undefined;
            });
        };
        // A click while this tab's Open of the same task and agent waits for its answer is that
        // same Open.
        const waiting = clicks.current.get(key);
        if (waiting !== undefined) return waiting;
        const first = launch(false).finally(() => clicks.current.delete(key));
        clicks.current.set(key, first);
        return first;
      },
      // Copy: the pointer brief, as a launch of its own whose reference an agent redeems.
      // Shift+Copy: the context pack, for an app without the tools.
      copy: (task, pack = false, text) => {
        watched.current.add(task.id);
        return api
          .openLaunch(task.id, undefined, requestId(), {
            pack,
            ...(text === undefined ? {} : { text }),
          })
          .then(({ receipt, copy }) => {
            shown(task, receipt);
            return copy === undefined ? false : toClipboard(copy, pack);
          })
          .catch((error: unknown) => {
            // The service made no brief: nothing reached the clipboard to be refused there.
            if (live.failed(error)) return false;
            const readOnly = readOnlyReason(error);
            say(
              readOnly === undefined
                ? t("row.copyNotMade")
                : t("row.copyReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }),
            );
            return false;
          });
      },
      // The folder opens on the computer the service runs on: the page is served there only, and
      // the toast names that computer for a page looked at through a forwarded port.
      folder: (task) => {
        api.showFolder(task.id).then(
          ({ opened, machine }) => {
            say(t("row.folderShown", { machine: machine ?? "", opened: opened ? "yes" : "no" }));
          },
          (error: unknown) => {
            if (live.failed(error)) return;
            const refused = folderRefusal(error);
            say(t("row.folderNotShown", { reason: refused?.reason ?? "other" }));
          },
        );
      },
      folderChanged: (task) => {
        refuse(task.id, undefined);
      },
      openInT3,
      // Run: the service queues the run and answers at once; the thread shows it from then on,
      // and the feed brings each of its steps. A refusal starts nothing and says why where the
      // person clicked; the folder line says it too when the folder is the reason. Without an
      // answer, or with the service's internal failure, the run may have been queued: until the
      // service answers it, also after a reload, the same Run carries the same request ID, so the
      // service gives that run back instead of starting a second.
      run: (task, instance, text) => {
        watched.current.add(task.id);
        const asked = `${instance.key}\n${text ?? ""}`;
        const name = runName(live.spaceId ?? "", task.id);
        const id = unansweredRuns.idFor(name, asked);
        return api
          .startRun(task.id, instance.key, id, text)
          .then((run) => {
            const again = unansweredRuns.again(name, id);
            unansweredRuns.answered(name, id);
            refuse(task.id, undefined);
            showRun(task.id, run);
            setLast((before) =>
              before.run === instance.key ? before : { ...before, run: instance.key },
            );
            // A press again answered with a run that already ended: that request was taken
            // before. The words stay, and the next press is a new run.
            if (again && run.ended_at !== null) {
              say(t("run.alreadyTaken"));
              return undefined;
            }
            return run;
          })
          .catch((error: unknown) => {
            const refusedHere = error instanceof Refused && error.code !== "internal";
            if (refusedHere) unansweredRuns.refused(name, id);
            if (live.failed(error)) return undefined;
            if (!refusedHere) {
              say(t("run.unanswered"));
              loadRuns(task.id);
              return undefined;
            }
            const readOnly = readOnlyReason(error);
            if (readOnly !== undefined) {
              say(t("run.readOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }));
              return undefined;
            }
            const refused = runRefusal(error);
            if (refused.reason === "folder_missing" && refused.folder !== undefined) {
              refuse(task.id, { reason: "path_missing", folder: refused.folder });
            }
            say(t("run.refused", { ...refused.words, label: instance.label }));
            return undefined;
          });
      },
      // Stop answers at once: the entry says it is stopping until the service answers, and the
      // record then says what ended. Without an answer the Stop may have arrived: the run shows as
      // the service last said, with its Stop, and is read again.
      stop: (task, run) => {
        const reads = runReadsBegun.current;
        setStops((known) => new Map(known).set(run.id, { version: run.version, reads }));
        const answered = () => {
          setStops((known) => {
            const next = new Map(known);
            next.delete(run.id);
            return next;
          });
        };
        api
          .stopRun(run.id)
          .then((after) => {
            answered();
            showRun(task.id, after);
          })
          .catch((error: unknown) => {
            answered();
            if (!live.failed(error)) {
              const readOnly = readOnlyReason(error);
              say(
                readOnly !== undefined
                  ? t("run.stopReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) })
                  : refusedBy(error)
                    ? t("run.stopFailed")
                    : t("run.stopUnanswered"),
              );
            }
            loadRuns(task.id);
          });
      },
      // The star is a person's edit like any other: shown at once, with a base, undoable.
      star: (task, on) => {
        edits.edit(task, starChange(on, latest.current.today));
      },
      // The view's move out of it: through the one edit path, with its toast and undo.
      move: (task, kind) => {
        edits.edit(task, kind === "triage" ? triageChange(task.status) : statusChange("open"));
      },
      // Check-off, or during this tab's own hold, its undo.
      check: (task, from) => {
        const entry = edits.getState().leaving.get(task.id);
        if (entry?.done === true) {
          edits.uncheck(task.id);
          return;
        }
        // Steps the page holds ask at once; the service names any it does not hold. Focus
        // stays on the box while the dialog asks: Cancel leaves it there.
        const open = openBelow(live.getState().tasks.values(), task.id);
        if (open.length > 0) {
          setToConfirm({ task, open, ...(from === undefined ? {} : { from }) });
          return;
        }
        if (from !== undefined) focusAfter(from);
        edits.checkOff(task, undefined, undefined, (refs) => {
          const rows = [...live.getState().tasks.values()];
          setToConfirm({
            task,
            open: refs.map((ref) => rows.find((r) => r.ref === ref) ?? { id: ref, ref, title: "" }),
          });
        });
      },
      ask: (task, field) => {
        if (live.spaceId !== undefined) askFor(live.spaceId, task.id, field);
      },
      current: (task) => {
        setCurrent(task.id);
      },
    };
  }, [
    api,
    live,
    edits,
    show,
    refuse,
    refusedIn,
    say,
    shown,
    showRun,
    loadBusy,
    loadRuns,
    t,
    list,
    toClipboard,
  ]);

  const onCurrent = useCallback((key: string) => {
    setCurrent(key);
  }, []);

  // The current row: the one chosen, or the first row when none is (or it left the view).
  let currentKey = current !== undefined && items.index.has(current) ? current : undefined;
  if (currentKey === undefined) currentKey = items.items.find((i) => i.kind === "row")?.key;

  const leavingOf = (id: string) => {
    const entry = holding.get(id);
    return keepsFinished && entry?.out === true ? undefined : entry;
  };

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
      ctx={item.finished && item.task.lifecycle !== "active" ? finishedCtx : ctx}
      current={place.current}
      fresh={fresh.has(item.key)}
      posinset={item.posinset}
      setsize={item.setsize}
      depth={item.depth}
      actions={actions}
      leaving={leavingOf(item.key)}
      muted={muted?.has(item.key) === true}
      beneath={beneath?.(item.task)}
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
        // The empty line shows once the rows are live; the list keeps a row that holds focus.
        {...(state.phase === "live" && empty !== undefined
          ? { empty: <p className={styles.line}>{empty}</p> }
          : {})}
      />
      {showingRow === undefined ? null : (
        <WindowOverlay
          label={showingRow.title}
          id={showingRow.id}
          name={showingRow.ref}
          onClose={closeWindow}
        >
          <TaskWindow
            key={showingRow.id}
            task={showingRow}
            receipts={receipts.get(showingRow.id) ?? NO_RECEIPTS}
            busy={busy.get(showingRow.id)}
            runs={withStops(runs.get(showingRow.id) ?? NO_RUNS, stops)}
            read={receipts.has(showingRow.id) && runs.has(showingRow.id)}
            runsFailed={runsFailed.has(showingRow.id)}
            unresolved={
              unresolved?.id === showingRow.id
                ? unresolved.failed
                  ? "failed"
                  : "reading"
                : undefined
            }
            instances={launches ? state.instances : NO_INSTANCES}
            last={last}
            cannot={cannot}
            actions={actions}
            refused={refusals.get(showingRow.id)}
            renaming={renaming === showingRow.ref}
            behind={behindNow()}
            onBack={() => {
              window.history.back();
            }}
            onClose={closeWindow}
          />
        </WindowOverlay>
      )}
      <div className={styles.announce} role="status" aria-live="polite">
        {announcement}
      </div>
      {toConfirm === undefined ? null : (
        <FinishDialog
          task={toConfirm.task}
          open={toConfirm.open}
          onCancel={() => {
            setToConfirm(undefined);
          }}
          onChoose={(subtasks) => {
            const { task, open, from } = toConfirm;
            // The list keeps a row that holds focus, so focus never stays on a step "all" took.
            if (from !== undefined) {
              const leaving = subtasks === "all" ? open.map((step) => step.id) : [];
              afterDialog.current = { from, leaving: new Set(leaving) };
            }
            setToConfirm(undefined);
            edits.checkOff(task, undefined, subtasks);
          }}
        />
      )}
    </>
  );
}

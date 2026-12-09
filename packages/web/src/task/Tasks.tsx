// The page's task window, held by the shell over whatever view is on screen: which task it shows
// (the address's, `?task=`, or one the person opened), the actions every row and the window take,
// and the check-off dialog. A view's list reads which task is shown, so its row is the current one.
//
// The window keeps a task that leaves the live rows under it (finished, moved, in the Trash): as
// this tab's own edit leaves it, else live, else read with `task.get`, else as it last showed it.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Instance } from "@ttasks/contracts/runs";
import { openBelow, type TaskRow } from "@ttasks/client/store";
import { Refused, requestId, type Receipt } from "../api.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { starChange, statusChange, triageChange } from "../edit/change.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { useEditState, useEdits } from "../edit/useEdits.ts";
import { useShowFolder } from "../folder/show.ts";
import { useT } from "../i18n/intl.tsx";
import { Latest } from "../latest.ts";
import type { OpenWith, RowActions } from "../row/actions.ts";
import { afterRun, MARKER_REASONS, runAgent, runAsked, type FolderRefusal } from "../row/launch.ts";
import { focusAfter } from "../row/Row.tsx";
import { sayMsg } from "../row/say.ts";
import { useClock } from "../row/useClock.ts";
import { refusedBy, useOpenAnswer } from "../row/useOpenAnswer.ts";
import { useLive, useServes } from "../store/hooks.ts";
import {
  openAsked,
  openName,
  runName,
  unansweredOpens,
  unansweredRuns,
} from "../views/unanswered.ts";
import { WindowOverlay } from "../window/Window.tsx";
import { behindNow } from "../window/history.ts";
import { usePanel } from "../panel/context.ts";
import { reachList } from "../list/reach.ts";
import { askFor } from "./composer.ts";
import { rowOfFacts } from "./detail.ts";
import { FinishDialog } from "./FinishDialog.tsx";
import { FollowProvider, useAgentApps, useFollowWrites, useTaskFollow } from "./follow.tsx";
import { runRefusal } from "./runs.ts";
import { TaskWindow, type TaskWindowProps } from "./TaskWindow.tsx";

const NO_INSTANCES: readonly Instance[] = [];
/** How often a failed read of the window's task is tried again. */
const REREAD_MS = 60_000;

/** Puts a task in the address, or none; `gone`: the address's task does not exist. */
type Expand = (task: Pick<TaskRow, "ref"> | undefined, gone?: boolean) => void;

interface Shown {
  /** The task the window shows, by ID. */
  readonly shown: string | undefined;
  /** What a row and the window do with a task. A window has no list: `current` does nothing. */
  readonly actions: RowActions;
  /** Puts a task in the address, as a link to it does. */
  readonly expand: Expand;
  /** Calls `read` with the window's task each time it is read apart from the feed. */
  readonly onRead: (read: (task: TaskRow) => void) => () => void;
}

const ShownContext = createContext<Shown | undefined>(undefined);

/** The page's task window: which task it shows, and what rows and the window do. */
export function useShownTask(): Shown {
  const shown = useContext(ShownContext);
  if (shown === undefined) throw new Error("The task window is read inside Tasks");
  return shown;
}

/**
 * A view that keeps its own rows (a search's) shows the window's task as a read apart from the
 * feed found it.
 */
export function useTaskRead(read: (task: TaskRow) => void): void {
  const { onRead } = useShownTask();
  useEffect(() => onRead(read), [onRead, read]);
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

/** Focus on a task's row in the list on screen, as a window's Close gives it; else on the list. */
export function focusRowOf(id: string | undefined): void {
  focusNear(rowsAround(id));
  const at = document.activeElement;
  if (at === null || at.closest("[data-list]") === null) reachList();
}

/** The task window with what the task's agents did, read while it is shown. */
export function FollowedTaskWindow(
  props: Omit<TaskWindowProps, "receipts" | "runs" | "read" | "runsFailed" | "refused">,
) {
  const followed = useTaskFollow(props.task.id);
  return <TaskWindow {...props} {...followed} />;
}

export interface TasksProps {
  /**
   * The task the address names (a reference or an ID): its window opens once it is found. In the
   * live rows, or else read with `task.get`: a task of another lifecycle, or one the view leaves
   * out. Undefined: no window.
   */
  readonly task?: string | undefined;
  /**
   * The person opened a task, followed to another in its window, or closed it: the page puts it in
   * the address.
   */
  readonly onExpand?: Expand;
  /**
   * The page under the window, by its path. A question a page asked (a check-off's) leaves with
   * it, and the focus goes back to a row only on the page the window was shown over.
   */
  readonly page?: string | undefined;
  readonly children: ReactNode;
}

/** What a task's reads, its window and its check-off need, for everything inside it. */
export function Tasks(props: TasksProps) {
  return (
    <FollowProvider>
      <TaskWindowHost {...props} />
    </FollowProvider>
  );
}

const nowhere: Expand = () => undefined;

function TaskWindowHost({ task: wantedRef, onExpand = nowhere, page, children }: TasksProps) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const showFolder = useShowFolder();
  const state = useLive();
  // A space that cannot open or run tasks yet offers no agent in the window.
  const launches = useServes("launch/busy");
  const edits = useEdits();
  const { leaving: holding, finishing } = useEditState();
  const { today } = useClock(false);
  const { busy, last, cannot } = useAgentApps();
  const reads = useFollowWrites();
  const [showing, setShowing] = useState<string | undefined>(undefined);
  // The side panel, read when a task is opened: the actions stay one object for every row.
  const panel = usePanel();
  const panelNow = useRef(panel);
  panelNow.current = panel;
  /** The window went into the panel: the focus went with it, not back to a row. */
  const docked = useRef(false);
  const pageNow = useRef(page);
  pageNow.current = page;
  // A check-off of a task with open subtasks waits for the person's choice in the dialog, on the
  // page that asked: another page (Back, the side menu, a `g` key) drops the question.
  const [asked, setToConfirm] = useState<{
    task: TaskRow;
    open: readonly Pick<TaskRow, "id" | "ref" | "title">[];
    /** The box the person checked: focus moves on from it once the dialog is answered. */
    from?: HTMLElement;
    page: string | undefined;
  }>();
  const toConfirm = asked?.page === page ? asked : undefined;
  useEffect(() => {
    setToConfirm((known) => (known === undefined || known.page === page ? known : undefined));
  }, [page]);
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
  /** The window's task, read with `task.get` because the live rows do not hold it. */
  const [injected, setInjected] = useState<TaskRow | undefined>(undefined);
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
  /** The address's task whose `task.get` is on its way: asked once, not at every frame. */
  const asking = useRef<string | undefined>(undefined);
  /** The address's task this window has applied, or written itself. */
  const handled = useRef<string | undefined>(wantedRef === undefined ? undefined : "");
  /** The address's task as this render reads it. */
  const wanted = useRef(wantedRef);
  wanted.current = wantedRef;
  /**
   * The address's task the person has just left by opening or closing a window: until the router
   * puts the new address in place, a frame that renders with the old one must not apply it again.
   */
  const leaving = useRef<{ ref: string | undefined } | undefined>(undefined);
  /** The address's `task.get`: the newest one applies, and the person's own choice outdates it. */
  const lookups = useRef(new Latest());
  /** The window's task's read after a fresh snapshot left it out: the newest one applies. */
  const rereads = useRef(new Latest());
  /**
   * The window's task a fresh snapshot left out, until a read or the feed says how it is now; and
   * whether the last read of it failed.
   */
  const [unresolved, setUnresolved] = useState<{ id: string; failed: boolean } | undefined>();
  /** The views that show the window's task as a read found it. */
  const readers = useRef(new Set<(task: TaskRow) => void>());
  const onRead = useCallback((read: (task: TaskRow) => void) => {
    readers.current.add(read);
    return () => {
      readers.current.delete(read);
    };
  }, []);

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
  useLayoutEffect(() => {
    held.current = showingRow;
  });

  /**
   * Reads the window's task a fresh snapshot left out: the window shows it as the read found it,
   * or closes and says so when it no longer exists. Until then it is unresolved: the window says so
   * and offers nothing. Only the newest read applies, and none once the feed said something newer.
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
          for (const read of readers.current) read(row);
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
          say(t("task.gone"), undefined, { outlivesView: true });
          changed.current(undefined, true);
        });
    },
    [api, live, say, t],
  );

  // A read of the window's task that a fresh snapshot left out failed: it is tried again.
  const unread =
    unresolved?.failed === true && unresolved.id === showing ? unresolved.id : undefined;
  useEffect(() => {
    if (unread === undefined) return;
    const timer = setInterval(() => {
      readAgain(unread);
    }, REREAD_MS);
    return () => {
      clearInterval(timer);
    };
  }, [unread, readAgain]);

  // An update that takes the window's task out of the live rows (completed, archived) carries its
  // newest row: the window shows it until it closes, as an injected row. A fresh snapshot that
  // leaves it out carries none: it is read again. Whatever the feed says of the task is newer than
  // a read on its way.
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
        // A task that became a routine is gone from the tasks: its window closes, as the routine's
        // row draws it now.
        if (changes.some((change) => change.type === "routine" && change.id === id)) {
          setShowing(undefined);
          setInjected(undefined);
          changed.current(undefined, true);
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

  const showTask = useCallback(
    (task: TaskRow) => {
      setShowing(task.id);
      // An injected row belongs to its window: another task's window ends it. A row the live store
      // does not hold (a finished task in Completed) is kept as the window's, so the window keeps
      // it if the view's next read leaves it out.
      const inStore = live.getState().tasks.has(task.id);
      setInjected((known) => (known?.id === task.id ? known : inStore ? undefined : task));
      setUnresolved((known) => (known?.id === task.id ? known : undefined));
    },
    [live],
  );

  /**
   * The person opened or closed a window: that is the address's task now (`ref`). A lookup of the
   * address's earlier task that is still on its way is outdated, and the earlier address, until
   * the router replaces it, is not applied again.
   */
  const chosen = useCallback((ref: string | undefined) => {
    handled.current = ref;
    lookups.current.begin("target");
    asking.current = undefined;
    leaving.current = wanted.current === ref ? undefined : { ref: wanted.current };
  }, []);

  // The address's task (a link, `ttasks open <task>`, a reload, Back and Forward) opens once it is
  // found: in the live rows, or read with `task.get` once the rows are live and do not hold it. An
  // address without a task closes the window. A task that does not exist leaves the address with a
  // toast. Each address's task is applied once (`handled`): the one this window wrote itself, after
  // the person opened or closed a window, is already applied, so a frame in between never undoes a
  // click.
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
    // An answer applies only while it is the newest lookup and the address still names its task:
    // the person may have chosen another row, or gone Back, while it was on its way.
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
        say(t("task.gone"), undefined, { outlivesView: true });
        changed.current(undefined, true);
      });
  }, [wantedRef, state, injected, api, live, say, t, showTask]);

  /** Where focus goes back to when the window closes: the row it was opened from, or its neighbours. */
  const opener = useRef<{ key: string | undefined; keys: readonly string[] } | undefined>(
    undefined,
  );
  /** The task whose window opened with its title's editor (F2 on its row), by reference. */
  const [renaming, setRenaming] = useState<string | undefined>(undefined);
  /**
   * The page the window was last shown over while the address named it. A window the address
   * leaves with its page (a link to another view, Back to one) gives focus back to nothing: the
   * new page puts it where it goes.
   */
  const shownOver = useRef<string | undefined>(undefined);
  if (wantedRef !== undefined) shownOver.current = page;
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
      const here = shownOver.current === pageNow.current && !docked.current;
      docked.current = false;
      returning.current = here ? (opener.current ?? rowsAround(shown)) : undefined;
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

  /** Closes the window; an injected task leaves with it (its address is left). */
  const closeWindow = useCallback(() => {
    chosen(undefined);
    setShowing(undefined);
    setInjected(undefined);
    setUnresolved(undefined);
    changed.current(undefined);
  }, [chosen]);

  /**
   * Shows a task in the window: one the live rows hold at once, another once the address names it
   * (read with `task.get`). From a row, the window opens over the list; from the window, it follows.
   */
  const show = useCallback(
    (task: Pick<TaskRow, "ref">, how?: "rename" | "panel" | "window") => {
      const beside = panelNow.current;
      if (how === "panel" && beside !== undefined) {
        beside.open(
          { ref: task.ref, ...("title" in task ? { title: task.title as string } : {}) },
          false,
        );
        return;
      }
      // The task the panel shows beside the list answers there, not in a second copy.
      if (how === undefined && beside?.mode === "beside" && beside.state.shown === task.ref) {
        beside.reveal();
        return;
      }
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
      changed.current(task);
    },
    [live, chosen, showTask],
  );

  const { refuse, refusedIn, setLast, loadBusy } = reads;
  const answers = useOpenAnswer(refusedIn);
  const { toClipboard } = answers;

  // The actions read the latest state through a ref: one object for every row, for good.
  latest.current = { showing, unresolved: unresolved?.id, today };
  const actions = useMemo<RowActions>(() => {
    const { openInT3 } = answers;
    return {
      show,
      // Open (`launch.open`). A link whose app may drop the brief (Claude Desktop, the Codex
      // app) puts it on the clipboard too.
      // A folder whose marker says it may be another one opens only when the person says so: the
      // toast asks, and its action opens it there and marks it. An Open without an answer may have
      // opened: until the service answers, the same Open (task, instance and what it carries,
      // "Open anyway" included) carries the same request ID, also after a reload and from another
      // tab, so it does not open a second window. An Open the service answers with a session that
      // already runs starts nothing: the read of busy shows it Running.
      open: (
        task: TaskRow,
        instance: Instance,
        { request, another = false, run }: OpenWith = {},
      ) => {
        const key = `open\n${task.id}\n${instance.key}`;
        const name = openName(live.spaceId ?? "", task.id, instance.key);
        const asked = openAsked(another, request, run);
        const launch = (markFolder: boolean): Promise<Receipt | undefined> => {
          reads.watch(task.id);
          const id = unansweredOpens.idFor(name, asked);
          return api
            .openLaunch(task.id, instance.key, id, {
              markFolder,
              another,
              ...(request === undefined ? {} : { request }),
              ...(run === undefined ? {} : { run }),
            })
            .then(async (opened) => {
              const { receipt } = opened;
              unansweredOpens.answered(name, id);
              refuse(task.id, undefined);
              reads.receipt(task.id, receipt);
              loadBusy();
              return (await answers.opened(opened, instance)) ? receipt : undefined;
            })
            .catch((error: unknown) => {
              const answered = refusedBy(error);
              if (answered) unansweredOpens.refused(name, id);
              if (live.failed(error)) return undefined;
              if (!answered) {
                say(t("row.openUnanswered", { label: instance.label }));
                reads.loadReceipts(task.id);
                return undefined;
              }
              const found = answers.refused(error, instance);
              if (found === undefined) {
                refuse(task.id, undefined);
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
              answers.folderSaid(
                refused,
                () => {
                  void launch(true);
                },
                chooseAnother,
              );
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
      copy: (task, pack = false) => {
        reads.watch(task.id);
        return api
          .openLaunch(task.id, undefined, requestId(), { pack })
          .then(({ receipt, copy }) => {
            reads.receipt(task.id, receipt);
            return copy === undefined ? false : toClipboard(copy, pack);
          })
          .catch((error: unknown) => {
            answers.copyRefused(error);
            return false;
          });
      },
      folder: (task) => {
        showFolder(task.id);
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
      run: (task, choice, text) => {
        reads.watch(task.id);
        const { instance } = choice;
        const name = runName(live.spaceId ?? "", task.id);
        const id = unansweredRuns.idFor(name, runAsked(choice, text));
        return api
          .startRun(task.id, runAgent(choice), id, text)
          .then((run) => {
            const again = unansweredRuns.again(name, id);
            unansweredRuns.answered(name, id);
            refuse(task.id, undefined);
            reads.showRun(task.id, run);
            setLast((before) => afterRun(before, choice));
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
              reads.loadRuns(task.id);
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
            say(t("run.refused", { ...refused.words, label: instance.label, on: "task" }));
            return undefined;
          });
      },
      // Stop answers at once: the entry says it is stopping until the service answers, and the
      // record then says what ended. Without an answer the Stop may have arrived: the run shows as
      // the service last said, with its Stop, and is read again.
      stop: (task, run) => {
        const answered = reads.stopping(run);
        api
          .stopRun(run.id)
          .then((after) => {
            answered();
            reads.showRun(task.id, after);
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
            reads.loadRuns(task.id);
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
          setToConfirm({
            task,
            open,
            ...(from === undefined ? {} : { from }),
            page: pageNow.current,
          });
          return;
        }
        if (from !== undefined) focusAfter(from);
        const where = pageNow.current;
        edits.checkOff(task, undefined, undefined, (refs) => {
          // The service's answer came after the person left the page: nothing asks there.
          if (pageNow.current !== where) return;
          const rows = [...live.getState().tasks.values()];
          setToConfirm({
            task,
            open: refs.map((ref) => rows.find((r) => r.ref === ref) ?? { id: ref, ref, title: "" }),
            page: where,
          });
        });
      },
      ask: (task, field) => {
        if (live.spaceId !== undefined) askFor(live.spaceId, task.id, field);
      },
      current: () => undefined,
    };
  }, [
    api,
    live,
    edits,
    show,
    reads,
    refuse,
    say,
    setLast,
    loadBusy,
    t,
    toClipboard,
    answers,
    showFolder,
  ]);

  const expand = useCallback<Expand>((...address) => {
    changed.current(...address);
  }, []);
  const value = useMemo<Shown>(
    () => ({ shown: showing, actions, expand, onRead }),
    [showing, actions, expand, onRead],
  );

  return (
    <ShownContext.Provider value={value}>
      {children}
      {showingRow === undefined ? null : (
        <WindowOverlay
          label={showingRow.title}
          id={showingRow.id}
          name={showingRow.ref}
          onClose={closeWindow}
        >
          <FollowedTaskWindow
            key={showingRow.id}
            task={showingRow}
            busy={busy.get(showingRow.id)}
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
            renaming={renaming === showingRow.ref}
            behind={behindNow()}
            onBack={() => {
              window.history.back();
            }}
            onClose={closeWindow}
            {...(panel === undefined
              ? {}
              : {
                  move: {
                    to: "panel" as const,
                    go: () => {
                      docked.current = true;
                      panel.open(showingRow, true);
                      closeWindow();
                    },
                  },
                })}
          />
        </WindowOverlay>
      )}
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
    </ShownContext.Provider>
  );
}

// What the tab reads about its tasks beside the live rows, held once for the whole page: what
// busies each agent app (every row's tile and every window read it), the agents the space last
// opened a task in and ran one with, why an instance refused its last Open, and of each task that
// a window shows or that this tab launched: its receipts, its runs, the Stops on their way and its
// last Open refused on its folder.
//
// A mounted task follows its task (`useTaskFollow`): its receipts and runs are read as it mounts,
// and read again each minute while one of its runs works, a read of them failed, or a T3 Code
// thread of it may still be open. A launch event reads again what busies the apps and the receipts
// of the tasks the tab follows; a run event, the runs of a task the tab follows.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LastUsed } from "@ttasks/contracts/runs";
import type { Receipt, Run } from "../api.ts";
import { Session } from "../context.ts";
import { Latest } from "../latest.ts";
import {
  busyByTask,
  sameLast,
  startsRun,
  type BusyOf,
  type Cannot,
  type FolderRefusal,
} from "../row/launch.ts";
import { mergeRuns, withStops } from "./runs.ts";

const NO_RECEIPTS: readonly Receipt[] = [];
const NO_RUNS: readonly Run[] = [];

/**
 * What a working run says changes nothing in its record, so the runs of a task with one are read
 * again this often: how long it has said nothing stays true. A failed read is tried again as often:
 * what it would have brought may never be announced again.
 */
const WORKING_REREAD_MS = 60_000;

/** The waits before a failed read of busy is tried again, the last one repeating. */
const BUSY_RETRY_MS = [1_000, 2_000, 5_000, 15_000] as const;

/**
 * A T3 Code thread the task may still have: its state is read again each minute while the task is
 * followed, also while T3 Code did not answer, so it shows once T3 Code is back.
 */
const t3Open = (receipt: Receipt): boolean =>
  receipt.route === "t3-mcp" &&
  receipt.state === "confirmed" &&
  receipt.session !== "ended" &&
  receipt.session !== "restored";

function without<T>(set: ReadonlySet<T>, item: T): ReadonlySet<T> {
  const next = new Set(set);
  next.delete(item);
  return next;
}

/** What the reads hold now. */
interface FollowState {
  /** What busies each task's agent apps on this machine, as the service last said. */
  readonly busy: ReadonlyMap<string, BusyOf>;
  /** The agents the space last opened a task in and ran one with here: Open's and Run's default. */
  readonly last: LastUsed;
  /** Why an instance refused its last Open from here: its menu item says so until one goes through. */
  readonly cannot: Cannot;
  readonly receipts: ReadonlyMap<string, readonly Receipt[]>;
  /** The runs of the tasks the tab follows, oldest first, as the service last said. */
  readonly runs: ReadonlyMap<string, readonly Run[]>;
  /** The runs whose Stop is on its way, each with its version when Stop was pressed. */
  readonly stops: ReadonlyMap<string, { readonly version: number; readonly reads: number }>;
  /** The tasks whose last read of their runs failed. */
  readonly runsFailed: ReadonlySet<string>;
  /** Each task's last Open refused on its folder, until an Open of it goes through. */
  readonly refusals: ReadonlyMap<string, FolderRefusal>;
}

/** What changes the reads: one object for the page, for good. */
export interface FollowWrites {
  /** Reads what busies the agent apps, and tries again after a failure while the tab is live. */
  readonly loadBusy: () => void;
  readonly loadReceipts: (task: string) => void;
  readonly loadRuns: (task: string) => void;
  /** The tab follows the task's receipts from now on (it launched it). */
  readonly watch: (task: string) => void;
  /** A mounted task follows its task until the returned function is called. */
  readonly follow: (task: string) => () => void;
  /** A launch's receipt shows at once, unless a read already holds it: that one is newer. */
  readonly receipt: (task: string, receipt: Receipt) => void;
  /**
   * A run as the service just answered for it shows at once, in its place among the task's runs,
   * unless a newer read has it further along; the task's runs are read again.
   */
  readonly showRun: (task: string, run: Run) => void;
  /** Stop was pressed: the run shows as stopping until the returned function says it answered. */
  readonly stopping: (run: Run) => () => void;
  readonly refuse: (task: string, refused: FolderRefusal | undefined) => void;
  readonly refusedIn: (instance: string, why: string | undefined) => void;
  readonly setLast: (next: (before: LastUsed) => LastUsed) => void;
}

const State = createContext<FollowState | undefined>(undefined);
const Writes = createContext<FollowWrites | undefined>(undefined);

export function FollowProvider({ children }: { readonly children: ReactNode }) {
  const { api, live } = useContext(Session);
  const [busy, setBusy] = useState<ReadonlyMap<string, BusyOf>>(new Map());
  const [last, setLastState] = useState<LastUsed>({});
  const [cannot, setCannot] = useState<Cannot>(new Map());
  const [receipts, setReceipts] = useState<ReadonlyMap<string, readonly Receipt[]>>(new Map());
  const [runs, setRuns] = useState<ReadonlyMap<string, readonly Run[]>>(new Map());
  const [stops, setStops] = useState<FollowState["stops"]>(new Map());
  const [runsFailed, setRunsFailed] = useState<ReadonlySet<string>>(new Set());
  const [refusals, setRefusals] = useState<ReadonlyMap<string, FolderRefusal>>(new Map());
  /** The tasks mounted now, each with how many mounts follow it. */
  const [followed, setFollowed] = useState<ReadonlyMap<string, number>>(new Map());
  /** The tasks whose receipts the tab follows: every followed one, and every one it launched. */
  const watched = useRef(new Set<string>());
  const busyReads = useRef(new Latest());
  const receiptReads = useRef(new Latest());
  const runReads = useRef(new Latest());
  /** How many reads of runs have begun. */
  const runReadsBegun = useRef(0);
  /** A failed read of busy is tried again: the timer and how many tries failed in a row. */
  const busyRetry = useRef<{ timer?: ReturnType<typeof setTimeout>; failed: number }>({
    failed: 0,
  });

  const used = useCallback((next: LastUsed) => {
    setLastState((before) => (sameLast(before, next) ? before : next));
  }, []);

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
  useEffect(() => {
    const retry = busyRetry.current;
    return () => {
      clearTimeout(retry.timer);
    };
  }, []);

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

  // A launch event refreshes what busies the agent apps, for every row, and the receipts of its
  // task, which the tab follows from then on: a tile mirrors a launch made in another tab or at the
  // terminal. A new run refreshes the space's last choice with them, so Run follows a run started
  // elsewhere. A run event refreshes the runs of a task the tab follows: every tab, and a reload,
  // shows a run as the service has it. A fresh snapshot refreshes all.
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        if (reset || changes.some((change) => change.type === "launch" || startsRun(change))) {
          loadBusy();
        }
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

  // The minute reads again, of each followed task, its runs while one works or their last read
  // failed, and its receipts while a T3 Code thread of it may be open, whose state T3 Code tells
  // only when asked. Keyed by what it reads, not by each read: a read of another task's runs must
  // not start the minute again.
  const again = useMemo(
    () =>
      [...followed.keys()]
        .flatMap((task) => [
          ...(runsFailed.has(task) ||
          runs.get(task)?.some((run) => run.state === "running") === true
            ? [`runs:${task}`]
            : []),
          ...(receipts.get(task)?.some(t3Open) === true ? [`receipts:${task}`] : []),
        ])
        .sort()
        .join(" "),
    [followed, runs, runsFailed, receipts],
  );
  useEffect(() => {
    if (again === "") return;
    const timer = setInterval(() => {
      for (const key of again.split(" ")) {
        const [kind, task = ""] = key.split(":");
        if (kind === "receipts") loadReceipts(task);
        else loadRuns(task);
      }
    }, WORKING_REREAD_MS);
    return () => {
      clearInterval(timer);
    };
  }, [again, loadRuns, loadReceipts]);

  const writes = useMemo<FollowWrites>(
    () => ({
      loadBusy,
      loadReceipts,
      loadRuns,
      watch: (task) => {
        watched.current.add(task);
      },
      follow: (task) => {
        watched.current.add(task);
        setFollowed((known) => new Map(known).set(task, (known.get(task) ?? 0) + 1));
        loadReceipts(task);
        loadRuns(task);
        return () => {
          setFollowed((known) => {
            const next = new Map(known);
            const count = (known.get(task) ?? 1) - 1;
            if (count > 0) next.set(task, count);
            else next.delete(task);
            return next;
          });
        };
      },
      receipt: (task, receipt) => {
        setReceipts((known) => {
          const list = known.get(task) ?? [];
          if (list.some((r) => r.id === receipt.id)) return known;
          return new Map(known).set(task, [...list, receipt]);
        });
        loadReceipts(task);
      },
      showRun: (task, run) => {
        setRuns((known) => {
          const list = known.get(task) ?? [];
          const at = list.findIndex((r) => r.id === run.id);
          if (at < 0) return new Map(known).set(task, [...list, run]);
          if ((list[at]?.version ?? -1) > run.version) return known;
          const next = [...list];
          next[at] = run;
          return new Map(known).set(task, next);
        });
        loadRuns(task);
      },
      stopping: (run) => {
        const reads = runReadsBegun.current;
        setStops((known) => new Map(known).set(run.id, { version: run.version, reads }));
        return () => {
          setStops((known) => {
            const next = new Map(known);
            next.delete(run.id);
            return next;
          });
        };
      },
      refuse: (task, refused) => {
        setRefusals((known) => {
          if (known.get(task) === refused) return known;
          const next = new Map(known);
          if (refused === undefined) next.delete(task);
          else next.set(task, refused);
          return next;
        });
      },
      refusedIn: (instance, why) => {
        setCannot((before) => {
          if (before.get(instance) === why) return before;
          const next = new Map(before);
          if (why === undefined) next.delete(instance);
          else next.set(instance, why);
          return next;
        });
      },
      setLast: setLastState,
    }),
    [loadBusy, loadReceipts, loadRuns],
  );

  const state = useMemo<FollowState>(
    () => ({ busy, last, cannot, receipts, runs, stops, runsFailed, refusals }),
    [busy, last, cannot, receipts, runs, stops, runsFailed, refusals],
  );
  return (
    <Writes.Provider value={writes}>
      <State.Provider value={state}>{children}</State.Provider>
    </Writes.Provider>
  );
}

function useFollowState(): FollowState {
  const state = useContext(State);
  if (state === undefined) throw new Error("A task's reads are read inside FollowProvider");
  return state;
}

export function useFollowWrites(): FollowWrites {
  const writes = useContext(Writes);
  if (writes === undefined) throw new Error("A task's reads are changed inside FollowProvider");
  return writes;
}

/** What busies the agent apps, the last choice and the instances' refusals: rows and windows. */
export function useAgentApps(): Pick<FollowState, "busy" | "last" | "cannot"> {
  const { busy, last, cannot } = useFollowState();
  return useMemo(() => ({ busy, last, cannot }), [busy, last, cannot]);
}

/** What a mounted task shows of its reads. */
export interface Followed {
  readonly receipts: readonly Receipt[];
  /** Its background runs, oldest first, a run whose Stop is on its way as stopping. */
  readonly runs: readonly Run[];
  /** Whether its receipts and runs were read: the thread draws once, with all of them. */
  readonly read: boolean;
  /** The last read of its runs failed: what the thread shows of them may be out of date. */
  readonly runsFailed: boolean;
  /** Its last Open refused on its folder; none once an Open went through. */
  readonly refused: FolderRefusal | undefined;
}

/** The reads of the task a mounted window shows, followed while it is mounted. */
export function useTaskFollow(task: string): Followed {
  const { follow } = useFollowWrites();
  useEffect(() => follow(task), [follow, task]);
  const { receipts, runs, stops, runsFailed, refusals } = useFollowState();
  const own = runs.get(task) ?? NO_RUNS;
  const shownRuns = useMemo(() => withStops(own, stops), [own, stops]);
  return {
    receipts: receipts.get(task) ?? NO_RECEIPTS,
    runs: shownRuns,
    read: receipts.has(task) && runs.has(task),
    runsFailed: runsFailed.has(task),
    refused: refusals.get(task),
  };
}

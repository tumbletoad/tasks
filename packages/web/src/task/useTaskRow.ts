// One task's row as the page knows it now, for the window and the panel alike: as this tab's
// check-off or move to the Trash leaves it while that is on its way, else live, else as a read or
// the feed last gave it, else as last seen. A task the live rows do not hold is read with
// `task.get`; an update that takes it out of them carries its newest row; a fresh snapshot that
// leaves it out has it read again. Whatever the feed says of the task is newer than a read on its
// way, and a failed read is tried again each minute.
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { TaskRow } from "@ttasks/client/store";
import { Session } from "../context.ts";
import { useEditState } from "../edit/useEdits.ts";
import { Latest } from "../latest.ts";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { rowOfFacts } from "./detail.ts";

/** How often a failed read of the task is tried again. */
const REREAD_MS = 60_000;

/** Why the task left: it no longer exists, or it became a routine. */
export type TaskLeft = "gone" | "routine";

export interface TaskRowRead {
  readonly row: TaskRow | undefined;
  /** A read on its way for a task the page cannot vouch for, or a failed one; else none. */
  readonly unresolved: "reading" | "failed" | undefined;
  /** The task does not exist. */
  readonly gone: boolean;
  /** A row the live rows do not hold, given by a view (a finished task in Completed). */
  readonly inject: (row: TaskRow) => void;
  /** Tells `read` each row a read found, until the returned function is called. */
  readonly onRead: (read: (task: TaskRow) => void) => () => void;
}

/** The task `key` (its ID or reference) names; `onLeft` hears when it no longer is one. */
export function useTaskRow(key: string | undefined, onLeft: (why: TaskLeft) => void): TaskRowRead {
  const { api, live } = useContext(Session);
  const state = useLive();
  const { leaving: holding, finishing } = useEditState();
  const { today } = useClock(false);
  const [injected, setInjected] = useState<TaskRow | undefined>(undefined);
  const [unresolved, setUnresolved] = useState<
    { key: string; failed: boolean } | { key: string; gone: true } | undefined
  >();
  // A task opened again starts afresh.
  const [subject, setSubject] = useState(key);
  if (subject !== key) {
    setSubject(key);
    setUnresolved(undefined);
  }
  const held = useRef<TaskRow | undefined>(undefined);
  const left = useRef(onLeft);
  left.current = onLeft;
  const rereads = useRef(new Latest());
  const readers = useRef(new Set<(task: TaskRow) => void>());
  const named = (row: TaskRow | undefined) =>
    row !== undefined && key !== undefined && (row.id === key || row.ref === key) ? row : undefined;

  const inLive = useMemo(
    () =>
      key === undefined
        ? undefined
        : (state.tasks.get(key) ?? [...state.tasks.values()].find((row) => row.ref === key)),
    [state.tasks, key],
  );
  const known = inLive ?? named(injected) ?? named(held.current);
  const id = known?.id;
  const row =
    id === undefined
      ? undefined
      : (finishing.get(id) ?? inLive ?? named(injected) ?? holding.get(id)?.row ?? known);
  useLayoutEffect(() => {
    held.current = row;
  });
  const now = useRef({ key, id, today, unresolved });
  now.current = { key, id, today, unresolved };

  /**
   * Reads the task: as the read found it, or not at all once it no longer exists. Until then it is
   * unresolved. Only the newest read applies, and none once the feed said something newer.
   */
  const readAgain = useCallback(
    (asked: string) => {
      const newest = rereads.current.begin("row");
      const applies = () => newest() && now.current.key === asked;
      setUnresolved((was) =>
        was?.key === asked && !("gone" in was) ? was : { key: asked, failed: false },
      );
      api.client.task
        .get({ task: asked })
        .then((answer) => {
          if (!applies() || answer.view !== "digest") return;
          const found = rowOfFacts(answer.task, live.getState().nodes, now.current.today);
          setUnresolved(undefined);
          setInjected(found);
          for (const read of readers.current) read(found);
        })
        .catch((error: unknown) => {
          if (live.failed(error) || !applies()) return;
          if ((error as { code?: unknown } | null)?.code !== "not_found") {
            setUnresolved({ key: asked, failed: true });
            return;
          }
          setUnresolved({ key: asked, gone: true });
          setInjected(undefined);
          left.current("gone");
        });
    },
    [api, live],
  );

  const mine = unresolved?.key === key ? unresolved : undefined;
  // A task nothing on the page holds is read once the rows are live.
  const unknown = key !== undefined && known === undefined && mine === undefined;
  useEffect(() => {
    if (unknown && state.phase === "live" && key !== undefined) readAgain(key);
  }, [unknown, state.phase, key, readAgain]);

  // A failed read is tried again.
  const retry = mine !== undefined && "failed" in mine && mine.failed ? mine.key : undefined;
  useEffect(() => {
    if (retry === undefined) return;
    const timer = setInterval(() => {
      readAgain(retry);
    }, REREAD_MS);
    return () => {
      clearInterval(timer);
    };
  }, [retry, readAgain]);

  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        const { key: asked, id: shown, unresolved: was } = now.current;
        if (asked === undefined || shown === undefined) return;
        const inStore = live.getState().tasks.has(shown);
        if (reset && !inStore) {
          readAgain(asked);
          return;
        }
        if (changes.some((change) => change.type === "routine" && change.id === shown)) {
          setInjected(undefined);
          left.current("routine");
          return;
        }
        let said = reset;
        let after: TaskRow | undefined;
        for (const change of changes) {
          if (change.type !== "task" || change.id !== shown) continue;
          said = true;
          after = inStore ? undefined : (change.after as TaskRow | undefined);
        }
        if (!said) return;
        if (inStore || after !== undefined) {
          rereads.current.begin("row");
          setUnresolved(undefined);
        } else if (was?.key === asked) {
          readAgain(asked);
        }
        if (after !== undefined) setInjected(after);
      }),
    [live, readAgain],
  );

  const inject = useCallback((given: TaskRow) => {
    setInjected(given);
  }, []);
  const onRead = useCallback((read: (task: TaskRow) => void) => {
    readers.current.add(read);
    return () => {
      readers.current.delete(read);
    };
  }, []);
  return {
    row: mine !== undefined && "gone" in mine ? undefined : row,
    unresolved:
      mine === undefined || "gone" in mine ? undefined : mine.failed ? "failed" : "reading",
    gone: mine !== undefined && "gone" in mine,
    inject,
    onRead,
  };
}

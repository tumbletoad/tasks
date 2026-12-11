// A window's place in the tab's history. The view's URL names the task its window shows
// (`?task=<ref>`), so a reload shows it again and a link opens it over the view that holds it.
// Every window entry stands on the view's own entry: opening pushes one, following a step or a
// parent pushes one more, and the entry counts how many stand above the view (`window`). Back
// closes the window, or goes back to the task it followed from; Forward opens it again; Close
// steps back over all of them to the view. An entry that names a task without that count (a link,
// `ttasks open`) is put on the view's entry first, so Back and Close work the same from there.
import { useNavigate, useRouter, type AnyRouter, type RouterHistory } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import type { TaskRow } from "@ttasks/client/store";

type Search = Record<string, unknown>;

const withoutTask = (search: Search): Search =>
  Object.fromEntries(Object.entries(search).filter(([key]) => key !== "task"));

/** The keys of an entry that are a window's or the router's: one window shows at a time. */
const WINDOWS = new Set(["key", "window", "behind", "adding", "settings", "routine", "project"]);

/**
 * What a history entry holds of the person's own (a search's words), without a window or the
 * router's keys: the one filter of the task's, the new task's, Settings' and a routine's.
 */
export function kept(state: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(state).filter(([key]) => !WINDOWS.has(key) && !key.startsWith("__")),
  );
}

/** The addresses whose `?task=` is a task's window: every page of a space but a task link. */
const WINDOWED = /^\/s\/[^/]+\/(?:[a-z]+|project\/[^/]+(?:\/(?:library|notes))?|page\/[^/]+)$/u;

/** Whether a task's window stands over the page at `path`. */
export function windowed(path: string): boolean {
  return WINDOWED.test(path);
}

/** A task link, which hands the task on to the view that holds it. */
const TASK_ROUTE = /^\/s\/[^/]+\/task\/[^/]+$/u;

/**
 * Puts the view's own entry under a task's window the page opened on (a link, `ttasks open`, a
 * reload of an older entry), so Back and Close both land on the view. A task route followed inside
 * the page keeps the entry it came from under it.
 */
export function standWindowsOnTheirViews(router: {
  readonly subscribe: AnyRouter["subscribe"];
  readonly buildLocation: AnyRouter["buildLocation"];
  readonly history: RouterHistory;
}): () => void {
  // The page is opening until its first view: a task link passes on through its host on the way.
  let opening = true;
  return router.subscribe("onResolved", ({ toLocation: at }) => {
    if (!opening) return;
    const task = (at.search as Search)["task"];
    if (TASK_ROUTE.test(at.pathname) || (typeof task === "string" && !WINDOWED.test(at.pathname))) {
      return;
    }
    opening = false;
    if (typeof task !== "string" || at.state.window !== undefined) return;
    const state = kept(at.state);
    const view = router.buildLocation({
      to: at.pathname,
      search: withoutTask(at.search as Search),
    } as never);
    // The entry becomes the view's behind the router's back, so the window never closes between
    // the two writes: no flicker, and no words typed into it are lost.
    window.history.replaceState(window.history.state, "", view.href);
    router.history.push(at.href, { ...state, window: 1 });
  });
}

/**
 * How the window's task changes: `follow` (the default) stands a new entry on the one before, so
 * Back returns to it; `walk` (to the next task in the list) takes the entry's place, so Back still
 * closes the window however far the person walked; `gone` drops a task that does not exist.
 */
export type WindowStep = "follow" | "walk" | "gone";

/**
 * The task's window: `(task)` opens it, or follows to another task when one is open; `()` closes
 * it; `(undefined, "gone")` drops a task that does not exist from the URL.
 */
export function useTaskWindow(): (
  task: Pick<TaskRow, "ref"> | undefined,
  step?: WindowStep,
) => void {
  const navigate = useNavigate();
  const router = useRouter();

  return useCallback(
    (task, step = "follow") => {
      const now = router.state.location;
      const search = now.search as Search;
      const depth = now.state.window ?? 0;
      if (task === undefined) {
        if (step !== "gone" && depth > 0) {
          router.history.go(-depth);
          return;
        }
        void navigate({
          to: ".",
          search: withoutTask,
          state: kept(now.state),
          replace: true,
          resetScroll: false,
        } as never);
        return;
      }
      if (search["task"] === task.ref) return;
      const walk = step === "walk";
      const from = walk ? now.state.behind : search["task"];
      void navigate({
        to: ".",
        search: (prev: Search) => ({ ...withoutTask(prev), task: task.ref }),
        state: {
          ...kept(now.state),
          window: walk ? depth : depth + 1,
          ...(typeof from === "string" ? { behind: from } : {}),
        },
        replace: walk,
        // The list stays where it is under the window.
        resetScroll: false,
      } as never);
    },
    [navigate, router],
  );
}

/**
 * The task the window on screen followed from, by its reference: its entry holds it, also after a
 * reload. Read from the browser's entry, so a window needs no router to show it.
 */
export function behindNow(): string | undefined {
  const behind = (window.history.state as { behind?: unknown } | null)?.behind;
  return typeof behind === "string" ? behind : undefined;
}

/** A thing written in a window before it exists: its window stands on an entry of its own. */
export type NewKind = "task" | "routine";

/**
 * A new thing's window stands on an entry of its own (`adding`), so Back, Close and Escape take it
 * away and a reload shows it again. Once the thing is made, that entry names it instead: a task over
 * the view, when the page is one, else through the task's link to the view that holds it; a routine
 * in its own window over the page.
 */
export function useNewWindow(kind: NewKind): {
  /** Whether the tab shows it now. */
  readonly shown: () => boolean;
  readonly open: () => void;
  readonly close: () => void;
  readonly made: (ref: string) => void;
} {
  const navigate = useNavigate();
  const router = useRouter();
  return useMemo(
    () => ({
      shown: () => router.state.location.state.adding === kind,
      open: () => {
        const now = router.state.location;
        if (now.state.adding !== kind)
          router.history.push(now.href, { ...now.state, adding: kind });
      },
      close: () => {
        if (router.state.location.state.adding === kind) router.history.back();
      },
      made: (ref: string) => {
        const now = router.state.location;
        if (kind === "routine") {
          // The window stands where none of the address's windows does: only its own key is added.
          void navigate({
            to: ".",
            search: (prev: Search) => ({ ...withoutTask(prev), routine: ref }),
            state: { ...kept(now.state), routine: true },
            replace: true,
            resetScroll: false,
          } as never);
          return;
        }
        if (WINDOWED.test(now.pathname)) {
          void navigate({
            to: ".",
            search: (prev: Search) => ({ ...withoutTask(prev), task: ref }),
            state: { ...kept(now.state), window: 1 },
            replace: true,
            resetScroll: false,
          } as never);
          return;
        }
        const space = /^\/s\/([^/]+)/u.exec(now.pathname)?.[1] ?? "";
        void navigate({ to: "/s/$space/task/$task", params: { space, task: ref }, replace: true });
      },
    }),
    [navigate, router, kind],
  );
}

// A window's place in the tab's history. The view's URL names the task its window shows
// (`?task=<ref>`), so a reload shows it again and a link opens it over the view that holds it.
// Every window entry stands on the view's own entry: opening pushes one, following a step or a
// parent pushes one more, and the entry counts how many stand above the view (`window`). Back
// closes the window, or goes back to the task it followed from; Forward opens it again; Close
// steps back over all of them to the view. An entry that names a task without that count (a link,
// `ttasks open`) is put on the view's entry first, so Back and Close work the same from there.
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import type { TaskRow } from "@ttasks/client/store";

type Search = Record<string, unknown>;

const withoutTask = (search: Search): Search =>
  Object.fromEntries(Object.entries(search).filter(([key]) => key !== "task"));

/** What a history entry holds of the person's own (a search's words), without the router's keys. */
function kept(state: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(state).filter(
      ([key]) => key !== "window" && key !== "behind" && key !== "key" && !key.startsWith("__"),
    ),
  );
}

/**
 * The view's window: `(task)` opens it, or follows to another task when one is open; `()` closes
 * it; `(undefined, true)` drops a task that does not exist from the URL. `linked: false`: a view
 * whose card is no window yet (Routines) leaves a link's entry as it came.
 */
export function useTaskWindow({ linked = true }: { readonly linked?: boolean } = {}): (
  task: Pick<TaskRow, "ref"> | undefined,
  gone?: boolean,
) => void {
  const navigate = useNavigate();
  const router = useRouter();
  const location = useRouterState({ select: (s) => s.location });

  // A task named without its window entry: the view's entry under it, then the window's.
  useEffect(() => {
    const task = (location.search as Search)["task"];
    if (!linked || typeof task !== "string" || location.state.window !== undefined) return;
    const state = kept(location.state);
    const view = router.buildLocation({
      to: location.pathname,
      search: withoutTask(location.search as Search),
    } as never);
    router.history.replace(view.href, state);
    // The history writes the browser's entry in a microtask, and a push queued in the same task
    // would take the replaced entry's place.
    queueMicrotask(() => {
      router.history.push(location.href, { ...state, window: 1 });
    });
  }, [linked, location, router]);

  return useCallback(
    (task, gone = false) => {
      const now = router.state.location;
      const search = now.search as Search;
      const depth = now.state.window ?? 0;
      if (task === undefined) {
        if (!gone && depth > 0) {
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
      const from = search["task"];
      void navigate({
        to: ".",
        search: (prev: Search) => ({ ...withoutTask(prev), task: task.ref }),
        state: {
          ...kept(now.state),
          window: depth + 1,
          ...(typeof from === "string" ? { behind: from } : {}),
        },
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

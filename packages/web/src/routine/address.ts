// A routine's window is over the page a person is in, at the page's own address with
// `?routine=<ref>`: a reload shows it again, Back closes it, Forward opens it again and a link opens
// it over the page it names. One window shows at a time: a routine's takes the place of a task's,
// the new task's or Settings, and Back brings that one back.
import { useRouter } from "@tanstack/react-router";
import { useMemo } from "react";

/** A routine's reference or ID, by its shape. */
const REF = /^[A-Za-z0-9_-]{1,64}$/u;

export function routineOf(search: Record<string, unknown>): string | undefined {
  const value = search["routine"];
  return typeof value === "string" && REF.test(value) ? value : undefined;
}

/** `href` (a path with its search) with the routine's window, and no other window, or without it. */
export function withRoutine(href: string, ref: string | undefined): string {
  const url = new URL(href, window.location.origin);
  if (ref === undefined) url.searchParams.delete("routine");
  else {
    url.searchParams.delete("task");
    url.searchParams.delete("settings");
    url.searchParams.set("routine", ref);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The windows an entry can hold, and the router's keys. */
const NOT_KEPT = new Set(["key", "settings", "window", "behind", "adding", "routine"]);

/** What an entry holds of the page's own (a search's words), without a window or the router's keys. */
function own(state: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(state).filter(([key]) => !NOT_KEPT.has(key) && !key.startsWith("__")),
  );
}

export function useRoutineWindow(): {
  readonly href: (ref: string) => string;
  readonly open: (ref: string) => void;
  readonly close: () => void;
} {
  const router = useRouter();
  return useMemo(
    () => ({
      href: (ref: string) => withRoutine(router.state.location.href, ref),
      open: (ref: string) => {
        const now = router.state.location;
        const open = routineOf(now.search) !== undefined;
        // The page under it stays where it was scrolled to.
        void router.navigate({
          href: withRoutine(now.href, ref),
          state: { ...own(now.state), routine: !open || now.state.routine === true },
          replace: open,
          resetScroll: false,
        });
      },
      close: () => {
        const now = router.state.location;
        if (now.state.routine === true) router.history.back();
        else {
          void router.navigate({
            href: withRoutine(now.href, undefined),
            state: own(now.state),
            replace: true,
            resetScroll: false,
          });
        }
      },
    }),
    [router],
  );
}

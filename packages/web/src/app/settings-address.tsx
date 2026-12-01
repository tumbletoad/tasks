// Settings is a window over the view a person is in. Its address is the view's own with
// `?settings=<section>`, so a reload shows it again, Back closes it, Forward opens it again and a
// link to a section opens that section over the view. `?settings=` names no section: the first
// shows, and on a phone the list of sections. Choosing a section replaces the entry, so Back closes
// the window whichever sections were looked at. One window shows at a time: Settings takes the place
// of a task's window or the new task's, and Back brings that one back, its draft kept as it was.
import {
  useRouter,
  useRouterState,
  type AnyRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import { useMemo, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { routineOf, withRoutine } from "../routine/address.ts";
import { kept } from "../window/history.ts";

/** In the order a person looks for them: this machine's, the agents', then the space's. */
export const SECTIONS = [
  "appearance",
  "keyboard",
  "apps",
  "terminal",
  "updates",
  "phones",
  "levels",
  "files",
] as const;

export type Section = (typeof SECTIONS)[number];

/** What the address asks for: a section, `""` for Settings without one, or nothing. */
export function settingsOf(search: Record<string, unknown>): Section | "" | undefined {
  const value = search["settings"];
  if (value === undefined) return undefined;
  return (SECTIONS as readonly unknown[]).includes(value) ? (value as Section) : "";
}

/** `href` (a path with its search) with Settings at `section` and no task's window, or without Settings. */
export function withSettings(href: string, section: Section | "" | undefined): string {
  const url = new URL(href, window.location.origin);
  if (section === undefined) url.searchParams.delete("settings");
  else {
    url.searchParams.delete("task");
    url.searchParams.delete("routine");
    url.searchParams.set("settings", section);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function useSettings(): {
  /** Opens Settings at `section` over the view, or goes there when Settings is open. */
  readonly open: (section?: Section | "") => void;
  readonly close: () => void;
} {
  const router = useRouter();
  return useMemo(
    () => ({
      open: (section = "") => {
        const now = router.state.location;
        const open = settingsOf(now.search) !== undefined;
        // The view under it stays where it was scrolled to.
        void router.navigate({
          href: withSettings(now.href, section),
          state: {
            ...kept(now.state),
            ...(!open || now.state.settings === true ? { settings: true } : {}),
          },
          replace: open,
          resetScroll: false,
        });
      },
      close: () => {
        const now = router.state.location;
        if (now.state.settings === true) router.history.back();
        else {
          void router.navigate({
            href: withSettings(now.href, undefined),
            state: kept(now.state),
            replace: true,
            resetScroll: false,
          });
        }
      },
    }),
    [router],
  );
}

/** A link that opens Settings at `section` over the view on screen. */
export function SettingsLink({
  section = "",
  onClick,
  ...props
}: { readonly section?: Section | "" } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const href = useRouterState({ select: (s) => withSettings(s.location.href, section) });
  const settings = useSettings();
  return (
    <a
      {...props}
      href={href}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        settings.open(section);
      }}
    />
  );
}

/**
 * Puts the view's own entry under Settings, or under a routine's window (routine/address.ts), when
 * the page opened on it (a link, the older `/settings` address), so Back and Close both land on the
 * view.
 */
export function standSettingsOnTheView(router: {
  readonly subscribe: AnyRouter["subscribe"];
  readonly history: RouterHistory;
}): () => void {
  let opening = true;
  return router.subscribe("onResolved", ({ toLocation: at }) => {
    if (!opening || /^\/s\/[^/]+\/settings(?:\/|$)/u.test(at.pathname)) return;
    opening = false;
    const section = settingsOf(at.search);
    const routine = section === undefined ? routineOf(at.search) : undefined;
    if (section === undefined && routine === undefined) return;
    if (at.state.settings === true || at.state.routine === true) return;
    const page =
      section === undefined ? withRoutine(at.href, undefined) : withSettings(at.href, undefined);
    window.history.replaceState(window.history.state, "", page);
    router.history.push(
      section === undefined ? withRoutine(at.href, routine) : withSettings(at.href, section),
      { ...kept(at.state), ...(section === undefined ? { routine: true } : { settings: true }) },
    );
  });
}

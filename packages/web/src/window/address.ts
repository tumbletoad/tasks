// Which window an address shows, and how a window that names itself in the address opens and
// closes. One window shows at a time: Settings (`?settings=<section>`), else a routine's
// (`?routine=<ref>`), else a project's (`?project=<id>`), else a new task's or a new routine's (its
// own history entry), else a task's (`?task=<ref>`, over any page of the space). A window opens on an entry of
// its own over the page, so a reload shows it again, Back closes it and Forward opens it again; a
// link to it opens it over the page it names, with that page beneath it. A routine's and a
// project's open in the side panel where the panel takes them (panel/context.ts).
import { useRouter, type AnyRouter, type RouterHistory } from "@tanstack/react-router";
import { useMemo, useRef } from "react";
import { usePanel, usePanelOpen } from "../panel/context.ts";
import { searchQueryOf, SEGMENT } from "../route.ts";
import { kept, windowed, type NewKind } from "./history.ts";

/** The windows that name themselves in the address, in the order one shows. */
const KEYS = ["settings", "routine", "project"] as const;
export type WindowKey = (typeof KEYS)[number];

/** A routine's reference or a project's ID, by its shape. */
const REF = /^[A-Za-z0-9_-]{1,64}$/u;

/** The value the address gives a window: Settings takes any (an unknown section is the first). */
export function valueOf(search: Record<string, unknown>, key: WindowKey): string | undefined {
  const value = search[key];
  if (typeof value !== "string") return undefined;
  return key === "settings" || REF.test(value) ? value : undefined;
}

/** The one window the location shows. */
export function windowShown(location: {
  readonly search: unknown;
  readonly state?: { readonly adding?: NewKind };
}): WindowKey | "new" | "new-routine" | "task" | undefined {
  const search = location.search as Record<string, unknown>;
  const key = KEYS.find((k) => valueOf(search, k) !== undefined);
  if (key !== undefined) return key;
  if (location.state?.adding === "task") return "new";
  if (location.state?.adding === "routine") return "new-routine";
  return typeof search["task"] === "string" ? "task" : undefined;
}

/** The task the address's search names (a reference or an ID, by its shape), when its window is the one shown. */
export function taskOf(search: Record<string, unknown>): string | undefined {
  const task = search["task"];
  return typeof task === "string" && SEGMENT.test(task) && windowShown({ search }) === "task"
    ? task
    : undefined;
}

/** The search's address: without words it is a task link's way to the task's view. */
const SEARCH = /^\/s\/[^/]+\/search$/u;

/**
 * The task whose window the address shows in `space`, over any of its pages. A link to another
 * space names none here, also in the frame before that space's page takes this one's place.
 */
export function windowTask(
  location: { readonly pathname: string; readonly search: unknown; readonly state: unknown },
  space: string,
): string | undefined {
  if (!location.pathname.startsWith(`/s/${space}/`) || !windowed(location.pathname)) {
    return undefined;
  }
  if (SEARCH.test(location.pathname) && searchQueryOf(location).trim() === "") return undefined;
  return taskOf(location.search as Record<string, unknown>);
}

/** `href` (a path with its search) with `key`'s window at `value` and no other, or without it. */
export function withWindow(href: string, key: WindowKey, value: string | undefined): string {
  const url = new URL(href, window.location.origin);
  url.searchParams.delete(key);
  if (value !== undefined) {
    url.searchParams.delete("task");
    for (const other of KEYS) url.searchParams.delete(other);
    url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export interface AddressWindow {
  readonly href: (value: string) => string;
  /**
   * Opens it at `value` over the page, or goes there when it is open: another project or routine
   * is a new place in the history, another section of Settings is not. `how`: in the side panel,
   * or in a window even from inside the panel.
   */
  readonly open: (value: string, how?: "panel" | "window") => void;
  readonly close: () => void;
}

export function useAddressWindow(key: WindowKey): AddressWindow {
  const router = useRouter();
  const shell = usePanel();
  const panelNow = useRef(shell);
  panelNow.current = shell;
  const inPanel = usePanelOpen();
  return useMemo(
    () => ({
      href: (value: string) => withWindow(router.state.location.href, key, value),
      open: (value: string, how?: "panel" | "window") => {
        const now = router.state.location;
        const shown = valueOf(now.search, key);
        const panel = panelNow.current;
        if (key !== "settings") {
          if (inPanel({ kind: key, ref: value }, how)) return;
          // The one the panel shows beside the list answers there, not in a second copy.
          if (
            how === undefined &&
            windowShown(now) === undefined &&
            panel?.mode === "beside" &&
            panel.state.shown === value
          ) {
            panel.reveal();
            return;
          }
        }
        const replace = shown !== undefined && (key === "settings" || shown === value);
        // The page under it stays where it was scrolled to.
        void router.navigate({
          href: withWindow(now.href, key, value),
          state: { ...kept(now.state), [key]: !replace || now.state[key] === true },
          replace,
          resetScroll: false,
        });
      },
      close: () => {
        const now = router.state.location;
        if (now.state[key] === true) router.history.back();
        else {
          void router.navigate({
            href: withWindow(now.href, key, undefined),
            state: kept(now.state),
            replace: true,
            resetScroll: false,
          });
        }
      },
    }),
    [router, key, inPanel],
  );
}

/**
 * Puts the page's own entry under a window the page opened on (a link, the older `/settings`
 * address), so Back and Close both land on the page.
 */
export function standWindowsOnTheirPage(router: {
  readonly subscribe: AnyRouter["subscribe"];
  readonly history: RouterHistory;
}): () => void {
  let opening = true;
  return router.subscribe("onResolved", ({ toLocation: at }) => {
    if (!opening || /^\/s\/[^/]+\/settings(?:\/|$)/u.test(at.pathname)) return;
    opening = false;
    const key = windowShown(at);
    if (key === undefined || key === "new" || key === "new-routine" || key === "task") return;
    if (at.state[key] === true) return;
    window.history.replaceState(window.history.state, "", withWindow(at.href, key, undefined));
    router.history.push(withWindow(at.href, key, valueOf(at.search, key)), {
      ...kept(at.state),
      [key]: true,
    });
  });
}

/** The names this computer answers to: the page is served on one of them, on whatever port. */
const LOOPBACK: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** What an address of the space names: a thing, or another place of the space (a view, Settings). */
export type Addressed =
  | { readonly kind: "task" | "page" | "project" | "routine"; readonly ref: string }
  | { readonly kind: "place"; readonly href: string };

/**
 * What `address` names in `space`, when it is an address of it: on this computer or the page's own
 * host, at any port (the service's port can move), with a path in the space. A pasted address of a
 * task's or a project's window names that thing over any page. Any other address names nothing.
 */
export function addressed(address: string, space: string, hostname: string): Addressed | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (!LOOPBACK.has(url.hostname) && url.hostname !== hostname) return undefined;
  const [, s, id, kind, ref, ...rest] = url.pathname.replace(/\/$/u, "").split("/");
  if (s !== "s" || id !== space) return undefined;
  const search = Object.fromEntries(url.searchParams);
  const shown = windowShown({ search });
  if (shown === "routine" || shown === "project") {
    return { kind: shown, ref: valueOf(search, shown) ?? "" };
  }
  const task = taskOf(search);
  if (task !== undefined) return { kind: "task", ref: task };
  const thing = kind === "task" || kind === "page" || kind === "project";
  if (thing && ref !== undefined && SEGMENT.test(ref) && rest.length === 0) return { kind, ref };
  return { kind: "place", href: `${url.pathname}${url.search}` };
}

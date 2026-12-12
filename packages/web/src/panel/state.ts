// What the side panel holds in a space: its tabs, the one shown, whether it is open and whether it
// takes the main view's place. Kept for this browser per space, so a reload finds it as it was;
// its width is kept once for the browser, as the side menu's, as a share of the room it divides with
// the main view, so a window of any width keeps the proportion. What is read back is untrusted
// (another page served at this origin could have written it): each tab is read by its shape.
import { useCallback, useMemo, useState } from "react";
import { VIEWS } from "@ttasks/client/today";
import { browserKept } from "../kept.ts";

/** The kinds of thing a tab holds (kinds.tsx): every view of the side menu is one. */
const PANEL_KEYS = ["task", "routine", "project", "page", "file", ...VIEWS] as const;
export type PanelKey = (typeof PANEL_KEYS)[number];

const isPanelKey = (name: string): name is PanelKey => PANEL_KEYS.some((key) => key === name);

/**
 * A thing in the panel, by its kind and reference (a project's: its ID; a view's: its name); its
 * title as it was last seen, for a tab not yet read. References are one per space across kinds, so
 * one names a tab.
 */
export interface PanelTab {
  readonly kind: PanelKey;
  readonly ref: string;
  readonly title: string;
  /** The tab whose link opened it: Escape and Close go back to it, and so does Open in the main view. */
  readonly from?: string | undefined;
  /** Its body's pen opens, once: a page the person just made, a task's title after F2 on its row. */
  readonly pen?: true | undefined;
  /** A file's: the thing it is attached to. */
  readonly owner?: FileOwner | undefined;
}

/** What a file is attached to, where a tab can hold it. */
export interface FileOwner {
  readonly kind: "task" | "routine" | "project" | "page";
  readonly ref: string;
}

const OWNER_KINDS: readonly string[] = [
  "task",
  "routine",
  "project",
  "page",
] satisfies readonly FileOwner["kind"][];

function ownerOf(value: unknown): FileOwner | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { kind, ref } = value as Partial<Record<keyof FileOwner, unknown>>;
  return typeof kind === "string" &&
    OWNER_KINDS.includes(kind) &&
    typeof ref === "string" &&
    REF.test(ref)
    ? { kind: kind as FileOwner["kind"], ref }
    : undefined;
}

export interface PanelState {
  readonly tabs: readonly PanelTab[];
  /** The shown tab's reference. */
  readonly shown: string | undefined;
  readonly open: boolean;
  /** It takes the main view's place. */
  readonly wide: boolean;
}

const EMPTY: PanelState = { tabs: [], shown: undefined, open: false, wide: false };
const REF = /^[A-Za-z0-9_-]{1,64}$/u;
const TITLE_MAX = 300;

const nameOf = (space: string) => `panel.${space}`;

function tabOf(value: unknown): PanelTab | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { kind, ref, title, from, pen, owner } = value as Partial<Record<keyof PanelTab, unknown>>;
  if (typeof kind !== "string" || !isPanelKey(kind)) return undefined;
  if (typeof ref !== "string" || !REF.test(ref)) return undefined;
  return {
    kind,
    ref,
    title: typeof title === "string" ? title.slice(0, TITLE_MAX) : ref,
    ...(typeof from === "string" && REF.test(from) ? { from } : {}),
    ...(pen === true ? { pen } : {}),
    ...(kind === "file" && ownerOf(owner) !== undefined ? { owner: ownerOf(owner) } : {}),
  };
}

/** The panel as this browser kept it for `space`; an empty, hidden one when nothing fits. */
export function readPanel(space: string): PanelState {
  const value = browserKept.json(nameOf(space));
  if (typeof value !== "object" || value === null) return EMPTY;
  const { tabs, shown, open, wide } = value as Partial<Record<keyof PanelState, unknown>>;
  const read = (Array.isArray(tabs) ? tabs : []).map(tabOf).filter((tab) => tab !== undefined);
  const unique = read.filter((tab, i) => read.findIndex((t) => t.ref === tab.ref) === i);
  return {
    tabs: unique,
    shown: unique.find((tab) => tab.ref === shown)?.ref ?? unique[0]?.ref,
    open: open === true,
    wide: wide === true && unique.length > 0,
  };
}

/** What a person does to the panel. */
export interface PanelMoves {
  /**
   * Shows `tab`, beside the one shown when it is new, and opens the panel. A tab already there keeps
   * its place and takes the newer opener, or none when the main view opened it, unless it opened
   * that opener itself: the way back never goes round.
   */
  readonly add: (tab: PanelTab) => void;
  readonly show: (ref: string) => void;
  /**
   * Closes a tab: the tab it was opened from shows, else the next one, else the one before it; the
   * panel closes with its last.
   */
  readonly close: (ref: string) => void;
  readonly closeOthers: (ref: string) => void;
  /** Puts a tab at place `to` of the row. */
  readonly move: (ref: string, to: number) => void;
  readonly setOpen: (open: boolean) => void;
  readonly setWide: (wide: boolean) => void;
  /** A tab's thing is known by a newer title. */
  readonly rename: (ref: string, title: string) => void;
  /** A tab's thing became another kind (a task a routine, or back), or its pen was opened. */
  readonly change: (ref: string, to: Pick<PanelTab, "kind" | "pen">) => void;
}

/** Whether `ref` is `from` or among the tabs that opened it, one after another. */
function openedBy(tabs: readonly PanelTab[], from: string | undefined, ref: string): boolean {
  const seen = new Set<string>();
  for (
    let at = from;
    at !== undefined && !seen.has(at);
    at = tabs.find((t) => t.ref === at)?.from
  ) {
    if (at === ref) return true;
    seen.add(at);
  }
  return false;
}

/** The panel of `space` and what changes it; each change is kept at once. */
export function usePanelState(space: string): readonly [PanelState, PanelMoves] {
  const [state, setState] = useState(() => ({ space, panel: readPanel(space) }));
  // Another space has its own panel.
  const panel = state.space === space ? state.panel : readPanel(space);
  if (state.space !== space) setState({ space, panel });
  const change = useCallback(
    (next: (before: PanelState) => PanelState) => {
      setState(() => {
        // Made to what is kept, not to what this page last read: another of the browser's tabs on
        // this space may have changed it since, and its change stays.
        const before = readPanel(space);
        const after = next(before);
        if (after !== before) browserKept.keep(nameOf(space), JSON.stringify(after));
        return { space, panel: after };
      });
    },
    [space],
  );
  const moves = useMemo<PanelMoves>(
    () => ({
      add: (tab) => {
        change((before) => {
          const known = before.tabs.some((t) => t.ref === tab.ref);
          const at = before.tabs.findIndex((t) => t.ref === before.shown);
          const tabs = known
            ? before.tabs.map((t) =>
                t.ref === tab.ref
                  ? {
                      ...t,
                      from: openedBy(before.tabs, tab.from, tab.ref) ? t.from : tab.from,
                      ...(tab.pen === true ? { pen: tab.pen } : {}),
                    }
                  : t,
              )
            : [...before.tabs.slice(0, at + 1), tab, ...before.tabs.slice(at + 1)];
          return { ...before, tabs, shown: tab.ref, open: true };
        });
      },
      show: (ref) => {
        change((before) =>
          before.shown === ref || !before.tabs.some((t) => t.ref === ref)
            ? before
            : { ...before, shown: ref },
        );
      },
      close: (ref) => {
        change((before) => {
          const at = before.tabs.findIndex((t) => t.ref === ref);
          if (at < 0) return before;
          const tabs = before.tabs.filter((t) => t.ref !== ref);
          const opener = tabs.find((t) => t.ref === before.tabs[at]?.from);
          const shown =
            before.shown === ref ? (opener ?? tabs[at] ?? tabs[at - 1])?.ref : before.shown;
          const left = tabs.length > 0;
          return { tabs, shown, open: before.open && left, wide: before.wide && left };
        });
      },
      closeOthers: (ref) => {
        change((before) => {
          const tabs = before.tabs.filter((t) => t.ref === ref);
          return tabs.length === before.tabs.length ? before : { ...before, tabs, shown: ref };
        });
      },
      move: (ref, to) => {
        change((before) => {
          const tab = before.tabs.find((t) => t.ref === ref);
          if (tab === undefined || before.tabs.indexOf(tab) === to) return before;
          const rest = before.tabs.filter((t) => t !== tab);
          return { ...before, tabs: [...rest.slice(0, to), tab, ...rest.slice(to)] };
        });
      },
      setOpen: (open) => {
        change((before) =>
          before.open === open ? before : { ...before, open, wide: open && before.wide },
        );
      },
      setWide: (wide) => {
        change((before) =>
          before.wide === wide || (wide && before.tabs.length === 0)
            ? before
            : { ...before, wide, open: before.open || wide },
        );
      },
      change: (ref, to) => {
        change((before) =>
          before.tabs.some((t) => t.ref === ref && (t.kind !== to.kind || t.pen !== to.pen))
            ? {
                ...before,
                tabs: before.tabs.map((t) =>
                  t.ref === ref
                    ? { kind: to.kind, ref, title: t.title, from: t.from, pen: to.pen }
                    : t,
                ),
              }
            : before,
        );
      },
      rename: (ref, title) => {
        change((before) =>
          before.tabs.some((t) => t.ref === ref && t.title !== title)
            ? { ...before, tabs: before.tabs.map((t) => (t.ref === ref ? { ...t, title } : t)) }
            : before,
        );
      },
    }),
    [change],
  );
  return [panel, moves];
}

/** In CSS pixels: the narrowest a tab's task reads at, and the room the list keeps, its gutters included. */
export const PANEL_LEAST = 400;
export const LIST_LEAST = 640;
const SHARE_NAME = "panel.width";

/** The share of the room the person gave the panel, kept once for the browser; none for half. */
export function usePanelShare(): readonly [
  number | undefined,
  (share: number | undefined) => void,
] {
  const [kept, setKept] = useState(() => {
    const value = Number(browserKept.read(SHARE_NAME));
    return value > 0 && value < 1 ? value : undefined;
  });
  const set = useCallback((share: number | undefined) => {
    setKept(share);
    browserKept.keep(SHARE_NAME, share === undefined ? undefined : String(share));
  }, []);
  return [kept, set];
}

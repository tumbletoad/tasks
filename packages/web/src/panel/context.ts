// The side panel as every way of opening asks it: a row's Ctrl+click and Ctrl+Enter, its menu, a
// link's Ctrl+click, a window's "Open in the side panel", and a link followed inside the panel,
// which opens a tab beside the one it stands in. A page without a panel (a test's) has none: the
// thing opens its own way.
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  type MouseEvent,
  type ReactNode,
  type RefCallback,
} from "react";
import { commandHeld } from "../keys/keymap.ts";
import type { FileOwner, PanelKey, PanelMoves, PanelState, PanelTab } from "./state.ts";

/** Where the panel stands: not shown, beside the main view, or in its place. */
export type PanelMode = "hidden" | "beside" | "cover";

/** A tab's thing as its tab shows it. */
export interface Item {
  readonly title: string;
  /** The mark the thing has in a list. */
  readonly mark: ReactNode;
  /** Its row's key in a list, where the focus goes back when its tab closes. */
  readonly row?: string | undefined;
}

/** What the body of a kind of tab is given (kinds.tsx). */
export interface BodyProps {
  readonly tab: PanelTab;
  /** What the body read of its thing, for its tab: newer than the live rows, or none. */
  readonly onRead: (item: Item | undefined) => void;
  /** Takes the thing out of the panel to where its kind opens outside it. */
  readonly out: () => void;
}

/** A thing to open as a tab: its kind and reference, and its title when the opener has it. */
export interface PanelThing {
  readonly kind: PanelKey;
  readonly ref: string;
  readonly title?: string | undefined;
  readonly from?: string | undefined;
  readonly pen?: true | undefined;
  readonly owner?: FileOwner | undefined;
}

export interface Panel {
  readonly state: PanelState;
  readonly moves: PanelMoves;
  readonly mode: PanelMode;
  /** Its width beside the main view. */
  readonly width: number;
  /**
   * Opens the thing as a tab and shows it. `focus`: the person goes in with it; without, the focus
   * stays where it is, unless the panel then stands in the main view's place.
   */
  readonly open: (thing: PanelThing, focus: boolean) => void;
  /** The shown tab answers once (its line pulses) and the focus goes into it. */
  readonly reveal: () => void;
  /** The focus goes into the panel: its shown tab, or the panel when it holds none. */
  readonly enter: () => void;
  /**
   * Gives the main view back when the panel stands in its place: a maximised panel goes beside it,
   * and one in a window too narrow for both goes away, its tabs kept, until there is room.
   */
  readonly leave: () => void;
  /**
   * The person goes back to the main view: the panel gives it back when it stands in its place,
   * and once it shows, the focus goes to the row there of `from`'s thing (the shown tab's when
   * none is named), else to the list, else to the view.
   */
  readonly toMain: (from?: PanelFrom) => void;
  /** Counts each answer and each ask for the focus, so the panel acts on every one. */
  readonly pulse: number;
  readonly focusAsked: number;
}

/** A tab whose thing's row the focus goes back to, and its thing as the tab last showed it. */
export interface PanelFrom {
  readonly tab: PanelTab;
  readonly item: Item | undefined;
}

export const PanelContext = createContext<Panel | undefined>(undefined);

export const usePanel = (): Panel | undefined => useContext(PanelContext);

/** The tab a part of the page stands in, inside the panel; none outside it. */
export const InPanel = createContext<PanelTab | undefined>(undefined);

/** Whether a view's tab is in sight: shown, in a panel that shows. */
export const viewInSight = (panel: Panel | undefined, ref: string): boolean =>
  panel !== undefined && panel.mode !== "hidden" && panel.state.shown === ref;

/** Whether the part of the page is in sight: in the main view, or in its tab while that is in sight. */
export function useInSight(): boolean {
  const tab = useContext(InPanel);
  const panel = usePanel();
  return tab === undefined || viewInSight(panel, tab.ref);
}

/** What the files drawn inside are attached to, for the tab one of them opens in. */
export const FilesOf = createContext<FileOwner | undefined>(undefined);

/**
 * Where the focus starts in the body of the tab a part of the page stands in: each body names its
 * own (a heading, a view's scroll) as it is drawn, and the panel's focus goes there when asked.
 */
export const PanelFocus = createContext<RefCallback<HTMLElement> | undefined>(undefined);

/**
 * Opens a thing in the panel where the person asks for it there (`"panel"`: the command key, a
 * menu's "Open in the side panel"), and from inside the panel, as a tab beside the one the link
 * stands in. From the main view the focus stays where it is; from a tab, whose body the new one
 * takes the place of, it goes into the new tab. Says whether the panel took it; else the thing
 * opens its own way.
 */
export function usePanelOpen(): (thing: PanelThing, how?: "panel" | "window") => boolean {
  // Read when a link is followed: the way stays one function while the panel changes.
  const shell = usePanel();
  const panel = useRef(shell);
  panel.current = shell;
  const here = useContext(InPanel)?.ref;
  return useCallback(
    (thing, how) => {
      const now = panel.current;
      if (now === undefined || how === "window") return false;
      if (here !== undefined) now.open({ ...thing, from: here }, true);
      else if (how === "panel") now.open(thing, false);
      else return false;
      return true;
    },
    [here],
  );
}

/**
 * A click on a link to a thing: in the panel where the person asks for it there or the link stands
 * in it; else the link goes its own way, or the browser's.
 */
export function usePanelClick(): (click: MouseEvent, thing: PanelThing) => void {
  const panel = usePanel();
  const open = usePanelOpen();
  return (click, thing) => {
    const way = linkWay(click, panel !== undefined);
    if (way === "browser") return;
    if (open(thing, way === "panel" ? "panel" : undefined)) click.preventDefault();
  };
}

/**
 * What a click on a link to a thing asks: its own way, the side panel (the command key held, where
 * there is a panel), or the browser's own (another button or key: a new tab, a new window).
 */
export function linkWay(click: MouseEvent, panel: boolean): "own" | "panel" | "browser" {
  if (click.button !== 0 || click.shiftKey || click.altKey) return "browser";
  if (commandHeld(click)) return panel ? "panel" : "browser";
  return click.ctrlKey || click.metaKey ? "browser" : "own";
}

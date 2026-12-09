// The side panel as every way of opening a task asks it: a row's Ctrl+click and Ctrl+Enter, its
// menu, a window's "Open in the side panel", and a link followed inside the panel, which opens a
// tab beside the one it stands in. A page without a panel (a test's) has none: the window opens.
import { createContext, useContext } from "react";
import type { PanelMoves, PanelState } from "./state.ts";

/** Where the panel stands: not shown, beside the main view, or in its place. */
export type PanelMode = "hidden" | "beside" | "cover";

export interface Panel {
  readonly state: PanelState;
  readonly moves: PanelMoves;
  readonly mode: PanelMode;
  /** Its width beside the main view. */
  readonly width: number;
  /**
   * Opens the task as a tab and shows it. `focus`: the person goes in with it; without, the focus
   * stays where it is, unless the panel then stands in the main view's place.
   */
  readonly open: (task: { readonly ref: string; readonly title?: string }, focus: boolean) => void;
  /** The shown tab answers once (its line pulses) and the focus goes into it. */
  readonly reveal: () => void;
  /** The focus goes into the panel: its shown tab, or the panel when it holds none. */
  readonly enter: () => void;
  /** The panel would stand beside the main view, not in its place, if it were open and narrow. */
  readonly fits: boolean;
  /** Hides the panel while the window is too narrow for it beside the list. */
  readonly putAway: () => void;
  /** Counts each answer and each ask for the focus, so the panel acts on every one. */
  readonly pulse: number;
  readonly focusAsked: number;
}

export const PanelContext = createContext<Panel | undefined>(undefined);

export const usePanel = (): Panel | undefined => useContext(PanelContext);

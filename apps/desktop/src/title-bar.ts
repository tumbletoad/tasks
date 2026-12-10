// The window's title bar, which needs no Electron: the page's top row is the bar (48 CSS px, the
// page's --k-top), and the system's own controls stand over it. Windows and Linux draw their buttons
// in Electron's overlay, transparent so the row shows through, with symbols in the bar's colour;
// macOS keeps its lights, centred in the row. Both scale with the app's zoom, as the row does: the
// overlay's height and the lights' place are in the window's points. main.ts applies it, and
// test/title-bar.test.ts holds it.
import { SUMI, WASHI } from "@ttasks/brand/palette";

/** The page's top row, in CSS pixels. */
const TOP = 48;
/** The overlay's colour: no colour of its own. Linux draws #00000000 as black. */
const CLEAR = "#01000000";
/** The lights' diameter, in points at every zoom. */
const LIGHT = 14;
/** The first light's distance from the window's start, in points. */
const LIGHTS_X = 16;

/** The overlay's height for the app's zoom, in the window's points. */
export const overlayHeight = (zoom: number): number => Math.round(TOP * zoom);

/** The overlay on Windows and Linux: its height, and symbols that read on the bar's background. */
export const overlayOf = (zoom: number, dark: boolean) => ({
  color: CLEAR,
  symbolColor: (dark ? SUMI : WASHI).tokens.muted,
  height: overlayHeight(zoom),
});

/**
 * The row's least width at a zoom of 1, in CSS pixels: the side menu's button (62 with its room;
 * Back and Forward stand aside below 600), a field a title reads in (160), New task and its gap
 * (40), the side panel's button and its gap (40): in a window this narrow the panel cannot stand
 * beside the list, so its "whole view" button does not show, and with a tab it takes the view's
 * place, its tabs in the field's room. Refresh and the field's `/` hint give way first
 * (TopBar.module.css).
 */
const LEAST_ROW = 310;
/** The system's controls at the row's end or start, in points at every zoom: Windows' are widest. */
const CONTROLS = 140;

/** The window's least width for the app's zoom, in points: the row scales, the controls do not. */
export const leastWidth = (zoom: number): number => Math.round(LEAST_ROW * zoom) + CONTROLS;

/** Where macOS puts the lights: their centre on the row's middle at the app's zoom. */
export const lightsAt = (zoom: number) => ({
  x: LIGHTS_X,
  y: Math.round((TOP * zoom - LIGHT) / 2),
});

/**
 * The window's title bar options on `platform`. A Mac's `titleBarOverlay: true` gives the page the
 * room the lights take through `env(titlebar-area-*)`, as the overlay does elsewhere.
 */
export function titleBarOf(platform: NodeJS.Platform, zoom: number, dark: boolean) {
  if (platform === "darwin") {
    return {
      titleBarStyle: "hidden",
      titleBarOverlay: true,
      trafficLightPosition: lightsAt(zoom),
    } as const;
  }
  // Linux's way out, if a desktop cannot move or resize this window: return {} here for the
  // system's frame. The page's row then drags nothing (Electron drags only a window without one),
  // and its controls' room falls back to none.
  return { titleBarStyle: "hidden", titleBarOverlay: overlayOf(zoom, dark) } as const;
}

/** A step through the page's history a mouse asks for; undefined for anything else. */
export type HistoryStep = "back" | "forward";

/** The step of a side button (Windows and Linux report it as an app command). */
export function commandStepOf(command: string): HistoryStep | undefined {
  if (command === "browser-backward") return "back";
  if (command === "browser-forward") return "forward";
  return undefined;
}

/** The step of a swipe, which a Mac's mouse drivers make of a side button too. */
export function swipeStepOf(direction: string): HistoryStep | undefined {
  if (direction === "left") return "back";
  if (direction === "right") return "forward";
  return undefined;
}

/** What a step needs of the window's history (Electron's `navigationHistory`). */
export interface History {
  canGoBack(): boolean;
  goBack(): void;
  canGoForward(): boolean;
  goForward(): void;
}

/** One step through `history`, where there is one to take. */
export function stepThrough(history: History, step: HistoryStep): void {
  if (step === "back" && history.canGoBack()) history.goBack();
  else if (step === "forward" && history.canGoForward()) history.goForward();
}

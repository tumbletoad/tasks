import { describe, expect, test } from "vitest";
import { SUMI, WASHI } from "@ttasks/brand/palette";
import {
  commandStepOf,
  lightsAt,
  overlayHeight,
  overlayOf,
  stepThrough,
  swipeStepOf,
  titleBarOf,
  type History,
} from "../src/title-bar.ts";
import { SCALES } from "../src/scale.ts";

describe("[A2.desktop.title-bar] the page's top row is the window's bar, with the system's controls over it", () => {
  test("each system gets the bar it needs: the overlay on Windows and Linux, the lights on a Mac", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(titleBarOf(platform, 1, true)).toEqual({
        titleBarStyle: "hidden",
        titleBarOverlay: { color: "#01000000", symbolColor: SUMI.tokens.muted, height: 48 },
      });
    }
    expect(titleBarOf("darwin", 1, false)).toEqual({
      titleBarStyle: "hidden",
      titleBarOverlay: true,
      trafficLightPosition: { x: 16, y: 17 },
    });
  });

  test("the controls take the app's zoom as the row does: 60 points at 125 %, 72 at 150 %", () => {
    expect(overlayHeight(1)).toBe(48);
    expect(overlayHeight(1.25)).toBe(60);
    expect(overlayHeight(1.5)).toBe(72);
    for (const zoom of SCALES) {
      const { y } = lightsAt(zoom);
      // The lights' middle on the row's middle, to the point.
      expect(Math.abs(y + 7 - (48 * zoom) / 2)).toBeLessThanOrEqual(0.5);
      expect(overlayOf(zoom, false).height).toBe(Math.round(48 * zoom));
    }
  });

  test("the symbols read on the bar in either theme", () => {
    expect(overlayOf(1, true).symbolColor).toBe(SUMI.tokens.muted);
    expect(overlayOf(1, false).symbolColor).toBe(WASHI.tokens.muted);
  });

  test("a side button or a swipe is one step, and nothing else is a step", () => {
    expect(commandStepOf("browser-backward")).toBe("back");
    expect(commandStepOf("browser-forward")).toBe("forward");
    expect(swipeStepOf("left")).toBe("back");
    expect(swipeStepOf("right")).toBe("forward");
    for (const other of ["media-play-pause", "browser-refresh", ""]) {
      expect(commandStepOf(other)).toBeUndefined();
    }
    expect(swipeStepOf("up")).toBeUndefined();

    // A history of three screens, at the middle one.
    let at = 1;
    const history: History = {
      canGoBack: () => at > 0,
      goBack: () => {
        at -= 1;
      },
      canGoForward: () => at < 2,
      goForward: () => {
        at += 1;
      },
    };
    stepThrough(history, "back");
    expect(at).toBe(0);
    stepThrough(history, "back");
    expect(at).toBe(0);
    stepThrough(history, "forward");
    expect(at).toBe(1);
    stepThrough(history, "forward");
    expect(at).toBe(2);
    stepThrough(history, "forward");
    expect(at).toBe(2);
  });
});

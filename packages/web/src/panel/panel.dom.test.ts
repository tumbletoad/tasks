// @vitest-environment happy-dom
//
// The side panel's kept state and where it stands: what this browser kept is read by its shape, and
// the panel stands beside the list only while the list keeps its own room, the side menu giving way
// first.
import { afterEach, expect, test } from "vitest";
import { SIDEBAR_LEAST, sidebarWidth } from "../app/SidebarEdge.tsx";
import { browserKept } from "../kept.ts";
import { paneOf } from "../list/reach.ts";
import { panelLayout } from "./Panel.tsx";
import { LIST_LEAST, PANEL_LEAST, readPanel } from "./state.ts";

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

test("[A7.3.12.panel.web.kept] what was kept for a space is read by its shape: a tab of a kind the panel does not hold goes, one tab per reference, the shown one among them, as many as were kept", () => {
  browserKept.keep(
    "panel.sp_1",
    JSON.stringify({
      tabs: [
        { kind: "task", ref: "G-1", title: "Measure" },
        { kind: "task", ref: "G-1", title: "Twice" },
        { kind: "page", ref: "G-9", title: "A page", from: "G-1", pen: true },
        { kind: "routine", ref: "G-4", title: "Water the plants", from: "../x", pen: "yes" },
        { kind: "project", ref: "nd_7", title: "Garden" },
        { kind: "view", ref: "today", title: "Today" },
        { kind: "task", ref: "../x", title: "Not a reference" },
        { kind: "task", ref: "G-2" },
        "G-3",
      ],
      shown: "today",
      open: true,
      wide: "yes",
    }),
  );
  expect(readPanel("sp_1")).toEqual({
    tabs: [
      { kind: "task", ref: "G-1", title: "Measure" },
      { kind: "page", ref: "G-9", title: "A page", from: "G-1", pen: true },
      { kind: "routine", ref: "G-4", title: "Water the plants" },
      { kind: "project", ref: "nd_7", title: "Garden" },
      { kind: "task", ref: "G-2", title: "G-2" },
    ],
    shown: "G-1",
    open: true,
    wide: false,
  });
  expect(readPanel("sp_2")).toEqual({ tabs: [], shown: undefined, open: false, wide: false });
  browserKept.keep("panel.sp_1", "{not json");
  expect(readPanel("sp_1").tabs).toEqual([]);
  // As many tabs as the person keeps.
  const many = Array.from({ length: 60 }, (_, i) => ({ kind: "task", ref: `G-${String(i)}` }));
  browserKept.keep("panel.sp_1", JSON.stringify({ tabs: many, shown: "G-0" }));
  expect(readPanel("sp_1").tabs).toHaveLength(60);
});

test("[A7.3.12.panel.web.layout] the panel stands beside the list while the list keeps its room, and takes the view's place when it does not or when maximised", () => {
  const open = { open: true, wide: false };
  // At 1,920 px beside a side menu 260 wide: the person's share of what the menu leaves.
  expect(panelLayout(open, 1920, 260, 0.3)).toEqual({
    mode: "beside",
    width: Math.round(0.3 * (1920 - 260)),
    most: 1920 - SIDEBAR_LEAST - LIST_LEAST,
    half: (1920 - 260) / 2,
  });
  // At 1,280 px the list keeps its room: the panel narrows to what is left, never under its least.
  const narrow = panelLayout(open, 1280, 260, undefined);
  expect(narrow.mode).toBe("beside");
  expect(narrow.width).toBe(1280 - SIDEBAR_LEAST - LIST_LEAST);
  expect(narrow.width).toBeGreaterThanOrEqual(PANEL_LEAST);
  expect(narrow.half).toBeUndefined();
  expect(panelLayout(open, 1920, 260, 0.1).width).toBe(PANEL_LEAST);
  // Too narrow for both: in the view's place. Without the side menu there is room again.
  const room = SIDEBAR_LEAST + LIST_LEAST + PANEL_LEAST;
  expect(panelLayout(open, room - 1, 260, undefined).mode).toBe("cover");
  expect(panelLayout(open, room - 1, 0, undefined).mode).toBe("beside");
  expect(panelLayout({ open: true, wide: true }, 1920, 260, undefined).mode).toBe("cover");
  expect(panelLayout({ open: false, wide: false }, 1920, 260, undefined).mode).toBe("hidden");
});

test("[A7.3.12.panel.web.half] with no share kept the panel and the list each take half of what the side menu leaves once it gave way, to the pixel, and a kept share keeps its proportion at any width", () => {
  const open = { open: true, wide: false };
  for (const page of [1280, 1441, 1500, 1536, 1920, 2560, 3440]) {
    for (const menu of [0, 260, 333]) {
      const { width, half } = panelLayout(open, page, menu, undefined);
      // Where half is out of bounds the list keeps its least instead.
      if (half === undefined) continue;
      const shown = menu === 0 ? 0 : sidebarWidth([menu, () => undefined], page, width).width;
      const list = page - shown - width;
      expect(list).toBeGreaterThanOrEqual(LIST_LEAST);
      expect(Math.abs(list - width)).toBeLessThanOrEqual(1);
      expect(half).toBe(width);
    }
  }
  // From 1,488 px (the menu's least and two lists' least) there is room for half.
  expect(panelLayout(open, 1488, 260, undefined).half).toBe(640);
  expect(panelLayout(open, 1480, 260, undefined).half).toBeUndefined();
  const share = 0.4;
  for (const page of [1920, 2560, 3440]) {
    const { width } = panelLayout(open, page, 260, share);
    expect(width / (page - 260)).toBeCloseTo(share, 2);
  }
});

test("[A7.3.12.panel.web.pane] a key pressed on the panel's tabs goes to the shown tab's pane wherever the row of tabs stands, and one pressed elsewhere to the main view", () => {
  document.body.innerHTML = `
    <header><div data-part="panel-tabs"><button id="outside">Measure</button></div></header>
    <main id="main"><button id="listed">Row</button></main>
    <aside data-panel="beside">
      <div data-part="panel-tabs"><button id="inside">Measure</button></div>
      <div data-pane id="pane"></div>
    </aside>`;
  const pane = document.getElementById("pane");
  expect(paneOf(document.getElementById("outside"))).toBe(pane);
  expect(paneOf(document.getElementById("inside"))).toBe(pane);
  expect(paneOf(document.getElementById("listed"))).toBe(document.getElementById("main"));
});

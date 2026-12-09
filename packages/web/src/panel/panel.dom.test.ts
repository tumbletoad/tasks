// @vitest-environment happy-dom
//
// The side panel's kept state and where it stands: what this browser kept is read by its shape, and
// the panel stands beside the list only while the list keeps its own room, the side menu giving way
// first.
import { afterEach, expect, test } from "vitest";
import { SIDEBAR_LEAST } from "../app/SidebarEdge.tsx";
import { browserKept } from "../kept.ts";
import { panelLayout } from "./Panel.tsx";
import { LIST_LEAST, PANEL_LEAST, readPanel } from "./state.ts";

afterEach(() => {
  localStorage.clear();
});

test("[A7.3.12.panel.web.kept] what was kept for a space is read by its shape: a tab that is not a task's goes, one tab per task, the shown one among them, as many as were kept", () => {
  browserKept.keep(
    "panel.sp_1",
    JSON.stringify({
      tabs: [
        { kind: "task", ref: "G-1", title: "Measure" },
        { kind: "task", ref: "G-1", title: "Twice" },
        { kind: "page", ref: "G-9", title: "A page" },
        { kind: "task", ref: "../x", title: "Not a reference" },
        { kind: "task", ref: "G-2" },
        "G-3",
      ],
      shown: "G-9",
      open: true,
      wide: "yes",
    }),
  );
  expect(readPanel("sp_1")).toEqual({
    tabs: [
      { kind: "task", ref: "G-1", title: "Measure" },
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
  // At 1,920 px with the side menu: the person's width.
  expect(panelLayout(open, 1920, true, 560)).toEqual({
    mode: "beside",
    width: 560,
    most: 1920 - SIDEBAR_LEAST - LIST_LEAST,
  });
  // At 1,280 px the list keeps its room: the panel narrows to what is left, never under its least.
  const narrow = panelLayout(open, 1280, true, 560);
  expect(narrow.mode).toBe("beside");
  expect(narrow.width).toBe(1280 - SIDEBAR_LEAST - LIST_LEAST);
  expect(narrow.width).toBeGreaterThanOrEqual(PANEL_LEAST);
  // Too narrow for both: in the view's place. Without the side menu there is room again.
  const room = SIDEBAR_LEAST + LIST_LEAST + PANEL_LEAST;
  expect(panelLayout(open, room - 1, true, 560).mode).toBe("cover");
  expect(panelLayout(open, room - 1, false, 560).mode).toBe("beside");
  expect(panelLayout({ open: true, wide: true }, 1920, true, 560).mode).toBe("cover");
  expect(panelLayout({ open: false, wide: false }, 1920, true, 560).mode).toBe("hidden");
});

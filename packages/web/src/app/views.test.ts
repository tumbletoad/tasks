import { describe, expect, test } from "vitest";
import type { TaskRow } from "@ttasks/client/store";
import { areaNode, projectNode, TEST_SPACE, treeOf } from "@ttasks/client/test/nodes";
import { landingLead, unshownLead } from "./between.ts";
import { landingSpace, notOpen, type SpaceList } from "./spaces.ts";
import {
  COUNTED,
  groupCounts,
  MENU,
  sidebarEntries,
  underFilter,
  viewCounts,
  viewFilter,
  VIEWS,
} from "@ttasks/client/today";

let n = 0;
const task = (patch: Partial<TaskRow>): TaskRow => {
  n += 1;
  return {
    id: `ts_${String(n)}`,
    ref: `M-${String(n)}`,
    title: `Task ${String(n)}`,
    status: "open",
    inbox: false,
    lifecycle: "active",
    position: String(n),
    created_at: n,
    version: 1,
    parent: TEST_SPACE,
    ...patch,
  };
};

const NODES = treeOf(
  areaNode({ id: "ar_a", title: "Lumen", position: "a" }),
  areaNode({ id: "ar_b", title: "Home", position: "b" }),
  projectNode("ar_a", { id: "pj_1", title: "Portal", position: "a" }),
);
const TASKS: TaskRow[] = [
  task({ inbox: true }),
  task({ inbox: true, status: "blocked" }),
  task({ status: "open", parent: "ar_a" }),
  task({ status: "open", parent: "pj_1" }),
  task({ status: "blocked", parent: "ar_b" }),
  task({ status: "review" }),
  task({ status: "backlog", parent: "pj_1" }),
  task({ status: "someday" }),
];

describe("[A5.3.3.web.views] the side menu's views and counts", () => {
  test("each list holds what its one rule says: Inbox what is new or in Review, All everything", () => {
    const holding = Object.fromEntries(
      COUNTED.map((view) => [view, TASKS.filter((t) => viewFilter(view)?.(t) === true)]),
    );
    const refs = (list: TaskRow[] | undefined) => (list ?? []).map((t) => t.ref);
    const [newOpen, newBlocked, open1, open2, blocked, review, backlog, someday] = refs(TASKS);
    expect(refs(holding["new"])).toEqual([newOpen, newBlocked]);
    expect(refs(holding["inbox"])).toEqual([newOpen, newBlocked, review]);
    expect(refs(holding["all"])).toEqual(refs(TASKS));
    // A new task is in no status list until it is sorted; a status of the space's own is in Open.
    expect(refs(holding["open"])).toEqual([open1, open2, someday]);
    expect(refs(holding["blocked"])).toEqual([blocked]);
    expect(refs(holding["review"])).toEqual([review]);
    expect(refs(holding["backlog"])).toEqual([backlog]);
    // Each list counts what it lists.
    expect(viewCounts(TASKS)).toEqual(
      Object.fromEntries(COUNTED.map((view) => [view, holding[view]?.length])),
    );
  });

  test("Today has sections, not a filter; Completed, Agents, Activity, the Library and the Trash read what the live rows do not hold", () => {
    expect(viewFilter("today")).toBeUndefined();
    expect(viewFilter("routines")).toBeUndefined();
    expect(viewFilter("completed")).toBeUndefined();
    expect(viewFilter("agents")).toBeUndefined();
    expect(viewFilter("activity")).toBeUndefined();
    expect(viewFilter("library")).toBeUndefined();
    expect(viewFilter("trash")).toBeUndefined();
  });

  test("the menu: Today, Inbox and Open; the other lists under More; then the pages that are not lists", () => {
    expect(MENU).toEqual({
      top: ["today", "inbox", "open"],
      more: ["all", "new", "review", "blocked", "backlog", "completed", "trash"],
      pages: ["routines", "agents", "activity", "library"],
    });
    expect(VIEWS).toEqual([...MENU.top, ...MENU.more, ...MENU.pages]);
  });

  test("an area view holds every status of its area, a project view its project", () => {
    expect(TASKS.filter(underFilter(NODES, "ar_a")).map((t) => t.status)).toEqual([
      "open",
      "open",
      "backlog",
    ]);
    expect(TASKS.filter(underFilter(NODES, "pj_1")).map((t) => t.status)).toEqual([
      "open",
      "backlog",
    ]);
  });

  test("an area counts what its view lists, its projects' tasks included; a project its own", () => {
    const counts = groupCounts(TASKS, NODES);
    expect(counts.get("ar_a")).toBe(TASKS.filter(underFilter(NODES, "ar_a")).length);
    expect(counts.get("pj_1")).toBe(TASKS.filter(underFilter(NODES, "pj_1")).length);
    expect(counts.get("ar_b")).toBe(1);
    expect(counts.get("ar_none")).toBeUndefined();
  });

  test("every view has its entry in every state; an empty one is quiet, an unknown one claims nothing", () => {
    // Before the first snapshot nothing is known: no count, and no view says it is empty.
    expect(VIEWS.map((view) => sidebarEntries(undefined).get(view))).toEqual(
      VIEWS.map(() => ({ empty: false })),
    );
    const entries = sidebarEntries(viewCounts(TASKS.filter((t) => t.status !== "review")));
    expect([...entries.keys()]).toEqual(VIEWS);
    expect(Object.fromEntries(entries)).toEqual({
      today: { empty: false },
      inbox: { count: 2, empty: false },
      open: { count: 3, empty: false },
      all: { count: 7, empty: false },
      new: { count: 2, empty: false },
      review: { count: 0, empty: true },
      blocked: { count: 1, empty: false },
      backlog: { count: 1, empty: false },
      completed: { empty: false },
      trash: { empty: false },
      routines: { empty: false },
      agents: { empty: false },
      activity: { empty: false },
      library: { empty: false },
    });
    // A space with nothing in it: still every entry, in the same order.
    expect([...sidebarEntries(viewCounts([])).keys()]).toEqual(VIEWS);
  });
});

const A = "sp_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "sp_bbbbbbbbbbbbbbbbbbbbbbbbbb";
const C = "sp_cccccccccccccccccccccccccc";
const list = (defaultId: string | null, states: [string, string][]): SpaceList => ({
  default: defaultId,
  spaces: states.map(([id, state]) => ({ id, name: id.slice(3, 4), state })),
  unopened: [],
  closed: [],
});

describe("[A5.3.3.web.landing] what a new tab opens", () => {
  test("the default space when it is served, never another in its place", () => {
    expect(
      landingSpace(
        list(B, [
          [A, "open"],
          [B, "open"],
        ]),
      ),
    ).toBe(B);
    expect(
      landingSpace(
        list(B, [
          [A, "open"],
          [B, "read_only"],
        ]),
      ),
    ).toBe(B);
    // A default that is not open leaves the choice to the person.
    expect(
      landingSpace(
        list(B, [
          [A, "open"],
          [B, "unavailable"],
        ]),
      ),
    ).toBeUndefined();
    expect(landingSpace(list(B, [[A, "open"]]))).toBeUndefined();
  });

  test("without a default: the one served space, or the person's choice among several", () => {
    expect(landingSpace(list(null, [[A, "open"]]))).toBe(A);
    expect(
      landingSpace(
        list(null, [
          [A, "open"],
          [B, "opening"],
        ]),
      ),
    ).toBe(A);
    expect(
      landingSpace(
        list(null, [
          [A, "open"],
          [B, "open"],
        ]),
      ),
    ).toBeUndefined();
    expect(landingSpace(list(null, []))).toBeUndefined();
  });

  test("where no space is landed on, the tab leads with the space it closed, then the default closed or not open, else the choice", () => {
    const closed = { id: B, name: "B", folder: "~/spaces/b" };
    const served = list(B, [[A, "open"]]);
    expect(landingLead({ ...served, closed: [closed] }, undefined)).toEqual({
      kind: "closed",
      closed,
    });
    const justClosed = { id: C, name: "C", folder: "~/spaces/c" };
    expect(landingLead({ ...served, closed: [closed] }, justClosed)).toEqual({
      kind: "closed",
      closed: justClosed,
    });
    expect(
      landingLead(
        list(B, [
          [A, "open"],
          [B, "unavailable"],
        ]),
        undefined,
      ),
    ).toMatchObject({ kind: "waiting", space: { id: B } });
    expect(
      landingLead(
        list(null, [
          [A, "open"],
          [B, "open"],
        ]),
        undefined,
      ),
    ).toEqual({ kind: "choose" });
  });

  test("a space that is not open is named with why, also one that never opened", () => {
    const listed: SpaceList = {
      ...list(null, [
        [A, "open"],
        [B, "unavailable"],
      ]),
      unopened: [
        {
          id: C,
          state: "unavailable",
          reason: "needs_recovery",
          folder: "~/spaces/c",
          action: "recover",
        },
        { state: "opening" },
      ],
    };
    // A note carries what its button acts on: the space's ID and its folder as listed.
    expect(notOpen(listed)).toEqual([
      { name: "b", why: "other", id: B },
      { why: "needs_recovery", id: C, folder: "~/spaces/c", action: "recover" },
      { why: "opening" },
    ]);
    expect(notOpen(list(null, [[A, "open"]]))).toEqual([]);
  });
});

describe("[A5.3.3.web.damaged] a damaged space the tab could not load", () => {
  test("leads with what happened and Restore, not with a load that fails again", () => {
    const damaged: SpaceList = {
      ...list(null, []),
      spaces: [
        {
          id: A,
          name: "Work",
          state: "read_only",
          reason: "damaged",
          message: "Its file is damaged.",
          folder: "~/spaces/work",
          action: "restore",
        },
      ],
    };
    expect(unshownLead(damaged, { space: A, copy: undefined, gone: undefined })).toEqual({
      kind: "waiting",
      space: {
        id: A,
        name: "Work",
        why: "damaged",
        message: "Its file is damaged.",
        folder: "~/spaces/work",
        action: "restore",
      },
    });
    // Served without a way out, the tab loads it again.
    expect(
      unshownLead(list(null, [[A, "read_only"]]), { space: A, copy: undefined, gone: undefined }),
    ).toEqual({
      kind: "reload",
      why: "open",
    });
  });
});

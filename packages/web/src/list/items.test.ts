import { describe, expect, test } from "vitest";
import { areaSlots, groupTasks } from "@ttasks/client/today";
import type { TaskRow } from "@ttasks/client/store";
import { areaNode, projectNode, TEST_SPACE, treeOf } from "@ttasks/client/test/nodes";
import { itemsOf, moveFrom } from "./items.ts";

const task = (id: string, fields: Partial<TaskRow> = {}): TaskRow => ({
  id,
  ref: `M-${id}`,
  title: id,
  status: "open",
  inbox: false,
  lifecycle: "active",
  position: id,
  created_at: 1,
  version: 1,
  parent: TEST_SPACE,
  ...fields,
});

const NODES = treeOf(
  areaNode({ id: "a1", title: "Lumen", position: "a" }),
  areaNode({ id: "a2", title: "Home", position: "b" }),
  projectNode("a1", { id: "p1", title: "Portal", position: "a" }),
);
const TASKS = [
  task("t1", { parent: "a1" }),
  task("t2", { parent: "p1" }),
  task("t3", { parent: "p1" }),
  task("t4", { parent: "a2" }),
  task("t5", { inbox: true }),
];

const build = () => itemsOf(groupTasks(TASKS, NODES), NODES, areaSlots(NODES));

describe("[A5.3.25.web.items] a grouped list as one sequence of items", () => {
  test("headings and labels are items; each row knows its place, its set and its area", () => {
    const { items, rows, index } = build();
    expect(items.map((i) => i.key)).toEqual([
      "g:inbox",
      "t5",
      "g:a1",
      "t1",
      "s:p1",
      "t2",
      "t3",
      "g:a2",
      "t4",
    ]);
    expect(rows).toBe(5);
    expect(index.get("t3")).toBe(6);
    const t3 = items[6];
    expect(t3?.kind === "row" && [t3.posinset, t3.setsize]).toEqual([2, 2]);
    const t1 = items[3];
    expect(t1?.kind === "row" && [t1.posinset, t1.setsize, t1.slot]).toEqual([1, 1, 1]);
    // Area and project rows by identity: an unchanged row gets the same objects.
    expect(t3?.kind === "row" && t3.area).toBe(NODES.get("a1"));
    expect(t3?.kind === "row" && t3.project).toBe(NODES.get("p1"));
    const t4 = items[8];
    expect(t4?.kind === "row" && t4.slot).toBe(2);
  });

  test("keyboard moves skip headings and labels", () => {
    const { items, index } = build();
    const at = (key: string) => index.get(key) ?? -1;
    const key = (i: number | undefined) => (i === undefined ? undefined : items[i]?.key);
    expect(key(moveFrom(items, at("t5"), "next"))).toBe("t1");
    expect(key(moveFrom(items, at("t1"), "next"))).toBe("t2");
    expect(key(moveFrom(items, at("t2"), "previous"))).toBe("t1");
    expect(key(moveFrom(items, at("t4"), "next"))).toBeUndefined();
    expect(key(moveFrom(items, at("t5"), "previous"))).toBeUndefined();
    expect(key(moveFrom(items, at("t3"), "first"))).toBe("t5");
    expect(key(moveFrom(items, at("t1"), "last"))).toBe("t4");
    expect(key(moveFrom(items, at("t1"), "next-group"))).toBe("t4");
    expect(key(moveFrom(items, at("t5"), "next-group"))).toBe("t1");
    // `[`: to the first row of this group, then to the previous group's first row.
    expect(key(moveFrom(items, at("t3"), "previous-group"))).toBe("t1");
    expect(key(moveFrom(items, at("t1"), "previous-group"))).toBe("t5");
    expect(key(moveFrom(items, at("t4"), "previous-group"))).toBe("t1");
  });
});

describe("[S2.tree.subtasks.web.items] a subtask in a list", () => {
  test("follows the task it is a step of, one level in, when that task is in the list too", () => {
    const rows = [
      task("s2", { parent: "a2", above: "s1", position: "a" }),
      task("s1", { parent: "a2", position: "b" }),
      task("s3", { parent: "a2", above: "s2", position: "c" }),
      task("s4", { parent: "a2", above: "gone", position: "d" }),
    ];
    const { items } = itemsOf(groupTasks(rows, NODES), NODES, areaSlots(NODES));
    const shown = items.flatMap((i) => (i.kind === "row" ? [[i.key, i.depth, i.posinset]] : []));
    // A step whose task is not in the list stands on its own.
    expect(shown).toEqual([
      ["s1", 0, 1],
      ["s2", 1, 2],
      ["s3", 2, 3],
      ["s4", 0, 4],
    ]);
  });
});

// What the computer's search found, as the phone's Search shows it under its own results.
import { describe, expect, test } from "vitest";
import type { NodeRow, TaskRow } from "../store/rows.ts";
import { foundAllOf, foundElsewhere } from "./found.ts";

const nodes = new Map<string, NodeRow>([
  ["sp_1", { id: "sp_1", kind: "space", title: "Mira" } as unknown as NodeRow],
]);
const held = new Map<string, TaskRow>([
  [
    "t_1",
    {
      id: "t_1",
      ref: "M-1",
      title: "Fixture open task",
      lifecycle: "active",
      parent: "sp_1",
      position: "a",
      version: 7,
    } as unknown as TaskRow,
  ],
]);

const answer = (total: number | "10000+", rows: Record<string, unknown>[]) => ({
  result: { scope: "all", parsed: "lantern", total, first: 1, rows },
});

describe("[S5.phone.search-all] the phone shows what only the computer found, with where it matched", () => {
  test("an open task is the phone's own row; a finished one is shown as found, finished", () => {
    const found = foundAllOf(
      answer(2, [
        {
          kind: "task",
          id: "t_1",
          ref: "M-1",
          title: "Fixture open task",
          lifecycle: "active",
          snippet: "the brass lantern",
        },
        {
          kind: "task",
          id: "t_2",
          ref: "M-2",
          title: "Fixture lantern finished",
          lifecycle: "completed",
          status: "open",
          inbox: false,
          priority: 2,
          completed: "2026-11-30",
          ending: "Fixture outcome",
        },
      ]),
      held,
      nodes,
    );
    expect(found?.tasks.map((f) => [f.row.id, f.row.version, f.snippet])).toEqual([
      ["t_1", 7, "the brass lantern"],
      ["t_2", 0, undefined],
    ]);
    expect(found?.tasks[1]?.row).toMatchObject({
      lifecycle: "completed",
      completed_on: "2026-11-30",
      ending: "Fixture outcome",
      priority: 2,
      parent: "sp_1",
    });
    expect(found?.more).toBe(0);
  });

  test("it says how many more the page did not hold, and keeps only tasks", () => {
    const rows = [
      { kind: "task", id: "t_2", ref: "M-2", title: "Fixture", lifecycle: "completed" },
      { kind: "deleted", id: "t_3", ref: "M-3" },
    ];
    expect(foundAllOf(answer(40, rows), held, nodes)?.more).toBe(38);
    expect(foundAllOf(answer("10000+", rows), held, nodes)?.tasks).toHaveLength(1);
    expect(foundAllOf({ error: { code: "forbidden" } }, held, nodes)).toBeUndefined();
  });

  test("what the phone's own results show is not shown again", () => {
    const found = foundAllOf(
      answer(2, [
        { kind: "task", id: "t_1", ref: "M-1", title: "Fixture open task", lifecycle: "active" },
        { kind: "task", id: "t_2", ref: "M-2", title: "Fixture", lifecycle: "completed" },
      ]),
      held,
      nodes,
    );
    if (found === undefined) throw new Error("nothing found");
    expect(foundElsewhere(found, new Set(["t_1"])).map((f) => f.row.id)).toEqual(["t_2"]);
  });
});

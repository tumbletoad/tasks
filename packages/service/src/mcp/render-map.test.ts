// The map in get_task's first answer: what is under a task, within a room of its own. The rows a
// person would ask about come first, every row stands under the one that holds it, every cut is
// said where it is made, and what did not fit is counted exactly with the call that lists it.
import { findEntry, type OutputOf } from "@ttasks/contracts";
import { describe, expect, test } from "vitest";
import { MAP_BYTES, renderResult } from "./render.ts";

type Digest = Extract<OutputOf<"task.get">, { view: "digest" }>;
type TreeMap = NonNullable<Digest["map"]>;
type Row = TreeMap["rows"][number];

const base = structuredClone(findEntry("task.get")?.examples[0]?.output) as Digest;
const ROOT = base.task.ref;
const utf8 = new TextEncoder();

const counts = (open: number, finished: number) => ({
  open,
  finished,
  projects: 0,
  routines: 0,
  archived: 0,
  trash: 0,
});

const step = (n: number, more: Partial<Row> = {}): Row => ({
  key: `M-${String(100 + n)}`,
  kind: "task",
  parent: ROOT,
  depth: 1,
  title: `Step ${String(n)}`,
  lifecycle: "active",
  status: "open",
  ...more,
});

const read = (map: TreeMap): string => renderResult("task.get", { ...base, map });

/** The map's rows as the text shows them: the data block after the "Under" line. */
function mapLines(text: string): string[] {
  const lines = text.split("\n");
  const from = lines.findIndex((line) => line.startsWith(`Under ${ROOT}:`)) + 2;
  // The rows end where the next part of the digest, or the data block, begins.
  const to = lines.findIndex((line, i) => i >= from && !/^\s*- M-|^\s{2,}\S/u.test(line));
  return lines.slice(from, to);
}

describe("[S2.tree.map.service] the map of what is under a task, as an agent reads it", () => {
  test("a few steps show in full: state, due date, what a waiting step waits on, brief, description and pages; each under the row that holds it", () => {
    const text = read({
      counts: counts(3, 1),
      tier: "full",
      rows: [
        step(1, {
          status: "waiting",
          due: "2026-11-20",
          waiting_on: "the clinic",
          brief: "Ask for the export",
          description: "The 11-12 export only.",
          pages: [{ ref: "M-180", title: "Time zone rules" }],
          under: { open: 1, finished: 0 },
        }),
        step(2),
        step(3, { parent: "M-101", depth: 2 }),
        step(4, {
          lifecycle: "completed",
          status: undefined,
          finished: "2026-11-10T09:00:00.000Z",
        }),
      ],
    });
    expect(text).toContain(`Under ${ROOT}: 4 steps (3 open, 1 finished)`);
    const lines = mapLines(text);
    expect(lines).toEqual([
      "- M-101 · waiting · due 2026-11-20 (Fri) · waits on the clinic · Step 1 · steps 1 open",
      "  Ask for the export",
      "  The 11-12 export only.",
      "  Pages: M-180 Time zone rules",
      "  - M-103 · open · Step 3",
      "- M-102 · open · Step 2",
      "- M-104 · completed 2026-11-10 · Step 4",
    ]);
    expect(text).not.toContain("Left out");
    expect(text).not.toContain("Subtasks (");
  });

  test("a long description is cut where it is shown, and says how much is left", () => {
    const text = read({
      counts: counts(1, 0),
      tier: "full",
      rows: [step(1, { description: "x".repeat(700) })],
    });
    expect(text).toContain(`${"x".repeat(600)}... (+100 chars)`);
  });

  test("a large tree: titles first, most useful first, within the room; what is left out is counted by branch with the call that lists it, and the counts add up", () => {
    const top = Array.from({ length: 20 }, (_, i) =>
      step(i, { key: `M-${String(1000 + i)}`, title: `Branch ${String(i)} ${"w".repeat(40)}` }),
    );
    const deep = Array.from({ length: 380 }, (_, i) =>
      step(i, {
        key: `M-${String(2000 + i)}`,
        parent: `M-${String(1000 + (i % 20))}`,
        depth: 2,
        title: `Leaf ${String(i)} ${"w".repeat(40)}`,
        ...(i % 3 === 0 ? { lifecycle: "completed" as const, status: undefined } : {}),
      }),
    );
    const rows = [...top, ...deep];
    const map: TreeMap = {
      counts: counts(400, 200),
      tier: "titles",
      rows,
      beyond: [{ branch: "M-1000", open: 150, finished: 50 }],
    };
    const text = read(map);
    const shown = mapLines(text);
    expect(utf8.encode(shown.join("\n")).length).toBeLessThanOrEqual(MAP_BYTES);
    // The rows directly under the task come first.
    expect(shown.slice(0, 2).map((line) => line.split(" · ")[0])).toEqual([
      "- M-1000",
      "  - M-2000",
    ]);
    const keys = new Set(shown.map((line) => line.trim().split(" ")[1]));
    for (const row of top) expect(keys.has(row.key)).toBe(true);
    // Every row not shown is counted once, under its branch, with the call that lists it.
    const left = /Left out as of [^:]+: (.*)\.$/mu.exec(text)?.[1] ?? "";
    const groups = [
      ...left.matchAll(
        /(\d+) under (M-\d+) \((\d+) open, (\d+) finished\), list_tree root "(M-\d+)"/gu,
      ),
    ];
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) {
      expect(g[2]).toBe(g[5]);
      expect(Number(g[1])).toBe(Number(g[3]) + Number(g[4]));
    }
    const total = groups.reduce((n, g) => n + Number(g[1]), 0);
    expect(total).toBe(rows.length - keys.size + 200);
  });

  test("briefs go to the most useful rows while the room holds, and the rows left short are said", () => {
    const rows = Array.from({ length: 80 }, (_, i) =>
      step(i, { brief: `Brief ${String(i)} ${"b".repeat(150)}` }),
    );
    const text = read({ counts: counts(80, 0), tier: "brief", rows });
    const shown = mapLines(text);
    expect(utf8.encode(shown.join("\n")).length).toBeLessThanOrEqual(MAP_BYTES);
    // Every row is there as a title; the first ones carry their brief, cut where it is shown.
    expect(shown.filter((line) => line.startsWith("- M-"))).toHaveLength(80);
    expect(shown[1]).toBe(`  Brief 0 ${"b".repeat(112)}... (+38 chars)`);
    expect(text).toMatch(
      /\d+ of these show less than the rest: read one whole with get_task task "M-\d+"\./u,
    );
    expect(text).not.toContain("Left out");
  });

  test("the map has room of its own: the task's own texts keep theirs", () => {
    const rows = Array.from({ length: 300 }, (_, i) => step(i, { title: `Row ${"t".repeat(60)}` }));
    const text = read({ counts: counts(300, 0), tier: "titles", rows });
    expect(text).toContain("Title: Fix appointment time zones");
    expect(text).toContain("Context");
    expect(text).toContain("Log, newest (1 of 1)");
  });
});

describe("[S2.tree.map.service] a step reads the person's notes to agents on the tasks it is a step of", () => {
  test("outside the data block, nearest first, before the levels above", () => {
    const text = renderResult("task.get", {
      ...base,
      step_of: [
        {
          ref: "M-60",
          title: "Build the shelf",
          pages: 0,
          instructions: [
            {
              ref: "n1",
              kind: "note",
              by: "user",
              for_agents: true,
              at: "2026-11-10T09:00:00.000Z",
              text: "Use the oak boards",
            },
          ],
          instructions_more: 2,
        },
      ],
    });
    const lines = text.split("\n");
    const at = lines.indexOf("From the user, for agents, on M-60, which this is a step of:");
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toBe("- n1 2026-11-10: Use the oak boards");
    expect(lines[at + 2]).toBe('+2 more: get_task task "M-60" sections ["instructions"]');
    expect(at).toBeLessThan(lines.findIndex((line) => line.startsWith("<<ttasks-data")));
  });
});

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
  test("a few steps show in full: state, due date, what blocks a blocked step, brief, description and pages; each under the row that holds it", () => {
    const text = read({
      counts: counts(3, 1),
      tier: "full",
      rows: [
        step(1, {
          status: "blocked",
          due: "2026-11-20",
          blocked_on: "the clinic",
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
    expect(text).toContain(`Under ${ROOT}: 4 subtasks (3 open, 1 finished)`);
    const lines = mapLines(text);
    expect(lines).toEqual([
      "- M-101 · blocked · due 2026-11-20 (Fri) · blocked on the clinic · Step 1 · subtasks 1 open",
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

  test("a description is shown whole when the room holds it, however long", () => {
    const text = read({
      counts: counts(3, 0),
      tier: "full",
      rows: [step(1, { description: "x".repeat(700) }), step(2), step(3)],
    });
    expect(text).toContain(`  ${"x".repeat(700)}\n`);
    expect(text).not.toContain("chars)");
  });

  test("past the room, descriptions go whole, then cut at 600 characters, then out, in rank order: each row says what it lost", () => {
    const rows = Array.from({ length: 8 }, (_, i) =>
      step(i, { brief: `Brief ${String(i)}`, description: `${String(i)}${"d".repeat(1_499)}` }),
    );
    const shown = mapLines(read({ counts: counts(8, 0), tier: "full", rows }));
    const heads = shown.filter((line) => line.startsWith("- M-"));
    expect(heads).toHaveLength(8);
    const whole = (i: number) => shown.includes(`  ${String(i)}${"d".repeat(1_499)}`);
    const cut = (i: number) => shown.includes(`  ${String(i)}${"d".repeat(599)}... (+900 chars)`);
    const marked = (i: number) => heads[i]?.endsWith(" [description not shown]") === true;
    // Each row is whole, cut where it is shown, or says it lost its description: one of the three.
    for (let i = 0; i < 8; i += 1) {
      expect([whole(i), cut(i), marked(i)].filter(Boolean), `row ${String(i)}`).toHaveLength(1);
    }
    expect(whole(0)).toBe(true);
    expect(marked(7)).toBe(true);
    // A row shown less never comes before one shown more.
    const level = (i: number) => (whole(i) ? 2 : cut(i) ? 1 : 0);
    for (let i = 1; i < 8; i += 1) expect(level(i)).toBeLessThanOrEqual(level(i - 1));
  });

  test("the room is counted in bytes: descriptions in a script of three bytes a character keep the map, head and all, within it", () => {
    const rows = Array.from({ length: 8 }, (_, i) =>
      step(i, {
        title: `仕事 ${"題".repeat(60)}`,
        brief: "説明".repeat(60),
        description: "説".repeat(600),
        pages: [{ ref: "M-180", title: "頁".repeat(80) }],
      }),
    );
    const text = read({ counts: counts(8, 0), tier: "full", rows });
    const lines = text.split("\n");
    const from = lines.findIndex((line) => line.startsWith(`Under ${ROOT}:`));
    const map = [lines[from] ?? "", ...mapLines(text)];
    expect(utf8.encode(map.join("\n")).length).toBeLessThanOrEqual(MAP_BYTES);
    expect(mapLines(text).filter((line) => line.startsWith("- M-"))).toHaveLength(8);
  });

  test("a large tree: titles first, most useful first; the line of what was left out is inside the room, names each branch with the call that lists it while it fits, sums the rest, and adds up", () => {
    const top = Array.from({ length: 60 }, (_, i) =>
      step(i, { key: `M-${String(1000 + i)}`, title: `Branch ${String(i)} ${"w".repeat(40)}` }),
    );
    const deep = Array.from({ length: 340 }, (_, i) =>
      step(i, {
        key: `M-${String(2000 + i)}`,
        parent: `M-${String(1000 + (i % 60))}`,
        depth: 2,
        title: `Leaf ${String(i)} ${"w".repeat(40)}`,
        ...(i % 3 === 0 ? { lifecycle: "completed" as const, status: undefined } : {}),
      }),
    );
    const rows = [...top, ...deep];
    const text = read({
      counts: counts(400, 200),
      tier: "titles",
      rows,
      beyond: [{ branch: "M-1000", open: 150, finished: 50 }],
    });
    const lines = text.split("\n");
    const head = lines.find((line) => line.startsWith(`Under ${ROOT}:`)) ?? "";
    const left = lines.find((line) => line.startsWith("Left out as of ")) ?? "";
    const shown = mapLines(text);
    expect(utf8.encode([head, ...shown, left].join("\n")).length).toBeLessThanOrEqual(MAP_BYTES);
    // The rows directly under the task come first.
    expect(shown[0]?.split(" · ")[0]).toBe("- M-1000");
    const keys = new Set(shown.map((line) => line.trim().split(" ")[1]));
    const groups = [
      ...left.matchAll(
        /(\d+) under ([^(;]+?) \((\d+) open, (\d+) finished\), list_tree root "([^"]+)"/gu,
      ),
    ];
    // Named branches, and the rest summed under the task.
    expect(groups.length).toBeGreaterThan(1);
    expect(groups.at(-1)?.[2]).toMatch(new RegExp(`^\\d+ other rows of ${ROOT}$`, "u"));
    expect(groups.at(-1)?.[5]).toBe(ROOT);
    for (const g of groups.slice(0, -1)) expect(g[2]).toBe(g[5]);
    for (const g of groups) expect(Number(g[1])).toBe(Number(g[3]) + Number(g[4]));
    const total = groups.reduce((n, g) => n + Number(g[1]), 0);
    expect(total).toBe(rows.length - keys.size + 200);
  });

  test("briefs go to the most useful rows while the room holds; a row without its brief says so", () => {
    const rows = Array.from({ length: 80 }, (_, i) =>
      step(i, { brief: `Brief ${String(i)} ${"b".repeat(150)}` }),
    );
    const text = read({ counts: counts(80, 0), tier: "brief", rows });
    const shown = mapLines(text);
    expect(utf8.encode(shown.join("\n")).length).toBeLessThanOrEqual(MAP_BYTES);
    const heads = shown.filter((line) => line.startsWith("- M-"));
    expect(heads).toHaveLength(80);
    // The first rows carry their brief, cut where it is shown; the last say they lost it.
    expect(shown[1]).toBe(`  Brief 0 ${"b".repeat(112)}... (+38 chars)`);
    expect(heads.at(-1)).toMatch(/ \[brief not shown\]$/u);
    const marked = heads.filter((line) => line.endsWith(" [brief not shown]")).length;
    expect(shown.filter((line) => line.startsWith("  Brief "))).toHaveLength(80 - marked);
    expect(text).not.toContain("Left out");
  });

  test("the map has room of its own: the task's own texts keep theirs", () => {
    const rows = Array.from({ length: 300 }, (_, i) => step(i, { title: `Row ${"t".repeat(60)}` }));
    const text = read({ counts: counts(300, 0), tier: "titles", rows });
    expect(text).toContain("Title: Fix appointment time zones");
    expect(text).toContain("Description");
    expect(text).toContain("Log, newest (1 of 1)");
  });

  test("a task under an archived project, or in the Trash, says so where the map begins", () => {
    const rows = [step(1)];
    expect(
      read({ counts: counts(1, 0), tier: "full", rows, hidden: { state: "trash", of: ROOT } }),
    ).toContain(`Under ${ROOT}: 1 subtask (1 open, 0 finished) · ${ROOT} is in the Trash`);
    expect(
      read({
        counts: { ...counts(1, 0), archived: 2, trash: 1 },
        tier: "full",
        rows,
        hidden: { state: "archived", of: "p_6e0j4n8s2w6a0e4j8n2s6w0b4f" },
      }),
    ).toContain(
      "1 subtask (1 open, 0 finished) · 2 projects archived, what is in them not counted · 1 put in the Trash with what was under it · it is under p_6e0j4n8s2w6a0e4j8n2s6w0b4f, which is archived",
    );
  });
});

describe("[S2.tree.map.service] a step keeps its own texts beside the notes on its task", () => {
  test("a long note to agents on the task above takes no room from the step's own note to agents and description", () => {
    const own = { ...base, task: { ...base.task, description: "c".repeat(700) } };
    const note = (text: string) => ({
      ref: "n1",
      kind: "note" as const,
      by: "user",
      for_agents: true as const,
      at: "2026-11-10T09:00:00.000Z",
      text,
    });
    const alone = renderResult("task.get", own);
    const under = renderResult("task.get", {
      ...own,
      subtask_of: [
        {
          ref: "M-60",
          title: "Build the shelf",
          pages: 0,
          instructions: [note("o".repeat(3_600))],
        },
      ],
    });
    expect(under).toContain("o".repeat(3_600));
    for (const line of alone.split("\n").filter((l) => !l.includes("ttasks-data"))) {
      if (line.startsWith("M-14 ·") || line === "") continue;
      expect(under.split("\n")).toContain(line);
    }
    expect(under).toContain("Keep the old export format until Lumen confirms the change.");
    expect(under).toContain("c".repeat(700));
  });
});

describe("[S2.tree.map.service] a step reads the person's notes to agents on the tasks it is a step of", () => {
  test("outside the data block, nearest first, before the levels above", () => {
    const text = renderResult("task.get", {
      ...base,
      subtask_of: [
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
    const at = lines.indexOf("From the user, for agents, on M-60, which this is a subtask of:");
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toBe("- n1 2026-11-10: Use the oak boards");
    expect(lines[at + 2]).toBe('+2 more: get_task task "M-60" sections ["instructions"]');
    expect(at).toBeLessThan(lines.findIndex((line) => line.startsWith("<<ttasks-data")));
  });
});

type Overview = Extract<OutputOf<"task.get">, { view: "overview" }>;

describe("[S2.tree.map.service] an overview holds the person's request whole", () => {
  const node = findEntry("page.read")?.examples[1]?.output as Overview["node"];
  /** A hundred open tasks under the project, each with a brief in a script of two bytes a letter. */
  const map: TreeMap = {
    counts: counts(100, 0),
    tier: "titles",
    rows: Array.from({ length: 100 }, (_, n) =>
      step(n, { parent: node.id, title: `Étape ${String(n)} ${"é".repeat(40)}` }),
    ),
  };
  const overview = (text: string): string =>
    renderResult("task.get", {
      view: "overview",
      as_of: base.as_of,
      bound: false,
      request: { note: "n2", text },
      node,
      map,
      skills: base.skills,
    });
  const under = (text: string): string => text.slice(text.indexOf(`Under ${node.id}:`));

  test("a request past what a task's read holds is never cut: the map takes the room it leaves", () => {
    const words = (chars: number): string =>
      `${"Sort the shelves by season.\n".repeat(chars / 20)}Last words.`.slice(-chars);
    const short = under(overview("Sort the shelves by season."));
    for (const chars of [8_011, 12_000]) {
      const text = overview(words(chars));
      expect(text, String(chars)).toContain("\n  Last words.");
      expect(text, String(chars)).not.toContain("chars) The rest is note");
      // The request and the map share the room a request of 8,000 and a whole map would take.
      expect(utf8.encode(under(text)).length + chars).toBeLessThanOrEqual(MAP_BYTES + 8_000 + 200);
    }
    // A short request leaves the map its own room; a long one takes room from it.
    expect(utf8.encode(short).length).toBeLessThanOrEqual(MAP_BYTES + 200);
    expect(utf8.encode(under(overview(words(12_000)))).length).toBeLessThan(
      utf8.encode(short).length,
    );
  });
});

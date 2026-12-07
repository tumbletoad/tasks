// The Mira sample on a tree space: the same seed gives the same sample, which holds what its
// generator promises (projects at two depths, every task's first source and note, entries, folders,
// launches and runs, a page, a routine, the Trash and the awkward rows), whose history is its rows
// played back, whose dates follow the day it is made, and whose folder appears only complete.
// Fixture text only.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { newId, openSpace, type Connection } from "@ttasks/storage";
import { treeHistoryProblems } from "../../storage/test/tree-helpers.ts";
import { afterAll, describe, expect, test } from "vitest";
import { checkedDriver } from "../../storage/test/space-helpers.ts";
import { seedMira } from "./sample.ts";
import { MANY_NOTES, NESTED, ODD_TASKS, PAGE, TRASHED_TASK } from "./text.ts";

const roots: string[] = [];
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "sample-"));
  roots.push(dir);
  return dir;
};

type Row = Record<string, unknown>;

/** What a sample holds. */
interface Held {
  /** Every project by its path from the top, those without a task too. */
  projects: Row[];
  tasks: Row[];
  entries: Row[];
  sources: Row[];
  folders: Row[];
  launches: Row[];
  runs: Row[];
  agents: Row[];
  pages: Row[];
  routines: Row[];
}

const all = (conn: Connection, sql: string): Row[] => conn.prepare(sql).all();

/** What the sample holds: a task's place is the projects above it, from the top. */
function heldTree(conn: Connection): Held {
  return {
    projects: all(
      conn,
      "SELECT trim(coalesce(g.title, '') || '/' || n.title, '/') AS path FROM nodes n " +
        "LEFT JOIN nodes g ON g.id = n.parent_id AND g.kind = 'project' " +
        "WHERE n.kind = 'project' ORDER BY 1",
    ),
    tasks: all(
      conn,
      "SELECT t.id, t.ref, n.kind, n.deleted_at IS NOT NULL AS trashed, " +
        "(SELECT u.title FROM nodes u WHERE u.id = n.parent_id) AS parent, n.title, n.brief, n.description, t.lifecycle, t.status, t.inbox, t.priority, " +
        "t.effort, t.due_date, t.completed_at, t.outcome, t.wrap_state, n.created_at, " +
        "trim(coalesce(g.title, '') || '/' || coalesce(p.title, ''), '/') AS place " +
        "FROM tasks t JOIN nodes n ON n.id = t.id " +
        "LEFT JOIN nodes p ON p.id = n.parent_id AND p.kind = 'project' " +
        "LEFT JOIN nodes g ON g.id = p.parent_id AND g.kind = 'project' ORDER BY t.id",
    ),
    entries: all(
      conn,
      "SELECT e.owner_id AS task, e.kind, e.for_agents, e.body, e.created_at, " +
        "ac.kind AS by_kind, ac.label AS by FROM notes e JOIN actors ac ON ac.id = e.author_id " +
        "ORDER BY e.owner_id, e.created_at, e.kind, e.body",
    ),
    sources: all(
      conn,
      "SELECT s.source_key, s.kind, s.title, s.who, s.url, s.at, s.owner_id AS task " +
        "FROM sources s ORDER BY s.source_key",
    ),
    folders: all(
      conn,
      "SELECT n.title AS owner, f.path FROM folders f JOIN nodes n ON n.id = f.owner_id " +
        "ORDER BY f.path",
    ),
    launches: all(
      conn,
      "SELECT node_id AS task, instance_id, route, state, reason, created_at, updated_at " +
        "FROM launches ORDER BY created_at, instance_id",
    ),
    runs: all(
      conn,
      "SELECT node_id AS task, instance_id, adapter, request, state, reason, " +
        "json_extract(result, '$.text') AS said FROM runs ORDER BY queued_at, request",
    ),
    agents: all(conn, "SELECT label, instance_id FROM actors WHERE kind = 'agent' ORDER BY label"),
    pages: all(
      conn,
      "SELECT p.title, p.body, n.title AS owner, p.deleted_at IS NOT NULL AS trashed, " +
        "ac.label AS by FROM pages p JOIN nodes n ON n.id = p.owner_id " +
        "JOIN actors ac ON ac.id = p.created_by ORDER BY p.ref",
    ),
    routines: all(
      conn,
      "SELECT n.title, p.title AS under, (SELECT count(*) FROM occurrences o " +
        "WHERE o.routine_id = n.id AND o.state = 'done') AS done FROM nodes n " +
        "JOIN nodes p ON p.id = n.parent_id WHERE n.kind = 'routine'",
    ),
  };
}

async function read<T>(folder: string, fn: (conn: Connection) => T): Promise<T> {
  const conn = openSpace(await checkedDriver(), folder, { role: "reader" }).conn;
  try {
    return fn(conn);
  } finally {
    conn.close();
  }
}

const seeded = async (options: Parameters<typeof seedMira>[1]) => {
  const root = temp();
  mkdirSync(join(root, "spaces"));
  return seedMira(join(root, "spaces"), options);
};

const DAY = 86_400_000;

describe("[A7.3.3.seed.deterministic] the Mira sample on a tree space", () => {
  test("holds its projects at two depths, every task with its words, Mira's first task with its source, note, log, outcome and folder, two launches and three runs, and its history is its rows", async () => {
    const sample = await seeded({ seed: "fixed", tasks: 30 });
    const held = await read(sample.folder, (conn) => ({
      ...heldTree(conn),
      problems: treeHistoryProblems(conn),
    }));
    expect(held.problems).toEqual([]);
    expect(held.projects.map((p) => p["path"])).toEqual([
      "Home",
      "Home/Garden",
      "Lumen",
      "Lumen/Clinic sync",
      "Lumen/Lumen portal",
      "Odd corners",
    ]);
    // Mira's tasks come first, before the rows that show the other kinds.
    const generated = held.tasks.filter((t) => Number(t["ref"]) <= 30);
    expect(generated.every((t) => t["kind"] === "task" && t["trashed"] === 0)).toBe(true);
    const first = held.tasks.find((t) => t["ref"] === 1);
    expect(first).toMatchObject({
      title: "Fix appointment time zones",
      lifecycle: "completed",
      wrap_state: "wrapped",
    });
    expect(
      held.entries
        .filter((e) => e["task"] === first?.["id"])
        .map((e) => e["kind"])
        .sort(),
    ).toEqual(expect.arrayContaining(["note"]));
    expect(held.sources.some((s) => s["task"] === first?.["id"])).toBe(true);
    expect(held.folders.map((f) => f["owner"]).sort()).toEqual([
      "Fix appointment time zones",
      "Lumen portal",
    ]);
    expect(held.launches.map((l) => [l["route"], l["state"]])).toEqual([
      ["terminal", "confirmed"],
      ["link", "unknown"],
    ]);
    expect(held.runs.map((r) => r["state"]).sort()).toEqual([
      "cancelled",
      "succeeded",
      "succeeded",
    ]);
    expect(held.agents.map((a) => a["label"])).toEqual(["agent:claude-work", "agent:codex-work"]);
  });

  test("[A7.3.3.seed.kinds] holds an agent's page with Mira's line, a routine done once, a page and a task with its run in the Trash, and the awkward rows as they were written", async () => {
    const held = await read((await seeded({ tasks: 3 })).folder, heldTree);
    expect(held.pages).toEqual([
      {
        title: PAGE.title,
        body: expect.stringContaining(PAGE.added) as unknown,
        owner: "Lumen portal",
        trashed: 0,
        by: "agent:claude-work",
      },
      expect.objectContaining({ owner: "Home", trashed: 1, by: "Mira Okafor" }),
    ]);
    expect(held.routines).toEqual([{ title: "Water the garden", under: "Garden", done: 1 }]);
    const trashed = held.tasks.filter((t) => t["trashed"] === 1);
    expect(trashed.map((t) => t["title"])).toEqual([TRASHED_TASK.title]);
    expect(held.runs.filter((r) => r["task"] === trashed[0]?.["id"])).toEqual([
      expect.objectContaining({ state: "succeeded", said: TRASHED_TASK.answer }),
    ]);
    const odd = held.tasks.filter((t) => t["parent"] === "Odd corners").map((t) => t["title"]);
    expect(odd).toEqual(
      expect.arrayContaining([...ODD_TASKS.map((t) => t.title), NESTED[0], MANY_NOTES.title]),
    );
    // Each subtask sits under the one before it.
    expect(
      NESTED.slice(1).map((title) => held.tasks.find((t) => t["title"] === title)?.["parent"]),
    ).toEqual(NESTED.slice(0, -1));
    const busy = held.tasks.find((t) => t["title"] === MANY_NOTES.title)?.["id"];
    expect(held.entries.filter((e) => e["task"] === busy)).toHaveLength(MANY_NOTES.count);
  });

  test("[A7.3.3.seed.day] its history ends before the instant it is made, and a test's sample keeps its fixed dates", async () => {
    const now = Date.UTC(2027, 2, 9, 15, 30);
    const made = await read((await seeded({ tasks: 24, now })).folder, (conn) =>
      conn
        .prepare("SELECT min(at) AS first, max(at) AS last FROM commits")
        .get<{ first: number; last: number }>(),
    );
    expect(made?.first).toBeGreaterThanOrEqual(now - 7 * DAY);
    expect(made?.last).toBeLessThan(now);
    const fixed = await read((await seeded({ tasks: 1 })).folder, heldTree);
    expect(fixed.tasks.find((t) => t["ref"] === 1)?.["created_at"]).toBeGreaterThan(
      Date.UTC(2026, 10, 2),
    );
    expect(fixed.tasks.find((t) => t["ref"] === 1)?.["created_at"]).toBeLessThan(
      Date.UTC(2026, 10, 3),
    );
  });

  test("[A7.3.3.seed.fresh] a fresh sample is the same sample under a space ID of its own", async () => {
    const spaceOf = (folder: string) =>
      read(folder, (conn) => conn.prepare("SELECT space_id FROM space").get()?.["space_id"]);
    const fixed = [await seeded({ tasks: 3 }), await seeded({ tasks: 3 })];
    const fresh = [
      await seeded({ tasks: 3, fresh: true }),
      await seeded({ tasks: 3, fresh: true }),
    ];
    expect(await spaceOf(fixed[1]?.folder ?? "")).toBe(await spaceOf(fixed[0]?.folder ?? ""));
    const ids = new Set(
      await Promise.all([...fixed, ...fresh].map((s) => spaceOf(s.folder).then(String))),
    );
    expect(ids.size).toBe(3);
    expect(await read(fresh[0]?.folder ?? "", heldTree)).toEqual(
      await read(fixed[0]?.folder ?? "", heldTree),
    );
  });

  test("[A7.3.3.seed.whole] a sample that fails while it is made leaves nothing beside the spaces", async () => {
    const root = join(temp(), "spaces");
    mkdirSync(root);
    // Made in the last days of the year 9999, a due date falls after it, and the writer refuses it.
    await expect(seedMira(root, { now: Date.UTC(9999, 11, 31) })).rejects.toThrow(
      /a sample request was rejected/,
    );
    expect(readdirSync(root)).toEqual([]);
  });

  test("[A7.3.3.seed.named] a sample under another name, as a given machine's, and without Odd corners", async () => {
    const machine = {
      id: newId("m"),
      name: "test-box",
      os: "macos" as const,
    };
    const sample = await seeded({ tasks: 3, name: "Sample", machine, oddCorners: false });
    expect(basename(sample.folder)).toBe("sample");
    expect(sample.machine).toBe(machine.id);
    const held = await read(sample.folder, (conn) => ({
      space: conn.prepare("SELECT name, ref_prefix FROM space").get(),
      machines: all(conn, "SELECT id, name, os FROM machines"),
      ...heldTree(conn),
    }));
    expect(held.space).toEqual({ name: "Sample", ref_prefix: "S" });
    expect(held.machines).toEqual([machine]);
    expect(held.projects.map((p) => p["path"])).not.toContain("Odd corners");
    // Odd corners comes last: without it, the sample holds the same rows up to there.
    const whole = await read((await seeded({ tasks: 3 })).folder, heldTree);
    expect(held.pages).toEqual(whole.pages);
    expect(held.tasks).toEqual(
      whole.tasks.filter((t) => held.tasks.some((h) => h["id"] === t["id"])),
    );
  });

  test("the same seed gives the same sample twice, and another seed another one", async () => {
    const one = await seeded({ seed: "fixed", tasks: 12 });
    const two = await seeded({ seed: "fixed", tasks: 12 });
    const other = await seeded({ seed: "other", tasks: 12 });
    expect(two.counts).toEqual(one.counts);
    expect(await read(two.folder, heldTree)).toEqual(await read(one.folder, heldTree));
    expect(await read(other.folder, heldTree)).not.toEqual(await read(one.folder, heldTree));
  });
});

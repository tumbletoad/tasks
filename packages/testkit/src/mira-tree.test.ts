// The Mira sample on a tree space: the same seed gives the same sample, which holds what its
// generator promises (projects at two depths, every task's first source and note, entries, folders,
// launches and runs), and whose history is its rows played back. Fixture text only.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSpace, type Connection } from "@ttasks/storage";
import { treeHistoryProblems } from "../../storage/test/tree-helpers.ts";
import { afterAll, describe, expect, test } from "vitest";
import { checkedDriver } from "./mira.ts";
import { seedMira } from "./mira-tree.ts";

const roots: string[] = [];
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "mira-tree-"));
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
      "SELECT t.id, t.ref, " +
        "n.title, n.brief, n.description, t.lifecycle, t.status, t.inbox, t.priority, " +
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

const seeded = async (options: { seed?: string; tasks: number }) => {
  const root = temp();
  mkdirSync(join(root, "spaces"));
  return seedMira(join(root, "spaces"), options);
};

describe("[A7.3.3.seed.deterministic] the Mira sample on a tree space", () => {
  test("holds its projects at two depths, every task with its words, Mira's first task with its source, note, log, outcome and folder, two launches and two runs, and its history is its rows", async () => {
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
    ]);
    expect(held.tasks).toHaveLength(30);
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
    expect(held.runs.map((r) => r["state"]).sort()).toEqual(["cancelled", "succeeded"]);
    expect(held.agents.map((a) => a["label"])).toEqual(["agent:claude-work", "agent:codex-work"]);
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

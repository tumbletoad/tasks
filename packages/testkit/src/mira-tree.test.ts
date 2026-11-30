// The Mira sample on a tree space is the sample on today's storage: the same projects, the same
// tasks in them under the same references, with the same words, people, instants, sources, folders,
// launches and runs, compared field by field. What only today's storage has is left out of both sides by name. Fixture text
// only.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATABASE_FILE, openSpaceConnection, type Connection } from "@ttasks/storage";
import { afterAll, describe, expect, test } from "vitest";
import { checkedDriver, seedTodayMira } from "./mira.ts";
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

/** What a sample holds, in words both storages have. */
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

/** The sample on today's storage: a task's place is its area and its project. */
function heldToday(conn: Connection): Held {
  return {
    projects: all(
      conn,
      "SELECT title AS path FROM areas UNION ALL " +
        "SELECT trim(coalesce(a.title, '') || '/' || p.title, '/') FROM projects p " +
        "LEFT JOIN areas a ON a.id = p.area_id ORDER BY 1",
    ),
    tasks: all(
      conn,
      "SELECT t.id, t.ref, t.title, t.summary AS brief, t.context AS description, t.lifecycle, t.status, " +
        "t.inbox, t.priority, t.effort, t.due_date, t.completed_at, t.outcome, t.wrap_state, " +
        "t.created_at, " +
        "trim(coalesce(a.title, '') || '/' || coalesce(p.title, ''), '/') AS place " +
        "FROM tasks t LEFT JOIN projects p ON p.id = t.project_id " +
        "LEFT JOIN areas a ON a.id = coalesce(t.area_id, p.area_id) ORDER BY t.id",
    ),
    entries: all(
      conn,
      "SELECT e.task, e.kind, e.for_agents, e.body, e.created_at, ac.kind AS by_kind, " +
        "ac.label AS by FROM (" +
        "SELECT task_id AS task, 'note' AS kind, addressee = 'agents' AS for_agents, body, " +
        "created_at, author_id FROM notes UNION ALL " +
        "SELECT task_id, kind, 0, body, created_at, author_id FROM log_entries) e " +
        "JOIN actors ac ON ac.id = e.author_id ORDER BY e.task, e.created_at, e.kind, e.body",
    ),
    sources: all(
      conn,
      "SELECT s.source_key, s.kind, s.title, s.who, s.url, s.at, l.task_id AS task " +
        "FROM sources s JOIN task_sources l ON l.source_id = s.id ORDER BY s.source_key",
    ),
    folders: all(
      conn,
      "SELECT coalesce(p.title, t.title) AS owner, f.path FROM folders f " +
        "LEFT JOIN projects p ON p.id = f.owner_id LEFT JOIN tasks t ON t.id = f.owner_id " +
        "ORDER BY f.path",
    ),
    launches: all(
      conn,
      "SELECT task_id AS task, instance_id, route, state, reason, created_at, updated_at " +
        "FROM launches ORDER BY created_at, instance_id",
    ),
    runs: all(
      conn,
      "SELECT task_id AS task, instance_id, adapter, request, state, reason, " +
        "json_extract(result, '$.text') AS said FROM runs ORDER BY queued_at, request",
    ),
    agents: all(conn, "SELECT label, instance_id FROM actors WHERE kind = 'agent' ORDER BY label"),
  };
}

/**
 * The sample on a tree space: a task's place is the projects above it, from the top. A source takes
 * its reference from the space's one counter there, so a task's is today's moved up by the sources
 * filed before it: counted back, it is the same number.
 */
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
      "SELECT t.id, t.ref - (SELECT count(*) FROM sources s WHERE s.ref < t.ref) AS ref, " +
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
      "SELECT task_id AS task, instance_id, route, state, reason, created_at, updated_at " +
        "FROM launches ORDER BY created_at, instance_id",
    ),
    runs: all(
      conn,
      "SELECT task_id AS task, instance_id, adapter, request, state, reason, " +
        "json_extract(result, '$.text') AS said FROM runs ORDER BY queued_at, request",
    ),
    agents: all(conn, "SELECT label, instance_id FROM actors WHERE kind = 'agent' ORDER BY label"),
  };
}

async function held(folder: string, read: (conn: Connection) => Held): Promise<Held> {
  // Both samples are read as they are: today's sample is on a revision this build does not open.
  const conn = openSpaceConnection(await checkedDriver(), join(folder, DATABASE_FILE), "reader");
  try {
    return read(conn);
  } finally {
    conn.close();
  }
}

const seeded = async (
  seed: typeof seedTodayMira | typeof seedMira,
  options: { seed?: string; tasks: number },
) => {
  const root = temp();
  mkdirSync(join(root, "spaces"));
  return seed(join(root, "spaces"), options);
};

describe("[A7.3.3.seed.deterministic] the Mira sample on a tree space is the sample on today's storage", () => {
  test.each([{ tasks: 12 }, { seed: "fixed", tasks: 30 }, { seed: "scaled-0", tasks: 1 }])(
    "its projects, its tasks with their references, places, words and instants, entries, sources, folders, launches, runs and agents are the same, for $tasks tasks",
    async (options) => {
      const today = await held((await seeded(seedTodayMira, options)).folder, heldToday);
      const tree = await held((await seeded(seedMira, options)).folder, heldTree);
      // Each part on its own, so a difference names what differs.
      for (const part of Object.keys(today) as (keyof Held)[]) {
        expect(tree[part], part).toEqual(today[part]);
      }
      expect(today.tasks).toHaveLength(options.tasks);
    },
  );

  test("the same seed gives the same sample twice, and another seed another one", async () => {
    const one = await seeded(seedMira, { seed: "fixed", tasks: 12 });
    const two = await seeded(seedMira, { seed: "fixed", tasks: 12 });
    const other = await seeded(seedMira, { seed: "other", tasks: 12 });
    expect(two.counts).toEqual(one.counts);
    expect(await held(two.folder, heldTree)).toEqual(await held(one.folder, heldTree));
    expect(await held(other.folder, heldTree)).not.toEqual(await held(one.folder, heldTree));
  });
});

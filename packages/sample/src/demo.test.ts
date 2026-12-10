// The demo on a tree space: it builds at the storage's own schema, its history is its rows and ends
// before the instant it is made, it holds what its pictures open, and the same day gives the same
// demo on every machine.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSpace, type Connection } from "@ttasks/storage";
import { treeHistoryProblems } from "../../storage/test/tree-helpers.ts";
import { afterAll, describe, expect, test } from "vitest";
import { checkedDriver } from "../../storage/test/space-helpers.ts";
import { DEMO_TITLES, seedDemo } from "./demo.ts";

const roots: string[] = [];
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

const seeded = async (now: number) => {
  const root = join(mkdtempSync(join(tmpdir(), "demo-")), "spaces");
  roots.push(root);
  mkdirSync(root);
  return seedDemo(root, { now });
};

async function read<T>(folder: string, fn: (conn: Connection) => T): Promise<T> {
  const conn = openSpace(await checkedDriver(), folder, { role: "reader" }).conn;
  try {
    return fn(conn);
  } finally {
    conn.close();
  }
}

const all = (conn: Connection, sql: string) => conn.prepare(sql).all();

/** What a person reads in the demo, with when it happened; the IDs the writer draws are its own. */
const held = (conn: Connection) => ({
  nodes: all(
    conn,
    "SELECT n.kind, n.title, n.brief, n.description, n.created_at, t.ref, t.status, t.lifecycle, " +
      "t.inbox, t.priority, t.effort, t.due_date, t.completed_at, t.outcome " +
      "FROM nodes n LEFT JOIN tasks t ON t.id = n.id ORDER BY n.created_at, n.title",
  ),
  notes: all(conn, "SELECT kind, body, created_at FROM notes ORDER BY created_at, body").map(
    (note) => ({ ...note, body: String(note["body"]).replace(/attachment:\w+/gu, "attachment") }),
  ),
  pages: all(conn, "SELECT ref, title, body FROM pages ORDER BY ref"),
  runs: all(conn, "SELECT state, request, result, queued_at FROM runs ORDER BY queued_at"),
  commits: all(conn, "SELECT at FROM commits ORDER BY seq"),
});

const HOUR = 3_600_000;

describe("[A7.3.3.demo.built] the demo", () => {
  test("builds at the storage's schema, its history is its rows, ends before it is made, and holds what its pictures open", async () => {
    const now = new Date(2027, 1, 10, 0, 5).getTime();
    const demo = await seeded(now);
    const found = await read(demo.folder, (conn) => ({
      problems: treeHistoryProblems(conn),
      last: conn.prepare("SELECT max(at) AS last FROM commits").get<{ last: number }>()?.last,
      titles: all(conn, "SELECT title FROM nodes UNION SELECT title FROM pages").map(
        (row) => row["title"],
      ),
      waiting: all(
        conn,
        "SELECT n.title FROM runs r JOIN nodes n ON n.id = r.node_id " +
          "WHERE r.reason = 'needs_input'",
      ).map((row) => row["title"]),
    }));
    expect(found.problems).toEqual([]);
    expect(found.last).toBeLessThan(now);
    const titles = Object.entries(DEMO_TITLES).filter(([key]) => key !== "search");
    expect(found.titles).toEqual(expect.arrayContaining(titles.map(([, title]) => title)));
    expect(found.waiting).toEqual([DEMO_TITLES.asking]);
  });
});

describe("[A7.3.3.demo.text] the demo's text as a person reads it", () => {
  test("a page's paragraph is one line, and a blocked task's brief does not repeat what it waits on", async () => {
    const demo = await seeded(new Date(2027, 1, 10, 9, 5).getTime());
    const found = await read(demo.folder, (conn) => ({
      bodies: all(conn, "SELECT body FROM pages").map((row) => String(row["body"])),
      blocked: all(
        conn,
        "SELECT n.brief, t.blocked_on FROM tasks t JOIN nodes n ON n.id = t.id " +
          "WHERE t.blocked_on IS NOT NULL",
      ).map((row) => ({ brief: row["brief"] as string | null, on: row["blocked_on"] as string })),
    }));
    // The page keeps a single line break, so a paragraph wrapped by hand breaks mid-sentence.
    const wrapped = found.bodies.flatMap((body) =>
      body
        .split("\n")
        .filter((line, i, lines) => /^\p{Ll}/u.test(lines[i + 1] ?? "") && line !== ""),
    );
    expect(wrapped).toEqual([]);
    expect(found.blocked.length).toBeGreaterThan(0);
    for (const { brief, on } of found.blocked) expect(brief ?? "").not.toContain(on);
  });
});

describe("[A7.3.3.demo.day] the demo's dates", () => {
  test("the same day gives the same demo, and another day the same week moved by it", async () => {
    const morning = await seeded(new Date(2027, 1, 10, 9, 5).getTime());
    const evening = await seeded(new Date(2027, 1, 10, 22, 40).getTime());
    const first = await read(morning.folder, held);
    expect(await read(evening.folder, held)).toEqual(first);
    const later = await read((await seeded(new Date(2027, 1, 17, 9, 0).getTime())).folder, held);
    expect(later.commits.length).toBe(first.commits.length);
    const titles = (h: typeof first) => h.nodes.map((n) => String(n["title"])).sort();
    expect(titles(later)).toEqual(titles(first));
    const shift = (later.commits[0]?.["at"] as number) - (first.commits[0]?.["at"] as number);
    expect(Math.round(shift / HOUR)).toBe(7 * 24);
  });
});

describe("[A7.3.3.demo.today] the demo's routines on the day it is made", () => {
  test("its mail is read on that weekday's morning once the morning has passed", async () => {
    const lastRun = async (now: number) =>
      read(
        (await seeded(now)).folder,
        (conn) =>
          conn
            .prepare(
              "SELECT max(r.queued_at) AS at FROM runs r JOIN nodes n ON n.id = r.node_id " +
                "WHERE n.title = $title",
            )
            .get<{ at: number }>({ title: DEMO_TITLES.routine })?.at ?? 0,
      );
    const day = (hour: number) => new Date(2027, 1, 10, hour, 0).getTime();
    expect(await lastRun(day(9))).toBeGreaterThan(day(7));
    expect(await lastRun(day(6))).toBeLessThan(day(0));
  });
});

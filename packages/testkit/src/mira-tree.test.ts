// The Mira sample on a tree space: the same seed gives the same tasks in the same places, and the
// sample holds what the tests on it look for. Fixture text only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSpace } from "@ttasks/storage";
import { afterAll, describe, expect, test } from "vitest";
import { checkedDriver } from "./mira.ts";
import { seedTreeMira } from "./mira-tree.ts";

const roots: string[] = [];
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "mira-tree-"));
  roots.push(dir);
  return dir;
};

/** What a person sees of the sample: each task by its reference, with where it is and how. */
async function shown(folder: string): Promise<unknown[]> {
  const { conn } = openSpace(await checkedDriver(), folder, { role: "reader" });
  try {
    return conn
      .prepare(
        "SELECT t.ref, n.title, n.brief, p.title AS under, t.lifecycle, t.status, t.inbox, " +
          "t.priority, t.due_date, t.outcome, " +
          "(SELECT count(*) FROM notes e WHERE e.owner_id = t.id) AS entries " +
          "FROM tasks t JOIN nodes n ON n.id = t.id JOIN nodes p ON p.id = n.parent_id " +
          "ORDER BY t.ref",
      )
      .all();
  } finally {
    conn.close();
  }
}

describe("[A7.3.3.seed.deterministic] the Mira sample on a tree space", () => {
  test("the same seed and size give the same tasks, where they are and what they say; another seed gives others", async () => {
    const one = await seedTreeMira(temp(), { seed: "fixed", tasks: 30 });
    const two = await seedTreeMira(temp(), { seed: "fixed", tasks: 30 });
    const other = await seedTreeMira(temp(), { seed: "other", tasks: 30 });
    expect(two.counts).toEqual(one.counts);
    expect(await shown(two.folder)).toEqual(await shown(one.folder));
    expect(await shown(other.folder)).not.toEqual(await shown(one.folder));
  });

  test("it holds Lumen and Home with their projects, a first task that is done with its outcome, a folder for the portal and one of the task's own, two launches and two runs", async () => {
    const seeded = await seedTreeMira(temp(), { tasks: 12 });
    expect(seeded.counts).toMatchObject({ tasks: 12, folders: 2, launches: 2, runs: 2 });
    const { conn } = openSpace(await checkedDriver(), seeded.folder, { role: "reader" });
    try {
      const paths = conn
        .prepare(
          "SELECT p.title AS top, n.title FROM nodes n JOIN nodes p ON p.id = n.parent_id " +
            "WHERE n.kind = 'project' AND p.kind = 'project' ORDER BY n.position",
        )
        .all()
        .map((row) => `${String(row["top"])}/${String(row["title"])}`);
      expect(paths.sort()).toEqual(["Home/Garden", "Lumen/Clinic sync", "Lumen/Lumen portal"]);
    } finally {
      conn.close();
    }
    const [first] = (await shown(seeded.folder)) as Record<string, unknown>[];
    expect(first).toMatchObject({ title: "Fix appointment time zones", lifecycle: "completed" });
    expect(first?.["outcome"]).toEqual(expect.any(String));
    expect(Number(first?.["entries"])).toBeGreaterThanOrEqual(2);
  });
});

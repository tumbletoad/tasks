// Where a task sits, one field `under`, as a caller sends it and reads it back on a tree space: a
// move travels with the call's other changes; a move never makes a project, an add may; a search
// by a key that `project:` stands for is refused with it; what a read gives back names the same
// project when it is sent again; a new project for a folder goes at the top or in a project, never
// in a task. Fixture text only.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AGENT, treeWorld, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
let work = "";
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "under-"));
});

/** A folder of this test, made on disk. */
const folder = (name: string): string => {
  const path = join(work, name);
  mkdirSync(path, { recursive: true });
  return path;
};

beforeAll(async () => {
  world = await treeWorld("under");
  w = await world.space("tree");
}, 120_000);
afterAll(async () => {
  await world.close();
  rmSync(work, { recursive: true, force: true });
});

/** A task added in `under`, by its reference. */
const add = async (title: string, under?: string): Promise<string> => {
  const added = (await w.call("task.add", {
    tasks: [{ title, ...(under === undefined ? {} : { under }) }],
  })) as { tasks: { ref: string }[] };
  return added.tasks[0]?.ref ?? "";
};
/** Where a task's digest says it is. */
const underOf = async (task: string): Promise<unknown> =>
  ((await w.call("task.get", { task })) as { task: { under?: string } }).task.under;
/** The paths organize lists. */
const paths = async (): Promise<string[]> =>
  (
    (await w.call("group.manage", { action: "list" })) as { projects: { path: string }[] }
  ).projects.map((p) => p.path);

describe("[S2.under.service] one field for where a task sits, sent and read back", () => {
  test("a move travels with a description append, a clear and a source in one call", async () => {
    await w.call("group.manage", { action: "create", path: "Home/Garden" });
    const task = await add("Fixture weed the beds", "Home");
    await w.call("task.get", { task });
    const moved = await w.call("task.update", {
      task,
      set: { under: "Home/Garden" },
      clear: ["brief"],
      description: { mode: "append", text: "Fixture the far bed first." },
      add_sources: [{ key: "fixture:beds-1", kind: "ticket", title: "Fixture ticket" }],
      base: w.seen(),
    });
    expect(moved).toMatchObject({ result: "updated", description: "appended" });
    expect(moved["fields"]).toEqual(expect.arrayContaining(["under", "description", "sources"]));
    expect(await underOf(task)).toBe("Home/Garden");
  });

  test("a move never makes a project and is refused with the nearest paths; an add makes its last level", async () => {
    const task = await add("Fixture mend the fence", "Home");
    await w.call("task.get", { task });
    const before = await paths();
    const typo = await w.refused("task.update", {
      task,
      set: { under: "Home/Gardne" },
      base: w.seen(),
    });
    expect(typo.code).toMatch(/^(?:not_found|invalid_input)$/u);
    expect(JSON.stringify(typo.toBody())).toContain("Home/Garden");
    const missing = await w.refused("task.update", {
      task,
      set: { under: "Home/Shed" },
      base: w.seen(),
    });
    expect(missing.code).toBe("not_found");
    expect(await paths()).toEqual(before);
    expect(await underOf(task)).toBe("Home");
    // An add makes the missing last level, with its warning.
    const added = (await w.call("task.add", {
      tasks: [{ title: "Fixture oil the hinges", under: "Home/Shed" }],
    })) as { tasks: { under?: string }[]; warnings: string[] };
    expect(added.tasks[0]?.under).toBe("Home/Shed");
    expect(added.warnings.join()).toContain("tasks.0.under");
  });

  test("a search by in:, area: or under: is refused with project:, which finds the project and all below", async () => {
    for (const q of ["in:Home", "area:Home", "under:Home"]) {
      const refused = await w.refused("task.search", { q });
      expect(refused.code, q).toBe("invalid_input");
      expect(refused.toBody().data, q).toMatchObject({ suggestions: ["project"] });
    }
    const found = (await w.call("task.search", { q: "project:Home" })) as { rows: unknown[] };
    expect(found.rows.length).toBeGreaterThan(0);
    // A word with a colon that is no key stays a word.
    expect(await w.call("task.search", { q: "re: fence" })).toMatchObject({ rows: [] });
  });

  test("what a read gives back as under names the same project when it is sent back", async () => {
    // A title with a slash, and two siblings of one title, each made for a folder.
    const made = async (project: string, name: string): Promise<string> =>
      (
        (await w.call("folder.manage", {
          action: "add_project",
          project,
          under: "Shelf",
          folder: folder(name),
        })) as { owner: { id: string } }
      ).owner.id;
    const northSouth = await made("North/South", "north");
    const one = await made("One", "one-a");
    const other = await made("One", "one-b");
    expect(other).not.toBe(one);
    const before = await paths();
    for (const project of [northSouth, one, other]) {
      const task = await add("Fixture count the jars", project);
      // The path would name another project, or several: the read gives the ID.
      expect(await underOf(task)).toBe(project);
      await w.call("task.get", { task });
      await w.call("task.update", { task, set: { under: project, priority: 2 }, base: w.seen() });
      expect(await underOf(task)).toBe(project);
    }
    expect(await paths()).toEqual(before);
  });

  test("a new project for a folder goes at the top for space and is refused in a task", async () => {
    const before = await paths();
    const task = await add("Fixture sort the shed", "Home");
    const refused = await w.refused("folder.manage", {
      action: "add_project",
      project: "Fixture inside",
      under: task,
      folder: folder("inside"),
    });
    expect(refused.code).toBe("invalid_input");
    expect(refused.toBody().data).toMatchObject({ issues: [{ path: "under" }] });
    expect(await paths()).toEqual(before);
    const top = (await w.call("folder.manage", {
      action: "add_project",
      project: "Fixture top",
      under: "space",
      folder: folder("top"),
    })) as { owner: { path?: string } };
    expect(top.owner.path).toBe("Fixture top");
    expect(await paths()).not.toContain("space");
  });

  test("an agent's step and a repeating draft answer with where they went", async () => {
    const task = await add("Fixture paint the shed", "Home");
    const step = (await w.call(
      "task.add",
      { tasks: [{ title: "Fixture buy paint", under: task }] },
      AGENT,
    )) as { tasks: { under?: string }[] };
    expect(step.tasks[0]?.under).toBe(task);
    const routine = (await w.call("task.add", {
      tasks: [{ title: "Fixture water the beds", under: "Home/Garden", repeat: "every saturday" }],
    })) as { tasks: { under?: string }[] };
    expect(routine.tasks[0]?.under).toBe("Home/Garden");
  });
});

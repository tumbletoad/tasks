// A conflict as a caller reads it on a tree space: the task itself by its fields alone, any other
// row by the tree's table and that row's ID, and where a task sits as `under`. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ErrorBody } from "@ttasks/contracts";
import { renderError } from "../src/mcp/render.ts";
import { treeWorld, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;

beforeAll(async () => {
  world = await treeWorld("conflict-rows");
  w = await world.space("tree");
  await w.call("group.manage", { action: "create", path: "Home/Garden" });
}, 120_000);
afterAll(async () => {
  await world.close();
});

/** The conflicts a refusal lists. */
const conflictsOf = (body: { data?: unknown }): Record<string, unknown>[] =>
  (body.data as { conflicts?: Record<string, unknown>[] } | undefined)?.conflicts ?? [];

describe("[S3.conflict.rows] a conflict names the tree's table and the row's ID, and a place as under", () => {
  test("the task's own fields name no table; a move after the read is a conflict on under", async () => {
    const added = (await w.call("task.add", { tasks: [{ title: "Fixture mend the gate" }] })) as {
      tasks: { ref: string }[];
    };
    const task = added.tasks[0]?.ref ?? "";
    await w.call("task.get", { task });
    const read = w.seen();
    await w.call("task.update", {
      task,
      set: { title: "Fixture mend the gate today", under: "Home" },
      base: read,
    });
    const title = await w.refused("task.update", {
      task,
      set: { title: "Fixture mend it" },
      base: read,
    });
    expect(title.code).toBe("conflict");
    const [own] = conflictsOf(title.toBody());
    expect(own).toMatchObject({ field: "title" });
    expect(own).not.toHaveProperty("entity");
    const moved = await w.refused("task.update", {
      task,
      set: { under: "Home/Garden", priority: 2 },
      base: read,
    });
    expect(conflictsOf(moved.toBody()).map((c) => c["field"])).toContain("under");
  });

  test("the space's description is a row of nodes, by the space's ID", async () => {
    const space = (await w.call("page.read", { target: "space" })) as { as_of: string; id: string };
    await w.call("page.write", {
      action: "set",
      target: "space",
      description: "Fixture what lives here",
      base: space.as_of,
    });
    const refused = await w.refused("page.write", {
      action: "set",
      target: "space",
      description: "Fixture something else",
      base: space.as_of,
    });
    expect(refused.code).toBe("conflict");
    expect(conflictsOf(refused.toBody())[0]).toMatchObject({
      entity: "nodes",
      id: space.id,
      field: "description",
    });
  });

  test("a move sent alone, of a task or of a project, after another move is a conflict on under", async () => {
    const added = (await w.call("task.add", { tasks: [{ title: "Fixture oil the hinge" }] })) as {
      tasks: { ref: string }[];
    };
    const task = added.tasks[0]?.ref ?? "";
    await w.call("task.get", { task });
    const read = w.seen();
    await w.call("task.update", { task, set: { under: "Home" }, base: read });
    // As the page sends a move: the move alone.
    const moved = await w.refused("task.update", {
      task,
      set: { under: "Home/Garden" },
      base: read,
    });
    expect(moved.code).toBe("conflict");
    expect(conflictsOf(moved.toBody()).map((c) => [c["field"], c["place"]])).toEqual([
      ["under", "Home"],
    ]);
    await w.call("group.manage", { action: "create", path: "Fixture Shelf" });
    const listed = w.seen();
    await w.call("group.manage", {
      action: "move",
      path: "Fixture Shelf",
      to: "Home",
      base: listed,
    });
    const project = await w.refused("group.manage", {
      action: "move",
      path: "Home/Fixture Shelf",
      to: "Home/Garden",
      base: listed,
    });
    expect(project.code).toBe("conflict");
    expect(conflictsOf(project.toBody()).map((c) => [c["field"], c["place"]])).toEqual([
      ["under", "Home"],
    ]);
  });

  test("a conflict on under keeps its stored value, with where it is now beside it, which goes back as under", async () => {
    const added = (await w.call("task.add", {
      tasks: [{ title: "Fixture fix the fence" }, { title: "Fixture buy nails" }],
    })) as { tasks: { ref: string }[] };
    const [parent, task] = added.tasks.map((t) => t.ref);
    await w.call("task.get", { task });
    const read = w.seen();
    await w.call("task.update", { task, set: { under: parent }, base: read });
    const moved = await w.refused("task.update", { task, set: { under: "Home" }, base: read });
    const [conflict] = conflictsOf(moved.toBody());
    // The page reads the stored placement; the place is as get_task's Under: gives it.
    expect(conflict?.["value"]).toMatchObject({
      parent_id: expect.stringMatching(/^t_/u) as string,
    });
    expect(conflict).toMatchObject({ field: "under", place: parent });
    expect(printedPlace(moved, String(task))).toBe(parent);
    await w.call("task.update", { task, set: { under: "space" }, base: w.seen() });
    const top = await w.refused("task.update", { task, set: { under: "Home" }, base: read });
    const back = printedPlace(top, String(task));
    expect(back).toBe("space");
    await w.call("task.update", { task, set: { under: back }, base: w.seen() });
  });

  test("a place an agent is shown is whole and goes back, or it is the ID: a long path in a conflict and a suggestion", async () => {
    const name = (n: number) => `Fixture ${"long ".repeat(12)}level ${String(n)}`;
    const long = [1, 2].map(name).join("/");
    const idOf = (made: Json) => String((made["project"] as { id: string }).id);
    const second = idOf(await w.call("group.manage", { action: "create", path: long }));
    // Four levels whose path is longer than a place takes, each made under the one above by ID.
    const third = idOf(
      await w.call("group.manage", { action: "create", path: `${second}/${name(3)}` }),
    );
    const fourth = idOf(
      await w.call("group.manage", { action: "create", path: `${third}/${name(4)}` }),
    );
    const longer = fourth;
    expect(long.length).toBeGreaterThan(120);
    expect([1, 2, 3, 4].map(name).join("/").length).toBeGreaterThan(250);
    const added = (await w.call("task.add", { tasks: [{ title: "Fixture carry the plank" }] })) as {
      tasks: { ref: string }[];
    };
    const task = String(added.tasks[0]?.ref);
    for (const [path, whole] of [
      [long, true],
      [longer, false],
    ] as const) {
      await w.call("task.get", { task });
      const read = w.seen();
      await w.call("task.update", { task, set: { under: path }, base: read });
      const refused = await w.refused("task.update", { task, set: { under: "Home" }, base: read });
      const printed = printedPlace(refused, task);
      if (whole) expect(printed).toBe(path);
      else expect(printed).toMatch(/^p_/u);
      // What the agent was shown is taken back as under.
      await w.call("task.update", { task, set: { under: "space" }, base: w.seen() });
      await w.call("task.update", { task, set: { under: printed }, base: w.seen() });
      const got = (await w.call("task.get", { task })) as { task: { under?: string } };
      expect(got.task.under).toBe(printed);
      await w.call("task.update", { task, set: { under: "space" }, base: w.seen() });
    }
    // organize lists the project as get_task gives its place.
    const listed = (await w.call("group.manage", { action: "list", path: fourth })) as {
      projects: { id: string; path: string; name?: string }[];
    };
    expect(listed.projects[0]).toMatchObject({ path: fourth, name: name(4) });
    // Two projects of one name: the suggestions are whole, and each one names its project.
    await w.call("group.manage", { action: "create", path: `${long}/Fixture twin` });
    await w.call("group.manage", { action: "create", path: "Home/Fixture twin" });
    const ambiguous = await w.refused("task.update", {
      task,
      set: { under: "Fixture twin" },
      base: w.seen(),
    });
    expect(ambiguous.code).toBe("ambiguous");
    const text = renderError(ambiguous.toBody());
    const shown = text
      .slice(text.indexOf("Did you mean"))
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2));
    expect(shown).toContain(`${long}/Fixture twin`);
    for (const suggestion of shown) {
      await w.call("task.update", { task, set: { under: suggestion }, base: w.seen() });
    }
  });
});

/** The place a conflict on `under` of `task` shows in the text an agent reads. */
function printedPlace(refused: { toBody(): ErrorBody }, task: string): string {
  const line = renderError(refused.toBody())
    .split("\n")
    .find((l) => l.startsWith(`- ${task} under = `));
  const quoted = /= ("(?:[^"\\]|\\.)*") by /u.exec(line ?? "")?.[1];
  return quoted === undefined ? "" : (JSON.parse(quoted) as string);
}

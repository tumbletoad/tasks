// A conflict as a caller reads it on a tree space: the task itself by its fields alone, any other
// row by the tree's table and that row's ID, and where a task sits as `under`. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { renderError } from "../src/mcp/render.ts";
import { treeWorld, type Space, type TreeWorld } from "./tree-world.ts";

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
    expect(conflictsOf(moved.toBody()).map((c) => [c["field"], c["value"]])).toEqual([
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
    expect(conflictsOf(project.toBody()).map((c) => [c["field"], c["value"]])).toEqual([
      ["under", "Home"],
    ]);
  });

  test("the current place of a conflict on under reads as get_task's Under: and goes back as under", async () => {
    const added = (await w.call("task.add", {
      tasks: [{ title: "Fixture fix the fence" }, { title: "Fixture buy nails" }],
    })) as { tasks: { ref: string }[] };
    const [parent, task] = added.tasks.map((t) => t.ref);
    await w.call("task.get", { task });
    const read = w.seen();
    await w.call("task.update", { task, set: { under: parent }, base: read });
    const moved = await w.refused("task.update", { task, set: { under: "Home" }, base: read });
    const [conflict] = conflictsOf(moved.toBody());
    expect(conflict).toMatchObject({ field: "under", value: parent });
    expect(renderError(moved.toBody())).toContain(`${String(task)} under = "${String(parent)}"`);
    // The value sent back as under is taken.
    await w.call("task.update", { task, set: { under: "space" }, base: w.seen() });
    const top = await w.refused("task.update", { task, set: { under: "Home" }, base: read });
    expect(conflictsOf(top.toBody())[0]).toMatchObject({ field: "under", value: "space" });
    await w.call("task.update", {
      task,
      set: { under: conflictsOf(top.toBody())[0]?.["value"] },
      base: w.seen(),
    });
  });
});

// An update as the caller sends it, refused by the caller's own field names: a field set and
// cleared in one call is refused at `clear`, an append past the description's size at
// `description.text`, a value the space does not know at its field in `set`, a source's key at
// that source, the task itself (in the Trash, finished) at `task` with the way on; a cleared
// priority is none. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { treeWorld, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;

beforeAll(async () => {
  world = await treeWorld("update-boundary");
  w = await world.space("tree");
}, 120_000);
afterAll(async () => {
  await world.close();
});

/** A task added to the Inbox and read, so the next update has its base. */
const read = async (title: string): Promise<string> => {
  const added = (await w.call("task.add", { tasks: [{ title }] })) as {
    tasks: { ref: string }[];
  };
  const task = added.tasks[0]?.ref ?? "";
  await w.call("task.get", { task });
  return task;
};

/** The path a refusal names. */
const pathOf = (body: { data?: unknown }): unknown =>
  (body.data as { issues?: { path: string }[] } | undefined)?.issues?.[0]?.path;

describe("[S3.update.service] an update refused by the caller's own field names", () => {
  test("a field set and cleared in one call is refused at clear, and nothing changes", async () => {
    const task = await read("Fixture paint the gate");
    for (const [set, field] of [
      [{ brief: "Fixture two coats" }, "brief"],
      [{ due: "2031-05-02" }, "due"],
      [{ folder: "/fixture/gate" }, "folder"],
    ] as const) {
      const refused = await w.refused("task.update", {
        task,
        set,
        clear: [field],
        base: w.seen(),
      });
      expect(refused.code, field).toBe("invalid_input");
      expect(pathOf(refused.toBody()), field).toBe("clear");
    }
    // A field listed twice is cleared once.
    const cleared = await w.call("task.update", {
      task,
      clear: ["brief", "brief"],
      base: w.seen(),
    });
    expect(cleared).toMatchObject({ result: "no_change" });
  });

  test("a cleared priority is none", async () => {
    const task = await read("Fixture oil the hinge");
    await w.call("task.update", { task, set: { priority: 1 }, base: w.seen() });
    await w.call("task.get", { task });
    const cleared = await w.call("task.update", { task, clear: ["priority"], base: w.seen() });
    expect(cleared).toMatchObject({ result: "updated", fields: ["priority"] });
    const got = (await w.call("task.get", { task })) as { task: { priority?: number } };
    expect(got.task.priority ?? 4).toBe(4);
  });

  test("an append past the description's size is refused at description.text", async () => {
    const task = await read("Fixture write the long notes");
    await w.call("task.update", {
      task,
      description: { mode: "replace", text: "Fixture line.\n".repeat(4_500) },
      base: w.seen(),
    });
    const refused = await w.refused("task.update", {
      task,
      description: { mode: "append", text: "Fixture more.\n".repeat(1_000) },
    });
    expect(refused.code).toBe("too_large");
    expect(pathOf(refused.toBody())).toBe("description.text");
  });

  test("a value the space does not know is refused at its field in set, with the values it knows", async () => {
    const task = await read("Fixture sort the jars");
    for (const [set, path] of [
      [{ status: "fixture-unknown" }, "set.status"],
      [{ effort: "fixture-huge" }, "set.effort"],
    ] as const) {
      const refused = await w.refused("task.update", { task, set, base: w.seen() });
      expect(pathOf(refused.toBody()), path).toBe(path);
      // The values the space knows, so the caller can pick one.
      expect(refused.toBody().hint, path).toMatch(
        /^Use one of the space's (?:statuses|efforts): /u,
      );
    }
  });

  test("a source's key that is no key is refused at that source", async () => {
    const task = await read("Fixture mend the fence");
    const refused = await w.refused("task.update", {
      task,
      add_sources: [
        { key: "fixture:fence-1", kind: "ticket", title: "Fixture ticket" },
        { key: "nocolon", kind: "ticket", title: "Fixture ticket" },
      ],
      base: w.seen(),
    });
    expect(refused.code).toBe("invalid_input");
    expect(pathOf(refused.toBody())).toBe("add_sources.1.key");
  });

  test("a source added to a task in the Trash is refused at task, with the way to restore it", async () => {
    const task = await read("Fixture burn the leaves");
    await w.call("task.delete", { tasks: [task], base: w.seen() });
    const refused = await w.refused("task.update", {
      task,
      add_sources: [{ key: "fixture:leaves-1", kind: "ticket", title: "Fixture ticket" }],
    });
    expect(refused.toBody().data).toMatchObject({ reason: "in_trash", task });
    expect(pathOf(refused.toBody())).toBe("task");
    expect(refused.toBody().hint).toMatch(/^Restore it first/u);
  });

  test("an append to a finished task is refused at task, with the way to reopen it", async () => {
    const task = await read("Fixture rake the yard");
    await w.call("task.finish", { task, outcome: "Fixture raked.", base: w.seen() });
    const refused = await w.refused("task.update", {
      task,
      description: { mode: "append", text: "Fixture one more pass." },
    });
    expect(refused.code).toBe("wrong_tool");
    expect(pathOf(refused.toBody())).toBe("task");
    expect(refused.toBody().hint).toMatch(/^Reopen it first/u);
  });

  test("a replaced description past its size is refused at description.text", async () => {
    // 22,000 characters of three bytes each: within the schema's characters, past 64 KiB.
    const task = await read("Fixture copy the long notes");
    const refused = await w.refused("task.update", {
      task,
      description: { mode: "replace", text: "€".repeat(22_000) },
      base: w.seen(),
    });
    expect(pathOf(refused.toBody())).toBe("description.text");
  });
});

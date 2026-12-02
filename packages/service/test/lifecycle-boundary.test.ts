// A task finished, reopened, moved to the Trash and brought back as a caller sends it, refused by
// the caller's own field names: a refusal of the task itself names `task`, with the way on. Fixture
// text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { treeWorld, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;

beforeAll(async () => {
  world = await treeWorld("lifecycle-boundary");
  w = await world.space("tree");
}, 120_000);
afterAll(async () => {
  await world.close();
});

/** A task added and read, so the next call has its base. */
const read = async (title: string): Promise<string> => {
  const added = (await w.call("task.add", { tasks: [{ title }] })) as { tasks: { ref: string }[] };
  const task = added.tasks[0]?.ref ?? "";
  await w.call("task.get", { task });
  return task;
};

/** The path a refusal names. */
const pathOf = (body: { data?: unknown }): unknown =>
  (body.data as { issues?: { path: string }[] } | undefined)?.issues?.[0]?.path;

describe("[S3.finish.service] a finish and a reopen refused by the caller's own field names", () => {
  test("a finish or a reopen of a task in the Trash is refused at task, with the way to restore it", async () => {
    const task = await read("Fixture sweep the porch");
    await w.call("task.delete", { tasks: [task], base: w.seen() });
    for (const [entry, input] of [
      ["task.finish", { task, outcome: "Fixture swept." }],
      ["task.reopen", { task, reason: "Fixture again" }],
    ] as const) {
      const refused = await w.refused(entry, { ...input, base: w.seen() });
      expect(refused.toBody().data, entry).toMatchObject({ reason: "in_trash", task });
      expect(pathOf(refused.toBody()), entry).toBe("task");
      expect(refused.toBody().hint, entry).toMatch(/^Restore it first/u);
    }
  });

  test("a finish with an outcome and a follow-up is one write: done, wrapped, the follow-up added", async () => {
    const task = await read("Fixture paint the porch");
    const done = (await w.call("task.finish", {
      task,
      outcome: "Fixture painted.",
      follow_ups: [{ title: "Fixture second coat" }],
      base: w.seen(),
    })) as { result: string; follow_ups?: { result: string }[] };
    expect(done.result).toBe("completed");
    expect(done.follow_ups?.map((f) => f.result)).toEqual(["created"]);
    const got = (await w.call("task.get", { task })) as {
      task: { lifecycle: string; outcome?: string };
    };
    expect(got.task).toMatchObject({ lifecycle: "completed", outcome: "Fixture painted." });
  });
});

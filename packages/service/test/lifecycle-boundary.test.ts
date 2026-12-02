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

  test("a finish's own fields are refused by the caller's names: outcome, and finished for its time", async () => {
    const task = await read("Fixture wipe the bench");
    for (const [input, path] of [
      [{ outcome: "" }, "outcome"],
      [{ outcome: "Fixture wiped.", finished: "1969-12-31T23:59:59Z" }, "finished"],
    ] as const) {
      const refused = await w.refused("task.finish", { task, ...input, base: w.seen() });
      expect(pathOf(refused.toBody()), path).toBe(path);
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
  test("an empty task reference of a reopen is refused at task", async () => {
    const refused = await w.refused("task.reopen", {
      task: "",
      reason: "Fixture again",
      base: w.seen(),
    });
    expect(pathOf(refused.toBody())).toBe("task");
  });

  test("a finish whose follow-up is refused writes nothing: the task stays open", async () => {
    const task = await read("Fixture fill the trough");
    const refused = await w.refused("task.finish", {
      task,
      outcome: "Fixture filled.",
      follow_ups: [{ title: "Fixture again", status: "fixture-unknown" }],
      base: w.seen(),
    });
    expect(pathOf(refused.toBody())).toBe("follow_ups.0.status");
    const got = (await w.call("task.get", { task })) as {
      task: { lifecycle: string; outcome?: string };
    };
    expect(got.task.lifecycle).toBe("active");
    expect(got.task.outcome).toBeUndefined();
  });

  test("a long outcome a finish stored comes back whole with Redo after Undo", async () => {
    const task = await read("Fixture write the long report");
    // 1,500 characters of three bytes each: within the schema's characters, over 4 KiB in bytes.
    const outcome = "報".repeat(1_500);
    await w.call("task.finish", { task, outcome, base: w.seen() });
    /** The task's lifecycle and its outcome as its digest shows them. */
    const shown = async () => {
      const got = (await w.call("task.get", { task })) as {
        task: { lifecycle: string; outcome?: string };
      };
      return { lifecycle: got.task.lifecycle, outcome: got.task.outcome };
    };
    const finished = await shown();
    expect(finished.lifecycle).toBe("completed");
    await w.call("history.undo", {});
    expect((await shown()).lifecycle).toBe("active");
    // Redo writes back what the finish stored, as it stored it.
    await w.call("history.redo", {});
    expect(await shown()).toEqual(finished);
  });
});

describe("[S3.trash.service] a task moved to the Trash and back, refused by the caller's own field names", () => {
  /** Whether the task is in the Trash now. */
  const trashed = async (task: string): Promise<boolean> =>
    ((await w.call("task.get", { task })) as { task: { deleted?: unknown } }).task.deleted !==
    undefined;

  test("a delete naming a task the space does not have is refused at that task, and moves nothing", async () => {
    const task = await read("Fixture rake the gravel");
    const refused = await w.refused("task.delete", { tasks: [task, "M-9999"], base: w.seen() });
    expect(refused.code).toBe("not_found");
    expect(pathOf(refused.toBody())).toBe("tasks.1");
    expect(await trashed(task)).toBe(false);
  });

  test("tasks moved to the Trash come back by their references, and by the change that moved them", async () => {
    const one = await read("Fixture fold the chairs");
    const two = await read("Fixture stack the chairs");
    await w.call("task.delete", { tasks: [one], base: w.seen() });
    await w.call("task.delete", { tasks: [one], restore: true, base: w.seen() });
    expect(await trashed(one)).toBe(false);
    const moved = (await w.call("task.delete", { tasks: [one, two], base: w.seen() })) as {
      commit?: string;
    };
    expect(await trashed(one)).toBe(true);
    await w.call("task.delete", { restore: true, change: moved.commit, base: w.seen() });
    expect([await trashed(one), await trashed(two)]).toEqual([false, false]);
  });
});

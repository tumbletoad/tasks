// Subtasks on a space on the new storage, as a person and an agent work with them: a task broken
// into steps, its subtasks made and moved under it, read with it, checked off, and the task
// finished with them or alone; the Trash and Undo take a task with what is under it. The tree's
// invariants hold after every step (tree-world.ts). A space on today's storage refuses what only
// the tree has by name. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
const ids: Record<string, string> = {};
const refs: Record<string, string> = {};

beforeAll(async () => {
  world = await treeWorld("tree-subtasks");
  w = await world.space("tree", (send) => {
    ids["home"] = String((send("project.create", { title: "Home" })["project"] as Json)["id"]);
    ids["garden"] = String((send("project.create", { title: "Garden" })["project"] as Json)["id"]);
    const add = (name: string, title: string, under: string) => {
      const made = send("tasks.add", { tasks: [{ title, under }] });
      const one = (made["tasks"] as Json[])[0] ?? {};
      ids[name] = String(one["id"]);
      refs[name] = String(one["ref"]);
    };
    add("paint", "Paint the hall", ids["home"] ?? "");
    add("tape", "Tape the skirting", ids["paint"] ?? "");
    add("coat", "Give it two coats", ids["paint"] ?? "");
  });
}, 120_000);
afterAll(async () => {
  await world.close();
});

const finish = (task: string, more: Json = {}, who = AGENT) =>
  w.call(
    "task.finish",
    { task: refs[task], outcome: "Done as asked.", base: w.seen(), ...more },
    who,
  );
const lifecycle = async (task: string) =>
  ((await w.call("task.get", { task: refs[task] })) as { task: { lifecycle: string } }).task
    .lifecycle;
const step = async () => {
  expect(await w.problems()).toEqual([]);
};

describe("[S2.tree.subtasks.service] a task with subtasks on a tree space", () => {
  test("an agent that finishes a task with open subtasks is told which, and nothing is written", async () => {
    // The agent read the space first, as it does before a write.
    await w.call("space.status", {});
    let refused: unknown;
    try {
      await finish("paint");
    } catch (error) {
      refused = error;
    }
    expect(refused).toMatchObject({
      code: "invalid_input",
      data: { cause: "OPEN_SUBTASKS", subtasks: [refs["tape"], refs["coat"]] },
    });
    for (const t of ["paint", "tape", "coat"]) expect(await lifecycle(t)).toBe("active");
    await step();
  });

  test("only: the task is finished, its subtasks stay open", async () => {
    await finish("paint", { subtasks: "only" });
    expect(await lifecycle("paint")).toBe("completed");
    expect(await lifecycle("tape")).toBe("active");
    await step();
    await w.call("task.reopen", { task: refs["paint"], base: w.seen() });
    await step();
  });

  test("all: the task and its open subtasks in one step, which one Undo takes back", async () => {
    // The person's own step, which the person's Undo takes back.
    await finish("paint", { subtasks: "all" }, USER);
    for (const t of ["paint", "tape", "coat"]) expect(await lifecycle(t)).toBe("completed");
    await step();
    // Completed's list reads a step's row as any task's.
    const done = (await w.call("task.finished", {})) as { rows: { ref: string }[] };
    expect(done.rows.map((r) => r.ref)).toEqual(
      expect.arrayContaining([refs["tape"], refs["coat"]]),
    );
    const wrap = async (task: string) =>
      (
        (await w.call("task.get", { task: refs[task], sections: ["outcome"] })) as {
          sections: { outcome?: { wrap_state?: string } };
        }
      ).sections.outcome?.wrap_state;
    expect(await wrap("tape")).toBe("wrapped");
    await w.call("history.undo", {});
    for (const t of ["paint", "tape", "coat"]) expect(await lifecycle(t)).toBe("active");
    expect(await wrap("tape")).toBeUndefined();
    // Redo gives the same end as the finish: the subtasks do not wait for a wrap-up.
    await w.call("history.redo", {});
    for (const t of ["tape", "coat"]) expect(await wrap(t)).toBe("wrapped");
    await w.call("history.undo", {});
    for (const t of ["paint", "tape", "coat"]) expect(await lifecycle(t)).toBe("active");
    await step();
  });

  test("a person and an agent add steps under a task and move one under another; get_task lists them", async () => {
    const added = (await w.call("task.add", {
      tasks: [
        { title: "Buy the paint", under: refs["paint"] },
        { title: "Pick the colour", under: refs["paint"], priority: 2 },
      ],
    })) as { tasks: { ref: string; title: string; result: string }[] };
    expect(added.tasks.map((t) => [t.result, t.title])).toEqual([
      ["created", "Buy the paint"],
      ["created", "Pick the colour"],
    ]);
    refs["buy"] = added.tasks[0]?.ref ?? "";
    ids["buy"] = (added.tasks[0] as { id?: string } | undefined)?.id ?? "";
    refs["colour"] = added.tasks[1]?.ref ?? "";
    await step();
    // The colour is a step of buying the paint.
    const moved = await w.call(
      "task.update",
      { task: refs["colour"], set: { under: refs["buy"] }, base: w.seen() },
      AGENT,
    );
    expect(moved).toMatchObject({ result: "updated", task: refs["colour"], fields: ["under"] });
    await step();
    const got = (await w.call("task.get", { task: refs["paint"] })) as {
      task: { subtasks: { ref: string; title: string; lifecycle: string }[] };
    };
    expect(got.task.subtasks.map((t) => t.ref)).toEqual([refs["tape"], refs["coat"], refs["buy"]]);
    // Each step's row sits in the task's project and names the task it is a step of.
    expect(w.row(refs["colour"])).toMatchObject({ parent: ids["home"], above: ids["buy"] });
    // A task moved to another project takes its steps along, in a fresh load and in a tab alike.
    await w.call("task.update", {
      task: refs["paint"],
      set: { under: ids["garden"] },
      base: w.seen(),
    });
    await step();
    expect(w.row(refs["colour"])).toMatchObject({ parent: ids["garden"], above: ids["buy"] });
    // get_task names where a step is: the task it is a step of.
    const step2 = (await w.call("task.get", { task: refs["colour"] })) as {
      task: { under?: string };
    };
    expect(step2.task.under).toBe(refs["buy"]);
    // Never under itself or a step of its own.
    const loop = await w.refused("task.update", {
      task: refs["paint"],
      set: { under: refs["colour"] },
      base: w.seen(),
    });
    expect(loop.message).toContain("A task cannot go under itself or its subtasks");
    // A subtask is added alone, with its words, priority, size and status.
    const mixed = await w.refused("task.add", {
      tasks: [{ title: "Sand the door", under: refs["paint"], due: "2026-12-24" }],
    });
    expect(mixed.data["issues"]).toEqual([
      { path: "tasks.0.due", message: "A subtask is added without due" },
    ]);
    expect(mixed.hint).toBe("Change it after with update_task.");
    // A log entry is no field update_task changes.
    const logged = await w.refused("task.add", {
      tasks: [{ title: "Sand the door", under: refs["paint"], log: "Sanded it" }],
    });
    expect(logged.hint).toBe("Log it after with add_entry.");
  });

  test("its project counts each task once, and the Trash takes a task with its steps; one Undo brings them back", async () => {
    const list = (await w.call("group.manage", { action: "list" })) as {
      projects: { path: string; active: number }[];
    };
    // Paint the hall, its two steps, and the two steps of Buy the paint: five open tasks.
    expect(list.projects.find((p) => p.path === "Garden")?.active).toBe(5);
    const gone = await w.call("task.delete", { tasks: [refs["buy"]], base: w.seen() });
    await step();
    // One change took the task and the step under it.
    const trashed = async (t: string) =>
      ((await w.call("task.get", { task: refs[t] })) as { task: { deleted?: { change: string } } })
        .task.deleted?.change;
    for (const t of ["buy", "colour"]) expect(await trashed(t)).toBe(gone["commit"]);
    // The Trash's list reads a step's row as any task's.
    const bin = (await w.call("task.trash", {})) as { rows: { ref: string }[] };
    expect(bin.rows.map((r) => r.ref)).toEqual(
      expect.arrayContaining([refs["buy"], refs["colour"]]),
    );
    await w.call("history.undo", {});
    await step();
    for (const t of ["buy", "colour"]) expect(await trashed(t)).toBeUndefined();
  });
});

describe("[S2.tree.subtasks.wrapped] subtasks finished with their task are wrapped up with it", () => {
  test("its outcome covers them: wrapped, no outcome of their own, not among the wrap-ups that wait; one checked off alone waits for its own", async () => {
    const [shelf] = (
      (await w.call("task.add", { tasks: [{ title: "Fixture build the shelf" }] }, USER)) as {
        tasks: { ref: string }[];
      }
    ).tasks.map((t) => t.ref);
    const [cut, sand] = (
      (await w.call(
        "task.add",
        {
          tasks: [
            { title: "Fixture cut the boards", under: shelf },
            { title: "Fixture sand the edges", under: shelf },
          ],
        },
        USER,
      )) as { tasks: { ref: string }[] }
    ).tasks.map((t) => t.ref);
    // The person checks one subtask off by itself: its wrap-up waits, as any task's.
    await w.call("task.finish", { task: cut, base: w.seen() }, USER);
    await w.call(
      "task.finish",
      { task: shelf, subtasks: "all", outcome: "Built and hung.", base: w.seen() },
      AGENT,
    );
    const read = async (task: string | undefined) =>
      (await w.call("task.get", { task, sections: ["outcome", "history"] })) as {
        task: { lifecycle: string };
        sections: {
          outcome?: { wrap_state?: string; outcome?: string };
          history?: { what: string }[];
        };
      };
    const swept = await read(sand);
    expect(swept.task.lifecycle).toBe("completed");
    expect(swept.sections.outcome).toMatchObject({ wrap_state: "wrapped" });
    expect(swept.sections.outcome?.outcome).toBeUndefined();
    expect(swept.sections.history?.[0]?.what).toContain(`with its task ${String(shelf)}`);
    expect((await read(cut)).sections.outcome).toMatchObject({ wrap_state: "pending" });
    // The wrap-ups that wait hold the one checked off alone, not the one its task's outcome covers.
    const status = (await w.call("space.status", { include: ["unwrapped"] })) as {
      sections: { name: string; tasks: { ref: string }[] }[];
    };
    const unwrapped = status.sections.find((x) => x.name === "unwrapped")?.tasks.map((t) => t.ref);
    expect(unwrapped).toContain(cut);
    expect(unwrapped).not.toContain(sand);
    await step();
  });

  test("its history names the task whose finish took it along, from that commit, also after a move", async () => {
    const [bench] = (
      (await w.call("task.add", { tasks: [{ title: "Fixture build the bench" }] }, USER)) as {
        tasks: { ref: string }[];
      }
    ).tasks.map((t) => t.ref);
    const [legs] = (
      (await w.call(
        "task.add",
        { tasks: [{ title: "Fixture fit the legs", under: bench }] },
        USER,
      )) as { tasks: { ref: string }[] }
    ).tasks.map((t) => t.ref);
    // The task is checked off alone, then finished again with its open subtask.
    await w.call("task.finish", { task: bench, subtasks: "only", base: w.seen() }, USER);
    await w.call(
      "task.finish",
      {
        task: bench,
        subtasks: "all",
        outcome: "Fixture bench done",
        library: "nothing reusable",
        base: w.seen(),
      },
      AGENT,
    );
    const history = async () =>
      (
        (await w.call("task.get", { task: legs, sections: ["history"] })) as {
          sections: { history?: { what: string }[] };
        }
      ).sections.history?.map((h) => h.what) ?? [];
    expect((await history())[0]).toContain(`with its task ${String(bench)}`);
    // Moved elsewhere since, its history still says what happened then.
    await w.call("task.update", { task: legs, set: { under: "space" }, base: w.seen() }, USER);
    expect((await history())[1]).toContain(`with its task ${String(bench)}`);
    await step();
  });

  test("finish, Undo, Redo, Undo, Redo: each Undo gives back the state before, each Redo the state after, outcomes untouched", async () => {
    const add = async (title: string, under?: string) =>
      (
        (await w.call(
          "task.add",
          { tasks: [{ title, ...(under === undefined ? {} : { under }) }] },
          USER,
        )) as { tasks: { ref: string }[] }
      ).tasks[0]?.ref ?? "";
    const table = await add("Fixture lay the floor");
    const earlier = await add("Fixture cut the boards", table);
    const plain = await add("Fixture glue the boards", table);
    const below = await add("Fixture clamp the glue", plain);
    // One subtask was finished with an outcome and reopened: its words stay as they are.
    await w.call(
      "task.finish",
      { task: earlier, outcome: "Fixture first cut", base: w.seen() },
      USER,
    );
    await w.call("task.reopen", { task: earlier, base: w.seen() }, USER);
    const state = async (task: string) => {
      const got = (await w.call("task.get", { task, sections: ["outcome"] })) as {
        task: { lifecycle: string };
        sections: { outcome?: { wrap_state?: string; outcome?: string } };
      };
      return [got.task.lifecycle, got.sections.outcome?.wrap_state, got.sections.outcome?.outcome];
    };
    // The subtasks the finish takes along: one with an earlier outcome, one without, and its own.
    const all = async () => Promise.all([earlier, plain, below].map(state));
    const before = await all();
    expect(before).toEqual([
      ["active", undefined, "Fixture first cut"],
      ["active", undefined, undefined],
      ["active", undefined, undefined],
    ]);
    await w.call(
      "task.finish",
      { task: table, subtasks: "all", outcome: "Fixture floor laid", base: w.seen() },
      USER,
    );
    const after = [
      ["completed", "wrapped", "Fixture first cut"],
      ["completed", "wrapped", undefined],
      ["completed", "wrapped", undefined],
    ];
    expect(await all()).toEqual(after);
    for (const round of ["first", "second"]) {
      await w.call("history.undo", {});
      expect(await all(), `${round} Undo`).toEqual(before);
      await w.call("history.redo", {});
      expect(await all(), `${round} Redo`).toEqual(after);
    }
    await step();
  });
});

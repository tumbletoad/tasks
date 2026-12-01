// Generated sequences of subtasks on a tree space, checked after every step against a model of the
// tasks (where each sits, whether it is open, finished or in the Trash) and the tree's invariants
// (tree-world.ts): steps added under a task and moved under another (under itself or a step of its
// own refused), a finish that says nothing, only or all (nothing said with open steps below is
// refused and names them), a reopen, the Trash of a task with its steps and their Restore. A write
// is sometimes sent twice under one request ID, its second answer held to the first.
//
// CI runs a fixed list of seeds (`SEEDS`). A failure prints its seed; FC_SEED runs one seed and
// FC_RUNS sets how many sequences it runs. Fixture text only.
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, onTestFailed, test } from "vitest";
import { AppError } from "@ttasks/contracts";
import { AGENT, treeWorld, USER, type Json, type TreeWorld } from "./tree-world.ts";

const LONG = 3_600_000;
let world: TreeWorld;
beforeAll(async () => {
  world = await treeWorld("tree-subtasks-prop");
}, 120_000);
afterAll(async () => {
  await world.close();
}, 120_000);

const SEEDS = [8128, 496, 33550336];

const slot = fc.integer({ min: 0, max: 7 });
type Step =
  | { op: "add"; under: number; agent: boolean }
  | { op: "move"; t: number; under: number | null }
  | { op: "finish"; t: number; say: "none" | "only" | "all"; agent: boolean }
  | { op: "reopen"; t: number }
  | { op: "trash"; t: number }
  | { op: "restore"; t: number };

const step: fc.Arbitrary<{ step: Step; retry: boolean }> = fc.record({
  step: fc.oneof(
    {
      weight: 3,
      arbitrary: fc.record({ op: fc.constant("add" as const), under: slot, agent: fc.boolean() }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        op: fc.constant("move" as const),
        t: slot,
        under: fc.option(slot, { nil: null }),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        op: fc.constant("finish" as const),
        t: slot,
        say: fc.constantFrom("none" as const, "only" as const, "all" as const),
        agent: fc.boolean(),
      }),
    },
    fc.record({ op: fc.constant("reopen" as const), t: slot }),
    fc.record({ op: fc.constant("trash" as const), t: slot }),
    fc.record({ op: fc.constant("restore" as const), t: slot }),
  ),
  retry: fc.boolean(),
});

interface Task {
  ref: string;
  /** The task it is a step of, or none: it sits in the project. */
  above: string | undefined;
  position: number;
  lifecycle: "active" | "completed";
  /** The step of the sequence that put it in the Trash, with the tasks it took along. */
  trashed: number | undefined;
}

class Model {
  readonly tasks: Task[] = [];
  at(slot: number): Task | undefined {
    return this.tasks.length === 0 ? undefined : this.tasks[slot % this.tasks.length];
  }
  steps(ref: string | undefined, live = true): Task[] {
    return this.tasks
      .filter((t) => t.above === ref && (!live || t.trashed === undefined))
      .sort((a, b) => a.position - b.position);
  }
  /** The live tasks below `ref`, nearest first, each level in its order. */
  below(ref: string): Task[] {
    const out: Task[] = [];
    let level = [ref];
    while (level.length > 0) {
      const next = level.flatMap((r) => this.steps(r));
      out.push(...next);
      level = next.map((t) => t.ref);
    }
    return out;
  }
  inTrash(task: Task): boolean {
    return task.trashed !== undefined;
  }
}

describe("[S2.tree.subtasks.generated] random sequences of subtasks on a tree space", () => {
  test(
    "each sequence keeps the model's tasks and the tree's invariants",
    async () => {
      const given = process.env["FC_SEED"];
      const seeds = given !== undefined ? [Number(given)] : SEEDS;
      const runs = Number(process.env["FC_RUNS"] ?? (given !== undefined ? 50 : 4));
      let seed = 0;
      onTestFailed(() => {
        console.error(`Replay with FC_SEED=${String(seed)} FC_RUNS=${String(runs)}`);
      });
      let n = 0;
      for (seed of seeds) {
        await fc.assert(
          fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 16 }), async (steps) => {
            n += 1;
            const m = new Model();
            let home = "";
            const s = await world.space(`gen-${String(n)}`, (send) => {
              home = String((send("project.create", { title: "Home" })["project"] as Json)["id"]);
              const made = send("tasks.add", {
                tasks: ["Paint the hall", "Fix the gate"].map((title) => ({ title, under: home })),
              });
              (made["tasks"] as Json[]).forEach((t, i) => {
                m.tasks.push({
                  ref: String(t["ref"]),
                  above: undefined,
                  position: i,
                  lifecycle: "active",
                  trashed: undefined,
                });
              });
            });
            let k = 0;
            const write = async (op: string, input: Json, retry: boolean, who = USER) => {
              k += 1;
              const request_id = `fixture-gen-${String(n).padStart(5, "0")}-${String(k).padStart(4, "0")}`;
              const send = () => s.call(op, { ...input, request_id }, who);
              let first: Json;
              try {
                first = await send();
              } catch (error) {
                if (error instanceof AppError) return error;
                throw error;
              }
              if (retry) {
                const again = await send();
                expect(again["as_of"]).toBe(first["as_of"]);
              }
              return first;
            };
            try {
              await s.call("space.status", {});
              for (const [i, { step: one, retry }] of steps.entries()) {
                const base = s.seen();
                const task = "t" in one ? m.at(one.t) : undefined;
                switch (one.op) {
                  case "add": {
                    const above = m.at(one.under);
                    if (above === undefined) break;
                    const said = await write(
                      "task.add",
                      { tasks: [{ title: "Do a step", under: above.ref }] },
                      retry,
                      one.agent ? AGENT : USER,
                    );
                    if (m.inTrash(above)) {
                      expect(said).toBeInstanceOf(AppError);
                      break;
                    }
                    expect(said).not.toBeInstanceOf(AppError);
                    const ref = String(((said as Json)["tasks"] as Json[])[0]?.["ref"]);
                    m.tasks.push({
                      ref,
                      above: above.ref,
                      position: m.tasks.length,
                      lifecycle: "active",
                      trashed: undefined,
                    });
                    break;
                  }
                  case "move": {
                    if (task === undefined) break;
                    const to = one.under === null ? undefined : m.at(one.under);
                    const said = await write(
                      "task.update",
                      { task: task.ref, set: { under: to?.ref ?? home }, base },
                      retry,
                    );
                    const loop =
                      to !== undefined && (to === task || m.below(task.ref).includes(to));
                    if (m.inTrash(task) || (to !== undefined && m.inTrash(to)) || loop) {
                      expect(said).toBeInstanceOf(AppError);
                      break;
                    }
                    expect(said).not.toBeInstanceOf(AppError);
                    if (task.above !== to?.ref) {
                      task.above = to?.ref;
                      task.position = m.tasks.length + i;
                    }
                    break;
                  }
                  case "finish": {
                    if (task === undefined) break;
                    const said = await write(
                      "task.finish",
                      {
                        task: task.ref,
                        outcome: "Done as asked.",
                        base,
                        ...(one.say === "none" ? {} : { subtasks: one.say }),
                      },
                      retry,
                      one.agent ? AGENT : USER,
                    );
                    const open = m.below(task.ref).filter((t) => t.lifecycle === "active");
                    if (m.inTrash(task)) {
                      expect(said).toBeInstanceOf(AppError);
                      break;
                    }
                    if (open.length > 0 && one.say === "none") {
                      expect(said).toBeInstanceOf(AppError);
                      // Each named once; at one depth the order is each parent's own.
                      expect([...((said as AppError).data["subtasks"] as string[])].sort()).toEqual(
                        open.map((t) => t.ref).sort(),
                      );
                      break;
                    }
                    expect(said).not.toBeInstanceOf(AppError);
                    task.lifecycle = "completed";
                    if (one.say === "all") for (const t of open) t.lifecycle = "completed";
                    break;
                  }
                  case "reopen": {
                    if (task === undefined) break;
                    const said = await write("task.reopen", { task: task.ref, base }, retry);
                    if (m.inTrash(task) || task.lifecycle === "active") {
                      expect(said).toBeInstanceOf(AppError);
                      break;
                    }
                    expect(said).not.toBeInstanceOf(AppError);
                    task.lifecycle = "active";
                    break;
                  }
                  case "trash": {
                    if (task === undefined) break;
                    const said = await write("task.delete", { tasks: [task.ref], base }, retry);
                    expect(said).not.toBeInstanceOf(AppError);
                    if (m.inTrash(task)) break;
                    for (const t of [task, ...m.below(task.ref)]) t.trashed = i;
                    break;
                  }
                  case "restore": {
                    if (task === undefined) break;
                    const above = m.tasks.find((t) => t.ref === task.above);
                    const said = await write(
                      "task.delete",
                      { tasks: [task.ref], restore: true, base },
                      retry,
                    );
                    if (!m.inTrash(task)) break;
                    if (above !== undefined && m.inTrash(above)) {
                      expect(said).toBeInstanceOf(AppError);
                      break;
                    }
                    expect(said).not.toBeInstanceOf(AppError);
                    const group = task.trashed;
                    const back = [task, ...m.below(task.ref)];
                    // Its steps that went with it, at any depth below it.
                    const all = (ref: string): Task[] =>
                      m
                        .steps(ref, false)
                        .flatMap((t) => (t.trashed === group ? [t, ...all(t.ref)] : []));
                    for (const t of [...back, ...all(task.ref)]) {
                      if (t.trashed === group) t.trashed = undefined;
                    }
                    break;
                  }
                }
                expect(await s.problems()).toEqual([]);
                for (const t of m.tasks) {
                  const got = (await s.call("task.get", { task: t.ref })) as {
                    task: { lifecycle: string; deleted?: unknown; subtasks?: { ref: string }[] };
                  };
                  const at = `${t.ref} after ${JSON.stringify(one)}`;
                  expect(got.task.lifecycle, at).toBe(t.lifecycle);
                  expect(got.task.deleted !== undefined, at).toBe(m.inTrash(t));
                  // get_task lists ten subtasks at most.
                  if (!m.inTrash(t) && m.steps(t.ref).length <= 10) {
                    expect((got.task.subtasks ?? []).map((x) => x.ref).sort(), at).toEqual(
                      m
                        .steps(t.ref)
                        .map((x) => x.ref)
                        .sort(),
                    );
                  }
                }
              }
            } finally {
              await s.close();
            }
          }),
          { seed, numRuns: runs, endOnFailure: true },
        );
      }
    },
    LONG,
  );
});

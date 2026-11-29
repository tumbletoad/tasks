// Generated sequences of notes on a tree space, checked after every step against a model of each
// holder's notes and the tree's invariants (tree-world.ts): add_entry with on a project, the
// space, a page or a task, by the person or an agent, of each kind, sometimes to agents; the
// person's pen on any entry and the bin on any; an agent's pen, bin and note to agents refused. A
// write is sometimes sent twice under one request ID, its second answer held to the first. After
// every step each holder's read lists its live entries newest first, and the trail of a task under
// the project gives each level's instructions and the one entry it leads with as the model says.
//
// CI runs a fixed list of seeds (`SEEDS`). A failure prints its seed; FC_SEED runs one seed and
// FC_RUNS sets how many sequences it runs. Fixture text only.
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, onTestFailed, test } from "vitest";
import { AppError, INSTRUCTIONS_SHOWN, PageReadResult, TaskGetResult } from "@ttasks/contracts";
import { AGENT, treeWorld, USER, type Json, type TreeWorld } from "./tree-world.ts";

const LONG = 3_600_000;
let world: TreeWorld;
beforeAll(async () => {
  world = await treeWorld("tree-notes-prop");
}, 120_000);
afterAll(async () => {
  await world.close();
}, 120_000);

const SEEDS = [6174, 1729, 142857];

/** What a note is on: the project, the space, a page on the project, a task in the project. */
const HOLDERS = ["project", "space", "page", "task"] as const;
const KINDS = ["note", "decision", "progress"] as const;

const holder = fc.integer({ min: 0, max: HOLDERS.length - 1 });
const slot = fc.integer({ min: 0, max: 15 });
type Step =
  | { op: "add"; h: number; kind: (typeof KINDS)[number]; agent: boolean; toAgents: boolean }
  | { op: "edit"; h: number; e: number; agent: boolean }
  | { op: "bin"; h: number; e: number; agent: boolean; back: boolean };

const step: fc.Arbitrary<{ step: Step; retry: boolean }> = fc.record({
  step: fc.oneof(
    {
      weight: 4,
      arbitrary: fc.record({
        op: fc.constant("add" as const),
        h: holder,
        kind: fc.constantFrom(...KINDS),
        agent: fc.boolean(),
        toAgents: fc.boolean(),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        op: fc.constant("edit" as const),
        h: holder,
        e: slot,
        agent: fc.boolean(),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        op: fc.constant("bin" as const),
        h: holder,
        e: slot,
        agent: fc.boolean(),
        back: fc.boolean(),
      }),
    },
  ),
  retry: fc.boolean(),
});

interface Entry {
  ordinal: number;
  kind: string;
  text: string;
  /** The person's own note to agents: an instruction. */
  instruction: boolean;
  live: boolean;
}

const refOf = (e: Entry) => `${e.kind === "note" ? "n" : "l"}${String(e.ordinal)}`;
const newest = (list: readonly Entry[]) =>
  list.filter((e) => e.live).sort((a, b) => b.ordinal - a.ordinal);

describe("[S2.tree.notes.generated] random sequences of notes on a tree space", () => {
  test(
    "each sequence keeps the model's notes and the tree's invariants",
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
            let project = "";
            let task = "";
            const s = await world.space(`gen-${String(n)}`, false, (send) => {
              project = String(
                (send("project.create", { title: "Home" })["project"] as Json)["id"],
              );
              const made = send("tasks.add", {
                tasks: [{ title: "Paint the hall", under: project }],
              });
              task = String(((made["tasks"] as Json[])[0] ?? {})["ref"]);
            });
            const created = await s.call("page.write", {
              action: "create",
              on: project,
              title: "Paint",
              brief: "Colours",
              body: "Warm grey.",
              why: "Colours",
            });
            const page = String(created["target"]);
            const target = [project, "space", page, task];
            const named = ["Home", "space", page, task];
            const model: Entry[][] = HOLDERS.map(() => []);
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
                expect({ ...again, replayed: undefined }).toEqual({
                  ...first,
                  replayed: undefined,
                });
              }
              return first;
            };
            try {
              await s.call("space.status", {});
              for (const { step: one, retry } of steps) {
                const list = model[one.h] ?? [];
                const at = JSON.stringify(one);
                switch (one.op) {
                  case "add": {
                    const ordinal = list.length + 1;
                    const text = `Entry ${String(k + 1)}`;
                    const said = await write(
                      "entry.add",
                      {
                        on: named[one.h],
                        kind: one.kind,
                        text,
                        ...(one.toAgents ? { for_agents: true } : {}),
                      },
                      retry,
                      one.agent ? AGENT : USER,
                    );
                    if (one.toAgents && (one.agent || one.kind !== "note")) {
                      expect(said, at).toBeInstanceOf(AppError);
                      break;
                    }
                    const entry = {
                      ordinal,
                      kind: one.kind,
                      text,
                      instruction: one.toAgents,
                      live: true,
                    };
                    expect(said, at).toMatchObject({ result: "logged", entry: refOf(entry) });
                    list.push(entry);
                    break;
                  }
                  case "edit": {
                    const live = newest(list);
                    const entry = live[one.e % Math.max(1, live.length)];
                    if (entry === undefined) break;
                    const text = `Corrected ${String(k + 1)}`;
                    const said = await write(
                      "entry.edit",
                      { on: named[one.h], entry: refOf(entry), text, base: s.seen() },
                      retry,
                      one.agent ? AGENT : USER,
                    );
                    if (one.agent) {
                      expect(said, at).toBeInstanceOf(AppError);
                      break;
                    }
                    expect(said, at).toMatchObject({ result: "edited" });
                    entry.text = text;
                    break;
                  }
                  case "bin": {
                    const entry = list[one.e % Math.max(1, list.length)];
                    if (entry === undefined) break;
                    const number = String(entry.ordinal);
                    const said = await write(
                      "note.remove",
                      {
                        on: named[one.h],
                        ...(one.back ? { put_back: number } : { remove: number }),
                        base: s.seen(),
                      },
                      retry,
                      one.agent ? AGENT : USER,
                    );
                    if (one.agent || entry.kind !== "note") {
                      expect(said, at).toBeInstanceOf(AppError);
                      break;
                    }
                    const changes = entry.live !== one.back;
                    expect(said, at).toMatchObject({
                      result: !changes ? "no_change" : one.back ? "put_back" : "removed",
                    });
                    entry.live = one.back;
                    break;
                  }
                }
                expect(await s.problems(), at).toEqual([]);
                for (const h of [0, 1, 2]) {
                  const view = PageReadResult.parse(
                    await s.call("page.read", { target: target[h] }),
                  );
                  const got =
                    (view.view === "node"
                      ? view.notes
                      : view.view === "page"
                        ? view.comments
                        : undefined) ?? [];
                  expect(
                    got.map((e) => [e.ref, e.text, e.for_agents === true]),
                    `${HOLDERS[h] ?? ""} after ${at}`,
                    // A comment on a page is data whatever its flag.
                  ).toEqual(
                    newest(model[h] ?? []).map((e) => [refOf(e), e.text, h !== 2 && e.instruction]),
                  );
                }
                const read = TaskGetResult.parse(await s.call("task.get", { task }, AGENT));
                if (read.view !== "digest") throw new Error("not a digest");
                for (const [h, id] of [
                  [0, project],
                  [1, "space"],
                ] as const) {
                  const level = read.trail?.find((l) =>
                    id === "space" ? l.kind === "space" : l.id === id,
                  );
                  const all = newest(model[h] ?? []);
                  const others = all.filter((e) => !e.instruction);
                  // The one entry it leads with: the newest decision, else the newest note.
                  const lead =
                    others.find((e) => e.kind === "decision") ??
                    others.find((e) => e.kind === "note");
                  const where = `${HOLDERS[h]}'s level after ${at}`;
                  const instructions = all.filter((e) => e.instruction);
                  expect(
                    (level?.instructions ?? []).map((e) => e.ref),
                    where,
                  ).toEqual(instructions.slice(0, INSTRUCTIONS_SHOWN).map(refOf));
                  expect(level?.instructions_more ?? 0, where).toBe(
                    Math.max(0, instructions.length - INSTRUCTIONS_SHOWN),
                  );
                  expect(
                    (level?.notes ?? []).map((e) => e.ref),
                    where,
                  ).toEqual(lead === undefined ? [] : [refOf(lead)]);
                  expect(level?.notes_more ?? 0, where).toBe(
                    others.length - (lead === undefined ? 0 : 1),
                  );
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

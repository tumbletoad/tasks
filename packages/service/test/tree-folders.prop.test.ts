// Generated sequences of folders set and cleared on a tree space's projects at every depth and on
// its tasks, with tasks moved between projects, checked after every step against a model of where
// each task opens (its own folder on this machine, else the nearest level's above it here, else
// the machine of the nearest folder anywhere), with the level it comes from and the other levels'
// folders here above it as hints, and the tree's invariants (tree-world.ts). Some levels have a
// folder on another machine only, set before the space reaches this one.
//
// CI runs a fixed list of seeds (`SEEDS`). A failure prints its seed; FC_SEED runs one seed and
// FC_RUNS sets how many sequences it runs. Fixture text only.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, onTestFailed, test } from "vitest";
import { treeWorld, type Json, type TreeWorld } from "./tree-world.ts";

const LONG = 3_600_000;
let world: TreeWorld;
const work = mkdtempSync(join(tmpdir(), "tree-folders-prop-"));
beforeAll(async () => {
  world = await treeWorld("tree-folders-prop");
}, 120_000);
afterAll(async () => {
  await world.close();
  rmSync(work, { recursive: true, force: true });
}, 120_000);

const SEEDS = [1618, 4669, 2502];

/** The projects, each under the one before its slash. */
const PROJECTS = ["A", "A/B", "A/B/C", "A/B/C/D", "E", "E/F"] as const;
/** The tasks and the project each starts in. */
const TASKS = [
  ["t0", "A/B/C/D"],
  ["t1", "A/B"],
  ["t2", "E/F"],
  ["t3", "A"],
] as const;
const NODES = [...PROJECTS, ...TASKS.map(([t]) => t)];

type Step =
  | { op: "set"; node: string; v: number }
  | { op: "clear"; node: string }
  | { op: "move"; task: string; to: string };

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant("set" as const),
      node: fc.constantFrom(...NODES),
      v: fc.integer({ min: 0, max: 1 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ op: fc.constant("clear" as const), node: fc.constantFrom(...NODES) }),
  },
  fc.record({
    op: fc.constant("move" as const),
    task: fc.constantFrom(...TASKS.map(([t]) => t)),
    to: fc.constantFrom(...PROJECTS),
  }),
);

const parentOf = (project: string): string | undefined =>
  project.includes("/") ? project.slice(0, project.lastIndexOf("/")) : undefined;

/** A folder of the sequence on disk: one per node and version, never inside another. */
function dir(n: number, node: string, v: number): string {
  const path = join(work, `s${String(n)}`, `${node.replaceAll("/", "-")}-${String(v)}`);
  mkdirSync(path, { recursive: true });
  return path;
}

describe("[S2.tree.folders.generated] random sequences of folders on a tree space", () => {
  test(
    "each task opens where the model says, and the tree's invariants hold",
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
          fc.asyncProperty(
            fc.subarray(NODES),
            fc.array(step, { minLength: 3, maxLength: 16 }),
            async (elsewhere, steps) => {
              n += 1;
              const ids = new Map<string, string>();
              const refs = new Map<string, string>();
              const s = await world.space(`gen-${String(n)}`, (send) => {
                for (const p of PROJECTS) {
                  const above = parentOf(p);
                  const made = send("project.create", {
                    title: p.split("/").at(-1) ?? p,
                    ...(above === undefined ? {} : { under: ids.get(above) }),
                  });
                  ids.set(p, String((made["project"] as Json)["id"]));
                }
                for (const [t, under] of TASKS) {
                  const made = send("tasks.add", { tasks: [{ title: t, under: ids.get(under) }] });
                  const one = (made["tasks"] as Json[])[0] ?? {};
                  ids.set(t, String(one["id"]));
                  refs.set(t, String(one["ref"]));
                }
                for (const node of elsewhere) {
                  const command = refs.has(node) ? "task.folder_set" : "project.folder_set";
                  send(command, { node: ids.get(node), path: `~/work/${node}` }, "laptop");
                }
              });
              // The model: each node's folder here by its name, and where each task sits.
              const here = new Map<string, string>();
              const under = new Map<string, string>(TASKS.map(([t, p]) => [t, p]));
              const levels = (task: string): string[] => {
                const out: string[] = [];
                for (
                  let p: string | undefined = under.get(task);
                  p !== undefined;
                  p = parentOf(p)
                ) {
                  out.push(p);
                }
                return out;
              };
              try {
                // The first write is based on a read, as the page's is.
                await s.call("space.status", {});
                for (const one of steps) {
                  const key = (node: string) =>
                    refs.has(node) ? { task: refs.get(node) } : { project: ids.get(node) };
                  if (one.op === "set") {
                    const path = dir(n, one.node, one.v);
                    await s.call("folder.manage", {
                      action: "set",
                      ...key(one.node),
                      folder: path,
                      base: s.seen(),
                    });
                    here.set(one.node, `${one.node.replaceAll("/", "-")}-${String(one.v)}`);
                  } else if (one.op === "clear") {
                    await s.call("folder.manage", {
                      action: "clear",
                      ...key(one.node),
                      base: s.seen(),
                    });
                    here.delete(one.node);
                  } else {
                    const top = parentOf(one.to) === undefined;
                    await s.call("task.update", {
                      task: refs.get(one.task),
                      set: top ? { under: ids.get(one.to) } : { project: ids.get(one.to) },
                      base: s.seen(),
                    });
                    under.set(one.task, one.to);
                  }
                  expect(await s.problems()).toEqual([]);
                  for (const [t] of TASKS) {
                    const read = (
                      (await s.call("task.get", { task: refs.get(t) })) as {
                        task: { folder?: Json; other_folders?: Json[] };
                      }
                    ).task;
                    const chain = [t, ...levels(t)];
                    const nearest = chain.find((node) => here.has(node));
                    const stored = (node: string): unknown =>
                      expect.stringMatching(
                        new RegExp(String.raw`[\\/]${String(here.get(node))}$`, "u"),
                      );
                    const title = (node: string) => node.split("/").at(-1) ?? node;
                    const want =
                      nearest !== undefined
                        ? {
                            path: stored(nearest),
                            of: nearest === t ? "task" : "project",
                            ...(nearest === t ? {} : { level: title(nearest) }),
                          }
                        : chain.some((node) => (elsewhere as readonly string[]).includes(node))
                          ? { machine: "laptop" }
                          : undefined;
                    const at = `${t} after ${JSON.stringify(one)}`;
                    expect(read.folder, at).toEqual(want);
                    // The other levels here above it are hints, nearest first, at most three.
                    const hints = levels(t)
                      .filter((node) => here.has(node) && node !== nearest)
                      .slice(0, 3)
                      .map((node) => ({ path: stored(node), level: title(node) }));
                    expect(read.other_folders, at).toEqual(hints.length === 0 ? undefined : hints);
                  }
                }
              } finally {
                await s.close();
              }
            },
          ),
          { seed, numRuns: runs, endOnFailure: true },
        );
      }
    },
    LONG,
  );
});

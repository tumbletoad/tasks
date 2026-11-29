// Generated sequences of sources and links on a tree space, checked after every step against a
// model and the tree's invariants (tree-world.ts): sources filed on two projects and the space and
// moved between them, two pages moved, trashed and restored, links added and removed. A write is
// sometimes sent twice under one request ID, its second answer held to the first. After every step
// each node's read lists the sources that live on it, newest first, and its live links to what
// lives elsewhere, newest first, with where each lives; the trail of a task under the first project
// names that project's newest source and link and counts the rest.
//
// CI runs a fixed list of seeds (`SEEDS`). A failure prints its seed; FC_SEED runs one seed and
// FC_RUNS sets how many sequences it runs. Fixture text only.
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, onTestFailed, test } from "vitest";
import { AppError, PageReadResult, TaskGetResult } from "@ttasks/contracts";
import { AGENT, treeWorld, USER, type Json, type TreeWorld } from "./tree-world.ts";

const LONG = 3_600_000;
let world: TreeWorld;
beforeAll(async () => {
  world = await treeWorld("tree-links-prop");
}, 120_000);
afterAll(async () => {
  await world.close();
}, 120_000);

const SEEDS = [4096, 2718, 31415];

/** The nodes that hold sources and links: two projects and the space. */
const NODES = 3;
const node = fc.integer({ min: 0, max: NODES - 1 });
const slot = fc.integer({ min: 0, max: 15 });

type Step =
  | { op: "file"; on: number }
  | { op: "move"; s: number; to: number }
  | { op: "link"; on: number; t: number; remove: boolean }
  | { op: "page"; p: number; to: number }
  | { op: "trash"; p: number; back: boolean };

const step: fc.Arbitrary<{ step: Step; retry: boolean; agent: boolean }> = fc.record({
  step: fc.oneof(
    { weight: 3, arbitrary: fc.record({ op: fc.constant("file" as const), on: node }) },
    { weight: 2, arbitrary: fc.record({ op: fc.constant("move" as const), s: slot, to: node }) },
    {
      weight: 4,
      arbitrary: fc.record({
        op: fc.constant("link" as const),
        on: node,
        t: slot,
        remove: fc.boolean(),
      }),
    },
    { weight: 1, arbitrary: fc.record({ op: fc.constant("page" as const), p: slot, to: node }) },
    {
      weight: 1,
      arbitrary: fc.record({ op: fc.constant("trash" as const), p: slot, back: fc.boolean() }),
    },
  ),
  retry: fc.boolean(),
  agent: fc.boolean(),
});

/** A page or a source, where it lives, and whether it is shown. */
interface Known {
  ref: string;
  title: string;
  source: boolean;
  home: number;
  live: boolean;
  made: number;
}

/** A link from a node to a page or a source, live or removed, and when it was first made. */
interface Linked {
  live: boolean;
  made: number;
}

describe("[S2.tree.links.generated] random sequences of sources and links on a tree space", () => {
  test(
    "each sequence keeps the model's sources and links and the tree's invariants",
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
            const id: string[] = [];
            let task = "";
            const s = await world.space(`gen-${String(n)}`, false, (send) => {
              for (const title of ["Alpha", "Beta"]) {
                id.push(String((send("project.create", { title })["project"] as Json)["id"]));
              }
              const made = send("tasks.add", { tasks: [{ title: "Sort it", under: id[0] }] });
              task = String(((made["tasks"] as Json[])[0] ?? {})["ref"]);
            });
            id.push("space");
            let k = 0;
            const write = async (input: Json, retry: boolean, who = USER) => {
              k += 1;
              const request_id = `fixture-gen-${String(n).padStart(5, "0")}-${String(k).padStart(4, "0")}`;
              const send = () =>
                s.call("page.write", { why: "fixture", ...input, request_id }, who);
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
            const read = async (target: string) => {
              const view = PageReadResult.parse(await s.call("page.read", { target }));
              if (view.view !== "node") throw new Error("not a node");
              return view;
            };
            const names = ["Alpha", "Beta", (await read("space")).title];
            const known: Known[] = [];
            for (const [p, title] of ["Plan", "Notes"].entries()) {
              const made = await write(
                { action: "create", on: id[p], title, brief: title, body: title },
                false,
              );
              known.push({
                ref: String((made as Json)["target"]),
                title,
                source: false,
                home: p,
                live: true,
                made: k,
              });
            }
            const links = new Map<string, Linked>();
            const keyOf = (on: number, t: Known) => `${String(on)}|${t.ref}`;
            const pages = () => known.filter((t) => !t.source);
            const sources = () => known.filter((t) => t.source);
            try {
              for (const { step: one, retry, agent } of steps) {
                const at = JSON.stringify(one);
                const who = agent ? AGENT : USER;
                switch (one.op) {
                  case "file": {
                    const title = `Source ${String(k + 1)}`;
                    const said = await write(
                      { action: "create", on: id[one.on], source: { kind: "doc", title } },
                      retry,
                      who,
                    );
                    expect(said, at).toMatchObject({ result: "created", on: names[one.on] });
                    const made = {
                      ref: String((said as Json)["target"]),
                      title,
                      source: true,
                      home: one.on,
                      live: true,
                      made: k,
                    };
                    known.push(made);
                    links.set(keyOf(one.on, made), { live: true, made: k });
                    break;
                  }
                  case "move": {
                    const all = sources();
                    const t = all[one.s % Math.max(1, all.length)];
                    if (t === undefined) break;
                    const said = await write(
                      { action: "move", target: t.ref, to: id[one.to] },
                      retry,
                      who,
                    );
                    expect(said, at).toMatchObject({
                      result: t.home === one.to ? "no_change" : "moved",
                      target: t.ref,
                      on: names[one.to],
                    });
                    if (t.home !== one.to) {
                      // A project or the space it was filed on lets go of it.
                      const held = links.get(keyOf(t.home, t));
                      if (held !== undefined) held.live = false;
                      t.home = one.to;
                    }
                    break;
                  }
                  case "link": {
                    const t = known[one.t % known.length];
                    if (t === undefined) break;
                    const said = await write(
                      { action: one.remove ? "unlink" : "link", on: id[one.on], target: t.ref },
                      retry,
                      who,
                    );
                    const link = links.get(keyOf(one.on, t));
                    // A page in the Trash takes no new link; one there already can be removed.
                    if (one.remove ? link === undefined : !t.live) {
                      expect(said, at).toBeInstanceOf(AppError);
                      break;
                    }
                    const changes = link?.live !== !one.remove;
                    expect(said, at).toMatchObject({
                      result: !changes ? "no_change" : one.remove ? "unlinked" : "linked",
                      target: t.ref,
                      on: names[t.home],
                    });
                    if (link === undefined) links.set(keyOf(one.on, t), { live: true, made: k });
                    else link.live = !one.remove;
                    break;
                  }
                  case "page": {
                    const t = pages()[one.p % 2];
                    if (t === undefined) break;
                    const said = await write(
                      { action: "move", target: t.ref, to: id[one.to] },
                      retry,
                      who,
                    );
                    if (!t.live) {
                      expect(said, at).toBeInstanceOf(AppError);
                      break;
                    }
                    expect(said, at).toMatchObject({ target: t.ref, on: names[one.to] });
                    t.home = one.to;
                    break;
                  }
                  case "trash": {
                    const t = pages()[one.p % 2];
                    if (t === undefined) break;
                    const said = await write(
                      { action: one.back ? "restore" : "trash", target: t.ref },
                      retry,
                      who,
                    );
                    // A page in the Trash is named only to bring it back.
                    if (!t.live && !one.back) {
                      expect(said, at).toBeInstanceOf(AppError);
                      break;
                    }
                    expect(said, at).toMatchObject({
                      result: t.live === one.back ? "no_change" : one.back ? "restored" : "trashed",
                      target: t.ref,
                    });
                    t.live = one.back;
                    break;
                  }
                }
                expect(await s.problems(), at).toEqual([]);
                const expected = (on: number) => {
                  const here = sources()
                    .filter((t) => t.home === on)
                    .sort((a, b) => b.made - a.made)
                    .map((t) => t.ref);
                  const out = known
                    .flatMap((t) => {
                      const link = links.get(keyOf(on, t));
                      return link?.live === true && t.live && t.home !== on
                        ? [{ t, made: link.made }]
                        : [];
                    })
                    .sort((a, b) => b.made - a.made)
                    .map(({ t }) => [t.ref, names[t.home]]);
                  return { here, out };
                };
                for (let on = 0; on < NODES; on += 1) {
                  const view = await read(id[on] ?? "");
                  const { here, out } = expected(on);
                  const where = `${names[on] ?? ""} after ${at}`;
                  expect(
                    (view.sources ?? []).map((x) => x.ref),
                    where,
                  ).toEqual(here);
                  expect(
                    (view.links ?? []).map((x) => [x.ref, x.on]),
                    where,
                  ).toEqual(out);
                }
                const got = TaskGetResult.parse(await s.call("task.get", { task }, AGENT));
                if (got.view !== "digest") throw new Error("not a digest");
                const level = got.trail?.find((l) => l.id === id[0]);
                const { here, out } = expected(0);
                expect(
                  (level?.sources ?? []).map((x) => x.ref),
                  at,
                ).toEqual(here.slice(0, 1));
                expect(level?.sources_more ?? 0, at).toBe(Math.max(0, here.length - 1));
                expect(
                  (level?.links ?? []).map((x) => x.ref),
                  at,
                ).toEqual(out.slice(0, 1).map(([ref]) => ref));
                expect(level?.links_more ?? 0, at).toBe(Math.max(0, out.length - 1));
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

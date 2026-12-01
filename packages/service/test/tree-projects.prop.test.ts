// Generated sequences of organize and the task calls around it on a space on the new storage,
// checked against a model of the tree and the tree's invariants after every step (tree-world.ts).
// Only a tree has projects at any depth, so there is no second backend to replay against: the
// model says where each project and task is, what each list holds, and which moves must be refused
// (into itself or below itself, or beside a project of its name). A write is sometimes sent twice
// under one request ID, its second answer held to the first, and sometimes from a stale base, which
// may be a conflict and then changes nothing.
//
// CI runs a fixed list of seeds (`SEEDS`). A failure prints its seed; FC_SEED runs one seed and
// FC_RUNS sets how many sequences it runs. Fixture text only.
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, onTestFailed, test } from "vitest";
import { AppError, findEntry } from "@ttasks/contracts";
import { freeSlug } from "@ttasks/storage";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

const LONG = 3_600_000;
let world: TreeWorld;
beforeAll(async () => {
  world = await treeWorld("tree-projects-prop");
}, 120_000);
afterAll(async () => {
  await world.close();
}, 120_000);

/** The seeds CI runs, the same every run; FC_SEED runs one of its own. */
const SEEDS = [314159, 2718, 16180];

const SLOTS = 6;
const TASK_SLOTS = 4;

type Step =
  | { op: "create"; under: number | null; name: string; above: boolean; agent: boolean }
  | { op: "rename"; p: number; name: string }
  | { op: "move"; p: number; to: number | null }
  | { op: "archive" | "unarchive"; p: number }
  | { op: "add"; p: number; title: string }
  | { op: "finish"; t: number }
  | { op: "list"; archived: boolean }
  | { op: "search"; p: number };

/** How a write is sent: from the latest read or a stale one, once or twice. */
interface Sent {
  readonly stale: boolean;
  readonly retry: boolean;
}

const name = fc.constantFrom("Home", "Kitchen", "Garden", "Shed", "Essays", "home");
const slot = fc.integer({ min: 0, max: SLOTS - 1 });
const sent = fc.record({ stale: fc.boolean(), retry: fc.boolean() });
const step: fc.Arbitrary<{ step: Step; sent: Sent }> = fc.record({
  step: fc.oneof(
    {
      weight: 4,
      arbitrary: fc.record({
        op: fc.constant("create" as const),
        under: fc.option(slot, { nil: null }),
        name,
        above: fc.boolean(),
        agent: fc.boolean(),
      }),
    },
    fc.record({ op: fc.constant("rename" as const), p: slot, name }),
    {
      weight: 3,
      arbitrary: fc.record({
        op: fc.constant("move" as const),
        p: slot,
        to: fc.option(slot, { nil: null }),
      }),
    },
    fc.record({ op: fc.constantFrom("archive" as const, "unarchive" as const), p: slot }),
    {
      weight: 2,
      arbitrary: fc.record({
        op: fc.constant("add" as const),
        p: slot,
        title: fc.constantFrom("Fix the gate", "Call the bank"),
      }),
    },
    fc.record({
      op: fc.constant("finish" as const),
      t: fc.integer({ min: 0, max: TASK_SLOTS - 1 }),
    }),
    fc.record({ op: fc.constant("list" as const), archived: fc.boolean() }),
    fc.record({ op: fc.constant("search" as const), p: slot }),
  ),
  sent,
});

interface Project {
  parent: string;
  title: string;
  slug: string;
  archived: boolean;
}

/** The tree as the model has it, from what each answer said. */
class Model {
  readonly projects = new Map<string, Project>();
  /** Made in order: a step's slot names the made project at that index, wrapping around. */
  readonly made: string[] = [];
  readonly tasks: { ref: string; under: string; open: boolean }[] = [];
  readonly space: string;
  constructor(space: string) {
    this.space = space;
  }

  at(slot: number): string | undefined {
    return this.made.length === 0 ? undefined : this.made[slot % this.made.length];
  }
  /** `id` and every project above it, nearest first. */
  above(id: string): string[] {
    const out: string[] = [];
    for (let at: string | undefined = id; at !== undefined && at !== this.space;) {
      out.push(at);
      at = this.projects.get(at)?.parent;
    }
    return out;
  }
  path(id: string): string {
    return this.above(id)
      .reverse()
      .map((p) => this.projects.get(p)?.title)
      .join("/");
  }
  children(parent: string): string[] {
    return [...this.projects].filter(([, p]) => p.parent === parent).map(([id]) => id);
  }
  /** Whether a project named `title` with `slug` is among `parent`'s, as the tree compares them. */
  sameName(parent: string, title: string, slug: string, but?: string): boolean {
    return this.children(parent).some((id) => {
      const p = this.projects.get(id);
      return id !== but && (p?.slug === slug || p?.title.toLowerCase() === title.toLowerCase());
    });
  }
  open(id: string): number {
    return this.tasks.filter((t) => t.open && this.above(t.under).includes(id)).length;
  }
}

/** Every page of a list, each held to the contract. */
async function listAll(s: Space, archived: boolean): Promise<Json[]> {
  const rows: Json[] = [];
  let cursor: unknown;
  do {
    const page = await s.call("group.manage", {
      action: "list",
      ...(archived ? { archived: true } : {}),
      ...(typeof cursor === "string" ? { cursor } : {}),
    });
    expect(findEntry("group.manage")?.output.safeParse(page).error).toBeUndefined();
    rows.push(...(page["projects"] as Json[]));
    cursor = page["cursor"];
  } while (cursor !== undefined);
  return rows;
}

/** A write's input for the step, or a read's, with what the model expects of it. */
async function run(s: Space, m: Model, step: Step, how: Sent, bases: string[]): Promise<void> {
  const base = how.stale ? bases[Math.floor(bases.length / 2)] : s.seen();
  const write = async (input: Json, who = USER): Promise<Json | AppError> => {
    const request_id = `fixture-gen-${String(bases.length).padStart(4, "0")}-${String(Math.random()).slice(2, 12)}`;
    const send = () =>
      s.call(
        "group.manage",
        { ...input, request_id, ...(input["action"] === "create" ? {} : { base }) },
        who,
      );
    let first: Json;
    try {
      first = await send();
    } catch (error) {
      if (error instanceof AppError) return error;
      throw error;
    }
    expect(findEntry("group.manage")?.output.safeParse(first).error).toBeUndefined();
    if (how.retry && first["result"] !== "no_change") {
      const again = await send();
      expect(again["as_of"]).toBe(first["as_of"]);
      expect(again["result"]).toBe(first["result"]);
      expect((again["project"] as Json)["id"]).toBe((first["project"] as Json)["id"]);
    }
    return first;
  };
  /** A conflict is an answer a stale base may get; it changes nothing. */
  const conflict = (said: Json | AppError) =>
    how.stale && said instanceof AppError && said.code === "conflict";

  switch (step.op) {
    case "create": {
      const under = step.under === null ? undefined : m.at(step.under);
      const parent = under ?? m.space;
      const names = step.above ? ["Middle", step.name] : [step.name];
      const path = [...(under === undefined ? [] : [under]), ...names].join("/");
      const said = await write({ action: "create", path }, step.agent ? AGENT : USER);
      const found = (at: string, title: string) =>
        m.children(at).filter((id) => {
          const p = m.projects.get(id);
          return p?.title.toLowerCase() === title.toLowerCase() || p?.slug === title.toLowerCase();
        });
      if (said instanceof AppError) {
        // Two of the same name where it looks: only a rename can make them.
        expect(said.code, said.message).toBe("ambiguous");
        return;
      }
      const id = String((said["project"] as Json)["id"]);
      if (said["result"] === "no_change") {
        const middle = step.above ? found(parent, "Middle") : [parent];
        expect(middle.flatMap((at) => found(at, step.name))).toContain(id);
        return;
      }
      expect(said["result"]).toBe("created");
      let at = parent;
      for (const title of names) {
        const existing = found(at, title)[0];
        if (existing !== undefined && title !== names.at(-1)) {
          at = existing;
          continue;
        }
        const path = at === m.space ? title : `${m.path(at)}/${title}`;
        const row = (await listAll(s, true)).find((r) =>
          title === names.at(-1)
            ? r["id"] === id
            : r["path"] === path && !m.projects.has(String(r["id"])),
        );
        const made = String(row?.["id"]);
        // The slug the writer gives a new project: its title's, free among its siblings.
        const held = new Set(m.children(at).map((c) => m.projects.get(c)?.slug));
        const slug = freeSlug(title, "project", (x) => held.has(x));
        m.projects.set(made, { parent: at, title, slug, archived: false });
        m.made.push(made);
        at = made;
      }
      return;
    }
    case "rename": {
      const id = m.at(step.p);
      if (id === undefined) return;
      const said = await write({ action: "rename", path: id, to: step.name });
      if (conflict(said)) return;
      expect(said).not.toBeInstanceOf(AppError);
      const p = m.projects.get(id);
      if (p !== undefined) p.title = step.name;
      return;
    }
    case "move": {
      const id = m.at(step.p);
      if (id === undefined) return;
      const to = step.to === null ? undefined : m.at(step.to);
      const target = to ?? m.space;
      const p = m.projects.get(id);
      if (p === undefined) return;
      const said = await write({ action: "move", path: id, to: to ?? "space" });
      if (conflict(said)) return;
      if (to !== undefined && m.above(to).includes(id)) {
        expect(said).toBeInstanceOf(AppError);
        expect((said as AppError).message).toBe(
          "A project cannot go inside itself or a project in it",
        );
        return;
      }
      if (p.parent !== target && m.sameName(target, p.title, p.slug, id)) {
        expect((said as AppError).message).toBe("A project there has this name already");
        return;
      }
      expect(said).not.toBeInstanceOf(AppError);
      expect((said as Json)["result"]).toBe(p.parent === target ? "no_change" : "moved");
      p.parent = target;
      return;
    }
    case "archive":
    case "unarchive": {
      const id = m.at(step.p);
      if (id === undefined) return;
      const said = await write({ action: step.op, path: id });
      if (conflict(said)) return;
      expect(said).not.toBeInstanceOf(AppError);
      const p = m.projects.get(id);
      if (p !== undefined) p.archived = step.op === "archive";
      return;
    }
    case "add": {
      const id = m.at(step.p);
      if (id === undefined) return;
      const added = (await s.call("task.add", {
        tasks: [{ title: step.title, under: id }],
      })) as { tasks: { ref: string }[] };
      m.tasks.push({ ref: added.tasks[0]?.ref ?? "", under: id, open: true });
      return;
    }
    case "finish": {
      const task = m.tasks[step.t % Math.max(1, m.tasks.length)];
      if (task === undefined || !task.open) return;
      await s.call("task.finish", { task: task.ref, base: s.seen() });
      task.open = false;
      return;
    }
    case "list":
      return;
    case "search": {
      const id = m.at(step.p);
      if (id === undefined) return;
      const found = (await s.call("task.search", { q: `project:${id}` })) as {
        rows: { ref?: string }[];
      };
      const want = m.tasks.filter((t) => t.open && m.above(t.under).includes(id)).map((t) => t.ref);
      expect(found.rows.map((r) => r.ref).sort()).toEqual(want.sort());
    }
  }
}

/**
 * The list against the model: every project at its path, an archived one only when asked or when
 * a project that is not archived is under it.
 */
async function compare(s: Space, m: Model): Promise<void> {
  for (const archived of [false, true]) {
    const rows = await listAll(s, archived);
    const ids = [...m.projects.keys()];
    const shown = (id: string) =>
      archived || ids.some((d) => m.above(d).includes(id) && m.projects.get(d)?.archived !== true);
    const want = ids.filter(shown);
    expect(rows.map((r) => r["id"]).sort()).toEqual(want.sort());
    for (const r of rows) {
      const id = String(r["id"]);
      expect(r["path"]).toBe(m.path(id));
      expect(r["active"]).toBe(m.open(id));
    }
  }
}

describe("[S2.tree.projects.generated] random sequences of organize on a tree space", () => {
  test(
    "each sequence keeps the model's tree and the tree's invariants",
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
          fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 18 }), async (steps) => {
            n += 1;
            const s = await world.space(`gen-${String(n)}`);
            try {
              const m = new Model(s.id);
              const bases: string[] = [];
              for (const { step: one, sent: how } of steps) {
                const seen = s.seen();
                if (seen !== undefined) bases.push(seen);
                await run(s, m, one, how, bases);
                expect(await s.problems()).toEqual([]);
                await compare(s, m);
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

// The Mira sample on a tree space: the requests the sample's generator sends (mira.ts), sent again
// through the tree's own writer at the instants they were committed, so both samples hold the same
// people, projects, tasks and words. What only today's storage has is left out: a place, an
// alias, learnings on a finish, and two preference rows no space keeps any more. The IDs the
// tree's writer makes itself are its own. Fixture text only.
//
// The generator writes today's sample as it draws it, so the requests are taken from a sample
// made in a folder of its own. When today's storage goes, the generator sends them here alone.
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  createSpace,
  isSearchObject,
  openSpace,
  TreeSpaceWriter,
  type Credential,
  type Id,
  type Operation,
} from "@ttasks/storage";
import {
  checkedDriver,
  MIRA,
  seedMira,
  type MiraJournal,
  type MiraOptions,
  type SeededSpace,
} from "./mira.ts";
import { Rng } from "./rng.ts";

/**
 * The sample's requests for `options`, from the sample on today's storage in a folder of its own
 * beside where the tree sample goes, removed before this returns.
 */
async function journalOf(
  spacesRoot: string,
  options: Omit<MiraOptions, "steps" | "journal">,
): Promise<{ journal: MiraJournal; machine: Id<"m"> }> {
  const scratch = mkdtempSync(join(spacesRoot, "mira-journal-"));
  try {
    const journal: MiraJournal = { human: undefined, agents: [], steps: [] };
    const seeded = await seedMira(scratch, { ...options, journal });
    return { journal, machine: seeded.machine };
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

/**
 * One of today's operations as a tree space takes it, or none: a place is today's storage's, a
 * launch or a run names none, and a finish is the task done and then wrapped up with its outcome.
 */
function onTree(op: Operation): Operation[] {
  if (op.kind === "place.set" || op.kind === "place.clear") return [];
  if (op.kind === "launch.create" || op.kind === "run.create") return [{ ...op, place: null }];
  if (op.kind === "task.complete" && op.outcome !== undefined) {
    const { outcome, ...done } = op;
    return [done, { kind: "task.wrap_up", task: op.task, outcome }];
  }
  if (op.kind === "task.wrap_up") {
    return op.outcome === undefined
      ? []
      : [{ kind: "task.wrap_up", task: op.task, outcome: op.outcome }];
  }
  return [op];
}

/**
 * Builds the Mira sample as a tree space at `<spacesRoot>/mira`. The folder must not exist yet.
 * Returns the folder and the rows per table.
 */
export async function seedTreeMira(
  spacesRoot: string,
  options: Omit<MiraOptions, "steps" | "journal"> = {},
): Promise<SeededSpace> {
  const { journal, machine } = await journalOf(spacesRoot, options);
  const rng = new Rng(`mira-tree:${options.seed ?? "mira"}`);
  const start = Date.UTC(2026, 10, 2, 8, 0, 0);
  const driver = await checkedDriver();
  const version = options.appVersion === undefined ? {} : { appVersion: options.appVersion };
  const created = createSpace(driver, join(spacesRoot, MIRA.slug), {
    name: MIRA.name,
    ownerLabel: MIRA.owner,
    refPrefix: MIRA.refPrefix,
    machineId: machine,
    now: () => start,
    random: (bytes) => {
      rng.fill(bytes);
    },
    tree: true,
    ...version,
  });
  const { conn } = openSpace(driver, created.folder, { role: "writer", ...version });
  // Each request is committed at the instant the sample's own was.
  let now = start;
  const writer = new TreeSpaceWriter(
    conn,
    { id: machine, name: MIRA.machine.name, os: options.os ?? MIRA.machine.os },
    () => now,
  );
  try {
    writer.registerMachine();
    // Who sent each request: the space's person, or the agent of the same label.
    const actors = new Map<string, Id<"ac">>();
    if (journal.human !== undefined) actors.set(journal.human, created.actors.human);
    for (const agent of journal.agents) {
      const id = writer.actor("agent", agent.label);
      // An agent's instance is a bookkeeping column, as on today's storage.
      conn
        .prepare("UPDATE actors SET instance_id = $instance WHERE id = $id")
        .run({ instance: agent.instance, id });
      actors.set(agent.id, id);
    }
    /** The launches and runs the sample made, by the IDs its own requests name them with. */
    const made = new Map<string, string>();
    const here = (id: string): string => made.get(id) ?? id;
    const taskVersion = (task: string): number =>
      Number(
        conn
          .prepare(
            "SELECT max(n.version, t.version) AS v FROM tasks t JOIN nodes n ON n.id = t.id " +
              "WHERE t.id = $id",
          )
          .get({ id: task })?.["v"],
      );
    /** A launch or a run named, and decided on, as the tree holds it. */
    const named = (op: Operation): Operation => {
      if (op.kind === "launch.create") return { ...op, task_version: taskVersion(op.task) };
      if (op.kind === "launch.transition") return { ...op, launch: here(op.launch) as Id<"la"> };
      if (op.kind === "run.transition") {
        const run = here(op.run) as Id<"ru">;
        return { ...op, run, expect_version: writer.run(run)?.version ?? 0 };
      }
      return op;
    };

    /** The as_of of the last answer: what the next request with a base saw. */
    let seen: string | undefined;
    for (const [n, step] of journal.steps.entries()) {
      const ops = step.ops.flatMap(onTree).map(named);
      if (ops.length === 0) continue;
      now = step.at ?? now;
      const principal = actors.get(step.actor.principal_id);
      if (principal === undefined) throw new Error("a sample request of an unknown actor");
      const actor: Credential = { ...step.actor, principal_id: principal };
      const result = writer.submit({
        space_id: created.space.spaceId,
        request_id: `mira-tree-${String(n).padStart(8, "0")}`,
        actor,
        ops,
        ...(step.base && seen !== undefined ? { base: seen } : {}),
      });
      // A random patch can set the values a task already has: then nothing changes.
      if (result.status !== "applied" && result.status !== "unchanged") {
        throw new Error(`a sample request was ${result.status}: ${result.error?.code ?? ""}`);
      }
      seen = result.as_of;
      if (step.made !== undefined) made.set(step.made, String(result.results[0]?.id));
    }

    const counts: Record<string, number> = {};
    for (const { name } of conn
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all<{ name: string }>()) {
      // The search index is derived: its rows are not the sample's.
      if (isSearchObject(name, name)) continue;
      counts[name] = Number(conn.prepare(`SELECT count(*) AS n FROM ${name}`).get()?.["n"]);
    }
    return { folder: created.folder, machine, counts };
  } finally {
    writer.close();
  }
}

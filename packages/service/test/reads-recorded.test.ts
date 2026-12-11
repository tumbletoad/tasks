// What the page and an agent read of a space, held to a transcript the repository keeps: the Mira
// sample with what a person and agents add through the service, by pinned clocks, and then each
// reader as its caller reads it. The opening snapshot a page gets when it connects, a feed batch
// filtered by what its reader may see and a reconnect read in pages, Completed in pages across
// tied finish times, Recent at its limit, the instance Open picks for a task, an agent routine's
// claims, a search over tasks, routines and projects with each filter it offers, and the task rows
// a list shows. TTASKS_RECORD=1 writes the transcript again. Fixture text only.
import { mkdirSync } from "node:fs";
import { CheckedDriver, DEFAULT_DRIVER, loadDriver, openSpace } from "@ttasks/storage";
import { claimSpace } from "../../storage/src/restore/claim.ts";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AppError } from "@ttasks/contracts";
import type { Instance } from "@ttasks/launch";
import { seedMira } from "@ttasks/sample";
import { AGENT_CHANGE_TASKS, readBatch, readSnapshot } from "../src/http/feed.ts";
import { UiLaunches } from "../src/http/launches.ts";
import { opCall, type OpsHost, type ServedSpace } from "../src/ops/index.ts";
import type { FeedHere } from "../src/ops/task-rows.ts";
import type { RunAgents } from "../src/runs/agent.ts";
import { claimRoutines } from "../src/runs/routines.ts";
import { runView } from "../src/runs/verbs.ts";
import { heldSessions } from "../src/monitor/index.ts";
import { pageFolderVerbs } from "../src/hub/page-folders.ts";
import { renderResult } from "../src/mcp/render.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { instanceToml } from "./harness.ts";
import { classSession } from "./ops-helpers.ts";
import {
  foldersUnder,
  newSpace,
  play,
  REPLAY_INSTANCES,
  seeded,
  USER,
  worldSteps,
  type Outside,
  type Step,
} from "./replay-helpers.ts";
import { Normaliser, Transcript } from "../../testkit/src/transcript.ts";

const LONG = 600_000;
let w: ContractWorld & { root: string };
let outside: Outside;

/** The clock every writer and call decides by: 2 December 2026 at 10:00 UTC, then pinned per step. */
const clock = new SharedArrayBuffer(8);
const now = new Float64Array(clock);
const START = Date.parse("2026-12-02T10:00:00Z");
let pinned: OpsHost;
const HOME = (): string => join(w.root, "home");

/** A second instance on the machine, so a task can be opened in another agent. */
const CODEX = instanceToml({
  id: "codex-work",
  target: "codex-cli",
  label: "Codex · work",
  exec: process.execPath,
});

beforeAll(async () => {
  now[0] = START;
  w = await contractWorld("reads", { instances: REPLAY_INSTANCES + CODEX, clock });
  // The person's home is one of the world's own, so a folder under `~` is the same on every
  // machine, and none is looked for or made in the home of the account that runs the test.
  pinned = {
    ...w.service.ops,
    home: HOME(),
    now: () => now[0] ?? START,
    timeZone: () => "UTC",
  };
  mkdirSync(join(HOME(), "work", "lumen", "portal"), { recursive: true });
  outside = worldSteps(w);
  foldersUnder(join(w.root, "work", "replay"));
}, LONG);
afterAll(async () => {
  await w.close();
}, LONG);

const ticket = (key: string) => ({
  key: `fixture:${key}`,
  kind: "ticket",
  title: "Fixture ticket",
});

/** 25 drafts of one agent's capture. */
const batch = (k: number): Step => ({
  op: "task.add",
  input: {
    tasks: Array.from({ length: 25 }, (_, i) => ({ title: `Crate ${String(k)}-${String(i)}` })),
  },
});

/**
 * What the person and the agents add to the sample. The three finishes come at one instant, so
 * Completed meets a tie across its pages' edges; every other step a minute after the one before.
 */
const STEPS: readonly Step[] = [
  // A task with several sources, a log entry and a note: the counts and texts its row carries.
  {
    op: "task.add",
    input: {
      tasks: [
        {
          title: "Order the tiles",
          sources: [ticket("tiles-1"), ticket("tiles-2"), ticket("tiles-3")],
          log: "Asked for a quote",
        },
      ],
    },
    as: "t0",
    user: true,
  },
  { op: "entry.add", input: { task: "{t0}", kind: "note", text: "Grey, not white" }, user: true },
  { op: "entry.add", input: { task: "{t0}", kind: "progress", text: "The quote came in" } },
  { op: "task.update", input: { task: "{t0}", set: { priority: 2, effort: "S" } }, base: true },
  // A project with no task in it, and a project with one.
  { op: "group.manage", input: { action: "create", path: "Attic/Boxes" }, user: true },
  {
    op: "task.add",
    input: { tasks: [{ title: "Label the boxes", under: "Attic/Boxes" }] },
    as: "t1",
    user: true,
  },
  // A person's routine, paused, and an agent's routine that is on.
  {
    op: "routine.manage",
    input: { action: "make", title: "Water the ferns", rule: "FREQ=DAILY", tz: "UTC" },
    as: "r0",
    user: true,
  },
  { op: "routine.manage", input: { action: "pause", routine: "{r0}" }, user: true, base: true },
  {
    op: "routine.manage",
    input: {
      action: "make",
      title: "Check the backups",
      rule: "FREQ=DAILY",
      tz: "UTC",
      agent: "claude-work",
      words: "Check that last night's backup finished.",
    },
    as: "r1",
    user: true,
  },
  // Three tasks finished at one instant.
  { op: "task.add", input: { tasks: [{ title: "Sand the door" }] }, as: "f0", user: true },
  { op: "task.add", input: { tasks: [{ title: "Oil the hinge" }] }, as: "f1", user: true },
  { op: "task.add", input: { tasks: [{ title: "Hang the door" }] }, as: "f2", user: true },
  { op: "task.finish", input: { task: "{f0}", outcome: "Sanded" }, user: true, base: true },
  { op: "task.finish", input: { task: "{f1}", outcome: "Oiled" }, user: true, base: true },
  { op: "task.finish", input: { task: "{f2}", outcome: "Hung" }, user: true, base: true },
  // Open in one agent, then in another.
  { op: "launch.open", input: { task: "{t0}", instance: "claude-work" }, user: true },
  { op: "launch.open", input: { task: "{t1}", instance: "codex-work" }, user: true },
  // Agents change more tasks than Recent lists: with the first task, which an agent logged on, one
  // more, so the limit falls at a commit's edge.
  batch(0),
  batch(1),
  batch(2),
  batch(3),
];

/** The steps whose finish comes at the instant of the first of them. */
const TIED = new Set(STEPS.flatMap((step, i) => (step.op === "task.finish" ? [i] : [])).slice(1));
const timeOf = (i: number): number => {
  let at = START;
  for (let k = 0; k <= i; k += 1) if (!TIED.has(k)) at += 60_000;
  return at;
};

/** The queries a search takes on a tree: words, a phrase, each filter, a sort, and its scopes. */
const QUERIES: readonly Record<string, unknown>[] = [
  { q: "tiles" },
  { q: '"the door"', scope: "all" },
  { q: "ferns" },
  { q: "backups" },
  { q: "Boxes" },
  ...[
    "status:open",
    "effort:S",
    "project:Attic",
    "project:Boxes",
    "project:Attic",
    "p:2",
    "p<=2",
    "due<2027-01-01",
    "created>2026-12-01",
    "updated>2026-12-01",
    "is:new",
    "is:focus",
    "is:overdue",
    "is:unwrapped",
    "is:bound",
    "has:folder",
    "has:sources",
    "has:notes",
    "has:questions",
    "source:fixture:tiles-1",
    "by:agent",
    "on:this-computer",
    "sort:-effort",
    "sort:effort",
  ].map((q) => ({ q })),
  { q: "completed>2026-12-01", scope: "finished" },
  { q: "is:completed", scope: "finished" },
  { q: "is:archived", scope: "all" },
];

describe("[S2.replay.reads] what the page and an agent read of a space, held to their transcript", () => {
  test(
    "the opening snapshot, a filtered batch and a reconnect in pages, Completed in pages, Recent at its limit, Open's instance, a routine's claims, a search with each filter, and the task rows",
    async () => {
      const transcript = new Transcript(
        join(
          process.env["TTASKS_TRANSCRIPTS"] ?? join(import.meta.dirname, "transcripts", "replay"),
          "reads.jsonl",
        ),
        true,
      );
      // The sample's folders are under its person's home, `~/work`, written with that machine's
      // separator: named, so the recording reads the same on every OS.
      const named = new Normaliser({ root: w.root, work: join("~", "work") }, ["sent"]);
      // A search's cursor is a token of the service's own, drawn anew each run.
      const record = (read: string, value: unknown): void => {
        transcript.add(
          named.value({
            read,
            value: JSON.parse(
              JSON.stringify(value, (key, v: unknown) =>
                key === "cursor" && typeof v === "string" && v.startsWith("c_") ? "<cursor>" : v,
              ),
            ) as unknown,
          }),
        );
      };

      // The Mira sample, made for this machine and opened by the service.
      now[0] = START;
      const os =
        process.platform === "win32"
          ? "windows"
          : process.platform === "darwin"
            ? "macos"
            : "linux";
      mkdirSync(join(w.root, "mira"), { recursive: true });
      const seeded = await seedMira(join(w.root, "mira"), {
        machine: { id: w.service.ops.machine.id as `m_${string}`, os },
      });
      const person = await classSession(w.home, w.path, "cli-interactive");
      let id: string;
      try {
        const opened = (await person.call("space/open", { path: seeded.folder })) as {
          space: { id: string };
        };
        id = opened.space.id;
      } finally {
        person.close();
      }
      const space = { id, folder: seeded.folder, close: () => Promise.resolve() };
      const served = (): ServedSpace => {
        const found = w.service.ops.spaces().find((s) => s.id === id && s.reader !== undefined);
        if (found === undefined) throw new Error("The space is not served");
        return found;
      };
      const reader = () => {
        const found = served().reader;
        if (found === undefined) throw new Error("The space has no reader");
        return found;
      };
      const call = (op: string, input: Record<string, unknown>): Promise<unknown> =>
        opCall(pinned, USER, { op, input, space: id }).catch((error: unknown) => {
          if (error instanceof AppError) return { error: error.toBody() };
          throw error;
        });
      const here: FeedHere = {
        machine: w.service.ops.machine.id,
        home: HOME(),
        platform: process.platform,
      };

      const played = await play(w, space, STEPS, outside, {
        ops: pinned,
        beforeStep: (i) => {
          now[0] = timeOf(i);
        },
        // A click's launch is dispatched after its answer: the next step waits for it, so the
        // dispatch's commits come at the click's instant on every machine.
        afterStep: async (step) => {
          if (step.op !== "launch.open") return;
          await w.recovered(id);
          for (;;) {
            const newest = await reader().get(
              "SELECT state FROM main.launches ORDER BY created_seq DESC LIMIT 1",
            );
            if (newest?.["state"] !== "prepared" && newest?.["state"] !== "dispatching") break;
            await new Promise((settle) => setTimeout(settle, 10));
          }
        },
      });
      for (const [i, { step, answer }] of played.entries()) {
        record(`step ${String(i + 1)}`, { op: step.op, input: step.input, answer });
      }
      now[0] = timeOf(STEPS.length);

      // The opening snapshot, as the page gets it on this machine: every list, Recent at its limit.
      // Recent lists one commit's tasks by their IDs, highest first: IDs the service draws anew
      // each run, so the transcript holds a commit's tasks by title and this holds their order.
      const snapshot = await readSnapshot(reader(), here, now[0]);
      expect(snapshot.agent_changes).toHaveLength(AGENT_CHANGE_TASKS);
      const recent = snapshot.agent_changes;
      for (const [k, change] of recent.entries()) {
        const before = recent[k - 1];
        if (before === undefined) continue;
        expect(before.at).toBeGreaterThanOrEqual(change.at);
        if (before.at === change.at) expect(before.task > change.task).toBe(true);
      }
      // The open tasks, the routines and the groups come by place, then by ID, IDs the service
      // draws anew each run: this holds that order, and the transcript holds rows at one place by
      // title.
      const tasks = snapshot.tasks;
      const spaceId = snapshot.space.id;
      const [head, ...groups] = snapshot.nodes;
      const taskPlace = (row: Row) => String(row["position"]);
      const groupPlace = (row: Row) =>
        `${row["parent"] === spaceId ? "0" : "1"} ${String(row["position"])}`;
      const titles = new Map(tasks.map((row) => [row.id, row.title]));
      const title = (c: (typeof recent)[number]) => {
        const named = titles.get(c.task);
        return typeof named === "string" ? named : "";
      };
      record("snapshot", {
        ...snapshot,
        tasks: byPlace(tasks, taskPlace),
        routines: byPlace(snapshot.routines ?? [], taskPlace),
        nodes: [head, ...byPlace(groups, groupPlace)],
        agent_changes: [...recent].sort((a, b) => b.at - a.at || title(a).localeCompare(title(b))),
      });

      // A batch a reader that sees no agent's commit gets, and a reconnect from the start in pages.
      const visible = await readBatch(reader(), 0, {
        limit: 1_000_000,
        visible: (commit) => commit.actor_kind !== "agent",
        here,
      });
      record("batch, no agent's commits", visible);
      let after = 0;
      for (let page = 0; page < 100; page += 1) {
        const read = await readBatch(reader(), after, { limit: 25, here });
        record(`batch after ${String(after)}`, read);
        if (read.batch.through === after) break;
        after = read.batch.through;
      }

      // Completed, two rows a page, by the cursor each page gives. Tied rows come by their IDs,
      // highest first, IDs the service draws anew each run: this holds that order and that no row
      // is lost or doubled at a page's edge, and the transcript holds the rows by title.
      type Finished = { id: string; title: string; finished_at: number };
      const pages: Finished[][] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 50; page += 1) {
        const input = { limit: 2, ...(cursor === undefined ? {} : { cursor }) };
        const read = (await call("task.finished", input)) as { rows: Finished[]; cursor?: string };
        pages.push(read.rows);
        if (read.cursor === undefined) break;
        cursor = read.cursor;
      }
      const whole = (
        (await call("task.finished", { limit: 50 })) as { rows: Finished[]; cursor?: string }
      ).rows;
      const paged = pages.flat();
      expect(paged.map((r) => r.id)).toEqual(whole.map((r) => r.id));
      for (const [k, row] of whole.entries()) {
        const before = whole[k - 1];
        if (before === undefined) continue;
        expect(before.finished_at).toBeGreaterThanOrEqual(row.finished_at);
        if (before.finished_at === row.finished_at) expect(before.id > row.id).toBe(true);
      }
      record("completed", {
        pages: pages.map((p) => p.length),
        rows: [...whole].sort(
          (a, b) => b.finished_at - a.finished_at || a.title.localeCompare(b.title),
        ),
      });

      // The instance Open picks for a task: the last one opened on this machine, and the last run.
      const launches = new UiLaunches({
        host: pinned,
        port: undefined,
        log: () => undefined,
        changed: () => undefined,
      });
      record("last instance", await launches.last(id));

      // An agent's routine claims its open time once it is due, and once only; a paused one is
      // never claimed.
      const agents = {
        platform: process.platform,
        home: HOME(),
        version: "0.0.0",
        instances: () => [
          {
            id: "claude-work",
            target: "claude-cli",
            label: "Claude · work",
            enabled: true,
            exec: process.execPath,
          } as unknown as Instance,
        ],
      } as unknown as RunAgents;
      const look = {
        agents,
        machine: w.service.ops.machine.id,
        times: () => ({ wallMs: 600_000, idleMs: 600_000 }),
        models: () => undefined,
        asking: () => false,
      };
      for (const at of [now[0], now[0] + 86_400_000, now[0] + 86_400_000]) {
        now[0] = at;
        const queued = await claimRoutines(served(), look);
        record(`claim at ${new Date(at).toISOString()}`, {
          queued,
          // By place, as the snapshot above.
          routines: byPlace((await readSnapshot(reader(), here, at)).routines ?? [], (row) =>
            String(row["position"]),
          ),
          runs: await call("task.get", { task: refOf(played, "r1") }),
        });
      }

      // The status an agent reads first: every section, Today and the week, and the tasks whose
      // folder is the one it works in.
      record(
        "status",
        await call("space.status", {
          include: ["today", "week", "new", "review", "blocked", "unwrapped", "changes"],
          since: "7d",
        }),
      );
      record(
        "status here",
        await call("space.status", { cwd: join(HOME(), "work", "lumen", "portal") }),
      );

      // One search over the space's tasks, routines and projects, by each filter, then in pages.
      record(`search folder:cwd`, await call("task.search", { q: "folder:cwd", cwd: w.portal }));
      for (const input of QUERIES)
        record(`search ${JSON.stringify(input)}`, await call("task.search", input));
      let next: string | undefined;
      for (let page = 0; page < 50; page += 1) {
        const input = { scope: "all", limit: 15, ...(next === undefined ? {} : { cursor: next }) };
        const read = (await call("task.search", next === undefined ? input : { cursor: next })) as {
          cursor?: string;
        };
        record(`search page ${String(page)}`, read);
        if (typeof read.cursor !== "string") break;
        next = read.cursor;
      }

      transcript.close();
    },
    LONG,
  );
});

/**
 * An agent's work on a task, as the person and the agents read it: a question it asked and the
 * person's mark that it is read, a launch by its reference with the note of the person's it was
 * asked with, an agent's status in the session its launch bound, a background run listed for its
 * task and for the space and read by its ID, and the sessions this machine holds.
 */
const AGENT_STEPS: readonly Step[] = [
  { op: "task.add", input: { tasks: [{ title: "Tidy the export" }] }, as: "t0", user: true },
  {
    op: "entry.add",
    input: { task: "{t0}", kind: "note", text: "Start with the dates" },
    user: true,
    entry: "e0",
  },
  {
    op: "entry.add",
    input: { task: "{t0}", kind: "question", text: "Which time zone?" },
    entry: "e1",
  },
  { op: "task.update", input: { task: "{t0}", set: { reviewed: "{e1}" } }, user: true, base: true },
  {
    op: "launch.open",
    input: { task: "{t0}", instance: "codex-work", request: "{e0}" },
    user: true,
    launch: "asked",
  },
  { op: "task.get", input: { launch: "{asked}" }, user: true },
  { op: "world.launch", input: { task: "{t0}" }, launch: "terminal" },
  { op: "task.get", input: { launch: "{terminal}" } },
  {
    op: "world.agent",
    input: {
      launch: "{terminal}",
      calls: [
        ["space.status", {}],
        ["task.get", {}],
      ],
    },
  },
  { op: "world.run", input: { task: "{t0}" } },
  { op: "world.runs", input: { task: "{t0}" } },
  // Two projects share a folder: the agent's capture there goes where its own task is.
  {
    op: "group.manage",
    input: { action: "create", path: "Barn", folder: "{dir:shared}" },
    user: true,
  },
  {
    op: "group.manage",
    input: { action: "create", path: "Silo", folder: "{dir:shared}" },
    user: true,
  },
  {
    op: "world.agent",
    input: {
      launch: "{terminal}",
      calls: [["task.add", { tasks: [{ title: "Sweep the floor", folder: "{dir:shared}" }] }]],
    },
  },
];

describe("[S2.replay.reads] an agent's work on a task, as the person and the agents read it", () => {
  test(
    "a question marked read, a launch by its reference with the person's note, a bound agent's status, a task's runs and the space's, a run by its ID, and the sessions held",
    async () => {
      const transcript = new Transcript(
        join(
          process.env["TTASKS_TRANSCRIPTS"] ?? join(import.meta.dirname, "transcripts", "replay"),
          "reads-agents.jsonl",
        ),
        true,
      );
      const named = new Normaliser({ root: w.root }, ["sent"]);
      // An agent reads its status through its bridge, by the machine's own clock and time zone, and
      // each answer's data blocks are fenced by a word drawn anew for that answer.
      const DAY = /\d{4}-\d{2}-\d{2} \([A-Z][a-z]{2}\) · [^·\n]+(?=\n)/gu;
      const FENCE = /ttasks-data [0-9A-Z]{4,8}\b/gu;
      const record = (read: string, value: unknown): void => {
        const text = JSON.stringify(value, (_, v: unknown) =>
          typeof v === "string"
            ? v.replace(DAY, "<unpinned>").replace(FENCE, "ttasks-data <fence>")
            : v,
        );
        transcript.add(named.value({ read, value: JSON.parse(text) as unknown }));
      };
      now[0] = START;
      const space = await newSpace(w, "reads-agents", undefined, {
        now: () => START,
        random: seeded("reads-agents"),
      });
      try {
        const played = await play(w, space, AGENT_STEPS, outside, {
          ops: pinned,
          beforeStep: (i) => {
            now[0] = START + (i + 1) * 60_000;
          },
          // A click's launch is dispatched after its answer: the next step waits for it.
          afterStep: async (step) => {
            if (step.op !== "launch.open" && step.op !== "world.launch") return;
            await w.recovered(space.id);
            const reader = w.service.ops.spaces().find((s) => s.id === space.id)?.reader;
            for (;;) {
              const newest = await reader?.get(
                "SELECT state FROM main.launches ORDER BY created_seq DESC LIMIT 1",
              );
              const state = newest?.["state"];
              if (state !== "prepared" && state !== "dispatching") break;
              await new Promise((settle) => setTimeout(settle, 10));
            }
          },
        });
        for (const [i, { step, answer }] of played.entries()) {
          record(`step ${String(i + 1)}`, { op: step.op, input: step.input, answer });
        }
        const runs = w.service.runs;
        const all = await runs.list(space.id);
        record(
          "runs of the space",
          all.map(({ run, task }) => runView(run, task)),
        );
        const [first] = all;
        if (first === undefined) throw new Error("no run");
        const shown = await runs.show(space.id, first.run.id);
        record("run by its ID", shown === undefined ? null : runView(shown.run, shown.task));
        const held = await heldSessions({
          spaces: () => w.service.ops.spaces().filter((s) => s.id === space.id),
          machine: w.service.ops.machine.id,
          running: () => [],
          now: () => now[0] ?? START,
        });
        record("sessions held", held);

        // The launches and the run as the space keeps them, their history, and the task's history
        // that names them: what a change of their tables must carry over.
        // A run's process and the home a launch opened in are this machine's: left out.
        const kept = w.service.ops.spaces().find((s) => s.id === space.id)?.reader;
        const steady = (row: Record<string, unknown>): Record<string, unknown> =>
          Object.fromEntries(
            Object.entries(row).filter(([key]) => key !== "detail" && key !== "result"),
          );
        const rows = async (sql: string) => ((await kept?.all(sql)) ?? []).map(steady);
        record("launch rows", await rows("SELECT * FROM main.launches ORDER BY created_seq, id"));
        record("run rows", await rows("SELECT * FROM main.runs ORDER BY created_seq, id"));
        record(
          "their changes",
          (
            await rows(
              "SELECT seq, n, entity, entity_id, node_id, action, field, before, after FROM " +
                "main.changes WHERE entity IN ('launches', 'runs') ORDER BY seq, n",
            )
          ).map((change) => ({
            ...change,
            ...Object.fromEntries(
              (["before", "after"] as const).flatMap((side) => {
                const value = change[side];
                return typeof value === "string" && value.startsWith("{")
                  ? [[side, steady(JSON.parse(value) as Record<string, unknown>)]]
                  : [];
              }),
            ),
            ...(change["field"] === "detail" || change["field"] === "result"
              ? { before: "<this machine's>", after: "<this machine's>" }
              : {}),
          })),
        );
        const ref = (played[0]?.answer.said as { tasks?: { ref?: string }[] } | undefined)
          ?.tasks?.[0]?.ref;
        record(
          "the task's history",
          await opCall(pinned, USER, {
            op: "task.get",
            input: { task: ref, sections: ["history"] },
            space: space.id,
          }),
        );

        // The page's look at a project's folders, on this machine and elsewhere.
        const barn = played.find(({ step }) => step.input["path"] === "Barn")?.answer.said as
          { project?: { id?: string } } | undefined;
        const verbs = pageFolderVerbs({ ops: pinned });
        record(
          "a project's folders",
          await verbs.project({ project: barn?.project?.id }, "ui", space.id),
        );

        // A backup restored in place: the space is claimed again, and as it opens, the runs and the
        // launches it holds open from before the claim end, which no machine goes on with.
        const task = (played[0]?.answer.said as { tasks?: { id?: string }[] } | undefined)
          ?.tasks?.[0]?.id;
        if (task === undefined) throw new Error("no task");
        await space.close();
        const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
        const { conn } = openSpace(checked, space.folder, { role: "writer" });
        try {
          claimSpace(conn, {
            kind: "restore_claim",
            machineId: w.service.ops.machine.id as `m_${string}`,
            now: now[0],
            random: seeded("reads-agents-claim"),
          });
        } finally {
          conn.close();
        }
        const person = await classSession(w.home, w.path, "cli-interactive");
        try {
          await person.call("space/open", { path: space.folder });
        } finally {
          person.close();
        }
        record(
          "runs of the restored space",
          (await runs.list(space.id)).map(({ run, task: of }) => runView(run, of)),
        );
        const launches = new UiLaunches({
          host: pinned,
          port: undefined,
          log: () => undefined,
          changed: () => undefined,
        });
        record("launches of the restored space", await launches.list(space.id, { task }));
      } finally {
        await space.close();
        transcript.close();
      }
    },
    LONG,
  );
});

/** A step of the task named `of`, made by the person, named `as`. */
const step = (as: string, of: string, title: string, more: Record<string, unknown> = {}): Step => ({
  op: "task.add",
  input: { tasks: [{ title, under: `{${of}}`, ...more }] },
  as,
  user: true,
});

/**
 * What an agent reads of a task without steps, of a task with steps (some finished, one with a
 * step of its own) and of a step, with the person's notes for agents on the task and the project
 * above; and what Copy and Open of such tasks say.
 */
const MAP_STEPS: readonly Step[] = [
  { op: "group.manage", input: { action: "create", path: "Garden" }, user: true },
  {
    op: "entry.add",
    input: { on: "Garden", kind: "note", for_agents: true, text: "Keep the tools in the shed" },
    user: true,
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Paint the fence", under: "Garden", brief: "Two coats" }] },
    as: "t0",
    user: true,
  },
  {
    op: "task.add",
    input: {
      tasks: [{ title: "Build the shelf", under: "Garden", description: "Along the north wall." }],
    },
    as: "p0",
    user: true,
  },
  {
    op: "entry.add",
    input: { task: "{p0}", kind: "note", for_agents: true, text: "Use the oak boards, not pine" },
    user: true,
  },
  step("s0", "p0", "Measure the wall", {
    brief: "Borrow the laser first",
    description: "The north wall only; the door frame counts as wall.",
  }),
  step("s1", "p0", "Order the boards"),
  step("s2", "p0", "Cut the boards"),
  step("s3", "p0", "Fix the brackets"),
  step("s4", "p0", "Clear the corner"),
  step("s5", "s3", "Pick the screws"),
  { op: "task.finish", input: { task: "{s4}", outcome: "Cleared" }, user: true, base: true },
  {
    op: "task.update",
    input: { task: "{s1}", set: { due: "2026-12-10", status: "blocked", blocked_on: "the yard" } },
    user: true,
    base: true,
  },
  { op: "launch.open", input: { task: "{t0}" }, user: true },
  { op: "launch.open", input: { task: "{p0}" }, user: true },
  {
    op: "launch.open",
    input: { task: "{p0}", instance: "claude-work", text: "Plan the shelf" },
    user: true,
    launch: "shelf",
  },
  { op: "task.get", input: { task: "{t0}" } },
  { op: "task.get", input: { launch: "{shelf}" } },
  { op: "task.get", input: { task: "{s3}" } },
  { op: "task.get", input: { task: "{s5}" } },
  // What list_tree lists: an archived project and a step in the Trash are counted, not listed.
  { op: "group.manage", input: { action: "create", path: "Garden/Old" }, user: true },
  { op: "group.manage", input: { action: "archive", path: "Garden/Old" }, user: true, base: true },
  step("s6", "p0", "Sweep the floor"),
  { op: "task.delete", input: { tasks: ["{s6}"] }, user: true, base: true },
  { op: "tree.list", input: { root: "Garden" } },
  { op: "tree.list", input: { root: "space", depth: 1 } },
  { op: "tree.list", input: { root: "{p0}" } },
  { op: "task.get", input: { task: "{p0}" } },
  // A root that is archived, or in the Trash, is listed and says so.
  { op: "tree.list", input: { root: "Garden/Old" } },
  { op: "tree.list", input: { root: "{s6}" } },
  // A task with more steps than a page: 60 under it.
  { op: "task.add", input: { tasks: [{ title: "Sort the bolts" }] }, as: "b0", user: true },
  ...[0, 1, 2].map((k): Step => ({
    op: "task.add",
    input: {
      tasks: Array.from({ length: k === 2 ? 10 : 25 }, (_, i) => ({
        title: `Bolt ${String(k * 25 + i)}`,
        under: "{b0}",
      })),
    },
    as: `b${String(k + 1)}`,
    user: true,
  })),
  // One of them with 55 steps of its own, so a page of every depth ends among them.
  ...[25, 25, 5].map((n, k): Step => ({
    op: "task.add",
    input: {
      tasks: Array.from({ length: n }, (_, i) => ({
        title: `Nut ${String(k * 25 + i)}`,
        under: "{b1}",
      })),
    },
    user: true,
  })),
];

describe("[S2.replay.reads] what an agent reads of a task with steps, and what Copy and Open say of it", () => {
  test(
    "a task without steps, a task with steps by its launch, a step with a step of its own, and a step of a step: the answer and its text; Copy's pointer and Open's brief",
    async () => {
      const transcript = new Transcript(
        join(
          process.env["TTASKS_TRANSCRIPTS"] ?? join(import.meta.dirname, "transcripts", "replay"),
          "reads-map.jsonl",
        ),
        true,
      );
      const named = new Normaliser({ root: w.root }, ["sent"]);
      const FENCE = /ttasks-data [0-9A-Z]{4,8}\b/gu;
      const record = (read: string, value: unknown): void => {
        const text = JSON.stringify(value, (_, v: unknown) =>
          typeof v === "string" ? v.replace(FENCE, "ttasks-data <fence>") : v,
        );
        transcript.add(named.value({ read, value: JSON.parse(text) as unknown }));
      };
      now[0] = START;
      const space = await newSpace(w, "reads-map", undefined, {
        now: () => START,
        random: seeded("reads-map"),
      });
      try {
        const reader = () => w.service.ops.spaces().find((s) => s.id === space.id)?.reader;
        const played = await play(w, space, MAP_STEPS, outside, {
          ops: pinned,
          beforeStep: (i) => {
            now[0] = START + (i + 1) * 60_000;
          },
          afterStep: async (done) => {
            if (done.op !== "launch.open") return;
            await w.recovered(space.id);
            for (;;) {
              const newest = await reader()?.get(
                "SELECT state FROM main.launches ORDER BY created_seq DESC LIMIT 1",
              );
              const state = newest?.["state"];
              if (state !== "prepared" && state !== "dispatching") break;
              await new Promise((settle) => setTimeout(settle, 10));
            }
          },
        });
        for (const [i, { step: done, answer }] of played.entries()) {
          record(`step ${String(i + 1)}`, { op: done.op, input: done.input, answer });
          if ((done.op === "task.get" || done.op === "tree.list") && answer.status === "ok") {
            record(
              `step ${String(i + 1)} as an agent reads it`,
              renderResult(done.op, answer.said),
            );
          }
        }
        // A depth-1 read of the bolts goes on at depth 1 by its cursor, whatever depth comes with
        // it; a read of every depth names, on its second page, the rows that page stands under.
        const bolts = refOf(played, "b0");
        const list = async (input: Record<string, unknown>) =>
          (await opCall(pinned, USER, { op: "tree.list", input, space: space.id })) as {
            rows: { depth: number }[];
            continues?: { key: string }[];
            cursor?: string;
          };
        const shallow = await list({ root: bolts, depth: 1 });
        expect(shallow.cursor).toBe("r50d1");
        const next = await list({ root: bolts, depth: 5, cursor: shallow.cursor });
        expect(next.rows.map((row) => row.depth)).toEqual(Array<number>(10).fill(1));
        const first = await list({ root: bolts });
        const second = await list({ root: bolts, cursor: first.cursor });
        expect(second.continues?.map((above) => above.key)).toEqual([refOf(played, "b1")]);
        record("bolts at depth 1, page 2", next);
        record("bolts, page 2", second);
        record("bolts, page 2, as an agent reads it", renderResult("tree.list", second));
        // Open's brief is held by its hash: the launch keeps the hash, never the text.
        record(
          "the briefs Open sent",
          await reader()?.all(
            "SELECT reference, route, brief_hash FROM main.launches WHERE route <> 'clipboard' " +
              "ORDER BY created_seq",
          ),
        );
      } finally {
        await space.close();
        transcript.close();
      }
    },
    LONG,
  );
});

/** A base no read gave: a write that names no task is refused before any base is compared. */
const NO_BASE = "1.1.00000000";

/**
 * Open and Copy on a project and on the space, the first read of such a launch, and what an agent
 * bound to one may do: log on it without naming it, list what is under it, and change a task only
 * by naming it.
 */
const NODE_STEPS: readonly Step[] = [
  {
    op: "group.manage",
    input: { action: "create", path: "Shop", folder: "{dir:shop}" },
    user: true,
  },
  {
    op: "entry.add",
    input: { on: "Shop", kind: "note", for_agents: true, text: "Prices wait for my word" },
    user: true,
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Write the launch mail", under: "Shop", brief: "Draft ready" }] },
    as: "t0",
    user: true,
  },
  { op: "group.manage", input: { action: "create", path: "Shop/Catalogue" }, user: true },
  {
    op: "task.add",
    input: { tasks: [{ title: "Import the products", under: "Shop/Catalogue" }] },
    as: "t1",
    user: true,
  },
  step("s0", "t1", "Check the prices"),
  { op: "launch.open", input: { on: "Shop" }, user: true },
  { op: "launch.open", input: { on: "space" }, user: true },
  {
    op: "launch.open",
    input: { on: "Shop", instance: "claude-work", text: "Plan the next two weeks" },
    user: true,
    launch: "shop",
  },
  { op: "task.get", input: { launch: "{shop}" } },
  { op: "launch.open", input: { task: "{t0}", on: "Shop" }, user: true, want: "invalid_input" },
  { op: "launch.open", input: { on: "Shop", pack: true }, user: true, want: "invalid_input" },
  { op: "world.launch", input: { on: "Shop" }, launch: "bound" },
  {
    op: "world.agent",
    input: {
      launch: "{bound}",
      calls: [
        ["task.get", {}],
        ["space.status", {}],
        ["entry.add", { kind: "progress", text: "Sorted the open work" }],
        ["tree.list", {}],
        ["task.finish", { outcome: "Done", base: NO_BASE }],
        ["task.update", { set: { brief: "Next: the photos" }, base: NO_BASE }],
        ["entry.add", { task: "{t0}", kind: "progress", text: "Mail drafted" }],
      ],
    },
  },
  { op: "world.launch", input: { on: "space" }, launch: "home" },
  {
    op: "world.agent",
    input: {
      launch: "{home}",
      calls: [
        ["task.get", {}],
        ["space.status", {}],
        ["entry.add", { kind: "progress", text: "Looked over the week" }],
        ["task.finish", { outcome: "Done", base: NO_BASE }],
      ],
    },
  },
];

describe("[S2.replay.reads] a launch on a project and on the space, and its agent", () => {
  test(
    "Copy and Open on a project and on the space, the overview its launch reads, one of task and on, no pack for a project, and a bound agent that reads its node's overview without task, logs on its node and names a task to change one",
    async () => {
      const transcript = new Transcript(
        join(
          process.env["TTASKS_TRANSCRIPTS"] ?? join(import.meta.dirname, "transcripts", "replay"),
          "reads-nodes.jsonl",
        ),
        true,
      );
      const named = new Normaliser({ root: w.root }, ["sent"]);
      const FENCE = /ttasks-data [0-9A-Z]{4,8}\b/gu;
      // A bound agent's status reads the machine's own day and zone.
      const DAY = /\d{4}-\d{2}-\d{2} \([A-Z][a-z]{2}\) · [^·\n]+(?=\n)/gu;
      const record = (read: string, value: unknown): void => {
        const text = JSON.stringify(value, (_, v: unknown) =>
          typeof v === "string"
            ? v.replace(FENCE, "ttasks-data <fence>").replace(DAY, "<unpinned>")
            : v,
        );
        transcript.add(named.value({ read, value: JSON.parse(text) as unknown }));
      };
      now[0] = START;
      const space = await newSpace(w, "reads-nodes", undefined, {
        now: () => START,
        random: seeded("reads-nodes"),
      });
      try {
        const reader = () => w.service.ops.spaces().find((s) => s.id === space.id)?.reader;
        const played = await play(w, space, NODE_STEPS, outside, {
          ops: pinned,
          beforeStep: (i) => {
            now[0] = START + (i + 1) * 60_000;
          },
          afterStep: async (done) => {
            if (done.op !== "launch.open" && done.op !== "world.launch") return;
            await w.recovered(space.id);
            for (;;) {
              const newest = await reader()?.get(
                "SELECT state FROM main.launches ORDER BY created_seq DESC LIMIT 1",
              );
              const state = newest?.["state"];
              if (state !== "prepared" && state !== "dispatching") break;
              await new Promise((settle) => setTimeout(settle, 10));
            }
          },
        });
        for (const [i, { step: done, answer }] of played.entries()) {
          record(`step ${String(i + 1)}`, { op: done.op, input: done.input, answer });
          if (done.op === "task.get" && answer.status === "ok") {
            record(
              `step ${String(i + 1)} as an agent reads it`,
              renderResult(done.op, answer.said),
            );
          }
        }
        record(
          "the launches",
          await reader()?.all(
            "SELECT reference, node_id, route, node_version FROM main.launches ORDER BY created_seq",
          ),
        );
        record(
          "the notes on the project and the space",
          await reader()?.all(
            "SELECT o.kind AS owner, e.ordinal, e.kind, e.body FROM main.notes e " +
              "JOIN main.nodes o ON o.id = e.owner_id WHERE o.kind IN ('project', 'space') " +
              "ORDER BY e.created_seq",
          ),
        );
      } finally {
        await space.close();
        transcript.close();
      }
    },
    LONG,
  );
});

/** The reference a step's answer gave the task it named `name`. */
function refOf(
  played: readonly { step: Step; answer: { said?: unknown } }[],
  name: string,
): string {
  const made = played.find(({ step }) => step.as === name);
  const said = made?.answer.said as
    { tasks?: { ref?: string }[]; routine?: { ref?: string }; ref?: string } | undefined;
  const ref = said?.tasks?.[0]?.ref ?? said?.routine?.ref ?? said?.ref;
  if (typeof ref !== "string")
    throw new Error(`No step made ${name}: ${JSON.stringify(made?.answer)}`);
  return ref;
}

type Row = Readonly<Record<string, unknown>>;
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Rows a reader gives by `place`, then by ID: holds that order, and gives the rows by place, then
 * by title, which the same rows have every run.
 */
function byPlace(rows: readonly Row[], place: (row: Row) => string): Row[] {
  for (const [k, row] of rows.entries()) {
    const before = rows[k - 1];
    if (before === undefined) continue;
    expect(order(place(before), place(row))).toBeLessThanOrEqual(0);
    if (place(before) === place(row))
      expect(order(String(before["id"]), String(row["id"]))).toBe(-1);
  }
  return [...rows].sort(
    (a, b) => order(place(a), place(b)) || order(String(a["title"]), String(b["title"])),
  );
}

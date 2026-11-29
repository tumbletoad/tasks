// A routine an agent does, through the request path on a tree space: a service in this process
// whose storage worker decides by a clock the test moves (the service's clock-worker.ts), the fake
// Claude Code (packages/runs/test/claude-fake.ts) as each instance's program, and the run service's
// round called by the test where the service would call it every 30 seconds. Fixture text only.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findEntry } from "@ttasks/contracts";
import { startService, type RunningService } from "@ttasks/service/hub";
import { readSnapshot } from "@ttasks/service/http";
import {
  instanceToml,
  registerSpaces,
  removeRuntimeDir,
  serviceEnv,
  stateOf,
  tempRoot,
  waitFor,
} from "@ttasks/service/test/harness";
import { classSession } from "@ttasks/service/test/ops-helpers";
import { createSpace, DEFAULT_DRIVER, newId, StorageWorker } from "@ttasks/storage";
import { checkedDriver, seedMira } from "@ttasks/testkit";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ToolCall } from "../../runs/test/codex-server.ts";
import { BIN } from "./cli-harness.ts";

const windows = process.platform === "win32";
const FAKE = fileURLToPath(new URL("../../runs/test/claude-fake.ts", import.meta.url));
const CLOCK_WORKER = new URL("../../service/test/clock-worker.ts", import.meta.url);
const ZONE = "Europe/Amsterdam";
const WEEKDAYS = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=7;BYMINUTE=0";
const OUTCOME = "Fixture outcome: nothing new.";

/** A time on a day of December 2026 in Amsterdam: Monday 7 December is day 7. */
const at = (day: number, time: string): number =>
  Date.parse(`2026-12-${String(day).padStart(2, "0")}T${time}:00+01:00`);

const clock = new SharedArrayBuffer(8);
const now = new Float64Array(clock);
now[0] = at(7, "06:00");

let root = "";
let home = "";
let cleanup = (): void => undefined;
let service: RunningService | undefined;
let tree = "";
let today = "";

/** The agent's call when the work is done: complete_task on the run's own task. */
const DONE: readonly ToolCall[] = [
  { name: "get_task", arguments: {} },
  {
    name: "complete_task",
    arguments: { outcome: OUTCOME, base: "{{as_of}}", request_id: "routineruncomplete0001" },
  },
];

/** A Claude Code instance whose program is the fake, replaying `scenario`. */
const claude = (id: string, scenario: object, exec = process.execPath): string =>
  instanceToml({
    id,
    target: "claude-cli",
    label: "Claude Code",
    exec,
    args_prefix: [FAKE],
    env: { FAKE_CLAUDE_SCENARIO: JSON.stringify(scenario) },
  });

beforeAll(async () => {
  ({ root, cleanup } = tempRoot("routine-runs"));
  home = join(root, "h");
  const machine = newId("m");
  mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(stateOf(home), "machine.json"),
    JSON.stringify({
      machine_id: machine,
      name: "fixture-machine",
      created_at: "2026-11-17T08:00:00.000Z",
    }),
    { mode: 0o600 },
  );
  mkdirSync(join(root, "spaces"));
  const os = windows ? "windows" : process.platform === "darwin" ? "macos" : "linux";
  // Beside the tree space, one on today's storage by name: a round must change nothing in it.
  const seeded = await seedMira(join(root, "spaces"), { tasks: 1, machineId: machine, os });
  const folder = join(root, "spaces", "okafor");
  createSpace(await checkedDriver(), folder, {
    name: "Okafor",
    refPrefix: "K",
    machineId: machine,
    ownerLabel: "user",
    tree: true,
  });
  const idOf = (path: string) =>
    (JSON.parse(readFileSync(join(path, "space.json"), "utf8")) as { space_id: string }).space_id;
  tree = idOf(folder);
  today = idOf(seeded.folder);
  registerSpaces(
    home,
    [seeded.folder, folder],
    claude("claude", {
      fixture: "windows-tool",
      log: join(root, "fake.jsonl"),
      callTool: { calls: DONE, home },
    }) +
      claude("claude-plain", { fixture: "windows-plain" }) +
      claude("claude-asks", { fixture: "windows-question" }) +
      claude("claude-heard", { fixture: "windows-plain", log: join(root, "heard.jsonl") }) +
      claude("claude-gone", { fixture: "windows-plain" }, join(root, "missing", "claude.exe")),
  );
  service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    say: () => undefined,
    launch: { shimCommand: [process.execPath, BIN], baseEnv: () => process.env },
    runs: { times: { stopGraceMs: 2_000, closeMs: 5_000 } },
    spaceOptions: {
      startWorker: () =>
        StorageWorker.start({ driver: DEFAULT_DRIVER, entry: CLOCK_WORKER, clock }),
    },
  });
  await service.spacesSettled;
}, 300_000);

afterAll(async () => {
  if (service !== undefined) {
    await service.stop();
    removeRuntimeDir(service);
  }
  cleanup();
}, 120_000);

type Json = Record<string, unknown>;
let n = 0;
const rid = () => `routine-runs-${String((n += 1)).padStart(6, "0")}`;

/** The as_of of the last answer from the tree space: what the person saw. */
let seen: string | undefined;

/** An entry called as the person, on `space`; a change of a routine on what they saw last. */
async function call(op: string, input: Json, space = tree): Promise<Json> {
  const s = await classSession(home, service?.endpoint.path ?? "", "cli-interactive");
  try {
    const writes = findEntry(op)?.kind === "write";
    const based = op === "routine.manage" && input["action"] !== "make" ? { base: seen } : {};
    const answer = (await s.call(
      "op/call",
      { op, space, input: { ...input, ...based, ...(writes ? { request_id: rid() } : {}) } },
      { timeoutMs: 30_000 },
    )) as Json;
    if (space === tree && typeof answer["as_of"] === "string") seen = answer["as_of"];
    return answer;
  } finally {
    s.close();
  }
}

interface Routine {
  ref: string;
  by: string;
  next: { date: string; at?: string };
  last?: { state: string; due?: { at?: string }; by: string; why?: string; note?: string };
}
interface Read {
  say: string;
  routine: Routine;
  history: { state: string; due?: { at?: string }; by: string; why?: string; note?: string }[];
}
const read = async (ref: string): Promise<Read> =>
  (await call("task.get", { task: ref })) as unknown as Read;

interface Run {
  id: string;
  instance: string;
  state: string;
  reason: string | null;
  dueAt?: number;
  attempt: number;
  queuedAt: number;
}
/** The routine's runs, oldest first. */
async function runsOf(id: string): Promise<Run[]> {
  const listed = await service?.runs.list(tree, id);
  return (listed ?? [])
    .map((l) => l.run as unknown as Run)
    .sort((a, b) => a.queuedAt - b.queuedAt || a.attempt - b.attempt);
}

/** One round of the run service, at the writer's time `ms`. */
async function round(ms: number): Promise<void> {
  now[0] = ms;
  await service?.runs.tick();
}

const ended = (run: Run): boolean =>
  !["queued", "starting", "running", "stopping"].includes(run.state);

/** The routine's runs once `count` of them are there and every one has ended. */
const settled = (id: string, count: number): Promise<Run[]> =>
  waitFor(
    async () => {
      const runs = await runsOf(id);
      return runs.length === count && runs.every(ended) ? runs : undefined;
    },
    90_000,
    `${String(count)} ended runs`,
  );

const iso = (ms: number): string => new Date(ms).toISOString();

/** The routine's row as the page's feed sends it. */
async function rowOf(id: string): Promise<Json | undefined> {
  const reader = service?.ops.spaces().find((s) => s.id === tree)?.reader;
  if (reader === undefined) throw new Error("the tree space is not served");
  const snapshot = (await readSnapshot(reader)) as unknown as { routines?: Json[] };
  return snapshot.routines?.find((r) => r["id"] === id);
}

describe("[S2.tree.routines.agent-runs] a routine an agent does, through the request path on a tree space", () => {
  test(
    "its time starts a run with its words; the agent's complete_task marks that time; a week off runs once; a run without its done waits for the person; a start that failed is tried again a quarter of an hour on; nothing changes on today's storage",
    { timeout: 300_000 },
    async () => {
      const todayBefore = (await call("space.status", {}, today))["as_of"];
      const made = (await call("routine.manage", {
        action: "make",
        title: "Read the mail",
        rule: WEEKDAYS,
        tz: ZONE,
        agent: "claude",
        words: "Read the new mail into tasks.",
      })) as { routine: Routine & { id: string } };
      const { id, ref } = made.routine;
      expect(made.routine).toMatchObject({ by: "claude", next: { at: iso(at(7, "07:00")) } });

      // Before its time nothing runs.
      await round(at(7, "06:30"));
      expect(await runsOf(id)).toEqual([]);

      // Monday 07:00: one run for that time, with the routine's words; its complete_task marks it.
      await round(at(7, "07:00") + 30_000);
      const [monday] = await settled(id, 1);
      expect(monday).toMatchObject({ instance: "claude", dueAt: at(7, "07:00"), attempt: 1 });

      let said = await read(ref);
      expect(said.history[0]).toMatchObject({
        state: "done",
        due: { at: iso(at(7, "07:00")) },
        note: OUTCOME,
      });
      expect(said.history[0]?.by).toMatch(/^agent:claude:/);
      expect(said.routine.next.at).toBe(iso(at(8, "07:00")));
      // Read at the command line, the way to mark the time is a command.
      expect(said.say).toContain(`Run ttasks done ${ref} when its work is done`);
      expect(said.say).toContain("by Claude Code.");
      // What the agent heard: its routine's words, and that only its complete_task marks the time.
      const heard = readFileSync(join(root, "fake.jsonl"), "utf8");
      expect(heard).toContain("Read the new mail into tasks.");
      expect(heard).toContain("Call complete_task when its work is done");

      // Away until Thursday 09:00: Tuesday, Wednesday and Thursday passed, and Thursday's runs once.
      // This agent answers without completing: the time stays open, and no round claims it again.
      await read(ref);
      await call("routine.manage", { action: "change", routine: ref, agent: "claude-plain" });
      await round(at(10, "09:00"));
      const runs = await settled(id, 2);
      expect(runs[1]).toMatchObject({ instance: "claude-plain", dueAt: at(10, "07:00") });
      said = await read(ref);
      expect(said.history).toHaveLength(1);
      expect(said.routine.next.at).toBe(iso(at(10, "07:00")));
      await round(at(10, "09:30"));
      expect(await runsOf(id)).toHaveLength(2);
      expect(await rowOf(id)).toMatchObject({ due_at: at(10, "07:00"), run_state: "succeeded" });

      // The person skips it: Friday is next, and Thursday is logged skipped by them.
      await read(ref);
      await call("routine.manage", { action: "skip", routine: ref });
      said = await read(ref);
      expect(said.history[0]).toMatchObject({ state: "skipped", why: "you", by: "user" });
      expect(said.routine.next.at).toBe(iso(at(11, "07:00")));

      // Friday: the agent's program is not there, so its run could not start. Ten minutes on nothing
      // is tried; a quarter of an hour on, the same time gets its second run.
      await read(ref);
      await call("routine.manage", { action: "change", routine: ref, agent: "claude-gone" });
      await round(at(11, "07:00") + 30_000);
      const failed = await settled(id, 3);
      expect(failed[2]).toMatchObject({
        state: "failed",
        reason: "spawn_failed",
        dueAt: at(11, "07:00"),
      });
      await round(at(11, "07:10"));
      expect(await runsOf(id)).toHaveLength(3);
      expect(await rowOf(id)).toMatchObject({ run_state: "failed", run_reason: "spawn_failed" });
      await read(ref);
      await call("routine.manage", { action: "change", routine: ref, agent: "claude" });
      await round(at(11, "07:16") + 30_000);
      const retried = await settled(id, 4);
      expect(retried[3]).toMatchObject({ dueAt: at(11, "07:00"), attempt: 2, state: "succeeded" });
      said = await read(ref);
      expect(said.history[0]).toMatchObject({ state: "done", due: { at: iso(at(11, "07:00")) } });

      // Monday: the agent asks the person and ends needing them. No round claims it again; the
      // person's reply is a run for the same time whose brief quotes the question.
      await read(ref);
      await call("routine.manage", { action: "change", routine: ref, agent: "claude-asks" });
      await round(at(14, "07:00") + 30_000);
      const asked = await settled(id, 5);
      expect(asked[4]).toMatchObject({ reason: "needs_input", dueAt: at(14, "07:00") });
      await round(at(14, "07:30"));
      expect(await runsOf(id)).toHaveLength(5);
      await service?.runs.queueTask(tree, {
        task: id,
        instance: "claude-heard",
        request: "Fixture reply: blue.",
        requestId: rid(),
      });
      const replied = await settled(id, 6);
      expect(replied[5]).toMatchObject({ dueAt: at(14, "07:00") });
      const reply = readFileSync(join(root, "heard.jsonl"), "utf8");
      expect(reply).toContain("An earlier run on this task stopped to ask the person");
      expect(reply).toContain("Fixture reply: blue.");

      // A space on today's storage: the rounds changed nothing in it.
      expect((await call("space.status", {}, today))["as_of"]).toBe(todayBefore);
    },
  );
});

// Background runs in the service: the probe at start, each open space's recovery, and a run
// started through the internal call. Services run in this process on temporary homes; fixture
// spaces and generated agents only.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { buildRunHelper } from "@ttasks/launcher-win/build";
import type { NewRun, RunModel, RunRecord } from "@ttasks/contracts/runs";
import { newId, receiveFile, storedPath, type Id } from "@ttasks/storage";
import {
  RunFiles,
  RUNS_FOLDER,
  type AgentExit,
  type StartedAgent,
  type ProcessGroups,
  type ProbeResult,
} from "@ttasks/runs";
import { seedMira } from "@ttasks/sample";
import { afterEach, describe, expect, test } from "vitest";
import { UiLaunches } from "../src/http/launches.ts";
import type { Logger } from "../src/hub/log.ts";
import { startService, type RunningService, type StartOptions } from "../src/hub/service.ts";
import { opCall, type ServedSpace } from "../src/ops/index.ts";
import { claimRoutines } from "../src/runs/routines.ts";
import { RunService } from "../src/runs/service.ts";
import { holdRuns } from "../src/install/context.ts";
import {
  instanceToml,
  readLog,
  registerSpaces,
  removeRuntimeDir,
  serviceEnv,
  stateOf,
  tempRoot,
  waitFor,
} from "./harness.ts";
import { post } from "./http-client.ts";
import { signIn } from "./http-world.ts";
import { classSession } from "./ops-helpers.ts";

const windows = process.platform === "win32";
const running: RunningService[] = [];
const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const service of running.splice(0)) {
    await service.stop();
    removeRuntimeDir(service);
  }
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A home whose machine.json names `machine`, and the Mira sample in `<root>/spaces/mira`. */
async function setUp(label: string, machineToml = "") {
  const { root, cleanup } = tempRoot(label);
  cleanups.push(cleanup);
  const machine = newId("m");
  const home = join(root, "h");
  mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(stateOf(home), "machine.json"),
    JSON.stringify({
      machine_id: machine,
      name: "fixture-machine",
      created_at: "2026-11-16T08:00:00.000Z",
    }),
    { mode: 0o600 },
  );
  mkdirSync(join(root, "spaces"));
  // The space's machine is this one, with this OS: its folders take this OS's form.
  const os = windows ? "windows" : process.platform === "darwin" ? "macos" : "linux";
  const seeded = await seedMira(join(root, "spaces"), {
    tasks: 1,
    machine: { id: machine, os },
  });
  const manifest = JSON.parse(readFileSync(join(seeded.folder, "space.json"), "utf8")) as {
    space_id: Id<"sp">;
  };
  registerSpaces(
    home,
    [seeded.folder],
    instanceToml({
      id: "claude-work",
      target: "claude-cli",
      label: "Claude · work",
      exec: process.execPath,
    }) + machineToml,
  );
  return { root, home, spaceId: manifest.space_id };
}

async function start(home: string, runs: StartOptions["runs"]): Promise<RunningService> {
  const service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    say: () => undefined,
    ...(runs === undefined ? {} : { runs }),
  });
  running.push(service);
  await service.spacesSettled;
  return service;
}

/** The copy that serves the space now, as a run's live view is asked for it. */
function served(service: RunningService, space: string): ServedSpace {
  const found = service.ops.spaces().find((s) => s.id === space && s.reader !== undefined);
  if (found === undefined) throw new Error("the space is not served");
  return found;
}

/** A new task of the space, through the request path. */
async function addTask(home: string, service: RunningService, n: number): Promise<string> {
  const s = await classSession(home, service.endpoint.path, "cli-script");
  try {
    const out = (await s.call(
      "op/call",
      {
        op: "task.add",
        input: {
          tasks: [{ title: `Look into the export ${String(n)}` }],
          request_id: `runs-service-task-${String(n).padStart(6, "0")}`,
        },
      },
      { timeoutMs: 30_000 },
    )) as { tasks?: { id?: string }[] };
    const id = out.tasks?.[0]?.id;
    if (id === undefined) throw new Error("no task made");
    return id;
  } finally {
    s.close();
  }
}

const input = (task: string): Omit<NewRun, "machine"> => ({
  task,
  instance: "claude-work",
  adapter: "claude-print",
  place: null,
  request: "Look into the export.",
  briefHash: "0a1b2c3d".repeat(8),
  permission: "auto-edit",
  limits: { maxTurns: 50, wallMs: 10 * 60_000, idleMs: 10 * 60_000 },
});

/** A generated agent: Node with a script that prints Claude's stream. */
const agent = (script: string, cwd: string) => () => ({
  command: process.execPath,
  args: ["-e", script],
  cwd,
  env: Object.fromEntries(
    Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
  ),
});

const ANSWERS = `process.stdout.write(JSON.stringify({type:"result",subtype:"success",is_error:false,result:"Found it in the export."})+"\\n")`;
const WAITS = `process.stdout.write(JSON.stringify({type:"assistant",message:{content:[{type:"text",text:"Still looking."}]}})+"\\n");setInterval(()=>{},1e6)`;

/** Reads a run until `ok` holds; throws after `ms`. */
async function runUntil(
  service: RunningService,
  space: string,
  id: string,
  ok: (run: RunRecord) => boolean,
  what: string,
  ms = 30_000,
): Promise<RunRecord> {
  const deadline = Date.now() + ms;
  for (;;) {
    const run = await service.runs.read(space, id).catch(() => undefined);
    if (run !== undefined && ok(run)) return run;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const alive = (pid: number | undefined): boolean => {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("[A4.3.11.9.run.service] the service probes its process groups at start, recovers each open space's runs, and hosts a run started through its internal call", () => {
  test(
    "Windows: a run ends with its answer, and one left by a stopped service is interrupted at the next start",
    { timeout: 180_000 },
    async (ctx) => {
      if (!windows)
        ctx.skip(
          "in this process a run is grouped on Windows only: Linux needs the service's own user unit",
        );
      const { root, home, spaceId } = await setUp("runs-host");
      const helper = buildRunHelper(join(root, "bin"));
      const runs = { runHelper: helper, times: { stopGraceMs: 1_000 } };
      const service = await start(home, runs);
      expect(await service.runs.probe()).toEqual({ available: true, kind: "job" });

      const task = await addTask(home, service, 1);
      const first = await service.runs.start(
        spaceId,
        input(task),
        "runs-service-run-000001",
        agent(ANSWERS, home),
      );
      expect(first.state).toBe("queued");
      const done = await service.runs.ended(spaceId, first.id);
      expect(done).toMatchObject({
        state: "succeeded",
        result: { text: "Found it in the export." },
      });

      const second = await service.runs.start(
        spaceId,
        input(task),
        "runs-service-run-000002",
        agent(WAITS, home),
      );
      const id = second.id;
      const live = await runUntil(
        service,
        spaceId,
        id,
        (r) => r.state === "running",
        "the run runs",
      );
      // Its message is saved before the service stops: what a restart keeps is what was saved.
      const files = new RunFiles(join(stateOf(home), RUNS_FOLDER));
      await waitFor(() => files.readAnswer(id), 15_000, "the message saved");
      // The service stops: the run's processes end with it, and its record is still open.
      await service.stop();
      removeRuntimeDir(service);
      running.splice(running.indexOf(service), 1);
      await waitFor(() => (alive(live.evidence.pid) ? undefined : true), 15_000, "the agent ended");

      const next = await start(home, runs);
      const after = await runUntil(next, spaceId, id, (r) => r.state === "failed", "the recovery");
      expect(after).toMatchObject({ reason: "service_ended", result: { text: "Still looking." } });
      const events = readLog(home).map((line) => line["ev"]);
      expect(events).toContain("runs.probe");
      expect(events).toContain("run.recovered");
    },
  );

  test("a probe that failed is asked again, a space that opens after an empty round is recovered, and a space whose store does not answer holds up no other", async () => {
    const answers: ProbeResult[] = [
      { available: false, reason: "check_failed", message: "The user manager did not answer." },
      { available: true, kind: "job" },
    ];
    let probes = 0;
    const groups: ProcessGroups = {
      kind: () => Promise.resolve("job" as const),
      probe: () =>
        Promise.resolve(answers[Math.min(probes++, 1)] ?? { available: true, kind: "job" }),
      start: () => Promise.reject(new Error("no runs here")),
      interrupt: () => Promise.resolve(false),
      kill: () => Promise.resolve(),
      confirmEmpty: () => Promise.resolve({ state: "empty" }),
      recover: () => Promise.resolve({ state: "empty" }),
    };
    let spaces: ServedSpace[] = [];
    let recovered = 0;
    // The host's making starts with the writer: that it is asked shows the space is looked at.
    const writer = {
      actor: () => {
        recovered += 1;
        return Promise.reject(new Error("closed"));
      },
    };
    const service = new RunService({
      groups,
      machine: newId("m"),
      stateDir: join(tmpdir(), "ttasks-runs-unused"),
      platform: process.platform,
      spaces: () => spaces,
      log: { log: () => undefined } as unknown as Logger,
    });
    try {
      expect((await service.probe()).available).toBe(false);
      expect((await service.probe()).available).toBe(true);
      expect(probes).toBe(2);
      await service.tick();
      const open = (w: unknown) =>
        ({ id: newId("sp"), state: "open", writer: w }) as unknown as ServedSpace;
      spaces = [open(writer)];
      await service.tick();
      expect(recovered).toBe(1);
      // A space whose store never answers holds up neither another space nor a later round.
      const silent = { actor: () => new Promise<never>(() => undefined) };
      spaces = [open(silent), open(writer)];
      void service.tick();
      expect(recovered).toBe(2);
      let later = 0;
      const opened = {
        actor: () => {
          later += 1;
          return Promise.reject(new Error("closed"));
        },
      };
      spaces = [open(silent), open(opened)];
      void service.tick();
      expect(later).toBe(1);
    } finally {
      await service.close();
    }
  });

  test("where no process group can hold runs, the probe says why and a run starts anyway: its work is done, and its cleanup says TTasks ended what it could find", async () => {
    const { home, spaceId } = await setUp("runs-none");
    // On Windows without ttasks-run.exe; elsewhere a service outside a delegated systemd unit.
    const runs = windows ? { runHelper: join(home, "missing", "ttasks-run.exe") } : undefined;
    const service = await start(home, runs);
    const probe = await service.runs.probe();
    expect(probe.available).toBe(false);
    if (probe.available) return;
    expect(probe.message.length).toBeGreaterThan(20);
    const task = await addTask(home, service, 1);
    const queued = await service.runs.start(
      spaceId,
      input(task),
      "runs-service-run-000003",
      agent(ANSWERS, home),
    );
    const done = await service.runs.ended(spaceId, queued.id);
    expect(done).toMatchObject({
      state: "succeeded",
      result: { text: "Found it in the export.", cleanup: "ended_found" },
    });
  });
});

/**
 * Process groups on no operating system: each agent says it is working, and answers and exits on the
 * interrupt or when `finish` is called. Every OS runs the tests that use them.
 */
function fakeBoxes() {
  const live = new Map<
    string,
    { stdout: PassThrough; stderr: PassThrough; exit: (e: AgentExit) => void }
  >();
  const say = (out: PassThrough, text: string, final: boolean) => {
    const event = final
      ? { type: "result", subtype: "success", is_error: false, result: text }
      : { type: "assistant", message: { content: [{ type: "text", text }] } };
    out.write(`${JSON.stringify(event)}\n`);
  };
  const end = (name: string, text: string | undefined): boolean => {
    const box = live.get(name);
    if (box === undefined) return false;
    live.delete(name);
    if (text !== undefined) say(box.stdout, text, true);
    box.exit({ code: 0, signal: null });
    box.stdout.end();
    box.stderr.end();
    return true;
  };
  let pid = 4_000;
  const groups: ProcessGroups = {
    probe: () => Promise.resolve({ available: true, kind: "job" }),
    kind: () => Promise.resolve("job" as const),
    start: (spec) => {
      let exit!: (e: AgentExit) => void;
      const exited = new Promise<AgentExit>((resolve) => {
        exit = resolve;
      });
      const box = { stdout: new PassThrough(), stderr: new PassThrough(), exit };
      live.set(spec.name, box);
      say(box.stdout, "Still looking.", false);
      pid += 1;
      const child: StartedAgent = {
        name: spec.name,
        pid,
        stdin: new PassThrough(),
        stdout: box.stdout,
        stderr: box.stderr,
        exited,
      };
      return Promise.resolve(child);
    },
    interrupt: (name) => Promise.resolve(end(name, "Stopped with what was found.")),
    kill: (name) => {
      end(name, undefined);
      return Promise.resolve();
    },
    confirmEmpty: (name) =>
      Promise.resolve(live.has(name) ? { state: "occupied", detail: "alive" } : { state: "empty" }),
    recover: (name) => {
      end(name, undefined);
      return Promise.resolve({ state: "empty" });
    },
  };
  return { groups, live, finish: (name: string) => end(name, "Found it in the export.") };
}

describe("[A4.3.11.9.run.folder] a queued run checks the folder a launch of its task would use, right before it starts", () => {
  test("a task whose folder went is refused as folder_gone and nothing starts; a task without a folder runs", async () => {
    const { root, home, spaceId } = await setUp("runs-folder");
    const boxes = fakeBoxes();
    const service = await start(home, { groups: boxes.groups });
    const placed = await addTask(home, service, 1);
    const plain = await addTask(home, service, 2);
    const folder = join(root, "work", "portal");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    await opCall(
      service.ops,
      { class: "cli-interactive", env: {} },
      {
        op: "folder.manage",
        input: { action: "set", task: placed, folder, request_id: "runs-folder-set-000001" },
        space: spaceId,
      },
    );
    rmSync(folder, { recursive: true });

    const command = agent(ANSWERS, home);
    const gone = await service.runs.start(
      spaceId,
      input(placed),
      "runs-folder-run-000001",
      command,
    );
    expect(
      await runUntil(service, spaceId, gone.id, (r) => r.state !== "queued", "the check"),
    ).toMatchObject({ state: "failed", reason: "folder_gone" });
    expect(boxes.live.size).toBe(0);

    const runs = await service.runs.start(spaceId, input(plain), "runs-folder-run-000002", command);
    await runUntil(
      service,
      spaceId,
      runs.id,
      (r) => r.state === "running",
      "the run in the work folder",
    );
    boxes.finish(runs.id);
    expect(await service.runs.ended(spaceId, runs.id)).toMatchObject({ state: "succeeded" });
  }, 120_000);
});

describe("[A4.3.11.9.run.stop-unknown] Stop of a run whose processes were not confirmed ended ends them by force", () => {
  test("a process that outlived the kill leaves the run unknown; once it can be ended, Stop settles the run as it ended", async () => {
    const { home, spaceId } = await setUp("runs-unknown");
    const boxes = fakeBoxes();
    // What the agent left survives the run's own kill, until it is ended by its name.
    const left = new Set<string>();
    const groups: ProcessGroups = {
      ...boxes.groups,
      start: async (spec) => {
        left.add(spec.name);
        return boxes.groups.start(spec);
      },
      confirmEmpty: (name, options) =>
        left.has(name)
          ? Promise.resolve({ state: "occupied", detail: "left" })
          : boxes.groups.confirmEmpty(name, options),
      recover: (name, options) => {
        left.delete(name);
        return boxes.groups.recover(name, options);
      },
    };
    const service = await start(home, {
      groups,
      times: { stopGraceMs: 500, confirmMs: 200, closeMs: 200 },
    });
    const task = await addTask(home, service, 1);
    const run = await service.runs.start(
      spaceId,
      input(task),
      "runs-unknown-run-000001",
      agent(ANSWERS, home),
    );
    await runUntil(service, spaceId, run.id, (r) => r.state === "running", "the run");
    await service.runs.stop(spaceId, run.id);
    await runUntil(service, spaceId, run.id, (r) => r.state === "unknown", "the run unknown");
    expect(await service.runs.stop(spaceId, run.id)).toMatchObject({
      state: "cancelled",
      result: { text: "Stopped with what was found." },
    });
  }, 120_000);
});

describe("[A4.3.11.9.run.update-hold] an update's hold over the local endpoint: what blocks it, nothing new starts, Stop on request, and the hold goes with its connection", () => {
  test("a working run comes with what it said so far and since when it is quiet; a run being stopped is not quiet, and one that waits said nothing", async () => {
    const { home, spaceId } = await setUp("runs-live");
    const boxes = fakeBoxes();
    const service = await start(home, { groups: boxes.groups });
    const task = await addTask(home, service, 1);
    const command = agent(ANSWERS, home);
    const first = await service.runs.start(spaceId, input(task), "runs-live-run-000001", command);
    const running = await runUntil(service, spaceId, first.id, (r) => r.state === "running", "it");
    const live = await waitFor(
      () => {
        const now = service.runs.live(running, served(service, spaceId));
        return now.said === undefined ? undefined : now;
      },
      15_000,
      "what it said",
    );
    expect(live.said).toEqual({ text: "Still looking.", final: false, cut: false });
    expect(typeof live.quietSince).toBe("number");
    // The host still holds the run while its Stop is on its way: it is stopping, not quiet.
    const stopping = service.runs.live(
      { ...running, state: "cancelling" },
      served(service, spaceId),
    );
    expect(stopping).not.toHaveProperty("quietSince");
    expect(stopping.said?.text).toBe("Still looking.");
    expect(
      service.runs.live({ ...running, state: "queued" }, served(service, spaceId)),
    ).not.toHaveProperty("said");
    boxes.finish(first.id);
    const ended = await service.runs.ended(spaceId, first.id);
    expect(ended).toMatchObject({ state: "succeeded" });
    // An ended run's record says it all.
    expect(
      ended === undefined ? undefined : service.runs.live(ended, served(service, spaceId)),
    ).toEqual({});
  }, 60_000);

  test("the hold names the running run with its task, a new run waits with the reason update, stop_held stops the run with its answer, and closing the hold's connection lets the queue move", async () => {
    const { home, spaceId } = await setUp(
      "runs-hold",
      "\n[runs]\nmax_minutes = 7\nmax_quiet_minutes = 3\n",
    );
    const boxes = fakeBoxes();
    const service = await start(home, { groups: boxes.groups });
    const task = await addTask(home, service, 1);
    const other = await addTask(home, service, 2);
    const command = agent(ANSWERS, home);
    const first = await service.runs.start(spaceId, input(task), "runs-hold-run-000001", command);
    await runUntil(service, spaceId, first.id, (r) => r.state === "running", "the first run");

    // An agent's shell may not hold runs back: the update restarts the service.
    const agentSession = await classSession(home, service.endpoint.path, "cli-agent", {
      CLAUDECODE: "1",
    });
    await expect(agentSession.call("runs/hold", {}, { timeoutMs: 10_000 })).rejects.toMatchObject({
      data: { code: "forbidden" },
    });
    agentSession.close();

    const updater = await classSession(home, service.endpoint.path, "cli-script");
    const told: unknown[][] = [];
    updater.onNotification = (method, params) => {
      if (method === "runs/blocking") told.push((params as { runs: unknown[] }).runs);
    };
    const holding = updater.call("runs/hold", {}).then(
      () => "answered",
      () => "ended",
    );
    await waitFor(() => (told.length > 0 ? true : undefined), 15_000, "what blocks the update");
    expect(told[0]).toEqual([
      expect.objectContaining({ space: spaceId, run: first.id, state: "running" }),
    ]);
    const blocker = (told[0] as { task: unknown; space_name: unknown }[])[0];
    expect(blocker?.task).toMatch(/^[A-Z]+-\d+$/);
    expect(typeof blocker?.space_name).toBe("string");

    // A run queued meanwhile waits, and says why. Without limits of its own it takes [runs]'s.
    const unlimited: Partial<Omit<NewRun, "machine">> & Omit<NewRun, "machine" | "limits"> =
      input(other);
    delete unlimited.limits;
    const second = await service.runs.start(spaceId, unlimited, "runs-hold-run-000002", command);
    expect(second.limits).toMatchObject({ wallMs: 7 * 60_000, idleMs: 3 * 60_000 });
    await waitFor(
      () =>
        service.runs.live(second, served(service, spaceId)).waiting === "update" ? true : undefined,
      15_000,
      "the reason it waits",
    );
    expect((await service.runs.read(spaceId, second.id))?.state).toBe("queued");

    // The person said: stop the runs.
    const asker = await classSession(home, service.endpoint.path, "cli-script");
    const left = (await asker.call("runs/stop_held", {}, { timeoutMs: 60_000 })) as {
      runs: unknown[];
    };
    asker.close();
    expect(left.runs).toEqual([]);
    expect(await service.runs.read(spaceId, first.id)).toMatchObject({
      state: "cancelled",
      result: { text: "Stopped with what was found." },
    });
    await waitFor(
      () => (told.at(-1)?.length === 0 ? true : undefined),
      15_000,
      "nothing blocks any more",
    );
    expect((await service.runs.read(spaceId, second.id))?.state).toBe("queued");

    // The updater goes, and its hold with its connection: the queue moves.
    updater.close();
    expect(await holding).toBe("ended");
    await runUntil(service, spaceId, second.id, (r) => r.state === "running", "the second run");

    // The updater's own client: the running run, by its task; nothing once the service stopped.
    // Its environment carries no agent's marker: the update is the person's.
    const env = {};
    const hold = await holdRuns(service.layout.state, service.installId, env, 15_000);
    if (hold === undefined || hold === "silent") throw new Error(`no hold: ${String(hold)}`);
    expect(hold.blocking()).toEqual([expect.objectContaining({ state: "running" })]);
    expect(hold.blocking()[0]?.task).toMatch(/^[A-Z]+-\d+$/);
    hold.release();
    boxes.finish(second.id);
    expect(await service.runs.ended(spaceId, second.id)).toMatchObject({ state: "succeeded" });
    await service.stop();
    expect(await holdRuns(service.layout.state, service.installId, env, 15_000)).toBeUndefined();
  }, 120_000);
});

describe("[A4.3.11.9.run.restored] the runs a backup held open never start or go on after a claim or a restore in place", () => {
  /** Fake process groups that count the agents started. */
  const counted = () => {
    const boxes = fakeBoxes();
    const started: string[] = [];
    const groups: ProcessGroups = {
      ...boxes.groups,
      start: (spec) => {
        started.push(spec.name);
        return boxes.groups.start(spec);
      },
    };
    return { ...boxes, groups, started };
  };

  /**
   * A space whose backup holds a working run and a queued one, which the person then finished and
   * stopped in the space itself: the backup's name and both runs.
   */
  async function backedUpRuns(label: string) {
    const set = await setUp(label, "\n[runs]\nat_once = 1\n");
    const boxes = counted();
    const service = await start(set.home, { groups: boxes.groups });
    const command = agent(ANSWERS, set.home);
    const working = await service.runs.start(
      set.spaceId,
      input(await addTask(set.home, service, 1)),
      `${label}-run-000001`,
      command,
    );
    await runUntil(service, set.spaceId, working.id, (r) => r.state === "running", "working");
    const queued = await service.runs.start(
      set.spaceId,
      input(await addTask(set.home, service, 2)),
      `${label}-run-000002`,
      command,
    );
    expect((await service.runs.read(set.spaceId, queued.id))?.state).toBe("queued");
    const user = await classSession(set.home, service.endpoint.path, "cli-interactive");
    const listed = (await user.call("space/list", {}, { timeoutMs: 60_000 })) as {
      spaces: { folder: string }[];
    };
    const folder = listed.spaces[0]?.folder ?? "";
    const backup = (await user.call("space/backup", { space: folder }, { timeoutMs: 60_000 })) as {
      backup: { name: string };
    };
    // In the space itself, the queued run is stopped and the working one finishes.
    expect(await service.runs.stop(set.spaceId, queued.id)).toMatchObject({ state: "cancelled" });
    boxes.finish(working.id);
    expect(await service.runs.ended(set.spaceId, working.id)).toMatchObject({
      state: "succeeded",
    });
    return { ...set, boxes, service, user, folder, backup: backup.backup.name, working, queued };
  }

  test("a claimed copy settles its backup's working and queued runs as restored and starts neither; the runs the claimed space queued itself are recovered and tried over a restart as before", async () => {
    const w = await backedUpRuns("runs-claim");
    const { service, user, spaceId } = w;
    await user.call("space/close", { space: w.folder }, { timeoutMs: 60_000 });
    const copy = join(w.root, "spaces", "mira-copy");
    await user.call(
      "space/restore",
      { backup: w.backup, to: copy, of: w.folder },
      { timeoutMs: 60_000 },
    );
    const before = w.boxes.started.length;
    await user.call("space/claim", { space: copy }, { timeoutMs: 60_000 });
    await service.runs.tick();
    await service.runs.tick();
    expect(await service.runs.read(spaceId, w.queued.id)).toMatchObject({
      state: "failed",
      reason: "restored",
    });
    expect(await service.runs.read(spaceId, w.working.id)).toMatchObject({
      state: "failed",
      reason: "restored",
    });
    expect(w.boxes.started.length).toBe(before);

    // The claimed space's own runs: one working, one queued behind it, over a restart.
    const command = agent(ANSWERS, w.home);
    const own = await service.runs.start(
      spaceId,
      input(await addTask(w.home, service, 3)),
      "runs-claim-run-000003",
      command,
    );
    await runUntil(service, spaceId, own.id, (r) => r.state === "running", "its own run");
    const next = await service.runs.start(
      spaceId,
      input(await addTask(w.home, service, 4)),
      "runs-claim-run-000004",
      command,
    );
    user.close();
    await service.stop();
    const again = await start(w.home, { groups: w.boxes.groups });
    await again.runs.tick();
    const ended = await runUntil(again, spaceId, own.id, (r) => r.state !== "running", "recovery");
    expect(ended).toMatchObject({ state: "failed", reason: "service_ended" });
    // The queued one is tried as any queued run is after a restart: this fixture's agent command
    // belonged to the stopped service, so its start fails, and it is never `restored`.
    await again.runs.tick();
    const tried = await runUntil(again, spaceId, next.id, (r) => r.state !== "queued", "a start");
    expect(tried).toMatchObject({ state: "failed", reason: "spawn_failed" });
  }, 120_000);

  test("a restored copy that is not claimed lists the backup's open runs as recorded, with nothing the machine knows of them now, and starts none", async () => {
    const w = await backedUpRuns("runs-copy");
    const { user } = w;
    await user.call("space/close", { space: w.folder }, { timeoutMs: 60_000 });
    const copy = join(w.root, "spaces", "mira-copy");
    await user.call(
      "space/restore",
      { backup: w.backup, to: copy, of: w.folder },
      { timeoutMs: 60_000 },
    );
    await user.call("space/open", { path: copy }, { timeoutMs: 60_000 });
    const before = w.boxes.started.length;
    const listed = (await user.call("runs/list", { space: copy }, { timeoutMs: 60_000 })) as {
      runs: { id: string; state: string; waiting?: string; quiet_since?: number }[];
    };
    const byId = new Map(listed.runs.map((run) => [run.id, run]));
    expect(byId.get(w.working.id)).toMatchObject({ state: "recorded" });
    expect(byId.get(w.queued.id)).toMatchObject({ state: "recorded", started_at: null });
    for (const run of listed.runs) {
      expect(run).not.toHaveProperty("waiting");
      expect(run).not.toHaveProperty("quiet_since");
    }
    // The working run's answer in the space itself came after the backup: the copy has none.
    const shown = (await user.call(
      "runs/show",
      { space: copy, run: w.working.id },
      { timeoutMs: 60_000 },
    )) as { state: string; answer: string | null };
    expect(shown).toMatchObject({ state: "recorded", answer: null });
    expect(w.boxes.started.length).toBe(before);
    user.close();
  }, 120_000);

  test("a backup claimed under another machine's identity settles the runs the first machine left open as restored and starts none", async () => {
    const w = await backedUpRuns("runs-elsewhere");
    const { user, spaceId } = w;
    await user.call("space/close", { space: w.folder }, { timeoutMs: 60_000 });
    const copy = join(w.root, "spaces", "mira-copy");
    await user.call(
      "space/restore",
      { backup: w.backup, to: copy, of: w.folder },
      { timeoutMs: 60_000 },
    );
    user.close();
    await w.service.stop();
    // The service starts again as another machine, which claims the copy.
    writeFileSync(
      join(stateOf(w.home), "machine.json"),
      JSON.stringify({
        machine_id: newId("m"),
        name: "fixture-other-machine",
        created_at: "2026-11-16T08:00:00.000Z",
      }),
      { mode: 0o600 },
    );
    const other = await start(w.home, { groups: w.boxes.groups });
    const person = await classSession(w.home, other.endpoint.path, "cli-interactive");
    const before = w.boxes.started.length;
    await person.call("space/claim", { space: copy }, { timeoutMs: 60_000 });
    await other.runs.tick();
    await other.runs.tick();
    expect(await other.runs.read(spaceId, w.queued.id)).toMatchObject({
      state: "failed",
      reason: "restored",
    });
    expect(await other.runs.read(spaceId, w.working.id)).toMatchObject({
      state: "failed",
      reason: "restored",
    });
    expect(w.boxes.started.length).toBe(before);
    person.close();
  }, 120_000);

  test("a restore in place settles the backup's working and queued runs as restored and starts neither", async () => {
    const w = await backedUpRuns("runs-in-place");
    const { service, user, spaceId } = w;
    const before = w.boxes.started.length;
    await user.call("space/restore", { backup: w.backup, space: w.folder }, { timeoutMs: 60_000 });
    await service.runs.tick();
    await service.runs.tick();
    expect(await service.runs.read(spaceId, w.queued.id)).toMatchObject({
      state: "failed",
      reason: "restored",
    });
    expect(await service.runs.read(spaceId, w.working.id)).toMatchObject({
      state: "failed",
      reason: "restored",
    });
    expect(w.boxes.started.length).toBe(before);
    user.close();
  }, 120_000);
});

describe("[A4.3.11.9.run.routine-look] a round reads machine.toml's run settings only for an agent routine it can claim", () => {
  test("a space with no routine reads none; one whose routine's agent is here reads them once and asks for its claim", async () => {
    const groups: ProcessGroups = {
      kind: () => Promise.resolve("job" as const),
      probe: () => Promise.resolve({ available: true, kind: "job" }),
      start: () => Promise.reject(new Error("no runs here")),
      interrupt: () => Promise.resolve(false),
      kill: () => Promise.resolve(),
      confirmEmpty: () => Promise.resolve({ state: "empty" }),
      recover: () => Promise.resolve({ state: "empty" }),
    };
    let reads = 0;
    const claims: unknown[] = [];
    const routines: Record<string, unknown>[] = [];
    // The host's making starts with the writer's actor: refused, so no space is hosted.
    const writer = () => ({
      actor: () => Promise.reject(new Error("closed")),
      submit: (request: unknown) => {
        claims.push(request);
        return Promise.resolve({ status: "unchanged" });
      },
    });
    const reader = {
      transaction: () => Promise.resolve([{ ref_prefix: "M" }, routines]),
    };
    const space = (w: unknown, r?: unknown) =>
      ({ id: newId("sp"), state: "open", writer: w, reader: r }) as unknown as ServedSpace;
    let spaces: ServedSpace[] = [];
    const instance = {
      id: "claude-work",
      target: "claude-cli",
      exec: process.execPath,
      enabled: true,
    };
    const service = new RunService({
      groups,
      machine: newId("m"),
      stateDir: join(tmpdir(), "ttasks-runs-unused"),
      platform: process.platform,
      spaces: () => spaces,
      log: { log: () => undefined } as unknown as Logger,
      settings: () => {
        reads += 1;
        return { limits: { concurrent: 1 } } as never;
      },
      agents: { instances: () => [instance] } as never,
    });
    const settledRound = async () => {
      await service.tick();
      for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    try {
      // The supervisor's own round reads its limits: what the routines' look adds is measured.
      await settledRound();
      const round = reads;
      spaces = [space(writer(), reader)];
      await settledRound();
      expect({ added: reads - 2 * round, claims: claims.length }).toEqual({ added: 0, claims: 0 });
      routines.push({
        id: newId("t"),
        title: "Fixture read the mail",
        ref: 1,
        instance: "claude-work",
        due_at: Date.parse("2026-12-07T07:00:00+01:00"),
        enabled_by: newId("ac"),
        attempts: 0,
      });
      await settledRound();
      expect({ added: reads - 3 * round, claims: claims.length }).toEqual({ added: 1, claims: 1 });
    } finally {
      await service.close();
    }
  });
});

describe("[A7.3.12.page.close.runs] the page's Close of a space with background runs working asks first", () => {
  test("Close answers with the space's runs and closes nothing; Close with stop closes it and its runs end", async () => {
    const { home, spaceId } = await setUp("runs-page-close");
    const boxes = fakeBoxes();
    const service = await startService({
      env: serviceEnv(home),
      identity: () => ({ root: false, elevated: false, package: null }),
      say: () => undefined,
      http: { ports: [0], persist: false },
      runs: { groups: boxes.groups },
    });
    running.push(service);
    await service.spacesSettled;
    const task = await addTask(home, service, 1);
    const run = await service.runs.start(
      spaceId,
      input(task),
      "runs-page-close-000001",
      agent(ANSWERS, home),
    );
    await runUntil(service, spaceId, run.id, (r) => r.state === "running", "the run");

    const user = await classSession(home, service.endpoint.path, "cli-interactive");
    const { token } = await signIn({ user: () => Promise.resolve(user) });
    user.close();
    const port = service.status().http?.port ?? 0;
    const page = async (path: string, body: unknown) =>
      (JSON.parse((await post(port, path, body, { token })).body) as { result?: unknown }).result;
    const listed = (await page("/api/v1/space/list", {})) as {
      spaces: { id: string; copy?: string }[];
    };
    const copy = listed.spaces.find((s) => s.id === spaceId)?.copy;

    expect(await page("/api/v1/space/close", { space: spaceId, copy })).toEqual({
      id: spaceId,
      closed: false,
      runs: 1,
    });
    expect((await service.runs.read(spaceId, run.id))?.state).toBe("running");

    const closed = (await page("/api/v1/space/close", { space: spaceId, copy, stop: true })) as {
      id?: string;
      folder?: unknown;
    };
    expect(closed.id).toBe(spaceId);
    expect(typeof closed.folder).toBe("string");
    await waitFor(
      async () => ((await service.runs.blocking()).length === 0 ? true : undefined),
      30_000,
      "the closed space's run ends",
      250,
    );
  }, 120_000);
});

describe("[A1.5.attachments.run] a run's request brings the person's files into the run's folder", () => {
  test("each file is copied there before the agent starts, the brief names it there, and a repeat brings the same files", async () => {
    const { home, spaceId } = await setUp("runs-files");
    const boxes = fakeBoxes();
    // What each run's agent was told on its input, by the run's ID.
    const told = new Map<string, string>();
    const groups: ProcessGroups = {
      ...boxes.groups,
      start: async (spec) => {
        const child = await boxes.groups.start(spec);
        child.stdin.on("data", (chunk: Buffer) =>
          told.set(spec.name, (told.get(spec.name) ?? "") + chunk.toString("utf8")),
        );
        return child;
      },
    };
    const briefSaying = (id: string, ...texts: string[]) =>
      waitFor(
        () => {
          const brief = told.get(id) ?? "";
          return texts.every((text) => brief.includes(text)) ? brief : undefined;
        },
        30_000,
        "the agent's brief",
      );
    // TTasks's own command, which the agent's tools file names: any program will do here.
    const service = await startService({
      env: serviceEnv(home),
      identity: () => ({ root: false, elevated: false, package: null }),
      say: () => undefined,
      runs: { groups },
      launch: { shimCommand: [process.execPath] },
      http: { ports: [0], persist: false },
    });
    running.push(service);
    await service.spacesSettled;
    const task = await addTask(home, service, 1);
    const { writer, folder } = served(service, spaceId);
    if (writer === undefined || folder === undefined) throw new Error("the space is not open");
    const publish = async (bytes: Buffer) => {
      await writer.publishFile(await receiveFile(folder, Readable.from([bytes])));
      return { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
    };
    const shot = Buffer.from("A screenshot, as fixture bytes.\n");
    const asked = {
      task,
      request: "What is wrong in ![shot.png](attachment:1)?",
      uploads: [{ ...(await publish(shot)), name: "shot.png" }],
      requestId: "runs-files-run-000001",
    };
    const run = await service.runs.queueTask(spaceId, asked);
    const copy = join(stateOf(home), RUNS_FOLDER, run.id, "files", "shot.png");
    const inJson = JSON.stringify(copy).slice(1, -1);
    // The request names the file where the person put it, by its copy; the list names it too.
    await briefSaying(run.id, `What is wrong in ![shot.png](${inJson})?`, `- ${inJson}`);
    // The agent is told only once the copy is complete.
    expect(readFileSync(copy)).toEqual(shot);
    // The page's list of the task's runs names the run's files.
    const listed = await service.http?.app.launches.runs(spaceId, { task });
    expect(listed?.find((r) => r.id === run.id)?.files).toMatchObject([
      { name: "shot.png", type: "application/octet-stream", size: shot.length },
    ]);

    // The same request again is the same run; under the same ID with another file, it is refused.
    expect((await service.runs.queueTask(spaceId, asked)).id).toBe(run.id);
    const other = { ...(await publish(Buffer.from("Another file.\n"))), name: "shot.png" };
    for (const uploads of [[other], [{ ...asked.uploads[0], name: "renamed.png" }]]) {
      await expect(
        service.runs.queueTask(spaceId, { ...asked, uploads: uploads as typeof asked.uploads }),
      ).rejects.toMatchObject({ code: "request_id_conflict" });
    }

    // A file lost from the space before its run starts: the run starts, and its brief says so.
    const log = Buffer.from("A log, as fixture bytes.\n");
    const next = await service.runs.queueTask(spaceId, {
      task,
      request: "And this one?",
      uploads: [{ ...(await publish(log)), name: "app.log" }],
      requestId: "runs-files-run-000002",
    });
    rmSync(storedPath(folder, createHash("sha256").update(log).digest("hex")));
    boxes.finish(run.id);
    expect(await service.runs.ended(spaceId, run.id)).toMatchObject({ state: "succeeded" });
    await briefSaying(next.id, "- app.log (not available: lost from this space)");
    boxes.finish(next.id);
    expect(await service.runs.ended(spaceId, next.id)).toMatchObject({ state: "succeeded" });
  }, 120_000);
});

describe("[A4.3.11.9.run.routine-choice] an agent's routine's runs start with the person's choice for it, and leave what Run uses elsewhere", () => {
  test("Run now takes the routine's model and access, a change since, and none as the app's default; a run that names a part keeps the rest of the routine's", async () => {
    const { home, spaceId } = await setUp("runs-routine-choice");
    const service = await start(home, { groups: fakeBoxes().groups });
    let n = 0;
    let seen: string | undefined;
    const person = async (op: string, input: Record<string, unknown>) => {
      const answer = (await opCall(
        service.ops,
        { class: "cli-interactive", env: {} },
        {
          op,
          input: {
            ...input,
            ...(seen === undefined ? {} : { base: seen }),
            request_id: `routine-choice-${String((n += 1)).padStart(6, "0")}`,
          },
          space: spaceId,
        },
      )) as { as_of: string; routine: { id: string; model?: string } };
      seen = answer.as_of;
      return answer;
    };
    const made = await person("routine.manage", {
      action: "make",
      title: "Fixture read the mail",
      rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=8;BYMINUTE=0",
      tz: "Europe/Amsterdam",
      agent: "claude-work",
      words: "Fixture read the new mail and add a task for what needs me.",
      choice: { model: "model-small", effort: "low", permission: "read-only" },
    });
    expect(made.routine.model).toBe("model-small");
    const task = made.routine.id;
    const runNow = (id: string, more: Record<string, unknown> = {}) =>
      service.runs.queueTask(spaceId, {
        task,
        instance: "claude-work",
        request: null,
        requestId: id,
        ...more,
      });
    const ran = ({ model, effort, permission }: RunRecord) => ({ model, effort, permission });

    const launches = new UiLaunches({
      host: service.ops,
      port: undefined,
      log: () => undefined,
      changed: () => undefined,
    });
    const before = await launches.last(spaceId);
    const first = await runNow("routine-choice-run-000001");
    expect(ran(first)).toEqual({ model: "model-small", effort: "low", permission: "read-only" });
    // The routine's choice stays the routine's: a project's Run still uses the person's last run.
    expect(await launches.last(spaceId)).toEqual(before);
    // The same press again is the same run.
    expect((await runNow("routine-choice-run-000001")).id).toBe(first.id);
    await service.runs.stop(spaceId, first.id);

    // A run that names only its model stays read-only, and keeps the routine's effort.
    const named = await runNow("routine-choice-run-000003", { model: "model-other" });
    expect(ran(named)).toEqual({ model: "model-other", effort: "low", permission: "read-only" });
    await service.runs.stop(spaceId, named.id);
    // A run that names only its access keeps the routine's model.
    const access = await runNow("routine-choice-run-000005", { permission: "auto-edit" });
    expect(ran(access)).toEqual({ model: "model-small", effort: "low", permission: "auto-edit" });
    await service.runs.stop(spaceId, access.id);

    await person("routine.manage", {
      action: "change",
      routine: task,
      choice: { model: "model-large" },
    });
    const changed = await runNow("routine-choice-run-000002");
    expect(ran(changed)).toEqual({
      model: "model-large",
      effort: undefined,
      permission: "full-access",
    });
    await service.runs.stop(spaceId, changed.id);

    await person("routine.manage", { action: "change", routine: task, choice: {} });
    expect(ran(await runNow("routine-choice-run-000004"))).toEqual({
      model: undefined,
      effort: undefined,
      permission: "full-access",
    });
  }, 120_000);

  test("its claim asks for the choice as the routine's window shows it: less a model, effort or option its agent no longer offers; a routine without one runs as before", async () => {
    const claims: { input: { run: Record<string, unknown> } }[] = [];
    const routines: Record<string, unknown>[] = [];
    const served = {
      id: newId("sp"),
      writer: {
        submit: (request: { input: { run: Record<string, unknown> } }) => {
          claims.push(request);
          return Promise.resolve({ status: "applied" });
        },
      },
      reader: { transaction: () => Promise.resolve([{ ref_prefix: "M" }, routines]) },
    } as unknown as ServedSpace;
    let listed: readonly RunModel[] | undefined;
    let asking = false;
    const look = {
      agents: {
        instances: () => [
          { id: "claude-work", target: "claude-cli", exec: process.execPath, enabled: true },
        ],
      } as never,
      machine: newId("m"),
      times: () => ({}),
      models: () => listed,
      asking: () => asking,
    };
    const routine = (choice: string | null) => ({
      id: newId("t"),
      title: "Fixture read the mail",
      ref: 1,
      instance: "claude-work",
      choice,
      due_at: Date.parse("2026-12-07T08:00:00+01:00"),
      enabled_by: newId("ac"),
      attempts: 0,
    });
    const asked = async (choice: string | null) => {
      routines.splice(0, routines.length, routine(choice));
      claims.length = 0;
      await claimRoutines(served, look);
      const { model, effort, options, permission } = claims[0]?.input.run ?? {};
      return { model, effort, options, permission };
    };
    const small = JSON.stringify({
      model: "model-small",
      effort: "low",
      options: { fast: true },
      permission: "auto-edit",
    });

    // While the first ask of the agent's models is on its way, the time waits for its answer.
    asking = true;
    expect(await asked(small)).toEqual({
      model: undefined,
      effort: undefined,
      options: undefined,
      permission: undefined,
    });
    expect(claims).toEqual([]);
    // A routine without a model does not wait for it.
    expect((await asked(JSON.stringify({ permission: "read-only" }))).permission).toBe("read-only");
    // An app that could not say: the model is asked as chosen, with no option it cannot show.
    asking = false;
    expect(await asked(small)).toEqual({
      model: "model-small",
      effort: "low",
      options: undefined,
      permission: "auto-edit",
    });
    listed = [{ id: "model-small", name: "Small", efforts: ["low"], options: { fast: false } }];
    expect(await asked(small)).toEqual({
      model: "model-small",
      effort: "low",
      options: { fast: true },
      permission: "auto-edit",
    });
    // The model stays, but no longer offers that effort or Fast: both go.
    listed = [{ id: "model-small", name: "Small", efforts: ["high"] }];
    expect(await asked(small)).toEqual({
      model: "model-small",
      effort: undefined,
      options: undefined,
      permission: "auto-edit",
    });
    // A model its agent no longer lists: the app's default, with the access chosen.
    listed = [{ id: "model-large", name: "Large" }];
    expect(await asked(small)).toEqual({
      model: undefined,
      effort: undefined,
      options: undefined,
      permission: "auto-edit",
    });
    expect(await asked(null)).toEqual({
      model: undefined,
      effort: undefined,
      options: undefined,
      permission: "full-access",
    });
  });
});

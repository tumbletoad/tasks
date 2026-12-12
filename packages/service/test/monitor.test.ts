// The Agent Monitor's child against the test kit's fake TTAM Core, which answers from TTAM's own
// recorded conversations: every rule of the conversation, every way the fake misbehaves, and after
// each test no fake left running. Nothing here starts a real monitor.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DetectHost } from "@ttasks/launch";
import { fakeTtam, readJsonLines, TTAM_CONVERSATIONS } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { Logger } from "../src/hub/log.ts";
import {
  findMonitor,
  Monitor,
  type MonitorAnswer,
  type MonitorCommand,
  type MonitorTimes,
} from "../src/monitor/index.ts";
import type { KnownHome } from "../src/monitor/homes.ts";

/** Long enough never to fire in a test that does not wait for it, however loaded the machine. */
const NEVER: Partial<MonitorTimes> = {
  helloMs: 60_000,
  slowMs: 60_000,
  slowMaxMs: 60_000,
  answerMs: 120_000,
  idleMs: 600_000,
  killMs: 2_000,
  retryMs: [60_000],
};

const dirs: string[] = [];
const monitors: Monitor[] = [];

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Resolves once `ok()` holds, polled; fails the test after 30 s. */
async function until(ok: () => boolean): Promise<void> {
  const deadline = performance.now() + 30_000;
  while (!ok()) {
    if (performance.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

afterEach(async () => {
  for (const monitor of monitors.splice(0)) await monitor.close();
  for (const dir of dirs.splice(0)) {
    const pids = readJsonLines(join(dir, "fake.log")).map((line) => (line as { pid: number }).pid);
    for (const pid of new Set(pids)) await until(() => !alive(pid));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

interface Setup {
  readonly monitor: Monitor;
  readonly dir: string;
  readonly events: [string, Readonly<Record<string, unknown>>][];
  /** Each fake's PID, in the order they started. */
  readonly pids: () => number[];
  /** Each `get` the fakes read: its ID and usage. */
  readonly gets: () => { get: number; usage: string }[];
  /** Per fake, in the order they started: whether it got --live-usage. */
  readonly liveUsage: () => boolean[];
  /** Per fake, in the order they started: the homes it got, as `ID:LABEL=PATH`. */
  readonly homes: () => string[][];
  /** The fake's mode from now on (--control). */
  readonly mode: (mode: string) => void;
}

function setup(
  options: {
    mode?: string;
    conversation?: keyof typeof TTAM_CONVERSATIONS;
    times?: Partial<MonitorTimes>;
    command?: MonitorCommand;
    onChange?: (monitor: Monitor) => void;
    homes?: () => Promise<readonly KnownHome[]>;
    missing?: true;
  } = {},
): Setup {
  const dir = mkdtempSync(join(tmpdir(), "ttasks-monitor-"));
  dirs.push(dir);
  const log = join(dir, "fake.log");
  const control = join(dir, "mode.txt");
  writeFileSync(control, options.mode ?? "");
  const fake = fakeTtam({
    log,
    control,
    ...(options.conversation === undefined ? {} : { conversation: options.conversation }),
  });
  const events: Setup["events"] = [];
  const monitor: Monitor = new Monitor({
    command: () =>
      Promise.resolve(
        options.command ?? {
          ok: true,
          file: fake.file,
          args: fake.args,
          env: process.env,
          cwd: dir,
        },
      ),
    times: { ...NEVER, ...options.times },
    log: (event, fields) => events.push([event, fields]),
    onChange: () => options.onChange?.(monitor),
    ...(options.homes === undefined ? {} : { homes: options.homes }),
    ...(options.missing === undefined ? {} : { missing: options.missing }),
  });
  monitors.push(monitor);
  const lines = () =>
    readJsonLines(log) as {
      pid: number;
      liveUsage?: boolean;
      homes?: string[];
      get?: number;
      usage?: string;
    }[];
  return {
    monitor,
    dir,
    events,
    pids: () => [...new Set(lines().map((line) => line.pid))],
    gets: () =>
      lines().flatMap((line) =>
        line.get === undefined ? [] : [{ get: line.get, usage: line.usage ?? "" }],
      ),
    liveUsage: () =>
      lines().flatMap((line) => (line.liveUsage === undefined ? [] : [line.liveUsage])),
    homes: () => lines().flatMap((line) => (line.homes === undefined ? [] : [line.homes])),
    mode: (mode) => {
      writeFileSync(control, mode);
    },
  };
}

function snapshotOf(answer: MonitorAnswer) {
  if (!answer.ok) throw new Error(`no snapshot: ${JSON.stringify(answer.problem)}`);
  return answer.snapshot;
}

describe("[A5.agents.monitor] the monitor module speaks TTAM's line protocol", () => {
  test("it starts the child on the first ask, free to ask for live usage, reads its hello, and gets one snapshot per get", async () => {
    const { monitor, gets, pids, liveUsage } = setup();
    expect(monitor.status().state).toBe("off");
    expect(pids()).toEqual([]);
    const first = snapshotOf(await monitor.ask());
    expect(first).toMatchObject({ settling: true, usage: "cached", generation: 1 });
    expect(monitor.status()).toMatchObject({
      state: "ready",
      slow: false,
      build: { version: "0.1.0", build: "0123456789ab" },
      problem: null,
    });
    const second = snapshotOf(await monitor.ask("live"));
    expect(second).toMatchObject({ settling: false, usage: "live", generation: 2 });
    expect(gets()).toEqual([
      { get: 1, usage: "cached" },
      { get: 2, usage: "live" },
    ]);
    expect(pids()).toHaveLength(1);
    expect(liveUsage()).toEqual([true]);
  });

  test("asks while one request is out share the next one, sent after the answer: never busy", async () => {
    const { monitor, gets } = setup({ mode: "slow=200" });
    // Asks before the hello wait for it, and share the first request.
    const [early, alsoEarly] = await Promise.all([monitor.ask(), monitor.ask()]);
    expect(early).toBe(alsoEarly);
    expect(snapshotOf(early).generation).toBe(1);
    const a = monitor.ask();
    const b = monitor.ask();
    const c = monitor.ask("live");
    const [first, second, third] = await Promise.all([a, b, c]);
    expect(snapshotOf(first).generation).toBe(2);
    expect(second).toBe(third);
    expect(snapshotOf(second)).toMatchObject({ generation: 3, usage: "live" });
    expect(gets()).toEqual([
      { get: 1, usage: "cached" },
      { get: 2, usage: "cached" },
      { get: 3, usage: "live" },
    ]);
  });

  test("busy means ask again, with a new ID", async () => {
    const { monitor, gets } = setup({ mode: "busy" });
    expect(snapshotOf(await monitor.ask()).generation).toBe(1);
    expect(gets()).toEqual([
      { get: 1, usage: "cached" },
      { get: 2, usage: "cached" },
    ]);
  });

  test("a TTAM whose configuration has usage queries off answers a live get as cached", async () => {
    const { monitor } = setup({ conversation: "off" });
    expect(snapshotOf(await monitor.ask("live"))).toMatchObject({
      usage: "cached",
      settling: true,
    });
  });

  test("missing, or a build that does not understand its arguments and so does not fit", async () => {
    const missing = setup({ command: { ok: false } });
    expect(await missing.monitor.ask()).toEqual({
      ok: false,
      problem: { kind: "missing" },
    });

    const old = setup({ mode: "no_query" });
    const answer = { ok: false, problem: { kind: "does_not_fit", found: null } };
    expect(await old.monitor.ask()).toEqual(answer);
    // Kept until a page looks again: nothing is started meanwhile.
    expect(await old.monitor.ask()).toEqual(answer);
    expect(old.pids()).toHaveLength(1);
    old.monitor.recheck();
    expect(await old.monitor.ask()).toEqual(answer);
    expect(old.pids()).toHaveLength(2);
  });

  test("one the service found missing at its start is missing at once, and found when a page looks again", async () => {
    const late = setup({ missing: true });
    expect(late.monitor.status().problem).toEqual({ kind: "missing" });
    expect(await late.monitor.ask()).toEqual({ ok: false, problem: { kind: "missing" } });
    expect(late.pids()).toHaveLength(0);
    late.monitor.recheck();
    expect((await late.monitor.ask()).ok).toBe(true);
  });

  test("a hello with other versions does not fit, and names the build it found", async () => {
    for (const mode of ["version=9,2", "version=8,3", "version=4,1", "version=8,1"]) {
      const { monitor, pids } = setup({ mode });
      expect(await monitor.ask()).toEqual({
        ok: false,
        problem: { kind: "does_not_fit", found: { version: "0.1.0", build: "0123456789ab" } },
      });
      expect(await monitor.ask()).toMatchObject({ problem: { kind: "does_not_fit" } });
      expect(pids()).toHaveLength(1);
      expect(monitor.status().state).toBe("problem");
    }
  });

  test("a snapshot whose fields do not have their shape does not fit: never an empty answer", async () => {
    const { monitor } = setup({ mode: "bad_shape" });
    expect(await monitor.ask()).toMatchObject({
      ok: false,
      problem: { kind: "does_not_fit" },
    });
  });

  test("no hello in time, or another first line, fails the child", async () => {
    const silent = setup({ mode: "silent", times: { helloMs: 300 } });
    expect(await silent.monitor.ask()).toEqual({
      ok: false,
      problem: { kind: "failed", reason: "no_hello" },
    });
    const other = setup({ mode: "not_hello" });
    expect(await other.monitor.ask()).toMatchObject({ problem: { reason: "no_hello" } });
  });

  test("a line that is not JSON, or longer than 8 MiB, fails the child", async () => {
    for (const mode of ["garbage", "long"]) {
      const { monitor } = setup({ mode });
      expect(await monitor.ask()).toEqual({
        ok: false,
        problem: { kind: "failed", reason: "bad_output" },
      });
    }
  });

  test("an exit mid-answer fails the child; it is started again only after a wait, and only when asked", async () => {
    const { monitor, pids } = setup({ mode: "die", times: { retryMs: [400] } });
    const failed = { ok: false, problem: { kind: "failed", reason: "exited" } };
    expect(await monitor.ask()).toEqual(failed);
    expect(await monitor.ask()).toEqual(failed);
    expect(pids()).toHaveLength(1);
    expect(monitor.status()).toMatchObject({ state: "problem", problem: failed.problem });
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(pids()).toHaveLength(1);
    expect(await monitor.ask()).toEqual(failed);
    expect(pids()).toHaveLength(2);
  });

  test("a stalled answer marks the monitor slow first, then ends the child, killing what stays", async () => {
    let slowBeforeEnd = false;
    let answered = false;
    const { monitor, events } = setup({
      mode: "stall",
      times: { slowMs: 200, slowMaxMs: 200, answerMs: 600, killMs: 300 },
      onChange: (m) => {
        if (m.status().slow && !answered) slowBeforeEnd = true;
      },
    });
    const answer = await monitor.ask();
    answered = true;
    expect(answer).toEqual({ ok: false, problem: { kind: "failed", reason: "not_answering" } });
    expect(slowBeforeEnd).toBe(true);
    expect(monitor.status().slow).toBe(false);
    await until(() => events.some(([event]) => event === "monitor.ended"));
    expect(events).toContainEqual(["monitor.ended", { why: "not_answering", killed: true }]);
  });

  test("a child that failed is owned until it is gone: the next starts after it, close waits for both", async () => {
    const { monitor, events, pids } = setup({
      mode: "stall",
      times: { answerMs: 300, killMs: 1_000, retryMs: [0] },
    });
    const failed = { ok: false, problem: { kind: "failed", reason: "not_answering" } };
    expect(await monitor.ask()).toEqual(failed);
    expect(await monitor.ask()).toEqual(failed);
    await monitor.close();
    expect(pids()).toHaveLength(2);
    for (const pid of pids()) expect(alive(pid)).toBe(false);
    expect(events.map(([event]) => event)).toEqual([
      "monitor.started",
      "monitor.ended",
      "monitor.started",
      "monitor.ended",
    ]);
  });

  test("ten minutes after the last request the input is closed and TTAM ends by itself; output after the end is no answer", async () => {
    const { monitor, events, pids } = setup({ mode: "after_end", times: { idleMs: 300 } });
    expect(snapshotOf(await monitor.ask()).generation).toBe(1);
    await until(() => events.some(([event]) => event === "monitor.ended"));
    expect(events).toContainEqual(["monitor.ended", { why: "idle", killed: false }]);
    expect(monitor.status()).toMatchObject({ state: "off", problem: null });
    // A new process: its counters start again.
    expect(snapshotOf(await monitor.ask())).toMatchObject({ generation: 1, settling: true });
    expect(pids()).toHaveLength(2);
  });

  test("close ends the child with the service, killing it after two seconds when it stays", async () => {
    const { monitor, events, pids } = setup({ mode: "deaf", times: { killMs: 300 } });
    const asked = monitor.ask();
    await until(() => monitor.status().state === "ready");
    await monitor.close();
    expect(await asked).toEqual({ ok: false, problem: { kind: "failed", reason: "closed" } });
    expect(events).toContainEqual(["monitor.ended", { why: "closed", killed: true }]);
    for (const pid of pids()) expect(alive(pid)).toBe(false);
    expect(await monitor.ask()).toMatchObject({ problem: { reason: "closed" } });
  });

  test("when TTasks is killed, TTAM sees its input end and is gone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ttasks-monitor-"));
    dirs.push(dir);
    const fake = fakeTtam({ log: join(dir, "fake.log") });
    const parent = spawn(
      process.execPath,
      [fileURLToPath(new URL("./monitor-parent.ts", import.meta.url)), fake.file, ...fake.args],
      { cwd: dir, stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
    );
    try {
      let out = "";
      parent.stdout.setEncoding("utf8");
      parent.stdout.on("data", (chunk: string) => (out += chunk));
      await until(() => out.includes("\n"));
      expect(out).toBe("ok\n");
      const [pid] = readJsonLines(join(dir, "fake.log")).map((l) => (l as { pid: number }).pid);
      expect(pid !== undefined && alive(pid)).toBe(true);
      parent.kill("SIGKILL");
      await until(() => pid === undefined || !alive(pid));
    } finally {
      parent.kill("SIGKILL");
    }
  });

  test("nothing of a snapshot reaches the service log", async () => {
    const logs = mkdtempSync(join(tmpdir(), "ttasks-monitor-log-"));
    dirs.push(logs);
    const logger = new Logger({ dir: logs, stderr: false, level: "debug" });
    const fake = fakeTtam({ log: join(logs, "fake.log") });
    const monitor = new Monitor({
      command: () =>
        Promise.resolve({
          ok: true,
          file: fake.file,
          args: fake.args,
          env: process.env,
          cwd: logs,
        }),
      times: NEVER,
      log: (event, fields) => {
        logger.log(event, fields);
      },
    });
    monitors.push(monitor);
    for (let i = 0; i < 4; i++) snapshotOf(await monitor.ask(i % 2 === 0 ? "cached" : "live"));
    await monitor.close();
    const text = readFileSync(logger.path, "utf8");
    expect(text).toContain('"ev":"monitor.started"');
    expect(text).toContain('"ev":"monitor.ended"');
    const strings = new Set<string>();
    const collect = (value: unknown): void => {
      // Free text, not the schema's own words such as `started`, which a log event may share.
      if (typeof value === "string" && value.length >= 6 && !/^[a-z_]+$/u.test(value)) {
        strings.add(value);
      } else if (typeof value === "object" && value !== null) Object.values(value).forEach(collect);
    };
    for (const line of readFileSync(TTAM_CONVERSATIONS.on, "utf8").split("\n")) {
      if (line === "") continue;
      const record = JSON.parse(line) as { from: string; line?: string };
      if (record.from === "ttam" && record.line !== undefined) collect(JSON.parse(record.line));
    }
    expect(strings.size).toBeGreaterThan(50);
    expect([...strings].filter((s) => text.includes(s))).toEqual([]);
  });
});

describe("[A5.agents.fake-ttam] the fake ttam answers TTAM's recorded conversations as TTAM did", () => {
  for (const name of ["on", "off"] as const) {
    test(`query-usage-${name}`, async () => {
      const records = readFileSync(TTAM_CONVERSATIONS[name], "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map(
          (line) =>
            JSON.parse(line) as { from: string; line?: string; close?: string; exit?: number },
        );
      const dir = mkdtempSync(join(tmpdir(), "ttasks-fake-ttam-"));
      dirs.push(dir);
      const fake = fakeTtam({ conversation: name, log: join(dir, "fake.log") });
      // Recorded with usage queries allowed, as the service starts the monitor.
      const child = spawn(fake.file, [...fake.args, "query", "--live-usage"], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
      const got: string[] = [];
      let rest = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        rest += chunk;
        for (let at = rest.indexOf("\n"); at !== -1; at = rest.indexOf("\n")) {
          got.push(rest.slice(0, at));
          rest = rest.slice(at + 1);
        }
      });
      const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
      const expected: unknown[] = [];
      let pending = "";
      // The consumer's lines go out together up to TTAM's next line, as one write.
      for (const record of records) {
        if (record.from === "consumer" && record.line !== undefined) pending += `${record.line}\n`;
        else if (record.from === "consumer" && record.close === "input") {
          child.stdin.end(pending);
          pending = "";
        } else if (record.from === "ttam" && record.line !== undefined) {
          if (pending !== "") child.stdin.write(pending);
          pending = "";
          expected.push(JSON.parse(record.line));
          const count = expected.length;
          await until(() => got.length >= count);
        } else if (record.from === "ttam" && record.exit !== undefined) {
          if (pending !== "") child.stdin.end(pending);
          expect(await exited).toBe(record.exit);
        }
      }
      expect(got.map((line) => JSON.parse(line) as unknown)).toEqual(expected);
    });
  }

  test("`none` in its control file takes TTAM away: a fake that runs or is held ends, and the next start finds none", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ttasks-fake-ttam-"));
    dirs.push(dir);
    const control = join(dir, "mode");
    const log = join(dir, "fake.log");
    writeFileSync(control, "");
    const fake = fakeTtam({ control, log });
    // As the end-to-end tests' service finds it (tests/e2e/serve-entry.ts).
    const monitor = new Monitor({
      command: (): Promise<MonitorCommand> =>
        Promise.resolve(
          readFileSync(control, "utf8").trim() === "none"
            ? { ok: false }
            : { ok: true, file: fake.file, args: fake.args, env: process.env, cwd: dir },
        ),
      times: { ...NEVER, retryMs: [0] },
    });
    monitors.push(monitor);
    const pids = () => new Set(readJsonLines(log).map((line) => (line as { pid: number }).pid));
    const exited = { ok: false, problem: { kind: "failed", reason: "exited" } };
    const missing = { ok: false, problem: { kind: "missing" } };

    expect((await monitor.ask()).ok).toBe(true);
    writeFileSync(control, "none");
    expect(await monitor.ask()).toEqual(exited);
    expect(await monitor.ask()).toEqual(missing);

    monitor.recheck();
    writeFileSync(control, "hold");
    const held = monitor.ask();
    await until(() => pids().size === 2);
    writeFileSync(control, "none");
    expect(await held).toEqual(exited);
    expect(await monitor.ask()).toEqual(missing);
  });
});

describe("[A3.3.14.doctor.monitor] which monitor the service starts, and whether it fits", () => {
  const host = (
    platform: NodeJS.Platform,
    files: readonly string[],
  ): Pick<DetectHost, "platform" | "env" | "stat"> => ({
    platform,
    env: platform === "win32" ? { Path: "C:\\tools" } : { PATH: "/opt/bin" },
    stat: (path) => (files.includes(path) ? { kind: "file", executable: true } : undefined),
  });

  test("the TTAM Core of the service's own version folder, never a ttam on the PATH", () => {
    const files = ["/opt/bin/ttam", "/opt/bin/ttam-core", "/v/0.2.0/runtime/ttam-core"];
    expect(findMonitor(host("linux", files), "/home/fixture", undefined, "/v/0.2.0")).toEqual({
      ok: true,
      file: "/v/0.2.0/runtime/ttam-core",
      env: { PATH: "/opt/bin" },
      cwd: "/home/fixture",
    });
    expect(
      findMonitor(
        host("win32", ["C:\\v\\0.2.0\\runtime\\ttam-core.exe"]),
        "C:\\home",
        undefined,
        "C:\\v\\0.2.0",
      ),
    ).toMatchObject({ ok: true, file: "C:\\v\\0.2.0\\runtime\\ttam-core.exe" });
    // A version folder without its core, and a service from source, have none.
    expect(findMonitor(host("linux", files), "/home/fixture", undefined, "/v/0.1.0")).toEqual({
      ok: false,
    });
    expect(findMonitor(host("linux", files), "/home/fixture", undefined, undefined)).toEqual({
      ok: false,
    });
  });

  test("TTASKS_MONITOR names the one to start instead, and must name an executable file by its full path", () => {
    const files = ["/v/0.2.0/runtime/ttam-core", "/fixture/fake-ttam"];
    expect(
      findMonitor(host("linux", files), "/home/fixture", "/fixture/fake-ttam", undefined),
    ).toMatchObject({ ok: true, file: "/fixture/fake-ttam" });
    // A name that is no file there is no monitor: the bundled core does not stand in for it.
    for (const named of ["/fixture/missing", "fake-ttam"]) {
      expect(findMonitor(host("linux", files), "/home/fixture", named, "/v/0.2.0")).toEqual({
        ok: false,
      });
    }
  });

  /** A monitor that starts no child, and a command for the fake in `mode`, which logs to `log`. */
  function prober(times: Partial<MonitorTimes> = {}) {
    const dir = mkdtempSync(join(tmpdir(), "ttasks-monitor-probe-"));
    dirs.push(dir);
    const log = join(dir, "fake.log");
    const monitor = new Monitor({
      command: () => Promise.resolve({ ok: false }),
      times: { ...NEVER, ...times },
    });
    monitors.push(monitor);
    const command = (mode?: string): MonitorCommand => {
      const fake = fakeTtam({ log, ...(mode === undefined ? {} : { mode }) });
      return { ok: true, file: fake.file, args: fake.args, env: process.env, cwd: dir };
    };
    const pids = () => [
      ...new Set(readJsonLines(log).map((line) => (line as { pid: number }).pid)),
    ];
    return { monitor, command, log, pids };
  }

  test("the probe reads the hello of a child whose input is closed and that may not ask for live usage: no pass runs", async () => {
    const { monitor, command, log } = prober();
    expect(await monitor.probe(command())).toEqual({
      fits: true,
      build: { version: "0.1.0", build: "0123456789ab" },
    });
    expect(readJsonLines(log)).toEqual([
      { pid: expect.any(Number) as unknown, liveUsage: false, homes: [] },
    ]);
    expect(await monitor.probe(command("version=9,2"))).toMatchObject({
      fits: false,
      problem: { kind: "does_not_fit" },
    });
    expect(await monitor.probe(command("no_query"))).toEqual({
      fits: false,
      problem: { kind: "does_not_fit", found: null },
    });
    expect(await monitor.probe({ ok: false })).toEqual({
      fits: false,
      problem: { kind: "missing" },
    });
  });

  test("a monitor that wrote its hello but does not end when its input closes fails", async () => {
    const { monitor, command, pids } = prober({ helloMs: 60_000, killMs: 300 });
    expect(await monitor.probe(command("deaf"))).toEqual({
      fits: false,
      problem: { kind: "failed", reason: "not_ending" },
    });
    for (const pid of pids()) expect(alive(pid)).toBe(false);
  });

  test("probes at the same time share one process", async () => {
    const { monitor, command, pids } = prober();
    const fits = { fits: true, build: { version: "0.1.0", build: "0123456789ab" } };
    expect(await Promise.all([monitor.probe(command()), monitor.probe(command())])).toEqual([
      fits,
      fits,
    ]);
    expect(pids()).toHaveLength(1);
  });

  test("a probe under way when the service stops is ended, and close waits until it is gone", async () => {
    const { monitor, command, pids } = prober({ helloMs: 60_000, killMs: 60_000 });
    const probed = monitor.probe(command("deaf"));
    await until(() => pids().length === 1);
    await monitor.close();
    expect(await probed).toEqual({ fits: false, problem: { kind: "failed", reason: "closed" } });
    for (const pid of pids()) expect(alive(pid)).toBe(false);
    expect(await monitor.probe(command())).toMatchObject({ problem: { reason: "closed" } });
  });
});

describe("[A5.agents.homes] the agent homes TTasks knows go to TTAM Core, under the names Settings gives them", () => {
  const work: KnownHome = {
    app: "claude-code",
    path: "/fixture/claude-work",
    name: "Claude Code · work",
  };
  // The recording's own Codex home at this path, which TTAM found by its name.
  const spare: KnownHome = { app: "codex", path: "/home/mira/.codex-spare", name: "Codex · spare" };
  const names = (answer: MonitorAnswer) =>
    snapshotOf(answer)
      .homes.filter((h) => h.name !== null)
      .map((h) => [h.provider, h.name]);

  test("each home is given with a label of TTasks's own, and comes back with its name", async () => {
    const { monitor, homes } = setup({ homes: () => Promise.resolve([work, spare]) });
    expect(names(await monitor.ask())).toEqual([
      ["codex", "Codex · spare"],
      ["claude", "Claude Code · work"],
    ]);
    expect(homes()).toEqual([
      ["claude:ttasks-1=/fixture/claude-work", "codex:ttasks-1=/home/mira/.codex-spare"],
    ]);
  });

  test("more than 32 homes of one app are cut to the first 32", async () => {
    const many = Array.from({ length: 34 }, (_, i): KnownHome => ({
      app: "codex",
      path: `/fixture/codex-${String(i)}`,
      name: `Codex · ${String(i)}`,
    }));
    const { monitor, homes } = setup({ homes: () => Promise.resolve([...many, work]) });
    snapshotOf(await monitor.ask());
    expect(homes()[0]).toHaveLength(33);
    expect(homes()[0]).toContain("claude:ttasks-1=/fixture/claude-work");
    expect(homes()[0]).not.toContain("codex:ttasks-33=/fixture/codex-32");
  });

  test("when the homes change, a request out on the child goes again on a new one with them; the same homes keep it", async () => {
    const { monitor, homes, pids, gets, mode } = setup({
      homes: () => Promise.resolve([spare]),
    });
    snapshotOf(await monitor.ask());
    monitor.homes([spare]);
    // Held before its answer: the request is out on the first child.
    mode("hold");
    const asked = monitor.ask();
    await until(() => gets().length === 2);
    monitor.homes([spare, work]);
    mode("");
    expect(names(await asked)).toEqual([
      ["codex", "Codex · spare"],
      ["claude", "Claude Code · work"],
    ]);
    const [first] = pids();
    expect(pids()).toHaveLength(2);
    await until(() => first !== undefined && !alive(first));
    expect(homes()).toEqual([
      ["codex:ttasks-1=/home/mira/.codex-spare"],
      ["codex:ttasks-1=/home/mira/.codex-spare", "claude:ttasks-1=/fixture/claude-work"],
    ]);
  });

  test("a home renamed in Settings comes back under its new name from the same child", async () => {
    const { monitor, pids } = setup({ homes: () => Promise.resolve([work]) });
    snapshotOf(await monitor.ask());
    monitor.homes([{ ...work, name: "Claude Code · day job" }]);
    expect(names(await monitor.ask())).toEqual([["claude", "Claude Code · day job"]]);
    expect(pids()).toHaveLength(1);
  });

  test("homes told while no child runs are not lost: the next child starts with the newest", async () => {
    const third: KnownHome = {
      app: "claude-code",
      path: "/fixture/claude-third",
      name: "Claude Code · third",
    };
    const { monitor, homes } = setup({ homes: () => Promise.resolve([spare]) });
    snapshotOf(await monitor.ask());
    monitor.homes([spare, work]);
    monitor.homes([spare, work, third]);
    expect(names(await monitor.ask())).toEqual([
      ["codex", "Codex · spare"],
      ["claude", "Claude Code · work"],
      ["claude", "Claude Code · third"],
    ]);
    expect(homes()[1]).toEqual([
      "codex:ttasks-1=/home/mira/.codex-spare",
      "claude:ttasks-1=/fixture/claude-work",
      "claude:ttasks-2=/fixture/claude-third",
    ]);
  });
});

describe("[A5.agents.ask] asking the agent apps for plan usage is the person's switch", () => {
  const providers = (answer: MonitorAnswer) => [
    ...new Set(snapshotOf(answer).accounts.map((a) => a.providerName)),
  ];

  test("turned off, a request out on the child goes again on one that asks no app; the same setting keeps it", async () => {
    const { monitor, liveUsage, pids, gets, mode } = setup();
    expect(providers(await monitor.ask("live"))).toContain("grok");
    monitor.asking(true);
    // Held before its answer: the request is out on the first child.
    mode("hold");
    const asked = monitor.ask("live");
    await until(() => gets().length === 2);
    monitor.asking(false);
    mode("");
    const answer = await asked;
    expect(snapshotOf(answer).usage).toBe("cached");
    expect(providers(answer)).toEqual(["claude", "codex"]);
    expect(liveUsage()).toEqual([true, false]);
    monitor.asking(false);
    snapshotOf(await monitor.ask("live"));
    expect(pids()).toHaveLength(2);
  });

  test("turned on again, the next request asks the apps", async () => {
    const { monitor, liveUsage } = setup();
    monitor.asking(false);
    snapshotOf(await monitor.ask("live"));
    monitor.asking(true);
    expect(providers(await monitor.ask("live"))).toContain("grok");
    expect(liveUsage()).toEqual([false, true]);
  });
});

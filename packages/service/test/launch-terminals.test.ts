// Terminals end to end (SL-09): a real service in this process with
// its own terminal adapters, testkit's fake terminals and fake systemd-run in place of the real
// programs (a recording spawner stands in for the service's), a real `ttasks shim` inside them, and
// testkit's fake interactive agent. Nothing starts a real terminal, agent or systemd-run. Fixture
// data and temporary folders only.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { envVar, PRODUCT_ID } from "@ttasks/brand";
import { RpcError } from "@ttasks/bridge/protocol";
import { defaultShimCommand, LaunchFolderUnavailable } from "../src/launch/service.ts";
import { RESOLVE_REASONS } from "@ttasks/contracts/launches";
import {
  REFUSED,
  startTimes,
  TICKET,
  type AgentBase,
  type EnvironmentSource,
  type LaunchIntent,
  type PlanFolder,
  type SpawnPlan,
  type TerminalHost,
} from "@ttasks/launch";
import {
  FAKE_SYSTEMD_RUN,
  FAKE_TERMINAL,
  FakeSpawner,
  interactiveAgentArgv,
  readJsonLines,
  testEnv,
  type InteractiveAgentReport,
} from "@ttasks/testkit";
import { readLog, waitFor } from "./harness.ts";
import { LONG_MS, ShimLab, shimSession, type LabOptions } from "./shim-harness.ts";

const WINDOWS = process.platform === "win32";
/** The tests of Linux's and Windows' adapters (handoffs, scopes); macOS's own are further down. */
const ADAPTERS = process.platform !== "darwin";
const MAC = process.platform === "darwin";
const MAC_GHOSTTY = "/Applications/Ghostty.app/Contents/MacOS/ghostty";
const APPLE_TERMINAL = "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal";
const OPEN = "/usr/bin/open";
const testAdapters = test.skipIf(!ADAPTERS);
/** Where the fake machine keeps each terminal. */
const WINDOWS_APPS = "C:\\fake-local\\Microsoft\\WindowsApps";
const WT = `${WINDOWS_APPS}\\wt.exe`;
/** The console's starter on the fake machine (Windows PowerShell). */
const POWERSHELL = "C:\\fake-system\\WindowsPowerShell\\v1.0\\powershell.exe";
const GHOSTTY = "/usr/bin/ghostty";
const GNOME = "/usr/bin/gnome-terminal";
const SYSTEMD_RUN = "/usr/bin/systemd-run";
const TRUE = "/usr/bin/true";
/** The handoff terminal of this OS. */
const HANDOFF = WINDOWS ? WT : GNOME;

const labs: ShimLab[] = [];
const rigs: Rig[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) {
    // Every process the fakes started and the test saw alive: terminals, servers, shims.
    await r.spawner.stopAll();
  }
  for (const lab of labs.splice(0)) await lab.cleanup();
}, 120_000);

interface Rig {
  readonly lab: ShimLab;
  readonly spawner: FakeSpawner;
  /** The fake terminals' log (JSON lines). */
  readonly terminalLog: string;
  readonly systemdLog: string;
  /** With `held`: the file whose making lets a handoff terminal's server start its command. */
  readonly terminalRelease: string;
}

/**
 * A lab whose service uses its own terminal adapters on a fake machine: these terminal programs
 * exist and behave as `terminals` says; on Linux a fake systemd-run that works unless `scopeFails`.
 */
async function rig(
  label: string,
  terminals: Record<string, Record<string, string>>,
  options: {
    scopeFails?: boolean;
    serviceEnv?: Record<string, string>;
    missing?: string[];
    environment?: EnvironmentSource;
    /** A handoff terminal's server starts its command only once `terminalRelease` exists. */
    held?: boolean;
  } = {},
): Promise<Rig> {
  const made: { lab?: ShimLab; spawner?: FakeSpawner } = {};
  const node = (script: string): string[] => [process.execPath, script];
  const programs: Record<string, string[]> = {
    [SYSTEMD_RUN]: node(FAKE_SYSTEMD_RUN),
    [TRUE]: [process.execPath, "-e", "process.exit(0)"],
  };
  for (const program of Object.keys(terminals)) programs[program] = node(FAKE_TERMINAL);
  const host = (
    session: Readonly<Record<string, string>>,
    path: readonly string[],
  ): TerminalHost => ({
    platform: process.platform,
    path: WINDOWS ? path : ["/usr/bin"],
    terminalVar: session["TERMINAL"],
    home: made.lab?.root ?? "",
    windowsApps: WINDOWS_APPS,
    powershell: POWERSHELL,
    // Windows: "Let Windows decide".
    delegation: { console: undefined, terminal: undefined },
    // Linux: only the fake terminals, so a real x-terminal-emulator on the machine running the test
    // never becomes the default.
    executable: (p) =>
      p in programs ||
      (WINDOWS &&
        (() => {
          try {
            return statSync(p).isFile();
          } catch {
            return false;
          }
        })()),
    readText: () => undefined,
    realpath: (p) => p,
  });
  const adapters: LabOptions["adapters"] = {
    spawn: (request) => {
      const spawner = made.spawner;
      if (spawner === undefined) return Promise.reject(new Error("no spawner yet"));
      return spawner.spawn(request);
    },
    host,
    systemdRun: WINDOWS ? undefined : SYSTEMD_RUN,
    trueProgram: TRUE,
  };
  const lab = await ShimLab.create(label, {
    adapters,
    ...(options.serviceEnv === undefined ? {} : { serviceEnv: options.serviceEnv }),
    ...(options.environment === undefined ? {} : { launch: { environment: options.environment } }),
  });
  made.lab = lab;
  labs.push(lab);
  const terminalLog = join(lab.root, "terminals.jsonl");
  const systemdLog = join(lab.root, "systemd.jsonl");
  const terminalRelease = join(lab.root, "terminal-release");
  const envFor: Record<string, Record<string, string>> = {};
  for (const [program, env] of Object.entries(terminals)) {
    envFor[program] = {
      FAKE_TERMINAL_PRODUCT_LENGTH: String(lab.product.length),
      ...(options.held === true ? { FAKE_TERMINAL_RELEASE: terminalRelease } : {}),
      ...env,
    };
  }
  const spawner = new FakeSpawner({
    programs,
    env: {
      FAKE_TERMINAL_LOG: terminalLog,
      FAKE_SYSTEMD_LOG: systemdLog,
      ...(options.scopeFails === true ? { FAKE_SYSTEMD_FAIL: "1" } : {}),
    },
    envFor,
    ...(options.missing === undefined ? {} : { missing: options.missing }),
    identify: (pids) => startTimes(pids),
  });
  made.spawner = spawner;
  const result: Rig = { lab, spawner, terminalLog, systemdLog, terminalRelease };
  rigs.push(result);
  return result;
}

/** A plan whose agent is testkit's fake interactive agent, reporting to `report`. */
function agentPlan(
  lab: ShimLab,
  report: string,
  options: {
    release?: string;
    argv?: readonly string[];
    title?: string;
    folder?: PlanFolder | null;
  } = {},
): SpawnPlan {
  return {
    argv: interactiveAgentArgv({
      report,
      ...(options.release === undefined ? {} : { release: options.release }),
      maxMs: 120_000,
      argv: options.argv ?? [],
    }),
    folder: options.folder === undefined ? lab.labFolder() : options.folder,
    env: {},
    title: options.title ?? "Fixture launch",
    afterExit: "close",
  };
}

/** The terminals the service started (the scope probe left out), as the spawner recorded them. */
const terminalsStarted = (r: Rig) => r.spawner.records.filter((rec) => !rec.argv.includes(TRUE));

/** Until a handoff terminal's server has started; when held, it then waits for its release. */
const serverStarted = (r: Rig) =>
  waitFor(
    () =>
      existsSync(r.terminalLog) &&
      (readJsonLines(r.terminalLog) as { role: string; event: string }[]).some(
        (e) => e.role === "server" && e.event === "start",
      )
        ? true
        : undefined,
    LONG_MS,
    "the terminal's server",
  );

/** The ticket a terminal's argv carries: its last element. */
const ticketOf = (argv: readonly string[]): string => argv.at(-1) ?? "";

/** The fake agent's report once it is there. */
async function reportOf(path: string): Promise<InteractiveAgentReport> {
  await waitFor(
    () => {
      try {
        return statSync(path).size > 0 ? true : undefined;
      } catch {
        return undefined;
      }
    },
    LONG_MS,
    "the fake agent's report",
  );
  return JSON.parse(readFileSync(path, "utf8")) as InteractiveAgentReport;
}

function identityOf(path: string): string {
  const found = statSync(path, { bigint: true });
  return `${found.dev.toString()}:${found.ino.toString()}`;
}

describe("[A4.5.terminal.service] the service's terminal adapters, with fake terminals and a real shim", () => {
  testAdapters(
    "the fake terminal receives only ttasks shim <ticket>; a client that exits 0 at once and whose shim claims later gives one window and Confirmed",
    { timeout: 300_000 },
    async () => {
      const r = await rig(
        "handoff-late",
        {
          [HANDOFF]: { FAKE_TERMINAL_MODE: "handoff", FAKE_TERMINAL_EXIT: "0" },
        },
        {
          held: true,
          serviceEnv: {
            CLAUDECODE: "1",
            CLAUDE_CODE_ENTRYPOINT: "cli",
            NODE_OPTIONS: "--no-warnings",
          },
        },
      );
      // Only the handoff terminal is on this fake machine's chain first: Linux picks it by name.
      const { lab } = r;
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      const intent = await lab.open(agentPlan(lab, report, { release }));
      const dispatched = await lab.running.launches.dispatch(lab.spaceId, intent.id);
      // Dispatched once the client exited 0, before its server started the shim.
      expect(dispatched?.state).toBe("dispatched");
      // The receipt's words: this fake machine has no default set, so Windows decides
      // (Windows Terminal), and on Linux the first installed is GNOME Terminal.
      expect(dispatched?.evidence).toMatchObject(
        WINDOWS
          ? { terminal: "wt", terminal_source: "windows" }
          : { terminal: "gnome-terminal", terminal_source: "installed" },
      );

      // The server waits with the shim unstarted: still Dispatched, and one terminal.
      await serverStarted(r);
      expect((await lab.running.launches.read(lab.spaceId, intent.id))?.state).toBe("dispatched");
      expect(terminalsStarted(r)).toHaveLength(1);
      writeFileSync(r.terminalRelease, "");

      const confirmed = await lab.waitIntent(
        intent.id,
        (i) => i.state === "confirmed",
        "Confirmed",
      );
      r.spawner.trackLogs([r.terminalLog]); // its shim and terminal, alive now
      expect(confirmed.evidence.claim).toMatch(/^claim-/);

      // One terminal, one window: exactly one terminal started, one client and one server.
      const started = terminalsStarted(r);
      expect(started).toHaveLength(1);
      const record = started[0];
      if (record === undefined) throw new Error("no terminal started");
      const ticket = ticketOf(record.argv);
      expect(ticket).toMatch(TICKET);
      const own = WINDOWS
        ? [WT, "-w", "new", "new-tab", "--"]
        : [
            SYSTEMD_RUN,
            "--user",
            "--scope",
            "--collect",
            "--slice=app.slice",
            `--unit=${PRODUCT_ID}-${lab.running.installId}-launch-${intent.id}-1`,
            "--",
            GNOME,
            "--",
          ];
      expect(record.argv).toEqual([...own, ...lab.product, "shim", ticket]);
      expect(record.cwd).toBe(lab.folder);
      // The fake terminal received only `ttasks shim <ticket>` after its own fixed flag.
      const log = readJsonLines(r.terminalLog) as {
        role: string;
        event: string;
        argv?: string[];
      }[];
      const starts = log.filter((e) => e.event === "start");
      expect(starts.map((e) => e.role)).toEqual(["client", "server"]);
      for (const start of starts) {
        expect(start.argv).toEqual(
          WINDOWS
            ? ["-w", "new", "new-tab", "--", ...lab.product, "shim", ticket]
            : ["--", ...lab.product, "shim", ticket],
        );
      }
      // The terminal's environment: the service's, scrubbed, with the install's home.
      expect(record.envNames).toContain("TTASKS_HOME");
      for (const name of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "NODE_OPTIONS"]) {
        expect(record.envNames.map((n) => n.toUpperCase())).not.toContain(name);
      }
      // Neither does the agent get them.
      const seen = await reportOf(report);
      for (const name of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "NODE_OPTIONS", "TTASKS_HOME"]) {
        expect(seen.envNames.map((n) => n.toUpperCase())).not.toContain(name);
      }
      expect(seen.envNames).toContain("TTASKS_TICKET");
      expect(seen.cwdId).toBe(identityOf(lab.folder));

      // The agent ends: the exit is reported, the launch stays Confirmed.
      writeFileSync(release, "");
      const ended = await lab.waitIntent(
        intent.id,
        (i) => i.evidence.exit_code !== undefined,
        "the exit",
      );
      expect(ended).toMatchObject({ state: "confirmed", evidence: { exit_code: 0 } });
      const events = readLog(lab.home).filter((e) => e["ev"] === "launch.terminal");
      expect(events.map((e) => [e["app"], e["kind"], e["result"]])).toEqual([
        [WINDOWS ? "wt" : "gnome-terminal", "handoff", "dispatched"],
      ]);
      // Never a ticket or a path in the log.
      const text = readFileSync(join(lab.home, "state", "logs", "service.log"), "utf8");
      expect(text).not.toContain(ticket);
      expect(text).not.toContain("portal");
    },
  );

  testAdapters(
    "a handoff client that exits non-zero is ambiguous: still one window, and its shim's claim confirms",
    { timeout: 300_000 },
    async () => {
      const r = await rig(
        "handoff-nonzero",
        { [HANDOFF]: { FAKE_TERMINAL_MODE: "handoff", FAKE_TERMINAL_EXIT: "1" } },
        { held: true },
      );
      const { lab } = r;
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      // The client exits 1 before its server starts the shim.
      const intent = await lab.launch(agentPlan(lab, report, { release }));
      const client = terminalsStarted(r)[0]?.pid;
      if (client === undefined) throw new Error("no terminal started");
      expect(await r.spawner.exited(client)).toMatchObject({ code: 1 });
      writeFileSync(r.terminalRelease, "");
      await lab.waitIntent(intent.id, (i) => i.state === "confirmed", "Confirmed");
      r.spawner.trackLogs([r.terminalLog]); // its shim and terminal, alive now
      expect(terminalsStarted(r)).toHaveLength(1);
      writeFileSync(release, "");
    },
  );

  test.runIf(!WINDOWS && ADAPTERS)(
    "a direct terminal that dies at once before any claim: its ticket is revoked and refused, and the next terminal's shim claims",
    { timeout: 300_000 },
    async () => {
      const r = await rig("direct-dies", {
        [GHOSTTY]: { FAKE_TERMINAL_MODE: "exit", FAKE_TERMINAL_EXIT: "1" },
        [GNOME]: { FAKE_TERMINAL_MODE: "handoff" },
      });
      const { lab } = r;
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      const intent = await lab.launch(agentPlan(lab, report, { release }));
      await lab.waitIntent(intent.id, (i) => i.state === "confirmed", "Confirmed");
      r.spawner.trackLogs([r.terminalLog]); // its shim and terminal, alive now
      const started = terminalsStarted(r);
      expect(started.map((s) => s.argv[7])).toEqual([GHOSTTY, GNOME]);
      const [first, second] = started.map((s) => ticketOf(s.argv));
      expect(first).not.toBe(second);
      expect(started[1]?.argv.at(6)).toBe("--");
      expect(started[0]?.argv[5]).toBe(
        `--unit=${PRODUCT_ID}-${lab.running.installId}-launch-${intent.id}-1`,
      );
      expect(started[1]?.argv[5]).toBe(
        `--unit=${PRODUCT_ID}-${lab.running.installId}-launch-${intent.id}-2`,
      );
      // A late claim with the first ticket is refused, from a live process with its start time.
      const own = (await startTimes([process.pid])).get(process.pid) ?? "";
      const session = await shimSession(lab.home, lab.running.endpoint.path);
      try {
        await expect(
          session.call(
            "launch.claim",
            { ticket: first, role: "shim", pid: process.pid, start_time: own },
            { timeoutMs: 60_000 },
          ),
        ).rejects.toSatisfy(
          (error: unknown) =>
            error instanceof RpcError &&
            (error.data as { data?: { reason?: string } }).data?.reason === REFUSED,
        );
      } finally {
        session.close();
      }
      const events = readLog(lab.home).filter((e) => e["ev"] === "launch.terminal");
      expect(events.map((e) => [e["app"], e["result"], e["code"]])).toEqual([
        ["ghostty", "exited_early", 1],
        ["gnome-terminal", "dispatched", undefined],
      ]);
      writeFileSync(release, "");
    },
  );

  test.runIf(MAC)(
    "macOS: Ghostty's window dies at once, so Terminal runs the launch's start file: it alone tells the shim this install's home, and it removes itself",
    { timeout: 300_000 },
    async () => {
      const r = await rig("macos-terminal", {
        [MAC_GHOSTTY]: { FAKE_TERMINAL_MODE: "exit", FAKE_TERMINAL_EXIT: "1" },
        // Found, never started: open hands Terminal the file.
        [APPLE_TERMINAL]: {},
        [OPEN]: { FAKE_TERMINAL_MODE: "open" },
      });
      const { lab } = r;
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      const intent = await lab.launch(agentPlan(lab, report, { release }));
      const confirmed = await lab.waitIntent(
        intent.id,
        (i) => i.state === "confirmed",
        "Confirmed",
      );
      r.spawner.trackLogs([r.terminalLog]);
      expect(confirmed.evidence).toMatchObject({
        terminal: "apple-terminal",
        terminal_source: "fallback",
      });
      const started = terminalsStarted(r);
      expect(started.map((s) => s.argv.slice(0, 2))).toEqual([
        [MAC_GHOSTTY, "-e"],
        [OPEN, "-a"],
      ]);
      const opened = started[1]?.argv ?? [];
      expect(opened.slice(2, 3)).toEqual(["/System/Applications/Utilities/Terminal.app"]);
      expect(opened).toHaveLength(4);
      // The ticket is in the file only, and the file went as it ran.
      expect(opened.some((element) => TICKET.test(element))).toBe(false);
      expect(existsSync(opened[3] ?? "")).toBe(false);
      // open got no product home: the shim found the service by the one the start file sets.
      const client = (
        readJsonLines(r.terminalLog) as { mode: string; event: string; envNames?: string[] }[]
      ).find((e) => e.mode === "open" && e.event === "start");
      expect(client?.envNames).toBeDefined();
      expect(client?.envNames).not.toContain(envVar("HOME"));
      // The agent works in its folder, though Terminal's shell started elsewhere.
      expect(realpathSync((await reportOf(report)).cwd)).toBe(realpathSync(lab.labFolder().path));
      const events = readLog(lab.home).filter((e) => e["ev"] === "launch.terminal");
      expect(events.map((e) => [e["app"], e["kind"], e["result"]])).toEqual([
        ["ghostty", "direct", "exited_early"],
        ["apple-terminal", "starter", "dispatched"],
      ]);
      writeFileSync(release, "");
    },
  );

  test.runIf(MAC)(
    "macOS: Ghostty, when installed, is the terminal auto opens; its own program runs the shim",
    { timeout: 300_000 },
    async () => {
      const r = await rig("macos-ghostty", {
        [MAC_GHOSTTY]: { FAKE_TERMINAL_MODE: "direct" },
        [APPLE_TERMINAL]: {},
        [OPEN]: { FAKE_TERMINAL_MODE: "open" },
      });
      const { lab } = r;
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      const intent = await lab.launch(agentPlan(lab, report, { release }));
      const confirmed = await lab.waitIntent(
        intent.id,
        (i) => i.state === "confirmed",
        "Confirmed",
      );
      r.spawner.trackLogs([r.terminalLog]);
      expect(confirmed.evidence).toMatchObject({
        terminal: "ghostty",
        terminal_source: "installed",
      });
      const started = terminalsStarted(r);
      expect(started).toHaveLength(1);
      expect(started[0]?.argv).toEqual([
        MAC_GHOSTTY,
        "-e",
        ...lab.product,
        "shim",
        ticketOf(started[0]?.argv ?? []),
      ]);
      expect(started[0]?.detached).toBe(true);
      writeFileSync(release, "");
    },
  );

  test.runIf(!WINDOWS && ADAPTERS)(
    "without a working user manager the terminal starts detached in a session of its own, outside any scope",
    { timeout: 300_000 },
    async () => {
      const r = await rig(
        "no-scope",
        { [GNOME]: { FAKE_TERMINAL_MODE: "handoff" } },
        { scopeFails: true },
      );
      const { lab } = r;
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      const intent = await lab.launch(agentPlan(lab, report, { release }));
      await lab.waitIntent(intent.id, (i) => i.state === "confirmed", "Confirmed");
      r.spawner.trackLogs([r.terminalLog]); // its shim and terminal, alive now
      const started = terminalsStarted(r);
      expect(started).toHaveLength(1);
      expect(started[0]?.argv.slice(0, 2)).toEqual([GNOME, "--"]);
      expect(started[0]?.detached).toBe(true);
      // The probe ran once, and only the probe went to systemd-run.
      const probes = readJsonLines(r.systemdLog) as { argv: string[] }[];
      expect(probes.map((p) => p.argv)).toEqual([
        ["--user", "--scope", "--collect", "--quiet", "--", TRUE],
      ]);
      expect(readLog(lab.home).find((e) => e["ev"] === "launch.terminal")?.["scoped"]).toBe(false);
      writeFileSync(release, "");
    },
  );

  test.runIf(WINDOWS)(
    "Windows: without Windows Terminal the console's starter starts the shim with the product's command from its variables, and it confirms",
    { timeout: 300_000 },
    async () => {
      const r = await rig(
        "console",
        {
          [WT]: { FAKE_TERMINAL_MODE: "handoff" },
          [POWERSHELL]: { FAKE_TERMINAL_MODE: "console" },
        },
        { missing: [WT] },
      );
      const { lab } = r;
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      const intent = await lab.launch(agentPlan(lab, report, { release }));
      await lab.waitIntent(intent.id, (i) => i.state === "confirmed", "Confirmed");
      r.spawner.trackLogs([r.terminalLog]); // its shim and terminal, alive now
      const started = terminalsStarted(r);
      expect(started.map((s) => [s.argv[0], s.detached])).toEqual([
        [WT, false],
        [POWERSHELL, false],
      ]);
      const ticket = ticketOf(started[0]?.argv ?? []);
      expect(ticket).toMatch(TICKET);
      // The starter's argv is fixed text: no product path, no ticket, no folder.
      expect(started[1]?.argv.slice(1, -1)).toEqual([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
      ]);
      expect(started[1]?.argv.join("\u0000")).not.toContain(ticket);
      // It started exactly `<product> shim <ticket>`, the ticket the first terminal never used.
      const log = readJsonLines(r.terminalLog) as {
        event: string;
        program?: string;
        arguments?: string;
      }[];
      const consoleStart = log.find((e) => e.event === "console");
      const [program, ...rest] = lab.product;
      expect(consoleStart?.program).toBe(program);
      expect(consoleStart?.arguments).toBe([...rest, "shim", ticket].join(" "));
      const seen = await reportOf(report);
      expect(seen.cwdId).toBe(identityOf(lab.folder));
      for (const pid of started.flatMap((s) => (s.pid === undefined ? [] : [s.pid])))
        r.spawner.track(pid);
      writeFileSync(release, "");
    },
  );
});

/** Hostile values for titles: each must reach the agent's argv exactly or not start it. */
const HOSTILE_TITLES = [
  `Fix "double" and 'single' quotes`,
  "semi;colon & ampersand | pipe > out < in",
  "%PATH% ^caret !bang! %%",
  "$(id) `id` ${HOME} $HOME \\$",
  "--leading-dashes",
  "-e",
  "new\nline\r\nand\ttab",
  "non-ASCII: é ü ß 漢字 🙂 \u202e",
  "trailing backslash \\",
  `"\\"`,
  "",
];

/** Hostile folder names a folder may have on this OS. */
const HOSTILE_FOLDERS = WINDOWS
  ? [
      "it's quoted",
      "with space",
      "semi;colon",
      "percent %PATH% ^caret & amp",
      "dollar $HOME and `id`",
      "-leading-dash",
      "non-ASCII é 漢字 🙂",
      "(paren) [bracket] {brace} !bang",
      "x".repeat(200),
    ]
  : [
      `it's "quoted"`,
      "with space",
      "semi;colon",
      "percent %PATH% ^caret & amp",
      "dollar $HOME and `id` $(id)",
      "-leading-dash",
      "--",
      "non-ASCII é 漢字 🙂",
      "new\nline",
      "back\\slash",
      "x".repeat(250),
    ];

describe("[A4.5.terminal.hostile] hostile titles and folders reach the fake agent byte for byte or are refused", () => {
  testAdapters(
    "titles: in the agent's argv exactly, never in a terminal's argv; one too long for the OS is refused before an agent starts",
    { timeout: 300_000 },
    async () => {
      const r = await rig("hostile-titles", {
        [HANDOFF]: { FAKE_TERMINAL_MODE: "handoff" },
      });
      const { lab } = r;
      const runs: [LaunchIntent, string, readonly string[]][] = [];
      for (const [i, title] of HOSTILE_TITLES.entries()) {
        const report = join(lab.work, `title-${String(i)}.json`);
        const argv = ["--title", title, title];
        const intent = await lab.launch(
          agentPlan(lab, report, { title, argv }),
          `title-${String(i)}`,
        );
        runs.push([intent, report, argv]);
      }
      // Very long: within one argument's limit on Linux (128 KiB), past Windows' command line.
      const long = `long ${"é".repeat(40_000)}`;
      const longReport = join(lab.work, "title-long.json");
      const longIntent = await lab.launch(
        agentPlan(lab, longReport, { title: long.slice(0, 1_000), argv: [long] }),
        "title-long",
      );
      for (const [intent, report, argv] of runs) {
        const seen = await reportOf(report);
        expect(seen.argv, JSON.stringify(argv)).toEqual(argv);
        expect(seen.cwdId).toBe(identityOf(lab.folder));
        await lab.waitIntent(intent.id, (i) => i.state !== "dispatched", "settled");
      }
      if (WINDOWS) {
        const failed = await lab.waitIntent(longIntent.id, (i) => i.state === "failed", "refused");
        expect(failed.reason).toBe("verify_failed");
        expect(() => statSync(longReport)).toThrow();
      } else {
        expect((await reportOf(longReport)).argv).toEqual([long]);
      }
      // No title, and no part of one, reached a terminal's argv.
      for (const record of terminalsStarted(r)) {
        expect(record.argv.slice(0, -1)).toEqual(
          WINDOWS
            ? [WT, "-w", "new", "new-tab", "--", ...lab.product, "shim"]
            : expect.arrayContaining([GNOME, ...lab.product, "shim"]),
        );
        for (const title of [...HOSTILE_TITLES.filter((t) => t.length > 3), long]) {
          expect(record.argv.join("\u0000")).not.toContain(title);
        }
      }
    },
  );

  testAdapters(
    "folders: the agent works in exactly the folder, by path and by identity, or the launch is refused and no agent starts",
    { timeout: 300_000 },
    async () => {
      const r = await rig("hostile-folders", {
        [HANDOFF]: { FAKE_TERMINAL_MODE: "handoff" },
      });
      const { lab } = r;
      // Every folder is launched before any outcome is read: each launch has its own instance,
      // report and folder. The outcomes are then read in the folders' order.
      const outcomes: string[] = [];
      const launched: (
        | { readonly outcome: string }
        | {
            readonly name: string;
            readonly folder: string;
            readonly report: string;
            readonly intent: LaunchIntent;
          }
      )[] = [];
      for (const [i, name] of HOSTILE_FOLDERS.entries()) {
        let folder: string;
        try {
          mkdirSync(join(lab.work, name));
          folder = realpathSync.native(join(lab.work, name));
        } catch {
          launched.push({ outcome: `${String(i)}:cannot-exist` });
          continue;
        }
        const report = join(lab.root, `folder-${String(i)}.json`);
        const path = join(lab.work, name);
        const plan = agentPlan(lab, report, { folder: { stored: path, path }, argv: [name] });
        try {
          launched.push({
            name,
            folder,
            report,
            intent: await lab.launch(plan, `folder-${String(i)}`),
          });
        } catch (error) {
          // Refused at the click: the plan's folder holds a control character (the plan check),
          // or the folder cannot be used on this machine. Nothing was made, nothing started.
          if (error instanceof LaunchFolderUnavailable) {
            launched.push({ outcome: `${String(i)}:refused-${error.reason}` });
          } else {
            expect(String(error)).toContain("The spawn plan is not one the shim can start");
            launched.push({ outcome: `${String(i)}:refused-plan` });
          }
          expect(() => statSync(report)).toThrow();
        }
      }
      for (const [i, launch] of launched.entries()) {
        if ("outcome" in launch) {
          outcomes.push(launch.outcome);
          continue;
        }
        const { name, folder, report, intent } = launch;
        const settled = await lab.waitIntent(
          intent.id,
          (x) => x.state === "failed" || x.evidence.pid !== undefined,
          "the agent's start or the refusal",
        );
        // The fake agent writes its report and ends at once, so on a loaded machine the launch can
        // already be Failed `agent_exited` (an agent that ran for under 3 s) when this looks: that
        // agent did start, and its report is checked below like any other.
        if (settled.state === "failed" && settled.reason !== "agent_exited") {
          // Refused before an agent started, with the folder's own reason when the folder was
          // why: nothing ran anywhere.
          expect(["verify_failed", "refused", "cancelled", ...RESOLVE_REASONS]).toContain(
            settled.reason,
          );
          expect(() => statSync(report)).toThrow();
          outcomes.push(`${String(i)}:failed-${settled.reason ?? ""}`);
          continue;
        }
        const seen = await reportOf(report);
        expect(seen.cwd, name).toBe(folder);
        expect(seen.cwdId, name).toBe(identityOf(folder));
        expect(seen.argv).toEqual([name]);
        outcomes.push(`${String(i)}:exact`);
      }
      // Every name a folder can hold reached the agent exactly. Linux: a newline in a name is a
      // control character no folder holds (the plan check refuses it at the click). Windows: a
      // folder past the OS's limit for a process's working directory starts nothing (Failed
      // refused), or works where the path fits.
      const exact = (from: number, to: number): string[] =>
        Array.from({ length: to - from }, (_, k) => `${String(from + k)}:exact`);
      if (WINDOWS) {
        expect(outcomes.slice(0, 8)).toEqual(exact(0, 8));
        expect([
          "8:exact",
          "8:failed-refused",
          "8:failed-verify_failed",
          ...RESOLVE_REASONS.map((reason) => `8:failed-${reason}`),
        ]).toContain(outcomes[8]);
      } else {
        expect(outcomes).toEqual([...exact(0, 8), "8:refused-plan", "9:exact", "10:exact"]);
      }
      // No folder, and no part of one, reached a terminal's argv: only its working directory.
      for (const record of terminalsStarted(r)) {
        for (const name of HOSTILE_FOLDERS.filter((n) => n.length > 2)) {
          expect(record.argv.join("\u0000")).not.toContain(name);
        }
      }
    },
  );
});

/**
 * A person's environment whose login shell, run in a folder, exports FROM_FOLDER and names
 * launching scrubs or only an instance may set. It records the folders and identities it was asked
 * for.
 */
function folderEnvironment(): {
  environment: EnvironmentSource;
  asked: { folder: string; dev: string; ino: string }[];
} {
  const asked: { folder: string; dev: string; ino: string }[] = [];
  const base: AgentBase = { kind: "service", env: testEnv() };
  const environment: EnvironmentSource = {
    prepare: () => Promise.resolve(),
    base: () => Promise.resolve(base),
    inFolder: (folder, identity) => {
      asked.push({ folder, dev: identity.dev, ino: identity.ino });
      return Promise.resolve({
        kind: "user",
        env: {
          PATH: base.env["PATH"] ?? "",
          HOME: base.env["HOME"] ?? "",
          FROM_FOLDER: "1",
          NODE_OPTIONS: "--require /nowhere/profile.js",
          CODEX_HOME: "/nowhere/codex",
          CLAUDECODE: "1",
        },
      });
    },
    session: () => Promise.resolve({}),
  };
  return { environment, asked };
}

describe("[A4.5.environment.login-shell] via_login_shell: a fresh snapshot in the task's folder, and the agent still starts directly", () => {
  test(
    "the dispatch step takes the person's login shell in the resolved folder; the agent starts directly with that environment, scrubbed, and in the checked folder",
    { timeout: 300_000 },
    async () => {
      const { environment, asked } = folderEnvironment();
      const lab = await ShimLab.create("login-shell", { launch: { environment } });
      labs.push(lab);
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      const argv = ["--flag", "$(id) `id`"];
      const intent = await lab.launch({
        ...agentPlan(lab, report, { release, argv }),
        loginShell: true,
      });
      await lab.waitIntent(intent.id, (i) => i.state === "confirmed", "Confirmed");
      const seen = await reportOf(report);
      // The agent's own argv, not a shell around it, in exactly the checked folder.
      expect(seen.argv).toEqual(argv);
      expect(seen.cwdId).toBe(identityOf(lab.folder));
      if (WINDOWS) {
        // Windows has no login shell (machine.toml refuses the key): the base applies.
        expect(asked).toEqual([]);
        expect(seen.envNames).not.toContain("FROM_FOLDER");
      } else {
        // Asked once, for the resolved folder and its identity.
        const [dev, ino] = identityOf(lab.folder).split(":");
        expect(asked.map((a) => [a.folder, a.dev, a.ino])).toEqual([[lab.folder, dev, ino]]);
        expect(seen.envNames).toContain("FROM_FOLDER");
        for (const name of ["NODE_OPTIONS", "CODEX_HOME", "CLAUDECODE"]) {
          expect(seen.envNames, name).not.toContain(name);
        }
      }
      // The agent's home is the test's scratch one, never the person's.
      expect(seen.home).toBe(testEnv()[envVar("TEST_HOME")]);
      writeFileSync(release, "");
    },
  );

  test.runIf(!WINDOWS && ADAPTERS)(
    "a restart between the dispatch and the claim: the claim takes the folder's snapshot again, never the shared base",
    { timeout: 300_000 },
    async () => {
      const { environment, asked } = folderEnvironment();
      // The terminal's server starts the shim only once the test lets it.
      const r = await rig(
        "login-restart",
        { [GNOME]: { FAKE_TERMINAL_MODE: "handoff" } },
        { environment, held: true },
      );
      const { lab } = r;
      const report = join(lab.work, "agent-report.json");
      const release = join(lab.work, "release");
      const intent = await lab.launch({ ...agentPlan(lab, report, { release }), loginShell: true });
      expect(asked.map((a) => a.folder)).toEqual([lab.folder]);
      // The service restarts before the shim claims: what the dispatch took is gone with it.
      await lab.stopService();
      await lab.start();
      writeFileSync(r.terminalRelease, "");
      await lab.waitIntent(intent.id, (i) => i.state === "confirmed", "Confirmed");
      r.spawner.trackLogs([r.terminalLog]); // its shim and terminal, alive now
      const seen = await reportOf(report);
      expect(asked.map((a) => a.folder)).toEqual([lab.folder, lab.folder]);
      expect(seen.envNames).toContain("FROM_FOLDER");
      expect(seen.envNames).not.toContain("NODE_OPTIONS");
      writeFileSync(release, "");
    },
  );
});

describe("[A4.5.terminal.service] the product's command a terminal runs", () => {
  test("the service's own build: its source entry when run from source, else the install's stable launcher, else none", () => {
    const root = mkdtempSync(join(tmpdir(), "ttasks-shim-command-"));
    try {
      const platform = process.platform;
      const entry = join(root, "bin.ts");
      writeFileSync(entry, "");
      const node = process.execPath;
      // From source: Node and the entry, even where an install exists.
      expect(
        defaultShimCommand({ commandFolder: join(root, "bin"), platform }, [node, entry], node),
      ).toEqual([node, entry]);
      // Not from source, no install: none, and a terminal launch is refused.
      const bundled = join(root, "entry.mjs");
      expect(
        defaultShimCommand({ commandFolder: join(root, "bin"), platform }, [node, bundled], node),
      ).toBeUndefined();
      // An install: its stable launcher.
      mkdirSync(join(root, "bin"));
      const launcher = join(root, "bin", WINDOWS ? `${PRODUCT_ID}.exe` : PRODUCT_ID);
      writeFileSync(launcher, "");
      expect(
        defaultShimCommand({ commandFolder: join(root, "bin"), platform }, [node, bundled], node),
      ).toEqual([launcher]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

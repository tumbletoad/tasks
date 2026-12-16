// A start of the service writes again setup's own entries that its bridge would not start (an
// older build's arguments, or TTasks where it was installed before), in Claude Code, Codex and
// Claude Desktop, and nothing else of any file; it leaves an entry whose access is off, one the
// person changed or took out, and every home when setup has no record. An app that saves an older
// copy of its file after the repair puts back an entry the next start mends. A real service in this
// process with the page's agent apps, the CLI in this process, fake agent commands (testkit),
// scratch homes only.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { MCP_SERVER_KEY } from "@ttasks/brand";
import { valueText } from "@ttasks/service/config";
import { gitOnPath } from "@ttasks/service/setup";
import { startService, type RunningService } from "@ttasks/service/hub";
import { removeRuntimeDir, serviceEnv, stateOf, tempRoot } from "@ttasks/service/test/harness";
import { post } from "@ttasks/service/test/http-client";
import { signIn } from "@ttasks/service/test/http-world";
import { classSession } from "@ttasks/service/test/ops-helpers";
import { installFakeAgents } from "@ttasks/testkit/fake-agents";
import { BIN, cliEnv, mcpExchange, runMain } from "./cli-harness.ts";

const SLOW = 300_000;
const windows = process.platform === "win32";
const APPS = ["claude-code", "codex", "claude-desktop"] as const;
type App = (typeof APPS)[number];
/** The space an entry of an older build names. */
const OLD_SPACE = "sp_00000000000000000000000000";

let cleanup: () => void;
let root: string;
let home: string;
let user: string;
let desktop: string;
let env: Record<string, string>;

const present = () => join(home, "bin", windows ? "ttasks.exe" : "ttasks");
const recordFile = () => join(stateOf(home), "setup", "agents.json");
const FILE: Readonly<Record<App, () => string>> = {
  "claude-code": () => join(user, ".claude.json"),
  codex: () => join(user, ".codex", "config.toml"),
  "claude-desktop": () => join(desktop, "claude_desktop_config.json"),
};
const HOME: Readonly<Record<App, () => string>> = {
  "claude-code": () => join(user, ".claude"),
  codex: () => join(user, ".codex"),
  "claude-desktop": () => desktop,
};
/** Each file before setup, with settings and a server of the person's own. */
const BASE: Readonly<Record<App, string>> = {
  "claude-code":
    '{\n  "theme": "dark",\n  "mcpServers": {\n    "notes": { "command": "notes-mcp" }\n  }\n}\n',
  codex: 'model = "m"\n\n[mcp_servers.notes]\ncommand = "notes-mcp"\n',
  "claude-desktop": '{\n  "globalShortcut": "",\n  "mcpServers": {}\n}\n',
};

beforeAll(() => {
  const temp = tempRoot("mend");
  cleanup = temp.cleanup;
  root = temp.root;
  home = join(root, "h");
  user = join(root, "u");
  mkdirSync(join(user, ".claude"), { recursive: true });
  mkdirSync(join(user, ".codex"), { recursive: true });
  env = { ...installFakeAgents(join(root, "t"), user).env };
  // Codex's home is a git repository of its own, so setup asks git about its file.
  const git = gitOnPath(process.platform, process.env)?.[0];
  if (git === undefined) throw new Error("no git on PATH");
  env["PATH"] = [env["PATH"], dirname(git)].join(delimiter);
  expect(spawnSync(git, ["init", "-q"], { cwd: join(user, ".codex") }).status).toBe(0);
  if (windows) {
    env["APPDATA"] = join(root, "roaming");
    env["LOCALAPPDATA"] = join(root, "local");
    desktop = join(root, "roaming", "Claude");
  } else if (process.platform === "darwin") {
    desktop = join(user, "Library", "Application Support", "Claude");
  } else {
    desktop = join(user, ".config", "Claude");
  }
  mkdirSync(desktop, { recursive: true });
  mkdirSync(join(home, "bin"), { recursive: true });
  // The install's stable command, which every entry runs: on Linux and macOS this CLI from source,
  // so the bridge starts exactly as an agent app starts it. Windows needs an .exe: a stand-in.
  writeFileSync(present(), windows ? "" : `#!/bin/sh\nexec '${process.execPath}' '${BIN}' "$@"\n`);
  if (!windows) chmodSync(present(), 0o755);
}, SLOW);

afterAll(() => {
  cleanup();
}, SLOW);

interface Service {
  readonly service: RunningService;
  call<T>(path: string, body: unknown): Promise<T>;
  person(method: string, params: Record<string, unknown>): Promise<unknown>;
  /** Stops it, its start's own work done. */
  stop(): Promise<void>;
}

async function start(): Promise<Service> {
  const service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    maintenance: false,
    say: () => undefined,
    http: { ports: [0], persist: false },
    agentApps: { env, home: user },
  });
  const sessions: { close(): void }[] = [];
  let token: string;
  try {
    token = (
      await signIn({
        user: async () => {
          const session = await classSession(home, service.endpoint.path, "cli-interactive");
          sessions.push(session);
          return session;
        },
      })
    ).token;
  } finally {
    for (const session of sessions) session.close();
  }
  const port = service.status().http?.port ?? 0;
  return {
    service,
    call: async <T>(path: string, body: unknown): Promise<T> => {
      const reply = await post(port, path, body, { token });
      if (reply.status !== 200) throw new Error(`${path} answered ${String(reply.status)}`);
      return (JSON.parse(reply.body) as { result: T }).result;
    },
    person: async (method, params) => {
      const session = await classSession(home, service.endpoint.path, "cli-interactive");
      try {
        return await session.call(method, params, { timeoutMs: 30_000 });
      } finally {
        session.close();
      }
    },
    stop: async () => {
      await service.stop();
      removeRuntimeDir(service);
    },
  };
}

interface PageRow {
  readonly key: string;
  readonly app: string;
  readonly home: string | null;
  readonly tools?: { readonly plan: string };
}

const sameFolder = (shown: string, path: string) =>
  (shown.startsWith("~") ? join(user, shown.slice(1)) : shown).toLowerCase() === path.toLowerCase();

/**
 * Each app's tools turned on through the page from its base file, as a person does it; with
 * `off`, its access then taken back alone, as a failed apply or another computer's setup leaves
 * it. Each file's text once it holds TTasks's entry.
 */
async function setUp(off = false): Promise<Record<App, string>> {
  rmSync(recordFile(), { force: true });
  for (const app of APPS) writeFileSync(FILE[app](), BASE[app]);
  const running = await start();
  try {
    const listed = (await running.person("setup/homes", {})) as { homes: { grant: string }[] };
    if (listed.homes.length > 0) {
      await running.person("setup/home_revoke", { grants: listed.homes.map((h) => h.grant) });
    }
    const view = await running.call<{ rows: PageRow[] }>("/api/v1/machine/apps", {});
    const rowOf = (app: App) => {
      const found = view.rows.find(
        (r) => r.app === app && r.home !== null && sameFolder(r.home, HOME[app]()),
      );
      if (found === undefined) throw new Error(`no ${app} row`);
      return found;
    };
    const applied = await running.call<{ outcomes: { result: string }[] }>(
      "/api/v1/machine/apps_apply",
      {
        changes: APPS.map((app) => ({
          key: rowOf(app).key,
          part: "tools",
          on: true,
          plan: rowOf(app).tools?.plan,
        })),
      },
    );
    expect(applied.outcomes.map((o) => o.result)).toEqual(["done", "done", "done"]);
    if (off) {
      for (const app of APPS) await running.person("setup/home_revoke", { app, home: HOME[app]() });
    }
  } finally {
    await running.stop();
  }
  return {
    "claude-code": read("claude-code"),
    codex: read("codex"),
    "claude-desktop": read("claude-desktop"),
  };
}

const read = (app: App) => readFileSync(FILE[app](), "utf8");

interface SetupRecord {
  homes: { app: App; entry: { command: string; args: string[] }; also: unknown[] }[];
}
const record = (): SetupRecord => JSON.parse(readFileSync(recordFile(), "utf8")) as SetupRecord;

/** The entry as an older build wrote it: `--space` before the arguments, in its file and record. */
function outdate(apps: readonly App[]): void {
  for (const app of apps) {
    writeFileSync(
      FILE[app](),
      read(app).replace(/("mcp",)(\s*)/u, `$1$2"--space",$2"${OLD_SPACE}",$2`),
    );
  }
  const now = record();
  for (const h of now.homes) {
    if (apps.includes(h.app)) h.entry.args.splice(1, 0, "--space", OLD_SPACE);
  }
  writeFileSync(recordFile(), JSON.stringify(now));
}

/** The entry runs TTasks where it was installed before, which is not there any more. */
function move(app: App): void {
  const before = join(root, "before", windows ? "ttasks.exe" : "ttasks");
  const quoted = (path: string) => (app === "codex" ? valueText(path) : JSON.stringify(path));
  writeFileSync(FILE[app](), read(app).replace(quoted(present()), quoted(before)));
  const now = record();
  for (const h of now.homes) if (h.app === app) h.entry.command = before;
  writeFileSync(recordFile(), JSON.stringify(now));
}

/** A start of the service (a new version's), waited out. */
async function startAgain(): Promise<void> {
  await (await start()).stop();
}

const entryOf = (app: App): { command?: unknown; args?: unknown } => {
  if (app === "codex") {
    const text = read(app);
    const args = /\[mcp_servers\.ttasks\][^[]*?args = (\[[^\]]*\])/su.exec(text)?.[1];
    return { args: args === undefined ? undefined : (JSON.parse(args) as unknown) };
  }
  return (JSON.parse(read(app)) as { mcpServers: Record<string, { args?: unknown }> }).mcpServers[
    MCP_SERVER_KEY
  ] as { command?: unknown; args?: unknown };
};

/** Each app's tools as `ttasks setup agents --status --json` says them. */
async function status(): Promise<Record<App, { status: string; why?: string }>> {
  const ran = await runMain(["setup", "agents", "--status", "--json"], {
    home,
    tty: false,
    main: { agents: { env, home: user, systemApplications: join(user, "Apps") } },
  });
  expect(ran.code, ran.stderr).toBe(0);
  const homes = (
    JSON.parse(ran.stdout) as {
      homes: { app: string; home: string; tools: { status: string; why?: string } }[];
    }
  ).homes;
  const of = (app: App) => {
    const found = homes.find(
      (h) => h.app === app && h.home.toLowerCase() === HOME[app]().toLowerCase(),
    );
    if (found === undefined) throw new Error(`no ${app} home`);
    const { status: on, why } = found.tools;
    return { status: on, ...(why === undefined ? {} : { why }) };
  };
  return {
    "claude-code": of("claude-code"),
    codex: of("codex"),
    "claude-desktop": of("claude-desktop"),
  };
}

describe("[A3.3.13.setup.mend-on-start] A start of the service writes again setup's own entries that do not start, and nothing else", () => {
  test(
    "an older build's entry in each app is written again, the rest of each file as it was, and the bridge starts from it",
    async () => {
      const written = await setUp();
      outdate(APPS);
      const stale = Object.fromEntries(APPS.map((app) => [app, read(app)])) as Record<App, string>;
      for (const app of APPS) expect(stale[app], app).not.toBe(written[app]);
      const said = await status();
      for (const app of APPS) expect(said[app], app).toEqual({ status: "off", why: "outdated" });
      await startAgain();
      for (const app of APPS) {
        // Byte for byte the file as setup wrote it: the person's keys and servers untouched.
        expect(read(app), app).toBe(written[app]);
        expect(entryOf(app).args, app).not.toContain("--space");
      }
      // No service runs now to say whether the access is live: the tools would start.
      const now = await status();
      for (const app of APPS) expect(now[app], app).toEqual({ status: "unknown" });
      // Each app saves the copy of its file it read before the repair: the next start mends it
      // again, and setup's record knows the old entry once.
      for (const app of APPS) writeFileSync(FILE[app](), stale[app]);
      const again = await status();
      for (const app of APPS) expect(again[app], app).toEqual({ status: "off", why: "outdated" });
      await startAgain();
      for (const app of APPS) expect(read(app), app).toBe(written[app]);
      for (const h of record().homes) expect(h.also, h.app).toHaveLength(1);
      // The bridge as Claude Code starts it from its entry: exactly its command and arguments.
      const entry = entryOf("claude-code");
      expect(entry.command).toBe(present());
      const args = entry.args as string[];
      const [file, ...argv] = windows ? [process.execPath, BIN, ...args] : [present(), ...args];
      const bridge = await mcpExchange(file, argv, cliEnv(home), [
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "fixture-client", version: "1.0.0" },
          },
        },
      ]);
      expect(bridge.stray, bridge.stderr).toEqual([]);
      expect(bridge.replies.get(1), bridge.stderr).toMatchObject({
        result: { protocolVersion: "2025-11-25" },
      });
    },
    SLOW,
  );

  test(
    "an entry that runs TTasks where it was installed before is written again; one the person changed or took out stays as it is",
    async () => {
      const written = await setUp();
      move("claude-code");
      outdate(["codex", "claude-desktop"]);
      // The person's own change to Codex's entry, and Claude Desktop's taken out.
      writeFileSync(
        FILE.codex(),
        read("codex").replace(OLD_SPACE, "sp_11111111111111111111111111"),
      );
      const desktopDoc = JSON.parse(read("claude-desktop")) as { mcpServers: object };
      Reflect.deleteProperty(desktopDoc.mcpServers, MCP_SERVER_KEY);
      writeFileSync(FILE["claude-desktop"](), JSON.stringify(desktopDoc, null, 2));
      const before = { codex: read("codex"), desktop: read("claude-desktop") };
      await startAgain();
      expect(read("claude-code")).toBe(written["claude-code"]);
      expect(read("codex")).toBe(before.codex);
      expect(read("claude-desktop")).toBe(before.desktop);
    },
    SLOW,
  );

  test(
    "nothing is written where the access is off, nor anywhere when setup has no record",
    async () => {
      await setUp(true);
      outdate(APPS);
      const off = APPS.map(read);
      const recorded = readFileSync(recordFile(), "utf8");
      await startAgain();
      expect(APPS.map(read)).toEqual(off);
      expect(readFileSync(recordFile(), "utf8")).toBe(recorded);

      await setUp();
      outdate(APPS);
      rmSync(recordFile());
      const unrecorded = APPS.map(read);
      await startAgain();
      expect(APPS.map(read)).toEqual(unrecorded);
    },
    SLOW,
  );
});

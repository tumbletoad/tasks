// A fresh install for the first-start tests: a real service process (serve-entry.ts) in a temporary
// TTASKS_HOME with no space and no machine.toml, and a scratch home with a Claude Code and a Codex
// home, whose commands are testkit's fakes (fake-agents.ts): they refuse any file outside that home.
// Sign-in goes the way `ttasks open` goes. Tests only.
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { CLI_NAME } from "../../packages/brand/src/index.ts";
import type { RpcSession } from "../../packages/bridge/src/protocol/index.ts";
import {
  configOf,
  removeRuntimeDir,
  Services,
  stateOf,
  tempRoot,
  waitReady,
  within,
  type ServiceJson,
} from "../../packages/service/test/harness.ts";
import { post } from "../../packages/service/test/http-client.ts";
import { classSession } from "../../packages/service/test/ops-helpers.ts";
import { FAKE_SIGNED_IN, installFakeAgents } from "../../packages/testkit/src/fake-agents.ts";
import { FakeTerminal } from "./fake-terminal.ts";

/** Generous bounds: a loaded machine must not fail a test that is only slow. */
export const SLOW_MS = 120_000;

export interface FreshWorld {
  readonly origin: string;
  /** The scratch home the agent apps are found in. */
  readonly agentHome: string;
  /** Where a new space goes unless the person picks a folder. */
  readonly spaces: string;
  /** The `ttasks open` URL of a fresh code, landing on `to`. */
  signInUrl(to: string): Promise<string>;
  /** Sets one of this machine's settings as the page does, or resets it with null. */
  machine(key: string, value: unknown): Promise<void>;
  /** An operation as the person at a terminal makes it. */
  op(space: string, op: string, input: Record<string, unknown>): Promise<unknown>;
  /** Closes and forgets every space, so the page starts from no space again. Their folders stay. */
  forgetSpaces(): Promise<void>;
  /** TTasks's entry in the scratch Claude Code home, or undefined. */
  claudeEntry(): unknown;
  /** The scratch `~/.claude.json` as it is, or "" when there is none. */
  claudeFile(): string;
  /** The person writes the scratch `~/.claude.json`: `text`, or none. */
  writeClaudeFile(text: string | null): void;
  /**
   * Claude Code started with its home set to the scratch `.claude` folder makes its own settings
   * file there: `text`, or none.
   */
  insideClaude(text: string | null): void;
  /** TTasks's entry in that file, or undefined. */
  insideClaudeEntry(): unknown;
  /** The scratch Codex home's config.toml, or "" when there is none. */
  codexConfig(): string;
  /** The person adds a server to the Codex home's config.toml. */
  addCodexServer(): void;
  /** The person changes one key of TTasks's entry in the Codex home's config.toml. */
  editCodexEntry(): void;
  /** The person writes the Codex home's config.toml as `text`. */
  writeCodex(text: string): void;
  /** Setup's record of the agent homes is damaged; the call gives back how to put it back. */
  damageRecord(): () => void;
  /**
   * The entries setup wrote become ones an older build wrote: Claude Code's and Codex's name a
   * space, in their files and in setup's record, as before the space left the entry.
   */
  outdate(): void;
  /** An empty `.codex-backup` beside the Codex home, found by its name alone; the call takes it away. */
  backupFolder(): () => void;
  /** Codex's settings file made one setup cannot replace; the call undoes it. */
  readOnlyCodex(): () => void;
  /** machine.toml's text, or "" when there is none. */
  machineToml(): string;
  close(): Promise<void>;
}

export async function startFresh(ui: string): Promise<FreshWorld> {
  const temp = tempRoot("e2e-fresh");
  const services = new Services();
  const terminal = new FakeTerminal();
  let json: ServiceJson | undefined;
  const sessions: RpcSession[] = [];
  try {
    // The data folder in the scratch home, where an install puts it, so the page shows it as ~.
    const agentHome = join(temp.root, "u");
    const home = join(agentHome, ".ttasks");
    mkdirSync(join(agentHome, ".claude"), { recursive: true });
    mkdirSync(join(agentHome, ".codex"), { recursive: true });
    const fakes = installFakeAgents(join(temp.root, "fakes"), agentHome);
    // Claude Code is signed in, Codex is not: the agent apps show both.
    writeFileSync(join(agentHome, ".claude", FAKE_SIGNED_IN), "");
    // The installed command the agents' entries run. Nothing runs it in these tests.
    mkdirSync(join(home, "bin"), { recursive: true });
    writeFileSync(
      join(home, "bin", process.platform === "win32" ? `${CLI_NAME}.exe` : CLI_NAME),
      "",
    );
    const proc = terminal.startService(services, home, {
      E2E_UI: ui,
      E2E_FOLDERS: join(temp.root, "folders.txt"),
      E2E_AGENT_HOME: agentHome,
      E2E_AGENT_ENV: JSON.stringify(fakes.env),
    });
    json = await waitReady(home, proc.pid);
    const endpoint = json.endpoint?.path;
    const http = json["http"] as { port?: number } | null;
    if (endpoint === undefined || typeof http?.port !== "number") {
      throw new Error("the service reports no endpoint or UI port");
    }
    const origin = `http://127.0.0.1:${String(http.port)}`;
    const user = await classSession(home, endpoint, "cli-interactive");
    sessions.push(user);
    let token: string | undefined;
    let ops = 0;
    const read = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
    const userCall = (method: string, params: Record<string, unknown>) =>
      user.call(method, params, { timeoutMs: SLOW_MS }) as Promise<Record<string, unknown>>;
    return {
      origin,
      agentHome,
      spaces: join(home, "spaces"),
      signInUrl: async (to) => {
        const minted = (await userCall("ui/mint_code", {})) as { code: string; port: number };
        return `http://127.0.0.1:${String(minted.port)}/#k=${minted.code}&to=${encodeURIComponent(to)}`;
      },
      machine: async (key, value) => {
        const port = Number(new URL(origin).port);
        if (token === undefined) {
          const minted = (await userCall("ui/mint_code", {})) as { code: string };
          const signed = await post(port, "/api/v1/auth/redeem", { code: minted.code });
          token = (JSON.parse(signed.body) as { token: string }).token;
        }
        const reply = await post(port, "/api/v1/machine/pref", { key, value }, { token });
        if (reply.status !== 200) throw new Error(`machine/pref answered ${String(reply.status)}`);
      },
      op: async (space, op, input) => {
        ops += 1;
        return userCall("op/call", {
          space,
          op,
          input: { ...input, request_id: `e2e-fresh-op-${String(ops).padStart(4, "0")}` },
        });
      },
      forgetSpaces: async () => {
        const listed = (await userCall("space/list", {}))["spaces"] as {
          folder: string;
          state: string;
        }[];
        for (const space of listed) {
          if (space.state !== "closed") await userCall("space/close", { space: space.folder });
          await userCall("space/forget", { space: space.folder });
        }
      },
      claudeEntry: () => {
        const text = read(join(agentHome, ".claude.json"));
        if (text === "") return undefined;
        const doc = JSON.parse(text) as { mcpServers?: Record<string, unknown> };
        return doc.mcpServers?.["ttasks"];
      },
      claudeFile: () => read(join(agentHome, ".claude.json")),
      writeClaudeFile: (text) => {
        const file = join(agentHome, ".claude.json");
        if (text === null) rmSync(file, { force: true });
        else writeFileSync(file, text);
      },
      insideClaude: (text) => {
        const file = join(agentHome, ".claude", ".claude.json");
        if (text === null) rmSync(file, { force: true });
        else writeFileSync(file, text);
      },
      insideClaudeEntry: () => {
        const text = read(join(agentHome, ".claude", ".claude.json"));
        if (text === "") return undefined;
        const doc = JSON.parse(text) as { mcpServers?: Record<string, unknown> };
        return doc.mcpServers?.["ttasks"];
      },
      codexConfig: () => read(join(agentHome, ".codex", "config.toml")),
      addCodexServer: () => {
        appendFileSync(
          join(agentHome, ".codex", "config.toml"),
          '\n[mcp_servers.other]\ncommand = "other"\n',
        );
      },
      editCodexEntry: () => {
        const file = join(agentHome, ".codex", "config.toml");
        const text = read(file);
        const edited = text.replace("startup_timeout_sec = 20", "startup_timeout_sec = 45");
        if (edited === text) throw new Error("no entry of TTasks's to change");
        writeFileSync(file, edited);
      },
      writeCodex: (text) => {
        writeFileSync(join(agentHome, ".codex", "config.toml"), text);
      },
      damageRecord: () => {
        const file = join(stateOf(home), "setup", "agents.json");
        const kept = readFileSync(file);
        writeFileSync(file, '{"format": 2, "homes": [');
        return () => {
          writeFileSync(file, kept);
        };
      },
      outdate: () => {
        const old = "sp_00000000000000000000000000";
        const claude = join(agentHome, ".claude.json");
        const doc = JSON.parse(read(claude)) as {
          mcpServers: Record<string, { args: string[] }>;
        };
        doc.mcpServers["ttasks"]?.args.splice(1, 0, "--space", old);
        writeFileSync(claude, JSON.stringify(doc, null, 2));
        const codex = join(agentHome, ".codex", "config.toml");
        writeFileSync(codex, read(codex).replace(/(args = \["mcp", )/u, `$1"--space", "${old}", `));
        const file = join(stateOf(home), "setup", "agents.json");
        const record = JSON.parse(readFileSync(file, "utf8")) as {
          homes: { entry: { args: string[] } }[];
        };
        for (const h of record.homes) h.entry.args.splice(1, 0, "--space", old);
        writeFileSync(file, JSON.stringify(record));
      },
      backupFolder: () => {
        const folder = join(agentHome, ".codex-backup");
        mkdirSync(folder);
        return () => {
          rmSync(folder, { recursive: true });
        };
      },
      readOnlyCodex: () => {
        // Windows refuses to replace a read-only file; elsewhere the folder decides.
        const windows = process.platform === "win32";
        const folder = join(agentHome, ".codex");
        const target = windows ? join(folder, "config.toml") : folder;
        const mode = statSync(target).mode & 0o777;
        chmodSync(target, windows ? 0o444 : 0o555);
        return () => {
          chmodSync(target, mode);
        };
      },
      machineToml: () => read(join(configOf(home), "machine.toml")),
      close: async () => {
        await within(terminal.close(), SLOW_MS, "the fake terminal did not close");
        for (const s of sessions.splice(0)) s.close();
        proc.send("stop");
        await within(proc.exit, SLOW_MS, "the service did not stop").catch(() =>
          services.stopAll(),
        );
        removeRuntimeDir(json);
        temp.cleanup();
      },
    };
  } catch (error) {
    for (const s of sessions.splice(0)) s.close();
    await terminal.close();
    await services.stopAll();
    removeRuntimeDir(json);
    if (existsSync(temp.root)) temp.cleanup();
    throw error;
  }
}

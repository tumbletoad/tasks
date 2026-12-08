import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { RunModel } from "@ttasks/contracts/runs";
import { CLAUDE_MODELS } from "@ttasks/runs";
import type { Instance } from "@ttasks/launch";
import type { InstanceProgram, RunAgents } from "../src/runs/agent.ts";
import { ASK_AGAIN_MS, askProgram, InstanceModels, type AskProgram } from "../src/runs/models.ts";

const CODEX: Instance = {
  id: "codex",
  target: "codex-cli",
  label: "Codex",
  account: "",
  spaces: [],
  exec: process.execPath,
  argsPrefix: [],
  configHome: undefined,
  env: { CODEX_HOME: "/home/a/.codex-work" },
  openPermission: "inherit",
  runPermission: "inherit",
  extraArgs: [],
  viaLoginShell: false,
  remoteAllowed: false,
  enabled: true,
};

const LARGE: RunModel = { id: "model-large", name: "Large", efforts: ["low", "high"] };
const SMALL: RunModel = { id: "model-small", name: "Small" };

/** The models cache over a fake program: each ask waits until the test answers it. */
function world() {
  let instances: readonly Instance[] = [CODEX];
  let now = 1_000_000;
  let told = 0;
  const asks: {
    readonly program: InstanceProgram;
    readonly args: readonly string[];
    readonly answer: (models: readonly RunModel[] | undefined) => void;
  }[] = [];
  const agents: RunAgents = {
    platform: process.platform,
    home: "/home/a",
    version: "1.2.3",
    instances: () => instances,
    folder: () => Promise.reject(new Error("no folder")),
    base: () => Promise.resolve({ kind: "service", env: { PATH: "/usr/bin" } }),
    command: () => undefined,
  };
  const askProgram: AskProgram = (program, ask) =>
    new Promise((resolve) => {
      asks.push({ program, args: ask.args, answer: resolve });
    });
  const models = new InstanceModels({
    agents,
    cwd: "/state",
    changed: () => {
      told += 1;
    },
    now: () => now,
    askProgram,
  });
  /** Lets the ask that started reach the program. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    models,
    asks,
    settle,
    told: () => told,
    pass: (ms: number) => {
      now += ms;
    },
    set: (list: readonly Instance[]) => {
      instances = list;
    },
  };
}

describe("[A4.3.11.models.kept] the models an instance offers: asked of its program, kept while they serve", () => {
  test("the first listing asks once in the instance's own environment, and the answer is told and kept", async () => {
    const w = world();
    expect(w.models.of("codex")).toBeUndefined();
    expect(w.models.of("codex")).toBeUndefined();
    await w.settle();
    expect(w.asks).toHaveLength(1);
    const [ask] = w.asks;
    expect(ask?.args).toEqual(["app-server"]);
    expect(ask?.program.env["CODEX_HOME"]).toBe("/home/a/.codex-work");
    ask?.answer([LARGE, SMALL]);
    await w.settle();
    expect(w.told()).toBe(1);
    expect(w.models.of("codex")).toEqual([LARGE, SMALL]);
    expect(w.asks).toHaveLength(1);
  });

  test("an old answer serves while the program is asked again, and a failed ask keeps it without asking again at once", async () => {
    const w = world();
    w.models.of("codex");
    await w.settle();
    w.asks[0]?.answer([LARGE]);
    await w.settle();
    w.pass(ASK_AGAIN_MS);
    expect(w.models.of("codex")).toEqual([LARGE]);
    await w.settle();
    expect(w.asks).toHaveLength(2);
    w.asks[1]?.answer(undefined);
    await w.settle();
    expect(w.models.of("codex")).toEqual([LARGE]);
    w.pass(ASK_AGAIN_MS - 1);
    w.models.of("codex");
    await w.settle();
    expect(w.asks).toHaveLength(2);
    expect(w.told()).toBe(1);
  });

  test("an instance whose account home changed is asked anew, and its old models are not shown for it", async () => {
    const w = world();
    w.models.of("codex");
    await w.settle();
    w.asks[0]?.answer([LARGE]);
    await w.settle();
    w.set([{ ...CODEX, env: { CODEX_HOME: "/home/a/.codex-personal" } }]);
    expect(w.models.of("codex")).toBeUndefined();
    await w.settle();
    expect(w.asks[1]?.program.env["CODEX_HOME"]).toBe("/home/a/.codex-personal");
    // The answer of the ask before the change is no answer for the instance now.
    w.asks[1]?.answer([SMALL]);
    await w.settle();
    expect(w.models.of("codex")).toEqual([SMALL]);
  });

  test("while a page looks, each poll asks an instance whose answer is due, and only then", async () => {
    const w = world();
    w.models.askDue();
    await w.settle();
    expect(w.asks).toHaveLength(1);
    w.asks[0]?.answer([LARGE]);
    await w.settle();
    w.models.askDue();
    w.pass(ASK_AGAIN_MS - 1);
    w.models.askDue();
    await w.settle();
    expect(w.asks).toHaveLength(1);
    w.pass(1);
    w.models.askDue();
    await w.settle();
    expect(w.asks).toHaveLength(2);
    w.asks[1]?.answer([LARGE, SMALL]);
    await w.settle();
    expect(w.told()).toBe(2);
  });

  test("an instance that cannot run offers no models and starts nothing", async () => {
    const w = world();
    w.set([{ ...CODEX, enabled: false }]);
    expect(w.models.of("codex")).toBeUndefined();
    expect(w.models.of("gone")).toBeUndefined();
    await w.settle();
    expect(w.asks).toHaveLength(0);
  });
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("[A4.3.11.models.ended] an ask ends with what its program started", () => {
  test("a program that exits without an answer and leaves a child holding its output: the ask has no answer and ends, and so does the child", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ttasks-models-"));
    const pidFile = join(dir, "child.pid");
    // The child shares the program's output and would hold it open for good.
    const script = [
      'const { spawn } = require("node:child_process");',
      'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { stdio: ["ignore", "inherit", "ignore"] });',
      `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
      "process.exit(0);",
    ].join("\n");
    const env = Object.fromEntries(
      Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
    );
    let pid = 0;
    try {
      const models = await askProgram(
        { command: process.execPath, args: ["-e", script], env },
        { args: [], ask: CLAUDE_MODELS.ask },
        dir,
      );
      expect(models).toBeUndefined();
      pid = Number(readFileSync(pidFile, "utf8"));
      // On Windows what a program left after its exit cannot be found (the helper runner's limit).
      if (process.platform !== "win32") {
        for (let i = 0; i < 200 && alive(pid); i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        expect(alive(pid)).toBe(false);
      }
    } finally {
      if (pid > 0 && alive(pid)) process.kill(pid, "SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

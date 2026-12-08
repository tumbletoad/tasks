import { describe, expect, test } from "vitest";
import type { RunModel } from "@ttasks/contracts/runs";
import type { Instance } from "@ttasks/launch";
import type { InstanceProgram, RunAgents } from "../src/runs/agent.ts";
import { ASK_AGAIN_MS, InstanceModels, type AskProgram } from "../src/runs/models.ts";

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

  test("an instance that cannot run offers no models and starts nothing", async () => {
    const w = world();
    w.set([{ ...CODEX, enabled: false }]);
    expect(w.models.of("codex")).toBeUndefined();
    expect(w.models.of("gone")).toBeUndefined();
    await w.settle();
    expect(w.asks).toHaveLength(0);
  });
});

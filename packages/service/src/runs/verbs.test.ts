// `runs/show` says truly whether the answer it returns is whole. Fixture records only.
import { describe, expect, test } from "vitest";
import { RUN_LIMITS, type RunRecord, type RunResult } from "@ttasks/contracts/runs";
import type { UsableSpace } from "../ops/index.ts";
import { WORK_ON_IT } from "./agent.ts";
import type { RunLive, RunService } from "./service.ts";
import { runVerbs } from "./verbs.ts";

const RUN = "ru_00r5mfcw5rfzxb9enb2vg50z3g";

const result = (patch: Partial<RunResult>): RunResult => ({
  ok: true,
  outcome: "success",
  exitCode: 0,
  signal: null,
  nativeId: null,
  text: "The report starts here",
  error: null,
  usage: null,
  appTools: null,
  declined: 0,
  permissionDenials: 0,
  durationMs: 10,
  ...patch,
});

const record = (patch: Partial<RunRecord>): RunRecord => ({
  id: RUN,
  task: "t_00r5mfcw5rfzxb9enb2vg50z3h",
  session: null,
  machine: "m_00r5mfcw5rfzxb9enb2vg50z3j",
  instance: "codex-work",
  adapter: "codex",
  request: WORK_ON_IT,
  briefHash: "0".repeat(64),
  permission: "full-access",
  limits: RUN_LIMITS.task,
  state: "succeeded",
  reason: null,
  attempt: 1,
  evidence: {},
  at: { queued: 1 },
  result: null,
  queuedAt: 1,
  startedAt: 2,
  endedAt: 3,
  version: 1,
  ...patch,
});

/** `runs/show` over a store that holds `run`, with what the service knows of it now. */
function show(run: RunRecord, live: RunLive = {}): Promise<unknown> {
  const runs = {
    show: () => Promise.resolve({ run, task: "M-14" }),
    live: () => live,
  } as unknown as RunService;
  const verbs = runVerbs({ runs, space: () => ({ id: "sp_x" }) as unknown as UsableSpace });
  return verbs["runs/show"]?.({ run: RUN }, "cli-interactive") ?? Promise.reject(new Error());
}

describe("[A4.3.11.run.answer-cut] ttasks run show says whether the answer it shows is whole", () => {
  test("an ended run's answer that its record marks as cut is final and cut", async () => {
    const cut = record({ result: result({ textFinal: true, textCut: true }) });
    expect(await show(cut)).toMatchObject({
      answer: "The report starts here",
      answer_final: true,
      answer_cut: true,
    });
    const whole = record({ result: result({ textFinal: true }) });
    expect(await show(whole)).toMatchObject({ answer_final: true, answer_cut: false });
  });

  test("a working run's answer so far says whether it is final and whether it is cut", async () => {
    const working = record({ state: "running", endedAt: null });
    const said = { text: "Half of it", final: true, cut: true };
    expect(await show(working, { said })).toMatchObject({
      answer: "Half of it",
      answer_final: true,
      answer_cut: true,
    });
    expect(await show(working)).toMatchObject({
      answer: null,
      answer_final: false,
      answer_cut: false,
    });
  });
});

describe("[A4.3.11.run.options] a run's options and access, from the start to what it shows", () => {
  /** `runs/start` over a service that records what it was asked and queues `run`. */
  function start(params: Record<string, unknown>) {
    const asked: unknown[] = [];
    const runs = {
      queueTask: (_space: string, request: unknown) => {
        asked.push(request);
        return Promise.resolve(record({ state: "queued" }));
      },
      show: () => Promise.resolve(undefined),
      live: () => ({}),
    } as unknown as RunService;
    const verbs = runVerbs({ runs, space: () => ({ id: "sp_x" }) as unknown as UsableSpace });
    const started =
      verbs["runs/start"]?.(
        { task: "M-14", request_id: "run-options-start-0001", ...params },
        "cli-interactive",
      ) ?? Promise.reject(new Error());
    return { asked, started };
  }

  test("the options switched and the access reach the run; none of them is the app's default and full access", async () => {
    const named = start({ options: { fast: true, ultracode: false }, permission: "read-only" });
    await named.started;
    expect(named.asked[0]).toMatchObject({
      options: { fast: true, ultracode: false },
      permission: "read-only",
    });
    const plain = start({});
    await plain.started;
    expect(plain.asked[0]).not.toHaveProperty("options");
    expect(plain.asked[0]).not.toHaveProperty("permission");
  });

  test("an option or an access a run does not take is refused, and nothing is queued", async () => {
    for (const params of [
      { options: { turbo: true } },
      { options: { fast: "yes" } },
      { permission: "inherit" },
    ]) {
      const odd = start(params);
      await expect(odd.started).rejects.toMatchObject({ code: "invalid_input" });
      expect(odd.asked).toEqual([]);
    }
  });

  test("it shows the options asked, off ones included, whether the app reported it fast, and its access", async () => {
    const asked = record({ options: { fast: true, ultracode: false }, permission: "auto-edit" });
    expect(await show(asked)).toMatchObject({
      options: { fast: true, ultracode: false },
      permission: "auto-edit",
    });
    expect(await show(asked)).not.toHaveProperty("fast");
    // The app said the run was not fast.
    expect(await show(record({ ...asked, evidence: { fast: "off" } }))).toMatchObject({
      options: { fast: true },
      fast: false,
    });
    // A model that is fast by default, reported so, although nothing was asked.
    const byDefault = await show(record({ evidence: { fast: "on" } }));
    expect(byDefault).toMatchObject({ fast: true, permission: "full-access" });
    expect(byDefault).not.toHaveProperty("options");
  });
});

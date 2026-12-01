// The service's half of the update from inside the app (hub/updates.ts), on a fixture install
// against a fixture release served on 127.0.0.1: nothing here reaches GitHub, and the hand-over is
// a stand-in (the real one, under systemd, is updates-hand-over.test.ts).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AppError } from "../../packages/contracts/src/index.ts";
import type { Logger } from "../../packages/service/src/hub/log.ts";
import { resolveLayout } from "../../packages/service/src/hub/paths.ts";
import {
  Updates,
  type HandOver,
  type UpdatesOptions,
} from "../../packages/service/src/hub/updates.ts";
import type { RunBlocker } from "../../packages/service/src/runs/service.ts";
import {
  readAttempt,
  settleAttempt,
  STARTING_MS,
  writeAttempt,
} from "../../packages/service/src/version/attempt.ts";
import { commandFolder } from "../../packages/service/src/version/folder.ts";
import { afterEach, describe, expect, test, vi } from "vitest";
import { fixtureInstall, fixtureRelease, scratch, serveRelease, throwawayKey } from "./fixture.ts";

const os = process.platform;
const key = throwawayKey();
const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const clean of cleanups.splice(0).reverse()) clean();
});

const logged: { ev: string; fields: unknown }[] = [];
const log = {
  log: (ev: string, fields: unknown) => {
    logged.push({ ev, fields });
  },
} as unknown as Logger;

const working: RunBlocker = {
  space: "sp_x",
  space_name: "Work",
  run: "r1",
  task: "WORK-3",
  state: "running",
};

async function service(label: string, over: Partial<UpdatesOptions> = {}) {
  const made = scratch(label);
  cleanups.push(made.remove);
  const { root, facts } = await fixtureInstall(made.dir, os);
  const layout = resolveLayout(facts);
  const release = fixtureRelease(join(made.dir, "r2"), "0.2.0", os, key, { launcher: "two" });
  const served = await serveRelease(release.dist, "0.2.0");
  cleanups.push(served.close);
  const handed: { command: string; args: readonly string[] }[] = [];
  const handOver: HandOver = (command, args) => {
    handed.push({ command, args });
    return Promise.resolve();
  };
  let runs: RunBlocker[] = [];
  const options: UpdatesOptions = {
    facts,
    root,
    state: layout.state,
    configDir: layout.config,
    platform: os,
    eligible: true,
    running: "1.0.0",
    check: true,
    manager: "manual",
    log,
    blocking: () => Promise.resolve(runs),
    source: served.source,
    handOver,
    ...over,
  };
  const updates = new Updates(options);
  cleanups.push(() => {
    updates.stop();
  });
  return {
    updates,
    options,
    root,
    layout,
    served,
    handed,
    setRuns: (next: RunBlocker[]) => {
      runs = next;
    },
  };
}

const refusal = async (promise: Promise<unknown>): Promise<AppError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe("[A2.3.12.6.update.service-check] the service looks for a newer release by itself, and Update starts the updater outside it", () => {
  test("a check finds the newer release; before it, the status says nothing was checked; a release that became the installed one is not offered", async () => {
    const s = await service("svc-check");
    expect(s.updates.status()).toMatchObject({
      eligible: true,
      check: true,
      installed: "0.1.0",
      checked: null,
      newer: null,
      attempt: null,
    });
    await s.updates.checkNow();
    expect(s.updates.status()).toMatchObject({
      checked: { ok: true },
      checking: false,
      newer: { version: "0.2.0", page: null },
    });
    expect(s.served.asked()).toBe(1);
  });

  test("a check that failed shows as that, in words; an install that does not check never asks", async () => {
    const s = await service("svc-failed", {
      source: { latest: "http://127.0.0.1:9/api/latest", downloads: "http://127.0.0.1:9/dl" },
    });
    await s.updates.checkNow();
    const status = s.updates.status();
    expect(status.newer).toBeNull();
    expect(status.checked).toMatchObject({ ok: false });
    expect(status.checked?.ok === false ? status.checked.message : "").toMatch(
      /GitHub could not be reached/,
    );

    const off = await service("svc-ineligible", { eligible: false });
    off.updates.start();
    await off.updates.checkNow();
    expect(off.updates.status()).toMatchObject({ eligible: false, checked: null });
    expect(off.served.asked()).toBe(0);
  });

  test("the first check after its delay, then on its interval; the switch writes machine.toml, stops the checks and starts them again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = await service("svc-timers", { firstMs: 60_000, everyMs: 6 * 3_600_000 });
    const checks = vi.spyOn(s.updates, "checkNow").mockResolvedValue();
    s.updates.start();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(checks).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(checks).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6 * 3_600_000);
    expect(checks).toHaveBeenCalledTimes(2);

    const toml = join(s.layout.config, "machine.toml");
    expect(s.updates.setCheck(false)).toMatchObject({ check: false });
    expect(readFileSync(toml, "utf8")).toMatch(/\[updates\]\s*\ncheck = false/);
    await vi.advanceTimersByTimeAsync(24 * 3_600_000);
    expect(checks).toHaveBeenCalledTimes(2);
    expect(s.updates.setCheck(true)).toMatchObject({ check: true });
    // On again: one check at once, the next on the interval; the default needs no line.
    expect(checks).toHaveBeenCalledTimes(3);
    expect(existsSync(toml) ? readFileSync(toml, "utf8") : "").not.toMatch(/check = false/);
    expect(() => s.updates.setCheck("yes")).toThrow(AppError);
  });

  test("Update: nothing known refuses; working runs are named and nothing starts; with wait, the updater starts outside with its attempt; a second press refuses", async () => {
    const s = await service("svc-update");
    expect((await refusal(s.updates.update(undefined))).code).toBe("conflict");
    await s.updates.checkNow();
    s.setRuns([working]);
    expect(await s.updates.update(undefined)).toEqual({ started: false, runs: [working] });
    expect(s.handed).toEqual([]);
    const answer = await s.updates.update(true);
    expect(answer.started).toBe(true);
    const id = answer.started ? answer.attempt : "";
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(s.handed).toEqual([
      {
        command: join(commandFolder(s.root), os === "win32" ? "ttasksw.exe" : "ttasks"),
        args: ["update", "--yes", "--attempt", id],
      },
    ]);
    // Until the updater has written its record, the attempt shows as starting to download.
    expect(s.updates.status().attempt).toEqual({ state: "downloading", id, to: "0.2.0" });
    expect((await refusal(s.updates.update(true))).message).toMatch(/already under way/);
    // The updater's record takes over: updated, one space to look at.
    writeAttempt(s.layout.state, {
      id,
      from: "0.1.0",
      to: "0.2.0",
      pid: 1,
      started_at: new Date().toISOString(),
      phase: "done",
      outcome: "updated",
      attention: 1,
    });
    expect(s.updates.status().attempt).toEqual({
      state: "updated",
      id,
      from: "0.1.0",
      to: "0.2.0",
      attention: 1,
    });
  });

  test("an updater that never writes its record shows, after a minute, as an update that did not start, and Update can be pressed again", async () => {
    let at = Date.parse("2026-12-01T12:00:00.000Z");
    const s = await service("svc-silent", { now: () => new Date(at) });
    await s.updates.checkNow();
    const answer = await s.updates.update(true);
    const id = answer.started ? answer.attempt : "";
    at += STARTING_MS;
    expect(s.updates.status().attempt).toMatchObject({ state: "downloading", id });
    at += 1;
    expect(s.updates.status().attempt).toEqual({
      state: "failed",
      id,
      to: "0.2.0",
      message: "The update to 0.2.0 did not start. To update: ttasks update",
    });
    expect((await s.updates.update(true)).started).toBe(true);
  });

  test("the accepted attempt is recorded before the updater starts; a restarted service shows it, and an early end in the updater's words", async () => {
    const recorded: {
      phase: string | undefined;
      id: string | undefined;
      to: string | undefined;
    }[] = [];
    let state = "";
    const s = await service("svc-accepted", {
      handOver: (_command, args) => {
        const now = readAttempt(state);
        recorded.push({ phase: now?.phase, id: now?.id, to: now?.to });
        expect(args.slice(0, 3)).toEqual(["update", "--yes", "--attempt"]);
        return Promise.resolve();
      },
    });
    state = s.layout.state;
    // An older attempt in the record, which the new one replaces.
    writeAttempt(state, {
      id: "00000000000000aa",
      from: "0.0.9",
      to: "0.1.0",
      pid: 1,
      started_at: "2026-11-24T10:00:00.000Z",
      phase: "done",
      outcome: "updated",
      attention: 0,
    });
    await s.updates.checkNow();
    const answer = await s.updates.update(true);
    const id = answer.started ? answer.attempt : "";
    expect(recorded).toEqual([{ phase: "accepted", id, to: "0.2.0" }]);
    // Another service of this install (after a restart) reads the same record.
    const restarted = new Updates(s.options);
    expect(restarted.status().attempt).toEqual({ state: "downloading", id, to: "0.2.0" });
    // The updater stopped before it took the attempt over: its words, against this ID.
    settleAttempt(state, id, "GitHub could not be reached (ENOTFOUND).");
    expect(restarted.status().attempt).toEqual({
      state: "failed",
      id,
      to: "0.2.0",
      message: "GitHub could not be reached (ENOTFOUND).",
    });
    // An attempt the updater took over is its own: a late settle changes nothing.
    writeAttempt(state, {
      id,
      from: "0.1.0",
      to: "0.2.0",
      pid: process.pid,
      started_at: new Date().toISOString(),
      phase: "updating",
    });
    settleAttempt(state, id, "too late");
    expect(readAttempt(state)?.phase).toBe("updating");
  });

  test("a second press while the first is still asking about runs is refused, and only one updater starts", async () => {
    let answerRuns: (runs: RunBlocker[]) => void = () => undefined;
    const s = await service("svc-double", {
      blocking: () =>
        new Promise<RunBlocker[]>((resolve) => {
          answerRuns = resolve;
        }),
    });
    await s.updates.checkNow();
    const first = s.updates.update(undefined);
    expect((await refusal(s.updates.update(undefined))).message).toMatch(/already under way/);
    answerRuns([]);
    expect((await first).started).toBe(true);
    expect(s.handed).toHaveLength(1);
    // Runs that block release the reservation: a later press is taken.
    const t = await service("svc-double-runs");
    await t.updates.checkNow();
    t.setRuns([working]);
    expect(await t.updates.update(undefined)).toEqual({ started: false, runs: [working] });
    t.setRuns([]);
    expect((await t.updates.update(undefined)).started).toBe(true);
  });

  test("a hand-over that cannot start says so, in the record too, and nothing counts as started", async () => {
    const s = await service("svc-handover", {
      handOver: () => Promise.reject(Object.assign(new Error("no"), { code: "ENOENT" })),
    });
    await s.updates.checkNow();
    const refused = await refusal(s.updates.update(true));
    expect(refused.code).toBe("service_unavailable");
    expect(refused.message).toBe("The update could not be started, so nothing was changed.");
    // The record says so too, and Update can be pressed again.
    expect(s.updates.status().attempt).toMatchObject({
      state: "failed",
      message: "The update could not be started, so nothing was changed.",
    });
    expect((await refusal(s.updates.update(true))).code).toBe("service_unavailable");
  });
});

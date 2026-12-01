// The new build's half of an update's trial (version/trial.ts), in-process on a test home: each
// space the updater names is judged with this build's code, and only one that would not open for
// writing fails. The rehearsal of a migration itself is storage's (rehearse.test.ts).
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createSpace, newId, type Id } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import type { HostFacts } from "../src/hub/paths.ts";
import { readTrialAnswer, readTrialInput, runTrial, TRIAL_FORMAT } from "../src/version/trial.ts";
import { registerSpaces, stateOf, tempRoot } from "./harness.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setUp(machine: Id<"m">) {
  const { root, cleanup } = tempRoot("trial");
  cleanups.push(cleanup);
  const home = join(root, "h");
  mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(stateOf(home), "machine.json"),
    JSON.stringify({
      machine_id: machine,
      name: "fixture-machine",
      created_at: "2026-12-01T08:00:00.000Z",
    }),
    { mode: 0o600 },
  );
  const facts: HostFacts = {
    platform: process.platform,
    env: { TTASKS_HOME: home },
    accountHome: undefined,
    uid: process.getuid?.(),
  };
  return { root, home, facts };
}

const space = async (folder: string, machine: Id<"m">) =>
  createSpace(await checkedDriver(), folder, {
    name: "Work",
    ownerLabel: "Mira",
    machineId: machine,
  });

describe("[A2.3.12.6.update.trial] the new build judges each space the updater names with its own code", () => {
  test("a space it would open passes; one whose folder moved, holds another space or is another machine's fails; one removed since is skipped", async () => {
    const machine = newId("m");
    const { root, home, facts } = setUp(machine);
    const ok = await space(join(root, "ok"), machine);
    const moved = await space(join(root, "moved"), machine);
    const other = await space(join(root, "other"), newId("m"));
    const swapped = await space(join(root, "swapped"), machine);
    const stranger = await space(join(root, "stranger"), machine);
    registerSpaces(home, [
      { path: ok.folder, id: ok.space.spaceId },
      { path: moved.folder, id: moved.space.spaceId },
      { path: other.folder, id: other.space.spaceId },
      // The entry names one space; its folder now holds another.
      { path: stranger.folder, id: swapped.space.spaceId },
    ]);
    renameSync(moved.folder, join(root, "moved-away"));
    const answer = await runTrial(
      {
        format: TRIAL_FORMAT,
        entries: [
          { entry: 0, id: ok.space.spaceId },
          { entry: 1, id: moved.space.spaceId },
          { entry: 2, id: other.space.spaceId },
          { entry: 3, id: swapped.space.spaceId },
          // Not in machine.toml (any more): not writable now, so not in the condition.
          { entry: 4, id: newId("sp") },
        ],
      },
      facts,
    );
    expect(answer.format).toBe(TRIAL_FORMAT);
    expect(answer.spaces.map((s) => [s.entry, s.verdict, s.code])).toEqual([
      [0, "ok", undefined],
      [1, "failed", expect.any(String)],
      [2, "failed", "not_authority"],
      [3, "failed", "other_space"],
      [4, "skipped", undefined],
    ]);
    // Every failure says why in words a person reads, and names no folder.
    for (const failed of answer.spaces.filter((s) => s.verdict === "failed")) {
      expect(failed.message).toMatch(/\w/);
      expect(failed.message).not.toContain(root);
    }
  });

  test("the contract's two documents: input that is not one is not understood, the answer is the last line", () => {
    expect(readTrialInput("not json")).toBeUndefined();
    expect(readTrialInput(JSON.stringify({ format: 2, entries: [] }))).toBeUndefined();
    expect(
      readTrialInput(JSON.stringify({ format: 1, entries: [{ entry: -1, id: "x" }] })),
    ).toBeUndefined();
    expect(
      readTrialInput(JSON.stringify({ format: 1, entries: [{ entry: 0, id: "sp_x" }] })),
    ).toEqual({
      format: 1,
      entries: [{ entry: 0, id: "sp_x" }],
    });
    const answer = { format: 1, spaces: [{ entry: 0, id: "sp_x", verdict: "ok" }] };
    expect(readTrialAnswer(`a warning\n${JSON.stringify(answer)}\n`)).toEqual(answer);
    expect(readTrialAnswer("")).toBeUndefined();
    expect(readTrialAnswer(JSON.stringify({ format: 2, spaces: [] }))).toBeUndefined();
  });
});

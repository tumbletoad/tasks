// The new build's half of an update's trial (version/trial.ts), in-process on a test home: each
// space the updater names is found in the folder this machine's service writes it in and judged
// with this build's code; only one that would not open for writing fails, and a machine.toml that
// would stop the new service is named. The rehearsal of a migration itself is storage's
// (rehearse.test.ts).
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createSpace, newId, type Id } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import type { HostFacts } from "../src/hub/paths.ts";
import { recordWriterFolder } from "../src/hub/space-settings.ts";
import { readTrialAnswer, readTrialInput, runTrial, TRIAL_FORMAT } from "../src/version/trial.ts";
import { configOf, registerSpaces, stateOf, tempRoot } from "./harness.ts";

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

/** A space this machine's service opened as its writer in `folder`. */
async function written(home: string, folder: string, machine: Id<"m">) {
  const made = await createSpace(await checkedDriver(), folder, {
    name: "Work",
    ownerLabel: "Mira",
    machineId: machine,
  });
  recordWriterFolder(stateOf(home), made.space.spaceId, made.folder);
  return made;
}

const trial = (facts: HostFacts, spaces: string[]) =>
  runTrial({ format: TRIAL_FORMAT, spaces }, facts);

describe("[A2.3.12.6.update.trial] the new build judges each space the updater names with its own code", () => {
  test("a space it would open passes; one whose folder moved, holds another space or is another machine's fails", async () => {
    const machine = newId("m");
    const { root, home, facts } = setUp(machine);
    const ok = await written(home, join(root, "ok"), machine);
    const moved = await written(home, join(root, "moved"), machine);
    const other = await written(home, join(root, "other"), newId("m"));
    const swapped = await written(home, join(root, "swapped"), machine);
    const stranger = await written(home, join(root, "stranger"), machine);
    // The folder this machine writes `swapped` in now holds another space.
    recordWriterFolder(stateOf(home), swapped.space.spaceId, stranger.folder);
    renameSync(moved.folder, join(root, "moved-away"));
    const unknown = newId("sp");
    const answer = await trial(facts, [
      ok.space.spaceId,
      moved.space.spaceId,
      other.space.spaceId,
      swapped.space.spaceId,
      unknown,
    ]);
    expect(answer.format).toBe(TRIAL_FORMAT);
    expect(answer.config).toBeUndefined();
    expect(answer.spaces.map((s) => [s.id, s.verdict, s.code])).toEqual([
      [ok.space.spaceId, "ok", undefined],
      [moved.space.spaceId, "failed", expect.any(String)],
      [other.space.spaceId, "failed", "not_authority"],
      [swapped.space.spaceId, "failed", "other_space"],
      [unknown, "failed", "no_folder"],
    ]);
    // Every failure says why in words a person reads, and names no folder.
    for (const failed of answer.spaces.filter((s) => s.verdict === "failed")) {
      expect(failed.message).toMatch(/\w/);
      expect(failed.message).not.toContain(root);
    }
  });

  test("a space is found by its folder and ID, not its row: forgetting a space above it still checks it", async () => {
    const machine = newId("m");
    const { root, home, facts } = setUp(machine);
    const a = await written(home, join(root, "a"), machine);
    const b = await written(home, join(root, "b"), machine);
    registerSpaces(home, [
      { path: a.folder, id: a.space.spaceId },
      { path: b.folder, id: b.space.spaceId },
    ]);
    expect((await trial(facts, [b.space.spaceId])).spaces).toEqual([
      { id: b.space.spaceId, verdict: "ok" },
    ]);
    // A is forgotten: B moves up a row in machine.toml while the running service keeps its entry.
    registerSpaces(home, [{ path: b.folder, id: b.space.spaceId }]);
    // B's folder now holds a space another machine writes: the trial still reads B's folder.
    renameSync(b.folder, join(root, "b-away"));
    await written(home, b.folder, newId("m"));
    recordWriterFolder(stateOf(home), b.space.spaceId, b.folder);
    const after = await trial(facts, [b.space.spaceId]);
    expect(after.spaces.map((s) => s.verdict)).toEqual(["failed"]);
  });

  test("a machine.toml that would stop the new service is named in the service's own words", async () => {
    const machine = newId("m");
    const { root, home, facts } = setUp(machine);
    const ok = await written(home, join(root, "ok"), machine);
    mkdirSync(configOf(home), { recursive: true, mode: 0o700 });
    writeFileSync(join(configOf(home), "machine.toml"), "[[spaces]\nid = ", { mode: 0o600 });
    const answer = await trial(facts, [ok.space.spaceId]);
    expect(answer.config).toMatch(/machine\.toml has a problem the service cannot start with/);
    expect(answer.spaces).toEqual([{ id: ok.space.spaceId, verdict: "ok" }]);
  });

  test("the contract's two documents: input that is not one is not understood, the answer is the last line", () => {
    expect(readTrialInput("not json")).toBeUndefined();
    expect(readTrialInput(JSON.stringify({ format: 2, spaces: [] }))).toBeUndefined();
    expect(readTrialInput(JSON.stringify({ format: 1, spaces: [3] }))).toBeUndefined();
    expect(readTrialInput(JSON.stringify({ format: 1, spaces: ["sp_x"] }))).toEqual({
      format: 1,
      spaces: ["sp_x"],
    });
    const answer = { format: 1, spaces: [{ id: "sp_x", verdict: "ok" }] };
    expect(readTrialAnswer(`a warning\n${JSON.stringify(answer)}\n`)).toEqual(answer);
    expect(readTrialAnswer("")).toBeUndefined();
    expect(readTrialAnswer(JSON.stringify({ format: 2, spaces: [] }))).toBeUndefined();
  });
});

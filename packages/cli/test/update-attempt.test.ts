// `ttasks update --attempt <id>`, the updater the service's Update starts: however it ends before
// the updater takes the attempt over, its own last words land in the record against that ID.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { readAttempt, writeAttempt } from "../../service/src/version/attempt.ts";
import { runMain } from "./cli-harness.ts";

const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("[A2.3.12.6.update.attempt] an update the service started records an early end in its own words", () => {
  test("stopped before it began: the accepted attempt is settled against its ID with what it said", async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-attempt-cli-")));
    work.push(home);
    const state = join(home, "state");
    mkdirSync(state, { recursive: true });
    const id = "0123456789abcdef";
    writeAttempt(state, {
      id,
      from: "0.1.0",
      to: "0.2.0",
      pid: 0,
      started_at: new Date().toISOString(),
      phase: "accepted",
    });
    // From source there is nothing to update: an early end, as a refusal or no network would be.
    const ran = await runMain(["update", "--yes", "--attempt", id], { home });
    expect(ran.code).not.toBe(0);
    expect(readAttempt(state)).toMatchObject({
      id,
      to: "0.2.0",
      phase: "done",
      outcome: "failed",
      message: expect.stringMatching(/ttasks update runs in an installed version/),
    });
    // Another ID's attempt is never touched.
    writeAttempt(state, {
      id: "fedcba9876543210",
      from: "0.1.0",
      to: "0.2.0",
      pid: 0,
      started_at: new Date().toISOString(),
      phase: "accepted",
    });
    await runMain(["update", "--yes", "--attempt", id], { home });
    expect(readAttempt(state)?.phase).toBe("accepted");
  });
});

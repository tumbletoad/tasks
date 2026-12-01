// The latest update attempt as the updater records it and the page reads it.
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  ATTEMPT_FILE,
  readAttempt,
  viewAttempt,
  writeAttempt,
  type Attempt,
  type InstallNow,
} from "./attempt.ts";

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const state = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "ttasks-attempt-"));
  folders.push(dir);
  return dir;
};

const base: Attempt = {
  id: "0123456789abcdef",
  from: "0.3.0",
  to: "0.4.0",
  pid: 4242,
  started_at: "2026-12-01T10:00:00.000Z",
  phase: "downloading",
};

const now = (over: Partial<InstallNow> = {}): InstallNow => ({
  running: () => false,
  journal: false,
  current: "0.3.0",
  repair: "ttasks update",
  at: Date.parse("2026-12-01T10:00:30.000Z"),
  ...over,
});

describe("[A2.3.12.6.update.attempt] the latest update attempt stays readable, and one that was cut off is judged by the install", () => {
  test("written owner-only, read back, replaced whole; a file that is not one reads as none", () => {
    const dir = state();
    expect(readAttempt(dir)).toBeUndefined();
    writeAttempt(dir, base);
    expect(readAttempt(dir)).toEqual(base);
    const done: Attempt = { ...base, phase: "done", outcome: "updated", attention: 1 };
    writeAttempt(dir, done);
    expect(readAttempt(dir)).toEqual(done);
    if (process.platform !== "win32") {
      expect(statSync(join(dir, ATTEMPT_FILE)).mode & 0o777).toBe(0o600);
    }
    writeFileSync(join(dir, ATTEMPT_FILE), '{"id": 3}');
    expect(readAttempt(dir)).toBeUndefined();
  });

  test("an attempt under way, done, and cut off: by its updater, the journal and the running version", () => {
    expect(viewAttempt(base, now({ running: () => true }))).toEqual({
      state: "downloading",
      id: base.id,
      to: "0.4.0",
    });
    expect(
      viewAttempt({ ...base, phase: "done", outcome: "updated", attention: 1 }, now()),
    ).toEqual({ state: "updated", id: base.id, from: "0.3.0", to: "0.4.0", attention: 1 });
    expect(
      viewAttempt({ ...base, phase: "done", outcome: "failed", message: "Work: no room." }, now()),
    ).toEqual({ state: "failed", id: base.id, to: "0.4.0", message: "Work: no room." });
    // Cut off: a journal waits for its repair.
    expect(viewAttempt({ ...base, phase: "updating" }, now({ journal: true }))).toMatchObject({
      state: "failed",
      message: "The update to 0.4.0 was cut off. To finish it: ttasks update",
    });
    // Cut off after the new version runs: updated.
    expect(viewAttempt({ ...base, phase: "updating" }, now({ current: "0.4.0" }))).toMatchObject({
      state: "updated",
      attention: 0,
    });
    // Cut off before it changed anything.
    expect(viewAttempt(base, now())).toMatchObject({
      state: "failed",
      message: "The update to 0.4.0 did not finish. You are still on 0.3.0.",
    });
  });
});

// `ttasks doctor`'s monitor row against the service's answers: answering and fitting, missing, a
// build that does not fit, a failed start, a service run from source, and a service that does not
// answer. A core that is missing or does not answer is a damaged install, which the one-line
// install mends. None fails the report.
import { describe, expect, test } from "vitest";
import { monitorCheck } from "../src/doctor-launch.ts";

const BUILD = { version: "0.1.0", build: "0123456789ab" };
const REINSTALL = "Run TTasks's one-line install again.";

describe("[A3.3.14.doctor.monitor] doctor's monitor row", () => {
  test("answering and fitting names its version", () => {
    expect(monitorCheck({ fits: true, build: BUILD })).toEqual({
      id: "monitor",
      status: "ok",
      detail: "TTAM Core 0.1.0 (0123456789ab) answers and fits.",
    });
  });

  test("missing, not fitting, not starting or not ending warns, and the one-line install mends it", () => {
    const row = (problem: object) => monitorCheck({ fits: false, problem });
    const missing = row({ kind: "missing" });
    expect(missing.status).toBe("warn");
    expect(missing.detail).toBe(
      `TTAM Core is missing, so the Agents page shows no other agent on this computer and no plan usage. ${REINSTALL}`,
    );
    expect(row({ kind: "does_not_fit", found: BUILD })).toEqual({
      id: "monitor",
      status: "warn",
      detail: `TTAM Core 0.1.0 (0123456789ab) does not fit this TTasks. ${REINSTALL}`,
    });
    expect(row({ kind: "does_not_fit", found: null }).detail).toBe(
      `TTAM Core does not fit this TTasks. ${REINSTALL}`,
    );
    expect(row({ kind: "failed", reason: "no_hello" })).toEqual({
      id: "monitor",
      status: "warn",
      detail: `TTAM Core did not start as expected (no_hello). ${REINSTALL}`,
    });
    // One that had to be killed after its hello would not end with TTasks either.
    expect(row({ kind: "failed", reason: "not_ending" }).detail).toContain("would not end");
  });

  test("a service run from source, which carries no core, or one that does not answer skips the row", () => {
    expect(monitorCheck(null)).toEqual({
      id: "monitor",
      status: "skip",
      detail: "Run from source, TTasks carries no TTAM Core.",
    });
    expect(monitorCheck(undefined)).toMatchObject({ status: "skip" });
  });
});

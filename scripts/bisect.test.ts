import { describe, expect, test } from "vitest";
import { narrow, probes, replay, type Result } from "./bisect.ts";

const range = (n: number) => Array.from({ length: n }, (_, i) => `c${String(i + 1)}`);
const results = (entries: Record<string, Result>) => new Map(Object.entries(entries));

describe("[A7.3.3.bisect.narrow] a bisect narrows main's merges to the one that broke a command", () => {
  test("a round runs at most eight commits, spread over the range, never the known bad one", () => {
    expect(probes(range(4))).toEqual(["c1", "c2", "c3"]);
    const many = probes(range(50));
    expect(many).toHaveLength(8);
    expect(many).not.toContain("c50");
    expect(new Set(many).size).toBe(8);
    expect(many[0]).toBe("c6");
    expect(many[7]).toBe("c44");
    expect(probes(range(1))).toEqual([]);
  });

  test("the range ends at the first probe that failed and starts after the last pass before it", () => {
    const r = range(10);
    expect(narrow("g", r, results({ c3: "passed", c6: "failed", c8: "failed" }))).toEqual({
      good: "c3",
      bad: "c6",
      range: ["c4", "c5", "c6"],
    });
    expect(narrow("g", r, results({ c3: "passed", c6: "passed" }))).toEqual({
      good: "c6",
      bad: "c10",
      range: ["c7", "c8", "c9", "c10"],
    });
    expect(narrow("g", r, results({ c1: "failed" }))).toEqual({
      good: "g",
      bad: "c1",
      range: ["c1"],
    });
  });

  test("a probe that never ran narrows nothing", () => {
    expect(narrow("g", range(5), new Map())).toEqual({ good: "g", bad: "c5", range: range(5) });
  });

  test("eight probes a round find the merge among fifty in two rounds", () => {
    const culprit = 37;
    const verdict = (sha: string): Result =>
      Number(sha.slice(1)) >= culprit ? "failed" : "passed";
    let good = "g";
    let open = range(50);
    let rounds = 0;
    while (open.length > 1) {
      const next = narrow(good, open, new Map(probes(open).map((sha) => [sha, verdict(sha)])));
      good = next.good;
      open = next.range;
      rounds++;
    }
    expect(open).toEqual([`c${String(culprit)}`]);
    expect(rounds).toBe(2);
  });
});

describe("[A7.3.3.bisect.replay] a failed job of the night names the command that replays it", () => {
  test("the crash run's own replay line", () => {
    const log =
      "crash: 281 rounds\ncrash: replay with: pnpm crash --seed b229099547ee2fd4 --rounds 281\n";
    expect(replay("full / crash (windows-2025)", log)).toEqual({
      system: "windows-2025",
      command: "pnpm crash --seed b229099547ee2fd4 --rounds 281",
    });
  });

  test("the failed test files, with the seed a failed property printed", () => {
    const log = [
      "2026-12-07T02:31:07.1234567Z \x1b[31m FAIL \x1b[39m  product  packages/storage/test/bundle.test.ts > [A1.5.bundle] a case",
      " FAIL   product  packages\\service\\test\\replay.prop.test.ts > [S2.replay] another",
      " FAIL   product  packages/storage/test/bundle.test.ts > [A1.5.bundle] a third",
      "Replay with TTASKS_DEEP=1 FC_SEED=-123 FC_RUNS=40",
    ].join("\n");
    expect(replay("full / deep (ubuntu-24.04)", log)).toEqual({
      system: "ubuntu-24.04",
      command:
        "TTASKS_DEEP=1 FC_SEED=-123 FC_RUNS=40 pnpm exec vitest run --project product packages/service/test/replay.prop.test.ts packages/storage/test/bundle.test.ts",
    });
  });

  test("the failed browser test files, in their browser", () => {
    const log = [
      "  1) [firefox] › tests\\e2e\\calm-page.e2e.ts:91:3 › [A7.calm] a title",
      "  2) [firefox] › tests\\e2e\\trash.e2e.ts:12:3 › [A5.trash] a title",
    ].join("\n");
    expect(replay("full / e2e / pnpm e2e --project firefox (windows-2025)", log)).toEqual({
      system: "windows-2025",
      command: "pnpm e2e --project firefox tests/e2e/calm-page.e2e.ts tests/e2e/trash.e2e.ts",
    });
  });

  test("the job's own command when no file is named, and none for a job no command repeats", () => {
    expect(
      replay("full / check / pnpm verify --part checks (windows-2025)", "lint: FAILED"),
    ).toEqual({
      system: "windows-2025",
      command: "pnpm verify --part checks",
    });
    expect(
      replay(
        "full / build / build (linux-x64)",
        " FAIL   product  packages/cli/test/installed-root.test.ts",
      ),
    ).toBeNull();
    expect(replay("full / phone / android (build and emulator)", "")).toBeNull();
  });
});

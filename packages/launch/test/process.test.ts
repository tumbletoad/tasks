// A process's identity as the OS records it: the start time read for a real child
// process, the same on every read, another for another process, and none once it has ended. The
// Linux reader also runs on every OS against a fake /proc, and the macOS reader against `ps`'s output.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  linuxStartTime,
  macStartTimes,
  ownStartTime,
  powershellPath,
  ProcessCheckFailed,
  startTimes,
} from "../src/process.ts";
import { START_TIME } from "../src/shim/wire.ts";
import { tempFolder } from "./stores.ts";

const REAL = ["linux", "win32", "darwin"].includes(process.platform);
const temps: { remove: () => void }[] = [];
afterEach(() => {
  for (const t of temps.splice(0)) t.remove();
});

describe("[A4.5.shim.process-identity] start times as the OS records them", () => {
  test.skipIf(!REAL)(
    "the same process reads the same, another process another, an ended one none",
    { timeout: 120_000 },
    async () => {
      // macOS counts whole seconds: the child starts in a later second than this process.
      while (process.uptime() < 1.5) await new Promise((resolve) => setTimeout(resolve, 100));
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)"], {
        stdio: "ignore",
        windowsHide: true,
      });
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => {
          resolve();
        });
      });
      try {
        const pid = child.pid ?? 0;
        const first = (await startTimes([pid, process.pid])).get(pid);
        expect(first).toMatch(START_TIME);
        expect((await startTimes([pid])).get(pid)).toBe(first);
        const own = await ownStartTime();
        expect(own).toMatch(START_TIME);
        expect(own).not.toBe(first);
        expect((await startTimes([process.pid])).get(process.pid)).toBe(own);
      } finally {
        child.kill("SIGKILL");
        await exited;
      }
      expect((await startTimes([child.pid ?? 0])).has(child.pid ?? 0)).toBe(false);
    },
  );

  test("Linux: field 22 after the command name, with the boot's ID; a zombie has ended", () => {
    const temp = tempFolder();
    temps.push(temp);
    const proc = temp.path;
    mkdirSync(join(proc, "sys", "kernel", "random"), { recursive: true });
    writeFileSync(
      join(proc, "sys", "kernel", "random", "boot_id"),
      "0f0e0d0c-0b0a-4908-8706-050403020100\n",
    );
    const stat = (pid: number, comm: string, state: string): void => {
      mkdirSync(join(proc, String(pid)), { recursive: true });
      const fields = [state, ...Array.from({ length: 18 }, (_, i) => String(i + 4)), "98765", "x"];
      writeFileSync(
        join(proc, String(pid), "stat"),
        `${String(pid)} (${comm}) ${fields.join(" ")}\n`,
      );
    };
    stat(10, "ttasks shim", "S");
    stat(11, "a) (b", "R");
    stat(12, "ended", "Z");
    expect(linuxStartTime(10, proc)).toBe("linux:0f0e0d0c-0b0a-4908-8706-050403020100:98765");
    expect(linuxStartTime(11, proc)).toBe("linux:0f0e0d0c-0b0a-4908-8706-050403020100:98765");
    expect(linuxStartTime(12, proc)).toBeUndefined();
    expect(linuxStartTime(13, proc)).toBeUndefined();
  });

  test("macOS: ps's start in UTC, to the second; a zombie has ended; a line it cannot read fails", () => {
    const listed = (stdout: string) => ({ code: 0, stdout, stderr: "", overflowed: false });
    const output = [
      "  101 Sat Dec  5 03:45:32 2026     Ss  ",
      "  102 Mon Mar 30 01:00:00 2026     S+",
      "  103 Sat Dec  5 05:00:00 2026     Z",
      "  104 Thu Jan  1 00:00:00 1970     R",
      "",
    ].join("\n");
    expect(macStartTimes(listed(output), [101, 102, 103])).toEqual(
      new Map([
        [101, "darwin:1796442332"],
        [102, "darwin:1774832400"],
      ]),
    );
    for (const time of macStartTimes(listed(output), [101, 102]).values()) {
      expect(time).toMatch(START_TIME);
    }
    expect(() => macStartTimes(listed("  101 Sam Dez  5 03:45:32 2026  Ss\n"), [101])).toThrow(
      ProcessCheckFailed,
    );
    expect(() => macStartTimes(listed("  101 5 Dec 2026\n"), [101])).toThrow(ProcessCheckFailed);
  });

  test("macOS: none is gone only when ps exits 1 saying nothing; every other answer cannot tell", () => {
    const line = "  101 Sat Dec  5 03:45:32 2026     Ss\n";
    const answer = (code: number | null, stdout: string, stderr = "", overflowed = false) =>
      macStartTimes({ code, stdout, stderr, overflowed }, [101, 102]);
    // One of the batch exists: it is listed, and the other is gone.
    expect(answer(0, line)).toEqual(new Map([[101, "darwin:1796442332"]]));
    expect(answer(1, "")).toEqual(new Map());
    for (const [code, stdout, stderr, overflowed] of [
      // ps could not read the process table, said so, and exited 0.
      [0, "", "ps: Failure calling sysctl: Cannot allocate memory\n", false],
      [0, line, "ps: Failure calling sysctl\n", false],
      [0, "", "", false],
      [1, "", "ps: process id too large: 999999999999\n", false],
      [1, line, "", false],
      [2, "", "", false],
      [null, "", "", false],
      // More output than is read: the part kept could leave out a live process.
      [0, line, "", true],
      [1, "", "", true],
    ] as const) {
      expect(() => answer(code, stdout, stderr, overflowed), JSON.stringify(stderr)).toThrow(
        ProcessCheckFailed,
      );
    }
  });

  test("an OS without an exact check says so, and is never read as a gone process", async () => {
    await expect(startTimes([1], "freebsd")).rejects.toBeInstanceOf(ProcessCheckFailed);
    expect(powershellPath({ systemroot: "D:\\Win" })).toBe(
      "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
    expect(powershellPath({ SystemRoot: "relative" })).toBe(
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
  });
});

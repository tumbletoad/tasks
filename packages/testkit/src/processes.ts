// Every process the system lists, with its command line, read without the process's own help:
// Linux's /proc, macOS's ps. A command line is its arguments joined by spaces, so a test finds a
// marker without spaces as one of them. Windows has its own lists where a test needs one.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface ListedProcess {
  readonly pid: number;
  readonly command: string;
}

/** The processes of Linux or macOS now. Throws where there is no such list. */
export function posixProcesses(): ListedProcess[] {
  if (process.platform === "linux") {
    const found: ListedProcess[] = [];
    for (const entry of readdirSync("/proc")) {
      if (!/^\d+$/u.test(entry)) continue;
      try {
        const args = readFileSync(join("/proc", entry, "cmdline"), "utf8");
        found.push({ pid: Number(entry), command: args.split("\0").join(" ").trimEnd() });
      } catch {
        // Gone, or not this account's.
      }
    }
    return found;
  }
  if (process.platform === "darwin") {
    const listed = spawnSync("/bin/ps", ["-A", "-ww", "-o", "pid=,args="], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    if (listed.status !== 0) throw new Error("ps could not list the processes");
    return listed.stdout.split("\n").flatMap((line) => {
      const match = /^\s*(\d+) (.*)$/u.exec(line);
      return match === null ? [] : [{ pid: Number(match[1]), command: match[2] ?? "" }];
    });
  }
  throw new Error(`no POSIX process list on ${process.platform}`);
}

/** The processes with `arg` as one of their arguments. */
export const processesWith = (arg: string): number[] =>
  posixProcesses()
    .filter((p) => p.command.split(" ").includes(arg))
    .map((p) => p.pid);

/**
 * Whether a launch's shim can start an agent here. It binds its claim to its own exact start time,
 * which macOS cannot read yet (packages/launch/src/process.ts). Open has no terminal route on macOS
 * either, so there no shim runs outside these tests.
 */
export const SHIM_RUNS = process.platform !== "darwin";

// The bisect workflow's decisions (.github/workflows/bisect.yml), and the command a failed job of a
// full run replays, which the night's failure issue gives:
//
//   pnpm bisect probes <good> <bad>          the commits this round runs, as JSON
//   pnpm bisect narrow <good> <bad> <file>   the next range, from the probes' results
//   pnpm bisect replay <job name> <log file> the system and the command, tab-separated
//
// A range is main's first-parent history after <good>, up to and including <bad>: every commit
// on main is one pull request.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

/** How many commits one round runs side by side. */
export const PROBES = 8;

/** Up to PROBES commits spread evenly over the range, without `bad`, whose result is known. */
export function probes(range: readonly string[]): string[] {
  const open = range.slice(0, -1);
  if (open.length <= PROBES) return open;
  const step = (open.length + 1) / (PROBES + 1);
  return Array.from({ length: PROBES }, (_, i) => open[Math.round(step * (i + 1)) - 1] ?? "");
}

export type Result = "passed" | "failed";

/**
 * The range left after a round: it ends at the first probe that failed (or at `bad`) and starts
 * after the last probe before it that passed (or after `good`). A probe without a result (a job
 * that never ran) narrows nothing.
 */
export function narrow(
  good: string,
  range: readonly string[],
  results: ReadonlyMap<string, Result>,
): { good: string; bad: string; range: string[] } {
  let end = range.length - 1;
  const failed = range.findIndex((sha) => results.get(sha) === "failed");
  if (failed !== -1 && failed < end) end = failed;
  let start = -1;
  for (let i = end - 1; i >= 0; i--) {
    if (results.get(range[i] ?? "") === "passed") {
      start = i;
      break;
    }
  }
  return {
    good: start === -1 ? good : (range[start] ?? good),
    bad: range[end] ?? "",
    range: range.slice(start + 1, end + 1),
  };
}

/** The systems bisect.yml runs on, as a job name of a full run ends. A build job names its
 * platform instead: its tests need the install it made, which no command outside it repeats. */
const SYSTEMS = new Set(["ubuntu-24.04", "windows-2025", "macos-15"]);

/**
 * What a failed job of a full run replays, read from its name and log: the crash run's own replay
 * line; the failed test files, with the seed a failed property printed; or the job's own command.
 * Null for a job whose failure no command repeats (a build, Android).
 */
export function replay(name: string, raw: string): { system: string; command: string } | null {
  // A job's log from the API: each line starts with a timestamp, and the tools print colours.
  const log = stripVTControlCharacters(raw).replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/gm, "");
  const job = name.split(" / ").at(-1) ?? name;
  const system = /\(([^()]+)\)$/.exec(job)?.[1] ?? "";
  if (!SYSTEMS.has(system)) return null;
  const crash = /crash: replay with: (pnpm crash .+)$/m.exec(log);
  if (crash?.[1] !== undefined) return { system, command: crash[1].trim() };
  const browser = /^\s*\d+\) \[(\w+)\] › (\S+?):\d+:\d+ ›/gm;
  const pages = new Set<string>();
  let project = "";
  for (const [, engine, file] of log.matchAll(browser)) {
    project = engine ?? project;
    if (file !== undefined) pages.add(file.replaceAll("\\", "/"));
  }
  if (pages.size > 0) {
    return { system, command: `pnpm e2e --project ${project} ${[...pages].sort().join(" ")}` };
  }
  const files = new Set<string>();
  for (const [, file] of log.matchAll(/^\s*FAIL\s+(?:\S+\s+)?(\S+\.tsx?)\b/gm)) {
    if (file !== undefined) files.add(file.replaceAll("\\", "/"));
  }
  if (files.size > 0) {
    const seed = /Replay with ((?:TTASKS_DEEP=1 )?FC_SEED=-?\d+ FC_RUNS=\d+)/.exec(log)?.[1];
    const env = seed === undefined ? "" : `${seed} `;
    return {
      system,
      command: `${env}pnpm exec vitest run --project product ${[...files].sort().join(" ")}`,
    };
  }
  const own = /^(pnpm .+?) \([^()]+\)$/.exec(job)?.[1];
  return own === undefined ? null : { system, command: own };
}

function firstParents(good: string, bad: string): string[] {
  const listed = spawnSync("git", ["rev-list", "--first-parent", "--reverse", `${good}..${bad}`], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (listed.status !== 0) throw new Error(`git rev-list failed: ${listed.stderr}`);
  return listed.stdout.split("\n").filter((line) => line !== "");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [verb, a = "", b = "", c = ""] = process.argv.slice(2);
  if (verb === "probes") {
    console.log(JSON.stringify(probes(firstParents(a, b))));
  } else if (verb === "narrow") {
    const results = new Map(
      Object.entries(JSON.parse(readFileSync(c, "utf8")) as Record<string, Result>),
    );
    console.log(JSON.stringify(narrow(a, firstParents(a, b), results)));
  } else if (verb === "replay") {
    const found = replay(a, readFileSync(b, "utf8"));
    if (found !== null) console.log(`${found.system}\t${found.command}`);
  } else {
    console.error("usage: bisect.ts probes|narrow|replay ...");
    process.exit(2);
  }
}

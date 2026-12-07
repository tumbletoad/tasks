// The product test files a change reaches, for `pnpm check` and for `pnpm verify --base`: the
// repository as git and dependency-cruiser see it, and the selection over it (check-plan.ts).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { SETUP_FILES, testFiles } from "../vitest.config.ts";
import { E2E_DIR, repoFromCruise, select, type Cruise, type Selection } from "./check-plan.ts";
import { binPath, repoRoot, runNodeCaptured } from "./run.ts";
import { changedSince, git } from "./verify-base.ts";
import { CRUISE_ROOTS } from "./steps.ts";

/** Git's output. A git that fails throws: an empty answer would read as "nothing changed". */
export function mustGit(args: readonly string[]): string {
  const result = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.status === 0) return result.stdout;
  const why = (result.stderr || result.error?.message || `exit ${String(result.status)}`).trim();
  throw new Error(`git ${args.join(" ")} failed: ${why}`);
}

/** Every file git tracks or would track, those that are gone included. */
export const listedFiles = (): string[] =>
  mustGit(["ls-files", "-co", "--exclude-standard", "-z"])
    .split("\0")
    .filter((p) => p !== "");

const isProductTest = (path: string): boolean =>
  testFiles.include.some((g) => matchesGlob(path, g)) &&
  !testFiles.exclude.some((g) => matchesGlob(path, g));

/** The product test files there are, as Vitest's configuration finds them among git's files. */
export const productTestFiles = (listed = listedFiles()): string[] =>
  listed.filter((p) => isProductTest(p) && existsSync(join(repoRoot, p)));

/** A product test or an end-to-end file: a change that reaches either is one the walk can see. */
const isTest = (path: string) =>
  isProductTest(path) || (path.startsWith(E2E_DIR) && path.endsWith(".e2e.ts"));

/** dependency-cruiser's rules and its import graph, from one run over the repository. */
export async function cruise(): Promise<{ ok: boolean; output: string; graph: Cruise | null }> {
  const run = await runNodeCaptured(binPath("dependency-cruiser", "depcruise"), [
    "--config",
    ".dependency-cruiser.cjs",
    "--output-type",
    "json",
    ...CRUISE_ROOTS,
  ]);
  let graph: Cruise;
  try {
    graph = JSON.parse(run.output) as Cruise;
  } catch {
    return { ok: false, output: run.output, graph: null };
  }
  const errors = graph.summary.violations.filter((v) => v.rule.severity === "error");
  const output = errors.map((v) => `${v.rule.name}: ${v.from} → ${v.to}`).join("\n");
  return { ok: graph.summary.error === 0, output, graph };
}

/** The selection for changed files, over the repository as it is on disk. */
export function selectFor(
  changed: readonly string[],
  listed: readonly string[],
  graph: Cruise,
  options: { slow: boolean },
): { selection: Selection; tests: string[] } {
  const files = listed.filter((p) => existsSync(join(repoRoot, p)));
  // The changed files that are gone stay in the repository's file list: a module that names one
  // still selects its tests.
  const repo = repoFromCruise(graph, [...new Set([...files, ...changed])], (p) =>
    readFileSync(join(repoRoot, p), "utf8"),
  );
  const tests = files.filter(isProductTest);
  return {
    selection: select(changed, repo, { tests, setup: SETUP_FILES, isTest }, options),
    tests,
  };
}

/**
 * Every product test file the change since the merge base with `base` reaches, slow ones included
 * and before `pnpm check`'s budget, or null for every file, with the reason. A base git cannot find
 * throws: the caller sized its shards for a selection, and every file would not fit them.
 */
export async function selectionSince(
  base: string,
): Promise<{ files: string[] | null; tests: string[]; why: string }> {
  const listed = listedFiles();
  const tests = productTestFiles(listed);
  const all = (why: string) => ({ files: null, tests, why: `every file: ${why}` });
  let mergeBase: string;
  try {
    mergeBase = mustGit(["merge-base", base, "HEAD"]).trim();
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(
      `The base ${base} has no merge base with HEAD here, so nothing is selected (${why}).`,
      { cause: error },
    );
  }
  const changed = changedSince(git, mergeBase);
  if (changed === null)
    throw new Error(`git cannot diff against the base ${base}, so nothing is selected.`);
  const cruised = await cruise();
  if (cruised.graph === null) return all("dependency-cruiser gave no import graph");
  const { selection } = selectFor(changed, listed, cruised.graph, { slow: true });
  if (selection.everything !== null) return all(selection.everything);
  return {
    files: selection.run,
    tests,
    why: `the change since ${base} reaches ${String(selection.run.length)} of ${String(tests.length)} files`,
  };
}

// `pnpm --silent exec node scripts/selection.ts <base>`: how many product test files the change since
// <base> reaches, or "all", with the reason on stderr. check.yml sizes a pull request's Windows
// shards by it.
if (import.meta.main) {
  const chosen = await selectionSince(process.argv[2] ?? "HEAD~1");
  console.error(chosen.why);
  console.log(chosen.files === null ? "all" : String(chosen.files.length));
}

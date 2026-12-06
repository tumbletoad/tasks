// Steps that `pnpm verify` and `pnpm check` both run, so the two cannot drift apart.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkGenerated, generators } from "./generated.ts";
import { binPath, repoRoot, runNodeCaptured, type Captured } from "./run.ts";

/** Whether this Node is the one package.json pins in devEngines.runtime. */
export function runtime(): boolean {
  const pinned = (
    JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      devEngines: { runtime: { version: string } };
    }
  ).devEngines.runtime.version;
  if (process.version !== `v${pinned}`) {
    console.error(
      `running on Node ${process.version}, but the repository pins v${pinned}. Run it through pnpm.`,
    );
    return false;
  }
  console.log(`Node ${process.version}`);
  return true;
}

/** Whether every generated file matches its generator. */
export async function generated(): Promise<boolean> {
  const problems = await checkGenerated(repoRoot, generators);
  for (const p of problems) console.error(p);
  if (problems.length > 0) console.error("Run pnpm gen and commit the result.");
  return problems.length === 0;
}

/**
 * The TypeScript projects: Node code, the browser page (DOM, JSX) and the end-to-end tests (Node,
 * with the DOM for code that runs in the page).
 */
const TS_PROJECTS = [
  "tsconfig.json",
  "packages/web/tsconfig.json",
  "tests/e2e/tsconfig.json",
  "apps/phone/tsconfig.json",
  "apps/desktop/tsconfig.json",
];

/** Type-checks every project, each in its own process at the same time. `args` adds to its call. */
export async function typecheck(
  args: (project: string) => readonly string[] = () => [],
): Promise<Captured> {
  const runs = await Promise.all(
    TS_PROJECTS.map((project) =>
      runNodeCaptured(binPath("typescript", "tsc"), ["-p", project, ...args(project)]),
    ),
  );
  return {
    status: runs.every((r) => r.status === 0) ? 0 : 1,
    output: runs.map((r) => r.output).join(""),
  };
}

/** The folders dependency-cruiser checks. */
export const CRUISE_ROOTS = ["apps", "packages", "scripts", "tests"];

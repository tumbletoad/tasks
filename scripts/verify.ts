// pnpm verify: every check a pull request must pass, stopping at the first failure with the name
// of the step that failed.
//
// The static checks each use one core, so they run side by side, and each prints its output when it
// ends. The tests run after them, so a typing or lint error is reported in about a minute.
//
// `--part checks|product` runs one slice and `--shard i/n` one shard of the product part's test
// files, so CI can spread verify over several machines. With no part it runs every step.
// `--base <rev>` runs only the product test files that the change since the merge base with <rev>
// reaches, as `pnpm check` selects them but without its time budget; on Windows and macOS without
// the property tests. What the selection cannot see runs every file.
//
// safe-exit comes first: this script loads the product's generators and ends through
// `process.exit`.
import "../packages/bridge/src/safe-exit.ts";
import { join } from "node:path";
import { parseVerifyArgs, type VerifyOptions, type VerifyPart } from "./verify-base.ts";
import { forSystem, shardOf } from "./check-plan.ts";
import { productTestFiles, selectionSince } from "./selection.ts";
import {
  binPath,
  LINT_NODE_FLAGS,
  repoRoot,
  runNode,
  runNodeCaptured,
  type Captured,
} from "./run.ts";
import { CRUISE_ROOTS, generated, runtime, typecheck } from "./steps.ts";

/** Whether the step passed. A step that runs beside others returns its output, to print at its end. */
type Step = () => boolean | Promise<boolean | Captured>;

/** A dependency's command with the current Node, its output kept until it ends. */
const quiet =
  (pkg: string, bin: string, args: readonly string[]): Step =>
  () =>
    runNodeCaptured(binPath(pkg, bin), args);

let options: VerifyOptions;
try {
  options = parseVerifyArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}

/** The product test files this run takes, or null for all of them as Vitest finds them. */
async function productFiles(): Promise<string[] | null> {
  if (options.base === null && options.shard === null) return null;
  let files = productTestFiles();
  if (options.base !== null) {
    const chosen = await selectionSince(options.base);
    const selected = chosen.files ?? files;
    files = forSystem(selected, process.platform);
    const left = selected.length - files.length;
    console.log(
      left > 0 ? `${chosen.why}; ${String(left)} property test files left to Ubuntu` : chosen.why,
    );
  }
  if (options.shard === null) return files;
  const [index = 1, count = 1] = options.shard.split("/").map(Number);
  return shardOf(files, index, count);
}

/** The product tests. Vitest reads each file given as a filter: a test file whose path contains it. */
const productTests: Step = async () => {
  const files = await productFiles();
  if (files?.length === 0) {
    console.log("no product test file to run here");
    return true;
  }
  if (files !== null) console.log(`${String(files.length)} product test files`);
  return (
    runNode(binPath("vitest", "vitest"), ["run", "--project", "product", ...(files ?? [])])
      .status === 0
  );
};

type Named = [name: string, part: VerifyPart | "all", step: Step];

/** Every step with the part it belongs to, in order. The steps of one stage run side by side. */
const allStages: Named[][] = [
  [["runtime", "all", runtime]],
  [["generated files", "checks", generated]],
  [
    ["typecheck", "checks", () => typecheck()],
    [
      "lint",
      "checks",
      () => runNodeCaptured(join(repoRoot, "scripts", "lint.ts"), [], LINT_NODE_FLAGS),
    ],
    ["format", "checks", quiet("prettier", "prettier", ["--check", "--log-level", "warn", "."])],
    [
      "dependency rules",
      "checks",
      quiet("dependency-cruiser", "depcruise", [
        "--config",
        ".dependency-cruiser.cjs",
        "--output-type",
        "err",
        ...CRUISE_ROOTS,
      ]),
    ],
    ["unused code", "checks", quiet("knip", "knip", ["--no-progress"])],
    [
      "test IDs",
      "checks",
      () => runNodeCaptured(join(repoRoot, "scripts", "test-ids.ts"), ["--check"]),
    ],
  ],
  [["product tests", "product", productTests]],
];
const stages = allStages
  .map((stage) =>
    stage.filter(([, part]) => options.part === null || part === "all" || part === options.part),
  )
  .filter((stage) => stage.length > 0);

const count = String(stages.flat().length);
const started = performance.now();
let index = 0;
for (const stage of stages) {
  const labels = stage.map(([name]) => `[${String(++index)}/${count}] ${name}`);
  console.log(
    `\n${labels.length === 1 ? (labels[0] ?? "") : `${labels.join(", ")}: side by side`}`,
  );
  const results = await Promise.all(
    stage.map(async ([name, , step], i) => {
      const t0 = performance.now();
      let ok: boolean;
      let output = "";
      try {
        const result = await step();
        if (typeof result === "boolean") ok = result;
        else {
          ok = result.status === 0;
          output = result.output.trimEnd();
        }
      } catch (error) {
        ok = false;
        output = error instanceof Error ? (error.stack ?? error.message) : String(error);
      }
      const seconds = ((performance.now() - t0) / 1000).toFixed(1);
      const label = labels[i] ?? name;
      if (output !== "") console.log(`${stage.length === 1 ? "" : `\n${label}\n`}${output}`);
      console.log(`${label}: ${ok ? "ok" : "FAILED"} (${seconds} s)`);
      return { name, ok, seconds };
    }),
  );
  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    const steps = failed.map((r) => `step "${r.name}" (${r.seconds} s)`).join(" and ");
    console.error(`\nverify FAILED at ${steps}`);
    process.exit(1);
  }
}
const total = `${((performance.now() - started) / 1000).toFixed(1)} s`;
// A pass of one part must not read as a pass of everything.
const slice =
  options.part === null
    ? ""
    : ` of part ${options.part}${options.shard === null ? "" : `, shard ${options.shard}`}`;
console.log(`\nverify passed${slice} (${total})`);

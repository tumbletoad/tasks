// pnpm seed: builds the two spaces we make to try the product on, fixture data only: the test
// sample of Mira, sized by --seed and --tasks, and the demo of Maren's week.
//
//   pnpm seed --out <folder> [--seed <text>] [--tasks <n>]
//
// They go to <folder>/mira and <folder>/maren, which must not exist yet; <folder> is made when it is
// not there. The same seed and size give the same sample on every machine, and the same day the
// same demo, dated around today, each under IDs of its own. Both are this computer's, as the
// install's are, once TTasks has run here: `pnpm ttasks space open` then gives a space to change.
// The seed reads this computer's identity and never writes one.
import { isAbsolute, resolve } from "node:path";
import { parseArgs } from "node:util";
import { makeDir } from "../packages/files/src/index.ts";
import { readMachine } from "../packages/service/src/hub/machine.ts";
import { hostFacts, resolveLayout } from "../packages/service/src/hub/paths.ts";
import {
  DEFAULT_SEED,
  DEFAULT_TASKS,
  MAX_TASKS,
  seedDemo,
  seedMira,
} from "../packages/sample/src/index.ts";

const USAGE = "Usage: pnpm seed --out <folder> [--seed <text>] [--tasks <n>]";

async function main(argv: string[]): Promise<number> {
  let values: { out?: string | undefined; seed?: string | undefined; tasks?: string | undefined };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { out: { type: "string" }, seed: { type: "string" }, tasks: { type: "string" } },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    console.error(USAGE);
    return 2;
  }
  if (values.out === undefined || values.out === "") {
    console.error(USAGE);
    return 2;
  }
  const tasks = values.tasks === undefined ? DEFAULT_TASKS : Number(values.tasks);
  if (!/^[1-9][0-9]{0,3}$/.test(values.tasks ?? "1") || tasks > MAX_TASKS) {
    console.error(`--tasks is a whole number from 1 to ${String(MAX_TASKS)}`);
    return 2;
  }
  const out = isAbsolute(values.out) ? values.out : resolve(values.out);
  // A folder that is not there yet is made, as the folder the space goes into.
  makeDir(out);
  const seed = values.seed ?? DEFAULT_SEED;
  const machine = readMachine(resolveLayout(hostFacts()).state, process.platform);
  const made = { now: Date.now(), fresh: true, ...(machine === undefined ? {} : { machine }) };
  const sample = await seedMira(out, { seed, tasks, ...made });
  console.log(`Mira's test sample: ${sample.folder} (seed: ${seed}, tasks: ${String(tasks)})`);
  const demo = await seedDemo(out, made);
  console.log(`Maren's demo: ${demo.folder}`);
  if (machine === undefined) {
    console.log(
      "TTasks has not run on this computer yet, so both open read-only: `pnpm ttasks space claim <folder>` makes one yours.",
    );
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const code = (error as { code?: unknown }).code;
    console.error(`pnpm seed failed${typeof code === "string" ? `: ${code}` : ""}`);
    process.exitCode = 1;
  },
);

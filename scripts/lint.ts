// pnpm verify's lint step: ESLint over the folder it runs in, on two threads, failing on any
// warning.
//
// ESLint returns its results only once every thread has reported the files it took, and a thread
// that fails reports its error. A thread that ends without reporting leaves ESLint waiting for
// good, and the process would then end with 0 without that thread's files. So the step passes only
// when ESLint returned.
import { enableCompileCache } from "node:module";
import { getHeapStatistics } from "node:v8";

// As ESLint's own command does, before ESLint and the rules it loads are compiled.
enableCompileCache();
const { ESLint } = await import("eslint");

process.exitCode = 1;
let returned = false;
process.on("exit", () => {
  if (!returned) console.error("lint: a lint thread ended before it reported its files");
});

const eslint = new ESLint({ concurrency: 2 });
let results: Awaited<ReturnType<typeof eslint.lintFiles>>;
try {
  results = await eslint.lintFiles(["."]);
} catch (error) {
  if (error instanceof Error && "code" in error && error.code === "ERR_WORKER_OUT_OF_MEMORY") {
    returned = true;
    const limit = Math.round(getHeapStatistics().heap_size_limit / 2 ** 20);
    console.error(`lint: a lint thread ran out of memory: its limit is ${String(limit)} MB`);
    process.exit();
  }
  throw error;
} finally {
  returned = true;
}
const report = await (await eslint.loadFormatter("stylish")).format(results);
if (report !== "") console.log(report);
const errors = results.reduce((n, r) => n + r.errorCount, 0);
const warnings = results.reduce((n, r) => n + r.warningCount, 0);
if (errors === 0 && warnings > 0) {
  console.log(`lint fails on warnings as on errors: ${String(warnings)} to fix`);
}
process.exitCode = errors + warnings === 0 ? 0 : 1;

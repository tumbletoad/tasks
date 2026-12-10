// Runs first in every Vitest worker (vitest.config.ts, `setupFiles`). On Linux it puts a stand-in
// `systemd-run` (packages/testkit/stand-ins/) first on PATH, which every process a test starts
// inherits, so no service a test starts reaches the person's user manager through the real one:
// the service probes for scopes when it launches a terminal and when `ttasks doctor` asks
// (`doctor/launch`). A test that wants to see those calls puts its own stand-in before this
// one, or passes a fake through the launch service's seams (`FAKE_SYSTEMD_RUN`).
//
// It also names an Agent Monitor that does not exist, so no service a test starts in its own
// process runs the `ttam` of the machine the tests run on (a child started with a clean
// environment gets the same from testEnv). A test of the monitor starts the test kit's fake. And it
// gives the worker the run's scratch home, which the product takes for the account's (TTASKS_TEST_HOME), so
// a service a test starts in its own process, or a child that inherits this environment, never
// names the person's home. The worker's own HOME stays: tools such as Playwright find their caches
// there.
//
// Every generated test draws from one seed: a fixed one, so a pull request never meets a sequence
// that is not its own by chance; FC_SEED to replay one; a new one in the nightly deep job
// (TTASKS_DEEP=1). A property that fails prints the one line that replays it whole: its seed, and
// as many sequences as it took to fail (FC_RUNS, for a test that reads it; one that does not runs
// at least that many).
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { beforeEach, inject } from "vitest";
import { envVar } from "@ttasks/brand";
import { NO_MONITOR } from "./no-monitor.ts";
import { scratchHome } from "./scratch-home.ts";
import "./short-temp.ts";

declare module "vitest" {
  export interface ProvidedContext {
    /** The run's scratch home (tests/run-builds-setup.ts). */
    scratchHome: string;
  }
}

process.env[envVar("MONITOR")] = NO_MONITOR;
scratchHome(inject("scratchHome"));

const given = process.env["FC_SEED"];
const deep = process.env["TTASKS_DEEP"] === "1";
fc.configureGlobal({
  seed:
    given !== undefined ? Number(given) : deep ? Math.floor(Math.random() * 2 ** 31) : 20_261_129,
});

const FAILED = /Property failed after (\d+) tests?\s*\{ seed: (-?\d+)/;
beforeEach(({ onTestFailed }) => {
  onTestFailed(({ task }) => {
    for (const error of task.result?.errors ?? []) {
      const failed = FAILED.exec(error.message);
      if (failed === null) continue;
      const [, runs, seed] = failed;
      console.error(
        `Replay with ${deep ? "TTASKS_DEEP=1 " : ""}FC_SEED=${String(seed)} FC_RUNS=${String(runs)}`,
      );
    }
  });
});

if (process.platform === "linux") {
  // From the string, never through the global URL: a DOM test's environment replaces that.
  const bin = join(dirname(fileURLToPath(import.meta.url)), "..", "stand-ins");
  const path = process.env["PATH"] ?? "";
  if (!path.split(delimiter).includes(bin)) process.env["PATH"] = `${bin}${delimiter}${path}`;
}

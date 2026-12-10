// The product tests' global setup: makes the folder that holds what this run builds once for all
// its files (tests/run-builds.ts) and the run's scratch home (packages/testkit scratch-home.ts),
// and removes it by its full name when the run ends. Nothing is built here, so a run that needs no
// build pays nothing for it. The folder's name carries this process's ID, so a later run removes
// what a run that was killed before its end left.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { reclaimLeftovers } from "./leftovers.ts";

const PREFIX = "ttasks-run-";

export default function setup(project: TestProject): () => void {
  reclaimLeftovers(tmpdir(), PREFIX);
  const folder = realpathSync.native(
    mkdtempSync(join(tmpdir(), `${PREFIX}${String(process.pid)}-`)),
  );
  project.provide("runBuilds", folder);
  const home = join(folder, "home");
  mkdirSync(home);
  project.provide("scratchHome", home);
  return () => {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
}

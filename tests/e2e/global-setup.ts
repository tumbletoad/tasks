// Builds the page once per `pnpm e2e` run, the way the version folder gets it (packages/web's
// buildWeb), into a temporary folder of this run, removed by its full name at the end. Workers find
// it in E2E_UI_BUILD. The run's scratch home is there too: every service a test starts takes it for
// the account's (packages/testkit scratch-home.ts). The folder's name carries this process's ID, so a
// later run removes what a run that was killed before its end left.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TEST_HOME } from "../../packages/testkit/src/scratch-home.ts";
import { reclaimLeftovers } from "../leftovers.ts";
import { buildWeb } from "../../packages/web/build.ts";

export default async function globalSetup(): Promise<() => void> {
  const prefix = "ttasks-e2e-ui-";
  reclaimLeftovers(tmpdir(), prefix);
  const folder = realpathSync.native(
    mkdtempSync(join(tmpdir(), `${prefix}${String(process.pid)}-`)),
  );
  await buildWeb(join(folder, "ui"));
  process.env["E2E_UI_BUILD"] = join(folder, "ui");
  process.env[TEST_HOME] = join(folder, "home");
  mkdirSync(join(folder, "home"));
  return () => {
    rmSync(folder, { recursive: true, force: true });
  };
}

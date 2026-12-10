// A scratch home for everything a test starts, so nothing a test starts can name the person's home:
// one per test run, in the run's folder that its global setup removes (Vitest's
// tests/run-builds-setup.ts, Playwright's tests/e2e/global-setup.ts). Its own module: the setup
// file that runs first in every worker imports it, and must load nothing a test mocks.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { envVar } from "@ttasks/brand";

/** The home a build that is not a release takes for the account's (packages/service hub/paths.ts). */
export const TEST_HOME = envVar("TEST_HOME");

/**
 * This process's scratch home: the run's (`given`, or the one this environment names), else one
 * made now and removed when the process exits, for a process that no test run started.
 */
export function scratchHome(given?: string): string {
  const named = given ?? process.env[TEST_HOME];
  if (named !== undefined && named !== "") {
    process.env[TEST_HOME] = named;
    return named;
  }
  const home = mkdtempSync(join(tmpdir(), "ttasks-home-"));
  process.env[TEST_HOME] = home;
  process.on("exit", () => {
    rmSync(home, { recursive: true, force: true });
  });
  return home;
}

/** The variables that name a home, all in `home`: what an agent app or a tool looks in. */
export function homeVariables(home: string): Record<string, string> {
  if (process.platform === "win32") {
    const { root } = win32.parse(home);
    return {
      [TEST_HOME]: home,
      USERPROFILE: home,
      HOMEDRIVE: root.replace(/\\$/u, ""),
      HOMEPATH: home.slice(root.length - 1),
      APPDATA: join(home, "AppData", "Roaming"),
      LOCALAPPDATA: join(home, "AppData", "Local"),
      HOME: home,
    };
  }
  return {
    [TEST_HOME]: home,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    XDG_CACHE_HOME: join(home, ".cache"),
  };
}

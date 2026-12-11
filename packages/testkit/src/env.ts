// The environment of every TTasks process a test starts with a clean environment: a service, the
// CLI, a shim, the bridge, an install script or a program it installed. One place, so no launcher
// can forget a part: every TTasks variable and agent app variable of the shell that runs the tests
// is removed (a test run inside an agent app must not make every call an agent's), and the Agent
// Monitor named is a file that does not exist, so no service a test starts, also from a built
// version folder, runs a real TTAM Core, and T3 Code's home is a folder that does not exist, so
// none reaches the T3 Code of the machine. A test of the monitor names the test kit's fake in
// `extra`; a test of the core itself removes the name there. Every variable that names a home
// names this process's scratch home (scratch-home.ts), so no process a test starts can reach the
// person's: a test that needs another home gives it in `extra`.
import { ENV_PREFIX, envVar } from "@ttasks/brand";
import { isAgentMarker } from "@ttasks/bridge/protocol";
import { NO_MONITOR, NO_T3_HOME } from "./no-monitor.ts";
import { homeVariables, scratchHome } from "./scratch-home.ts";

const AGENT_APP = /^(CLAUDE|CODEX_|T3CODE_)/iu;

/**
 * This process's environment without any TTasks or agent app variable, with no Agent Monitor and
 * its home in this process's scratch home, then `extra`: an undefined value removes a name, and on
 * Windows names compare without case.
 */
export function testEnv(
  extra: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> {
  const windows = process.platform === "win32";
  const key = (name: string) => (windows ? name.toUpperCase() : name);
  const given: Readonly<Record<string, string | undefined>> = {
    ...homeVariables(scratchHome()),
    [envVar("MONITOR")]: NO_MONITOR,
    T3CODE_HOME: NO_T3_HOME,
    ...extra,
  };
  const replaced = new Set(Object.keys(given).map(key));
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (
      value === undefined ||
      name.toUpperCase().startsWith(ENV_PREFIX) ||
      isAgentMarker(name) ||
      AGENT_APP.test(name) ||
      replaced.has(key(name))
    ) {
      continue;
    }
    env[name] = value;
  }
  for (const [name, value] of Object.entries(given)) if (value !== undefined) env[name] = value;
  return env;
}

// Where `ttam` comes from: TTASKS_MONITOR in the service's own environment names it, else an
// installed build finds the one on the person's PATH as Open finds an agent's command. A service
// run from source never looks on PATH: a developer's or a test's service must not start the real
// monitor, so without a name it has none. On Windows only an executable: TTasks never runs a
// script, and a shim would stand between the service and the process that must see its input close.
import { posix, win32 } from "node:path";
import { envVar, MONITOR_COMMAND } from "@ttasks/brand";
import { onPath, type DetectHost } from "@ttasks/launch";
import type { MonitorCommand } from "./monitor.ts";

export const MONITOR_VARIABLE = envVar("MONITOR");

/** The `ttam` the service would start: `named`, else with `searchPath` the one on `host`'s PATH. */
export function findMonitor(
  host: DetectHost,
  cwd: string,
  named: string | undefined,
  searchPath: boolean,
): MonitorCommand {
  const file = named ?? (searchPath ? onPath(host, MONITOR_COMMAND) : undefined);
  if (file === undefined) return { ok: false, reason: "not_found" };
  if (named !== undefined) {
    const facts = host.stat(named);
    const absolute = (host.platform === "win32" ? win32 : posix).isAbsolute(named);
    if (!absolute || facts?.kind !== "file" || !facts.executable) {
      return { ok: false, reason: "not_found" };
    }
  }
  if (host.platform === "win32" && !/\.exe$/iu.test(file)) return { ok: false, reason: "script" };
  return { ok: true, file, env: host.env, cwd };
}

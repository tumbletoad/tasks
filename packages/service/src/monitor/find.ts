// Which Agent Monitor the service starts: the program TTASKS_MONITOR in the service's own
// environment names, else TTAM Core in the version folder the service runs from, so a service
// always starts the core of its own version. A service run from source has no version folder and
// so no monitor unless one is named: a developer's or a test's service never starts a real one.
// Never a `ttam` on the PATH: a TTAM the person installed is another program.
import { posix, win32 } from "node:path";
import { envVar, MONITOR_PROGRAM } from "@ttasks/brand";
import type { DetectHost } from "@ttasks/launch";
import type { MonitorCommand } from "./monitor.ts";

export const MONITOR_VARIABLE = envVar("MONITOR");

/** TTAM Core's path in a version folder. */
export const monitorInFolder = (windows: boolean): string =>
  `runtime/${MONITOR_PROGRAM}${windows ? ".exe" : ""}`;

/**
 * The monitor the service would start: `named`, else the core in `versionFolder`. It runs in `cwd`
 * with `host`'s environment, the person's own, so it finds the agent apps' homes and programs.
 */
export function findMonitor(
  host: Pick<DetectHost, "platform" | "env" | "stat">,
  cwd: string,
  named: string | undefined,
  versionFolder: string | undefined,
): MonitorCommand {
  const path = host.platform === "win32" ? win32 : posix;
  const file =
    named ??
    (versionFolder === undefined
      ? undefined
      : path.join(versionFolder, ...monitorInFolder(host.platform === "win32").split("/")));
  if (file === undefined || !path.isAbsolute(file)) return { ok: false, reason: "not_found" };
  const facts = host.stat(file);
  if (facts?.kind !== "file" || !facts.executable) return { ok: false, reason: "not_found" };
  return { ok: true, file, env: host.env, cwd };
}

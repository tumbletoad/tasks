// The build's runtime gate: inside the version folder it made, through
// the version's own launcher, as install and update run a candidate. The folder is laid
// out as a test install in the work folder, so the launcher sets TTASKS_HOME to that root and
// nothing outside it is read or written. Then
//   - `ttasks doctor --self-test --json`: its `integrity` row (every file matches manifest.json), its
//     `runtime` row (Node and SQLite as pinned, FTS5, JSON, STRICT, the backup API, the launcher
//     flags) and the candidate's rows (a temporary space, endpoint and bridge) must pass.
//     The rows about a service are not asked: none runs here.
//   - `ttasks version` names the build's version and build.
//   - the entry turned on the compile cache in `<root>/cache/compile/`.
//   - with the pinned TTAM Core named, the `monitor` row: the core in the folder, found as the
//     service finds it and probed as doctor probes it, with its input closed, writes a hello that
//     TTasks's own reader reads, names the pinned build, and ends. It runs with that root as its
//     home folder, so it reads nothing of the machine that builds. This row is the build's alone:
//     install and update never wait on the core.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { MONITOR_NAME, PRODUCT_NAME } from "../../packages/brand/src/index.ts";
import { nodeDetectHost } from "../../packages/launch/src/detect.ts";
import { hostFacts, resolveLayout } from "../../packages/service/src/hub/paths.ts";
import { findMonitor, MONITOR_VARIABLE } from "../../packages/service/src/monitor/find.ts";
import { Monitor } from "../../packages/service/src/monitor/monitor.ts";
import { testEnv } from "../../packages/testkit/src/env.ts";
import { layoutTestInstall } from "../../packages/testkit/src/install.ts";
import { namesPinnedBuild } from "./monitor-core.ts";

interface GateRow {
  readonly id: string;
  readonly status: string;
  readonly detail: string;
}

export interface GateRun {
  readonly ok: boolean;
  readonly rows: readonly GateRow[];
  readonly problems: readonly string[];
}

/**
 * The rows of `ttasks doctor` that the build's gate requires: the files and the runtime, and the
 * candidate's own checks that `ttasks install --finish` runs before it switches current,
 * so a build never ships a folder its own install would refuse.
 */
const GATE_ROWS = [
  "integrity",
  "runtime",
  "candidate-space",
  "candidate-endpoint",
  "candidate-bridge",
] as const;

/**
 * The `monitor` row. testEnv names a missing monitor for every start a test makes; this one names
 * none, or the row would prove that instead of the core.
 */
async function monitorRow(
  versionFolder: string,
  root: string,
  pin: { readonly version: string; readonly commit: string },
): Promise<GateRow> {
  const env = testEnv({ [MONITOR_VARIABLE]: undefined, HOME: root, USERPROFILE: root });
  const host = nodeDetectHost({ env, home: root });
  const command = findMonitor(host, root, env[MONITOR_VARIABLE], versionFolder);
  const monitor = new Monitor({ command: () => Promise.resolve(command) });
  const probe = await monitor.probe(command);
  await monitor.close();
  const id = "monitor";
  if (!probe.fits) return { id, status: "fail", detail: JSON.stringify(probe.problem) };
  const named = `${probe.build.version} (${probe.build.build ?? "no build"})`;
  return namesPinnedBuild(probe.build, pin)
    ? { id, status: "ok", detail: `${MONITOR_NAME} ${named} answers with its hello and ends.` }
    : { id, status: "fail", detail: `${MONITOR_NAME} ${named} is not the pinned ${pin.version}.` };
}

export async function runBuiltGate(
  versionFolder: string,
  work: string,
  expect: { readonly version: string; readonly build: string },
  monitor?: { readonly version: string; readonly commit: string },
): Promise<GateRun> {
  const root = join(work, "gate");
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const install = layoutTestInstall(versionFolder, root);
  const problems: string[] = [];
  const run = (args: readonly string[]) =>
    spawnSync(install.versionLauncher, args, {
      cwd: root,
      env: testEnv(),
      encoding: "utf8",
      windowsHide: true,
      timeout: 120_000,
    });

  const doctor = run(["doctor", "--self-test", "--json"]);
  let rows: GateRow[] = [];
  try {
    rows = (JSON.parse(doctor.stdout) as { checks: GateRow[] }).checks;
  } catch {
    problems.push(
      `doctor printed no report (exit ${String(doctor.status)}): ${doctor.stderr.trim() || String(doctor.error ?? "")}`,
    );
  }
  for (const id of GATE_ROWS) {
    const row = rows.find((r) => r.id === id);
    if (row === undefined) problems.push(`doctor has no ${id} row`);
    else if (row.status !== "ok") problems.push(`${id}: ${row.detail}`);
  }

  const version = run(["version"]);
  const expected = `${PRODUCT_NAME} ${expect.version} (${expect.build})\n`;
  if (version.status !== 0 || version.stdout.replaceAll("\r\n", "\n") !== expected) {
    problems.push(
      `ttasks version printed ${JSON.stringify(version.stdout)}, expected ${JSON.stringify(expected)}`,
    );
  }

  // The test install's cache folder by the layout: `<root>/cache` of a TTASKS_HOME root.
  const cache = join(resolveLayout(hostFacts({ TTASKS_HOME: root })).cache, "compile");
  if (!existsSync(cache) || readdirSync(cache).length === 0) {
    problems.push("the entry did not turn on the compile cache in <root>/cache/compile");
  }
  const gateRows = rows.filter((r) => (GATE_ROWS as readonly string[]).includes(r.id));
  if (monitor !== undefined) {
    const row = await monitorRow(versionFolder, root, monitor);
    gateRows.push(row);
    if (row.status !== "ok") problems.push(`monitor: ${row.detail}`);
  }

  if (problems.length === 0)
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return { ok: problems.length === 0, rows: gateRows, problems };
}

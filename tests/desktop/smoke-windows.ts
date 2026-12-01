// `pnpm desktop-smoke-windows <dist>`: the window of a built win-x64 version folder on a GitHub
// Windows runner, started as `ttasks open` starts it (packages/cli/src/window.ts startWindow): the
// packaged ttasks-app.exe says `ready` through the pipe from a windowed program (the window is
// `shown`), and a second start
// is `handed` to the first. The runner's account is elevated, so the service refuses to run there:
// the window shows its status page, which is enough for both words; sign-in is for a real machine.
// It opens a window, so it refuses to run anywhere but in GitHub Actions on Windows.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { startWindow } from "../../packages/cli/src/window.ts";
import type { Io } from "../../packages/cli/src/io.ts";

if (process.platform !== "win32" || process.env["GITHUB_ACTIONS"] !== "true") {
  throw new Error("the Windows window smoke opens a window: GitHub Actions on Windows only");
}

const dist = resolve(process.argv[2] ?? "");
const platform = join(dist, "win-x64");
const version = readdirSync(platform).find((name) => !name.startsWith("."));
if (version === undefined) throw new Error(`no version folder in ${platform}`);
const app = join(platform, version, "app", "ttasks-app.exe");

// A home of its own, so the window's profile and the sign-in it tries stay in the runner's temp.
const home = join(process.env["RUNNER_TEMP"] ?? dist, "ttasks-window-smoke-home");
mkdirSync(home, { recursive: true });
const env: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value;
env["TTASKS_HOME"] = home;
const io = { env, platform: process.platform } as unknown as Io;

const failures: string[] = [];
function check(what: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok" : "FAILED"}: ${what}`);
  if (detail !== "") console.log(detail);
  if (!ok) failures.push(what);
}

try {
  const first = await startWindow(app, [], io);
  check(
    "the packaged window says ready through the pipe",
    first.kind === "shown",
    JSON.stringify(first),
  );
  const second = await startWindow(app, [], io);
  check(
    "a second start is handed to the first window",
    second.kind === "handed",
    JSON.stringify(second),
  );
} finally {
  spawnSync("taskkill", ["/IM", "ttasks-app.exe", "/T", "/F"], { stdio: "ignore" });
}
process.exitCode = failures.length > 0 ? 1 : 0;

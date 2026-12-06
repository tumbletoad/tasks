// `pnpm desktop-smoke-mac-install <dist>`: the one line on a Mac, as a person runs it. The install
// is the daily one of the account that runs it, whose home the install reads from the user
// database and never from $HOME, so this runs only in GitHub Actions on macOS, where the account
// and its machine are thrown away. `<dist>` is a signed folder with its bootstrap: a test-signed
// build's or a rehearsal's (install-test.sh), or a release's (install.sh).
//
//   1. The bootstrap with `--source <dist>`: the daily install. The command answers from
//      ~/.local/bin and, for a zsh account, a new login shell finds it; TTasks.app is in
//      ~/Applications and passes codesign's strict check; the login service starts by itself and
//      answers; the first install opened the window and said so.
//   2. The bootstrap run again repairs the install and opens no window.
//   3. `ttasks open` shows the window; a second `ttasks open` is handed to it.
//   4. `ttasks uninstall --yes` at a terminal: the window closes; the app, the command, the program
//      and the login entry go; the data folder stays.
// It stops at its first failed step.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { MAC_BINARY } from "../../apps/desktop/build.ts";
import { PRODUCT_ID, PRODUCT_NAME } from "../../packages/brand/src/index.ts";
import { macAppPath } from "../../packages/service/src/install/mac-app.ts";
import { LABEL_PREFIX } from "../../packages/service/src/install/render.ts";

if (process.platform !== "darwin" || process.env["GITHUB_ACTIONS"] !== "true") {
  throw new Error(
    "the Mac install smoke installs for the account that runs it: GitHub Actions on macOS only",
  );
}
const IN_WINDOW = `Opened ${PRODUCT_NAME} in its window.\n`;

const dist = resolve(process.argv[2] ?? "");
const { homedir: home, username } = userInfo();
const root = join(home, ".local", "share", PRODUCT_ID);
const data = join(home, `.${PRODUCT_ID}`);
const command = join(home, ".local", "bin", PRODUCT_ID);
const app = macAppPath(home);
const agents = join(home, "Library", "LaunchAgents");
const window = MAC_BINARY;

// The runner's environment without TTASKS_HOME: the account's daily install.
const env: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) {
  if (value !== undefined && name !== "TTASKS_HOME") env[name] = value;
}

function run(
  file: string,
  args: readonly string[],
): { status: number; stdout: string; stderr: string } {
  // stdin is /dev/null: Node's stdin pipe is a socket on macOS, which `script` stops on.
  const result = spawnSync(file, args, {
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 600_000,
  });
  return { status: result.status ?? -1, stdout: result.stdout, stderr: result.stderr };
}

const ttasks = (...args: string[]) => run(command, args);

class Stopped extends Error {}

function check(what: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok" : "FAILED"}: ${what}`);
  if (ok) return;
  if (detail !== "") console.log(detail);
  throw new Stopped(what);
}

const windowRuns = (): boolean => run("pgrep", ["-f", window]).stdout.trim() !== "";

/** Whether no window process runs within a minute. */
function windowGone(): boolean {
  for (let i = 0; i < 600; i += 1) {
    if (!windowRuns()) return true;
    run("sleep", ["0.1"]);
  }
  return false;
}

function closeWindows(): void {
  run("pkill", ["-f", window]);
  windowGone();
}

/** This install's login entries in ~/Library/LaunchAgents. */
const loginEntries = (): string[] =>
  existsSync(agents)
    ? readdirSync(agents).filter((name) => name.startsWith(`${LABEL_PREFIX}.${PRODUCT_ID}.`))
    : [];

/** `ttasks service status --json`, or undefined when it does not answer with one. */
function serviceStatus(): { starts?: { on?: boolean }; service?: { answers?: boolean } } {
  const ran = ttasks("service", "status", "--json");
  try {
    return JSON.parse(ran.stdout) as ReturnType<typeof serviceStatus>;
  } catch {
    return {};
  }
}

/** Whether the service answers within a minute: launchd starts it a moment after the install. */
function serviceAnswers(): boolean {
  for (let i = 0; i < 60; i += 1) {
    if (serviceStatus().service?.answers === true) return true;
    run("sleep", ["1"]);
  }
  return false;
}

try {
  check("no install of this account was there before", !existsSync(root) && !existsSync(app));
  // 1. The one line's bootstrap, from the build's folder: the daily install, then the window.
  const bootstrap = ["install.sh", "install-test.sh"].find((name) => existsSync(join(dist, name)));
  const installed = run("sh", [join(dist, bootstrap ?? "install.sh"), "--source", dist]);
  check(
    "the bootstrap installs",
    installed.status === 0,
    `${installed.stdout}\n${installed.stderr}`,
  );
  check("the command answers from ~/.local/bin", ttasks("version").status === 0);
  const shell = /UserShell:\s*(\S+)/.exec(
    run("dscl", [".", "-read", `/Users/${username}`, "UserShell"]).stdout,
  )?.[1];
  if (shell?.endsWith("/zsh") === true) {
    const found = run(shell, ["-l", "-c", "command -v ttasks"]).stdout.trim();
    check("a new login shell finds the command", found === command, found);
  } else {
    console.log(`skipped: the account's shell is ${String(shell)}, so the install adds no line`);
  }
  const verified = run("codesign", ["--verify", "--deep", "--strict", app]);
  check(
    "TTasks.app is in ~/Applications and passes codesign --verify --deep --strict",
    verified.status === 0,
    verified.stderr,
  );
  check("the login entry is in ~/Library/LaunchAgents", loginEntries().length === 1);
  check(
    "the service starts by itself and answers",
    serviceAnswers() && serviceStatus().starts?.on === true,
    JSON.stringify(serviceStatus()),
  );
  check(
    "the first install opened the window and said so",
    windowRuns() && installed.stdout.includes(IN_WINDOW),
    installed.stdout,
  );
  closeWindows();

  // 2. The same line again is a repair: it opens nothing.
  const repaired = run("sh", [join(dist, bootstrap ?? "install.sh"), "--source", dist]);
  check(
    "the bootstrap run again repairs the install and opens no window",
    repaired.status === 0 && !repaired.stdout.includes(IN_WINDOW) && !windowRuns(),
    `${repaired.stdout}\n${repaired.stderr}`,
  );

  // 3. The command a person and the Dock's TTasks use.
  const first = ttasks("open");
  check("ttasks open shows the window", first.stdout === IN_WINDOW && windowRuns(), first.stderr);
  const second = ttasks("open");
  check("a second ttasks open is handed to it", second.stdout === IN_WINDOW, second.stderr);

  // 4. The uninstall, at a terminal (`script` gives it one), with the window still open.
  const removed = run("script", ["-q", "/dev/null", command, "uninstall", "--yes"]);
  check(
    "ttasks uninstall finishes",
    removed.status === 0,
    `exit ${String(removed.status)}\n${removed.stdout}\n${removed.stderr}`,
  );
  check("the window closed", windowGone());
  check(
    "the app, the command, the program and the login entry are gone",
    !existsSync(app) &&
      !existsSync(command) &&
      !existsSync(join(root, "versions")) &&
      loginEntries().length === 0,
  );
  check("the data folder stays", existsSync(join(data, "state")));
} catch (error) {
  process.exitCode = 1;
  if (!(error instanceof Stopped)) {
    console.log("FAILED: the smoke ran to its end");
    console.log(error instanceof Error ? (error.stack ?? error.message) : String(error));
  }
} finally {
  closeWindows();
  // Stopped as `ttasks service stop` stops it, if the uninstall did not.
  if (existsSync(command)) ttasks("service", "stop");
}

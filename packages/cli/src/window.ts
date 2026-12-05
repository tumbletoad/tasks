// `ttasks open`'s window: the desktop app of this version folder (`app/ttasks-app` on Linux and
// Windows, `app/TTasks.app` on macOS), started with Chromium's sandbox unless the person chose
// otherwise. On macOS it starts as Finder starts it (`open -a`), so macOS sees TTasks as the app
// that runs, not the terminal; its word comes through a file `open` connects to its stdout.
//
// The start waits a bounded time for the window's one word on its stdout: `ready` (it shows) or
// `handed` (a window was open already and took the request). When neither comes, whatever Chromium
// printed, the start counts as refused and `ttasks open` opens the page in the browser instead, with
// the reason in the fragment for the page to explain: `apparmor` when the kernel refuses user
// namespaces to unconfined apps (stock Ubuntu 24.04 does, for an app in a home folder), else
// `failed`. A refusal is never remembered, so a host an administrator fixed gets its window on the
// next start. Only the person's own choice to run the window without the sandbox (`ttasks open
// --no-sandbox`) is kept, in `<state>/desktop/choices.json`, until `ttasks open --sandbox`.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envVar, PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { atomicWrite, makeDir } from "@ttasks/files";
import { homeFolder, hostFacts, resolveLayout } from "@ttasks/service/paths";
import type { Io } from "./io.ts";

/**
 * How long a start may take to show the window or hand its request to an open one. A window that
 * fails usually ends at once; this bounds one that hangs, and leaves room for a first start on a
 * slow or busy machine, which can pass 20 s.
 */
export const WINDOW_WAIT_MS = 60_000;
/** The most of Chromium's output kept for a person who started from a terminal. */
const OUTPUT_MAX = 4096;
const TTASKS_HOME_VAR = envVar("HOME");

export type WindowOutcome =
  { readonly kind: "shown" | "handed" } | { readonly kind: "refused"; readonly output: string };

/** Starts the window: `app` with `args`. Tests pass their own. */
export type StartWindow = (app: string, args: readonly string[], io: Io) => Promise<WindowOutcome>;

/** Why the page opened in the browser instead: what its notice explains. */
export type WindowRefusal = "apparmor" | "failed";

/**
 * The window app of this version folder, when the build has one: its program on Linux and Windows,
 * the app (`TTasks.app`) on macOS.
 */
export function windowApp(versionFolder: string | undefined, io: Io): string | undefined {
  if (versionFolder === undefined) return undefined;
  const app =
    io.platform === "darwin"
      ? join(versionFolder, "app", `${PRODUCT_NAME}.app`)
      : join(versionFolder, "app", `${PRODUCT_ID}-app${io.platform === "win32" ? ".exe" : ""}`);
  return existsSync(app) ? app : undefined;
}

/** The program inside a macOS app. */
export const macProgram = (app: string): string => join(app, "Contents", "MacOS", PRODUCT_NAME);

/**
 * macOS: the app to start for the version folder's `app`. The daily install starts its copy in
 * ~/Applications, brought in line with this version first (mac-app.ts refreshCopy), so the window
 * that opens is the one the Dock shows and keeps; a separate install starts the version's own.
 */
export async function macAppToStart(
  io: Io,
  app: string,
  versionFolder: string | undefined,
): Promise<string> {
  const facts = hostFacts(io.env, io.platform);
  const layout = resolveLayout(facts);
  if (layout.home !== undefined || versionFolder === undefined) return app;
  let home: string;
  try {
    home = homeFolder(facts);
  } catch {
    return app;
  }
  const mac = await import("@ttasks/service/mac-app");
  return mac.refreshCopy(mac.macAppPath(home), versionFolder, layout.state)?.app ?? app;
}

/**
 * Whether a window can show here: on Linux an X11 or Wayland display; on Windows and macOS a
 * session that is not SSH's, whose windows land on a desktop nobody sees.
 */
export function hasDisplay(io: Io): boolean {
  const set = (name: string) => (io.env[name] ?? "") !== "";
  if (io.platform === "linux") return set("DISPLAY") || set("WAYLAND_DISPLAY");
  return !set("SSH_CONNECTION") && !set("SSH_CLIENT");
}

const APPARMOR_USERNS = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";

/** The reason a refused start most likely had. */
export function refusalReason(
  read: (path: string) => string = (p) => readFileSync(p, "utf8"),
): WindowRefusal {
  try {
    return read(APPARMOR_USERNS).trim() === "1" ? "apparmor" : "failed";
  } catch {
    return "failed";
  }
}

/** The window's arguments for a space's ID and a task's reference, both already checked. */
export function windowArgs(space: string | undefined, task: string | undefined): string[] {
  return [
    ...(space === undefined ? [] : [`--${PRODUCT_ID}-space=${space}`]),
    ...(task === undefined ? [] : [`--${PRODUCT_ID}-task=${task}`]),
  ];
}

const choicesFile = (state: string) => join(state, "desktop", "choices.json");

/** Whether the person chose to run the window without Chromium's sandbox. */
export function runsWithoutSandbox(state: string): boolean {
  try {
    const choices = JSON.parse(readFileSync(choicesFile(state), "utf8")) as { sandbox?: unknown };
    return choices.sandbox === false;
  } catch {
    return false;
  }
}

/** Keeps the person's choice: the window without the sandbox (true), or with it again (false). */
export function chooseWithoutSandbox(state: string, without: boolean): void {
  if (!without) {
    rmSync(choicesFile(state), { force: true });
    return;
  }
  makeDir(join(state, "desktop"), 0o700);
  atomicWrite(choicesFile(state), `${JSON.stringify({ sandbox: false })}\n`, 0o600);
}

/**
 * What a changed choice of sandbox means when a window was open already and took the request: that
 * window keeps the mode it started in (`sandboxed`) until it is closed and opened again.
 */
export function handedNote(sandboxed: boolean): string {
  const mode = sandboxed ? "with" : "without";
  return `The ${PRODUCT_NAME} window that is open keeps running ${mode} Chromium's sandbox until you close it and open it again.\n`;
}

/** The real start: the app detached, its stdout read for its word until WINDOW_WAIT_MS. */
export const startWindow: StartWindow = (app, args, io) =>
  io.platform === "darwin" && app.endsWith(".app")
    ? startMacApp(app, args, io)
    : startProgram(app, args, io);

/**
 * macOS: a window that runs from this app takes the request from its own program, started as a
 * child (it hands over and ends). Otherwise `open -a` starts the app as Finder does, with stdout
 * connected to a file read for the word; `open -W` ends when the app does, so an app that ends
 * without a word is a refusal at once.
 */
async function startMacApp(app: string, args: readonly string[], io: Io): Promise<WindowOutcome> {
  const { windowRuns } = await import("@ttasks/service/mac-app");
  if (windowRuns(app)) return startProgram(macProgram(app), args, io);
  const dir = mkdtempSync(join(tmpdir(), `${PRODUCT_ID}-open-`));
  const out = join(dir, "stdout");
  const err = join(dir, "stderr");
  writeFileSync(out, "");
  writeFileSync(err, "");
  // launchd starts the app with its own environment: a separate install's home goes along.
  const home = io.env[TTASKS_HOME_VAR];
  const env = home === undefined || home === "" ? [] : ["--env", `${TTASKS_HOME_VAR}=${home}`];
  const read = (path: string) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return "";
    }
  };
  const word = () => /^(ready|handed)$/m.exec(read(out))?.[1];
  try {
    return await new Promise<WindowOutcome>((resolve) => {
      let done = false;
      const child = spawn(
        "/usr/bin/open",
        ["-W", "-a", app, "--stdout", out, "--stderr", err, ...env, "--args", ...args],
        { stdio: "ignore", shell: false },
      );
      const settle = (outcome: WindowOutcome) => {
        if (done) return;
        done = true;
        clearInterval(poll);
        clearTimeout(timer);
        // `open -W` only waits for the app; ending it leaves the app running.
        if (child.exitCode === null) child.kill();
        resolve(outcome);
      };
      const check = () => {
        const said = word();
        if (said !== undefined) settle({ kind: said === "ready" ? "shown" : "handed" });
      };
      const poll = setInterval(check, 100);
      const timer = setTimeout(() => {
        settle({ kind: "refused", output: read(err).slice(-OUTPUT_MAX) });
      }, WINDOW_WAIT_MS);
      child.once("error", () => {
        settle({ kind: "refused", output: "" });
      });
      child.once("exit", () => {
        check();
        settle({ kind: "refused", output: read(err).slice(-OUTPUT_MAX) });
      });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The app's program as a detached child, its stdout read for its word until WINDOW_WAIT_MS. */
const startProgram: StartWindow = (app, args, io) =>
  new Promise((resolve) => {
    let output = "";
    let words = "";
    let settled = false;
    let child: ReturnType<typeof spawn>;
    const settle = (outcome: WindowOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (outcome.kind !== "refused") {
        // The window runs on: it never waits for anyone to read it.
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
      }
      resolve(outcome);
    };
    const timer = setTimeout(() => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
      settle({ kind: "refused", output });
    }, WINDOW_WAIT_MS);
    try {
      child = spawn(app, args, {
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...io.env },
        shell: false,
      });
    } catch {
      settle({ kind: "refused", output });
      return;
    }
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      words += chunk;
      const word = /^(ready|handed)$/m.exec(words)?.[1];
      if (word !== undefined) settle({ kind: word === "ready" ? "shown" : "handed" });
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      output = (output + chunk).slice(-OUTPUT_MAX);
    });
    child.once("error", () => {
      settle({ kind: "refused", output });
    });
    child.once("close", () => {
      settle({ kind: "refused", output });
    });
  });

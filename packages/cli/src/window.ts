// `ttasks open`'s window: the desktop app of this version folder (`app/ttasks-app`, Linux), started
// with Chromium's sandbox unless the person chose otherwise.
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
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { atomicWrite, makeDir } from "@ttasks/files";
import type { Io } from "./io.ts";

/**
 * How long a start may take to show the window or hand its request to an open one. A window that
 * fails usually ends at once; this bounds one that hangs, and leaves room for a first start on a
 * slow or busy machine, which can pass 20 s.
 */
export const WINDOW_WAIT_MS = 60_000;
/** The most of Chromium's output kept for a person who started from a terminal. */
const OUTPUT_MAX = 4096;

export type WindowOutcome =
  { readonly kind: "shown" | "handed" } | { readonly kind: "refused"; readonly output: string };

/** Starts the window: `app` with `args`. Tests pass their own. */
export type StartWindow = (app: string, args: readonly string[], io: Io) => Promise<WindowOutcome>;

/** Why the page opened in the browser instead: what its notice explains. */
export type WindowRefusal = "apparmor" | "failed";

/** The window app of this version folder, when the build has one (Linux builds so far). */
export function windowApp(versionFolder: string | undefined, io: Io): string | undefined {
  if (versionFolder === undefined) return undefined;
  const app = join(
    versionFolder,
    "app",
    `${PRODUCT_ID}-app${io.platform === "win32" ? ".exe" : ""}`,
  );
  return existsSync(app) ? app : undefined;
}

/**
 * Whether a window can show here: on Linux an X11 or Wayland display; on Windows a session that is
 * not SSH's, whose windows land on a desktop nobody sees.
 */
export function hasDisplay(io: Io): boolean {
  const set = (name: string) => (io.env[name] ?? "") !== "";
  if (io.platform === "win32") return !set("SSH_CONNECTION") && !set("SSH_CLIENT");
  if (io.platform !== "linux") return true;
  return set("DISPLAY") || set("WAYLAND_DISPLAY");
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

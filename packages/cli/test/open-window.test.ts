// `ttasks open` with a version folder that has the desktop window, against a real service: the window
// starts with the checked space ID and task reference only; when it does not start the page opens in
// the browser with the reason in its fragment; an agent's shell is refused before any window starts;
// the person's choice to run without the sandbox is kept until --sandbox; --browser and --print-url
// never start the window. The window itself is a recorded stand-in.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { httpWorld, type HttpWorld } from "@ttasks/service/test/http-world";
import { hasDisplay, refusalReason, type StartWindow, type WindowOutcome } from "../src/window.ts";
import type { Io } from "../src/io.ts";
import { runMain } from "./cli-harness.ts";

const SLOW = { timeout: 180_000 };
const worlds: HttpWorld[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.close();
});

async function world(name: string): Promise<HttpWorld> {
  const w = await httpWorld(name);
  worlds.push(w);
  return w;
}

/** The window in a version folder: its program, or on macOS its app. */
const APP =
  process.platform === "win32"
    ? "ttasks-app.exe"
    : process.platform === "darwin"
      ? "TTasks.app"
      : "ttasks-app";

/** A version folder whose app/ holds a stand-in window. */
function versionFolder(w: HttpWorld): string {
  const folder = join(w.root, "version");
  mkdirSync(join(folder, "app"), { recursive: true });
  if (process.platform === "darwin") mkdirSync(join(folder, "app", APP));
  else writeFileSync(join(folder, "app", APP), "stand-in\n");
  return folder;
}

function recorder(outcome: WindowOutcome) {
  const starts: { app: string; args: readonly string[] }[] = [];
  const startWindow: StartWindow = (app, args) => {
    starts.push({ app, args });
    return Promise.resolve(outcome);
  };
  return { starts, startWindow };
}

/** A desktop session whatever shell runs the tests: a display on Linux, no SSH session elsewhere. */
const DISPLAY = { DISPLAY: ":99", SSH_CONNECTION: "", SSH_CLIENT: "" };

describe("[A2.3.9.cli.open-window] ttasks open starts the window, else the browser", () => {
  test(
    "the window gets the space's ID and the task, never a code; a refused start opens the browser with the reason",
    SLOW,
    async () => {
      const w = await world("wa");
      // The space's first task is M-1: Open checks that a task it opens is there.
      const added = await runMain(["add", "Water the plants", "--space", "Mira"], {
        home: w.home,
        tty: true,
      });
      expect(added.code, added.stderr).toBe(0);
      const folder = versionFolder(w);
      const opened: string[] = [];
      const openUrl = (url: string) => {
        opened.push(url);
        return Promise.resolve(true);
      };
      const shown = recorder({ kind: "shown" });
      const ran = await runMain(["open", "--space", "Mira", "--task", "M-1"], {
        home: w.home,
        tty: true,
        env: DISPLAY,
        main: { versionFolder: folder, openUrl, startWindow: shown.startWindow },
      });
      expect(ran.code).toBe(0);
      expect(ran.stdout).toBe("Opened TTasks in its window.\n");
      expect(opened).toEqual([]);
      expect(shown.starts).toHaveLength(1);
      expect(shown.starts[0]?.app).toContain(join("version", "app", APP));
      expect(shown.starts[0]?.args).toEqual([
        expect.stringMatching(/^--ttasks-space=sp_[0-9a-z]{26}$/),
        "--ttasks-task=M-1",
      ]);

      const handed = recorder({ kind: "handed" });
      const again = await runMain(["open", "--json"], {
        home: w.home,
        env: DISPLAY,
        main: { versionFolder: folder, openUrl, startWindow: handed.startWindow },
      });
      expect(JSON.parse(again.stdout)).toEqual({ opened: true, window: true });

      const refused = recorder({ kind: "refused", output: "FATAL: no usable sandbox\n" });
      const fallback = await runMain(["open", "--task", "M-1"], {
        home: w.home,
        tty: true,
        env: DISPLAY,
        main: { versionFolder: folder, openUrl, startWindow: refused.startWindow },
      });
      expect(fallback.code).toBe(0);
      expect(fallback.stdout).toBe("Opened TTasks in the browser.\n");
      expect(fallback.stderr).toContain(
        "TTasks's window did not start, so it opens in the browser.",
      );
      expect(opened).toHaveLength(1);
      expect(opened[0]).toMatch(
        /^http:\/\/127\.0\.0\.1:\d+\/#k=[A-Za-z0-9_-]{43}&to=%2Ftask%2FM-1&w=(apparmor|failed)$/,
      );

      // --browser and --print-url never start the window.
      const tab = await runMain(["open", "--browser"], {
        home: w.home,
        env: DISPLAY,
        main: { versionFolder: folder, openUrl, startWindow: shown.startWindow },
      });
      expect(tab.stdout).toBe("Opened TTasks in the browser.\n");
      const printed = await runMain(["open", "--print-url", "--json"], {
        home: w.home,
        main: { versionFolder: folder, openUrl, startWindow: shown.startWindow },
      });
      // The link names the build of the service it came from, for the window to compare with its own.
      const answer = JSON.parse(printed.stdout) as { url: string; service: unknown };
      expect(answer.url).toContain("#k=");
      expect(answer.service).toEqual({ version: "0.0.0", build: "source" });
      expect(shown.starts).toHaveLength(1);
    },
  );

  test(
    "an agent's shell starts no window; --no-sandbox is kept until --sandbox",
    SLOW,
    async () => {
      const w = await world("wb");
      const folder = versionFolder(w);
      const shown = recorder({ kind: "shown" });
      const main = { versionFolder: folder, startWindow: shown.startWindow };
      const agent = await runMain(["open"], {
        home: w.home,
        env: { ...DISPLAY, CLAUDECODE: "1" },
        main,
      });
      expect(agent.code).toBe(5);
      expect(agent.stderr).toContain("Ask the user to open TTasks.");
      expect(shown.starts).toHaveLength(0);

      const without = await runMain(["open", "--no-sandbox"], { home: w.home, env: DISPLAY, main });
      expect(without.code).toBe(0);
      expect(without.stderr).toContain(
        "a fault in the page's renderer could then reach your files",
      );
      const kept = await runMain(["open"], { home: w.home, env: DISPLAY, main });
      expect(kept.code).toBe(0);
      const back = await runMain(["open", "--sandbox"], { home: w.home, env: DISPLAY, main });
      expect(back.code).toBe(0);
      const plain = await runMain(["open"], { home: w.home, env: DISPLAY, main });
      expect(plain.code).toBe(0);
      expect(shown.starts.map((s) => s.args.includes("--no-sandbox"))).toEqual([
        true,
        true,
        false,
        false,
      ]);

      // A window that is open takes the request and keeps its mode: a changed choice says so, an
      // unchanged one says nothing.
      const handed = recorder({ kind: "handed" });
      const open = { versionFolder: folder, startWindow: handed.startWindow };
      const off = await runMain(["open", "--no-sandbox"], {
        home: w.home,
        env: DISPLAY,
        main: open,
      });
      expect(off.stderr).toContain(
        "The TTasks window that is open keeps running with Chromium's sandbox until you close it and open it again.",
      );
      const offAgain = await runMain(["open", "--no-sandbox"], {
        home: w.home,
        env: DISPLAY,
        main: open,
      });
      expect(offAgain.stderr).not.toContain("window that is open");
      const on = await runMain(["open", "--sandbox"], { home: w.home, env: DISPLAY, main: open });
      expect(on.stderr).toContain(
        "The TTasks window that is open keeps running without Chromium's sandbox until you close it and open it again.",
      );
      expect(on.stdout).toBe("Opened TTasks in its window.\n");
      // Without a window in the install, the sandbox flags are refused as usage.
      const none = await runMain(["open", "--no-sandbox"], { home: w.home, env: DISPLAY });
      expect(none.code).toBe(2);
    },
  );

  test("a display is needed on Linux, and a session that is not SSH's on Windows and macOS; the refusal's reason comes from the AppArmor switch", () => {
    const io = (platform: NodeJS.Platform, env: Record<string, string>) =>
      ({ platform, env }) as unknown as Io;
    expect(hasDisplay(io("linux", {}))).toBe(false);
    expect(hasDisplay(io("linux", { WAYLAND_DISPLAY: "wayland-0" }))).toBe(true);
    expect(hasDisplay(io("linux", { DISPLAY: ":0" }))).toBe(true);
    expect(hasDisplay(io("win32", {}))).toBe(true);
    expect(hasDisplay(io("win32", { SSH_CONNECTION: "10.0.0.2 50000 10.0.0.1 22" }))).toBe(false);
    expect(hasDisplay(io("darwin", {}))).toBe(true);
    expect(hasDisplay(io("darwin", { SSH_CLIENT: "10.0.0.2 50000 22" }))).toBe(false);
    expect(refusalReason(() => "1\n")).toBe("apparmor");
    expect(refusalReason(() => "0\n")).toBe("failed");
    expect(
      refusalReason(() => {
        throw new Error("no such file");
      }),
    ).toBe("failed");
  });
});

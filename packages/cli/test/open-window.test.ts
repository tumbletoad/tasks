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

/** A version folder whose app/ holds a stand-in window binary. */
function versionFolder(w: HttpWorld): string {
  const folder = join(w.root, "version");
  mkdirSync(join(folder, "app"), { recursive: true });
  const name = process.platform === "win32" ? "ttasks-app.exe" : "ttasks-app";
  writeFileSync(join(folder, "app", name), "stand-in\n");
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

const DISPLAY = { DISPLAY: ":99" };

describe("[A2.3.9.cli.open-window] ttasks open starts the window, else the browser", () => {
  test(
    "the window gets the space's ID and the task, never a code; a refused start opens the browser with the reason",
    SLOW,
    async () => {
      const w = await world("wa");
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
      expect(shown.starts[0]?.app).toContain(join("version", "app", "ttasks-app"));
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
      expect((JSON.parse(printed.stdout) as { url: string }).url).toContain("#k=");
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
      // Without a window in the install, the sandbox flags are refused as usage.
      const none = await runMain(["open", "--no-sandbox"], { home: w.home, env: DISPLAY });
      expect(none.code).toBe(2);
    },
  );

  test("a display is needed on Linux; the refusal's reason comes from the AppArmor switch", () => {
    const io = (platform: NodeJS.Platform, env: Record<string, string>) =>
      ({ platform, env }) as unknown as Io;
    expect(hasDisplay(io("linux", {}))).toBe(false);
    expect(hasDisplay(io("linux", { WAYLAND_DISPLAY: "wayland-0" }))).toBe(true);
    expect(hasDisplay(io("linux", { DISPLAY: ":0" }))).toBe(true);
    expect(hasDisplay(io("win32", {}))).toBe(true);
    expect(refusalReason(() => "1\n")).toBe("apparmor");
    expect(refusalReason(() => "0\n")).toBe("failed");
    expect(
      refusalReason(() => {
        throw new Error("no such file");
      }),
    ).toBe("failed");
  });
});

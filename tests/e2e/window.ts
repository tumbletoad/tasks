// TTasks's window around the file's service, for the window's e2e tests: Electron from source, as
// `pnpm desktop` runs it (apps/desktop/dev.ts), signed in with a fresh code from the world as
// `ttasks open --print-url --json` gives one. The window's own profile is in a folder of its own.
// What the window hands the person's default app is recorded instead of opened; an address on
// `refused.example` is refused, as a system with no app for it refuses it.
//
// It opens a window, so its tests run where there is a display (Windows, macOS, Linux with
// DISPLAY), and only in the chromium project: the browser fixture plays no part.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron, test, type ElectronApplication, type Page } from "@playwright/test";
import { SOURCE, sourceWindow } from "../../apps/desktop/dev.ts";
import { envVar } from "../../packages/brand/src/index.ts";
import type { World } from "./world.ts";

/** Skips the file's tests where no window can show, and in every project but chromium. */
export function windowTests(): void {
  test.skip(
    ({ browserName }) =>
      browserName !== "chromium" ||
      (process.platform === "linux" && process.env["DISPLAY"] === undefined),
    "the window's tests need a display, and run once, in the chromium project",
  );
}

export interface Window {
  readonly electron: ElectronApplication;
  /** The window's page, signed in and showing `to`. */
  readonly page: Page;
  /** The links the window handed the person's default app so far, refused ones too. */
  opened(): Promise<string[]>;
  close(): Promise<void>;
}

/** Opens the window on `to` (a page route), signed in to `world`'s service. */
export async function openWindow(world: World, to: string): Promise<Window> {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-window-")));
  const answer = join(folder, "sign-in.json");
  writeFileSync(answer, JSON.stringify({ url: await world.signInUrl(to), service: SOURCE }));
  const { binary, app } = await sourceWindow(join(folder, "app"));
  // The window's command line: it prints the answer `ttasks open --print-url --json` would.
  const print = `process.stdout.write(require("node:fs").readFileSync(${JSON.stringify(answer)}, "utf8"))`;
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined) env[name] = value;
  env[envVar("HOME")] = join(folder, "home");
  env[envVar("DESKTOP_CLI")] = JSON.stringify([process.execPath, "-e", print]);
  const electron = await _electron.launch({ executablePath: binary, args: [app], env });
  await electron.evaluate((main) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    main.shell.openExternal = (url: string) => {
      opened.push(url);
      return new URL(url).hostname === "refused.example"
        ? Promise.reject(new Error("Failed to open: Application not found"))
        : Promise.resolve();
    };
  });
  const page = await electron.firstWindow();
  await page.waitForURL((url) => url.origin === world.origin && url.pathname.startsWith("/s/"), {
    timeout: 60_000,
  });
  return {
    electron,
    page,
    opened: () => electron.evaluate(() => (globalThis as unknown as { opened: string[] }).opened),
    close: async () => {
      await electron.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

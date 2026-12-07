// `pnpm desktop`: the window from source, against the service of this checkout (`pnpm ttasks`).
// It bundles resources/app into apps/desktop/dist/app, unpacks the pinned Electron for this machine
// into apps/desktop/.electron (both git-ignored), and starts it with TTASKS_DESKTOP_CLI naming the
// source command line, so the sign-in runs `pnpm ttasks open --print-url --json`. On a Mac Electron's
// app is unpacked as TTasks.app with TTasks's name, identifier and icon, so the menu bar and the
// Dock show TTasks; its executable keeps Electron's name, which is what keeps it a development run.
//
// It opens a visible window: run it under a virtual display (`xvfb-run pnpm desktop`) wherever a
// person works at the screen and did not ask for one.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { envVar } from "@ttasks/brand";
import { readZip, staysInside } from "../../packages/service/src/version/archive.ts";
import {
  appResources,
  DESKTOP_DIR,
  ELECTRON_PIN,
  type ElectronPlatform,
  fetchElectron,
  MAC_APP,
  MAC_ICON,
  macIcon,
  macInfoPlist,
  partOf,
  settle,
} from "./build.ts";

/** The build of a window from source, which the service from source names as its own. */
export const SOURCE = { version: "0.0.0", build: "source" };

/** Electron's executable in its unpacked folder. */
const BINARY: Record<ElectronPlatform, string> = {
  "linux-x64": "electron",
  "linux-arm64": "electron",
  "win32-x64": "electron.exe",
  "darwin-arm64": `${MAC_APP}/Contents/MacOS/Electron`,
};

/**
 * The window from source: the pinned Electron for this machine, unpacked once, and the app's
 * resources bundled into `appDir`. Electron runs the app as `<binary> <app>`.
 */
export async function sourceWindow(
  appDir = join(DESKTOP_DIR, "dist", "app"),
): Promise<{ binary: string; app: string }> {
  const platform = `${process.platform}-${process.arch}`;
  if (!Object.hasOwn(ELECTRON_PIN.platforms, platform)) {
    throw new Error(`pnpm desktop has no pinned Electron for ${platform}`);
  }
  const pinned = platform as ElectronPlatform;
  const electronDir = join(DESKTOP_DIR, ".electron", `${ELECTRON_PIN.version}-${pinned}`);
  const binary = join(electronDir, ...BINARY[pinned].split("/"));
  if (!existsSync(binary)) {
    const zip = await fetchElectron(pinned, join(DESKTOP_DIR, ".electron"));
    // Unpacked beside its place and moved there whole: a run that stopped half-way leaves no app,
    // and another process that unpacks it at the same moment never shares this one's folder.
    const part = partOf(electronDir);
    for (const entry of readZip(zip)) {
      if (!staysInside(entry))
        throw new Error(`Electron's zip leads out of its folder: ${entry.path}`);
      const path = entry.path.replace(/^Electron\.app(?=\/|$)/, MAC_APP);
      const to = join(part, ...path.split("/"));
      if (entry.type === "directory") {
        mkdirSync(to, { recursive: true });
        continue;
      }
      mkdirSync(dirname(to), { recursive: true });
      if (entry.type === "symlink") symlinkSync(entry.data.toString("utf8"), to);
      else if (entry.type === "file")
        writeFileSync(to, entry.data, { mode: (entry.mode & 0o111) !== 0 ? 0o755 : 0o644 });
    }
    if (pinned === "darwin-arm64") {
      const contents = join(part, MAC_APP, "Contents");
      const plist = join(contents, "Info.plist");
      writeFileSync(plist, macInfoPlist(readFileSync(plist, "utf8"), SOURCE));
      writeFileSync(join(contents, "Resources", MAC_ICON), macIcon());
    }
    settle(part, electronDir);
  }
  rmSync(appDir, { recursive: true, force: true });
  for (const [path, data] of await appResources(SOURCE)) {
    mkdirSync(dirname(join(appDir, path)), { recursive: true });
    writeFileSync(join(appDir, path), data);
  }
  return { binary, app: appDir };
}

if (import.meta.main) {
  const { binary, app } = await sourceWindow();
  const cli = [process.execPath, join(DESKTOP_DIR, "..", "..", "packages", "cli", "src", "bin.ts")];
  const child = spawn(binary, [app, ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, [envVar("DESKTOP_CLI")]: JSON.stringify(cli) },
  });
  child.on("exit", (code) => {
    process.exitCode = code ?? 1;
  });
}

// `pnpm desktop`: the window from source, against the service of this checkout (`pnpm ttasks`).
// It bundles resources/app into apps/desktop/dist/app, unpacks the pinned Electron for this machine
// into apps/desktop/.electron (both git-ignored), and starts it with TTASKS_DESKTOP_CLI naming the
// source command line, so the sign-in runs `pnpm ttasks open --print-url --json`.
//
// It opens a visible window: run it under a virtual display (`xvfb-run pnpm desktop`) wherever a
// person works at the screen and did not ask for one.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { envVar } from "@ttasks/brand";
import { readZip } from "../../packages/service/src/version/archive.ts";
import { appResources, DESKTOP_DIR, ELECTRON_PIN, fetchElectron } from "./build.ts";

const platform = `${process.platform}-${process.arch}`;
if (platform !== "linux-x64" && platform !== "linux-arm64" && platform !== "win32-x64") {
  throw new Error(`pnpm desktop has no pinned Electron for ${platform}`);
}
const electronDir = join(DESKTOP_DIR, ".electron", `${ELECTRON_PIN.version}-${platform}`);
const binary = join(electronDir, process.platform === "win32" ? "electron.exe" : "electron");
if (!existsSync(binary)) {
  const zip = await fetchElectron(platform, join(DESKTOP_DIR, ".electron"));
  for (const entry of readZip(zip)) {
    if (entry.type !== "file") continue;
    const to = join(electronDir, ...entry.path.split("/"));
    mkdirSync(dirname(to), { recursive: true });
    const exec = ["electron", "chrome-sandbox", "chrome_crashpad_handler"].includes(entry.path);
    writeFileSync(to, entry.data, { mode: exec ? 0o755 : 0o644 });
  }
}
const appDir = join(DESKTOP_DIR, "dist", "app");
rmSync(appDir, { recursive: true, force: true });
for (const [path, data] of await appResources({ version: "0.0.0", build: "source" })) {
  mkdirSync(dirname(join(appDir, path)), { recursive: true });
  writeFileSync(join(appDir, path), data);
}
const cli = [process.execPath, join(DESKTOP_DIR, "..", "..", "packages", "cli", "src", "bin.ts")];
const child = spawn(binary, [appDir, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, [envVar("DESKTOP_CLI")]: JSON.stringify(cli) },
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});

// `pnpm desktop-smoke-mac <dist>`: the macOS app of a built darwin-arm64 archive, unpacked as the
// updater unpacks a release: its entries checked by the updater's rule, written with their modes,
// the frameworks' links made from manifest.json, and the folder checked against it. Then the app's
// signature passes codesign's strictest check (`--verify --deep --strict`), and the window started
// as `ttasks open` starts one says `ready` through the pipe, a second start is `handed` to it, and a
// start with --ttasks-quit closes it. No service runs: the window shows its status page.
// It opens a window, so it runs in GitHub Actions on macOS, or where a person asks with --here.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { MAC_BINARY } from "../../apps/desktop/build.ts";
import { QUIT_ARG } from "../../apps/desktop/src/rules.ts";
import { startWindow } from "../../packages/cli/src/window.ts";
import type { Io } from "../../packages/cli/src/io.ts";
import { checkEntries, readTarGz } from "../../packages/service/src/version/archive.ts";
import {
  checkVersionFolder,
  placeLinks,
  readVersionManifest,
} from "../../packages/service/src/version/folder.ts";
import { unpack } from "../../packages/service/src/version/update.ts";

const here = process.argv.includes("--here");
if (process.platform !== "darwin" || (process.env["GITHUB_ACTIONS"] !== "true" && !here)) {
  throw new Error("the macOS window smoke opens a window: GitHub Actions on macOS, or --here");
}

const dist = resolve(process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "");
const archive = readdirSync(dist).find((name) => /^ttasks-.+-darwin-arm64\.tar\.gz$/.test(name));
if (archive === undefined) throw new Error(`no darwin-arm64 archive in ${dist}`);

const work = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-mac-smoke-")));
const folder = join(work, "version");
const app = join(folder, "app", ...MAC_BINARY.split("/"));
const env: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value;
// The window's profile and the sign-in it tries stay in the smoke's own folder.
env["TTASKS_HOME"] = join(work, "home");
const io = { env, platform: process.platform } as unknown as Io;

const failures: string[] = [];
function check(what: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok" : "FAILED"}: ${what}`);
  if (detail !== "") console.log(detail);
  if (!ok) failures.push(what);
}

const running = (): boolean =>
  spawnSync("pgrep", ["-f", app], { encoding: "utf8" }).stdout.trim() !== "";

try {
  const entries = readTarGz(readFileSync(join(dist, archive)));
  const refused = checkEntries(entries, false);
  check(
    "the archive's entries pass the updater's rule: no link in it",
    refused.length === 0,
    refused.join("\n"),
  );
  unpack(entries, folder, process.platform);
  placeLinks(folder, readVersionManifest(folder));
  const problems = checkVersionFolder(folder);
  check(
    "the unpacked folder with its links matches manifest.json",
    problems.length === 0,
    problems.join("\n"),
  );
  const verified = spawnSync(
    "codesign",
    ["--verify", "--deep", "--strict", join(folder, "app", MAC_BINARY.split("/")[0] ?? "")],
    { encoding: "utf8" },
  );
  check(
    "the unpacked app's signature passes codesign --verify --deep --strict",
    verified.status === 0,
    verified.stderr.trim(),
  );

  const first = await startWindow(app, [], io);
  check(
    "the unpacked window says ready through the pipe",
    first.kind === "shown",
    JSON.stringify(first),
  );
  const second = await startWindow(app, [], io);
  check(
    "a second start is handed to the first window",
    second.kind === "handed",
    JSON.stringify(second),
  );
  const quit = await startWindow(app, [QUIT_ARG], io);
  let gone = false;
  for (let i = 0; i < 60 && !gone; i += 1) {
    gone = !running();
    if (!gone) await new Promise((r) => setTimeout(r, 250));
  }
  check(
    "a start with --ttasks-quit closes the window",
    quit.kind === "handed" && gone,
    JSON.stringify(quit),
  );
} finally {
  if (running()) spawnSync("pkill", ["-9", "-f", app]);
  rmSync(work, { recursive: true, force: true });
}
process.exitCode = failures.length > 0 ? 1 : 0;

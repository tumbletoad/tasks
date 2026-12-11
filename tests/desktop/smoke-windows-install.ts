// `pnpm windows-install-smoke <dist>`: the per-user Windows install of a test-signed build, a
// rehearsal's or a release's signed files on a GitHub Windows runner (a throwaway machine, so its
// own profile, Start menu and registry are used), read back, and taken away again:
//   1. The daily install, with neither -Root nor TTASKS_HOME. A build's or a rehearsal's folder
//      holds the test bootstrap: then the line a person pastes, `irm <address> | iex`, in the stock
//      Windows PowerShell, against the folder served over HTTP here. A release's own bootstrap names
//      only TTasks's own address, which serves nothing while the release is a draft, so for a
//      release's folder its installer runs with -Source, the second way.
//   2. Read back: the program and the command, the Start menu shortcut's target, arguments, icon
//      and AppUserModelID (Shell.Application, as Explorer reads it), the one PATH entry and the
//      Settings > Apps entry from the registry. The installed window says ready and takes a second
//      start, as after `ttasks open`.
//   3. The uninstall's own steps (packages/service/src/version/uninstall.ts), as `ttasks uninstall`
//      runs them: a command of the program that still runs is named and ended, and another
//      program's that runs from the command's folder is not; the entries this install added
//      go, but the PATH entry stays while another program's file is in the command's folder, and
//      goes once it is not; the program's files go. `ttasks uninstall` itself cannot run here: its
//      service step refuses an elevated token, and this runner's account has no other (a
//      scheduled task at run level Limited still gets the High label). A terminal is not what it
//      lacks: in a hidden PowerShell console it has one. Its order and words are
//      packages/cli/test/uninstall.test.ts; on Windows the real command is run by hand.
//   4. What stays: a space, a backup, a file of someone else's in the command's folder, and a
//      version folder with a file saved in it, that file and all.
// The runner's account is elevated, so the service refuses to run: nothing here starts it, and
// sign-in is not part of this.
import "../../packages/bridge/src/safe-exit.ts";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import type { Io } from "../../packages/cli/src/io.ts";
import { startWindow } from "../../packages/cli/src/window.ts";
import { LOG_FILE } from "../../packages/service/src/hub/log.ts";
import { hostFacts, resolveLayout } from "../../packages/service/src/hub/paths.ts";
import { APPS_KEY } from "../../packages/service/src/install/windows-entries.ts";
import {
  applyUninstall,
  endRunning,
  planUninstall,
  removeOwnWindowsEntries,
  runningElsewhere,
} from "../../packages/service/src/version/uninstall.ts";

if (process.platform !== "win32" || process.env["GITHUB_ACTIONS"] !== "true") {
  throw new Error(
    "the Windows install smoke writes the Start menu, PATH and the registry: GitHub Actions on Windows only",
  );
}

const dist = resolve(process.argv[2] ?? "");
const failures: string[] = [];
function check(what: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok" : "FAILED"}: ${what}`);
  if (detail !== "") console.log(detail);
  if (!ok) failures.push(what);
}

// Every wait has a deadline of its own, far above what it takes in a passing run (the install
// about 35 s, every other wait a few seconds) and well under the job's 30 minutes. One that runs
// out ends the smoke there, saying which wait it was and what it saw last.
const INSTALL_MS = 8 * 60_000;
const WAIT_MS = 60_000;
/** startWindow gives up by itself after WINDOW_WAIT_MS (60 s). */
const WINDOW_MS = 90_000;

/** The installer's own output so far, for a wait that runs out after it. */
let installerSaid = "";

function lastLines(text: string, count: number): string {
  return text.trim() === "" ? "(nothing)" : text.trimEnd().split(/\r?\n/).slice(-count).join("\n");
}

/** The programs of the install, and the shells this smoke starts. */
const OURS = /^"((?:ttasks[^"]*|node|powershell|runas|cmd)\.exe)","(\d+)"/i;

/**
 * Ends the smoke at a wait that ran out: which wait, what it said last, the install's processes
 * by name, the last lines of the installer's output and of the service's log. Then `pid`'s tree
 * is ended.
 */
function stuck(wait: string, ms: number, said: string, pid?: number): never {
  console.log(`FAILED: ${wait} did not end within ${String(ms / 1000)} s`);
  console.log(`What it said last:\n${lastLines(said, 30)}`);
  const listed = spawnSync("tasklist", ["/fo", "csv", "/nh"], {
    encoding: "utf8",
    timeout: 20_000,
  });
  const processes = listed.stdout
    .split(/\r?\n/)
    .map((line) => OURS.exec(line))
    .filter((found) => found !== null)
    .map((found) => `${found[1] ?? ""} ${found[2] ?? ""}`);
  console.log(
    `The install's processes and this smoke's shells, by name and ID:\n${processes.join("\n") || `(none${listed.error === undefined ? "" : `: tasklist gave no answer, ${listed.error.message}`})`}`,
  );
  console.log(`The installer's last lines:\n${lastLines(installerSaid, 30)}`);
  const log = join(layout.logs, LOG_FILE);
  console.log(
    `The service's log (${log}), last lines:\n${existsSync(log) ? lastLines(readFileSync(log, "utf8"), 20) : "(none)"}`,
  );
  if (pid !== undefined) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", timeout: 20_000 });
  }
  process.exit(1);
}

/** `work`, or the smoke's end at `wait` when it takes longer than `ms`. */
async function within<T>(wait: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>(() => {
    timer = setTimeout(() => stuck(wait, ms, ""), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

interface RunOptions {
  readonly env?: Record<string, string>;
  readonly verbatim?: boolean;
  /** Each piece of output as it comes, with all said so far. */
  readonly live?: (said: string) => void;
  /** An extra that fails nothing: when late it is ended, and the smoke goes on. */
  readonly extra?: boolean;
}

/**
 * Runs `file args` without blocking this process, which may be serving the release, until it ends
 * and its output closes, or the smoke's end at `wait` after `ms`.
 */
function run(
  wait: string,
  ms: number,
  file: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<{ status: number | null; said: string }> {
  return new Promise((done) => {
    const child = spawn(file, args, {
      env: { ...env, ...options.env },
      windowsHide: true,
      windowsVerbatimArguments: options.verbatim === true,
    });
    let said = "";
    const heard = (chunk: string) => {
      said += chunk;
      options.live?.(said);
    };
    child.stdout.setEncoding("utf8").on("data", heard);
    child.stderr.setEncoding("utf8").on("data", heard);
    const timer = setTimeout(() => {
      if (options.extra !== true) stuck(wait, ms, said, child.pid);
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        timeout: 20_000,
      });
      done({ status: null, said: `${said}(${wait}: no answer within ${String(ms / 1000)} s)` });
    }, ms);
    child.once("close", (status) => {
      clearTimeout(timer);
      done({ status, said });
    });
  });
}

/** PowerShell's answer, the script's lines given through the environment. */
async function powershell(
  wait: string,
  script: string,
  extra: Record<string, string> = {},
): Promise<string> {
  const ran = await run(
    `PowerShell: ${wait}`,
    WAIT_MS,
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { env: extra },
  );
  return ran.said.trim();
}

/** Ends every process running from the install's root or its command folder, by its path. */
async function endProgram(): Promise<void> {
  const pids = await powershell(
    "the processes of the install",
    "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and ($_.ExecutablePath.StartsWith($env:TTASKS_ROOT + [char]92, [StringComparison]::OrdinalIgnoreCase) -or $_.ExecutablePath.StartsWith($env:TTASKS_BIN + [char]92, [StringComparison]::OrdinalIgnoreCase)) } | ForEach-Object { $_.ProcessId }",
    { TTASKS_ROOT: layout.root, TTASKS_BIN: bin },
  );
  for (const pid of pids.split(/\r?\n/).filter((line) => /^\d+$/.test(line))) {
    await run(`taskkill of process ${pid}`, WAIT_MS, "taskkill", ["/PID", pid, "/T", "/F"]);
  }
}

const env: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) {
  if (value !== undefined && name !== "TTASKS_HOME") env[name] = value;
}
const layout = resolveLayout(hostFacts(env, "win32"));
const bin = join(layout.bin);
// A build's or a rehearsal's test installer, or a release's own.
const installer = readdirSync(dist).find((name) => /^install-.+\.ps1$/.test(name));
if (installer === undefined) throw new Error(`no installer in ${dist}`);
const testLine = existsSync(join(dist, "install-test.ps1"));

/** The folder's files over HTTP, any address ending in a file's name. */
async function serveFolder(): Promise<{ origin: string; close: () => void }> {
  const server = createServer((req, res) => {
    const name = (req.url ?? "").split("/").pop() ?? "";
    if (!/^[0-9A-Za-z.+-]+$/.test(name) || !existsSync(join(dist, name))) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.end(readFileSync(join(dist, name)));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => server.close(),
  };
}

const live = (said: string) => {
  installerSaid = said;
};

// 1. The daily install. A first install ends with the window open; on this elevated runner the
// service does not run, so it opens nothing, and says nothing of it either.
let said: string;
if (testLine) {
  const served = await serveFolder();
  try {
    const pasted = await run(
      "the pasted line: its downloads and the installer",
      INSTALL_MS,
      "powershell.exe",
      ["-NoProfile", "-Command", `irm ${served.origin}/install-test.ps1 | iex`],
      { env: { TTASKS_TEST_RELEASES: served.origin }, live },
    );
    said = pasted.said;
    check("the pasted line makes this account's daily install", pasted.status === 0, pasted.said);
  } finally {
    served.close();
  }
} else {
  const installed = await run(
    "the installer",
    INSTALL_MS,
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dist, installer), "-Source", dist],
    { live },
  );
  said = installed.said;
  check("the installer makes this account's daily install", installed.status === 0, installed.said);
}
check(
  "a window that cannot open after the install is not reported as a failure",
  !/^error [a-z_]+:/m.test(said),
  said,
);
// Whatever the install left running goes, so the checks below start the window themselves.
await endProgram();

// 2. Read back.
check("the program is in .local\\share\\ttasks", existsSync(join(layout.root, "current")));
check(
  "the command is in .local\\bin",
  existsSync(join(bin, "ttasks.exe")) && existsSync(join(bin, "ttasksw.exe")),
);
const shortcut = await powershell(
  "the Start menu shortcut",
  "$dir = [Environment]::GetFolderPath('Programs'); $lnk = Join-Path $dir 'TTasks.lnk'; if (Test-Path -LiteralPath $lnk) { $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk); $id = (New-Object -ComObject Shell.Application).Namespace($dir).ParseName('TTasks.lnk').ExtendedProperty('System.AppUserModel.ID'); '{0}|{1}|{2}|{3}' -f $s.TargetPath, $s.Arguments, $s.IconLocation, $id } else { 'missing' }",
);
const [target = "", args = "", icon = "", appId = ""] = shortcut.split("|");
const supervisor = join(bin, "ttasksw.exe");
check(
  "the Start menu shortcut runs the stable ttasksw.exe",
  target.toLowerCase() === supervisor.toLowerCase(),
  shortcut,
);
check("with the argument open", args === "open", shortcut);
check(
  "showing that launcher's icon",
  icon.toLowerCase() === `${supervisor.toLowerCase()},0`,
  shortcut,
);
check("with the window's identity", appId === "com.tumbletoad.ttasks", shortcut);
const path = await powershell(
  "the PATH entries",
  "(Get-Item -LiteralPath 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
);
const entries = path
  .split(";")
  .filter((entry) => entry.toLowerCase().replace(/\\+$/, "") === bin.toLowerCase());
check("PATH holds the command's folder once", entries.length === 1, path);
const apps = await powershell(
  "the Apps entry",
  "$k = Get-Item -LiteralPath $env:TTASKS_APPS; '{0}|{1}' -f $k.GetValue('DisplayName'), $k.GetValue('UninstallString')",
  { TTASKS_APPS: `HKCU:\\${APPS_KEY.slice("HKCU\\".length)}` },
);
check(
  "Settings > Apps names TTasks and its quoted uninstall command",
  apps === `TTasks|"${join(bin, "ttasks.exe")}" uninstall --from-settings`,
  apps,
);

// The launcher path as a person starts it, without elevation: `runas /trustlevel:0x20000` runs
// `ttasks.exe open` with a standard user's token, which the service accepts. It has no pipe, so
// cmd writes what open says to a file. Twice: the window says ready, then a second start is handed
// to it. Reported, not required: a runner may refuse the reduced token.
async function openedAsStandardUser(label: string): Promise<string> {
  const out = join(process.env["RUNNER_TEMP"] ?? dist, `open-${label}.txt`);
  const command = `cmd /c ""${join(bin, "ttasks.exe")}" open > "${out}" 2>&1"`;
  const runas = await run(
    `runas for the ${label} open`,
    WAIT_MS,
    "runas",
    ["/trustlevel:0x20000", command],
    { verbatim: true },
  );
  // What runas itself said, so a run that gives no answer shows whether it started anything.
  const said = `runas exit ${String(runas.status)}: ${runas.said.trim() || "(nothing said)"}`;
  const session = await powershell("this job's session", "(Get-Process -Id $PID).SessionId");
  console.log(`${label}: ${said}; this job runs in session ${session}`);
  // A runas that failed started nothing: no answer will come.
  if (runas.status !== 0) return "(runas started nothing)";
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    if (existsSync(out)) {
      const text = readFileSync(out, "utf8");
      if (text.trim() !== "") return text.trim();
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  return "(no answer)";
}
const first = await openedAsStandardUser("first");
const second = await openedAsStandardUser("second");
const proven = first.includes("in its window") && second.includes("in its window");
console.log(
  `${proven ? "ok" : "NOT PROVEN"}: ttasks open as a standard user opens the window, and a second start is handed to it\n${first}\n${second}`,
);
// The installed window, started as `ttasks open` starts it: it says ready, and a second start is
// handed to it. The service refuses this elevated account, so the window shows its status page.
const installedVersion = readdirSync(join(layout.root, "versions")).find(
  (name) => !name.startsWith("."),
);
const installedApp = join(layout.root, "versions", installedVersion ?? "", "app", "ttasks-app.exe");
const windowIo = { env, platform: process.platform } as unknown as Io;
const shown = await within(
  "the installed window's first start",
  WINDOW_MS,
  startWindow(installedApp, [], windowIo),
);
check("the installed window says ready", shown.kind === "shown", JSON.stringify(shown));
// An extra for the owner's eyes, never an assertion: the whole screen with the window, its frame,
// title bar and the taskbar. The service refuses this elevated account, so the page inside is the
// window's status page, not a space. A picture that fails is said and fails nothing.
{
  const pictures = join(process.env["RUNNER_TEMP"] ?? dist, "window-pictures");
  mkdirSync(pictures, { recursive: true });
  await new Promise((done) => setTimeout(done, 3_000));
  const took = await run(
    "the screen's picture",
    WAIT_MS,
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save($env:TTASKS_PICTURE, [System.Drawing.Imaging.ImageFormat]::Png); 'taken'",
    ],
    { env: { TTASKS_PICTURE: join(pictures, "windows-screen.png") }, extra: true },
  );
  const answer = took.said.trim();
  console.log(`picture: ${answer === "taken" ? "taken" : `not taken (${answer})`}`);
}
const handed = await within(
  "the installed window's second start",
  WINDOW_MS,
  startWindow(installedApp, [], windowIo),
);
check("a second start is handed to it", handed.kind === "handed", JSON.stringify(handed));

// What that started ends before the uninstall, as `ttasks service uninstall` and the window's
// quit end them for a person.
await endProgram();

// 4. What is not the install's.
mkdirSync(join(layout.spaces, "mine"), { recursive: true });
writeFileSync(join(layout.spaces, "mine", "space.db"), "tasks");
mkdirSync(layout.backups, { recursive: true });
writeFileSync(join(layout.backups, "backup.db"), "backup");
writeFileSync(join(bin, "other-tool.exe"), "theirs");
const version = readdirSync(join(layout.root, "versions"))[0] ?? "";
const versionFolder = join(layout.root, "versions", version);
writeFileSync(join(versionFolder, "my-notes.txt"), "mine");

// 3. The uninstall's own steps. A command of the program still runs, and another program in the
// command folder: the uninstall names and ends the first, never the second.
const lookAlike = join(bin, "look-alike.exe");
copyFileSync(process.execPath, lookAlike);
const forever = ["-e", "setInterval(() => {}, 1000)"];
const command = spawn(join(versionFolder, "runtime", "node.exe"), forever, { stdio: "ignore" });
const theirs = spawn(lookAlike, forever, { stdio: "ignore" });
const commandEnded = once(command, "exit");
const theirsEnded = once(theirs, "exit");
await Promise.all([once(command, "spawn"), once(theirs, "spawn")]);
const named = await within(
  "the uninstall's look for what runs from the program",
  WAIT_MS,
  runningElsewhere(layout),
);
check(
  "the plan names the command that still runs, and only it",
  named.length === 1 && named[0]?.includes(`process ${String(command.pid)}`) === true,
  named.join("\n"),
);
const running = await within(
  "the uninstall's end of what runs from the program",
  WAIT_MS,
  endRunning(layout, 5_000),
);
check("nothing runs from the program", running.left.length === 0, running.left.join("\n"));
check(
  "the command is ended and named as ended",
  running.ended.some((name) => name.includes(`process ${String(command.pid)}`)),
  running.ended.join("\n"),
);
await within("the command's end", WAIT_MS, commandEnded);
check("another program in the command folder runs on", theirs.exitCode === null);
theirs.kill();
await theirsEnded;
rmSync(lookAlike);
const plan = planUninstall(layout, "win32");
check(
  "the version folder with a file saved in it is kept, and why is named",
  plan.unproven.some((u) => u.path === versionFolder && u.why.includes("my-notes.txt")) &&
    !plan.removals.some((r) => r.path === versionFolder),
  JSON.stringify(plan.unproven),
);
const gone = await within(
  "the uninstall's removal of its entries",
  WAIT_MS,
  removeOwnWindowsEntries(layout, plan.created),
);
const pathThen = await powershell(
  "the PATH entries after the removal",
  "(Get-Item -LiteralPath 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
);
check(
  "the shortcut and the Apps entry are taken back; the PATH entry stays while another program is in its folder",
  gone.removed.length === 2 &&
    gone.kept.length === 1 &&
    gone.kept[0]?.includes("other-tool.exe") === true &&
    pathThen === path,
  JSON.stringify(gone),
);
// The other program leaves the folder: then the entry the install added goes.
// Beside the command's folder, on its drive, so it moves without a copy.
const away = join(bin, "..", "other-tool.exe");
renameSync(join(bin, "other-tool.exe"), away);
const again = await within(
  "the uninstall's removal of the PATH entry",
  WAIT_MS,
  removeOwnWindowsEntries(layout, plan.created),
);
check(
  "then the PATH entry goes",
  again.removed.length === 1 && again.kept.length === 0,
  JSON.stringify(again),
);
renameSync(away, join(bin, "other-tool.exe"));
const done = applyUninstall(plan);
check(
  "the program's files go",
  done.failed.length === 0 && !existsSync(join(layout.root, "current")),
  JSON.stringify(done),
);
check(
  "the version folder with the saved file stays, that file and all",
  readFileSync(join(versionFolder, "my-notes.txt"), "utf8") === "mine" &&
    existsSync(join(versionFolder, "manifest.json")),
);
check("the launchers go", !existsSync(join(bin, "ttasks.exe")) && !existsSync(supervisor));
const shortcutThere = await powershell(
  "the Start menu shortcut after the uninstall",
  "Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'TTasks.lnk')",
);
check("the shortcut is gone", shortcutThere === "False");
const after = await powershell(
  "the PATH entries after the uninstall",
  "(Get-Item -LiteralPath 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
);
check(
  "PATH lost only that entry",
  !after.toLowerCase().includes(bin.toLowerCase()) &&
    after ===
      path
        .split(";")
        .filter((e) => !entries.includes(e))
        .join(";"),
  after,
);
const appsThere = await powershell(
  "the Apps entry after the uninstall",
  "Test-Path -LiteralPath $env:TTASKS_APPS",
  { TTASKS_APPS: `HKCU:\\${APPS_KEY.slice("HKCU\\".length)}` },
);
check("the Apps entry is gone", appsThere === "False");
check("the space stays", readFileSync(join(layout.spaces, "mine", "space.db"), "utf8") === "tasks");
check("the backup stays", readFileSync(join(layout.backups, "backup.db"), "utf8") === "backup");
check(
  "someone else's file in the command's folder stays",
  readFileSync(join(bin, "other-tool.exe"), "utf8") === "theirs",
);
process.exitCode = failures.length > 0 ? 1 : 0;

// `pnpm windows-install-smoke <dist>`: the per-user Windows install of a test-signed build, a
// rehearsal's or a release's signed files on a GitHub Windows runner (a throwaway machine, so its
// own profile, Start menu and registry are used), read back, and taken away again:
//   1. The daily install, with neither -Root nor TTASKS_HOME. A build's or a rehearsal's folder
//      holds the test bootstrap: then the line a person pastes, `irm <address> | iex`, in the stock
//      Windows PowerShell, against the folder served over HTTP here. A release's own bootstrap names
//      only GitHub, so for a release's folder its installer runs with -Source, the second way.
//   2. Read back: the program and the command, the Start menu shortcut's target, arguments, icon
//      and AppUserModelID (Shell.Application, as Explorer reads it), the one PATH entry and the
//      Settings > Apps entry from the registry. The installed window says ready and takes a second
//      start, as after `ttasks open`.
//   3. The uninstall's own steps (packages/service/src/version/uninstall.ts), as `ttasks uninstall`
//      runs them: nothing of the program runs that would stop it; the entries this install added
//      go, but the PATH entry stays while another program's file is in the command's folder, and
//      goes once it is not; the program's files go. `ttasks uninstall` itself needs a person at a
//      terminal, which a runner has not: its order and words are packages/cli/test/uninstall.test.ts.
//   4. What stays: a space, a backup, a file of someone else's in the command's folder, and a
//      version folder with a file saved in it, that file and all.
// The runner's account is elevated, so the service refuses to run: nothing here starts it, and
// sign-in is not part of this.
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import type { Io } from "../../packages/cli/src/io.ts";
import { startWindow } from "../../packages/cli/src/window.ts";
import { hostFacts, resolveLayout } from "../../packages/service/src/hub/paths.ts";
import { APPS_KEY } from "../../packages/service/src/install/windows-entries.ts";
import {
  applyUninstall,
  blockingUninstall,
  planUninstall,
  removeOwnWindowsEntries,
  stillRunning,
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

/** PowerShell's answer, the script's lines given through the environment. */
function powershell(script: string, env: Record<string, string> = {}): string {
  const ran = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return `${ran.stdout}${ran.stderr}`.trim();
}

/** Ends every process running from the install's root or its command folder, by its path. */
function endProgram(): void {
  for (const pid of powershell(
    "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and ($_.ExecutablePath.StartsWith($env:TTASKS_ROOT + [char]92, [StringComparison]::OrdinalIgnoreCase) -or $_.ExecutablePath.StartsWith($env:TTASKS_BIN + [char]92, [StringComparison]::OrdinalIgnoreCase)) } | ForEach-Object { $_.ProcessId }",
    { TTASKS_ROOT: layout.root, TTASKS_BIN: bin },
  )
    .split(/\r?\n/)
    .filter((line) => /^\d+$/.test(line))) {
    spawnSync("taskkill", ["/PID", pid, "/T", "/F"], { stdio: "ignore" });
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
async function serveFolder(): Promise<{ base: string; close: () => void }> {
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
    base: `http://127.0.0.1:${String(port)}/releases/download/test`,
    close: () => server.close(),
  };
}

/** Runs `args` without blocking this process, which may be serving the release. */
function run(file: string, args: readonly string[], extra: Record<string, string> = {}) {
  return new Promise<{ status: number | null; said: string }>((done) => {
    const child = spawn(file, args, { env: { ...env, ...extra }, windowsHide: true });
    let said = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      said += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      said += chunk;
    });
    child.once("close", (status) => {
      done({ status, said });
    });
  });
}

// 1. The daily install.
if (testLine) {
  const served = await serveFolder();
  try {
    const pasted = await run(
      "powershell.exe",
      ["-NoProfile", "-Command", `irm ${served.base}/install-test.ps1 | iex`],
      { TTASKS_TEST_RELEASE: served.base },
    );
    check("the pasted line makes this account's daily install", pasted.status === 0, pasted.said);
  } finally {
    served.close();
  }
} else {
  const installed = await run("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    join(dist, installer),
    "-Source",
    dist,
  ]);
  check("the installer makes this account's daily install", installed.status === 0, installed.said);
}
// What the line opened at its end goes, so the checks below start the window themselves.
endProgram();

// 2. Read back.
check("the program is in .local\\share\\ttasks", existsSync(join(layout.root, "current")));
check(
  "the command is in .local\\bin",
  existsSync(join(bin, "ttasks.exe")) && existsSync(join(bin, "ttasksw.exe")),
);
const shortcut = powershell(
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
const path = powershell(
  "(Get-Item -LiteralPath 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
);
const entries = path
  .split(";")
  .filter((entry) => entry.toLowerCase().replace(/\\+$/, "") === bin.toLowerCase());
check("PATH holds the command's folder once", entries.length === 1, path);
const apps = powershell(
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
  const runas = spawnSync("runas", ["/trustlevel:0x20000", command], {
    encoding: "utf8",
    windowsVerbatimArguments: true,
  });
  // What runas itself said, so a run that gives no answer shows whether it started anything.
  const said = `runas exit ${String(runas.status)}: ${`${runas.stdout}${runas.stderr}`.trim() || "(nothing said)"}`;
  const session = powershell("(Get-Process -Id $PID).SessionId");
  console.log(`${label}: ${said}; this job runs in session ${session}`);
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
const shown = await startWindow(installedApp, [], windowIo);
check("the installed window says ready", shown.kind === "shown", JSON.stringify(shown));
// An extra for the owner's eyes, never an assertion: the whole screen with the window, its frame,
// title bar and the taskbar. The service refuses this elevated account, so the page inside is the
// window's status page, not a space. A picture that fails is said and fails nothing.
{
  const pictures = join(process.env["RUNNER_TEMP"] ?? dist, "window-pictures");
  mkdirSync(pictures, { recursive: true });
  await new Promise((done) => setTimeout(done, 3_000));
  const took = powershell(
    "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save($env:TTASKS_PICTURE, [System.Drawing.Imaging.ImageFormat]::Png); 'taken'",
    { TTASKS_PICTURE: join(pictures, "windows-screen.png") },
  );
  console.log(`picture: ${took === "taken" ? "taken" : `not taken (${took})`}`);
}
const handed = await startWindow(installedApp, [], windowIo);
check("a second start is handed to it", handed.kind === "handed", JSON.stringify(handed));

// What that started ends before the uninstall, as `ttasks service uninstall` and the window's
// quit end them for a person.
endProgram();

// 4. What is not the install's.
mkdirSync(join(layout.spaces, "mine"), { recursive: true });
writeFileSync(join(layout.spaces, "mine", "space.db"), "tasks");
mkdirSync(layout.backups, { recursive: true });
writeFileSync(join(layout.backups, "backup.db"), "backup");
writeFileSync(join(bin, "other-tool.exe"), "theirs");
const version = readdirSync(join(layout.root, "versions"))[0] ?? "";
const versionFolder = join(layout.root, "versions", version);
writeFileSync(join(versionFolder, "my-notes.txt"), "mine");

// 3. The uninstall's own steps.
const blocking = await blockingUninstall(layout);
check(
  "nothing of the program runs that would stop the uninstall",
  blocking.length === 0,
  blocking.join("\n"),
);
const running = await stillRunning(layout, 5_000);
check("nothing runs from the program", running.length === 0, running.join("\n"));
const plan = planUninstall(layout, "win32");
check(
  "the version folder with a file saved in it is kept, and why is named",
  plan.unproven.some((u) => u.path === versionFolder && u.why.includes("my-notes.txt")) &&
    !plan.removals.some((r) => r.path === versionFolder),
  JSON.stringify(plan.unproven),
);
const gone = await removeOwnWindowsEntries(layout, plan.created);
check(
  "the shortcut and the Apps entry are taken back; the PATH entry stays while another program is in its folder",
  gone.removed.length === 2 &&
    gone.kept.length === 1 &&
    gone.kept[0]?.includes("other-tool.exe") === true &&
    powershell(
      "(Get-Item -LiteralPath 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
    ) === path,
  JSON.stringify(gone),
);
// The other program leaves the folder: then the entry the install added goes.
// Beside the command's folder, on its drive, so it moves without a copy.
const away = join(bin, "..", "other-tool.exe");
renameSync(join(bin, "other-tool.exe"), away);
const again = await removeOwnWindowsEntries(layout, plan.created);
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
check(
  "the shortcut is gone",
  powershell(
    "Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'TTasks.lnk')",
  ) === "False",
);
const after = powershell(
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
check(
  "the Apps entry is gone",
  powershell("Test-Path -LiteralPath $env:TTASKS_APPS", {
    TTASKS_APPS: `HKCU:\\${APPS_KEY.slice("HKCU\\".length)}`,
  }) === "False",
);
check("the space stays", readFileSync(join(layout.spaces, "mine", "space.db"), "utf8") === "tasks");
check("the backup stays", readFileSync(join(layout.backups, "backup.db"), "utf8") === "backup");
check(
  "someone else's file in the command's folder stays",
  readFileSync(join(bin, "other-tool.exe"), "utf8") === "theirs",
);
process.exitCode = failures.length > 0 ? 1 : 0;

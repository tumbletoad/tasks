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
//   3. What the uninstall ends (packages/service/src/version/uninstall.ts): a command of the program
//      that still runs is named and ended, and another program's that runs from the command's
//      folder is not. A look-alike of the person's own is not something the real command can be
//      shown here, so this one step runs alone.
//   4. `ttasks uninstall --delete-settings --yes`, the real command as a person runs it: in a
//      PowerShell console of its own, hidden, with this account's standard token. The runner's own
//      token is elevated, which `ttasks service uninstall` refuses, so the command runs as a
//      scheduled task at run level Limited, as from a normal terminal. The program, the command
//      and the Start menu, PATH and Apps entries go; a space, its backup and this computer's
//      identity stay byte for byte, and once the program's last files went, `state` holds only that
//      identity.
//   5. A new install finds the kept space as the welcome reads the spaces folder, and this computer
//      is still the one the space names as its writer.
//   6. `ttasks uninstall --delete-data --yes`, the same way, with a file of someone else's in the
//      command's folder and a file saved in the version folder: the data folder and the backups
//      folder go; the PATH entry stays while that file is there; both files stay.
// The runner's account is elevated, so the service refuses to run: nothing here starts it, and
// sign-in is not part of this.
import "../../packages/bridge/src/safe-exit.ts";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join, relative, resolve } from "node:path";
import type { Io } from "../../packages/cli/src/io.ts";
import { startWindow } from "../../packages/cli/src/window.ts";
import { LOG_FILE } from "../../packages/service/src/hub/log.ts";
import { loadOrCreateMachine, readMachine } from "../../packages/service/src/hub/machine.ts";
import { hostFacts, resolveLayout } from "../../packages/service/src/hub/paths.ts";
import { standardSpace } from "../../packages/service/src/hub/standard-space.ts";
import { APPS_KEY } from "../../packages/service/src/install/windows-entries.ts";
import { endRunning, runningElsewhere } from "../../packages/service/src/version/uninstall.ts";
import { createSpace } from "../../packages/storage/src/index.ts";
import { checkedDriver } from "../../packages/testkit/src/mira.ts";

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
      { env: { TTASKS_TEST_RELEASE: served.origin }, live },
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

// 3. What the uninstall ends. A command of the program still runs, and another program in the
// command folder: the uninstall names and ends the first, never the second.
const version = readdirSync(join(layout.root, "versions"))[0] ?? "";
const lookAlike = join(bin, "look-alike.exe");
copyFileSync(process.execPath, lookAlike);
const forever = ["-e", "setInterval(() => {}, 1000)"];
const command = spawn(join(layout.root, "versions", version, "runtime", "node.exe"), forever, {
  stdio: "ignore",
});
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

/** Every file and folder under `root`, a file by its bytes' hash: what "byte for byte" compares. */
function tree(root: string): string {
  const seen: string[] = [];
  const walk = (path: string) => {
    const name = relative(root, path) || ".";
    if (lstatSync(path).isDirectory()) {
      seen.push(`${name}/`);
      for (const entry of readdirSync(path).sort()) walk(join(path, entry));
    } else seen.push(`${name} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`);
  };
  walk(root);
  return seen.join("\n");
}

const readPath = () =>
  powershell(
    "the PATH entries",
    "(Get-Item -LiteralPath 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
  );
const shortcutThere = async () =>
  (await powershell(
    "the Start menu shortcut",
    "Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'TTasks.lnk')",
  )) === "True";
const appsThere = async () =>
  (await powershell("the Apps entry", "Test-Path -LiteralPath $env:TTASKS_APPS", {
    TTASKS_APPS: `HKCU:\\${APPS_KEY.slice("HKCU\\".length)}`,
  })) === "True";

/** Waits for `done`, or ends the smoke at `wait` with what `seen` says then. */
async function until(wait: string, ms: number, done: () => boolean, seen: () => string) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) stuck(wait, ms, seen());
    await new Promise((next) => setTimeout(next, 500));
  }
}

/** The uninstall's own run, its helper included, stays well under this. */
const PERSON_MS = 3 * 60_000;

/**
 * `ttasks <args>` as a person runs it: in a PowerShell console of its own, hidden, with this
 * account's standard token, its output written to files while the console stays its input. A
 * scheduled task at run level Limited gives that token: the runner's own is elevated, and `runas
 * /trustlevel` is refused here. Its exit code, what it said, and the token's mandatory label.
 */
async function asPerson(label: string, args: readonly string[]) {
  const dir = join(process.env["RUNNER_TEMP"] ?? dist, `person-${label}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;
  const at = (name: string) => quoted(join(dir, name));
  const script = join(dir, "run.ps1");
  writeFileSync(
    script,
    [
      `(whoami /groups /fo csv /nh | Select-String 'S-1-16-').Line | Set-Content -LiteralPath ${at("token.txt")}`,
      `$p = Start-Process -FilePath ${quoted(join(bin, "ttasks.exe"))} -ArgumentList ${args.map(quoted).join(",")} -NoNewWindow -PassThru -RedirectStandardOutput ${at("out.txt")} -RedirectStandardError ${at("err.txt")}`,
      "$null = $p.Handle",
      "$p.WaitForExit()",
      `Set-Content -LiteralPath ${at("code.tmp")} -Value $p.ExitCode`,
      `Move-Item -LiteralPath ${at("code.tmp")} -Destination ${at("code.txt")}`,
    ].join("\r\n"),
  );
  const task = `TTasks smoke ${label}`;
  const said = () =>
    ["out.txt", "err.txt"]
      .map((name) => join(dir, name))
      .filter((file) => existsSync(file))
      .map((file) => readFileSync(file, "utf8"))
      .join("");
  const started = await powershell(
    `the task that runs ttasks ${args.join(" ")}`,
    "$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $env:TTASKS_SCRIPT + '\"'); $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited; Register-ScheduledTask -TaskName $env:TTASKS_TASK -Action $action -Principal $principal -Force | Out-Null; Start-ScheduledTask -TaskName $env:TTASKS_TASK; 'started'",
    { TTASKS_SCRIPT: script, TTASKS_TASK: task },
  );
  check(`ttasks ${args.join(" ")} is started as a scheduled task`, started === "started", started);
  try {
    await until(
      `ttasks ${args.join(" ")}`,
      PERSON_MS,
      () => existsSync(join(dir, "code.txt")),
      () => {
        const token = join(dir, "token.txt");
        return `${said()}\ntoken: ${existsSync(token) ? readFileSync(token, "utf8") : "(not read yet)"}`;
      },
    );
  } finally {
    await powershell(
      "the task's removal",
      "Unregister-ScheduledTask -TaskName $env:TTASKS_TASK -Confirm:$false",
      {
        TTASKS_TASK: task,
      },
    );
  }
  const code = Number(readFileSync(join(dir, "code.txt"), "utf8").trim());
  const token = readFileSync(join(dir, "token.txt"), "utf8").trim();
  console.log(
    `ttasks ${args.join(" ")} exited ${String(code)}, with the token ${token}, and said:\n${said()}`,
  );
  // S-1-16-8192 is the mandatory label of a standard token, as in a normal terminal.
  check(`ttasks ${args.join(" ")} ran with a standard token`, token.includes("S-1-16-8192"), token);
  return { code, said: said() };
}

// 4. `ttasks uninstall --delete-settings`. The space is made as on the service's first start,
// which makes this computer's identity; the service refuses this elevated runner, so it is made
// here.
const { machine } = loadOrCreateMachine(layout.state, "win32");
const identityFile = join(layout.state, "machine.json");
mkdirSync(layout.spaces, { recursive: true });
const mine = join(layout.spaces, "mine");
const made = createSpace(await checkedDriver(), mine, {
  name: "Mine",
  ownerLabel: "Fixture",
  machineId: machine.id,
});
const spaceId = made.space.spaceId;
mkdirSync(join(layout.backups, spaceId), { recursive: true });
writeFileSync(join(layout.backups, spaceId, "backup-1.db"), "backup");
const kept = { space: tree(mine), backups: tree(layout.backups), identity: tree(identityFile) };
const settings = await asPerson("delete-settings", ["uninstall", "--yes", "--delete-settings"]);
check("ttasks uninstall --delete-settings ends with 0", settings.code === 0, settings.said);
check(
  "it says the program is uninstalled and its settings are deleted",
  settings.said.includes("program is uninstalled, and its settings are deleted."),
);
check("the launchers go", !existsSync(join(bin, "ttasks.exe")) && !existsSync(supervisor));
check("the shortcut is gone", !(await shortcutThere()));
const pathAfter = await readPath();
check(
  "PATH lost only that entry",
  !pathAfter.toLowerCase().includes(bin.toLowerCase()) &&
    pathAfter ===
      path
        .split(";")
        .filter((e) => !entries.includes(e))
        .join(";"),
  pathAfter,
);
check("the Apps entry is gone", !(await appsThere()));
check(
  "the space, its backup and this computer's identity are byte for byte what they were",
  tree(mine) === kept.space &&
    tree(layout.backups) === kept.backups &&
    tree(identityFile) === kept.identity,
);
// The program's last files, moved aside while the command ran, go once it ended.
await until(
  "the program's last files to go after --delete-settings",
  WAIT_MS,
  () => !existsSync(layout.root) && readdirSync(layout.state).join() === "machine.json",
  () =>
    `the program's folder is ${existsSync(layout.root) ? "there" : "gone"}; state holds ${readdirSync(layout.state).join(", ")}`,
);
check("the program goes, and state holds only this computer's identity", true);

// 5. A new install finds the kept space, and is still the computer the space names as its writer.
const reinstalled = await run(
  "the new install",
  INSTALL_MS,
  "powershell.exe",
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dist, installer), "-Source", dist],
  { live },
);
check("a new install after --delete-settings", reinstalled.status === 0, reinstalled.said);
await endProgram();
const found = standardSpace(mine, "mine");
check(
  "it finds the kept space in its spaces folder, by its ID and name",
  found?.id === spaceId && found.name === "Mine",
  JSON.stringify(found),
);
check(
  "and this computer is still the one the space names as its writer",
  readMachine(layout.state, "win32")?.id === machine.id,
);

// 6. `ttasks uninstall --delete-data`, with a file of someone else's in the command's folder and a
// file saved in the version folder.
writeFileSync(join(bin, "other-tool.exe"), "theirs");
const versionFolder = join(
  layout.root,
  "versions",
  readdirSync(join(layout.root, "versions"))[0] ?? "",
);
writeFileSync(join(versionFolder, "my-notes.txt"), "mine");
const pathBefore = await readPath();
const data = await asPerson("delete-data", ["uninstall", "--yes", "--delete-data"]);
check("ttasks uninstall --delete-data ends with 0", data.code === 0, data.said);
check(
  "it says the program is uninstalled and the data is deleted",
  data.said.includes("program is uninstalled, and your data is deleted."),
);
check(
  "it names the PATH entry it keeps for the other program",
  data.said.includes("other-tool.exe"),
);
check(
  "it names the version folder it keeps for the saved file",
  data.said.includes("my-notes.txt"),
);
await until(
  "the data folder and the backups folder to go after --delete-data",
  WAIT_MS,
  () => !existsSync(layout.data) && !existsSync(layout.backups),
  () =>
    `the data folder is ${existsSync(layout.data) ? `there, holding ${readdirSync(layout.data).join(", ")}` : "gone"}; the backups folder is ${existsSync(layout.backups) ? "there" : "gone"}`,
);
check("the data folder and the backups folder go", true);
check("the launchers go", !existsSync(join(bin, "ttasks.exe")) && !existsSync(supervisor));
check("the shortcut is gone", !(await shortcutThere()));
check("the Apps entry is gone", !(await appsThere()));
check(
  "the PATH entry stays while another program's file is in its folder",
  (await readPath()) === pathBefore && pathBefore.toLowerCase().includes(bin.toLowerCase()),
);
check(
  "someone else's file in the command's folder stays",
  readFileSync(join(bin, "other-tool.exe"), "utf8") === "theirs",
);
check(
  "the version folder with the saved file stays, that file and all",
  readFileSync(join(versionFolder, "my-notes.txt"), "utf8") === "mine" &&
    existsSync(join(versionFolder, "manifest.json")),
);
process.exitCode = failures.length > 0 ? 1 : 0;

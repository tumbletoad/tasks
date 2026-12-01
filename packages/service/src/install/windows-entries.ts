// The per-user Windows install's three entries outside its own folders, which `ttasks install
// --finish` writes for the daily install of a build with the window, and `ttasks uninstall` takes
// back:
//   - the Start menu shortcut `TTasks.lnk`: it runs the stable `ttasksw.exe open` (no console),
//     shows the icon that launcher carries, and has the window's AppUserModelID, so it owns the
//     taskbar pin and a pin never points into a version folder an update retires. The window's own
//     executable writes it (apps/desktop: Node cannot write an AppUserModelID);
//   - one entry on this user's PATH for the command's folder, added once: the value keeps its type
//     (REG_EXPAND_SZ stays expandable) and every other entry as it is written;
//   - Settings > Apps: a key under this user's Uninstall key with the product's name, its
//     publisher and icon, and a quoted, absolute `ttasks.exe uninstall`, which opens its own
//     console from Settings.
// Each is the install's by its fixed place and exact content: the uninstall takes back the
// shortcut at its name, the PATH entry naming this command folder, and the Apps key whose
// uninstall command is this install's.
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { win32 } from "node:path";
import { PRODUCT_ID, PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import { ENVIRONMENT_KEY, regText, type Registry, type RegType } from "./registry.ts";
import type { Runner } from "./process.ts";

/** Where the entries go: this user's Start menu folder and registry keys. Tests pass their own. */
export interface WindowsPlaces {
  /** This user's Start menu Programs folder, as Windows' known folder names it. */
  readonly startMenu: string;
  readonly environmentKey: string;
  readonly appsKey: string;
}

export const APPS_KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${PRODUCT_ID}`;

/**
 * This user's places. The Start menu folder is asked of Windows (the known folder "Programs"),
 * which also follows a profile an administrator redirected.
 */
export async function windowsPlaces(run: Runner): Promise<WindowsPlaces> {
  const asked = await run("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath('Programs')",
  ]);
  const startMenu = asked.stdout.trim();
  if (asked.code !== 0 || !win32.isAbsolute(startMenu)) {
    throw new Error("Windows did not name this user's Start menu folder");
  }
  return { startMenu, environmentKey: ENVIRONMENT_KEY, appsKey: APPS_KEY };
}

export const shortcutPath = (places: WindowsPlaces): string =>
  win32.join(places.startMenu, `${PRODUCT_NAME}.lnk`);

/** One PATH entry as Windows compares it: no trailing separator, any case, variables expanded. */
function pathKey(entry: string, env: Readonly<Record<string, string | undefined>>): string {
  const expanded = entry.replace(/%([^%]+)%/g, (whole, name: string) => {
    const found = Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase());
    return found?.[1] ?? whole;
  });
  return expanded
    .trim()
    .replace(/[\\/]+$/, "")
    .toLowerCase();
}

/** PATH with `entry` at its end, or undefined when it holds it already. */
export function withPathEntry(
  current: string | undefined,
  entry: string,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const entries = (current ?? "").split(";");
  if (entries.some((e) => e !== "" && pathKey(e, env) === pathKey(entry, env))) return undefined;
  const kept = current === undefined || current === "" ? "" : current.replace(/;+$/, "");
  return kept === "" ? entry : `${kept};${entry}`;
}

/** PATH without `entry` (each time it is there), or undefined when it does not hold it. */
export function withoutPathEntry(
  current: string | undefined,
  entry: string,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  if (current === undefined) return undefined;
  const entries = current.split(";");
  const kept = entries.filter((e) => e === "" || pathKey(e, env) !== pathKey(entry, env));
  return kept.length === entries.length ? undefined : kept.join(";").replace(/^;+|;+$/g, "");
}

export interface WindowsEntryOptions {
  readonly places: WindowsPlaces;
  /** The command's folder: `ttasks.exe` and `ttasksw.exe`, the stable launchers. */
  readonly bin: string;
  /** The install root, for Settings > Apps. */
  readonly root: string;
  readonly registry: Registry;
  readonly run: Runner;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Writes the shortcut: the window's executable (`--ttasks-shortcut`). Tests stand in. */
  readonly writeShortcut: (shortcut: ShortcutToWrite) => Promise<void>;
}

/** The shortcut as the window's executable writes it (apps/desktop rules.ts ShortcutAsked). */
export interface ShortcutToWrite {
  readonly path: string;
  readonly target: string;
  readonly args: string;
  readonly icon: string;
}

const launchers = (bin: string) => ({
  command: win32.join(bin, `${PRODUCT_ID}.exe`),
  window: win32.join(bin, `${PRODUCT_ID}w.exe`),
});

/** The uninstall command Settings > Apps runs: quoted, absolute, with its own console. */
export const uninstallCommand = (bin: string): string => `"${launchers(bin).command}" uninstall`;

/** Settings > Apps' values, by name, with their types. */
function appsValues(o: Pick<WindowsEntryOptions, "bin" | "root">): [string, RegType, string][] {
  const { command, window } = launchers(o.bin);
  return [
    ["DisplayName", "REG_SZ", PRODUCT_NAME],
    ["Publisher", "REG_SZ", PUBLISHER],
    ["DisplayIcon", "REG_SZ", `${window},0`],
    ["InstallLocation", "REG_SZ", o.root],
    ["UninstallString", "REG_SZ", `"${command}" uninstall`],
    ["NoModify", "REG_DWORD", "1"],
    ["NoRepair", "REG_DWORD", "1"],
  ];
}

/**
 * Tells Explorer and what it starts that this user's environment changed, so a terminal opened
 * from now on finds the command: .NET's own setter broadcasts WM_SETTINGCHANGE. Best effort.
 */
async function announceEnvironment(run: Runner): Promise<void> {
  await run("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "[Environment]::SetEnvironmentVariable('TTASKS_ENVIRONMENT_CHANGED', $null, 'User')",
  ]).catch(() => undefined);
}

/** This user's PATH value, its text and type, or undefined when there is none. */
async function readPath(
  o: Pick<WindowsEntryOptions, "registry" | "places">,
): Promise<{ text: string; type: RegType } | undefined> {
  const value = (await o.registry.values(o.places.environmentKey))?.get("path");
  if (value === undefined) return undefined;
  const text = regText(value);
  return text === undefined
    ? undefined
    : { text, type: value.kind === "REG_SZ" ? "REG_SZ" : "REG_EXPAND_SZ" };
}

/** Writes the three entries; returns what each did, for the installer's words. */
export async function placeWindowsEntries(o: WindowsEntryOptions): Promise<string[]> {
  const done: string[] = [];
  const { window } = launchers(o.bin);
  const shortcut = shortcutPath(o.places);
  await o.writeShortcut({ path: shortcut, target: window, args: "open", icon: window });
  done.push(shortcut);
  const path = await readPath(o);
  const next = withPathEntry(path?.text, o.bin, o.env);
  if (next !== undefined) {
    await o.registry.setValue(o.places.environmentKey, "Path", path?.type ?? "REG_EXPAND_SZ", next);
    await announceEnvironment(o.run);
    done.push(`PATH: ${o.bin}`);
  }
  for (const [name, type, data] of appsValues(o)) {
    await o.registry.setValue(o.places.appsKey, name, type, data);
  }
  done.push(o.places.appsKey);
  return done;
}

/** Takes the three entries back where they are the install's; returns what went. */
export async function removeWindowsEntries(
  o: Omit<WindowsEntryOptions, "writeShortcut">,
): Promise<string[]> {
  const done: string[] = [];
  const shortcut = shortcutPath(o.places);
  if (existsSync(shortcut)) {
    rmSync(shortcut, { force: true });
    done.push(shortcut);
  }
  const path = await readPath(o);
  const next = withoutPathEntry(path?.text, o.bin, o.env);
  if (path !== undefined && next !== undefined) {
    if (next === "") await o.registry.remove(o.places.environmentKey, "Path");
    else await o.registry.setValue(o.places.environmentKey, "Path", path.type, next);
    await announceEnvironment(o.run);
    done.push(`PATH: ${o.bin}`);
  }
  const apps = await o.registry.values(o.places.appsKey);
  if (apps?.get("uninstallstring")?.data === uninstallCommand(o.bin)) {
    for (const [name] of appsValues(o)) {
      if (apps.has(name.toLowerCase())) await o.registry.remove(o.places.appsKey, name);
    }
    await o.registry.removeEmptyKey(o.places.appsKey);
    done.push(o.places.appsKey);
  }
  return done;
}

/**
 * The real shortcut writer: the version's window executable, started only to write it
 * (`--ttasks-shortcut`, apps/desktop rules.ts), which exits 0 once it is written.
 */
export function appWritesShortcut(app: string): (shortcut: ShortcutToWrite) => Promise<void> {
  return (shortcut) =>
    new Promise((resolve, reject) => {
      const arg = `--${PRODUCT_ID}-shortcut=${Buffer.from(JSON.stringify(shortcut), "utf8").toString("base64url")}`;
      const child = spawn(app, [arg], { stdio: "ignore", windowsHide: true });
      const timer = setTimeout(() => {
        child.kill();
      }, 60_000);
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`the shortcut was not written (exit ${String(code)})`));
      });
    });
}

/**
 * The processes running from one of `folders` (the install's root and its command folder): the
 * window, the supervisor, the service, a launcher. `except` leaves out the uninstall's own process
 * and its launcher. The folders reach PowerShell through the environment, never its command line.
 */
export async function runningFrom(
  folders: readonly string[],
  except: readonly number[],
  run: Runner,
): Promise<{ pid: number; path: string }[]> {
  const asked = await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; $folders = $env:TTASKS_FOLDERS -split [char]10; Get-CimInstance Win32_Process | Where-Object { $p = $_.ExecutablePath; $p -and @($folders | Where-Object { $p.StartsWith($_ + [char]92, [StringComparison]::OrdinalIgnoreCase) }).Count -gt 0 } | ForEach-Object { '{0}|{1}' -f $_.ProcessId, $_.ExecutablePath }",
    ],
    { env: { TTASKS_FOLDERS: folders.join("\n") } },
  );
  if (asked.code !== 0) throw new Error("Windows did not list the running programs");
  return asked.stdout
    .split(/\r?\n/)
    .map((line) => {
      const at = line.indexOf("|");
      return { pid: Number(line.slice(0, at)), path: line.slice(at + 1) };
    })
    .filter((p) => Number.isSafeInteger(p.pid) && p.pid > 0 && !except.includes(p.pid));
}

/**
 * Removes `holding` once the processes `pids` ended: a hidden PowerShell of its own, detached, so
 * it outlives the uninstall whose own files are in that folder.
 */
export function removeWhenEnded(holding: string, pids: readonly number[]): void {
  const child = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-Command",
      "foreach ($id in ($env:TTASKS_WAIT_PIDS -split ',')) { try { Wait-Process -Id ([int]$id) -Timeout 600 -ErrorAction Stop } catch {} }; Remove-Item -LiteralPath $env:TTASKS_HOLDING -Recurse -Force -ErrorAction SilentlyContinue",
    ],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env, TTASKS_WAIT_PIDS: pids.join(","), TTASKS_HOLDING: holding },
    },
  );
  child.unref();
}

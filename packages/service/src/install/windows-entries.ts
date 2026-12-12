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
//     publisher and icon, and a quoted, absolute `ttasks.exe uninstall --from-settings`, which
//     opens its own console from Settings.
// The install record's `created` list says which of them this install added (WINDOWS_CREATED),
// and keeps saying so across a reinstall. The uninstall takes back only those: a PATH entry that
// was there before (`.local\bin` is shared with other tools) stays, and so does one while another
// program's files are in the folder; a separate (TTASKS_HOME) install adds none, so removes none.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createFile } from "@ttasks/files";
import { win32 } from "node:path";
import { PRODUCT_ID, PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import {
  ENVIRONMENT_KEY,
  regText,
  type Registry,
  type RegType,
  type RegValue,
} from "./registry.ts";
import { TOOL_TIMEOUT_MS, type Runner } from "./process.ts";

/** Where the entries go: this user's Start menu folder and registry keys. Tests pass their own. */
export interface WindowsPlaces {
  /** This user's Start menu Programs folder, as Windows' known folder names it. */
  readonly startMenu: string;
  readonly environmentKey: string;
  readonly appsKey: string;
}

/** The `created` entries of the install record for the entries this install added. */
export const WINDOWS_CREATED = {
  startMenu: "windows:start-menu",
  path: "windows:path",
  apps: "windows:apps",
} as const;

/** One of the account entries an install adds, by its record in install.json. */
export type WindowsEntry = (typeof WINDOWS_CREATED)[keyof typeof WINDOWS_CREATED];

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

/**
 * The uninstall command Settings > Apps runs: quoted, absolute, with its own console. Settings
 * has asked already, so it does not ask again, and its window stays until the person closes it.
 */
export const uninstallCommand = (bin: string): string =>
  `"${launchers(bin).command}" uninstall --from-settings`;

/** Settings > Apps' values, by name, with their types. */
function appsValues(o: Pick<WindowsEntryOptions, "bin" | "root">): [string, RegType, string][] {
  const { window } = launchers(o.bin);
  return [
    ["DisplayName", "REG_SZ", PRODUCT_NAME],
    ["Publisher", "REG_SZ", PUBLISHER],
    ["DisplayIcon", "REG_SZ", `${window},0`],
    ["InstallLocation", "REG_SZ", o.root],
    ["UninstallString", "REG_SZ", uninstallCommand(o.bin)],
    ["NoModify", "REG_DWORD", "1"],
    ["NoRepair", "REG_DWORD", "1"],
  ];
}

/**
 * Tells Explorer and what it starts that this user's environment changed, so a terminal opened
 * from now on finds the command: WM_SETTINGCHANGE "Environment", broadcast directly. Best effort.
 */
async function announceEnvironment(run: Runner): Promise<void> {
  await run("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `$t = Add-Type -Name Broadcast -Namespace ${PRODUCT_NAME} -PassThru -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);'; $r = [UIntPtr]::Zero; [void]$t::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$r)`,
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

/** A value as `setValue` writes it back, or undefined for a type it does not write. */
function asWritten(value: RegValue): [RegType, string] | undefined {
  if (value.kind === "REG_DWORD") return ["REG_DWORD", String(Number.parseInt(value.data, 16))];
  const text = regText(value);
  if (text === undefined) return undefined;
  return [value.kind === "REG_SZ" ? "REG_SZ" : "REG_EXPAND_SZ", text];
}

/** What `placeWindowsEntries` did: the record's `created` entries, and how to put back each. */
export interface PlacedEntries {
  readonly created: readonly string[];
  /** Puts back, in reverse order, what this run changed, and only that; returns what could not. */
  readonly undo: () => Promise<string[]>;
}

/**
 * Writes the three entries. Each one's state before is kept first, so a failure, here or later in
 * the install, puts back exactly what this run changed: a reinstall that fails leaves the entries
 * of the install that worked.
 */
export async function placeWindowsEntries(o: WindowsEntryOptions): Promise<PlacedEntries> {
  const created: string[] = [];
  const steps: { what: string; run: () => Promise<void> }[] = [];
  const undo = async (): Promise<string[]> => {
    const left: string[] = [];
    for (const step of steps.splice(0).reverse()) {
      try {
        await step.run();
      } catch (error) {
        left.push(`${step.what}: ${(error as Error).message || "an error"}`);
      }
    }
    return left;
  };
  try {
    const { window } = launchers(o.bin);
    const shortcut = shortcutPath(o.places);
    const before = existsSync(shortcut) ? readFileSync(shortcut) : undefined;
    steps.push({
      what: shortcut,
      run: () => {
        rmSync(shortcut, { force: true });
        if (before !== undefined) writeBytes(shortcut, before);
        return Promise.resolve();
      },
    });
    await o.writeShortcut({ path: shortcut, target: window, args: "open", icon: window });
    created.push(WINDOWS_CREATED.startMenu);

    const path = await readPath(o);
    const next = withPathEntry(path?.text, o.bin, o.env);
    if (next !== undefined) {
      steps.push({
        what: `PATH: ${o.bin}`,
        run: async () => {
          if (path !== undefined) {
            await o.registry.setValue(o.places.environmentKey, "Path", path.type, path.text);
          } else if ((await readPath(o)) !== undefined) {
            await o.registry.remove(o.places.environmentKey, "Path");
          }
          await announceEnvironment(o.run);
        },
      });
      await o.registry.setValue(
        o.places.environmentKey,
        "Path",
        path?.type ?? "REG_EXPAND_SZ",
        next,
      );
      await announceEnvironment(o.run);
      created.push(WINDOWS_CREATED.path);
    }

    const apps = await o.registry.values(o.places.appsKey);
    steps.push({
      what: o.places.appsKey,
      run: async () => {
        const now = await o.registry.values(o.places.appsKey);
        for (const [name] of appsValues(o)) {
          const had = apps?.get(name.toLowerCase());
          const written = had === undefined ? undefined : asWritten(had);
          if (written !== undefined) await o.registry.setValue(o.places.appsKey, name, ...written);
          else if (now?.has(name.toLowerCase()) === true) {
            await o.registry.remove(o.places.appsKey, name);
          }
        }
        if (apps === undefined) await o.registry.removeEmptyKey(o.places.appsKey);
      },
    });
    for (const [name, type, data] of appsValues(o)) {
      await o.registry.setValue(o.places.appsKey, name, type, data);
    }
    created.push(WINDOWS_CREATED.apps);
  } catch (error) {
    await undo();
    throw error;
  }
  return { created, undo };
}

/** A file put back as it was, made with its mode whatever the umask. */
function writeBytes(path: string, bytes: Uint8Array): void {
  const fd = createFile(path, 0o644);
  try {
    writeFileSync(fd, bytes);
  } finally {
    closeSync(fd);
  }
}

/** The stable launchers in the command's folder, and their copies renamed aside. */
const OWN_IN_BIN = new RegExp(`^${PRODUCT_ID}w?\\.exe(?:\\.old-\\d+)?$`, "i");

/**
 * Takes back the entries this install added (`created`, from its record), where they are still
 * the install's; returns what went, and what stays with why.
 */
export async function removeWindowsEntries(
  o: Omit<WindowsEntryOptions, "writeShortcut"> & { readonly created: ReadonlySet<string> },
): Promise<{ removed: WindowsEntry[]; kept: string[]; failed: WindowsEntry[] }> {
  const removed: WindowsEntry[] = [];
  const kept: string[] = [];
  const failed: WindowsEntry[] = [];
  // Each entry on its own: one that cannot be taken back leaves the others to go.
  const each = async (entry: WindowsEntry, take: () => Promise<boolean>) => {
    if (!o.created.has(entry)) return;
    try {
      if (await take()) removed.push(entry);
    } catch {
      failed.push(entry);
    }
  };
  await each(WINDOWS_CREATED.startMenu, () => {
    const shortcut = shortcutPath(o.places);
    if (!existsSync(shortcut)) return Promise.resolve(false);
    rmSync(shortcut, { force: true });
    return Promise.resolve(true);
  });
  await each(WINDOWS_CREATED.path, async () => {
    const path = await readPath(o);
    const next = withoutPathEntry(path?.text, o.bin, o.env);
    if (path === undefined || next === undefined) return false;
    const others = existsSync(o.bin) ? readdirSync(o.bin).filter((n) => !OWN_IN_BIN.test(n)) : [];
    if (others.length > 0) {
      kept.push(
        `the PATH entry ${o.bin}: other programs are in that folder (${others.join(", ")})`,
      );
      return false;
    }
    if (next === "") await o.registry.remove(o.places.environmentKey, "Path");
    else await o.registry.setValue(o.places.environmentKey, "Path", path.type, next);
    await announceEnvironment(o.run);
    return true;
  });
  await each(WINDOWS_CREATED.apps, async () => {
    const apps = await o.registry.values(o.places.appsKey);
    if (apps?.get("uninstallstring")?.data !== uninstallCommand(o.bin)) return false;
    for (const [name] of appsValues(o)) {
      if (apps.has(name.toLowerCase())) await o.registry.remove(o.places.appsKey, name);
    }
    await o.registry.removeEmptyKey(o.places.appsKey);
    return true;
  });
  return { removed, kept, failed };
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

/** A running process: its ID, its parent's, and its executable ("" when Windows does not say). */
export interface Running {
  readonly pid: number;
  readonly ppid: number;
  readonly path: string;
}

/** Every running process: what to end is chosen from it in code (version/uninstall.ts). */
export async function processList(run: Runner, timeoutMs = TOOL_TIMEOUT_MS): Promise<Running[]> {
  const asked = await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { '{0}|{1}|{2}' -f $_.ProcessId, $_.ParentProcessId, $_.ExecutablePath }",
    ],
    { timeoutMs },
  );
  if (asked.code !== 0) throw new Error("Windows did not list the running programs");
  return asked.stdout
    .split(/\r?\n/)
    .map((line) => {
      const [pid = "", ppid = "", ...path] = line.split("|");
      return { pid: Number(pid), ppid: Number(ppid), path: path.join("|") };
    })
    .filter((p) => Number.isSafeInteger(p.pid) && p.pid > 0);
}

/** What the hidden helper runs: it waits, removes the holding folder, then each emptied folder. */
const REMOVE_WHEN_ENDED =
  "foreach ($id in ($env:TTASKS_WAIT_PIDS -split ',')) { try { Wait-Process -Id ([int]$id) -ErrorAction Stop } catch {} }; Remove-Item -LiteralPath $env:TTASKS_HOLDING -Recurse -Force -ErrorAction SilentlyContinue; foreach ($dir in ($env:TTASKS_EMPTIED -split [char]10)) { if ($dir -ne '' -and (Test-Path -LiteralPath $dir) -and -not (Get-ChildItem -LiteralPath $dir -Force)) { Remove-Item -LiteralPath $dir -Force -ErrorAction SilentlyContinue } }";

/**
 * Removes `holding` once the processes `pids` ended, however long they run, then each of `emptied`,
 * in order, only when nothing is in it. A hidden PowerShell with a console of its own does it, so
 * it outlives the uninstall whose own files are in that folder. A first PowerShell starts it and
 * ends: one that Node starts ends with Node, and one that Node starts detached has no console,
 * without which Windows PowerShell runs nothing.
 */
export function removeWhenEnded(
  holding: string,
  pids: readonly number[],
  emptied: readonly string[] = [],
): void {
  spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Start-Process -FilePath powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-Command','"${REMOVE_WHEN_ENDED.replaceAll("'", "''")}"'`,
    ],
    {
      stdio: "ignore",
      windowsHide: true,
      timeout: 30_000,
      env: {
        ...process.env,
        TTASKS_WAIT_PIDS: pids.join(","),
        TTASKS_HOLDING: holding,
        TTASKS_EMPTIED: emptied.join("\n"),
      },
    },
  );
}

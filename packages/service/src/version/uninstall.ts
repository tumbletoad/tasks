// `ttasks uninstall`'s files (Linux): what an install placed, named before anything goes, and
// removed. The CLI (packages/cli/src/uninstall.ts) first takes back the agent apps' entries, closes
// the window and uninstalls the service; then this removes, of the program, only what is provably
// the install's, by the proofs retirement uses (retire.ts):
//   - nothing at all unless the install is `owned`: install.json names this root and this state's
//     install ID, `versions` is a plain folder, current reads, no update was cut off;
//   - in `versions/`, each proven version folder: a folder, not a link, named a release version,
//     whose manifest.json names it and lists every file in it, unchanged (checkVersionFolder).
//     Anything else stays and is named with why: a file a person saved beside the program, what
//     an interrupted install or update left there; and so does `versions/` then;
//   - `current`, the stable command while it is still the install's link, and the launcher entry
//     while it is still exactly the text the install wrote (install/desktop.ts);
//   - of the folders install.json records as created, only the root, the command's folder and the
//     applications folder, each only when empty;
//   - install.json last, and only when everything else went: after a removal that failed it stays
//     as a record, and what is left is named for the person to remove by hand.
// On Windows the account's entries go only where the install record says this install added
// them (install/windows-entries.ts). It never touches the data folder or the backups.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join, win32 } from "node:path";
import { CLI_NAME, PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { desktopEntryPath, isOwnDesktopEntry } from "../install/desktop.ts";
import { system32 } from "../hub/identity.ts";
import { runProcess, TOOL_TIMEOUT_MS } from "../install/process.ts";
import { RegExe } from "../install/registry.ts";
import {
  processList,
  removeWhenEnded,
  removeWindowsEntries,
  windowsPlaces,
  WINDOWS_CREATED,
  type Running,
  type WindowsEntry,
} from "../install/windows-entries.ts";
import type { Layout } from "../hub/paths.ts";
import { checkVersionFolder, commandFolder, sha256File } from "./folder.ts";
import { isVersionFolder, owned } from "./retire.ts";
import { createdPath, INSTALL_FILE, InstallError, stablePlan, strings } from "./switch.ts";

/**
 * One removal: a file or link, a version folder (checked against its manifest again as it goes),
 * or a folder only when empty.
 */
interface Removal {
  readonly path: string;
  readonly kind: "file" | "version" | "empty-folder";
}

export interface UninstallPlan {
  readonly root: string;
  /** The stable command, which the person ran. */
  readonly command: string;
  /** The command's folder, which other programs may share. */
  readonly bin: string;
  /** Linux: the launcher entry in the person's apps, when it is still the install's. */
  readonly desktopEntry: string | undefined;
  readonly removals: readonly Removal[];
  /** What is in `versions/` and is no proven version folder: it stays, and is named with why. */
  readonly unproven: readonly { readonly path: string; readonly why: string }[];
  /** The install record's `created` list: on Windows, which account entries this install added. */
  readonly created: ReadonlySet<string>;
  /** Windows: the account entries this install added, which its uninstall takes back. */
  readonly windowsEntries: {
    readonly startMenu: boolean;
    readonly path: boolean;
    readonly apps: boolean;
  };
  /** install.json: removed last, and only when every removal went. */
  readonly receipt: string;
  /** What stays: the data folder and the backups. */
  readonly kept: readonly string[];
}

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

/** Whether `path` is a plain file with exactly the bytes of the version's launcher `copyOf`. */
function isOwnCopy(path: string, copyOf: string): boolean {
  try {
    if (!lstatSync(path).isFile() || !lstatSync(copyOf).isFile()) return false;
    return sha256File(path) === sha256File(copyOf);
  } catch {
    return false;
  }
}

/**
 * What the uninstall of this account's install removes. Throws InstallError when no installer
 * installed TTasks here, or when the install is not provably this one; then nothing is removed.
 */
export function planUninstall(layout: Layout, platform: NodeJS.Platform): UninstallPlan {
  const root = layout.root;
  if (!existsSync(join(layout.state, INSTALL_FILE))) {
    throw new InstallError(
      `${PRODUCT_NAME} is not installed here by its installer, so there is nothing to uninstall.`,
      3,
    );
  }
  const install = owned({ root, state: layout.state, platform });
  if (install === undefined) {
    throw new InstallError(
      `This install's record, its versions folder or its current version is not what an install leaves (or an update was cut off), so nothing was removed. Run ${CLI_NAME} doctor.`,
      4,
    );
  }
  const created = new Set(strings(install.record["created"]));
  // On Windows the stable launchers are copies of the current version's, which is a folder; on
  // Linux and macOS a link through `current`.
  const plan = stablePlan(
    root,
    platform === "win32" ? join(install.versions, install.current) : join(root, "current"),
    platform,
  );
  const command = plan[0]?.path ?? "";
  const removals: Removal[] = [];
  const desktopEntry = isOwnDesktopEntry(root, command) ? desktopEntryPath(root) : undefined;
  if (desktopEntry !== undefined) removals.push({ path: desktopEntry, kind: "file" });
  for (const step of plan) {
    if (step.link !== undefined && isLink(step.path) && readlinkSync(step.path) === step.link) {
      removals.push({ path: step.path, kind: "file" });
    } else if (step.copyOf !== undefined && isOwnCopy(step.path, step.copyOf)) {
      removals.push({ path: step.path, kind: "file" });
    }
  }
  removals.push({ path: join(root, "current"), kind: "file" });
  const unproven: { path: string; why: string }[] = [];
  for (const name of readdirSync(install.versions).sort()) {
    const path = join(install.versions, name);
    if (!isVersionFolder(install.versions, name)) {
      unproven.push({ path, why: "it is not a version folder an install leaves" });
      continue;
    }
    const problems = checkVersionFolder(path);
    if (problems.length === 0) removals.push({ path, kind: "version" });
    else {
      const shown = problems.slice(0, 3).join("; ");
      const more = problems.length > 3 ? ` and ${String(problems.length - 3)} more` : "";
      unproven.push({ path, why: `${shown}${more}` });
    }
  }
  removals.push({ path: install.versions, kind: "empty-folder" });
  if (created.has("home.marker")) removals.push({ path: join(root, "home.marker"), kind: "file" });
  // The folders the install can make for this home, when it recorded that it made them.
  const destinations = [commandFolder(root), dirname(desktopEntryPath(root))];
  for (const path of destinations) {
    if ([...created].some((entry) => createdPath(root, entry) === path)) {
      removals.push({ path, kind: "empty-folder" });
    }
  }
  if (created.has(".")) removals.push({ path: root, kind: "empty-folder" });
  return {
    root,
    command,
    bin: commandFolder(root),
    desktopEntry,
    removals,
    unproven,
    created,
    windowsEntries: {
      startMenu: created.has(WINDOWS_CREATED.startMenu),
      path: created.has(WINDOWS_CREATED.path),
      apps: created.has(WINDOWS_CREATED.apps),
    },
    receipt: join(layout.state, INSTALL_FILE),
    kept: [layout.data, layout.backups],
  };
}

/** The codes Windows gives for a file a running program holds: it can be renamed, not deleted. */
const IN_USE = new Set(["EBUSY", "EPERM", "EACCES"]);

/**
 * Removes `path` (a file, or a folder with all it holds). With `holding`, a file still in use (the
 * running uninstall's own node.exe and launcher on Windows) is moved into that folder instead, on
 * the same drive, where a process that waits for them removes it once they ended; the moved paths
 * are added to `aside`.
 */
function removeOrSetAside(path: string, holding: string | undefined, aside: string[]): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });
    return;
  } catch (error) {
    if (holding === undefined || !IN_USE.has((error as NodeJS.ErrnoException).code ?? "")) {
      throw error;
    }
  }
  if (lstatSync(path).isDirectory()) {
    for (const name of readdirSync(path)) removeOrSetAside(join(path, name), holding, aside);
    rmdirSync(path);
    return;
  }
  mkdirSync(holding, { recursive: true });
  renameSync(path, join(holding, `${String(aside.length)}-${basename(path)}`));
  aside.push(path);
}

/** A removal that failed: its path, and the code the OS gave. */
export interface Failed {
  readonly path: string;
  readonly code: string | undefined;
}

/**
 * Removes what the plan names, in its order, then install.json when nothing failed. Returns what
 * went, the folders that stay because they hold something the install did not place, each path
 * that could not go, and the files in use that went to `holding` (Windows). A folder that holds
 * only what could not go is neither: that is named once, as failed.
 */
export function applyUninstall(
  plan: UninstallPlan,
  holding?: string,
): {
  removed: string[];
  kept: string[];
  failed: Failed[];
  aside: string[];
} {
  const removed: string[] = [];
  const kept: string[] = [];
  const failed: Failed[] = [];
  const aside: string[] = [];
  const stays = new Set<string>();
  const remove = (removal: Removal) => {
    try {
      if (removal.kind === "empty-folder") {
        if (!existsSync(removal.path)) return;
        const names = readdirSync(removal.path);
        if (names.length > 0) {
          if (names.every((name) => stays.has(join(removal.path, name)))) stays.add(removal.path);
          else kept.push(removal.path);
          return;
        }
        rmdirSync(removal.path);
      } else if (removal.kind === "version" && checkVersionFolder(removal.path).length > 0) {
        // A file saved in it since the plan was shown: it stays, as an unproven folder does.
        kept.push(removal.path);
        return;
      } else {
        if (!existsSync(removal.path) && !isLink(removal.path)) return;
        removeOrSetAside(removal.path, holding, aside);
      }
      removed.push(removal.path);
    } catch (error) {
      failed.push({ path: removal.path, code: (error as NodeJS.ErrnoException).code });
      stays.add(removal.path);
    }
  };
  for (const removal of plan.removals) remove(removal);
  if (failed.length === 0) remove({ path: plan.receipt, kind: "file" });
  return { removed, kept, failed, aside };
}

/** Windows: the Start menu entry, PATH entry and Apps entry this install added, taken back. */
export async function removeOwnWindowsEntries(
  layout: Layout,
  created: ReadonlySet<string>,
): Promise<{ removed: WindowsEntry[]; kept: string[]; failed: WindowsEntry[] }> {
  const folder = system32();
  if (folder === undefined) throw new InstallError("Windows' System32 folder was not found.", 1);
  return removeWindowsEntries({
    places: await windowsPlaces(runProcess),
    registry: new RegExe({
      regExe: win32.join(folder, "reg.exe"),
      scratch: layout.tmp,
      run: runProcess,
    }),
    run: runProcess,
    env: process.env,
    bin: commandFolder(layout.root),
    root: layout.root,
    created,
  });
}

/** Where the uninstall reads the running processes and ends one; the tests give a stand-in. */
export interface ProcessTable {
  /** Every running process, given at most `timeoutMs` to answer. */
  readonly list: (timeoutMs: number) => Promise<Running[]>;
  readonly kill: (pid: number) => void;
  /** The uninstall's own process and its launcher. */
  readonly self: readonly number[];
}

export const PROCESSES: ProcessTable = {
  list: (timeoutMs) => processList(runProcess, timeoutMs),
  kill: (pid) => {
    try {
      process.kill(pid);
    } catch {
      // Ended already, or an elevated one this account cannot end: its files are moved aside.
    }
  },
  self: [process.pid, process.ppid],
};

/**
 * The program's processes, the only ones an uninstall ends: an executable in one of this install's
 * version folders, or exactly one of its two stable launchers in its command folder `bin`. Not
 * anything else below the root, which a separate install shares with its data. Never a process by
 * its name, so another program in the shared command folder is never one; and never the uninstall
 * itself or a process it runs under, whose end would cut it short.
 */
export function programProcesses(
  all: readonly Running[],
  root: string,
  bin: string,
  self: readonly number[],
): Running[] {
  const launchers = [`${PRODUCT_ID}.exe`, `${PRODUCT_ID}w.exe`].map((exe) =>
    win32.join(bin, exe).toLowerCase(),
  );
  const below = `${win32.join(root, "versions")}\\`.toLowerCase();
  const byPid = new Map(all.map((p) => [p.pid, p]));
  const spared = new Set<number>();
  for (const start of self) {
    for (let pid: number | undefined = start; pid !== undefined && !spared.has(pid);) {
      spared.add(pid);
      pid = byPid.get(pid)?.ppid;
    }
  }
  return all.filter((p) => {
    const path = p.path.toLowerCase();
    return !spared.has(p.pid) && (path.startsWith(below) || launchers.includes(path));
  });
}

/**
 * Of the program's processes, those the uninstall did not ask to end: anything but the window and
 * the supervisor (`ttasksw.exe`) with what it started, such as a command in another terminal or an
 * agent app's TTasks tools.
 */
function notAsked(found: readonly Running[], bin: string): Running[] {
  const supervisor = win32.join(bin, `${PRODUCT_ID}w.exe`).toLowerCase();
  const window = `\\app\\${PRODUCT_ID}-app.exe`;
  const byPid = new Map(found.map((p) => [p.pid, p]));
  const asked = (p: Running, depth = 0): boolean => {
    const path = p.path.toLowerCase();
    if (path === supervisor || path.endsWith(window)) return true;
    const parent = byPid.get(p.ppid);
    return parent !== undefined && depth < 16 && asked(parent, depth + 1);
  };
  return found.filter((p) => !asked(p));
}

/**
 * Windows, for the plan: what runs from the program that the uninstall ends without asking, each
 * command named once by its first process and what started it. Nothing when the list fails.
 */
export async function runningElsewhere(
  layout: Layout,
  table: ProcessTable = PROCESSES,
): Promise<string[]> {
  let all: Running[];
  try {
    all = await table.list(TOOL_TIMEOUT_MS);
  } catch {
    return [];
  }
  const bin = commandFolder(layout.root);
  return named(notAsked(programProcesses(all, layout.root, bin, table.self), bin), all);
}

/** Each command once, by its first process, with what started it: `ttasks.exe (process 7, started by pwsh.exe)`. */
function named(found: readonly Running[], all: readonly Running[]): string[] {
  const ids = new Set(found.map((p) => p.pid));
  const byPid = new Map(all.map((p) => [p.pid, p]));
  return found
    .filter((p) => !ids.has(p.ppid))
    .map((p) => {
      const parent = byPid.get(p.ppid)?.path ?? "";
      const by = parent === "" ? "" : `, started by ${win32.basename(parent)}`;
      return `${win32.basename(p.path)} (process ${String(p.pid)}${by})`;
    });
}

/**
 * Windows, once the window was asked to close and the service stopped: ends what still runs of
 * the program. What nobody asked to end goes at once, also one started meanwhile; the window and
 * the supervisor get `waitMs` to end on their own first. It returns at most a moment after
 * `waitMs` and 5 s more, also when Windows is slow to list the processes; one list gets at most
 * `listMs`, so that one that hangs is asked again. Returns what it ended,
 * named: only what a list read after its end no longer shows. And what still ran in the last list
 * read, by ID and named: their files are moved aside, and go once they ended.
 */
export async function endRunning(
  layout: Layout,
  waitMs = 30_000,
  table: ProcessTable = PROCESSES,
  listMs = TOOL_TIMEOUT_MS,
): Promise<{ ended: string[]; left: number[]; running: string[] }> {
  const bin = commandFolder(layout.root);
  const asked = Date.now() + waitMs;
  const last = asked + 5_000;
  const killed = new Map<number, Running>();
  const seen = new Map<number, Running>();
  // The program's processes in the last list that could be read: an unread list proves nothing.
  let left: Running[] | undefined;
  let unread = 0;
  for (;;) {
    const listed = await listWithin(table, Math.min(listMs, last - Date.now()));
    if (listed === undefined) {
      unread += 1;
    } else {
      unread = 0;
      for (const p of listed) seen.set(p.pid, p);
      left = programProcesses(listed, layout.root, bin, table.self);
    }
    if (left?.length === 0 || unread >= 3 || Date.now() >= last) {
      const still = left ?? [];
      const gone = [...killed.values()].filter((p) => !still.some((l) => l.pid === p.pid));
      const all = [...seen.values()];
      return {
        ended: named(gone, all),
        left: still.map((p) => p.pid),
        running: named(still, all),
      };
    }
    if (listed !== undefined && left !== undefined) {
      for (const p of Date.now() >= asked ? left : notAsked(left, bin)) {
        table.kill(p.pid);
        killed.set(p.pid, p);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** The table's list, or undefined when it failed or did not answer within `ms`. */
async function listWithin(table: ProcessTable, ms: number): Promise<Running[] | undefined> {
  if (ms <= 0) return undefined;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
    }, ms);
  });
  try {
    return await Promise.race([table.list(ms), late]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export { removeWhenEnded, type WindowsEntry };
export {
  deleteBookkeeping,
  deleteData,
  planDeletion,
  type Deleted,
  type Deletion,
  type DeletionPlan,
} from "./delete.ts";

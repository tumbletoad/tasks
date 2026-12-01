// `ttasks uninstall`'s files (Linux): what an install placed, named before anything goes, and
// removed. The CLI (packages/cli/src/uninstall.ts) first takes back the agent apps' entries, closes
// the window and uninstalls the service; then this removes, of the program, only what is provably
// the install's, by the proofs retirement uses (retire.ts):
//   - nothing at all unless the install is `owned`: install.json names this root and this state's
//     install ID, `versions` is a plain folder, current reads, no update was cut off;
//   - in `versions/`, each proven version folder (a folder, not a link, named a release version,
//     whose manifest.json is a regular file naming it); anything else stays and is named, what an
//     interrupted install or update left there too, and so does `versions/` then;
//   - `current`, the stable command while it is still the install's link, and the launcher entry
//     while it is still exactly the text the install wrote (install/desktop.ts);
//   - of the folders install.json records as created, only the root, the command's folder and the
//     applications folder, each only when empty;
//   - install.json last, and only when everything else went: after a removal that failed it stays
//     as a record, and what is left is named for the person to remove by hand.
// It never touches the data folder or the backups.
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
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import { desktopEntryPath, isOwnDesktopEntry } from "../install/desktop.ts";
import { system32 } from "../hub/identity.ts";
import { runProcess } from "../install/process.ts";
import { RegExe } from "../install/registry.ts";
import {
  removeWhenEnded,
  removeWindowsEntries,
  runningFrom,
  windowsPlaces,
} from "../install/windows-entries.ts";
import type { Layout } from "../hub/paths.ts";
import { commandFolder, sha256File } from "./folder.ts";
import { isVersionFolder, owned } from "./retire.ts";
import { createdPath, INSTALL_FILE, InstallError, stablePlan, strings } from "./switch.ts";

/** One removal: a file or link, a whole folder of the program's, or a folder only when empty. */
export interface Removal {
  readonly path: string;
  readonly kind: "file" | "tree" | "empty-folder";
}

export interface UninstallPlan {
  readonly root: string;
  /** The stable command, which the person ran. */
  readonly command: string;
  readonly removals: readonly Removal[];
  /** What is in `versions/` and is no proven version folder: it stays, and is named. */
  readonly unproven: readonly string[];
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
  if (isOwnDesktopEntry(root, command))
    removals.push({ path: desktopEntryPath(root), kind: "file" });
  for (const step of plan) {
    if (step.link !== undefined && isLink(step.path) && readlinkSync(step.path) === step.link) {
      removals.push({ path: step.path, kind: "file" });
    } else if (step.copyOf !== undefined && isOwnCopy(step.path, step.copyOf)) {
      removals.push({ path: step.path, kind: "file" });
    }
  }
  removals.push({ path: join(root, "current"), kind: "file" });
  const unproven: string[] = [];
  for (const name of readdirSync(install.versions).sort()) {
    const path = join(install.versions, name);
    if (isVersionFolder(install.versions, name)) removals.push({ path, kind: "tree" });
    else unproven.push(path);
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
    removals,
    unproven,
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

/**
 * Removes what the plan names, in its order, then install.json when nothing failed. Returns what
 * went, the folders that stay because they hold something the install did not place, each path
 * that could not go, with why, and the files in use that went to `holding` (Windows).
 */
export function applyUninstall(
  plan: UninstallPlan,
  holding?: string,
): {
  removed: string[];
  kept: string[];
  failed: string[];
  aside: string[];
} {
  const removed: string[] = [];
  const kept: string[] = [];
  const failed: string[] = [];
  const aside: string[] = [];
  const remove = (removal: Removal) => {
    try {
      if (removal.kind === "empty-folder") {
        if (!existsSync(removal.path)) return;
        if (readdirSync(removal.path).length > 0) {
          kept.push(removal.path);
          return;
        }
        rmdirSync(removal.path);
      } else {
        if (!existsSync(removal.path) && !isLink(removal.path)) return;
        removeOrSetAside(removal.path, holding, aside);
      }
      removed.push(removal.path);
    } catch (error) {
      failed.push(`${removal.path} (${(error as NodeJS.ErrnoException).code ?? "an error"})`);
    }
  };
  for (const removal of plan.removals) remove(removal);
  if (failed.length === 0) remove({ path: plan.receipt, kind: "file" });
  return { removed, kept, failed, aside };
}

/** Windows: this user's Start menu entry, PATH entry and Apps entry, taken back where ours. */
export async function removeOwnWindowsEntries(layout: Layout): Promise<string[]> {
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
  });
}

/**
 * Windows: the paths of the program's processes that still run (the window, the supervisor, the
 * service, a launcher), waiting up to `waitMs` for them to end. The uninstall's own process and
 * its launcher are left out: their files go once they ended (removeWhenEnded).
 */
export async function stillRunning(layout: Layout, waitMs = 30_000): Promise<string[]> {
  const end = Date.now() + waitMs;
  for (;;) {
    const found = await runningFrom(
      [layout.root, commandFolder(layout.root)],
      [process.pid, process.ppid],
      runProcess,
    );
    if (found.length === 0 || Date.now() >= end) return found.map((p) => p.path);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

export { removeWhenEnded };

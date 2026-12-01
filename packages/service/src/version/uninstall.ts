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
import { existsSync, lstatSync, readdirSync, readlinkSync, rmdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import { desktopEntryPath, isOwnDesktopEntry } from "../install/desktop.ts";
import type { Layout } from "../hub/paths.ts";
import { commandFolder } from "./folder.ts";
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
  const plan = stablePlan(root, join(root, "current"), platform);
  const command = plan[0]?.path ?? "";
  const removals: Removal[] = [];
  if (isOwnDesktopEntry(root, command))
    removals.push({ path: desktopEntryPath(root), kind: "file" });
  for (const step of plan) {
    if (step.link !== undefined && isLink(step.path) && readlinkSync(step.path) === step.link) {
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

/**
 * Removes what the plan names, in its order, then install.json when nothing failed. Returns what
 * went, the folders that stay because they hold something the install did not place, and each
 * path that could not go, with why.
 */
export function applyUninstall(plan: UninstallPlan): {
  removed: string[];
  kept: string[];
  failed: string[];
} {
  const removed: string[] = [];
  const kept: string[] = [];
  const failed: string[] = [];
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
        rmSync(removal.path, { recursive: removal.kind === "tree", force: true, maxRetries: 3 });
      }
      removed.push(removal.path);
    } catch (error) {
      failed.push(`${removal.path} (${(error as NodeJS.ErrnoException).code ?? "an error"})`);
    }
  };
  for (const removal of plan.removals) remove(removal);
  if (failed.length === 0) remove({ path: plan.receipt, kind: "file" });
  return { removed, kept, failed };
}

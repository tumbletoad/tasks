// `ttasks uninstall`'s files: what an install placed, named before anything goes, and removed. The
// CLI (packages/cli/src/uninstall.ts) first takes back the agent apps' entries, closes the window and
// uninstalls the service; then this removes, of the program:
//   - the launcher entry, while it is still exactly the text the install wrote (install/desktop.ts),
//   - the stable command, while it is still the install's own (the link to current, or on Windows a
//     launcher install.json records as created),
//   - `current` and every version folder in `versions/` (and what an interrupted install or update
//     left there), then `versions/` itself,
//   - install.json,
//   - the folders install.json records as created (the command folder, the applications folder, the
//     root), each only when nothing else is left in it.
// It never touches the data folder or the backups: the person's spaces, settings and logs stay. A
// file the install did not place stays, and so does any folder that holds one.
import { existsSync, lstatSync, readdirSync, readlinkSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_NAME } from "@ttasks/brand";
import { desktopEntryPath, isOwnDesktopEntry } from "../install/desktop.ts";
import type { Layout } from "../hub/paths.ts";
import { isVersionName } from "./folder.ts";
import {
  createdPath,
  INSTALL_FILE,
  InstallError,
  readInstallRecord,
  recordedPath,
  stablePlan,
  strings,
  VERSIONS,
} from "./switch.ts";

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
 * What the uninstall of this account's install removes, from install.json and what is on disk.
 * Throws InstallError when no installer installed TTasks here.
 */
export function planUninstall(layout: Layout, platform: NodeJS.Platform): UninstallPlan {
  const root = layout.root;
  const record = readInstallRecord(layout.state);
  if (record === undefined || !existsSync(join(root, VERSIONS))) {
    throw new InstallError(
      `${PRODUCT_NAME} is not installed here by its installer, so there is nothing to uninstall.`,
      3,
    );
  }
  const created = new Set(strings(record["created"]));
  const plan = stablePlan(root, join(root, "current"), platform);
  const command = plan[0]?.path ?? "";
  const removals: Removal[] = [];
  if (platform === "linux" && isOwnDesktopEntry(root, command)) {
    removals.push({ path: desktopEntryPath(root), kind: "file" });
  }
  for (const step of plan) {
    const own =
      step.link !== undefined
        ? isLink(step.path) && readlinkSync(step.path) === step.link
        : created.has(recordedPath(root, step.path)) && existsSync(step.path);
    if (own) removals.push({ path: step.path, kind: "file" });
  }
  if (isLink(join(root, "current")) || existsSync(join(root, "current"))) {
    removals.push({ path: join(root, "current"), kind: "file" });
  }
  for (const name of readdirSync(join(root, VERSIONS)).sort()) {
    // A version folder, or what an install or an update left beside them (`.staging-…`).
    if (isVersionName(name) || name.startsWith(".")) {
      removals.push({ path: join(root, VERSIONS, name), kind: "tree" });
    }
  }
  removals.push({ path: join(root, VERSIONS), kind: "empty-folder" });
  if (created.has("home.marker")) removals.push({ path: join(root, "home.marker"), kind: "file" });
  removals.push({ path: join(layout.state, INSTALL_FILE), kind: "file" });
  // The folders the install made, deepest first, each only once empty.
  const folders = [...created]
    .filter(
      (entry) =>
        entry !== "." &&
        entry !== "state" &&
        entry !== VERSIONS &&
        !entry.startsWith(`${VERSIONS}/`),
    )
    .map((entry) => createdPath(root, entry))
    .filter((path) => {
      try {
        return lstatSync(path).isDirectory();
      } catch {
        return false;
      }
    })
    .sort((a, b) => b.length - a.length);
  for (const path of folders) removals.push({ path, kind: "empty-folder" });
  if (created.has(".")) removals.push({ path: root, kind: "empty-folder" });
  return { root, command, removals, kept: [layout.data, layout.backups] };
}

/**
 * Removes what the plan names, in its order. Returns what went, the folders that stay because they
 * hold something the install did not place, and each path that could not go, with why.
 */
export function applyUninstall(plan: UninstallPlan): {
  removed: string[];
  kept: string[];
  failed: string[];
} {
  const removed: string[] = [];
  const kept: string[] = [];
  const failed: string[] = [];
  for (const removal of plan.removals) {
    try {
      if (removal.kind === "empty-folder") {
        if (!existsSync(removal.path)) continue;
        if (readdirSync(removal.path).length > 0) {
          kept.push(removal.path);
          continue;
        }
        rmdirSync(removal.path);
      } else {
        if (!existsSync(removal.path) && !isLink(removal.path)) continue;
        rmSync(removal.path, { recursive: removal.kind === "tree", force: true, maxRetries: 3 });
      }
      removed.push(removal.path);
    } catch (error) {
      failed.push(`${removal.path} (${(error as NodeJS.ErrnoException).code ?? "an error"})`);
    }
  }
  return { removed, kept, failed };
}

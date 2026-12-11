// Reads one backups folder for Settings > Backups, off the main thread: a drive that answers slowly
// or not at all holds back only this worker. Each space's folder in it (`<folder>/<space ID>`) is
// listed as storage lists backups, and nothing is verified. Only codes and the listing cross.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import type { BackupRow, BackupsOfSpace } from "@ttasks/contracts/backups";
import { backupIdentity, isId, listBackups, storeBytes, type ListedBackup } from "@ttasks/storage";
import type { FolderRead } from "./backups.ts";

const sizeOf = (path: string): number => {
  try {
    const stats = lstatSync(path, { throwIfNoEntry: false });
    return stats?.isFile() === true ? stats.size : 0;
  } catch {
    return 0;
  }
};

function rowOf(key: string, space: string, b: ListedBackup): BackupRow {
  return {
    id: `${key}/${space}/${b.name}/${backupIdentity(b)}`,
    name: b.name,
    ...(b.sidecar === undefined ? {} : { kind: b.sidecar.kind }),
    created_at: new Date(b.createdAt).toISOString(),
    state: b.state,
    size: sizeOf(b.file) + sizeOf(b.sidecarFile),
  };
}

function read({ key, path }: { key: string; path: string }): FolderRead {
  let names: string[];
  try {
    names = readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isId(entry.name, "sp"))
      .map((entry) => entry.name);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return code === "ENOENT" || code === "ENOTDIR" ? { state: "away" } : { state: "unreadable" };
  }
  const spaces: BackupsOfSpace[] = [];
  let incomplete = false;
  for (const space of names.sort()) {
    const dir = join(path, space);
    try {
      const listing = listBackups(dir);
      spaces.push({
        space,
        backups: listing.backups
          .map((b) => rowOf(key, space, b))
          .sort((a, b) => b.created_at.localeCompare(a.created_at)),
        files_size: storeBytes(dir),
      });
    } catch {
      // A space's folder that cannot be read holds back only itself, and the read says it is not
      // whole: what it holds is not counted.
      incomplete = true;
    }
  }
  return { state: "read", spaces, ...(incomplete ? { incomplete: true as const } : {}) };
}

parentPort?.postMessage(read(workerData as { key: string; path: string }));

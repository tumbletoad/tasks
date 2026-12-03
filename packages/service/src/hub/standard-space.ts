// What makes a folder in the folder new spaces go to (`<data>/spaces`) a space: a space.json that
// is a regular file and names its space, or a newer build's, whose ID this build cannot read. The
// welcome offers such a folder, and `ttasks uninstall --delete-data` deletes it.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { MANIFEST_FILE, readManifest, type Id, type ManifestRead } from "@ttasks/storage";

export interface StandardSpace {
  /** Undefined for a newer build's space. */
  readonly id: Id<"sp"> | undefined;
  /** From its space.json; `entry`, the folder's own name, when that needs a rebuild or is newer. */
  readonly name: string;
}

/** The space in `folder` (named `entry` in its parent), or undefined when it holds none. */
export function standardSpace(folder: string, entry: string): StandardSpace | undefined {
  // Only a regular file is read: a link could name a space elsewhere, and a pipe would hold the
  // read.
  try {
    if (!lstatSync(join(folder, MANIFEST_FILE)).isFile()) return undefined;
  } catch {
    return undefined;
  }
  let read: ManifestRead;
  try {
    read = readManifest(folder);
  } catch {
    return undefined;
  }
  if (read.state === "newer") return { id: undefined, name: entry };
  // One whose space.json names no space does not open as a space.
  if (read.state !== "present" || read.safety.space_id === undefined) return undefined;
  return { id: read.safety.space_id, name: read.manifest?.name ?? entry };
}

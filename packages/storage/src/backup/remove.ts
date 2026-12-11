// Removing a backup: the clean-up's removals and the ones a person chose go through one function.
//
// A backup goes only while it is still the one that was listed. A complete backup is checked in
// full first: both files are regular files, the sidecar reads as listed, and the data has the
// sidecar's size and SHA-256. An incomplete one (its sidecar or its data missing or not as recorded)
// cannot be checked that way, so only its files that are there go, each a regular file: the caller
// binds it to what was listed (backupIdentity). The sidecar goes first and its removal is synced
// before the data goes: a backup without its sidecar is no longer one, so a crash in between leaves
// a `.db.gz` that lists as `missing_sidecar`, never a sidecar without its data.
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, rmdirSync, rmSync, type BigIntStats } from "node:fs";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fsyncFolder } from "../files.ts";
import type { ListedBackup } from "./list.ts";
import { BUNDLE_POLICY, type BundlePolicy } from "./policy.ts";
import { readSidecar } from "./sidecar.ts";

/** What tests inject. Not part of the package's interface. */
export interface RemoveSeams {
  /** Runs after a complete backup's data was read and hashed, before it is checked again. */
  hashed?: (name: string) => void;
}

/** A regular file's identity and state, or undefined when there is none at `path`. */
function fileState(path: string): BigIntStats | undefined {
  try {
    const stats = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return stats?.isFile() === true ? stats : undefined;
  } catch {
    return undefined;
  }
}

/** Whether something other than a regular file stands at `path`, or it cannot be looked at. */
function otherThanFile(path: string): boolean {
  try {
    const stats = lstatSync(path, { throwIfNoEntry: false });
    return stats !== undefined && !stats.isFile();
  } catch {
    return true;
  }
}

const unchanged = (before: BigIntStats, path: string): boolean => {
  const now = fileState(path);
  return (
    now !== undefined &&
    now.dev === before.dev &&
    now.ino === before.ino &&
    now.size === before.size &&
    now.mtimeNs === before.mtimeNs
  );
};

/**
 * Whether a complete backup's files on disk are still that backup: both are regular files, its
 * sidecar reads the same as the listing's, and its data has the sidecar's compressed size and
 * SHA-256. The data is read through a stream, which keeps reading the file it opened even when
 * another file takes its name meanwhile, so afterwards both names must still be the files that
 * were checked (identity, size and modification time) and the sidecar must still read the same.
 * Removal then follows at once, by name: no file system offers "remove this file if it is still
 * that one", so a replacement in that last moment is not seen.
 */
async function stillListed(
  listed: ListedBackup,
  policy: BundlePolicy,
  seams: RemoveSeams,
): Promise<boolean> {
  const expected = listed.sidecar;
  if (expected === undefined) return false;
  const sidecarBefore = fileState(listed.sidecarFile);
  const dataBefore = fileState(listed.file);
  if (sidecarBefore === undefined || dataBefore === undefined) return false;
  const reads = (): boolean => {
    const read = readSidecar(listed.sidecarFile, policy.maxOtherFileBytes);
    return read.state === "ok" && isDeepStrictEqual(read.sidecar, expected);
  };
  if (!reads()) return false;
  try {
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(listed.file)) {
      const bytes = chunk as Buffer;
      size += bytes.length;
      if (size > expected.compressed_size) return false;
      hash.update(bytes);
    }
    if (size !== expected.compressed_size || hash.digest("hex") !== expected.compressed_sha256) {
      return false;
    }
  } catch {
    return false;
  }
  seams.hashed?.(listed.name);
  return (
    unchanged(sidecarBefore, listed.sidecarFile) && unchanged(dataBefore, listed.file) && reads()
  );
}

/** What removing a backup freed, and whether it went whole. */
export interface Removed {
  readonly freed: number;
  /** False when its data stayed (a file held open on Windows): it lists as `missing_sidecar`. */
  readonly whole: boolean;
}

/**
 * Removes a listed backup while it is still the one listed (see the header). Returns what it freed,
 * or undefined when it was not removed. When the sidecar cannot be removed (a file held open on
 * Windows), the data stays too.
 */
export async function removeListedBackup(
  listed: ListedBackup,
  policy: BundlePolicy = BUNDLE_POLICY,
  seams: RemoveSeams = {},
): Promise<Removed | undefined> {
  if (listed.state === "ok") {
    if (!(await stillListed(listed, policy, seams))) return undefined;
  } else if (otherThanFile(listed.sidecarFile) || otherThanFile(listed.file)) {
    return undefined;
  }
  const sidecar = fileState(listed.sidecarFile);
  const data = fileState(listed.file);
  if (sidecar !== undefined) {
    try {
      // Not recursive: it is one file.
      rmSync(listed.sidecarFile, { force: true });
      fsyncFolder(dirname(listed.sidecarFile));
    } catch {
      return undefined;
    }
  }
  const freed = Number(sidecar?.size ?? 0n);
  if (data === undefined) return { freed, whole: true };
  try {
    rmSync(listed.file, { force: true });
    return { freed: freed + Number(data.size), whole: true };
  } catch {
    // Without its sidecar the data is listed as `missing_sidecar` now, for a person.
    return { freed, whole: false };
  }
}

/**
 * What a listed backup is on disk now: its state, its sidecar and both files' identity, size and
 * modification time. A backup a person chose is removed only while this is what they were shown.
 */
export function backupIdentity(listed: ListedBackup): string {
  const look = (path: string): string => {
    try {
      const s = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      return s === undefined
        ? "-"
        : `${s.isFile() ? "f" : "o"}:${String(s.dev)}:${String(s.ino)}:${String(s.size)}:${String(s.mtimeNs)}`;
    } catch {
      return "?";
    }
  };
  return createHash("sha256")
    .update(
      JSON.stringify([
        listed.state,
        listed.sidecar ?? null,
        look(listed.sidecarFile),
        look(listed.file),
      ]),
    )
    .digest("base64url")
    .slice(0, 22);
}

/** Removes `folder` when it is empty. Returns whether it is gone. */
export function removeEmptyFolder(folder: string): boolean {
  try {
    rmdirSync(folder);
    return true;
  } catch {
    return false;
  }
}

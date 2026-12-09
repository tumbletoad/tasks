// Reading an export bundle, the one way
// for every side: the exporter reads its own archive back with it before publishing it, and a
// restore or an import unpacks with it. So TTasks never publishes a bundle it would refuse.
//
// 1. The archive passes the ZIP rules (zip.ts: paths, links, overlaps, the entry count).
// 2. Every file has a path of the bundle's layout (bundleEntryKind) and claims at most its kind's
//    limit; a folder entry is one a bundle's files sit in.
// 3. `export.json` is there, within the limit of any other file, and decodes. It lists every other
//    file with the size its header claims, and every file it lists is there.
// 4. What is unpacked fits the free disk space, less the reserve.
// 5. Each file streams through its kind's limit and the archive's ExpansionBudget, into a new
//    owner-only file or nowhere, and its size and SHA-256 must be export.json's. An attachment's
//    SHA-256 must also be the hash its name carries. An attachment whose content alone is damaged
//    (it does not decompress, or its CRC or hashes differ) is removed and named in `damaged`: the
//    tasks and every other file still come back. Everything else must pass.
// Nothing is used before every file has passed. The caller removes what it unpacked on failure.
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { StorageError } from "../errors.ts";
import { FOLDER_MODE, fsCall, makeDirExact, removeQuietly } from "../files.ts";
import {
  ATTACHMENT_ENTRY,
  bundleEntryKind,
  checkFreeSpace,
  entryLabel,
  entryLimit,
  ExpansionBudget,
  freeBytes,
  isBundleFolder,
  limitExceeded,
  newPrivateFile,
  type BundleEntryKind,
  type BundlePolicy,
} from "../backup/policy.ts";
import { decodeExport, EXPORT_FILE, type ExportManifest } from "./export-file.ts";
import { invalidArchive, ZipReader, type ZipEntry } from "./zip.ts";

export interface ReadBundleOptions {
  /** Where a file's content goes: a new file's path, or undefined to verify it only. */
  extractTo?: (name: string, kind: BundleEntryKind) => string | undefined;
  /** Small files whose content the caller wants back, at most the "any other file" limit. */
  keep?: readonly string[];
  /** The folder the unpacked files go to, for the free disk space. */
  freeFolder?: string;
  freeBytes?: (folder: string) => number;
}

export interface ReadBundle {
  manifest: ExportManifest;
  kept: Map<string, Buffer>;
  /** The attachments whose content is damaged, by their names in the bundle: none unpacked. */
  damaged: Set<string>;
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Reads, checks and (as asked) unpacks the bundle at `path`. See the header for the order. */
export async function readBundle(
  path: string,
  policy: BundlePolicy,
  options: ReadBundleOptions = {},
): Promise<ReadBundle> {
  const reader = ZipReader.open(path, policy);
  try {
    const files = new Map<string, { entry: ZipEntry; kind: BundleEntryKind }>();
    for (const entry of reader.entries) {
      if (entry.directory) {
        if (!isBundleFolder(entry.name)) invalid("it holds a folder a bundle never has");
        continue;
      }
      const kind = bundleEntryKind(entry.name);
      if (kind === undefined) invalid("it holds a file a bundle never has");
      if (entry.size > entryLimit(kind, policy)) throw limitExceeded(entryLabel(kind));
      files.set(entry.name, { entry, kind });
    }
    const budget = new ExpansionBudget(policy);
    const exportEntry = files.get(EXPORT_FILE)?.entry;
    if (exportEntry === undefined) invalid("it has no export.json");
    const text = await reader.bytes(exportEntry, policy.maxOtherFileBytes, "a file", budget);
    let manifest: ExportManifest | undefined;
    try {
      manifest = decodeExport(JSON.parse(UTF8.decode(text)));
    } catch {
      manifest = undefined;
    }
    if (manifest === undefined) invalid("its export.json is not valid");
    const listed = Object.entries(manifest.files);
    if (listed.length !== files.size - 1) invalid("its files differ from what export.json lists");
    for (const [name, digest] of listed) {
      if (files.get(name)?.entry.size !== digest.size) {
        invalid("its files differ from what export.json lists");
      }
    }

    const targets = new Map<string, string>();
    let unpacked = 0;
    for (const [name, { entry, kind }] of files) {
      const target = name === EXPORT_FILE ? undefined : options.extractTo?.(name, kind);
      if (target !== undefined) {
        targets.set(name, target);
        unpacked += entry.size;
      }
    }
    if (options.freeFolder !== undefined) {
      checkFreeSpace(unpacked, (options.freeBytes ?? freeBytes)(options.freeFolder), policy);
    }

    const keep = new Set(options.keep ?? []);
    const kept = new Map<string, Buffer>();
    const damaged = new Set<string>();
    // In file order, so the archive is read front to back.
    const order = [...files.values()].sort((a, b) => a.entry.dataStart - b.entry.dataStart);
    for (const { entry, kind } of order) {
      if (entry.name === EXPORT_FILE) continue;
      const digest = manifest.files[entry.name];
      if (digest === undefined) invalid("its files differ from what export.json lists");
      const limit = entryLimit(kind, policy);
      let got: { size: number; sha256: string };
      if (keep.has(entry.name)) {
        const max = Math.min(limit, policy.maxOtherFileBytes);
        const bytes = await reader.bytes(entry, max, entryLabel(kind), budget);
        kept.set(entry.name, bytes);
        got = { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
      } else {
        const target = targets.get(entry.name);
        if (target !== undefined) {
          fsCall(() => {
            makeDirExact(dirname(target), FOLDER_MODE, { recursive: true });
          });
        }
        const sink = target === undefined ? undefined : fsCall(() => newPrivateFile(target));
        try {
          got = await reader.read(entry, sink, limit, entryLabel(kind), budget);
        } catch (error) {
          if (kind !== "attachment" || !isInvalid(error)) throw error;
          got = { size: -1, sha256: "" };
        }
      }
      // An attachment's blob is named by its content's hash.
      const whole =
        got.size === digest.size &&
        got.sha256 === digest.sha256 &&
        (kind !== "attachment" || got.sha256 === ATTACHMENT_ENTRY.exec(entry.name)?.[2]);
      if (whole) continue;
      if (kind !== "attachment") invalid("a file differs from export.json");
      damaged.add(entry.name);
      const target = targets.get(entry.name);
      if (target !== undefined) removeQuietly(target);
    }
    return { manifest, kept, damaged };
  } finally {
    reader.close();
  }
}

/** A bundle's content that does not verify, as against a limit it passes. */
const isInvalid = (error: unknown): boolean =>
  error instanceof StorageError && error.code === "BUNDLE_INVALID";

function invalid(why: string): never {
  throw invalidArchive(why);
}

/** A refusal of a bundle's content after it unpacked: the database or a fact does not agree. */
export const bundleInvalid = (why: string): StorageError =>
  new StorageError("BUNDLE_INVALID", `The bundle does not verify: ${why}`);

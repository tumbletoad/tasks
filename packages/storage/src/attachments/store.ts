// The files attached to notes and runs, in a store named by content:
//
//   <root>/attachments/sha256/<first two hex>/<hash>
//
// `<root>` is a space folder, or a backups folder, whose store the space's backups share. A file
// is written once under the SHA-256 of its bytes and never changed; two rows with the same bytes
// name one file. Every file and folder is owner-only (files.ts).
//
// How a file gets into a space's store, in two steps:
// - receiveFile streams the bytes into a new temporary file `.receive.tmp-<random>` in
//   `<root>/attachments`, counting and hashing them, stops past ATTACHMENT_MAX_BYTES, and flushes.
//   It needs no writer: the temporary name is its own.
// - publishReceived gives the temporary file its hash's name. It runs in the space's writer, one
//   call at a time with the operations that name a hash (storedFile) and with the clean-up
//   (sweepFiles), so the clean-up's last look and its removal never fall between a publication, or
//   the fresh time a duplicate gets, and the operation that names it. A file already at the name
//   counts only when it is whole: the exclusive copy of publishExclusive can leave a part after a
//   crash, and a part is removed and published again.
// Nothing in the store is part of a person's work until a row names it. The clean-up removes a
// file no row names once it is a week old, and a temporary file once it is a day old.
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  rmdirSync,
  unlinkSync,
  utimesSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { ATTACHMENT_MAX_BYTES } from "@ttasks/contracts/limits";
import { makeDir } from "@ttasks/files";
import { BUNDLE_POLICY, checkFreeSpace, freeBytes } from "../backup/policy.ts";
import { misuse, StorageError } from "../errors.ts";
import {
  closeQuietly,
  createFileExact,
  errnoCode,
  FILE_MODE,
  FOLDER_MODE,
  fsCall,
  fsError,
  fsyncFolder,
  publishExclusive,
  removeQuietly,
  temporaryTag,
} from "../files.ts";
import { measure, type Pixels } from "./measure.ts";

/** The store's folder in its root. */
const STORE_FOLDER = "attachments";
const HASH_FOLDER = "sha256";

const SHA256 = /^[0-9a-f]{64}$/;
export const isSha256 = (value: unknown): value is string =>
  typeof value === "string" && SHA256.test(value);

/** A file's path in the store of `root`, by its hash: `attachments/sha256/<ab>/<hash>`. */
export function storedPath(root: string, sha256: string): string {
  if (!isSha256(sha256)) throw misuse("A stored file is named by a SHA-256");
  return join(root, STORE_FOLDER, HASH_FOLDER, sha256.slice(0, 2), sha256);
}

/** The relative path of a file in an archive and in its root: `attachments/sha256/<ab>/<hash>`. */
export const storedName = (sha256: string): string =>
  `${STORE_FOLDER}/${HASH_FOLDER}/${sha256.slice(0, 2)}/${sha256}`;

const RECEIVE_PREFIX = ".receive.tmp-";
const RECEIVED = /^\.receive\.tmp-[0-9a-f]{16}$/;

/** What receiveFile wrote: its temporary file's name in the store folder, its hash and size. */
export interface Received {
  readonly temp: string;
  readonly sha256: string;
  readonly size: number;
}

/** POSIX's refusal to open a link; on Windows nothing in the store is one. */
const NO_FOLLOW = process.platform === "win32" ? 0 : constants.O_NOFOLLOW;

/** The size of one read of a hash or a copy. */
const CHUNK = 1024 * 1024;

const tooLarge = (): StorageError =>
  new StorageError("ATTACHMENT_TOO_LARGE", "The file is larger than an attachment may be");

/** Makes `folder` owner-only with every missing folder above it, each new one durable. */
function makeFolder(folder: string): void {
  const made = fsCall(() => makeDir(folder, FOLDER_MODE));
  for (const one of made) fsyncFolder(dirname(one));
}

/**
 * Streams `source` into a new temporary file in `<root>/attachments`, flushed to disk. Past
 * `limit` bytes it stops, removes what it wrote and throws ATTACHMENT_TOO_LARGE; any other failure
 * removes it too. A disk that would keep less than the backups' free-space reserve with a file of
 * `limit` bytes takes none (BUNDLE_LIMIT_EXCEEDED). The caller publishes it (publishReceived) or
 * removes it.
 */
export async function receiveFile(
  root: string,
  source: AsyncIterable<Uint8Array>,
  limit: number = ATTACHMENT_MAX_BYTES,
): Promise<Received> {
  const folder = join(root, STORE_FOLDER);
  makeFolder(folder);
  checkFreeSpace(limit, freeBytes(folder), BUNDLE_POLICY);
  const temp = `${RECEIVE_PREFIX}${temporaryTag()}`;
  const path = join(folder, temp);
  const fd = fsCall(() => createFileExact(path, FILE_MODE));
  let open = true;
  try {
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of source) {
      size += chunk.length;
      if (size > limit) throw tooLarge();
      hash.update(chunk);
      fsCall(() => {
        writeAll(fd, chunk);
      });
    }
    fsCall(() => {
      fsyncSync(fd);
    });
    open = false;
    fsCall(() => {
      closeSync(fd);
    });
    return { temp, sha256: hash.digest("hex"), size };
  } catch (error) {
    if (open) closeQuietly(fd);
    removeQuietly(path);
    throw error instanceof StorageError ? error : fsError(error);
  }
}

function writeAll(fd: number, data: Uint8Array): void {
  let offset = 0;
  while (offset < data.length) {
    const written = writeSync(fd, data, offset, data.length - offset);
    if (written <= 0) throw new StorageError("DURABILITY_FAILED", "A file write made no progress");
    offset += written;
  }
}

/**
 * Gives the received file its hash's name in the store and flushes the folder: from then on the
 * file is there. A whole file already at the name stays and gets a fresh time, so the clean-up
 * leaves it for another week; one that is not whole is replaced. The temporary file goes. For the
 * space's writer only.
 */
export function publishReceived(root: string, received: Received, now = Date.now()): void {
  if (!RECEIVED.test(received.temp) || !isSha256(received.sha256)) {
    throw misuse("Not a file receiveFile wrote");
  }
  const temp = join(root, STORE_FOLDER, received.temp);
  const dest = storedPath(root, received.sha256);
  try {
    makeFolder(dirname(dest));
    if (wholeAt(dest, received.sha256, received.size)) {
      const at = new Date(now);
      fsCall(() => {
        utimesSync(dest, at, at);
      });
      return;
    }
    // What is at the name is not this content: a part a crash left. It goes, and the file takes
    // its place.
    if (fsCall(() => lstatSync(dest, { throwIfNoEntry: false })) !== undefined) {
      fsCall(() => {
        unlinkSync(dest);
      });
    }
    fsCall(() => publishExclusive(temp, dest));
    fsyncFolder(dirname(dest));
  } finally {
    removeQuietly(temp);
  }
}

/** Whether `path` is a regular file of `size` bytes whose content hashes to `sha256`. */
/** The size of what the store at `root` holds under `sha256`, without reading it. */
export const storedSize = (root: string, sha256: string): number | undefined =>
  fsCall(() => lstatSync(storedPath(root, sha256), { throwIfNoEntry: false }))?.size;

function wholeAt(path: string, sha256: string, size: number): boolean {
  const found = hashFile(path);
  return found !== undefined && found.size === size && found.sha256 === sha256;
}

/**
 * The SHA-256 and size of the regular file at `path`, read through a descriptor that follows no
 * link, or undefined when nothing, or no regular file, is there.
 */
export function hashFile(path: string): { sha256: string; size: number } | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | NO_FOLLOW);
  } catch (error) {
    const code = errnoCode(error);
    if (code === "ENOENT" || code === "ELOOP" || code === "ENOTDIR") return undefined;
    throw fsError(error);
  }
  try {
    if (!fstatSync(fd).isFile()) return undefined;
    const hash = createHash("sha256");
    const buffer = new Uint8Array(CHUNK);
    let size = 0;
    for (;;) {
      const read = fsCall(() => readSync(fd, buffer, 0, buffer.length, null));
      if (read <= 0) break;
      size += read;
      hash.update(buffer.subarray(0, read));
    }
    return { sha256: hash.digest("hex"), size };
  } finally {
    closeQuietly(fd);
  }
}

/** The media types of the pictures the page shows, by their first bytes. */
const PICTURES: readonly { readonly type: string; readonly test: (head: Uint8Array) => boolean }[] =
  [
    {
      type: "image/png",
      test: (h) => starts(h, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    },
    { type: "image/jpeg", test: (h) => starts(h, [0xff, 0xd8, 0xff]) },
    { type: "image/gif", test: (h) => ascii(h, 0, "GIF87a") || ascii(h, 0, "GIF89a") },
    { type: "image/webp", test: (h) => ascii(h, 0, "RIFF") && ascii(h, 8, "WEBP") },
  ];

const starts = (head: Uint8Array, bytes: readonly number[]): boolean =>
  bytes.every((b, i) => head[i] === b);

const ascii = (head: Uint8Array, at: number, text: string): boolean =>
  Buffer.from(head.subarray(at, at + text.length)).toString("latin1") === text;

/** Every other file's media type: bytes the page never shows as anything. */
const FILE_TYPE = "application/octet-stream";

/** A picture's media type by its first bytes, else FILE_TYPE. SVG and HEIC are files. */
export function typeOf(head: Uint8Array): string {
  return PICTURES.find((p) => p.test(head))?.type ?? FILE_TYPE;
}

/**
 * The type a file is served as: a picture's own when it is one of PICTURES, else FILE_TYPE, whatever
 * a row says (its column takes any string).
 */
export const servedType = (type: string): string =>
  PICTURES.some((p) => p.type === type) ? type : FILE_TYPE;

/**
 * A file in the store of `root` as a row would name it: its size, its type by its first bytes and
 * a picture's size as shown when its header says it, or undefined when no regular file is there.
 * For the space's writer, in the request that names it.
 */
export function storedFile(
  root: string,
  sha256: string,
): { size: number; type: string; pixels?: Pixels } | undefined {
  let fd: number;
  try {
    fd = openSync(storedPath(root, sha256), constants.O_RDONLY | NO_FOLLOW);
  } catch (error) {
    const code = errnoCode(error);
    if (code === "ENOENT" || code === "ELOOP" || code === "ENOTDIR") return undefined;
    throw fsError(error);
  }
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile()) return undefined;
    const readAt = (at: number, length: number): Uint8Array => {
      const bytes = new Uint8Array(length);
      return bytes.subarray(
        0,
        fsCall(() => readSync(fd, bytes, 0, length, at)),
      );
    };
    const type = typeOf(readAt(0, 16));
    const pixels = measure(type, readAt);
    return { size: stats.size, type, ...(pixels === undefined ? {} : { pixels }) };
  } finally {
    closeQuietly(fd);
  }
}

/** How a copy out of a store went. */
export type Copied = "copied" | "missing" | "damaged";

/**
 * Copies the file `sha256` of `size` bytes from the store at `from` into the new file `to`
 * (owner-only, created exclusively, flushed), hashing it on the way: `missing` when it is not
 * there, `damaged` when its bytes are not that content, and then `to` is removed again.
 */
export function copyStored(from: string, sha256: string, size: number, to: string): Copied {
  let input: number;
  try {
    input = openSync(from, constants.O_RDONLY | NO_FOLLOW);
  } catch (error) {
    const code = errnoCode(error);
    if (code === "ENOENT" || code === "ELOOP" || code === "ENOTDIR") return "missing";
    throw fsError(error);
  }
  try {
    if (!fstatSync(input).isFile()) return "missing";
    const out = fsCall(() => createFileExact(to, FILE_MODE));
    let whole = false;
    try {
      const hash = createHash("sha256");
      const buffer = new Uint8Array(CHUNK);
      let copied = 0;
      for (;;) {
        const read = fsCall(() => readSync(input, buffer, 0, buffer.length, null));
        if (read <= 0) break;
        copied += read;
        if (copied > size) break;
        hash.update(buffer.subarray(0, read));
        fsCall(() => {
          writeAll(out, buffer.subarray(0, read));
        });
      }
      if (copied !== size || hash.digest("hex") !== sha256) return "damaged";
      fsCall(() => {
        fsyncSync(out);
      });
      whole = true;
      return "copied";
    } finally {
      closeQuietly(out);
      if (!whole) removeQuietly(to);
    }
  } finally {
    closeQuietly(input);
  }
}

/**
 * Makes the store of `toRoot` hold the file `sha256` of `size` bytes whole, copied from the store of
 * `fromRoot` when it does not yet: `missing` or `damaged` when the source has no whole copy either.
 * A copy at the name that is not whole is replaced. Another process that fills the same name at the
 * same moment leaves the same bytes.
 */
export function fillStore(fromRoot: string, toRoot: string, sha256: string, size: number): Copied {
  const dest = storedPath(toRoot, sha256);
  if (wholeAt(dest, sha256, size)) return "copied";
  makeFolder(dirname(dest));
  const temp = join(toRoot, STORE_FOLDER, `${RECEIVE_PREFIX}${temporaryTag()}`);
  try {
    const copied = copyStored(storedPath(fromRoot, sha256), sha256, size, temp);
    if (copied !== "copied") return copied;
    if (fsCall(() => lstatSync(dest, { throwIfNoEntry: false })) !== undefined) {
      removeQuietly(dest);
    }
    try {
      fsCall(() => publishExclusive(temp, dest));
    } catch (error) {
      if (!wholeAt(dest, sha256, size)) throw error;
    }
    fsyncFolder(dirname(dest));
    return "copied";
  } finally {
    removeQuietly(temp);
  }
}

/**
 * Gives every file in the store of `fromRoot` its name in the new store of `toRoot` as well: a
 * second link to the same file where the file system makes one, else a copy. A stored file is
 * never written again, so the two names stay one content.
 */
export function linkStore(fromRoot: string, toRoot: string): void {
  const hashes = join(fromRoot, STORE_FOLDER, HASH_FOLDER);
  for (const prefix of list(hashes)) {
    if (!/^[0-9a-f]{2}$/.test(prefix)) continue;
    for (const name of list(join(hashes, prefix))) {
      if (!isSha256(name) || !name.startsWith(prefix)) continue;
      const from = join(hashes, prefix, name);
      if (fsCall(() => lstatSync(from, { throwIfNoEntry: false }))?.isFile() !== true) continue;
      const dest = storedPath(toRoot, name);
      makeFolder(dirname(dest));
      fsCall(() => publishExclusive(from, dest));
      fsyncFolder(dirname(dest));
    }
  }
}

/** Whether the store of `root` holds the file `sha256` whole: its size and its content's hash. */
export const holdsWhole = (root: string, sha256: string, size: number): boolean =>
  wholeAt(storedPath(root, sha256), sha256, size);

const DAY = 86_400_000;
/** How long a file no row names stays in a space's store. */
const UNNAMED_FILE_DAYS = 7;

/**
 * Removes from the space store at `root` each file that `named` says no row names and that has not
 * been written or refreshed for UNNAMED_FILE_DAYS, and each temporary file older than a day. For
 * the space's writer only (see the header). Returns how many files it removed.
 */
export function sweepFiles(root: string, named: (sha256: string) => boolean, now: number): number {
  const folder = join(root, STORE_FOLDER);
  let removed = 0;
  const remove = (path: string): void => {
    try {
      fsCall(() => {
        unlinkSync(path);
      });
      removed += 1;
    } catch {
      // Held open on Windows, say: the next clean-up tries again.
    }
  };
  removed += sweepTemporary(root, now);
  const hashes = join(folder, HASH_FOLDER);
  for (const prefix of list(hashes)) {
    if (!/^[0-9a-f]{2}$/.test(prefix)) continue;
    for (const name of list(join(hashes, prefix))) {
      if (!isSha256(name) || !name.startsWith(prefix)) continue;
      const path = join(hashes, prefix, name);
      const stats = lstatSync(path, { throwIfNoEntry: false });
      if (stats?.isFile() !== true) continue;
      if (now - stats.mtimeMs <= UNNAMED_FILE_DAYS * DAY || named(name)) continue;
      remove(path);
    }
  }
  return removed;
}

/**
 * Removes the temporary files that a receive or a copy into the store of `root` left, once a day
 * has passed since they were last written: none takes that long. Returns how many went.
 */
export function sweepTemporary(root: string, now: number): number {
  const folder = join(root, STORE_FOLDER);
  let removed = 0;
  for (const name of list(folder)) {
    const path = join(folder, name);
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (!RECEIVED.test(name) || stats?.isFile() !== true || now - stats.mtimeMs <= DAY) continue;
    removeQuietly(path);
    if (fsCall(() => lstatSync(path, { throwIfNoEntry: false })) === undefined) removed += 1;
  }
  return removed;
}

/** Whether `folder` is a folder itself, not a link to one. */
const ownFolder = (folder: string): boolean =>
  fsCall(() => lstatSync(folder, { throwIfNoEntry: false }))?.isDirectory() === true;

/** The names in `folder`, or none when it is not there. */
function list(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch (error) {
    if (errnoCode(error) === "ENOENT" || errnoCode(error) === "ENOTDIR") return [];
    throw fsError(error);
  }
}

/** The files in the store of `root`, each with its size: the hashes' files and temporary ones. */
function storeFiles(root: string): { path: string; size: number }[] {
  const folder = join(root, STORE_FOLDER);
  const hashes = join(folder, HASH_FOLDER);
  const files: { path: string; size: number }[] = [];
  const add = (path: string): void => {
    const stats = fsCall(() => lstatSync(path, { throwIfNoEntry: false }));
    if (stats?.isFile() === true) files.push({ path, size: stats.size });
  };
  // Only folders of the store's own: a link in their place is not followed.
  if (!ownFolder(folder)) return files;
  for (const name of list(folder)) if (RECEIVED.test(name)) add(join(folder, name));
  for (const prefix of ownFolder(hashes) ? list(hashes) : []) {
    const at = join(hashes, prefix);
    if (!/^[0-9a-f]{2}$/.test(prefix) || !ownFolder(at)) continue;
    for (const name of list(at)) {
      if (isSha256(name) && name.startsWith(prefix)) add(join(at, name));
    }
  }
  return files;
}

/** The bytes the store of `root` holds. */
export const storeBytes = (root: string): number =>
  storeFiles(root).reduce((sum, file) => sum + file.size, 0);

/**
 * Removes the store of `root`: its files by their own names, then its folders while they are empty.
 * Nothing else is touched, and no link is followed. Returns the bytes removed, and whether no file
 * of it stayed.
 */
export function removeStore(root: string): { readonly freed: number; readonly whole: boolean } {
  let freed = 0;
  let whole = true;
  for (const file of storeFiles(root)) {
    try {
      fsCall(() => {
        unlinkSync(file.path);
      });
      freed += file.size;
    } catch {
      // Held open on Windows, say: it stays, and so do the folders above it.
      whole = false;
    }
  }
  const folder = join(root, STORE_FOLDER);
  const hashes = join(folder, HASH_FOLDER);
  // Only folders of the store's own: through a link, an empty folder elsewhere would go.
  if (ownFolder(folder)) {
    if (ownFolder(hashes)) {
      for (const prefix of list(hashes)) {
        if (/^[0-9a-f]{2}$/.test(prefix) && ownFolder(join(hashes, prefix))) {
          removeIfEmpty(join(hashes, prefix));
        }
      }
      removeIfEmpty(hashes);
    }
    removeIfEmpty(folder);
  }
  return { freed, whole };
}

function removeIfEmpty(folder: string): void {
  try {
    rmdirSync(folder);
  } catch {
    // Not empty, or not there.
  }
}

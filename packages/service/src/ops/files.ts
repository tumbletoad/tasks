// The files a note or a run's request carries, for the request path: the files a command line or
// an agent names by path, which its own process reads and sends into the space's store, and a copy
// of one handed out to read. The space's own copy stays in its store; a copy handed out goes after a day.
import { lstatSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { AppError } from "@ttasks/contracts";
import { fileReferences, replaceReferences } from "@ttasks/contracts/file-references";
import { ATTACHMENT_MAX_BYTES, FILE_NAME_CHARS, FILES_PER_CALL } from "@ttasks/contracts/limits";
import { makeDir } from "@ttasks/files";
import {
  copyStored,
  hashFile,
  receiveFile,
  StorageError,
  storedPath,
  type SpaceWriterHandle,
  type WorkerConnection,
} from "@ttasks/storage";
import { invalid } from "./errors.ts";

/** A file in the space's store a write attaches: its hash, its size and the name it is shown by. */
export interface Upload {
  readonly sha256: string;
  readonly size: number;
  readonly name: string;
}

/** A file's name as an entry shows it: one line of at most FILE_NAME_CHARS characters. */
function shownName(raw: string): string {
  const line = Array.from(raw.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").trim())
    .slice(0, FILE_NAME_CHARS)
    .join("")
    .trim();
  return line === "" ? "file" : line;
}

/** The refusal of the file at `at` that could not be read, by what its reader said. */
function unreadable(problem: unknown, at: string): AppError {
  if (problem === "missing") {
    return invalid(at, "No file is at this path", "Give the path of a file where you work.");
  }
  if (problem === "not_a_file") {
    return invalid(at, "This path is not a file", "Give the path of a file, not a folder.");
  }
  return invalid(at, "This file cannot be read", "Give the path of a file you can read.");
}

/** One chunk the caller sent, or why it could not read the file. */
function chunkOf(answer: unknown, at: string): { size: number; bytes: Buffer } {
  const fields =
    typeof answer === "object" && answer !== null ? (answer as Record<string, unknown>) : {};
  const { size, data } = fields;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || typeof data !== "string") {
    throw unreadable(fields["problem"], at);
  }
  return { size, bytes: Buffer.from(data, "base64") };
}

/** The bytes of the file at `path` as the caller sends them, a chunk at a time. */
async function* sentBytes(read: FileReader, path: string, at: string): AsyncGenerator<Buffer> {
  let offset = 0;
  for (;;) {
    const chunk = chunkOf(await read(path, offset), at);
    if (chunk.size > ATTACHMENT_MAX_BYTES) throw fileTooLarge(at);
    if (chunk.bytes.length === 0) return;
    yield chunk.bytes;
    offset += chunk.bytes.length;
    if (offset >= chunk.size) return;
  }
}

/** Asks the caller's process for a chunk of a file it attaches (Caller.readFile). */
export type FileReader = (path: string, at: number) => Promise<unknown>;

/** The last part of a path as the caller's system writes it, with `/` or `\`. */
const lastPart = (path: string): string =>
  path.split(/[/\\]/u).findLast((part) => part !== "") ?? "";

/**
 * A file the store did not take, in the caller's words: one too large (the one at `at` when it
 * is named), or a disk too full to keep it.
 */
export function receiveRefusal(error: unknown, at?: string): unknown {
  if (!(error instanceof StorageError)) return error;
  if (error.code === "ATTACHMENT_TOO_LARGE") return fileTooLarge(at);
  if (error.code === "BUNDLE_LIMIT_EXCEEDED") {
    return new AppError({
      code: "too_large",
      message: "The disk is too full to keep the file: 1 GB stays free for the space's backups.",
      hint: "Free some disk space and attach it again.",
    });
  }
  return error;
}

/** The refusal of a file larger than an attached file may be, the one at `at` when it is named. */
const fileTooLarge = (at?: string): AppError =>
  new AppError({
    code: "too_large",
    message: "The file is larger than 25 MB, the most a file attached may be.",
    ...(at === undefined ? {} : { data: { issues: [{ path: at, message: "Over its limit" }] } }),
  });

/**
 * Receives each file `paths` names, as the caller's process reads and sends it (`read`), into the
 * store of the space at `folder`, flushed, and has the space's writer give it its name there:
 * what a write then attaches. The service opens none of these paths itself.
 */
export async function readPaths(
  read: FileReader,
  folder: string,
  writer: SpaceWriterHandle,
  paths: readonly string[],
): Promise<Upload[]> {
  const uploads: Upload[] = [];
  for (const [i, path] of paths.entries()) {
    const at = `files.${String(i)}`;
    // The store keeps its own words for a failure of the source: the caller's refusal is kept here.
    let refused: AppError | undefined;
    const source = async function* () {
      try {
        yield* sentBytes(read, path, at);
      } catch (error) {
        refused = error instanceof AppError ? error : unreadable(undefined, at);
        throw error;
      }
    };
    let received;
    try {
      received = await receiveFile(folder, source());
    } catch (error) {
      throw refused ?? receiveRefusal(error, at);
    }
    await writer.publishFile(received);
    uploads.push({ sha256: received.sha256, size: received.size, name: shownName(lastPart(path)) });
  }
  return uploads;
}

/** An attached file as an entry lists it: a picture's size as shown when it is known. */
export interface EntryFile {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly width?: number;
  readonly height?: number;
}

/** A file from its row's columns, or none when one is missing. */
export function entryFile(row: object): EntryFile | undefined {
  const { id, name, type, size, width, height } = row as Record<string, unknown>;
  if (
    typeof id !== "string" ||
    typeof name !== "string" ||
    typeof type !== "string" ||
    typeof size !== "number"
  ) {
    return undefined;
  }
  return {
    id,
    name,
    type,
    size,
    ...(typeof width === "number" && typeof height === "number" ? { width, height } : {}),
  };
}

/** An attached file as an entry lists it, with its hash. */
export interface AttachedRow extends EntryFile {
  readonly sha256: string;
}

const ATTACHED =
  "SELECT a.id, a.name, a.type, a.size, a.width, a.height, a.sha256 FROM attachments a";

const attachedOf = (row: Record<string, unknown>): AttachedRow => ({
  ...(entryFile(row) as EntryFile),
  sha256: String(row["sha256"]),
});

/** A file as an entry lists it: its row without its hash. */
export const listedOf = (row: AttachedRow): EntryFile => entryFile(row) as EntryFile;

/** The file with this ID. */
export async function readAttached(reader: WorkerConnection, id: string): Promise<AttachedRow> {
  const row = await reader.get(`${ATTACHED} WHERE a.id = $id`, { id });
  if (row === undefined) {
    throw new AppError({ code: "not_found", message: "No file has this ID in this space." });
  }
  return attachedOf(row);
}

/** The files with these IDs that the space holds, as an entry lists them. */
export async function listAttached(
  reader: WorkerConnection,
  ids: readonly string[],
): Promise<EntryFile[]> {
  const rows = await reader.all(`${ATTACHED} WHERE a.id IN (SELECT value FROM json_each($ids))`, {
    ids: JSON.stringify(ids),
  });
  return rows.map(attachedOf).map(listedOf);
}

/**
 * The files a text places, for the page to give each its place before the file arrives: none when
 * it places none.
 */
export async function placedIn(
  reader: WorkerConnection,
  text: string,
): Promise<EntryFile[] | undefined> {
  const ids = [
    ...new Set(
      fileReferences(text)
        .map((reference) => reference.target)
        .filter((target) => target.startsWith("at_")),
    ),
  ].slice(0, FILES_PER_CALL);
  if (ids.length === 0) return undefined;
  const files = await listAttached(reader, ids);
  return files.length === 0 ? undefined : files;
}

/** The files a run's request carries, in the order they were attached. */
export async function runFiles(reader: WorkerConnection, run: string): Promise<AttachedRow[]> {
  const rows = await reader.all(`${ATTACHED} WHERE a.run_id = $run ORDER BY a.rowid`, { run });
  return rows.map(attachedOf);
}

/** Names Windows keeps for devices, whatever their extension. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/iu;

/** The most bytes of a file name every file system takes, with room to spare. */
const NAME_BYTES = 200;

/** A file's name as every file system takes it: the shown name with what one refuses replaced. */
function portableName(name: string): string {
  let safe = name
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, "_")
    .replace(/[. ]+$/u, "")
    .trim();
  if (safe === "" || safe === "." || safe === "..") safe = "file";
  if (DEVICE.test(safe)) safe = `_${safe}`;
  if (Buffer.byteLength(safe) <= NAME_BYTES) return safe;
  const dot = safe.lastIndexOf(".");
  const ext = dot > 0 && Buffer.byteLength(safe.slice(dot)) <= 20 ? safe.slice(dot) : "";
  let stem = safe.slice(0, safe.length - ext.length);
  while (Buffer.byteLength(stem + ext) > NAME_BYTES) stem = Array.from(stem).slice(0, -1).join("");
  return stem + ext;
}

/** How long a copy handed out stays. */
const COPY_MS = 24 * 60 * 60 * 1000;

/** Removes the copies in `folder` handed out more than a day ago: the service's hourly upkeep. */
export function sweepCopies(folder: string, now: number): void {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(folder, name);
    try {
      if (now - lstatSync(path).mtimeMs > COPY_MS) rmSync(path, { recursive: true, force: true });
    } catch {
      // Gone meanwhile, or tried again at the next copy.
    }
  }
}

/** A file the space's rows name whose bytes its store no longer holds. */
export const fileLost = (): AppError =>
  new AppError({
    code: "not_found",
    message: "This file is lost from this space: its bytes are not here.",
    hint: "A backup of the space from before it was lost may still hold it.",
  });

/**
 * Copies `file` out of the store of the space at `space` into `<copies>/<file ID>/<its name>`, for
 * a caller to read, and returns its path. A copy handed out before is handed out again while its
 * bytes are still the file's; one someone changed is replaced.
 */
export function handOut(space: string, file: AttachedRow, copies: string, now: number): string {
  const folder = join(copies, file.id);
  makeDir(folder);
  const path = join(folder, portableName(file.name));
  const date = new Date(now);
  if (hashFile(path)?.sha256 === file.sha256) {
    utimesSync(folder, date, date);
    return path;
  }
  rmSync(path, { force: true });
  const copied = copyStored(storedPath(space, file.sha256), file.sha256, file.size, path);
  if (copied !== "copied") throw fileLost();
  utimesSync(folder, date, date);
  return path;
}

/** A file of a run's request, with the path in the run's folder it is copied to. */
export interface PlannedFile {
  readonly file: AttachedRow;
  readonly path: string;
}

/** Where each of a run's files goes in `folder`: under its own name, numbered when one repeats. */
export function planRunFiles(files: readonly AttachedRow[], folder: string): PlannedFile[] {
  const taken = new Set<string>();
  return files.map((file) => {
    const base = portableName(file.name);
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${String(n)}-${base}`;
    taken.add(name.toLowerCase());
    return { file, path: join(folder, name) };
  });
}

/**
 * Copies a run's files out of the store of the space at `space` to their places, and says of each
 * whether it is there. A file the store lost is left out: the run starts without it.
 */
export function copyRunFiles(space: string, planned: readonly PlannedFile[]): boolean[] {
  return planned.map(({ file, path }) => {
    makeDir(dirname(path));
    rmSync(path, { force: true });
    return copyStored(storedPath(space, file.sha256), file.sha256, file.size, path) === "copied";
  });
}

/**
 * A text with its references to its own files said otherwise: by `say`, for each file it carries;
 * a reference to another file, or one in code, stays.
 */
export function sayFiles(
  text: string,
  files: readonly AttachedRow[],
  say: (file: AttachedRow, at: number) => string,
): string {
  return replaceReferences(text, ({ opening, target }) => {
    const at = files.findIndex((f) => f.id === target);
    const file = files[at];
    return file === undefined ? undefined : `${opening}](${say(file, at)})`;
  });
}

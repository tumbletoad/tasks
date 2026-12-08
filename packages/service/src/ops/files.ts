// The files a note or a run's request carries, for the request path: the files a command line or
// an agent names by path, read into the space's store on this computer, and a copy of one handed
// out to read. The space's own copy stays in its store; a copy handed out goes after a day.
import { lstatSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { AppError } from "@ttasks/contracts";
import { FILE_NAME_CHARS } from "@ttasks/contracts/limits";
import { makeDir } from "@ttasks/files";
import {
  copyStored,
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

/** The refusal of the file at `at` that could not be read. */
function unreadable(error: unknown, at: string): AppError {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT" || code === "ENOTDIR") {
    return invalid(at, "No file is at this path", "Give the path of a file on this computer.");
  }
  return invalid(at, "This file cannot be read", "Give the path of a file you can read.");
}

/** The refusal of a file larger than an attached file may be, the one at `at` when it is named. */
export const fileTooLarge = (at?: string): AppError =>
  new AppError({
    code: "too_large",
    message: "The file is larger than 25 MB, the most a file attached may be.",
    ...(at === undefined ? {} : { data: { issues: [{ path: at, message: "Over its limit" }] } }),
  });

/**
 * Reads each file `paths` names into the store of the space at `folder`, flushed, and has the
 * space's writer give it its name there: what a write then attaches. A relative path is read
 * against `base`, the caller's working folder.
 */
export async function readPaths(
  folder: string,
  writer: SpaceWriterHandle,
  paths: readonly string[],
  base: string | undefined,
): Promise<Upload[]> {
  const uploads: Upload[] = [];
  for (const [i, given] of paths.entries()) {
    const at = `files.${String(i)}`;
    if (!isAbsolute(given) && (base === undefined || !isAbsolute(base))) {
      throw invalid(at, "A relative path needs your working folder", "Give the file's full path.");
    }
    const path = resolve(base ?? "", given);
    let handle;
    try {
      handle = await open(path, "r");
      if (!(await handle.stat()).isFile()) {
        throw invalid(at, "This path is not a file", "Give the path of a file, not a folder.");
      }
    } catch (error) {
      await handle?.close();
      throw error instanceof AppError ? error : unreadable(error, at);
    }
    let received;
    try {
      received = await receiveFile(folder, handle.createReadStream());
    } catch (error) {
      if (error instanceof StorageError && error.code === "ATTACHMENT_TOO_LARGE") {
        throw fileTooLarge(at);
      }
      throw error;
    } finally {
      await handle.close();
    }
    await writer.publishFile(received);
    uploads.push({ sha256: received.sha256, size: received.size, name: shownName(basename(path)) });
  }
  return uploads;
}

/** An attached file as an entry lists it, with its hash. */
export interface AttachedRow {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly sha256: string;
}

const ATTACHED = "SELECT a.id, a.name, a.type, a.size, a.sha256 FROM attachments a";

const attachedOf = (row: Record<string, unknown>): AttachedRow => ({
  id: String(row["id"]),
  name: String(row["name"]),
  type: String(row["type"]),
  size: Number(row["size"]),
  sha256: String(row["sha256"]),
});

/** The file with this ID. */
export async function readAttached(reader: WorkerConnection, id: string): Promise<AttachedRow> {
  const row = await reader.get(`${ATTACHED} WHERE a.id = $id`, { id });
  if (row === undefined) {
    throw new AppError({ code: "not_found", message: "No file has this ID in this space." });
  }
  return attachedOf(row);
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

/** Removes the copies in `folder` handed out more than a day ago. */
function sweepCopies(folder: string, now: number): void {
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
 * a caller to read, and returns its path. A copy handed out before is handed out again; copies
 * older than a day go first.
 */
export function handOut(space: string, file: AttachedRow, copies: string, now: number): string {
  sweepCopies(copies, now);
  const folder = join(copies, file.id);
  makeDir(folder);
  const path = join(folder, portableName(file.name));
  const date = new Date(now);
  try {
    if (lstatSync(path).size === file.size) {
      utimesSync(folder, date, date);
      return path;
    }
    rmSync(path, { force: true });
  } catch {
    // Not copied yet.
  }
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
 * Copies a run's files out of the store of the space at `space` to their places. A file the store
 * lost is left out: the run starts without it.
 */
export function copyRunFiles(space: string, planned: readonly PlannedFile[]): void {
  for (const { file, path } of planned) {
    makeDir(dirname(path));
    rmSync(path, { force: true });
    copyStored(storedPath(space, file.sha256), file.sha256, file.size, path);
  }
}

/** A file's reference in a text: `](attachment:<its ID>)`, the form a writer links it by. */
const REFERENCE = /\]\(attachment:(at_[0-9a-z]{26})\)/gu;

/**
 * A text with its references to its own files said otherwise: by `say`, for each file it carries;
 * a reference to another file stays.
 */
export function sayFiles(
  text: string,
  files: readonly AttachedRow[],
  say: (file: AttachedRow, at: number) => string,
): string {
  return text.replace(REFERENCE, (whole, id: string) => {
    const at = files.findIndex((f) => f.id === id);
    const file = files[at];
    return file === undefined ? whole : `](${say(file, at)})`;
  });
}

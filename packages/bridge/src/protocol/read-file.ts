// A file the service asks a client for while it attaches it: the client reads it where it runs, a
// chunk at a time, relative to its own working folder. The service never opens a path a caller
// gives it, so an agent's file is read on the agent's side wherever that is. The client reads only
// a path that one of its own calls offered, while that call still waits for its answer.
import { promises as fs } from "node:fs";
import { resolve } from "node:path";
import { isObject } from "./messages.ts";

/**
 * The service's request for a chunk of a file: `{path, at, call}`, where `call` is the ID of the
 * client's request that offered the path, answered with a FileChunk.
 */
export const READ_FILE = "ttasks/read_file";

/** How long the service waits for one chunk before the call fails. */
export const READ_FILE_WAIT_MS = 30_000;

/** The most bytes one answer carries: well under a line's limit once in base64. */
const FILE_CHUNK_BYTES = 1024 * 1024;

/** A chunk of the file in base64 and the file's whole size, or why it cannot be read. */
export type FileChunk =
  | { readonly size: number; readonly data: string }
  | { readonly problem: "missing" | "not_a_file" | "unreadable" };

/** The paths a call offers as its files: the `files` of its input or its tool's arguments. */
export function filesOffered(input: unknown): readonly string[] | undefined {
  const files = isObject(input) ? input["files"] : undefined;
  return Array.isArray(files) ? files.filter((f): f is string => typeof f === "string") : undefined;
}

/**
 * The service's READ_FILE answered: the chunk, when the call it names still waits and offered the
 * path (`offered` gives a waiting call's paths), and otherwise a file that cannot be read.
 */
export function answerReadFile(
  params: unknown,
  offered: (call: unknown) => readonly string[] | undefined,
  cwd?: string,
): Promise<FileChunk> {
  const path = isObject(params) ? params["path"] : undefined;
  const call = isObject(params) ? params["call"] : undefined;
  if (typeof path !== "string" || offered(call)?.includes(path) !== true) {
    return Promise.resolve({ problem: "unreadable" });
  }
  return readFileChunk(params, cwd);
}

/** The chunk of the file at `params.path` from byte `params.at`, read against `cwd`. */
export async function readFileChunk(params: unknown, cwd = process.cwd()): Promise<FileChunk> {
  const path = isObject(params) ? params["path"] : undefined;
  const at = isObject(params) ? params["at"] : undefined;
  if (typeof path !== "string" || typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) {
    return { problem: "unreadable" };
  }
  let handle;
  try {
    handle = await fs.open(resolve(cwd, path), "r");
    const stat = await handle.stat();
    if (!stat.isFile()) return { problem: "not_a_file" };
    const buffer = Buffer.alloc(Math.max(0, Math.min(FILE_CHUNK_BYTES, stat.size - at)));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, at);
    return { size: stat.size, data: buffer.subarray(0, bytesRead).toString("base64") };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { problem: "missing" };
    return { problem: code === "EISDIR" ? "not_a_file" : "unreadable" };
  } finally {
    await handle?.close();
  }
}

// A file the service asks a client for while it attaches it: the client reads it where it runs, a
// chunk at a time, relative to its own working folder. The service never opens a path a caller
// gives it, so an agent's file is read on the agent's side wherever that is.
import { promises as fs } from "node:fs";
import { resolve } from "node:path";
import { isObject } from "./messages.ts";

/** The service's request for a chunk of a file: `{path, at}`, answered with a FileChunk. */
export const READ_FILE = "ttasks/read_file";

/** The most bytes one answer carries: well under a line's limit once in base64. */
export const FILE_CHUNK_BYTES = 1024 * 1024;

/** A chunk of the file in base64 and the file's whole size, or why it cannot be read. */
export type FileChunk =
  | { readonly size: number; readonly data: string }
  | { readonly problem: "missing" | "not_a_file" | "unreadable" };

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

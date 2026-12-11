// The page's files. An upload streams a file's bytes into the space's store before the write that
// attaches it, and is answered only once the file and its folder are on disk; the write names it
// by the hash and size the upload answered. A read gives a file's bytes back typed as one of the
// pictures the store recognises or as plain bytes, which the page shows from a blob: address. A
// phone does neither: it shows a file by its name.
import { readFileSync } from "node:fs";
import { AppError } from "@ttasks/contracts";
import { ATTACHMENT_MAX_BYTES } from "@ttasks/contracts/limits";
import { receiveFile, servedType, storedPath } from "@ttasks/storage";
import { invalid } from "../ops/errors.ts";
import { fileLost, readAttached, receiveRefusal } from "../ops/files.ts";
import { readOnly, type ServedSpace } from "../ops/index.ts";
import { tabSpace } from "./launches.ts";

/** Whether a declared body is larger than a file may be. */
export const overFileLimit = (declared: number): boolean =>
  Number.isFinite(declared) && declared > ATTACHMENT_MAX_BYTES;

/** `upload`: the bytes of `body` into the store of the space the tab names. */
export async function uploadFile(
  spaces: readonly ServedSpace[],
  ref: string | undefined,
  copy: string | undefined,
  body: AsyncIterable<Uint8Array>,
): Promise<{ sha256: string; size: number }> {
  const space = tabSpace(spaces, ref, copy);
  if (space.state === "read_only") throw readOnly(space.reason, space.message);
  const { writer, folder } = space;
  if (space.state !== "open" || writer === undefined || folder === undefined) {
    throw new AppError({
      code: "space_unavailable",
      message: "This space cannot be reached on this computer now.",
    });
  }
  let received;
  try {
    received = await receiveFile(folder, body);
  } catch (error) {
    throw receiveRefusal(error);
  }
  await writer.publishFile(received);
  return { sha256: received.sha256, size: received.size };
}

/** `read`: the bytes of the file `input.file` names, in the space the tab names. */
export async function readFileBytes(
  spaces: readonly ServedSpace[],
  ref: string | undefined,
  copy: string | undefined,
  input: Record<string, unknown>,
): Promise<{ bytes: Buffer; type: string }> {
  const space = tabSpace(spaces, ref, copy);
  const id = input["file"];
  if (typeof id !== "string" || space.reader === undefined || space.folder === undefined) {
    throw invalid("file", "Expected a file's ID");
  }
  const file = await readAttached(space.reader, id);
  let bytes: Buffer | undefined;
  try {
    bytes = readFileSync(storedPath(space.folder, file.sha256));
  } catch {
    bytes = undefined;
  }
  if (bytes?.length !== file.size) throw fileLost();
  return { bytes, type: servedType(file.type) };
}

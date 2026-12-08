// The files attached to a note or to a run's request: how an entry names one, and how a caller
// attaches one. A command line or an agent names a file by its path on this computer; the page
// uploads its bytes first and names them by their hash. Every file is at most ATTACHMENT_MAX_BYTES.
import { z } from "zod";
import { ATTACHMENT_MAX_BYTES, FILE_NAME_CHARS } from "./limits.ts";
import { safeLine } from "./safe-text.ts";
import { idPattern } from "./schemas.ts";

/** The most files one call attaches: a bound on a request, which a person does not meet. */
export const FILES_PER_CALL = 100;

export const FileId = z.string().max(29).regex(idPattern("at")).describe("A file's ID: at_…");

const Bytes = z.int().min(0).max(ATTACHMENT_MAX_BYTES);

/** An attached file as an entry lists it. */
export const AttachedFile = z.strictObject({
  id: FileId,
  name: z.string().max(FILE_NAME_CHARS).describe("Its name"),
  type: z
    .string()
    .max(100)
    .describe("A picture's image/png, jpeg, gif or webp; else application/octet-stream"),
  size: Bytes.describe("Its size in bytes"),
});

/** The files an entry carries, as a read lists them. */
export const EntryFiles = z
  .array(AttachedFile)
  .max(FILES_PER_CALL)
  .describe("Files attached: get_file reads one");

/** Files to attach, by their paths on the caller's computer. */
export const AttachPaths = z
  .array(z.string().min(1).max(4096))
  .min(1)
  .max(FILES_PER_CALL)
  .describe("Files to attach by path, relative to your working folder; 25 MB each at most");

/** Files the page uploaded before the call, by the hash of their bytes. */
export const Uploads = z
  .array(
    z.strictObject({
      sha256: z
        .string()
        .max(64)
        .regex(/^[0-9a-f]{64}$/u)
        .describe("The SHA-256 the upload answered"),
      size: Bytes.describe("Its size in bytes"),
      name: safeLine(FILE_NAME_CHARS).describe("Its name"),
    }),
  )
  .min(1)
  .max(FILES_PER_CALL)
  .describe("Files uploaded first, each by the hash and size the upload answered");

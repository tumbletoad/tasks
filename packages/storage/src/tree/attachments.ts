// The files a note or a run carries. Their bytes are already in the space's store
// (attachments/store.ts); an operation names each by its hash, size and name, and the writer
// records a row for it once the store holds that file whole. The writer serializes this look with
// the clean-up, so a file it finds stays.
import { ATTACHMENT_MAX_BYTES, FILE_NAME_CHARS } from "@ttasks/contracts/limits";
import { storedFile, isSha256 } from "../attachments/store.ts";
import { misuse } from "../errors.ts";
import type { Fields } from "../write/request.ts";
import { TreeProblem } from "./fields.ts";
import type { Tx } from "./tx.ts";

/** A file in the store an operation attaches: its hash, its size and the name it is shown by. */
export interface Upload {
  readonly sha256: string;
  readonly size: number;
  readonly name: string;
}

/** A bound on one operation's list, so a request stays a request; a person never meets it. */
const UPLOADS_PER_WRITE = 1000;

/** The files an operation attaches, from the list at `key`. */
export function readUploads(f: Fields, key: string): Upload[] {
  return f.each(key, UPLOADS_PER_WRITE).map((u) => {
    const sha256 = u.raw("sha256");
    if (!isSha256(sha256))
      return u.fail("VALIDATION_FAILED", "Expected a SHA-256 in hex", "sha256");
    const upload = {
      sha256,
      size: u.int("size", 0, ATTACHMENT_MAX_BYTES),
      name: u.text("name", { chars: FILE_NAME_CHARS, line: true }),
    };
    u.done();
    return upload;
  });
}

/** Where the files go: on a note, or on a run's request. */
export type AttachedTo = { readonly note_id: string } | { readonly run_id: string };

/** A file a write attaches, checked in the store, with the ID its row will have. */
export interface Minted {
  readonly id: string;
  readonly upload: Upload;
  readonly type: string;
}

/**
 * The files a write attaches, each found whole in the store and given its ID. A file the store no
 * longer holds whole, such as an upload left unnamed past the clean-up, is refused by its place in
 * the list, so the caller can ask for that one file again and keep the rest of what it wrote.
 */
export function mintFiles(
  tx: Tx,
  uploads: readonly Upload[] | undefined,
  key = "uploads",
): Minted[] {
  if (uploads === undefined || uploads.length === 0) return [];
  const root = tx.folder;
  if (root === undefined) throw misuse("A writer without its space folder attaches no file");
  return uploads.map((upload, i) => {
    const held = storedFile(root, upload.sha256);
    if (held?.size !== upload.size) {
      throw new TreeProblem(
        "NOT_FOUND",
        "This file is no longer here: attach it again",
        `${key}.${String(i)}`,
      );
    }
    return { id: tx.newId("at"), upload, type: held.type };
  });
}

/** A code span or a fenced block, which a reference is never read from, or a reference. */
const REFERENCE = /(`+)[^]*?\1|\]\(attachment:(\d{1,4})\)/gu;

/**
 * A text's references to the files its own write attaches, `](attachment:N)` for the write's Nth
 * file, made the files' IDs: `](attachment:at_…)`, the form a text names one of its files by at a
 * place in it. Any other text, a number the write has no file for and code included, stays as the
 * person wrote it: a reference never stops a save.
 */
export function linkFiles(text: string, minted: readonly Minted[]): string {
  if (minted.length === 0) return text;
  return text.replace(REFERENCE, (whole, _code: string | undefined, n: string | undefined) => {
    const file = n === undefined ? undefined : minted[Number(n) - 1];
    return file === undefined ? whole : `](attachment:${file.id})`;
  });
}

/** One row per minted file, on `owner`'s node. */
export function recordFiles(
  tx: Tx,
  minted: readonly Minted[],
  owner: string,
  to: AttachedTo,
  node: string | null,
): string[] {
  return minted.map(({ id, upload, type }) => {
    tx.create(
      "attachments",
      {
        id,
        owner_id: owner,
        note_id: "note_id" in to ? to.note_id : null,
        run_id: "run_id" in to ? to.run_id : null,
        name: upload.name,
        type,
        size: upload.size,
        sha256: upload.sha256,
        created_at: tx.at,
        created_by: tx.author,
      },
      node,
    );
    return id;
  });
}

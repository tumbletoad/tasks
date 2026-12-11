// The files in a prompt bar and in the notes on their way from it, and their uploads. A file is
// uploaded the moment it is added, and kept (unsent.ts) by its upload once the store holds it:
// beside the draft, or in the note it went with, wherever it is when its upload ends. The tab
// holds its bytes until it is sent or taken out, so an upload that failed, or one the store no
// longer holds, is sent again without asking. An upload belongs to the tab, not to the window it
// started in. A file a reload or another tab knows only by its name is asked for again.
// Everything here names a file by its ID (attach.ts).
import { useMemo, useSyncExternalStore } from "react";
import { ATTACHMENT_MAX_BYTES } from "@ttasks/contracts/limits";
import { requestId, type Api } from "../api.ts";
import { changeFile, keepDraftFiles, readDraftFiles, readFile, useDraftFiles } from "../unsent.ts";
import type { Pixels } from "@ttasks/contracts/pictures";
import { fileName, nextSlot, pictureSize, thumbnail, type DraftFile } from "./attach.ts";

/** A file whose bytes this tab holds, and how its last upload went. */
interface Held {
  readonly bytes: Blob;
  readonly state: "uploading" | "done" | "failed";
  readonly error?: unknown;
}

/** By the file's ID. */
const held = new Map<string, Held>();
const listeners = new Set<() => void>();
let version = 0;

function tell(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

/** An upload of this tab began or ended. */
export function onUploads(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Draws again when an upload of this tab begins or ends. */
export const useUploads = (): number => useSyncExternalStore(onUploads, () => version);

/** Uploads `bytes` as the file `id`: kept, wherever the file is, when the store holds them. */
function upload(api: Api, space: string, owner: string, id: string, bytes: Blob): void {
  held.set(id, { bytes, state: "uploading" });
  tell();
  const settle = (next: Held) => {
    // Only this upload's own end: the file may have been taken out, or sent again, meanwhile.
    if (held.get(id)?.bytes === bytes) held.set(id, next);
    tell();
  };
  api.uploadFile(bytes).then(
    (stored) => {
      changeFile(space, owner, id, (file) => ({ ...file, upload: stored }));
      settle({ bytes, state: "done" });
    },
    (error: unknown) => {
      settle({ bytes, state: "failed", error });
    },
  );
}

/** Uploads `bytes` as the file `id`, and draws a picture's small copy beside it. */
function start(api: Api, space: string, owner: string, id: string, bytes: Blob): void {
  void thumbnail(bytes).then((thumb) => {
    if (thumb !== undefined) changeFile(space, owner, id, (file) => ({ ...file, thumb }));
  });
  upload(api, space, owner, id, bytes);
}

/** A file as the person sees it: as kept, and how its upload stands here. */
export type BarFile = DraftFile &
  (
    | { readonly state: "kept" | "uploading" }
    | { readonly state: "failed"; readonly error: unknown }
    /** Known by its name only: the tab has no bytes of it, and the store holds no upload. */
    | { readonly state: "missing" }
  );

export function barFile(file: DraftFile): BarFile {
  const here = held.get(file.id);
  if (here?.state === "uploading") return { ...file, state: "uploading" };
  if (file.upload !== undefined) return { ...file, state: "kept" };
  if (here?.state === "failed") return { ...file, state: "failed", error: here.error };
  return { ...file, state: "missing" };
}

/** The file `id` of `owner`, beside its draft or in a note on its way, as it stands now. */
export function fileNow(space: string, owner: string, id: string): BarFile | undefined {
  const file = readFile(space, owner, id);
  return file === undefined ? undefined : barFile(file);
}

const fits = (bytes: File, tooLarge: (name: string) => void): boolean => {
  if (bytes.size <= ATTACHMENT_MAX_BYTES) return true;
  tooLarge(fileName(bytes.name));
  return false;
};

const fileOf = (
  bytes: File,
  slot: number,
  inline: boolean,
  pixels: Pixels | undefined,
): DraftFile => ({
  id: requestId(),
  slot,
  name: fileName(bytes.name),
  type: bytes.type,
  size: bytes.size,
  inline,
  ...pixels,
});

/** Uploads a failed file again, from the bytes this tab holds. */
export function uploadAgain(api: Api, space: string, owner: string, id: string): void {
  const here = held.get(id);
  if (here !== undefined) upload(api, space, owner, id, here.bytes);
}

/**
 * Puts `bytes` in place of the file `id`, as a file of its own in the same place: in the draft's
 * text, or among a note's files. A file larger than a file may be is not taken.
 */
export function replaceFile(
  api: Api,
  space: string,
  owner: string,
  id: string,
  bytes: File,
  tooLarge: (name: string) => void,
): void {
  const was = readFile(space, owner, id);
  if (was === undefined || !fits(bytes, tooLarge)) return;
  // The file stands in its place at once, as what sends a waiting note reads it right after.
  const next = fileOf(bytes, was.slot, was.inline, undefined);
  held.delete(id);
  changeFile(space, owner, id, () => next);
  start(api, space, owner, next.id, bytes);
  void pictureSize(bytes).then((pixels) => {
    if (pixels !== undefined) changeFile(space, owner, next.id, (file) => ({ ...file, ...pixels }));
  });
}

/** The store no longer holds the upload of `id`: it goes again, or is asked for. */
export function loseUpload(api: Api, space: string, owner: string, id: string): void {
  changeFile(space, owner, id, (file) => {
    const next = { ...file };
    delete next.upload;
    return next;
  });
  const here = held.get(id);
  if (here !== undefined) upload(api, space, owner, id, here.bytes);
  else tell();
}

/** The bytes this tab holds of the file `id`, while it holds them. */
export const heldBytes = (id: string): Blob | undefined => held.get(id)?.bytes;

/** The files went with a note or a run, or were discarded with one: this tab lets go of their bytes. */
export function dropBytes(ids: readonly string[]): void {
  for (const id of ids) held.delete(id);
  tell();
}

/** What the files above a box or a note's words do. */
export interface FileActions {
  /** Uploads a failed file again. */
  readonly again: (id: string) => void;
  /** Puts `bytes` in place of the file `id`, as a file of its own in the same place. */
  readonly replace: (id: string, bytes: File) => void;
}

export interface Bar extends FileActions {
  /** Every file kept beside the draft, a pasted one whose chip went included. */
  readonly files: readonly BarFile[];
  /** The files as they stand this moment, for what acts before the next drawing. */
  readonly now: () => BarFile[];
  /**
   * Adds files, each uploaded at once: the slots they take, in their order. A file larger than a
   * file may be is not added: `tooLarge` hears its name. `sizes` are the pictures' sizes, in the
   * list's order, when they were read.
   */
  readonly add: (
    list: readonly File[],
    inline: boolean,
    sizes?: readonly (Pixels | undefined)[],
  ) => number[];
  readonly remove: (id: string) => void;
  /** The files left the draft with a note: their bytes stay for their uploads. */
  readonly moved: (ids: readonly string[]) => void;
}

/** The files of `owner`'s bar, kept current as this tab and the others change them. */
export function useBar(
  api: Api,
  space: string,
  owner: string,
  tooLarge: (name: string) => void,
): Bar {
  const kept = useDraftFiles(space, owner);
  const known = useUploads();
  const files = useMemo(
    () => kept.map(barFile),
    // `known` is how the tab's uploads stand: a change of it is a change of the files.
    [kept, known],
  );

  return {
    files,
    now: () => readDraftFiles(space, owner).map(barFile),
    add: (list, inline, sizes = []) => {
      const now = readDraftFiles(space, owner);
      const added = list
        .map((bytes, i) => ({ bytes, pixels: sizes[i] }))
        .filter(({ bytes }) => fits(bytes, tooLarge))
        .map(({ bytes, pixels }, i) => ({
          bytes,
          file: fileOf(bytes, nextSlot(now) + i, inline, pixels),
        }));
      keepDraftFiles(space, owner, [...now, ...added.map(({ file }) => file)]);
      for (const { bytes, file } of added) start(api, space, owner, file.id, bytes);
      return added.map(({ file }) => file.slot);
    },
    remove: (id) => {
      held.delete(id);
      keepDraftFiles(
        space,
        owner,
        readDraftFiles(space, owner).filter((file) => file.id !== id),
      );
      tell();
    },
    moved: (ids) => {
      keepDraftFiles(
        space,
        owner,
        readDraftFiles(space, owner).filter((file) => !ids.includes(file.id)),
      );
    },
    again: (id) => {
      uploadAgain(api, space, owner, id);
    },
    replace: (id, bytes) => {
      replaceFile(api, space, owner, id, bytes, tooLarge);
    },
  };
}

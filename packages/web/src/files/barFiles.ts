// The files in a prompt bar and their uploads. A file is uploaded the moment it is added, and the
// draft keeps it (unsent.ts) by its upload once the store holds it. The tab holds its bytes until
// it is sent or taken out, so an upload that failed, or one the store no longer holds, is sent
// again without asking. An upload belongs to the tab, not to the window it started in: one still
// under way when the window closes is kept when it is done. A file a reload or another tab knows
// only by its name is asked for again. Everything here names a file by its ID (attach.ts).
import { useMemo, useSyncExternalStore } from "react";
import { ATTACHMENT_MAX_BYTES } from "@ttasks/contracts/limits";
import { requestId, type Api } from "../api.ts";
import { keepDraftFiles, readDraftFiles, useDraftFiles } from "../unsent.ts";
import { fileName, nextSlot, thumbnail, type DraftFile } from "./attach.ts";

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

const hear = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Changes the kept file `id` with `to`, if the draft still holds it. */
function change(
  space: string,
  owner: string,
  id: string,
  to: (file: DraftFile) => DraftFile,
): void {
  const files = readDraftFiles(space, owner);
  if (!files.some((file) => file.id === id)) return;
  keepDraftFiles(
    space,
    owner,
    files.map((file) => (file.id === id ? to(file) : file)),
  );
}

/** Uploads `bytes` as the file `id`: kept when the store holds them. */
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
      change(space, owner, id, (file) => ({ ...file, upload: stored }));
      settle({ bytes, state: "done" });
    },
    (error: unknown) => {
      settle({ bytes, state: "failed", error });
    },
  );
}

/** A picture's small copy, kept beside the file once drawn. */
function drawThumb(space: string, owner: string, id: string, bytes: Blob): void {
  void thumbnail(bytes).then((thumb) => {
    if (thumb !== undefined) change(space, owner, id, (file) => ({ ...file, thumb }));
  });
}

/** A file in the bar as the person sees it: as kept, and how its upload stands here. */
export type BarFile = DraftFile &
  (
    | { readonly state: "kept" | "uploading" }
    | { readonly state: "failed"; readonly error: unknown }
    /** Known by its name only: the tab has no bytes of it, and the store holds no upload. */
    | { readonly state: "missing" }
  );

function barFile(file: DraftFile): BarFile {
  const here = held.get(file.id);
  if (here?.state === "uploading") return { ...file, state: "uploading" };
  if (file.upload !== undefined) return { ...file, state: "kept" };
  if (here?.state === "failed") return { ...file, state: "failed", error: here.error };
  return { ...file, state: "missing" };
}

export interface Bar {
  /** Every file kept beside the draft, a pasted one whose chip went included. */
  readonly files: readonly BarFile[];
  /** The files as they stand this moment, for what acts before the next drawing. */
  readonly now: () => BarFile[];
  /**
   * Adds files, each uploaded at once: the slots they take, in their order. A file larger than a
   * file may be is not added: `tooLarge` hears its name.
   */
  readonly add: (list: readonly File[], inline: boolean) => number[];
  readonly remove: (id: string) => void;
  /** Uploads a failed file again. */
  readonly again: (id: string) => void;
  /** Puts `bytes` in place of the file `id`, as a file of its own in the same place in the text. */
  readonly replace: (id: string, bytes: File) => void;
  /** The store no longer holds the upload of `id`: it goes again, or is asked for. */
  readonly lost: (id: string) => void;
  /** The files went with a note or a run: this tab lets go of their bytes. */
  readonly sent: (ids: readonly string[]) => void;
}

/** The files of `owner`'s bar, kept current as this tab and the others change them. */
export function useBar(
  api: Api,
  space: string,
  owner: string,
  tooLarge: (name: string) => void,
): Bar {
  const kept = useDraftFiles(space, owner);
  const known = useSyncExternalStore(hear, () => version);
  const files = useMemo(
    () => kept.map(barFile),
    // `known` is how the tab's uploads stand: a change of it is a change of the files.
    [kept, known],
  );

  const fits = (bytes: File): boolean => {
    if (bytes.size <= ATTACHMENT_MAX_BYTES) return true;
    tooLarge(fileName(bytes.name));
    return false;
  };
  const start = (id: string, bytes: Blob) => {
    drawThumb(space, owner, id, bytes);
    upload(api, space, owner, id, bytes);
  };
  const fileOf = (bytes: File, slot: number, inline: boolean): DraftFile => ({
    id: requestId(),
    slot,
    name: fileName(bytes.name),
    type: bytes.type,
    size: bytes.size,
    inline,
  });

  return {
    files,
    now: () => readDraftFiles(space, owner).map(barFile),
    add: (list, inline) => {
      const now = readDraftFiles(space, owner);
      const added = list
        .filter(fits)
        .map((bytes, i) => ({ bytes, file: fileOf(bytes, nextSlot(now) + i, inline) }));
      keepDraftFiles(space, owner, [...now, ...added.map(({ file }) => file)]);
      for (const { bytes, file } of added) start(file.id, bytes);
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
    again: (id) => {
      const here = held.get(id);
      if (here !== undefined) upload(api, space, owner, id, here.bytes);
    },
    replace: (id, bytes) => {
      if (!fits(bytes)) return;
      const now = readDraftFiles(space, owner);
      const was = now.find((file) => file.id === id);
      if (was === undefined) return;
      const next = fileOf(bytes, was.slot, was.inline);
      held.delete(id);
      keepDraftFiles(
        space,
        owner,
        now.map((file) => (file.id === id ? next : file)),
      );
      start(next.id, bytes);
    },
    lost: (id) => {
      change(space, owner, id, (file) => {
        const next = { ...file };
        delete next.upload;
        return next;
      });
      const here = held.get(id);
      if (here !== undefined) upload(api, space, owner, id, here.bytes);
      else tell();
    },
    sent: (ids) => {
      for (const id of ids) held.delete(id);
      tell();
    },
  };
}

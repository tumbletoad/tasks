// The files in a prompt bar and their uploads. A file is uploaded the moment it is added, and the
// draft keeps it (unsent.ts) by its upload once the store holds it. The tab holds its bytes until
// it is sent or taken out, so an upload that failed, or one the store no longer holds, is sent
// again without asking. An upload belongs to the tab, not to the window it started in: one still
// under way when the window closes is kept when it is done. A file a reload or another tab knows
// only by its name is asked for again.
import { useMemo, useSyncExternalStore } from "react";
import { ATTACHMENT_MAX_BYTES } from "@ttasks/contracts/limits";
import type { Api } from "../api.ts";
import { keepDraftFiles, readDraftFiles, useDraftFiles } from "../unsent.ts";
import { fileName, nextSlot, thumbnail, type DraftFile } from "./attach.ts";

/** A file whose bytes this tab holds, and how its last upload went. */
interface Held {
  readonly bytes: Blob;
  readonly state: "uploading" | "done" | "failed";
  readonly error?: unknown;
}

const held = new Map<string, Held>();
const listeners = new Set<() => void>();
let version = 0;

const keyOf = (space: string, owner: string, slot: number) => `${space}.${owner}.${String(slot)}`;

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

/** Changes the kept file `slot` with `to`, if the draft still holds it. */
function change(
  space: string,
  owner: string,
  slot: number,
  to: (file: DraftFile) => DraftFile,
): void {
  const files = readDraftFiles(space, owner);
  if (!files.some((file) => file.slot === slot)) return;
  keepDraftFiles(
    space,
    owner,
    files.map((file) => (file.slot === slot ? to(file) : file)),
  );
}

/** Uploads `bytes` as the file `slot`: kept when the store holds them. */
function upload(api: Api, space: string, owner: string, slot: number, bytes: Blob): void {
  const key = keyOf(space, owner, slot);
  held.set(key, { bytes, state: "uploading" });
  tell();
  const settle = (next: Held) => {
    // Only this upload's own end: the file may have been replaced or taken out meanwhile.
    if (held.get(key)?.bytes === bytes) held.set(key, next);
    tell();
  };
  api.uploadFile(bytes).then(
    (stored) => {
      change(space, owner, slot, (file) => ({ ...file, upload: stored }));
      settle({ bytes, state: "done" });
    },
    (error: unknown) => {
      settle({ bytes, state: "failed", error });
    },
  );
}

/** A picture's small copy, kept beside the file once drawn. */
function drawThumb(space: string, owner: string, slot: number, bytes: Blob): void {
  void thumbnail(bytes).then((thumb) => {
    if (thumb !== undefined) change(space, owner, slot, (file) => ({ ...file, thumb }));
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

function barFile(space: string, owner: string, file: DraftFile): BarFile {
  const here = held.get(keyOf(space, owner, file.slot));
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
  readonly remove: (slot: number) => void;
  /** Uploads a failed file again. */
  readonly again: (slot: number) => void;
  /** Puts `bytes` in place of the file `slot`, which keeps its place in the text. */
  readonly replace: (slot: number, bytes: File) => void;
  /** The store no longer holds the upload of `slot`: it goes again, or is asked for. */
  readonly lost: (slot: number) => void;
  /** The files went with a note or a run: they leave the bar. */
  readonly sent: (slots: readonly number[]) => void;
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
    () => kept.map((file) => barFile(space, owner, file)),
    // `known` is how the tab's uploads stand: a change of it is a change of the files.
    [kept, known, space, owner],
  );

  const keep = (next: DraftFile[]) => {
    keepDraftFiles(space, owner, next);
  };
  const fits = (bytes: File): boolean => {
    if (bytes.size <= ATTACHMENT_MAX_BYTES) return true;
    tooLarge(fileName(bytes.name));
    return false;
  };
  const start = (slot: number, bytes: Blob) => {
    drawThumb(space, owner, slot, bytes);
    upload(api, space, owner, slot, bytes);
  };

  return {
    files,
    now: () => readDraftFiles(space, owner).map((file) => barFile(space, owner, file)),
    add: (list, inline) => {
      const now = readDraftFiles(space, owner);
      const added = list.filter(fits).map((bytes, i) => ({
        bytes,
        file: {
          slot: nextSlot(now) + i,
          name: fileName(bytes.name),
          type: bytes.type,
          size: bytes.size,
          inline,
        },
      }));
      keep([...now, ...added.map(({ file }) => file)]);
      for (const { bytes, file } of added) start(file.slot, bytes);
      return added.map(({ file }) => file.slot);
    },
    remove: (slot) => {
      held.delete(keyOf(space, owner, slot));
      keep(readDraftFiles(space, owner).filter((file) => file.slot !== slot));
      tell();
    },
    again: (slot) => {
      const here = held.get(keyOf(space, owner, slot));
      if (here !== undefined) upload(api, space, owner, slot, here.bytes);
    },
    replace: (slot, bytes) => {
      if (!fits(bytes)) return;
      change(space, owner, slot, ({ inline }) => ({
        slot,
        inline,
        name: fileName(bytes.name),
        type: bytes.type,
        size: bytes.size,
      }));
      start(slot, bytes);
    },
    lost: (slot) => {
      change(space, owner, slot, (file) => {
        const next = { ...file };
        delete next.upload;
        return next;
      });
      const here = held.get(keyOf(space, owner, slot));
      if (here !== undefined) upload(api, space, owner, slot, here.bytes);
    },
    sent: (slots) => {
      for (const slot of slots) held.delete(keyOf(space, owner, slot));
      keep(readDraftFiles(space, owner).filter((file) => !slots.includes(file.slot)));
      tell();
    },
  };
}

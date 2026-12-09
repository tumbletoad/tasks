// The files an entry carries, as the page shows them. Their bytes come from the service with the
// tab's sign-in (`Api.readFile`) and are shown from `blob:` addresses: a file's ID always names the
// same bytes, so what was read once is kept for the tab, up to KEPT_BYTES.
import type { Api } from "../api.ts";

/** A file as an entry lists it. */
export interface EntryFile {
  readonly id: string;
  readonly name: string;
  /** A picture's image/png, jpeg, gif or webp; else application/octet-stream. */
  readonly type: string;
  readonly size: number;
}

/** What a text names a file by at a place in it: `](attachment:at_…)`. */
const REFERENCE = /^attachment:(at_[0-9a-z]{26})$/u;

/** The ID a link's address names one of the entry's files by, if it does. */
export function referenced(url: string): string | undefined {
  return REFERENCE.exec(url)?.[1];
}

export const isPicture = (file: EntryFile): boolean => file.type.startsWith("image/");

/** The bytes of what was read, kept per tab: a picture shown again needs no second read. */
const KEPT_BYTES = 64 * 1024 * 1024;

interface Kept {
  readonly read: Promise<Blob>;
  /** Its bytes once read; 0 until then. */
  size: number;
}

const kept = new WeakMap<Api, Map<string, Kept>>();

/**
 * The file's bytes, typed as it is. A file the space lost rejects with the service's `not_found`;
 * a failure is not kept, so the next try reads again.
 */
export function fileBlob(api: Api, id: string, type: string): Promise<Blob> {
  let tab = kept.get(api);
  if (tab === undefined) kept.set(api, (tab = new Map<string, Kept>()));
  const known = tab.get(id);
  if (known !== undefined) {
    // The newest read goes last: the oldest is let go first.
    tab.delete(id);
    tab.set(id, known);
    return known.read;
  }
  const entry: Kept = {
    read: api.readFile(id).then((bytes) => new Blob([bytes], { type })),
    size: 0,
  };
  tab.set(id, entry);
  entry.read.then(
    (blob) => {
      entry.size = blob.size;
      let total = [...tab.values()].reduce((sum, one) => sum + one.size, 0);
      for (const [id, one] of tab) {
        if (total <= KEPT_BYTES || one === entry) break;
        tab.delete(id);
        total -= one.size;
      }
    },
    () => {
      if (tab.get(id) === entry) tab.delete(id);
    },
  );
  return entry.read;
}

/** Whether a read failed because the space lost the file's bytes. */
export function isLost(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === "not_found";
}

/** Hands the file to the browser to save, under its own name. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  // The download has taken the bytes once the click returns; the address may go after a moment.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

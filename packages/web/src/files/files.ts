// The files an entry carries or a text places, as the page shows them. Their bytes come from the
// service with the tab's sign-in (`Api.readFile`), typed as the picture they are or as plain bytes,
// and are shown from `blob:` addresses. A file's ID always names the
// same bytes, so what was read is kept for the tab, never more than KEPT_BYTES, and a read nobody
// waits for any more is dropped.
import { FILES_PER_CALL } from "@ttasks/contracts/limits";
import type { Api } from "../api.ts";
import { asked } from "../store/asked.ts";

/** A file as an entry lists it. */
export interface EntryFile {
  readonly id: string;
  readonly name: string;
  /** A picture's image/png, jpeg, gif or webp; else application/octet-stream. */
  readonly type: string;
  readonly size: number;
  /** A picture's size as shown, when the space knows it: its place is kept before it arrives. */
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

export const isPicture = (file: EntryFile): boolean => file.type.startsWith("image/");

/** What the side panel shows a file as, by its name's ending. */
export type FileView = "markdown" | "text" | "picture";

const VIEWS: ReadonlyMap<string, FileView> = new Map<string, FileView>([
  ...["md", "markdown"].map((end) => [end, "markdown"] as const),
  ...[
    "txt",
    "log",
    "csv",
    "tsv",
    "json",
    "jsonl",
    "yaml",
    "yml",
    "toml",
    "xml",
    "ini",
    "diff",
    "patch",
  ].map((end) => [end, "text"] as const),
  ...["png", "jpg", "jpeg", "gif", "webp"].map((end) => [end, "picture"] as const),
]);

/** How the panel shows a file named `name`: none for a file it cannot show. */
export const viewOf = (name: string): FileView | undefined =>
  VIEWS.get(/\.([^.]+)$/u.exec(name)?.[1]?.toLowerCase() ?? "");

/** How the panel shows `file`; a picture only when the space holds it as one. */
export function panelView(file: EntryFile): FileView | undefined {
  const view = viewOf(file.name);
  return view === undefined || (view === "picture") === isPicture(file) ? view : undefined;
}

/** The most bytes a tab keeps of what it read. */
const KEPT_BYTES = 64 * 1024 * 1024;

/** A read under way: what it gives, how to drop it, and how many wait for it. */
interface Reading {
  readonly blob: Promise<Blob>;
  readonly stop: AbortController;
  waiting: number;
}

interface Tab {
  /** What was read, the least recently used first. */
  readonly kept: Map<string, Blob>;
  readonly reading: Map<string, Reading>;
}

const tabs = new WeakMap<Api, Tab>();

/** A file's bytes as one caller waits for them, and its way to stop waiting. */
export interface FileRead {
  /** The bytes, typed as the service serves them. A file the space lost rejects with `not_found`. */
  readonly blob: Promise<Blob>;
  /** The caller no longer waits: a read nobody else waits for is dropped. */
  readonly leave: () => void;
}

export function readFile(api: Api, id: string): FileRead {
  let tab = tabs.get(api);
  if (tab === undefined) tabs.set(api, (tab = { kept: new Map(), reading: new Map() }));
  const { kept, reading } = tab;
  const known = kept.get(id);
  if (known !== undefined) {
    // The newest use goes last: the least recently used is let go first.
    kept.delete(id);
    kept.set(id, known);
    return { blob: Promise.resolve(known), leave: () => undefined };
  }
  let under = reading.get(id);
  if (under === undefined) {
    const stop = new AbortController();
    const blob = api.readFile(id, stop.signal);
    const started: Reading = { blob, stop, waiting: 0 };
    under = started;
    reading.set(id, started);
    blob.then(
      (read) => {
        if (reading.get(id) === started) reading.delete(id);
        keep(kept, id, read);
      },
      () => {
        if (reading.get(id) === started) reading.delete(id);
      },
    );
  }
  const waited = under;
  waited.waiting += 1;
  let left = false;
  return {
    blob: waited.blob,
    leave: () => {
      if (left) return;
      left = true;
      waited.waiting -= 1;
      if (waited.waiting === 0 && reading.get(id) === waited) {
        reading.delete(id);
        waited.stop.abort();
      }
    },
  };
}

/** Keeps what was read, letting go of the least recently used until all of it fits. */
function keep(kept: Map<string, Blob>, id: string, blob: Blob): void {
  kept.set(id, blob);
  let total = 0;
  for (const one of kept.values()) total += one.size;
  for (const [other, one] of kept) {
    if (total <= KEPT_BYTES) break;
    kept.delete(other);
    total -= one.size;
  }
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

/**
 * The files the IDs name, as the space holds them: undefined while it is asked, null for an ID
 * the space has no file for.
 */
export const useFileFacts = asked<EntryFile>(
  async (api, ids) =>
    new Map((await api.client.file.list({ files: [...ids] })).files.map((file) => [file.id, file])),
  FILES_PER_CALL,
);

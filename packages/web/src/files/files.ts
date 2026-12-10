// The files an entry carries or a text places, as the page shows them. Their bytes come from the
// service with the tab's sign-in (`Api.readFile`), typed as the picture they are or as plain bytes,
// and are shown from `blob:` addresses. A file's ID always names the
// same bytes, so what was read is kept for the tab, never more than KEPT_BYTES, and a read nobody
// waits for any more is dropped.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { FILES_PER_CALL } from "@ttasks/contracts/limits";
import type { Api } from "../api.ts";

/** A file as an entry lists it. */
export interface EntryFile {
  readonly id: string;
  readonly name: string;
  /** A picture's image/png, jpeg, gif or webp; else application/octet-stream. */
  readonly type: string;
  readonly size: number;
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

/** What the space holds of the files texts name by ID, for the tab: null where it holds none. */
interface Facts {
  readonly known: Map<string, EntryFile | null>;
  readonly asked: Set<string>;
  /** IDs whose last question failed: they read as text until an answer comes. */
  readonly missed: Set<string>;
  readonly listeners: Set<() => void>;
  version: number;
}

const facts = new WeakMap<Api, Facts>();

/** Where there is no service to ask: a text drawn outside a space's session. */
const NO_FACTS: Facts = {
  known: new Map(),
  asked: new Set(),
  missed: new Set(),
  listeners: new Set(),
  version: 0,
};

function factsOf(api: Api): Facts {
  let found = facts.get(api);
  if (found === undefined) {
    found = {
      known: new Map(),
      asked: new Set(),
      missed: new Set(),
      listeners: new Set(),
      version: 0,
    };
    facts.set(api, found);
  }
  return found;
}

/**
 * Asks the service about the IDs it has not answered for yet; an ID never names other bytes, so an
 * answer is kept. A question that failed is asked again when a text naming the ID is drawn again.
 */
function ask(api: Api, of: Facts, ids: readonly string[]): void {
  const fresh = [...new Set(ids)].filter((id) => !of.known.has(id) && !of.asked.has(id));
  for (let at = 0; at < fresh.length; at += FILES_PER_CALL) {
    const part = fresh.slice(at, at + FILES_PER_CALL);
    for (const id of part) of.asked.add(id);
    const settle = (files: readonly EntryFile[] | undefined) => {
      for (const id of part) {
        of.asked.delete(id);
        if (files === undefined) {
          of.missed.add(id);
        } else {
          of.missed.delete(id);
          of.known.set(id, files.find((file) => file.id === id) ?? null);
        }
      }
      of.version += 1;
      for (const listener of [...of.listeners]) listener();
    };
    api.client.file.list({ files: part }).then(
      (said) => {
        settle(said.files);
      },
      () => {
        settle(undefined);
      },
    );
  }
}

/**
 * The files the IDs name, as the space holds them: undefined while it is asked, null for an ID
 * the space has no file for.
 */
export function useFileFacts(
  api: Api | undefined,
  ids: readonly string[],
): ReadonlyMap<string, EntryFile | null> {
  const of = api === undefined ? NO_FACTS : factsOf(api);
  const key = ids.join(",");
  const version = useSyncExternalStore(
    (listener) => {
      of.listeners.add(listener);
      return () => {
        of.listeners.delete(listener);
      };
    },
    () => of.version,
    () => of.version,
  );
  useEffect(() => {
    if (api !== undefined && key !== "") ask(api, of, key.split(","));
  }, [api, of, key]);
  return useMemo(() => {
    const out = new Map<string, EntryFile | null>();
    for (const id of key === "" ? [] : key.split(",")) {
      const known = of.known.get(id);
      if (known !== undefined) out.set(id, known);
      else if (of.missed.has(id)) out.set(id, null);
    }
    return out;
    // `version` is when the tab learned more.
  }, [of, key, version]);
}

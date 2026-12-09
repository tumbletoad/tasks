// What a press sent from a task's box and has no answer for yet. It waits for its files' uploads
// and then goes, whatever window shows: closing a window or following a step stops nothing. A
// note waits in the browser's store of unsent writes (unsent.ts) with its files, so a reload keeps
// it; a run's words and files stay in the box until it is queued. Only the tab that holds a file's
// bytes uploads it, so only that tab sends what waits for it (files/barFiles.ts).
import { useSyncExternalStore } from "react";
import { fileNow, onUploads, type BarFile } from "../files/barFiles.ts";

/** What waits, or went and waits for its answer. */
export interface Going {
  readonly space: string;
  readonly owner: string;
  /** A note's request ID, or `RUN`. */
  readonly key: string;
  /** Its files' IDs, in their order. */
  readonly files: readonly string[];
  /** Sent: waiting for its answer, no longer for its uploads. */
  readonly sent: boolean;
}

/** The key of a task's run that waits: one at a time from a task's box. */
export const RUN = "run";

interface Entry extends Going {
  /**
   * Sends it with its files, all uploaded: settles with the answer, or with "again" when it waits
   * for a file again (the store no longer held its upload).
   */
  readonly go: (files: readonly BarFile[]) => Promise<"again" | undefined>;
  /** A file of it did not upload, or is no longer known: it does not go. */
  readonly stop: (file: BarFile | undefined) => void;
}

const going = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

const nameOf = (space: string, owner: string, key: string) => `${space}\n${owner}\n${key}`;

/** Sends what each entry holds once none of its files uploads any more. */
function check(): void {
  for (const [name, entry] of going) {
    if (entry.sent) continue;
    const files = entry.files.map((id) => fileNow(entry.space, entry.owner, id));
    if (files.some((file) => file?.state === "uploading")) continue;
    const ready = files.filter((file): file is BarFile => file?.state === "kept");
    if (ready.length < files.length) {
      going.delete(name);
      changed();
      entry.stop(files.find((file) => file?.state !== "kept"));
      continue;
    }
    const sent: Entry = { ...entry, sent: true };
    going.set(name, sent);
    changed();
    const settle = (again: boolean) => {
      if (going.get(name) !== sent) return;
      if (again) going.set(name, entry);
      else going.delete(name);
      changed();
      if (again) check();
    };
    entry.go(ready).then(
      (answer) => {
        settle(answer === "again");
      },
      () => {
        settle(false);
      },
    );
  }
}

onUploads(check);

/**
 * Sends with `go` once the files `files` of `owner` are uploaded; `stop` hears the first that did
 * not upload. What is already sent under `key` and waits for its answer is not sent twice.
 */
export function send(what: Omit<Going, "sent">, go: Entry["go"], stop: Entry["stop"]): void {
  const name = nameOf(what.space, what.owner, what.key);
  if (going.get(name)?.sent === true) return;
  going.set(name, { ...what, sent: false, go, stop });
  changed();
  check();
}

const hear = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** What waits or went from `owner`'s box, kept current. */
export function useGoing(space: string, owner: string): readonly Going[] {
  useSyncExternalStore(hear, () => version);
  return [...going.values()].filter((entry) => entry.space === space && entry.owner === owner);
}

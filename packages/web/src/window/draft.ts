// What is written in a window for a thing that does not exist yet (a new task, a new routine): kept
// per space for the tab (kept.ts) as soon as it differs from what the window opens with, so closing
// the window, Back and a reload lose nothing typed or chosen. Discard lets it go, and its toast's
// Undo brings it back until new words are kept, which it would replace; making the thing lets go of
// what was sent, unless more was typed since. A
// window that is open follows what is kept for it from outside its own typing: Undo after the window
// was closed and opened again, the quick add's words handed over.
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { useToast } from "../app/frame.ts";
import { tabKept, type Kept } from "../kept.ts";

/** The draft as written down: what it holds, without what holds nothing, in one order. */
const written = (draft: object): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(draft)
        .filter(([, value]) => value !== "" && value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );

/** The kept draft under `name`, read by its shape: what storage gives back is untrusted. */
export function readKept<T>(
  name: string,
  read: (value: Record<string, unknown>) => T,
  kept: Kept = tabKept,
): T | undefined {
  const value = kept.json(name);
  return typeof value === "object" && value !== null
    ? read(value as Record<string, unknown>)
    : undefined;
}

/** The open windows' drafts by their names, each told when its kept value is set from outside. */
const open = new Map<string, Set<() => void>>();

/**
 * Keeps the draft, or lets it go when it holds nothing a person typed or chose; a window open on it
 * then shows it.
 */
export function keepKept(
  name: string,
  draft: object | undefined,
  blank: object,
  kept: Kept = tabKept,
): void {
  store(name, draft, written(blank), kept);
  for (const told of open.get(name) ?? []) told();
}

/** The Discard toasts whose Undo still stands, by their drafts' names. */
const undos = new Map<string, AbortController>();

function store(name: string, draft: object | undefined, empty: string, kept: Kept): void {
  const value = draft === undefined || written(draft) === empty ? undefined : written(draft);
  if (value !== undefined) {
    undos.get(name)?.abort();
    undos.delete(name);
  }
  if (kept.read(name) !== value) kept.keep(name, value);
}

export interface WindowDraft<T> {
  readonly draft: T;
  readonly setDraft: Dispatch<SetStateAction<T>>;
  /** Nothing typed or chosen. */
  readonly blank: boolean;
  /** Keeps it now, before the render that would: what an answer compares with is on record. */
  readonly keep: (draft: T) => void;
  /** Empties it, the focus back at the start, with an Undo in the toast that says `said`. */
  readonly discard: (said: string) => void;
  /** After the thing was made from `sent`: lets the draft go unless it changed since. */
  readonly letGo: (sent: T) => boolean;
}

export function useWindowDraft<T extends object>({
  name,
  read,
  blank,
  start,
}: {
  /** Its name in the tab's keeping: one per kind of thing and space. */
  readonly name: string;
  readonly read: (value: Record<string, unknown>) => T;
  /** What the window opens with. */
  readonly blank: T;
  /** The first field, which takes the focus after Discard. */
  readonly start: RefObject<HTMLElement | null>;
}): WindowDraft<T> {
  const say = useToast();
  const [draft, setDraft] = useState<T>(() => readKept(name, read) ?? blank);
  const empty = written(blank);
  useEffect(() => {
    store(name, draft, empty, tabKept);
  }, [name, draft, empty]);
  const reading = useRef({ read, blank });
  reading.current = { read, blank };
  useEffect(() => {
    const told = () => {
      const kept = tabKept.read(name) ?? empty;
      setDraft((before) =>
        written(before) === kept
          ? before
          : (readKept(name, reading.current.read) ?? reading.current.blank),
      );
    };
    const names = open.get(name) ?? new Set<() => void>();
    names.add(told);
    open.set(name, names);
    return () => {
      names.delete(told);
      if (names.size === 0) open.delete(name);
    };
  }, [name, empty]);
  return {
    draft,
    setDraft,
    blank: written(draft) === empty,
    keep: (next) => {
      keepKept(name, next, blank);
    },
    discard: (said) => {
      const before = draft;
      setDraft(blank);
      start.current?.focus();
      // Its Undo is the only way back to the words: kept until closed, in the plain look, or until
      // new words are kept.
      const undo = new AbortController();
      undos.set(name, undo);
      say(
        said,
        {
          label: { id: "toast.undo" },
          // Into the window open now, which may not be the one that discarded.
          run: () => {
            keepKept(name, before, blank);
          },
        },
        { plain: true, until: undo.signal },
      );
    },
    letGo: (sent) => {
      if (tabKept.read(name) !== written(sent)) return false;
      keepKept(name, undefined, blank);
      return true;
    },
  };
}

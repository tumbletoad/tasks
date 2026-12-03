// A key that waits for a second one, as `g` waits for a view's letter: until the next key, or
// until a moment passes, so a `g` pressed and left ends by itself.
import { createContext } from "react";

/**
 * `g` waits: the side menu draws its letters. Only then: a link holds its name alone otherwise,
 * for whatever reads the page's text.
 */
export const Going = createContext(false);

/** How long a key waits for its second: long enough to read the side menu's letter. */
export const WAIT_MS = 1500;

export interface Waiting {
  /** The key that waits, if one does; the wait ends here, as every next key ends it. */
  take(): string | undefined;
  /** `key` waits for a second one, from now. */
  start(key: string): void;
  /** Nothing waits any more. */
  stop(): void;
}

/** A wait that tells `onChange` the key that waits, or undefined once none does. */
export function waiting(onChange: (key: string | undefined) => void): Waiting {
  let held: string | undefined;
  let ends: ReturnType<typeof setTimeout> | undefined;
  const set = (key: string | undefined) => {
    clearTimeout(ends);
    if (key === held) return;
    held = key;
    onChange(key);
  };
  return {
    take() {
      const key = held;
      set(undefined);
      return key;
    },
    start(key) {
      set(key);
      ends = setTimeout(set, WAIT_MS, undefined);
    },
    stop() {
      set(undefined);
    },
  };
}

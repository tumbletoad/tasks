// The looks' clock as a test moves it (`lookClock` in ops/folders.ts): each look's limit falls due
// when the test moves the clock past it, so a test holds a look and never waits real seconds.
import { lookClock } from "../src/ops/folders.ts";

export interface HeldClock {
  /** Moves the clock on by `ms`: every look whose limit has come is given up. */
  advance(ms: number): void;
  /** Once only `n` looks are still waiting: the others have answered, however busy the machine. */
  waiting(n: number): Promise<void>;
  /** Gives the looks the process's own clock back. */
  restore(): void;
}

/** Gives every look of this process a clock the test moves, from 0. */
export function holdLookClock(): HeldClock {
  let now = 0;
  const limits = new Set<{ readonly at: number; readonly late: () => void }>();
  lookClock((ms, late) => {
    const limit = { at: now + ms, late };
    limits.add(limit);
    return () => {
      limits.delete(limit);
    };
  });
  return {
    advance: (ms) => {
      now += ms;
      for (const limit of [...limits]) {
        if (limit.at > now) continue;
        limits.delete(limit);
        limit.late();
      }
    },
    waiting: async (n) => {
      while (limits.size > n) await new Promise((resolve) => setImmediate(resolve));
    },
    restore: () => {
      lookClock();
    },
  };
}

/** Whether `promise` has settled once the event loop has run what is ready. */
export async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((resolve) => setImmediate(resolve));
  return done;
}

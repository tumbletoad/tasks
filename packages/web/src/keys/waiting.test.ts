// A key that waits for a second one (`g` before a view's letter) ends with the next key, or by
// itself after a moment, and tells the side menu each time.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WAIT_MS, waiting } from "./waiting.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("[A7.keys.waiting] a key waits until the next key or a moment, whichever comes first", () => {
  const told: (string | undefined)[] = [];
  const wait = waiting((key) => told.push(key));
  expect(wait.take()).toBeUndefined();
  expect(told).toEqual([]);

  // The next key takes it, and nothing waits after.
  wait.start("g");
  expect(wait.take()).toBe("g");
  expect(wait.take()).toBeUndefined();
  expect(told).toEqual(["g", undefined]);

  // Left alone, it ends by itself; a key after that finds nothing waiting.
  wait.start("g");
  vi.advanceTimersByTime(WAIT_MS - 1);
  expect(told).toEqual(["g", undefined, "g"]);
  vi.advanceTimersByTime(1);
  expect(told).toEqual(["g", undefined, "g", undefined]);
  expect(wait.take()).toBeUndefined();

  // A second g starts the moment again; stop ends it at once.
  wait.start("g");
  vi.advanceTimersByTime(WAIT_MS - 1);
  wait.start("g");
  vi.advanceTimersByTime(WAIT_MS - 1);
  expect(wait.take()).toBe("g");
  wait.start("g");
  wait.stop();
  vi.advanceTimersByTime(WAIT_MS);
  expect(told.at(-1)).toBeUndefined();
  expect(wait.take()).toBeUndefined();
});

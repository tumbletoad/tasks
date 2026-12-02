// A rename that Windows refuses for a moment, while another process has the file open or has just
// started it, goes through once the file is free; any other refusal stops it at once.
import { describe, expect, test } from "vitest";
import { renameWhenFree } from "./index.ts";

const refusal = (code: string) => Object.assign(new Error(code), { code });

/** A rename that refuses with `codes` in turn, then succeeds; it counts its calls. */
function refusing(...codes: string[]) {
  let calls = 0;
  return {
    calls: () => calls,
    rename: () => {
      const code = codes[calls];
      calls += 1;
      if (code !== undefined) throw refusal(code);
    },
  };
}

describe("[A2.files.rename-when-free] a rename waits for a file Windows holds for a moment", () => {
  test("a busy file is renamed once it is free", () => {
    const busy = refusing("EBUSY", "EPERM");
    renameWhenFree("a", "b", busy.rename);
    expect(busy.calls()).toBe(3);
  });

  test("another refusal stops it at once, and a file that stays busy stops it after a few tries", () => {
    const missing = refusing("ENOENT");
    expect(() => {
      renameWhenFree("a", "b", missing.rename);
    }).toThrow("ENOENT");
    expect(missing.calls()).toBe(1);
    const held = refusing("EBUSY", "EBUSY", "EBUSY", "EBUSY", "EBUSY", "EBUSY", "EBUSY");
    expect(() => {
      renameWhenFree("a", "b", held.rename);
    }).toThrow("EBUSY");
    expect(held.calls()).toBe(5);
  });
});

// The first opening advises the tutorial to a person who had no space of their own before it.
import { describe, expect, test } from "vitest";
import { ownBefore } from "./FirstOpening.tsx";

const sample = { name: "Sample", folder: "~/.ttasks/spaces/sample", shipped: true } as const;
const tutorial = { name: "Tutorial", folder: "~/.ttasks/spaces/tutorial", shipped: true } as const;
const work = { name: "Work", folder: "~/.ttasks/spaces/work" };

describe("[S7.tutorial.advised] the tutorial is advised by what the computer held before, and the spaces that come with the app are none of the person's", () => {
  test("a computer with only the spaces that come with the app is new, also when the person opens one of them", () => {
    expect(ownBefore([], undefined)).toBe("new");
    expect(ownBefore([sample, tutorial], undefined)).toBe("new");
    expect(ownBefore([sample, tutorial], sample.folder)).toBe("new");
  });

  test("a space of the person's own, found here or opened from a folder not found here, is had", () => {
    expect(ownBefore([sample, work], undefined)).toBe("had");
    expect(ownBefore([sample], "~/Documents/plans")).toBe("had");
  });
});

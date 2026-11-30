import { describe, expect, test } from "vitest";
import { changedSince, parseVerifyArgs, type Git } from "./verify-base.ts";

/** A fake git: answers by the joined argument list, null (failure) for anything else. */
const fakeGit =
  (answers: Record<string, string>): Git =>
  (args) =>
    answers[args.join(" ")] ?? null;

const A = "a".repeat(40);

describe("[A7.3.3.verify.base] verify's arguments, and the paths a change touched since a commit", () => {
  test("verify accepts --part, --shard and a bare --, and refuses any other argument", () => {
    expect(parseVerifyArgs([])).toEqual({ part: null, shard: null });
    expect(parseVerifyArgs(["--", "--part", "checks"])).toEqual({ part: "checks", shard: null });
    expect(parseVerifyArgs(["--part", "product", "--shard", "2/4"])).toEqual({
      part: "product",
      shard: "2/4",
    });
    expect(parseVerifyArgs(["--shard", "3/3", "--part", "product"])).toEqual({
      part: "product",
      shard: "3/3",
    });
    expect(() => parseVerifyArgs(["--lab"])).toThrow(/unknown argument "--lab"/);
    expect(() => parseVerifyArgs(["--part", "lab"])).toThrow(/--part takes one of/);
    expect(() => parseVerifyArgs(["--part", "tests"])).toThrow(/--part takes one of/);
    expect(() => parseVerifyArgs(["--part"])).toThrow(/--part takes one of/);
    for (const shard of ["0/4", "5/4", "1", "1/4x"]) {
      expect(() => parseVerifyArgs(["--part", "product", "--shard", shard])).toThrow(
        /--shard takes/,
      );
    }
    expect(() => parseVerifyArgs(["--shard", "1/2"])).toThrow(/--shard needs --part product/);
    expect(() => parseVerifyArgs(["--part", "checks", "--shard", "1/2"])).toThrow(/--shard needs/);
    // A wrapper that appends its own option must not silently replace the one it was given.
    expect(() => parseVerifyArgs(["--part", "product", "--part", "checks"])).toThrow(
      /--part is given twice: product and checks/,
    );
    expect(() =>
      parseVerifyArgs(["--part", "product", "--shard", "1/3", "--shard", "2/3"]),
    ).toThrow(/--shard is given twice: 1\/3 and 2\/3/);
    expect(
      parseVerifyArgs([
        "--part",
        "product",
        "--part",
        "product",
        "--shard",
        "1/3",
        "--shard",
        "1/3",
      ]),
    ).toEqual({ part: "product", shard: "1/3" });
  });

  test("changes are the diff against a commit plus untracked files", () => {
    const git = fakeGit({
      [`diff --name-only --no-renames -z ${A} --`]: "packages/brand/a.ts\0scripts/x.ts\0",
      "ls-files --others --exclude-standard -z": "docs/new.md\0",
    });
    expect(changedSince(git, A)).toEqual(["packages/brand/a.ts", "scripts/x.ts", "docs/new.md"]);
    expect(changedSince(fakeGit({}), A)).toBeNull();
  });
});

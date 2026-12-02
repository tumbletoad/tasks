// pnpm accept: the arguments, and the parts' tests.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { currentFolderOf, parseAcceptArgs, PARTS, unselected, versionFolderOf } from "./accept.ts";
import { repoRoot } from "./run.ts";
import { IDS_FILE, parseIds } from "./test-ids.ts";

describe("[A7.3.18.6.accept.parts] pnpm accept <part> --installed <folder>", () => {
  test("arguments", () => {
    expect(parseAcceptArgs(["build", "--installed", "dist/linux-x64"])).toEqual({
      part: "build",
      installed: "dist/linux-x64",
    });
    expect(parseAcceptArgs(["smoke", "--installed", "home"])).toEqual({
      part: "smoke",
      installed: "home",
    });
    expect(parseAcceptArgs(["nothing", "--installed", "home"])).toMatch(/^no part nothing\. usage/);
    expect(parseAcceptArgs(["build"])).toMatch(/^usage/);
    expect(parseAcceptArgs(["build", "--installed", "a", "b"])).toMatch(/^usage/);
  });

  test("every test ID a part runs is a listed one, so a test the part names cannot vanish", () => {
    // The test-ID check holds the list equal to the IDs the tests carry. A part naming an ID that
    // no test carries would run nothing and pass.
    const listed = new Set(parseIds(readFileSync(join(repoRoot, IDS_FILE), "utf8")).ids);
    for (const [part, ids] of Object.entries(PARTS)) {
      expect(ids.length, part).toBeGreaterThan(0);
      for (const id of ids) expect(listed.has(id), `${part}: ${id}`).toBe(true);
    }
  });

  test("a run fails for an ID of its part that no test of the run carries", () => {
    // An ID carried only by a Playwright test is listed, but the run's Vitest project has no test
    // for it: the part would pass without running anything for it.
    const ran = ["[A7.a] suite > case", "[A7.other] not selected"];
    expect(unselected("build", ["A7.a"], ran)).toEqual([]);
    expect(unselected("build", ["A7.a", "A7.browser-only"], ran)).toEqual([
      'build: no test of the product project carries "A7.browser-only", so nothing runs it',
    ]);
  });

  test("--installed names a version folder, or the one version folder inside a folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "ttasks-accept-"));
    try {
      const version = join(dir, "linux-x64", "0.1.0");
      mkdirSync(version, { recursive: true });
      writeFileSync(join(version, "manifest.json"), "{}");
      expect(versionFolderOf(version)).toBe(version);
      expect(versionFolderOf(join(dir, "linux-x64"))).toBe(version);
      mkdirSync(join(dir, "linux-x64", "0.2.0"));
      writeFileSync(join(dir, "linux-x64", "0.2.0", "manifest.json"), "{}");
      expect(versionFolderOf(join(dir, "linux-x64"))).toBeUndefined();
      expect(versionFolderOf(join(dir, "missing"))).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--installed names an install root by the version folder its current names", () => {
    const dir = mkdtempSync(join(tmpdir(), "ttasks-accept-root-"));
    try {
      const root = join(dir, "home");
      const version = join(root, "versions", "0.1.0");
      mkdirSync(version, { recursive: true });
      writeFileSync(join(version, "manifest.json"), "{}");
      expect(currentFolderOf(root)).toBeUndefined();
      writeFileSync(join(root, "home.marker"), "");
      if (process.platform === "win32") writeFileSync(join(root, "current"), "0.1.0");
      else symlinkSync("versions/0.1.0", join(root, "current"));
      expect(currentFolderOf(root)?.toLowerCase()).toBe(version.toLowerCase());
      expect(currentFolderOf(version)).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

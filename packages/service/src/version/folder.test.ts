// The version folder's manifest.json (A2 3.12.2): one format that the build writes and doctor,
// install and update check. Fixture files only, in a temporary folder.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  checkInstallAround,
  checkVersionFolder,
  isVersionName,
  ManifestError,
  parseManifest,
  placeLinks,
  readVersionManifest,
  serializeManifest,
  sha256File,
  writeVersionManifest,
  type ManifestFields,
} from "./folder.ts";

let work: string;
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "ttasks-manifest-"));
});
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

const FIELDS: ManifestFields = {
  version: "0.1.0-dev.7",
  build: "0123456789ab",
  platform: "linux-x64",
  node: "26.13.1",
  sqlite: "3.54.1",
  protocol: { min: 1, max: 1 },
};

let count = 0;
/** A small version folder with the given files, and no manifest yet. */
function folder(files: Record<string, string>): string {
  count += 1;
  const dir = join(work, `f${String(count)}`, "0.1.0-dev.7");
  for (const [path, text] of Object.entries(files)) {
    const file = join(dir, ...path.split("/"));
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
  return dir;
}

const FILES = {
  "bin/ttasks": "#!/bin/sh\n",
  "runtime/node": "fixture runtime\n",
  "lib/ttasks.mjs": "// fixture entry\n",
  "lib/chunks/cli.mjs": "// fixture chunk\n",
  LICENSE: "fixture licence\n",
};

describe("[A2.3.12.2.build.version-manifest] manifest.json lists every file of a version folder", () => {
  test("the writer lists every other file with its SHA-256, sorted, one per line", () => {
    const dir = folder(FILES);
    const manifest = writeVersionManifest(dir, FIELDS);
    expect(Object.keys(manifest.files)).toEqual([
      "LICENSE",
      "bin/ttasks",
      "lib/chunks/cli.mjs",
      "lib/ttasks.mjs",
      "runtime/node",
    ]);
    expect(manifest.files["runtime/node"]).toBe(sha256File(join(dir, "runtime", "node")));
    expect(manifest).toMatchObject({ format: 1, name: "ttasks", ...FIELDS });
    const text = serializeManifest(manifest);
    // The line form the POSIX install script reads with sed, and nothing else at that indent.
    const lines = text
      .split("\n")
      .filter((l) => /^ {4}"[A-Za-z0-9._/-]*": "[0-9a-f]{64}",?$/.test(l));
    expect(lines).toHaveLength(5);
    expect(text).toContain('\n  "version": "0.1.0-dev.7",\n');
    expect(text.endsWith("}\n")).toBe(true);
    expect(readVersionManifest(dir)).toEqual(manifest);
    expect(checkVersionFolder(dir)).toEqual([]);
  });

  test("the checker finds a changed, a missing, an extra and a linked file", () => {
    const dir = folder(FILES);
    writeVersionManifest(dir, FIELDS);
    writeFileSync(join(dir, "lib", "ttasks.mjs"), "// changed\n");
    rmSync(join(dir, "LICENSE"));
    writeFileSync(join(dir, "lib", "extra.mjs"), "");
    const problems = [
      "changed: lib/ttasks.mjs",
      "missing: LICENSE",
      "not in manifest.json: lib/extra.mjs",
    ];
    let linked = false;
    try {
      symlinkSync(join(dir, "runtime"), join(dir, "lib", "linked"), "junction");
      linked = true;
    } catch {
      // No right to make a link here: the other three still hold.
    }
    expect(checkVersionFolder(dir)).toEqual(
      linked ? ["linked: lib/linked", ...problems].sort() : problems,
    );
  });

  test("a file named like a property every object has is a file like any other", () => {
    // Listed: the writer keeps each, the parser reads each back, a change to one is found.
    const names = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"];
    const dir = folder({ ...FILES, ...Object.fromEntries(names.map((n) => [n, `${n}\n`])) });
    const manifest = writeVersionManifest(dir, FIELDS);
    for (const name of names) expect(Object.hasOwn(manifest.files, name), name).toBe(true);
    expect(Object.keys(readVersionManifest(dir).files)).toHaveLength(5 + names.length);
    expect(checkVersionFolder(dir)).toEqual([]);
    writeFileSync(join(dir, "__proto__"), "changed\n");
    expect(checkVersionFolder(dir)).toEqual(["changed: __proto__"]);

    // Not listed: an extra file of such a name is found like any other extra file.
    const plain = folder(FILES);
    writeVersionManifest(plain, FIELDS);
    for (const name of names) writeFileSync(join(plain, name), "");
    writeFileSync(join(plain, "lib", "constructor"), "");
    expect(checkVersionFolder(plain)).toEqual(
      [...names, "lib/constructor"].map((n) => `not in manifest.json: ${n}`).sort(),
    );
  });

  test("a manifest that is not exactly the format is refused", () => {
    const good = JSON.parse(
      serializeManifest({ format: 1, name: "ttasks", ...FIELDS, files: {} }),
    ) as Record<string, unknown>;
    const bad: Record<string, unknown>[] = [
      { ...good, format: 2 },
      { ...good, name: "other" },
      { ...good, version: "" },
      { ...good, build: "has space" },
      { ...good, protocol: { min: 1 } },
      { ...good, files: { "../escape": "0".repeat(64) } },
      { ...good, files: { "a/./b": "0".repeat(64) } },
      { ...good, files: { "/abs": "0".repeat(64) } },
      { ...good, files: { "two  spaces": "0".repeat(64) } },
      { ...good, files: { " leading": "0".repeat(64) } },
      { ...good, files: { "what?": "0".repeat(64) } },
      { ...good, files: { "manifest.json": "0".repeat(64) } },
      { ...good, files: { ok: "not a digest" } },
    ];
    for (const value of bad) {
      expect(() => parseManifest(JSON.stringify(value)), JSON.stringify(value)).toThrow(
        ManifestError,
      );
    }
    expect(() => parseManifest("{")).toThrow(ManifestError);
    expect(checkVersionFolder(folder({ a: "x" }))).toEqual(["manifest.json cannot be read"]);
  });

  test("the writer refuses a path the manifest cannot list", () => {
    expect(() => writeVersionManifest(folder({ "what?.txt": "x" }), FIELDS)).toThrow(ManifestError);
  });

  test("current must name an installed version, and Windows needs both stable launchers", () => {
    const root = join(work, "install");
    const v1 = join(root, "versions", "0.1.0");
    mkdirSync(v1, { recursive: true });
    writeFileSync(join(v1, "manifest.json"), "{}");
    // No current: a candidate in a fresh install.
    expect(checkInstallAround(v1, "linux")).toEqual([]);
    writeFileSync(join(root, "current"), "0.1.0");
    expect(checkInstallAround(v1, "win32")).toEqual([]);
    writeFileSync(join(root, "current"), "0.2.0");
    expect(checkInstallAround(v1, "linux")).toEqual([
      "current names 0.2.0, which is not installed",
    ]);
    writeFileSync(join(root, "current"), "../escape");
    expect(checkInstallAround(v1, "linux")).toEqual(["current does not name a version"]);
    writeFileSync(join(root, "current"), "0.1.0");
    // A TTASKS_HOME install keeps its command folder in its root.
    writeFileSync(join(root, "home.marker"), "");
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "bin", "ttasks.exe"), "");
    expect(checkInstallAround(v1, "win32")).toEqual(["missing stable launcher: bin/ttasksw.exe"]);
    expect(checkInstallAround(v1, "linux")).toEqual([]);
    // A version folder outside versions/ is no install's.
    expect(checkInstallAround(join(work, "loose", "0.1.0"), "win32")).toEqual([]);
  });

  test("the daily install's stable launchers are in the command folder beside share", () => {
    // ~/.local/share/ttasks with its command folder ~/.local/bin (A2 3.2.1).
    const local = join(work, "home", ".local");
    const root = join(local, "share", "ttasks");
    const v1 = join(root, "versions", "0.1.0");
    mkdirSync(v1, { recursive: true });
    writeFileSync(join(v1, "manifest.json"), "{}");
    writeFileSync(join(root, "current"), "0.1.0");
    // No command folder yet: nothing to check.
    expect(checkInstallAround(v1, "win32")).toEqual([]);
    mkdirSync(join(local, "bin"));
    writeFileSync(join(local, "bin", "ttasksw.exe"), "");
    expect(checkInstallAround(v1, "win32")).toEqual(["missing stable launcher: bin/ttasks.exe"]);
    writeFileSync(join(local, "bin", "ttasks.exe"), "");
    expect(checkInstallAround(v1, "win32")).toEqual([]);
    // A bin folder in the program's own root is not where the daily install's command lives.
    rmSync(join(local, "bin", "ttasks.exe"));
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "bin", "ttasks.exe"), "");
    expect(checkInstallAround(v1, "win32")).toEqual(["missing stable launcher: bin/ttasks.exe"]);
  });

  test("a root with no home.marker that is not share\\ttasks has no command folder to check", () => {
    // No launcher dispatches into <base>\x\y: a stable launcher finds <root>\bin's root only by
    // home.marker, and the daily root only as share\ttasks beside its own folder. So an unrelated
    // <base>\bin two levels up is not this install's command folder.
    const base = join(work, "base");
    const v1 = join(base, "x", "y", "versions", "0.1.0");
    mkdirSync(v1, { recursive: true });
    writeFileSync(join(v1, "manifest.json"), "{}");
    writeFileSync(join(base, "x", "y", "current"), "0.1.0");
    mkdirSync(join(base, "bin"));
    expect(checkInstallAround(v1, "win32")).toEqual([]);
  });

  test.runIf(process.platform !== "win32" && process.getuid?.() !== 0)(
    "a current that is there but cannot be read is a problem, not a fresh install",
    () => {
      // The stable launcher cannot dispatch through it, so integrity must not pass.
      const root = join(work, "unreadable");
      const v1 = join(root, "versions", "0.1.0");
      mkdirSync(v1, { recursive: true });
      writeFileSync(join(v1, "manifest.json"), "{}");
      const current = join(root, "current");
      writeFileSync(current, "0.1.0");
      chmodSync(current, 0o000);
      try {
        expect(checkInstallAround(v1, "linux")).toEqual(["current cannot be read"]);
      } finally {
        chmodSync(current, 0o644);
      }
      expect(checkInstallAround(v1, "linux")).toEqual([]);
    },
  );

  test("a version name is what the launchers accept in current (A2 3.12.3)", () => {
    for (const ok of ["0.1.0", "0.1.0-dev.12", "0.3.0-beta.1+build.7", "a".repeat(64)]) {
      expect(isVersionName(ok), ok).toBe(true);
    }
    for (const bad of [
      "",
      ".",
      "..",
      "0..1",
      ".0.1",
      "0.1.",
      "a".repeat(65),
      "0 1",
      "CON",
      "nul.1",
      "x/y",
    ]) {
      expect(isVersionName(bad), bad).toBe(false);
    }
  });
});

/** The Mac app's names, and a framework laid out as Electron's are. */
const APP = "app/TTasks.app/Contents/Frameworks";
const MAC_FILES = {
  ...FILES,
  [`${APP}/TTasks Helper (GPU).app/Contents/MacOS/TTasks Helper (GPU)`]: "helper\n",
  [`${APP}/X.framework/Versions/A/X`]: "framework\n",
  [`${APP}/X.framework/Versions/A/Resources/Info.plist`]: "plist\n",
};
const MAC_LINKS = {
  [`${APP}/X.framework/Resources`]: "Versions/Current/Resources",
  [`${APP}/X.framework/Versions/Current`]: "A",
  [`${APP}/X.framework/X`]: "Versions/Current/X",
};

/** A Mac version folder: its files, then its links. */
function macFolder(): string {
  const dir = folder(MAC_FILES);
  for (const [path, target] of Object.entries(MAC_LINKS))
    symlinkSync(target, join(dir, ...path.split("/")));
  return dir;
}

describe.skipIf(process.platform === "win32")(
  "[A2.3.12.2.build.version-links] manifest.json lists the Mac app's names and its frameworks' links",
  () => {
    test("the writer lists each link with its target, the checker reads them back without following them", () => {
      const dir = macFolder();
      const manifest = writeVersionManifest(dir, { ...FIELDS, platform: "darwin-arm64" });
      expect(manifest.links).toEqual(MAC_LINKS);
      expect(Object.keys(manifest.files)).toContain(
        `${APP}/TTasks Helper (GPU).app/Contents/MacOS/TTasks Helper (GPU)`,
      );
      // The install script's sed reads only the files' lines: a link's line is not one of them.
      const text = serializeManifest(manifest);
      const lines = text.split("\n").filter((l) => /^ {4}".*": "[0-9a-f]{64}",?$/.test(l));
      expect(lines).toHaveLength(Object.keys(manifest.files).length);
      expect(readVersionManifest(dir)).toEqual(manifest);
      expect(checkVersionFolder(dir)).toEqual([]);

      rmSync(join(dir, ...`${APP}/X.framework/X`.split("/")));
      symlinkSync("Versions/A/Resources", join(dir, ...`${APP}/X.framework/X`.split("/")));
      rmSync(join(dir, ...`${APP}/X.framework/Resources`.split("/")));
      symlinkSync("Versions/A", join(dir, ...`${APP}/X.framework/Y`.split("/")));
      expect(checkVersionFolder(dir)).toEqual([
        `changed: ${APP}/X.framework/X`,
        `linked: ${APP}/X.framework/Y`,
        `missing: ${APP}/X.framework/Resources`,
      ]);
    });

    test("a folder of the archive's files gets its links from the manifest, and then checks out", () => {
      const source = macFolder();
      const manifest = writeVersionManifest(source, { ...FIELDS, platform: "darwin-arm64" });
      const dir = folder(MAC_FILES);
      writeFileSync(join(dir, "manifest.json"), serializeManifest(manifest));
      expect(checkVersionFolder(dir)).toHaveLength(Object.keys(MAC_LINKS).length);
      placeLinks(dir, manifest);
      expect(checkVersionFolder(dir)).toEqual([]);
    });

    test("a link that leads out of the folder, or a path inside a link, is refused", () => {
      const dir = folder(FILES);
      symlinkSync("../../elsewhere", join(dir, "lib", "out"));
      expect(() => writeVersionManifest(dir, FIELDS)).toThrow(ManifestError);
      const good = JSON.parse(
        serializeManifest({
          format: 1,
          name: "ttasks",
          ...FIELDS,
          files: { "a/b": "0".repeat(64) },
        }),
      ) as Record<string, unknown>;
      expect(parseManifest(JSON.stringify({ ...good, links: { c: "a/b" } })).links).toEqual({
        c: "a/b",
      });
      for (const links of [
        { c: "../a" },
        { c: "/etc" },
        { c: "a/../../b" },
        { c: 7 },
        { a: "x" },
        { "a/b": "x" },
        { "manifest.json": "a" },
        [],
      ]) {
        expect(
          () => parseManifest(JSON.stringify({ ...good, links })),
          JSON.stringify(links),
        ).toThrow(ManifestError);
      }
    });
  },
);

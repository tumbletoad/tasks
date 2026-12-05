// The release archives: a gzipped ustar and a zip, deterministic and
// read back unchanged. Fixture bytes only.
import { crc32, gunzipSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { readTarGz, readZip, writeTar, writeTarGz, writeZip, type FileEntry } from "./archive.ts";
import { checkEntries, staysInside } from "../../packages/service/src/version/archive.ts";

const entries: FileEntry[] = [
  { path: "runtime/node", data: Buffer.from("fixture runtime\n"), mode: 0o755 },
  { path: "bin/ttasks", data: Buffer.from("#!/bin/sh\n"), mode: 0o755 },
  { path: "lib/chunks/cli.mjs", data: Buffer.alloc(70_000, 7), mode: 0o644 },
  { path: "manifest.json", data: Buffer.from("{}\n"), mode: 0o644 },
];

describe("[A2.3.12.4.build.archives] the tar.gz and zip writers", () => {
  test("the tar.gz holds sorted entries with modes, directories, uid 0 and the fixed time", () => {
    const archive = writeTarGz(entries);
    const back = readTarGz(archive);
    expect(back.map((e) => `${e.type}:${e.path}:${e.mode.toString(8)}`)).toEqual([
      "directory:bin:755",
      "directory:lib:755",
      "directory:lib/chunks:755",
      "directory:runtime:755",
      "file:bin/ttasks:755",
      "file:lib/chunks/cli.mjs:644",
      "file:manifest.json:644",
      "file:runtime/node:755",
    ]);
    for (const e of entries)
      expect(back.find((b) => b.path === e.path)?.data.equals(e.data)).toBe(true);
    const tar = gunzipSync(archive);
    // uid, gid (offset 108, 116), and mtime 2026-01-01T00:00:00Z (offset 136) of the first header.
    expect(tar.subarray(108, 115).toString("ascii")).toBe("0000000");
    expect(tar.subarray(116, 123).toString("ascii")).toBe("0000000");
    expect(Number.parseInt(tar.subarray(136, 147).toString("ascii"), 8)).toBe(1_767_225_600);
  });

  test("the gzip header has no time and names Unix, whichever machine wrote it", () => {
    const archive = writeTarGz(entries);
    expect([...archive.subarray(0, 4)]).toEqual([0x1f, 0x8b, 8, 0]);
    expect(archive.readUInt32LE(4)).toBe(0);
    expect(archive[9]).toBe(3);
  });

  test("both writers give the same bytes for the same entries in any order", () => {
    const reversed = [...entries].reverse();
    expect(writeTarGz(reversed).equals(writeTarGz(entries))).toBe(true);
    for (const level of [0, 9]) {
      expect(writeZip(reversed, { level }).equals(writeZip(entries, { level }))).toBe(true);
    }
  });

  test("the zip reads back every file unchanged, stored or deflated", () => {
    for (const level of [0, 9]) {
      const back = readZip(writeZip(entries, { level }));
      expect(back.map((e) => e.path)).toEqual(entries.map((e) => e.path).sort());
      for (const e of entries) {
        expect(back.find((b) => b.path === e.path)?.data.equals(e.data)).toBe(true);
      }
    }
  });

  test("unsafe paths, duplicates and odd modes are refused", () => {
    for (const path of ["../x", "/abs", "a/../b", "a//b", "a/", "what?", "back\\slash", "./a"]) {
      const bad = [{ path, data: Buffer.alloc(0), mode: 0o644 }];
      expect(() => writeTar(bad), path).toThrow(/unsafe archive path/);
      expect(() => writeZip(bad), path).toThrow(/unsafe archive path/);
    }
    const twice = [entries[0], entries[0]].filter((e) => e !== undefined);
    expect(() => writeTar(twice)).toThrow(/duplicate/);
    expect(() => writeZip([{ path: "a", data: Buffer.alloc(0), mode: 0o777 }])).toThrow(/mode/);
  });

  test("the Mac app's long names with spaces and parentheses read back whole, and pass the updater", () => {
    const helper =
      "app/TTasks.app/Contents/Frameworks/TTasks Helper (Renderer).app/Contents/MacOS/TTasks Helper (Renderer)";
    expect(Buffer.byteLength(helper)).toBeGreaterThan(100);
    const mac = [{ path: helper, data: Buffer.from("helper"), mode: 0o755 }, ...entries];
    for (const back of [readTarGz(writeTarGz(mac)), readZip(writeZip(mac))]) {
      expect(back.find((e) => e.path === helper)?.data.toString()).toBe("helper");
      expect(checkEntries(back, false)).toEqual([]);
    }
    expect(() =>
      writeTar([{ path: `${"a".repeat(160)}/b`, data: Buffer.alloc(0), mode: 0o644 }]),
    ).toThrow(/longer than ustar holds/);
  });
});

/** A stored zip whose entries were made on Unix, as Electron's macOS zip is: `mode` holds the type. */
function unixZip(files: readonly { path: string; mode: number; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(crc32(file.data), 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt8(3, 5);
    central.writeUInt32LE(crc32(file.data), 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((file.mode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, file.data);
    centrals.push(central, name);
    offset += 30 + name.length + file.data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

describe("[A2.desktop.mac-zip] a zip made on Unix reads back with its modes and links", () => {
  test("an executable keeps its mode, and a link is a link with its target", () => {
    const back = readZip(
      unixZip([
        { path: "A.app/Contents/MacOS/A", mode: 0o100755, data: Buffer.from("binary") },
        { path: "A.app/Contents/Info.plist", mode: 0o100644, data: Buffer.from("<plist/>") },
        { path: "A.framework/Versions/Current", mode: 0o120755, data: Buffer.from("A") },
      ]),
    );
    expect(
      back.map((e) => `${e.type}:${e.path}:${e.mode.toString(8)}:${e.data.toString()}`),
    ).toEqual([
      "file:A.app/Contents/MacOS/A:755:binary",
      "file:A.app/Contents/Info.plist:644:<plist/>",
      "symlink:A.framework/Versions/Current:755:A",
    ]);
  });
});

describe("[A2.3.12.4.archive.inside] an entry that would lead out of its folder is refused", () => {
  const file = (path: string) => ({
    path,
    type: "file" as const,
    mode: 0o644,
    data: Buffer.alloc(0),
  });
  const link = (path: string, target: string) => ({
    path,
    type: "symlink" as const,
    mode: 0o755,
    data: Buffer.from(target),
  });

  test("Electron's own files and links stay inside", () => {
    expect(staysInside(file("Electron.app/Contents/MacOS/Electron"))).toBe(true);
    expect(staysInside(link("E.framework/Versions/Current", "A"))).toBe(true);
    expect(staysInside(link("E.framework/Resources", "Versions/Current/Resources"))).toBe(true);
  });

  test("a path or a link's target that climbs, is absolute or holds a backslash leads out", () => {
    for (const path of ["../x", "a/../../x", "/etc/x", "a//b", "./a", "a\\..\\..\\x", ""]) {
      expect(staysInside(file(path)), path).toBe(false);
    }
    for (const target of ["..", "../../x", "/etc", "A/../..", "a\\..", "", "."]) {
      expect(staysInside(link("E.framework/Versions/Current", target)), target).toBe(false);
    }
  });
});

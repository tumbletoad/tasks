// The Windows window's executable as the build makes it (build.ts windowsExecutable): our icon and
// version resource in Electron's executable. On Windows, a copy of Node's own executable stands in
// for Electron's: it has an icon group and a version resource too.
import { readFileSync } from "node:fs";
import { PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import * as ResEdit from "resedit";
import { describe, expect, test } from "vitest";
import { APP_EXE, icoOf, windowsExecutable } from "../build.ts";

const png = (size: number): Buffer =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(size % 7, size)]);

describe("[A2.desktop.windows-exe] the Windows window's executable carries TTasks's icon and name", () => {
  test("the icon is an ICO of PNG images, 256 written as 0, read back size by size", () => {
    const sizes = [16, 32, 256];
    const ico = icoOf(sizes.map((size) => ({ size, data: png(size) })));
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(sizes.length);
    expect([0, 1, 2].map((i) => ico.readUInt8(6 + 16 * i))).toEqual([16, 32, 0]);
    const parsed = ResEdit.Data.IconFile.from(ico);
    expect(parsed.icons.map((icon) => icon.width ?? 0)).toEqual([16, 32, 0]);
    for (const [i, size] of sizes.entries()) {
      const offset = ico.readUInt32LE(6 + 16 * i + 12);
      const length = ico.readUInt32LE(6 + 16 * i + 8);
      expect(ico.subarray(offset, offset + length)).toEqual(png(size));
    }
  });

  test.runIf(process.platform === "win32")(
    "an executable gets our icon group and a version resource naming the product, publisher, version and file; twice the same bytes",
    () => {
      const source = readFileSync(process.execPath);
      const own = { version: "0.4.0", build: "test" };
      const made = windowsExecutable(source, own);
      expect(windowsExecutable(source, own).equals(made)).toBe(true);
      const exe = ResEdit.NtExecutable.from(made, { ignoreCert: true });
      const resources = ResEdit.NtExecutableResource.from(exe);
      const group = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries)[0];
      expect(group?.icons).toHaveLength(7);
      const info = ResEdit.Resource.VersionInfo.fromEntries(resources.entries)[0];
      expect(info).toBeDefined();
      if (info === undefined) return;
      const language = info.getAllLanguagesForStringValues()[0];
      expect(language).toBeDefined();
      if (language === undefined) return;
      expect(info.getStringValues(language)).toMatchObject({
        ProductName: PRODUCT_NAME,
        FileDescription: PRODUCT_NAME,
        CompanyName: PUBLISHER,
        OriginalFilename: APP_EXE,
        FileVersion: "0.4.0",
        ProductVersion: "0.4.0",
      });
      expect(info.fixedInfo.fileVersionMS).toBe((0 << 16) | 4);
    },
  );
});

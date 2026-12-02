// The Windows executables as the build makes them (build.ts): our icon and version resource in
// Electron's executable, and our icon in the launchers. On Windows, a copy of Node's own executable
// stands in for Electron's: it has an icon group and a version resource too.
import { readFileSync } from "node:fs";
import { PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import * as ResEdit from "resedit";
import { describe, expect, test } from "vitest";
import { APP_EXE, windowsExecutable, withIcon } from "../build.ts";

const iconGroups = (data: Buffer) =>
  ResEdit.Resource.IconGroupEntry.fromEntries(
    ResEdit.NtExecutableResource.from(ResEdit.NtExecutable.from(data, { ignoreCert: true }))
      .entries,
  );

describe("[A2.desktop.windows-exe] the Windows window's executable carries TTasks's icon and name", () => {
  test.runIf(process.platform === "win32")(
    "an executable gets our icon group and a version resource naming the product, publisher, version and file; twice the same bytes",
    () => {
      const source = readFileSync(process.execPath);
      const own = { version: "0.4.0", build: "test" };
      const made = windowsExecutable(source, own);
      expect(windowsExecutable(source, own).equals(made)).toBe(true);
      expect(iconGroups(made)[0]?.icons.map((icon) => icon.width)).toEqual([
        16, 20, 24, 32, 40, 48, 64, 128, 0,
      ]);
      const resources = ResEdit.NtExecutableResource.from(
        ResEdit.NtExecutable.from(made, { ignoreCert: true }),
      );
      const info = ResEdit.Resource.VersionInfo.fromEntries(resources.entries)[0];
      const language = info?.getAllLanguagesForStringValues()[0];
      expect(language).toBeDefined();
      if (info === undefined || language === undefined) return;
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

  test.runIf(process.platform === "win32")(
    "a launcher gets the same icon, and keeps everything else",
    () => {
      const source = readFileSync(process.execPath);
      const made = withIcon(source);
      expect(withIcon(source).equals(made)).toBe(true);
      expect(iconGroups(made)[0]?.icons).toHaveLength(9);
      expect(
        ResEdit.Resource.VersionInfo.fromEntries(
          ResEdit.NtExecutableResource.from(ResEdit.NtExecutable.from(made)).entries,
        )[0]?.getStringValues({ lang: 1033, codepage: 1200 })["ProductName"],
      ).toBe("Node.js");
    },
  );
});

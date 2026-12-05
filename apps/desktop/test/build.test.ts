// The Windows executables as the build makes them (build.ts): our icon and version resource in
// Electron's executable, and our icon in the launchers. On Windows, a copy of Node's own executable
// stands in for Electron's: it has an icon group and a version resource too. And the Mac app's
// Info.plist and icon.
import { readFileSync } from "node:fs";
import { DESKTOP_APP_ID, PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import * as ResEdit from "resedit";
import { describe, expect, test } from "vitest";
import { APP_EXE, MAC_ICON, macIcon, macInfoPlist, windowsExecutable, withIcon } from "../build.ts";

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

/** The part of Electron's own Info.plist that macInfoPlist changes, as Electron ships it. */
const ELECTRON_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>CFBundleDisplayName</key>
	<string>Electron</string>
	<key>CFBundleExecutable</key>
	<string>Electron</string>
	<key>CFBundleIconFile</key>
	<string>electron.icns</string>
	<key>CFBundleIdentifier</key>
	<string>com.github.Electron</string>
	<key>CFBundleName</key>
	<string>Electron</string>
	<key>CFBundleShortVersionString</key>
	<string>44.10.1</string>
	<key>CFBundleVersion</key>
	<string>44.10.1</string>
	<key>LSApplicationCategoryType</key>
	<string>public.app-category.developer-tools</string>
</dict>
</plist>
`;

/** A plist's string values, by key. */
function plistStrings(xml: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const m of xml.matchAll(/<key>(\w+)<\/key>\s*<string>([^<]*)<\/string>/g)) {
    values[m[1] ?? ""] = m[2] ?? "";
  }
  return values;
}

describe("[A2.desktop.mac-app] the Mac app is TTasks in the menu bar, the Dock and Finder", () => {
  test("its Info.plist names TTasks, its identifier, icon and version, and keeps Electron's executable", () => {
    expect(plistStrings(macInfoPlist(ELECTRON_PLIST, { version: "0.4.0", build: "abc" }))).toEqual({
      CFBundleDisplayName: PRODUCT_NAME,
      CFBundleExecutable: "Electron",
      CFBundleIconFile: MAC_ICON,
      CFBundleIdentifier: DESKTOP_APP_ID,
      CFBundleName: PRODUCT_NAME,
      CFBundleShortVersionString: "0.4.0",
      CFBundleVersion: "0.4.0",
      LSApplicationCategoryType: "public.app-category.productivity",
    });
  });

  test("an Info.plist without a key it sets is refused, not half changed", () => {
    expect(() =>
      macInfoPlist("<plist><dict></dict></plist>", { version: "0.4.0", build: "abc" }),
    ).toThrow(/CFBundleName/);
  });

  test("its icon holds a PNG for each size macOS asks for, 16 to 1024", () => {
    const icns = macIcon();
    expect(icns.toString("ascii", 0, 4)).toBe("icns");
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    const sizes: number[] = [];
    for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) {
      const png = icns.subarray(at + 8, at + icns.readUInt32BE(at + 4));
      expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
      sizes.push(png.readUInt32BE(16));
    }
    expect([...new Set(sizes)].sort((a, b) => a - b)).toEqual([16, 32, 64, 128, 256, 512, 1024]);
  });
});

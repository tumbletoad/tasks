// The Windows executables as the build makes them (build.ts): our icon and version resource in
// Electron's executable, and our icon in the launchers. On Windows, a copy of Node's own executable
// stands in for Electron's: it has an icon group and a version resource too. And the Mac app's
// Info.plist and icon.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESKTOP_APP_ID, PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import * as ResEdit from "resedit";
import { afterAll, describe, expect, test } from "vitest";
import {
  APP_EXE,
  layOutApp,
  MAC_BINARY,
  MAC_ICON,
  macAppPlist,
  macHelperPlist,
  macIcon,
  macInfoPlist,
  macPlace,
  signMacApp,
  windowsExecutable,
  withIcon,
  type AppFile,
  type AppFolder,
} from "../build.ts";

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

describe("[A2.desktop.mac-bundle] the installed Mac app is TTasks through and through, signed ad hoc", () => {
  test("Electron's executable and helpers take TTasks's name; the default app, its icon and all locales but English stay out", () => {
    expect(macPlace("Electron.app/Contents/MacOS/Electron")).toBe(MAC_BINARY);
    expect(
      macPlace(
        "Electron.app/Contents/Frameworks/Electron Helper (GPU).app/Contents/MacOS/Electron Helper (GPU)",
      ),
    ).toBe(
      `${PRODUCT_NAME}.app/Contents/Frameworks/${PRODUCT_NAME} Helper (GPU).app/Contents/MacOS/${PRODUCT_NAME} Helper (GPU)`,
    );
    expect(
      macPlace(
        "Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework",
      ),
    ).toBe(
      `${PRODUCT_NAME}.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework`,
    );
    const resources =
      "Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources";
    expect(macPlace(`${resources}/en.lproj/locale.pak`)).toBeDefined();
    for (const out of [
      `${resources}/de.lproj/locale.pak`,
      `${resources}/en_GB.lproj/locale.pak`,
      "Electron.app/Contents/Resources/default_app.asar",
      "Electron.app/Contents/Resources/electron.icns",
    ]) {
      expect(macPlace(out), out).toBeUndefined();
    }
    expect(macPlace("LICENSES.chromium.html")).toBe("LICENSES.chromium.html");
  });

  test("the app's Info.plist names TTasks as its executable and drops the default app's integrity", () => {
    const xml = ELECTRON_PLIST.replace(
      "</dict>\n</plist>",
      "\t<key>ElectronAsarIntegrity</key>\n\t<dict>\n\t\t<key>Resources/default_app.asar</key>\n\t\t<dict>\n\t\t\t<key>algorithm</key>\n\t\t\t<string>SHA256</string>\n\t\t</dict>\n\t</dict>\n</dict>\n</plist>",
    );
    const made = macAppPlist(xml, { version: "0.4.0", build: "abc" });
    expect(plistStrings(made)["CFBundleExecutable"]).toBe(PRODUCT_NAME);
    expect(made).not.toContain("ElectronAsarIntegrity");
    expect(made).not.toContain("default_app");
  });

  test("a helper's Info.plist names it TTasks's helper, which is also its executable's name", () => {
    const helper = `<plist version="1.0">
<dict>
	<key>CFBundleIdentifier</key>
	<string>com.github.Electron.helper</string>
	<key>CFBundleName</key>
	<string>Electron Helper (Renderer)</string>
</dict>
</plist>
`;
    expect(plistStrings(macHelperPlist(helper))).toEqual({
      CFBundleIdentifier: `${DESKTOP_APP_ID}.helper`,
      CFBundleName: `${PRODUCT_NAME} Helper (Renderer)`,
    });
    expect(() => macHelperPlist(ELECTRON_PLIST)).toThrow(/not an Electron helper/);
  });

  const work = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-mac-sign-")));
  afterAll(() => {
    rmSync(work, { recursive: true, force: true });
  });

  test.runIf(process.platform === "darwin")(
    "codesign signs the app with its framework's links, twice the same bytes, and a copy made from them passes the strict check",
    () => {
      const file = (data: Buffer | string, exec = false): AppFile => ({
        data: Buffer.isBuffer(data) ? data : Buffer.from(data),
        exec,
      });
      const program = readFileSync("/usr/bin/true");
      const plist = (name: string) =>
        `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleExecutable</key>\n\t<string>${name}</string>\n\t<key>CFBundleIdentifier</key>\n\t<string>test.ttasks.${name}</string>\n\t<key>CFBundlePackageType</key>\n\t<string>APPL</string>\n</dict>\n</plist>\n`;
      const framework = "Probe.app/Contents/Frameworks/Lib.framework";
      const app: AppFolder = {
        files: new Map([
          ["LICENSE", file("licence\n")],
          ["Probe.app/Contents/Info.plist", file(plist("Probe"))],
          ["Probe.app/Contents/MacOS/Probe", file(program, true)],
          [`${framework}/Versions/A/Lib`, file(program, true)],
          [`${framework}/Versions/A/Resources/Info.plist`, file(plist("Lib"))],
        ]),
        links: new Map([
          [`${framework}/Lib`, "Versions/Current/Lib"],
          [`${framework}/Resources`, "Versions/Current/Resources"],
          [`${framework}/Versions/Current`, "A"],
        ]),
      };
      const signed = signMacApp(app, "Probe.app", join(work, "first"));
      expect([...signed.files.keys()]).toContain("Probe.app/Contents/_CodeSignature/CodeResources");
      expect(signed.links).toEqual(app.links);
      expect(signed.files.get("Probe.app/Contents/MacOS/Probe")?.exec).toBe(true);
      const again = signMacApp(app, "Probe.app", join(work, "second"));
      expect([...again.files].map(([p, f]) => [p, f.data.toString("base64")])).toEqual(
        [...signed.files].map(([p, f]) => [p, f.data.toString("base64")]),
      );

      // What the archive and the manifest carry, laid out again elsewhere, still verifies.
      const copy = join(work, "copy");
      layOutApp(signed, copy);
      const verified = spawnSync(
        "codesign",
        ["--verify", "--deep", "--strict", join(copy, "Probe.app")],
        { encoding: "utf8" },
      );
      expect(verified.stderr).toBe("");
      expect(verified.status).toBe(0);
    },
  );
});

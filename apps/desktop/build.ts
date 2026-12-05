// The desktop app's files for a version folder's `app/`, and the pinned Electron they stand on.
//
// Electron is downloaded from its GitHub release and taken only when its SHA-256 is the one in
// electron-pin.json (Electron signs no checksum file: the pin is the trust). The app is Electron's
// own folder with three changes, which is all electron-builder's `dir` target does: the binary is
// named `ttasks-app` (`ttasks-app.exe` on Windows, with our icon and version resource, set with
// resedit), `resources/default_app.asar` and every locale but en-US are left out, and
// `resources/app/` holds our bundles (main.cjs, preload.cjs, the status page), the icon and a
// package.json. Electron's and Chromium's licences (`LICENSE`, `LICENSES.chromium.html`) stay
// beside the binary; NOTICES.md (T3 Code's MIT notice) goes beside them.
//
// The output is a pure function of the pinned zip and the sources, so a second build is byte for
// byte the same.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import * as ResEdit from "resedit";
import { DESKTOP_APP_ID, PRODUCT_ID, PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import { ICON_SVG, iconPng, type IconSize } from "@ttasks/brand/icons";
import { readZip } from "../../packages/service/src/version/archive.ts";
import { download, type Fetch } from "../../scripts/build/download.ts";
import type { Build } from "./src/rules.ts";

export const DESKTOP_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(DESKTOP_DIR, "..", "..");

export type ElectronPlatform = "linux-x64" | "linux-arm64" | "win32-x64" | "darwin-arm64";

interface ElectronPin {
  readonly version: string;
  readonly base: string;
  readonly platforms: Record<ElectronPlatform, { readonly file: string; readonly sha256: string }>;
}

export const ELECTRON_PIN = JSON.parse(
  readFileSync(join(DESKTOP_DIR, "electron-pin.json"), "utf8"),
) as ElectronPin;

/** The Electron binary's name in the app, and the files that carry the exec bit on Linux. */
export const APP_BINARY = `${PRODUCT_ID}-app`;
export const APP_EXECUTABLES = [APP_BINARY, "chrome-sandbox", "chrome_crashpad_handler"] as const;

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

/**
 * The pinned Electron zip of `platform`, from `cacheDir` or downloaded there. Cached bytes are
 * checked like fresh ones; a zip whose SHA-256 is not the pin's is refused.
 */
export async function fetchElectron(
  platform: ElectronPlatform,
  cacheDir: string,
  /** Tests answer with their own. */
  options: { readonly fetch?: Fetch; readonly pause?: (ms: number) => Promise<void> } = {},
): Promise<Buffer> {
  const entry = ELECTRON_PIN.platforms[platform];
  const file = join(cacheDir, `electron-v${ELECTRON_PIN.version}`, entry.file);
  let data: Buffer;
  if (existsSync(file)) {
    data = readFileSync(file);
  } else {
    data = await download(new URL(entry.file, ELECTRON_PIN.base).href, options);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.part`, data);
    renameSync(`${file}.part`, file);
  }
  if (sha256(data) !== entry.sha256) {
    throw new Error(`${entry.file} does not match its pinned SHA-256 in electron-pin.json`);
  }
  return data;
}

/** The bundles of resources/app: main and preload for Electron's Node, the status page's script. */
async function bundles(): Promise<Map<string, Buffer>> {
  const common: esbuild.BuildOptions = {
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    legalComments: "none",
    sourcemap: false,
    logLevel: "silent",
    charset: "utf8",
  };
  const node: esbuild.BuildOptions = {
    ...common,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["electron"],
  };
  const built = await Promise.all([
    esbuild.build({ ...node, entryPoints: ["apps/desktop/src/main.ts"], outfile: "main.cjs" }),
    esbuild.build({
      ...node,
      entryPoints: ["apps/desktop/src/preload.ts"],
      outfile: "preload.cjs",
    }),
    esbuild.build({
      ...common,
      platform: "browser",
      format: "iife",
      target: "chrome140",
      entryPoints: ["apps/desktop/src/status.ts"],
      outfile: "status.js",
    }),
  ]);
  const files = new Map<string, Buffer>();
  for (const result of built) {
    for (const output of result.outputFiles ?? []) {
      files.set(output.path.split(/[\\/]/).at(-1) ?? "", Buffer.from(output.contents));
    }
  }
  return files;
}

/** `resources/app/`: what Electron runs, relative to that folder. */
export async function appResources(own: Build): Promise<Map<string, Buffer>> {
  const files = await bundles();
  // `build` is the label the window compares with the service's (src/rules.ts readSignIn).
  const pkg = {
    name: PRODUCT_ID,
    productName: PRODUCT_NAME,
    version: own.version,
    build: own.build,
    main: "main.cjs",
  };
  files.set("package.json", Buffer.from(`${JSON.stringify(pkg, null, 2)}\n`));
  files.set("status.html", readFileSync(join(DESKTOP_DIR, "src", "status.html")));
  files.set("icon.png", readFileSync(iconPng(512)));
  // The launcher entry's icon (packages/service/src/install/desktop.ts), scalable.
  files.set("icon.svg", readFileSync(ICON_SVG));
  return files;
}

/** Electron's files we leave out: the default app and every locale but en-US. */
const left = (path: string): boolean =>
  path === "resources/default_app.asar" ||
  (path.startsWith("locales/") && path !== "locales/en-US.pak");

/**
 * Electron's files from the pinned zip, its binary `from` renamed to `to`, and our resources/app,
 * by path relative to `app/`, sorted.
 */
async function electronApp(
  zip: Buffer,
  own: Build,
  from: string,
  to: string,
  binary: (data: Buffer) => Buffer = (data) => data,
): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  for (const entry of readZip(zip)) {
    if (entry.type === "directory") continue;
    if (entry.type !== "file")
      throw new Error(`Electron's zip holds a ${entry.type}: ${entry.path}`);
    if (left(entry.path)) continue;
    files.set(
      entry.path === from ? to : entry.path,
      entry.path === from ? binary(entry.data) : entry.data,
    );
  }
  if (!files.has(to)) throw new Error("Electron's zip holds no electron binary");
  for (const [path, data] of await appResources(own)) files.set(`resources/app/${path}`, data);
  files.set("NOTICES.md", readFileSync(join(DESKTOP_DIR, "NOTICES.md")));
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * The files of a Linux `app/` folder, by path relative to it: Electron's from the pinned zip, with
 * its binary renamed, and our resources/app. Exec bits go by APP_EXECUTABLES.
 */
export function linuxApp(zip: Buffer, own: Build): Promise<Map<string, Buffer>> {
  return electronApp(zip, own, "electron", APP_BINARY);
}

/** The Windows window's executable in `app\`. */
export const APP_EXE = `${APP_BINARY}.exe`;

/**
 * The sizes of the executable's icon: what Explorer, the taskbar and Alt+Tab ask for, at 100% to
 * 250% scaling. A size that is missing is scaled from another and blurs.
 */
const EXE_ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256] as const;

/**
 * `electron.exe` as TTasks's window: our icon in place of Electron's first icon group, and the
 * version resource naming the product, its publisher, this version and the file's own name, so
 * Explorer, the taskbar and Task Manager show TTasks. Any signature Electron's file carried is
 * dropped: editing resources voids it.
 */
/**
 * TTasks's icon as the first icon group of an executable's resources: Electron's own is replaced, and
 * a launcher that has none gets group 1. PNG images, which Windows Vista and later read.
 */
function setIcon(resources: ResEdit.NtExecutableResource): void {
  const group = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries)[0];
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    group?.id ?? 1,
    group?.lang ?? 1033,
    EXE_ICON_SIZES.map((size) =>
      ResEdit.Data.RawIconItem.from(readFileSync(iconPng(size)), size, size, 32),
    ),
  );
}

/** An executable with TTasks's icon: the Windows launchers, whose icon the Start menu shows. */
export function withIcon(data: Buffer): Buffer {
  const exe = ResEdit.NtExecutable.from(data, { ignoreCert: true });
  const resources = ResEdit.NtExecutableResource.from(exe);
  setIcon(resources);
  resources.outputResource(exe);
  return Buffer.from(exe.generate());
}

export function windowsExecutable(data: Buffer, own: Build): Buffer {
  const exe = ResEdit.NtExecutable.from(data, { ignoreCert: true });
  const resources = ResEdit.NtExecutableResource.from(exe);
  setIcon(resources);
  const info = ResEdit.Resource.VersionInfo.fromEntries(resources.entries)[0];
  if (info === undefined) throw new Error("Electron's executable holds no version resource");
  const numeric = own.version.split(/[.+-]/).slice(0, 3).map(Number);
  const [major = 0, minor = 0, patch = 0] = numeric.map((n) => (Number.isSafeInteger(n) ? n : 0));
  info.setFileVersion(major, minor, patch, 0);
  info.setProductVersion(major, minor, patch, 0);
  for (const language of info.getAllLanguagesForStringValues()) {
    info.setStringValues(language, {
      CompanyName: PUBLISHER,
      FileDescription: PRODUCT_NAME,
      ProductName: PRODUCT_NAME,
      InternalName: APP_BINARY,
      OriginalFilename: APP_EXE,
      FileVersion: own.version,
      ProductVersion: own.version,
      LegalCopyright: "",
    });
  }
  info.outputToResourceEntries(resources.entries);
  resources.outputResource(exe);
  return Buffer.from(exe.generate());
}

/**
 * The files of a Windows `app\` folder: Electron's from the pinned zip, `electron.exe` as
 * `ttasks-app.exe` with our icon and version resource, and our resources\app.
 */
export function windowsApp(zip: Buffer, own: Build): Promise<Map<string, Buffer>> {
  return electronApp(zip, own, "electron.exe", APP_EXE, (data) => windowsExecutable(data, own));
}

/** The Mac app's folder: its name in Finder, and Electron's `Electron.app` renamed. */
export const MAC_APP = `${PRODUCT_NAME}.app`;

/** The icon file in the Mac app's Contents/Resources, which its Info.plist names. */
export const MAC_ICON = "icon.icns";

/**
 * Electron's Info.plist as TTasks's: the name the menu bar, the Dock and the About window show, the
 * identifier, the icon, the version and the category. Electron signs its macOS app ad hoc with the
 * Info.plist unbound, so the file changes without breaking the signature.
 */
export function macInfoPlist(xml: string, own: Build): string {
  const values: Record<string, string> = {
    CFBundleName: PRODUCT_NAME,
    CFBundleDisplayName: PRODUCT_NAME,
    CFBundleIdentifier: DESKTOP_APP_ID,
    CFBundleIconFile: MAC_ICON,
    CFBundleShortVersionString: own.version,
    CFBundleVersion: own.version,
    LSApplicationCategoryType: "public.app-category.productivity",
  };
  let out = xml;
  for (const [key, value] of Object.entries(values)) {
    const at = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
    if (!at.test(out)) throw new Error(`Electron's Info.plist has no ${key}`);
    out = out.replace(at, `$1${value}$2`);
  }
  return out;
}

/** The images of a Mac icon: each type of the .icns and the size of the PNG it holds. */
const ICNS_IMAGES: readonly (readonly [type: string, size: IconSize])[] = [
  ["icp4", 16],
  ["icp5", 32],
  ["ic07", 128],
  ["ic08", 256],
  ["ic09", 512],
  ["ic10", 1024],
  ["ic11", 32],
  ["ic12", 64],
  ["ic13", 256],
  ["ic14", 512],
];

/**
 * TTasks's icon as an .icns, the brand's PNGs at each size Finder, the Dock and the About window
 * ask for, at 1x and 2x. macOS draws the tile in its own rounded shape.
 */
export function macIcon(): Buffer {
  const images = ICNS_IMAGES.map(([type, size]) => {
    const png = readFileSync(iconPng(size));
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(8 + png.length, 4);
    return Buffer.concat([head, png]);
  });
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(8 + images.reduce((sum, image) => sum + image.length, 0), 4);
  return Buffer.concat([head, ...images]);
}

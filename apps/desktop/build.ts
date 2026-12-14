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
// On macOS the app is `TTasks.app` beside those licences: Electron's `Electron.app` with its
// executable and helpers named TTasks, its Info.plists naming TTasks, our icon, our resources in
// `Contents/Resources/app`, the same files left out, and the whole signed ad hoc with codesign, so
// it runs once unpacked.
//
// The output is a pure function of the pinned zip and the sources, so a second build is byte for
// byte the same: codesign's ad hoc signature holds no time.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import * as ResEdit from "resedit";
import { DESKTOP_APP_ID, PRODUCT_ID, PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import { ICON_SVG, iconPng, type IconSize } from "@ttasks/brand/icons";
import { createFile, makeDir, writeAll } from "../../packages/files/src/index.ts";
import { readZip, staysInside } from "../../packages/service/src/version/archive.ts";
import { listFolder } from "../../packages/service/src/version/folder.ts";
import { download, type Fetch } from "../../scripts/build/download.ts";
import { DICTIONARY, type Build } from "./src/rules.ts";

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

/** The Electron binary's name in the Linux and Windows app. */
const APP_BINARY = `${PRODUCT_ID}-app`;

/** A file of the window's `app/` folder: its bytes, and whether it is a program (the exec bit). */
export interface AppFile {
  readonly data: Buffer;
  readonly exec: boolean;
}

/** The window's `app/` folder, by path relative to it, sorted. */
export interface AppFolder {
  readonly files: ReadonlyMap<string, AppFile>;
  /** Each link's target, read from the link's own folder: the macOS frameworks' only. */
  readonly links: ReadonlyMap<string, string>;
}

const sorted = <T>(map: Map<string, T>): Map<string, T> =>
  new Map([...map].sort(([a], [b]) => (a < b ? -1 : 1)));

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

/**
 * A name beside `path` that only this call writes: processes that fetch or unpack the same thing
 * at once (Playwright's workers) never share a half-written file or folder.
 */
export const partOf = (path: string): string =>
  `${path}.${String(process.pid)}-${randomBytes(4).toString("hex")}.part`;

/**
 * Moves the complete `part` to `to`. When another process put its own complete copy there first,
 * that one stays and `part` goes: on Windows a rename onto a folder another process holds fails.
 */
export function settle(part: string, to: string): void {
  try {
    renameSync(part, to);
  } catch (error) {
    if (!existsSync(to)) throw error;
    rmSync(part, { recursive: true, force: true });
  }
}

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
    const part = partOf(file);
    writeFileSync(part, data);
    settle(part, file);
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
  // The spelling check's dictionary (src/main.ts), with its notices.
  for (const name of [DICTIONARY, DICTIONARY.replace(/\.bdic$/, ".README.txt")]) {
    files.set(name, readFileSync(join(DESKTOP_DIR, name)));
  }
  // The launcher entry's icon (packages/service/src/install/desktop.ts), scalable.
  files.set("icon.svg", readFileSync(ICON_SVG));
  return files;
}

/** Electron's files we leave out: the default app and every locale but en-US. */
const left = (path: string): boolean =>
  path === "resources/default_app.asar" ||
  (path.startsWith("locales/") && path !== "locales/en-US.pak");

/** How Electron's zip becomes the app: each entry's path in it (undefined leaves it out), its bytes. */
interface Shape {
  readonly place: (path: string) => string | undefined;
  readonly edit?: (path: string, data: Buffer) => Buffer;
  /** The app's binary, by its path in the app. */
  readonly binary: string;
  /** The folder Electron runs our resources/app from. */
  readonly resources: string;
}

/**
 * Electron's files and links from the pinned zip, as `shape` places them, with our resources/app
 * and NOTICES.md. A file is a program when the zip's Unix mode says so.
 */
async function electronApp(zip: Buffer, own: Build, shape: Shape): Promise<AppFolder> {
  const files = new Map<string, AppFile>();
  const links = new Map<string, string>();
  for (const entry of readZip(zip)) {
    if (!staysInside(entry))
      throw new Error(`Electron's zip leads out of its folder: ${entry.path}`);
    if (entry.type === "directory") continue;
    const to = shape.place(entry.path);
    if (to === undefined) continue;
    if (entry.type === "symlink") links.set(to, entry.data.toString("utf8"));
    else if (entry.type === "file") {
      const data = shape.edit?.(to, entry.data) ?? entry.data;
      files.set(to, { data, exec: (entry.mode & 0o111) !== 0 });
    } else throw new Error(`Electron's zip holds a ${entry.type}: ${entry.path}`);
  }
  if (!files.has(shape.binary)) throw new Error("Electron's zip holds no electron binary");
  for (const [path, data] of await appResources(own)) {
    files.set(`${shape.resources}/${path}`, { data, exec: false });
  }
  files.set("NOTICES.md", { data: readFileSync(join(DESKTOP_DIR, "NOTICES.md")), exec: false });
  return { files: sorted(files), links: sorted(links) };
}

/** Refuses an app a POSIX archive would carry wrong: links outside macOS, a binary without its bit. */
function checked(app: AppFolder, binary: string, mac: boolean): AppFolder {
  if (!mac && app.links.size > 0) throw new Error("Electron's zip holds a link");
  if (app.files.get(binary)?.exec !== true) {
    throw new Error("Electron's zip gives its binary no exec bit");
  }
  return app;
}

/**
 * A Linux `app/` folder: Electron's files from the pinned zip, with its binary renamed, and our
 * resources/app.
 */
export async function linuxApp(zip: Buffer, own: Build): Promise<AppFolder> {
  const shape: Shape = {
    place: (path) => (left(path) ? undefined : path === "electron" ? APP_BINARY : path),
    binary: APP_BINARY,
    resources: "resources/app",
  };
  return checked(await electronApp(zip, own, shape), APP_BINARY, false);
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
export async function windowsApp(zip: Buffer, own: Build): Promise<AppFolder> {
  const app = await electronApp(zip, own, {
    place: (path) => (left(path) ? undefined : path === "electron.exe" ? APP_EXE : path),
    edit: (path, data) => (path === APP_EXE ? windowsExecutable(data, own) : data),
    binary: APP_EXE,
    resources: "resources/app",
  });
  if (app.links.size > 0) throw new Error("Electron's zip holds a link");
  return app;
}

/** The Mac app's folder: its name in Finder, and Electron's `Electron.app` renamed. */
export const MAC_APP = `${PRODUCT_NAME}.app`;

/** The icon file in the Mac app's Contents/Resources, which its Info.plist names. */
export const MAC_ICON = "icon.icns";

/** Each key's string value in a plist set to the one given; a key that is missing throws. */
function setStrings(xml: string, values: Readonly<Record<string, string>>): string {
  let out = xml;
  for (const [key, value] of Object.entries(values)) {
    const at = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
    if (!at.test(out)) throw new Error(`Electron's Info.plist has no ${key}`);
    out = out.replace(at, `$1${value}$2`);
  }
  return out;
}

/**
 * Electron's Info.plist as TTasks's: the name the menu bar, the Dock and the About window show, the
 * identifier, the icon, the version and the category; with `executable`, the executable's name. A
 * development run (dev.ts) keeps Electron's executable, which keeps it one. Electron signs its macOS
 * app ad hoc with the Info.plist unbound, so there the file changes without breaking the signature.
 */
export function macInfoPlist(xml: string, own: Build, executable?: string): string {
  return setStrings(xml, {
    CFBundleName: PRODUCT_NAME,
    CFBundleDisplayName: PRODUCT_NAME,
    CFBundleIdentifier: DESKTOP_APP_ID,
    CFBundleIconFile: MAC_ICON,
    CFBundleShortVersionString: own.version,
    CFBundleVersion: own.version,
    LSApplicationCategoryType: "public.app-category.productivity",
    ...(executable === undefined ? {} : { CFBundleExecutable: executable }),
  });
}

/** The prefix of Electron's helpers (`Electron Helper (GPU).app` …), and ours. */
const ELECTRON_HELPER = "Electron Helper";
const HELPER = `${PRODUCT_NAME} Helper`;

/**
 * A helper's Info.plist as TTasks's: its name, which is also its executable's, and its identifier.
 * Electron finds a helper by the app's name, so `TTasks Helper (GPU).app` is the GPU helper.
 */
export function macHelperPlist(xml: string): string {
  const name = /<key>CFBundleName<\/key>\s*<string>([^<]*)<\/string>/.exec(xml)?.[1] ?? "";
  if (!name.startsWith(ELECTRON_HELPER)) throw new Error(`not an Electron helper: ${name}`);
  return setStrings(xml, {
    CFBundleName: HELPER + name.slice(ELECTRON_HELPER.length),
    CFBundleIdentifier: `${DESKTOP_APP_ID}.helper`,
  });
}

/** The asar Electron's Info.plist vouches for: its default app, which the app leaves out. */
const ASAR_INTEGRITY =
  /\s*<key>ElectronAsarIntegrity<\/key>\s*<dict>\s*<key>[^<]*<\/key>\s*<dict>[^]*?<\/dict>\s*<\/dict>/;

/** The installed app's Info.plist: TTasks's, its executable TTasks, no word of the default app. */
export function macAppPlist(xml: string, own: Build): string {
  return macInfoPlist(xml, own, PRODUCT_NAME).replace(ASAR_INTEGRITY, "");
}

/** Where Electron's macOS zip puts each of its files in TTasks.app; undefined leaves one out. */
export function macPlace(path: string): string | undefined {
  if (!path.startsWith("Electron.app/")) return path;
  const inside = path.slice("Electron.app/".length);
  if (
    inside === "Contents/Resources/default_app.asar" ||
    inside === "Contents/Resources/electron.icns"
  ) {
    return undefined;
  }
  const locale = /(?:^|\/)([^/]+)\.lproj(?:\/|$)/.exec(inside)?.[1];
  if (locale !== undefined && locale !== "en") return undefined;
  const named = (
    inside === "Contents/MacOS/Electron" ? `Contents/MacOS/${PRODUCT_NAME}` : inside
  ).replaceAll(`/${ELECTRON_HELPER}`, `/${HELPER}`);
  return `${MAC_APP}/${named}`;
}

/** The Mac app's executable, by its path in `app/`. */
export const MAC_BINARY = `${MAC_APP}/Contents/MacOS/${PRODUCT_NAME}`;

/**
 * The macOS `app/` folder: TTasks.app from Electron's pinned zip (macPlace), its Info.plists as
 * TTasks's, our icon and resources/app, signed ad hoc in `work`, with Electron's licences beside it.
 */
export async function macApp(zip: Buffer, own: Build, work: string): Promise<AppFolder> {
  const helperPlist = new RegExp(
    `^${MAC_APP}/Contents/Frameworks/${HELPER}[^/]*\\.app/Contents/Info\\.plist$`,
  );
  const app = await electronApp(zip, own, {
    place: macPlace,
    edit: (path, data) =>
      path === `${MAC_APP}/Contents/Info.plist`
        ? Buffer.from(macAppPlist(data.toString("utf8"), own))
        : helperPlist.test(path)
          ? Buffer.from(macHelperPlist(data.toString("utf8")))
          : data,
    binary: MAC_BINARY,
    resources: `${MAC_APP}/Contents/Resources/app`,
  });
  const files = new Map(app.files);
  files.set(`${MAC_APP}/Contents/Resources/${MAC_ICON}`, { data: macIcon(), exec: false });
  const unsigned = checked({ files: sorted(files), links: app.links }, MAC_BINARY, true);
  return signMacApp(unsigned, MAC_APP, work);
}

/** Writes the app folder at `dir`, which is made anew: each file with its mode, then the links. */
export function layOutApp(app: AppFolder, dir: string): void {
  rmSync(dir, { recursive: true, force: true });
  makeDir(dir, 0o755);
  for (const [path, file] of app.files) {
    const at = join(dir, ...path.split("/"));
    makeDir(dirname(at), 0o755);
    const fd = createFile(at, file.exec ? 0o755 : 0o644);
    try {
      writeAll(fd, file.data);
    } finally {
      closeSync(fd);
    }
  }
  for (const [path, target] of app.links) {
    const at = join(dir, ...path.split("/"));
    makeDir(dirname(at), 0o755);
    symlinkSync(target, at);
  }
}

/**
 * The app folder with its `bundle` signed ad hoc (`codesign --force --deep --sign -`), each nested
 * helper and framework too: laid out in `work`, signed there, and read back with what codesign
 * added. macOS only.
 */
export function signMacApp(app: AppFolder, bundle: string, work: string): AppFolder {
  if (process.platform !== "darwin") {
    throw new Error("the macOS app is signed with codesign: build darwin-arm64 on macOS");
  }
  layOutApp(app, work);
  const run = spawnSync("codesign", ["--force", "--deep", "--sign", "-", join(work, bundle)], {
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`codesign could not sign ${bundle}: ${run.stderr.trim()}`);
  const listing = listFolder(work);
  if (listing.problems.length > 0) throw new Error(listing.problems.join("; "));
  const files = new Map<string, AppFile>();
  for (const path of listing.files) {
    const at = join(work, ...path.split("/"));
    files.set(path, { data: readFileSync(at), exec: (statSync(at).mode & 0o111) !== 0 });
  }
  rmSync(work, { recursive: true, force: true });
  return { files: sorted(files), links: sorted(new Map(Object.entries(listing.links))) };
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

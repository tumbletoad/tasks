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
import { PRODUCT_ID, PRODUCT_NAME, PUBLISHER } from "@ttasks/brand";
import { ICON_SVG, iconPng } from "@ttasks/brand/icons";
import { readZip } from "../../packages/service/src/version/archive.ts";
import type { Build } from "./src/rules.ts";

export const DESKTOP_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(DESKTOP_DIR, "..", "..");

export type ElectronPlatform = "linux-x64" | "linux-arm64" | "win32-x64";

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
export async function fetchElectron(platform: ElectronPlatform, cacheDir: string): Promise<Buffer> {
  const entry = ELECTRON_PIN.platforms[platform];
  const file = join(cacheDir, `electron-v${ELECTRON_PIN.version}`, entry.file);
  let data: Buffer;
  if (existsSync(file)) {
    data = readFileSync(file);
  } else {
    const url = new URL(entry.file, ELECTRON_PIN.base).href;
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok) throw new Error(`GET ${url}: HTTP ${String(response.status)}`);
    data = Buffer.from(await response.arrayBuffer());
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

/** The sizes of the executable's icon: what Explorer, the taskbar and Alt+Tab ask for. */
const EXE_ICON_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;

/** An ICO file of PNG images, one per size (Windows Vista and later read PNG entries). */
export function icoOf(pngs: readonly { readonly size: number; readonly data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const entries: Buffer[] = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const entry = Buffer.alloc(16);
    // 0 stands for 256.
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...pngs.map((png) => png.data)]);
}

/**
 * `electron.exe` as TTasks's window: our icon in place of Electron's first icon group, and the
 * version resource naming the product, its publisher, this version and the file's own name, so
 * Explorer, the taskbar and Task Manager show TTasks. Any signature Electron's file carried is
 * dropped: editing resources voids it.
 */
export function windowsExecutable(data: Buffer, own: Build): Buffer {
  const exe = ResEdit.NtExecutable.from(data, { ignoreCert: true });
  const resources = ResEdit.NtExecutableResource.from(exe);
  const group = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries)[0];
  if (group === undefined) throw new Error("Electron's executable holds no icon group");
  const ico = icoOf(EXE_ICON_SIZES.map((size) => ({ size, data: readFileSync(iconPng(size)) })));
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    group.id,
    group.lang,
    ResEdit.Data.IconFile.from(ico).icons.map((icon) => icon.data),
  );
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

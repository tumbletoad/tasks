// A version folder, assembled from the verified runtime, the launchers and the bundles:
//
//   bin/ttasks                     POSIX launcher (Linux, macOS)
//   bin/launchd/TTasks             launchd wrapper (macOS), named for Login Items
//   bin/ttasks.exe, bin/ttasksw.exe C launchers (Windows)
//   bin/ttasks-run.exe             the holder of a background run's job object (Windows)
//   runtime/node | node.exe       the official Node binary, unmodified
//   runtime/ttam-core | .exe      TTAM Core, the Agent Monitor, from TTAM's release, unmodified
//   lib/ttasks.mjs                 entry: compile cache, then the CLI chunk, the bridge or the shim
//   lib/chunks/*.mjs              the CLI, the three worker entries and their shared chunks
//   lib/bridge.mjs                the bridge, Node built-ins only
//   lib/shim.mjs                  the launch shim, Node built-ins only
//   lib/mcp-offline.json          its offline answers, stamped with this build
//   ui/index.html, ui/assets/*    the page (packages/web), which the service serves
//   ui/manifest.webmanifest, ui/icon*  its web app manifest and icons
//   app/                          the desktop window, Electron with our resources/app
//                                 (apps/desktop/build.ts): its binary app/ttasks-app
//                                 (app/ttasks-app.exe on Windows), or on macOS app/TTasks.app,
//                                 signed ad hoc, whose frameworks' links manifest.json lists
//   licenses/node.txt             Node's licence, from its archive
//   licenses/ttam-core*.txt       TTAM Core's licence and those of what it is built from, from
//                                 its archive
//   LICENSE, NOTICE               TTasks's
//   THIRD_PARTY.txt               the npm packages in lib/ and ui/, with their licences
//   manifest.json                 the build and the SHA-256 of every other file
//
// `native/` (empty unless a fallback SQLite binding is needed) is not made: an archive
// holds no empty folder, and a build has none yet.
import { closeSync, existsSync, readFileSync, symlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { PRODUCT_ID } from "../../packages/brand/src/index.ts";
import { PROTOCOL } from "../../packages/bridge/src/protocol/constants.ts";
import {
  listFolder,
  writeVersionManifest,
  type VersionManifest,
} from "../../packages/service/src/version/folder.ts";
import { createFile, makeDir } from "../../packages/files/src/index.ts";
import type { FileEntry } from "./archive.ts";
import { LAUNCHD_PROGRAM } from "../../packages/service/src/install/render.ts";
import { monitorInFolder } from "../../packages/service/src/monitor/find.ts";
import { osOf, type Platform } from "./platforms.ts";
import type { AppFolder } from "../../apps/desktop/build.ts";

/** Folders whose file names the bundlers pick (content hashes): checked as a whole, not by name. */
const BUNDLED_FOLDERS = ["lib/chunks/", "ui/assets/", "app/"] as const;

/** TTAM Core's licence, and those of what it is built from. */
const MONITOR_LICENSES = ["licenses/ttam-core.txt", "licenses/ttam-core-third-party.txt"] as const;

/** The files of a version folder outside BUNDLED_FOLDERS. */
export function plannedFiles(platform: Platform): string[] {
  const windows = platform === "win-x64";
  return [
    ...(windows
      ? [`bin/${PRODUCT_ID}.exe`, `bin/${PRODUCT_ID}w.exe`, `bin/${PRODUCT_ID}-run.exe`]
      : [`bin/${PRODUCT_ID}`, ...(osOf(platform) === "darwin" ? [LAUNCHD_PROGRAM] : [])]),
    windows ? "runtime/node.exe" : "runtime/node",
    monitorInFolder(windows),
    `lib/${PRODUCT_ID}.mjs`,
    "lib/bridge.mjs",
    "lib/mcp-offline.json",
    "lib/shim.mjs",
    "ui/index.html",
    // The web app manifest and its icons, and the tab's icons, at the page's root.
    "ui/manifest.webmanifest",
    "ui/icon.svg",
    "ui/favicon.svg",
    "ui/icon-32.png",
    "ui/icon-192.png",
    "ui/icon-512.png",
    "licenses/node.txt",
    ...MONITOR_LICENSES,
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY.txt",
  ].sort();
}

/**
 * The files outside `app/` that carry the exec bit in a POSIX archive (the app's own say which of
 * theirs do). Windows needs none.
 */
export function executables(platform: Platform): ReadonlySet<string> {
  return platform === "win-x64"
    ? new Set()
    : new Set([
        `bin/${PRODUCT_ID}`,
        ...(osOf(platform) === "darwin" ? [LAUNCHD_PROGRAM] : []),
        "runtime/node",
        monitorInFolder(false),
      ]);
}

/**
 * Every program of a version folder, by its path in it: executables(), and the app's files that are
 * programs. The folder is written with these modes and the archive carries them; neither is read
 * back from a file system, which on Windows keeps no exec bit.
 */
export function programsOf(platform: Platform, app: AppFolder | undefined): ReadonlySet<string> {
  const programs = new Set(executables(platform));
  if (platform === "win-x64") return programs;
  for (const [file, { exec }] of app?.files ?? []) if (exec) programs.add(`app/${file}`);
  return programs;
}

/** Where each file comes from: a file on disk, or text the build wrote. */
type Source = { readonly file: string } | { readonly text: string } | { readonly data: Buffer };

export interface FolderInput {
  readonly platform: Platform;
  readonly version: string;
  readonly build: string;
  readonly node: {
    readonly version: string;
    readonly sqlite: string;
    readonly binary: string;
    readonly license: string;
  };
  /** TTAM Core: its program and the two licence files from its archive. */
  readonly monitor: {
    readonly binary: string;
    readonly license: string;
    readonly thirdParty: string;
  };
  /**
   * The launchers: the POSIX script's and the launchd wrapper's text (macOS takes the wrapper),
   * or the compiled Windows pair and ttasks-run.exe.
   */
  readonly launchers:
    | { readonly posix: string; readonly launchd: string }
    | { readonly ttasks: string; readonly ttasksw: string; readonly run: string };
  /** The bundler's output folder, which holds lib/. */
  readonly bundle: { readonly out: string; readonly files: readonly string[] };
  /** The page's build (packages/web): its folder, and its files relative to it. */
  readonly ui: { readonly out: string; readonly files: readonly string[] };
  readonly thirdParty: string;
  readonly repoRoot: string;
  /** The desktop window's files and links, relative to `app/` (apps/desktop/build.ts). */
  readonly app?: AppFolder;
}

/** Every file of the folder but manifest.json, with its source. */
function folderSources(input: FolderInput): Map<string, Source> {
  const sources = new Map<string, Source>();
  const windows = input.platform === "win-x64";
  if ("ttasks" in input.launchers) {
    if (!windows) throw new Error("only win-x64 takes the C launchers");
    sources.set(`bin/${PRODUCT_ID}.exe`, { file: input.launchers.ttasks });
    sources.set(`bin/${PRODUCT_ID}w.exe`, { file: input.launchers.ttasksw });
    sources.set(`bin/${PRODUCT_ID}-run.exe`, { file: input.launchers.run });
  } else {
    if (windows) throw new Error("win-x64 needs the C launchers");
    sources.set(`bin/${PRODUCT_ID}`, { text: input.launchers.posix });
    if (osOf(input.platform) === "darwin") {
      sources.set(LAUNCHD_PROGRAM, { text: input.launchers.launchd });
    }
  }
  sources.set(windows ? "runtime/node.exe" : "runtime/node", { file: input.node.binary });
  sources.set(monitorInFolder(windows), { file: input.monitor.binary });
  for (const file of input.bundle.files) sources.set(file, { file: join(input.bundle.out, file) });
  for (const file of input.ui.files) {
    sources.set(`ui/${file}`, { file: join(input.ui.out, ...file.split("/")) });
  }
  sources.set("licenses/node.txt", { file: input.node.license });
  sources.set(MONITOR_LICENSES[0], { file: input.monitor.license });
  sources.set(MONITOR_LICENSES[1], { file: input.monitor.thirdParty });
  sources.set("LICENSE", { file: join(input.repoRoot, "LICENSE") });
  sources.set("NOTICE", { file: join(input.repoRoot, "NOTICE") });
  sources.set("THIRD_PARTY.txt", { text: input.thirdParty });
  for (const [file, { data }] of input.app?.files ?? []) sources.set(`app/${file}`, { data });
  return sources;
}

/**
 * Writes `bytes` into the new file `to` with exactly `mode`, whatever the umask: created
 * exclusively, its mode set on the open file (@ttasks/files), never by its path.
 */
function writeNewFile(to: string, bytes: Uint8Array, mode: number): void {
  const fd = createFile(to, mode);
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const n = writeSync(fd, bytes, offset, bytes.length - offset);
      if (n <= 0) throw new Error(`a write to ${to} made no progress`);
      offset += n;
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * Creates the version folder at `out` (which must not exist), writes its manifest.json and returns
 * the manifest. The folder holds exactly the planned files, lib/chunks/, ui/assets/ and
 * manifest.json.
 */
export function assembleVersionFolder(out: string, input: FolderInput): VersionManifest {
  if (existsSync(out)) throw new Error(`${out} already exists`);
  const sources = folderSources(input);
  const exec = programsOf(input.platform, input.app);
  for (const [rel, source] of [...sources].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const to = join(out, ...rel.split("/"));
    // Folders 0755 and files 0644 or 0755, exactly, whatever the umask: the archive sets the same
    // modes itself, and this makes the folder runnable and readable as it stands, too.
    makeDir(dirname(to), 0o755);
    const bytes =
      "file" in source
        ? readFileSync(source.file)
        : "data" in source
          ? source.data
          : Buffer.from(source.text, "utf8");
    writeNewFile(to, bytes, exec.has(rel) ? 0o755 : 0o644);
  }
  for (const [path, target] of input.app?.links ?? []) {
    const at = join(out, "app", ...path.split("/"));
    makeDir(dirname(at), 0o755);
    symlinkSync(target, at);
  }
  const planned = plannedFiles(input.platform);
  const present = listFolder(out).files;
  const unplanned = present.filter(
    (f) => !planned.includes(f) && !BUNDLED_FOLDERS.some((folder) => f.startsWith(folder)),
  );
  const missing = planned.filter((f) => !present.includes(f));
  if (unplanned.length > 0 || missing.length > 0) {
    throw new Error(
      `the version folder does not match its plan: extra ${unplanned.join(", ") || "none"}, missing ${missing.join(", ") || "none"}`,
    );
  }
  return writeVersionManifest(out, {
    version: input.version,
    build: input.build,
    platform: input.platform,
    node: input.node.version,
    sqlite: input.node.sqlite,
    protocol: { min: PROTOCOL, max: PROTOCOL },
  });
}

/**
 * A version folder's files as archive entries, `programs` (programsOf) with the exec bit. Its links
 * stay out: manifest.json lists them, and whoever unpacks the archive makes them.
 */
export function folderEntries(
  dir: string,
  platform: Platform,
  programs: ReadonlySet<string>,
): FileEntry[] {
  const listing = listFolder(dir);
  if (listing.problems.length > 0) throw new Error(listing.problems.join("; "));
  return listing.files.map((rel) => ({
    path: rel,
    data: readFileSync(join(dir, ...rel.split("/"))),
    mode: platform !== "win-x64" && programs.has(rel) ? 0o755 : 0o644,
  }));
}

/** Files the scan skips: Node's and TTAM Core's, which the build does not make. */
const NOT_OURS = new Set([
  "runtime/node",
  "runtime/node.exe",
  "licenses/node.txt",
  monitorInFolder(false),
  monitorInFolder(true),
  ...MONITOR_LICENSES,
]);

/** Machine paths shorter than this are not searched for: they would match ordinary text. */
const MIN_NEEDLE = 8;

/**
 * The spellings of this machine's paths that must never reach a version folder: the builder's
 * home folder and the repository and work folders, with either separator, JSON-escaped, as a file
 * URL, and lowercased on Windows. Each is searched as UTF-8 and as UTF-16 (the launchers' strings).
 */
export function machinePathNeedles(paths: readonly string[]): string[] {
  const needles = new Set<string>();
  for (const raw of paths) {
    const path = raw.replace(/[\\/]+$/, "");
    if (path.length < MIN_NEEDLE) continue;
    const forward = path.replaceAll("\\", "/");
    const backward = path.replaceAll("/", "\\");
    for (const form of [path, forward, backward, backward.replaceAll("\\", "\\\\")]) {
      needles.add(form);
      if (process.platform === "win32") needles.add(form.toLowerCase());
    }
    needles.add(encodeURI(forward));
  }
  return [...needles].filter((n) => n.length >= MIN_NEEDLE).sort();
}

/** The paths of this build machine that machinePathNeedles spells out. */
export function buildMachinePaths(repoRoot: string, work: string): string[] {
  return [homedir(), repoRoot, work];
}

/**
 * One message per file of the folder that holds a machine path. NOT_OURS is skipped: the build
 * does not make those files, and they are the official ones.
 */
export function scanForMachinePaths(dir: string, needles: readonly string[]): string[] {
  const forms = needles.flatMap((n) => [Buffer.from(n, "utf8"), Buffer.from(n, "utf16le")]);
  const hits: string[] = [];
  for (const rel of listFolder(dir).files) {
    if (NOT_OURS.has(rel)) continue;
    const data = readFileSync(join(dir, ...rel.split("/")));
    const lower =
      process.platform === "win32"
        ? Buffer.from(data.toString("latin1").toLowerCase(), "latin1")
        : data;
    if (forms.some((form) => data.includes(form) || lower.includes(form))) hits.push(rel);
  }
  return hits;
}

// TTAM Core, the Agent Monitor a version folder carries: TTAM's release archive for the platform,
// downloaded and accepted only when its SHA-256 equals the one in monitor-pin.json. TTAM's archives
// carry GitHub attestations: whoever changes the pin checks each archive once, by hand
// (`gh attestation verify <archive> --repo tumbletoad/ttam`), before writing its digest here. A
// cached download is checked again like a fresh one. The program and its two licence files are then
// read out of the archive unchanged.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { archivePicker } from "./archive.ts";
import { cachedDownload } from "./download.ts";
import { sha256 } from "./node-runtime.ts";
import type { Platform } from "./platforms.ts";

const MONITOR_PIN_FILE = join(dirname(fileURLToPath(import.meta.url)), "monitor-pin.json");

export interface MonitorPin {
  /** TTAM's version, as the core's hello names it. */
  version: string;
  /** The commit the release was built from; the hello names its first hex digits. */
  commit: string;
  /** The release's download address, ending in a slash. */
  base: string;
  /** Per platform: the archive, its SHA-256, and the paths in it of the program and its licences. */
  platforms: Record<
    Platform,
    { file: string; sha256: string; binary: string; license: string; thirdParty: string }
  >;
}

export function loadMonitorPin(file: string = MONITOR_PIN_FILE): MonitorPin {
  return JSON.parse(readFileSync(file, "utf8")) as MonitorPin;
}

export interface FetchedMonitor {
  /** The extracted program, byte for byte the one in the checked archive. */
  readonly binary: string;
  /** TTAM's licence. */
  readonly license: string;
  /** The licences of what the core is built from. */
  readonly thirdParty: string;
  readonly version: string;
  readonly commit: string;
}

/** Downloads, checks and extracts the pinned TTAM Core for one platform. */
export async function fetchMonitorCore(options: {
  readonly pin?: MonitorPin;
  readonly platform: Platform;
  /** Folder for downloads and the extracted files. Re-used across runs, checked every time. */
  readonly cacheDir: string;
  readonly log?: (line: string) => void;
}): Promise<FetchedMonitor> {
  const pin = options.pin ?? loadMonitorPin();
  const log = options.log ?? (() => undefined);
  const entry = pin.platforms[options.platform];
  const dir = join(options.cacheDir, `ttam-core-v${pin.version}`);
  mkdirSync(dir, { recursive: true });
  const archive = await cachedDownload(new URL(entry.file, pin.base).href, join(dir, entry.file));
  const digest = sha256(archive);
  if (digest !== entry.sha256) {
    throw new Error(`${entry.file} does not match monitor-pin.json (its SHA-256 is ${digest})`);
  }
  log(`ttam-core: ${entry.file} matches monitor-pin.json (${entry.sha256})`);
  const pick = archivePicker(archive, options.platform, entry.file);
  const out = join(dir, options.platform);
  mkdirSync(out, { recursive: true });
  const binary = join(out, options.platform === "win-x64" ? "ttam-core.exe" : "ttam-core");
  const license = join(out, "LICENSE");
  const thirdParty = join(out, "THIRD-PARTY-LICENSES.txt");
  writeFileSync(binary, pick(entry.binary), { mode: 0o755 });
  writeFileSync(license, pick(entry.license));
  writeFileSync(thirdParty, pick(entry.thirdParty));
  return { binary, license, thirdParty, version: pin.version, commit: pin.commit };
}

/**
 * Whether a core's hello names the pinned build: the pin's version, and its commit by the first
 * twelve or more hex digits, as TTAM stamps it.
 */
export function namesPinnedBuild(
  build: { readonly version: string; readonly build: string | null },
  pin: { readonly version: string; readonly commit: string },
): boolean {
  return (
    build.version === pin.version &&
    build.build !== null &&
    build.build.length >= 12 &&
    pin.commit.startsWith(build.build)
  );
}

// TTAM Core's download, offline: an archive shaped like TTAM's release archives, put where the
// build's cache finds it, is taken only when its SHA-256 is the pinned one.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { writeTarGz, writeZip } from "./archive.ts";
import {
  fetchMonitorCore,
  loadMonitorPin,
  namesPinnedBuild,
  type MonitorPin,
} from "./monitor-core.ts";
import { sha256 } from "./node-runtime.ts";
import { PLATFORMS, type Platform } from "./platforms.ts";

const pin = loadMonitorPin();

let work: string;
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "ttasks-monitor-core-"));
});
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

/** A release archive as TTAM packs one, in the cache folder, and the pin that names it. */
function cachedArchive(platform: Platform, cacheDir: string, digest?: string): MonitorPin {
  const entry = pin.platforms[platform];
  const files = [
    { path: entry.binary, data: Buffer.from("the program\n"), mode: 0o755 },
    { path: entry.license, data: Buffer.from("TTAM's licence\n"), mode: 0o644 },
    { path: entry.thirdParty, data: Buffer.from("its dependencies' licences\n"), mode: 0o644 },
  ];
  const archive = platform === "win-x64" ? writeZip(files) : writeTarGz(files);
  const dir = join(cacheDir, `ttam-core-v${pin.version}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, entry.file), archive);
  return {
    ...pin,
    platforms: { ...pin.platforms, [platform]: { ...entry, sha256: digest ?? sha256(archive) } },
  };
}

describe("[A2.3.12.1.build.monitor-core] TTAM Core is the pinned release archive's", () => {
  test("the pin names a version, a commit and the tag's release, and each platform's archive as TTAM names it", () => {
    expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(pin.base).toBe(`https://github.com/tumbletoad/ttam/releases/download/v${pin.version}/`);
    expect(Object.keys(pin.platforms).sort()).toEqual([...PLATFORMS].sort());
    for (const platform of PLATFORMS) {
      const top = `ttam-core-${pin.version}-${platform}`;
      expect(pin.platforms[platform]).toMatchObject({
        file: `${top}.${platform === "win-x64" ? "zip" : "tar.gz"}`,
        binary: `${top}/ttam-core${platform === "win-x64" ? ".exe" : ""}`,
        license: `${top}/LICENSE`,
        thirdParty: `${top}/THIRD-PARTY-LICENSES.txt`,
      });
    }
  });

  test("an archive with the pinned digest gives its program and licences unchanged", async () => {
    for (const platform of ["linux-x64", "win-x64"] as const) {
      const cacheDir = join(work, `good-${platform}`);
      const fetched = await fetchMonitorCore({
        pin: cachedArchive(platform, cacheDir),
        platform,
        cacheDir,
      });
      expect(readFileSync(fetched.binary, "utf8")).toBe("the program\n");
      expect(readFileSync(fetched.license, "utf8")).toBe("TTAM's licence\n");
      expect(readFileSync(fetched.thirdParty, "utf8")).toBe("its dependencies' licences\n");
      expect(fetched).toMatchObject({ version: pin.version, commit: pin.commit });
    }
  });

  test("an archive with another digest is refused, also from the cache", async () => {
    const cacheDir = join(work, "bad");
    const other = cachedArchive("linux-x64", cacheDir, "0".repeat(64));
    await expect(fetchMonitorCore({ pin: other, platform: "linux-x64", cacheDir })).rejects.toThrow(
      `${pin.platforms["linux-x64"].file} does not match monitor-pin.json`,
    );
  });

  test("a hello names the pinned build by its version and the commit's first twelve or more digits", () => {
    const given = { version: "0.1.0", commit: "fb6258750d1b3db969b29ae8b80dc79ab3b1b4d1" };
    expect(namesPinnedBuild({ version: "0.1.0", build: "fb6258750d1b" }, given)).toBe(true);
    expect(namesPinnedBuild({ version: "0.1.0", build: "fb6258750d1b3d" }, given)).toBe(true);
    expect(namesPinnedBuild({ version: "0.1.1", build: "fb6258750d1b" }, given)).toBe(false);
    expect(namesPinnedBuild({ version: "0.1.0", build: "fb6258750d1c" }, given)).toBe(false);
    expect(namesPinnedBuild({ version: "0.1.0", build: "fb62587" }, given)).toBe(false);
    expect(namesPinnedBuild({ version: "0.1.0", build: null }, given)).toBe(false);
  });
});

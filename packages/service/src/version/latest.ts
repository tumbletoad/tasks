// The newest stable release on GitHub, for `ttasks update` without an archive: one unauthenticated
// request to the releases API, then, only when an update is asked for, this platform's archive,
// SHA256SUMS and its signature, downloaded by the exact tag. Nothing about the person, the machine
// or the spaces is sent; GitHub sees the address, and a download also shows the version and the
// platform. Nothing downloaded is trusted here: the updater verifies it with the installed
// version's own keys before anything of it is unpacked (release.ts verifyRelease).
import { closeSync, existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_NAME, RELEASE_REPOSITORY } from "@ttasks/brand";
import { createFile, makeDir, writeAll } from "@ttasks/files";
import { isAppVersion } from "@ttasks/storage";
import { isVersionName } from "./folder.ts";
import { archiveName, RAW_SIGNATURE, releaseAssets, SUMS_FILE, type Platform } from "./release.ts";

/** Where releases are asked for and downloaded from. Tests serve their own. */
export interface ReleaseSource {
  /** The URL that answers GitHub's `releases/latest` document. */
  readonly latest: string;
  /** The folder of a release's files: `<downloads>/v<version>/<name>`. */
  readonly downloads: string;
}

export const GITHUB: ReleaseSource = {
  latest: `https://api.github.com/repos/${RELEASE_REPOSITORY}/releases/latest`,
  downloads: `https://github.com/${RELEASE_REPOSITORY}/releases/download`,
};

/** The newest stable release. */
export interface LatestRelease {
  readonly version: string;
  /** The release's page on GitHub, for its notes. */
  readonly page: string | undefined;
}

/** Why the newest release could not be found or downloaded, in words for people. */
export class LatestError extends Error {
  override readonly name = "LatestError";
}

/** How long one request may take before it is given up. */
const REQUEST_MS = 30_000;
/** GitHub's own limit on a release asset: a larger answer is not a release file. */
const MAX_FILE_BYTES = 2 * 1024 ** 3;

/** What a request says of itself: the product's name, and for the release question its format. */
const NAMED = { "User-Agent": PRODUCT_NAME };
const RELEASE_QUESTION = { ...NAMED, Accept: "application/vnd.github+json" };

async function request(
  url: string,
  headers: Record<string, string>,
  timeoutMs = REQUEST_MS,
): Promise<Response> {
  try {
    return await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const cause = (error as { cause?: { code?: unknown } }).cause?.code;
    throw new LatestError(
      `GitHub could not be reached (${typeof cause === "string" ? cause : (error as Error).name}).`,
    );
  }
}

/**
 * Asks for the newest stable release: its version, once every file a release holds is there.
 * Undefined while none is published: nothing is newer then.
 */
export async function findLatest(
  source: ReleaseSource = GITHUB,
): Promise<LatestRelease | undefined> {
  const answer = await request(source.latest, RELEASE_QUESTION);
  if (answer.status === 403 || answer.status === 429) {
    throw new LatestError(
      "GitHub limits how often one address may ask for releases. Try again in an hour.",
    );
  }
  if (answer.status === 404) return undefined;
  if (!answer.ok) throw new LatestError(`GitHub answered ${String(answer.status)}.`);
  let body: unknown;
  try {
    body = await answer.json();
  } catch {
    throw new LatestError("GitHub's answer about the newest release could not be read.");
  }
  const release = (body ?? {}) as Record<string, unknown>;
  const tag = release["tag_name"];
  const version = typeof tag === "string" && tag.startsWith("v") ? tag.slice(1) : undefined;
  if (
    version === undefined ||
    !isAppVersion(version) ||
    !isVersionName(version) ||
    release["draft"] === true ||
    release["prerelease"] === true
  ) {
    throw new LatestError("GitHub's newest release does not name a stable version.");
  }
  const names = new Set(
    (Array.isArray(release["assets"]) ? (release["assets"] as unknown[]) : []).map((asset) =>
      typeof asset === "object" && asset !== null ? (asset as { name?: unknown }).name : undefined,
    ),
  );
  if (!releaseAssets(version).every((name) => names.has(name))) {
    throw new LatestError(
      `${PRODUCT_NAME} ${version} is not complete on GitHub yet. Try again later.`,
    );
  }
  const page = release["html_url"];
  return {
    version,
    page:
      typeof page === "string" && page.startsWith(`https://github.com/${RELEASE_REPOSITORY}/`)
        ? page
        : undefined,
  };
}

/** The files the updater needs from a release, for this platform. */
export const downloadNames = (version: string, platform: Platform): string[] => [
  archiveName(version, platform),
  SUMS_FILE,
  RAW_SIGNATURE,
];

/**
 * Downloads the files of `version` for `platform` into `dir` (made owner-only), each to a
 * `.part` file renamed into place once complete, and returns the archive's path. A file that is
 * there already is complete and is kept: the updater verifies it before anything is unpacked.
 */
export async function downloadRelease(
  version: string,
  platform: Platform,
  dir: string,
  source: ReleaseSource = GITHUB,
  maxBytes = MAX_FILE_BYTES,
  io: { readonly write: (fd: number, chunk: Uint8Array) => void } = { write: writeAll },
): Promise<string> {
  local(dir, () => makeDir(dir, 0o700));
  for (const name of downloadNames(version, platform)) {
    const path = join(dir, name);
    if (existsSync(path)) continue;
    const part = `${path}.part`;
    rmSync(part, { force: true });
    // A slow line may take a while for the archive; the bound is for a request that hangs.
    const answer = await request(`${source.downloads}/v${version}/${name}`, NAMED, 30 * 60_000);
    if (!answer.ok || answer.body === null) {
      throw new LatestError(
        `${name} could not be downloaded (GitHub answered ${String(answer.status)}).`,
      );
    }
    const fd = local(dir, () => createFile(part, 0o600));
    let size = 0;
    try {
      for await (const chunk of answer.body as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new LatestError(`${name} is larger than a release file can be.`);
        local(dir, () => {
          io.write(fd, chunk);
        });
      }
    } catch (error) {
      closeSync(fd);
      rmSync(part, { force: true });
      if (error instanceof LatestError) throw error;
      throw new LatestError(`${name} could not be downloaded: the transfer broke off.`);
    }
    closeSync(fd);
    local(dir, () => {
      renameSync(part, path);
    });
  }
  return join(dir, archiveName(version, platform));
}

/** Runs a file operation in `dir`; one that fails is said as what it is, with the folder. */
function local<T>(dir: string, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const why =
      code === "ENOSPC"
        ? "there is no room left on its drive"
        : code === "EACCES" || code === "EPERM"
          ? "this account may not write there"
          : `it could not be written (${code ?? "an unknown error"})`;
    throw new LatestError(`The download could not be kept in ${dir}: ${why}.`);
  }
}

// The newest release, for `ttasks update` without an archive: one request for the update feed at
// TTasks's own address, then, only when an update is asked for, this platform's archive,
// SHA256SUMS and its signature, downloaded by the exact version. Redirect rules on the domain lead
// each address to where the releases live (release.ts). Nothing about the person, the machine or
// the spaces is sent; a download shows the version and the platform. The feed is trusted only to
// name the newest version: the updater verifies what it downloads with the installed version's
// own keys before anything of it is unpacked (release.ts verifyRelease).
import { closeSync, existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_NAME } from "@ttasks/brand";
import { UpdateFeed } from "@ttasks/contracts/update-feed";
import { createFile, makeDir, writeAll } from "@ttasks/files";
import { isAppVersion } from "@ttasks/storage";
import { isVersionName } from "./folder.ts";
import {
  archiveName,
  downloadPath,
  FEED_PATH,
  notesPath,
  PUBLIC_ORIGIN,
  RAW_SIGNATURE,
  SUMS_FILE,
  type Platform,
} from "./release.ts";

/** Where the feed is read and the files downloaded from: TTasks's own origin. Tests serve their own. */
export const RELEASE_ORIGIN: string = PUBLIC_ORIGIN;

/** The newest release. */
export interface LatestRelease {
  readonly version: string;
  /** The release's page, for its notes. */
  readonly page: string;
}

/** Why the newest release could not be found or downloaded, in words for people. */
export class LatestError extends Error {
  override readonly name = "LatestError";
}

/** How long one request may take before it is given up. */
const REQUEST_MS = 30_000;
/** A feed is a few bytes: a larger answer is no feed, and is not read further. */
const MAX_FEED_BYTES = 64 * 1024;
/** GitHub's own limit on a release asset: a larger answer is not a release file. */
const MAX_FILE_BYTES = 2 * 1024 ** 3;

/** What a request says of itself: the product's name. */
const NAMED = { "User-Agent": PRODUCT_NAME };

/** An answer, or why none came. */
async function request(url: string, timeoutMs: number): Promise<Response | "timeout" | "none"> {
  try {
    return await fetch(url, { headers: NAMED, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    return (error as Error).name === "TimeoutError" ? "timeout" : "none";
  }
}

/**
 * The text of `answer`'s body when it is at most `max` bytes, "timeout" when the request's time
 * ran out on it, or undefined when it is larger or breaks off.
 */
async function readText(answer: Response, max: number): Promise<string | "timeout" | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of (answer.body ?? []) as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      // Leaving the loop cancels the rest of the body.
      if (size > max) return undefined;
      chunks.push(chunk);
    }
  } catch (error) {
    return (error as Error).name === "TimeoutError" ? "timeout" : undefined;
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * The version an update feed names, or undefined when `text` is no feed: JSON in the feed's shape
 * whose version is an app version that can name a version folder. A release run reads its own
 * feed with this too.
 */
export function readFeed(text: string): string | undefined {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  const feed = UpdateFeed.safeParse(body);
  if (!feed.success) return undefined;
  const { version } = feed.data;
  return isAppVersion(version) && isVersionName(version) ? version : undefined;
}

/**
 * The newest release, as its update feed names it. Anything but a feed that was read is a
 * LatestError: only a feed says whether this copy is up to date.
 */
export async function findLatest(
  origin: string = RELEASE_ORIGIN,
  timeoutMs = REQUEST_MS,
): Promise<LatestRelease> {
  const answer = await request(`${origin}${FEED_PATH}`, timeoutMs);
  if (answer === "timeout") throw new LatestError("The update check timed out.");
  if (answer === "none") throw new LatestError("Could not check for updates: nothing answered.");
  if (!answer.ok) {
    await answer.body?.cancel();
    throw new LatestError(`Could not check for updates (HTTP ${String(answer.status)}).`);
  }
  // The request's time bound holds for its body too.
  const text = await readText(answer, MAX_FEED_BYTES);
  if (text === "timeout") throw new LatestError("The update check timed out.");
  const version = text === undefined ? undefined : readFeed(text);
  if (version === undefined) {
    throw new LatestError("Could not check for updates: the answer was not an update feed.");
  }
  return { version, page: `${origin}${notesPath(version)}` };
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
  origin: string = RELEASE_ORIGIN,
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
    const answer = await request(`${origin}${downloadPath(version, name)}`, 30 * 60_000);
    if (answer === "timeout")
      throw new LatestError(`${name} could not be downloaded: it timed out.`);
    if (answer === "none") {
      throw new LatestError(`${name} could not be downloaded: nothing answered.`);
    }
    if (!answer.ok || answer.body === null) {
      await answer.body?.cancel();
      throw new LatestError(`${name} could not be downloaded (HTTP ${String(answer.status)}).`);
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

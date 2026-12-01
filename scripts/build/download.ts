// Every download of the build and the release's build: Node's runtime, its SHASUMS256.txt and the
// signature (node-runtime.ts), and Electron (apps/desktop/build.ts). The download servers answer a
// 5xx or drop a connection now and then, so such a failure is tried again after a short pause, a
// few times and well under a minute in all, and the log says so. A 404 or another 4xx fails at
// once with its own words. What comes back is only bytes: its checksum or signature is checked by
// the caller, and a mismatch fails there at once, never tried again.

export type Fetch = (url: string, init: { redirect: "follow" }) => Promise<Response>;

export interface DownloadOptions {
  /** Tests answer with their own. */
  readonly fetch?: Fetch;
  /** Tests wait for nothing. */
  readonly pause?: (ms: number) => Promise<void>;
  readonly log?: (line: string) => void;
}

/** The pauses before the second, third and fourth try: 17 seconds in all. */
export const RETRY_PAUSES_MS = [2_000, 5_000, 10_000] as const;

/** A download that failed for good: a 4xx, or every try met a 5xx or a dropped connection. */
export class DownloadError extends Error {
  override readonly name = "DownloadError";
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The bytes at `url`, following redirects. */
export async function download(url: string, options: DownloadOptions = {}): Promise<Buffer> {
  const get: Fetch = options.fetch ?? ((u, init) => fetch(u, init));
  const pause = options.pause ?? wait;
  const log =
    options.log ??
    ((line: string) => {
      console.log(line);
    });
  for (let tried = 1; ; tried += 1) {
    let failure: string;
    try {
      const response = await get(url, { redirect: "follow" });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      if (response.status < 500)
        throw new DownloadError(`GET ${url}: HTTP ${String(response.status)}`);
      failure = `HTTP ${String(response.status)}`;
    } catch (error) {
      if (error instanceof DownloadError) throw error;
      failure = error instanceof Error ? error.message : "the connection failed";
    }
    const next = RETRY_PAUSES_MS[tried - 1];
    if (next === undefined) {
      throw new DownloadError(`GET ${url}: ${failure} (tried ${String(tried)} times)`);
    }
    log(`GET ${url}: ${failure}; trying again in ${String(next / 1_000)} s`);
    await pause(next);
  }
}

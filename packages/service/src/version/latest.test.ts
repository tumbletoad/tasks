// The newest release as `ttasks update` finds and downloads it, against a release served on this
// machine: nothing in this file reaches GitHub.
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RELEASE_REPOSITORY } from "@ttasks/brand";
import { afterEach, describe, expect, test } from "vitest";
import {
  downloadNames,
  downloadRelease,
  findLatest,
  LatestError,
  type ReleaseSource,
} from "./latest.ts";
import { releaseAssets } from "./release.ts";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "ttasks-latest-"));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

interface Served {
  readonly source: ReleaseSource;
  /** Every request's path and all of its headers but `host`. */
  readonly seen: { path: string; headers: Record<string, unknown> }[];
}

/**
 * The whole of what a request says: the product's name, and what Node's fetch adds to every
 * request (formats, compression, no language). The release question asks for GitHub's format.
 */
const SENT = {
  connection: "keep-alive",
  "user-agent": "TTasks",
  accept: "*/*",
  "accept-language": "*",
  "sec-fetch-mode": "cors",
  "accept-encoding": "gzip, deflate",
};
const ASKED = { ...SENT, accept: "application/vnd.github+json" };

/** A release server: `latest` answers the API, `files` the downloads by path. */
async function serve(
  latest: { status: number; body: unknown },
  files: Record<string, Buffer | "break"> = {},
): Promise<Served> {
  const seen: Served["seen"] = [];
  const server: Server = createServer((req: IncomingMessage, res) => {
    const path = req.url ?? "";
    // The host names the test's own port.
    const headers: Record<string, unknown> = { ...req.headers };
    delete headers["host"];
    seen.push({ path, headers });
    if (path === "/api/latest") {
      res.writeHead(latest.status, { "content-type": "application/json" });
      res.end(JSON.stringify(latest.body));
      return;
    }
    const file = files[path];
    if (file === "break") {
      res.writeHead(200, { "content-length": "1000000" });
      res.flushHeaders();
      // The body breaks off once its first part is on its way.
      res.write(Buffer.alloc(1000), () => {
        res.destroy();
      });
      return;
    }
    if (file === undefined) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200);
    res.end(file);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  const base = `http://127.0.0.1:${String(port)}`;
  return { source: { latest: `${base}/api/latest`, downloads: `${base}/dl` }, seen };
}

const release = (version: string, extra: Record<string, unknown> = {}) => ({
  tag_name: `v${version}`,
  draft: false,
  prerelease: false,
  html_url: `https://github.com/${RELEASE_REPOSITORY}/releases/tag/v${version}`,
  assets: releaseAssets(version).map((name) => ({ name })),
  ...extra,
});

const refusal = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof LatestError) return error.message;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe("[A2.3.12.6.update.latest] ttasks update finds the newest stable release and downloads its files for this platform", () => {
  test("the newest release: its version and page, from one request that carries nothing but the product's name", async () => {
    const served = await serve({ status: 200, body: release("0.4.0") });
    expect(await findLatest(served.source)).toEqual({
      version: "0.4.0",
      page: `https://github.com/${RELEASE_REPOSITORY}/releases/tag/v0.4.0`,
    });
    expect(served.seen).toEqual([{ path: "/api/latest", headers: ASKED }]);
  });

  test("a release that is not complete, a draft, a pre-release, a tag that is no version, and a limit are refused in words; with no release published, none is found", async () => {
    const incomplete = release("0.4.0", { assets: [{ name: "SHA256SUMS" }] });
    const cases: [{ status: number; body: unknown }, RegExp][] = [
      [{ status: 200, body: incomplete }, /0\.4\.0 is not complete on GitHub yet/],
      [{ status: 200, body: release("0.4.0", { draft: true }) }, /does not name a stable version/],
      [
        { status: 200, body: release("0.4.0", { prerelease: true }) },
        /does not name a stable version/,
      ],
      [{ status: 200, body: release("../0.4.0") }, /does not name a stable version/],
      [{ status: 200, body: { tag_name: "latest" } }, /does not name a stable version/],
      [{ status: 403, body: {} }, /limits how often one address may ask/],
      [{ status: 500, body: {} }, /GitHub answered 500/],
    ];
    for (const [answer, words] of cases) {
      const served = await serve(answer);
      expect(await refusal(findLatest(served.source)), JSON.stringify(answer)).toMatch(words);
    }
    expect(await findLatest((await serve({ status: 404, body: {} })).source)).toBeUndefined();
    // A page somewhere else is not offered.
    const elsewhere = await serve({
      status: 200,
      body: release("0.4.0", { html_url: "https://example.org/x" }),
    });
    expect((await findLatest(elsewhere.source))?.page).toBeUndefined();
    // Nothing listens: the network is named, not a crash.
    expect(
      await refusal(
        findLatest({ latest: "http://127.0.0.1:9/api/latest", downloads: "http://127.0.0.1:9" }),
      ),
    ).toMatch(/GitHub could not be reached/);
  });

  test("downloads the archive, SHA256SUMS and its signature by the exact tag, owner-only, and keeps a complete file for the next try", async () => {
    const names = downloadNames("0.4.0", "linux-x64");
    expect(names).toEqual(["ttasks-0.4.0-linux-x64.tar.gz", "SHA256SUMS", "SHA256SUMS.sig"]);
    const files = Object.fromEntries(
      names.map((name) => [`/dl/v0.4.0/${name}`, Buffer.from(`bytes of ${name}`)]),
    );
    const served = await serve({ status: 200, body: {} }, files);
    const dir = join(folder(), "downloads", "0.4.0");
    const archive = await downloadRelease("0.4.0", "linux-x64", dir, served.source);
    expect(archive).toBe(join(dir, "ttasks-0.4.0-linux-x64.tar.gz"));
    expect(readdirSync(dir).sort()).toEqual([...names].sort());
    for (const name of names)
      expect(readFileSync(join(dir, name), "utf8")).toBe(`bytes of ${name}`);
    if (process.platform !== "win32") {
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      for (const name of names) expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
    }
    // Each file is asked for with nothing but the product's name beside what fetch always sends.
    expect(served.seen).toEqual(
      names.map((name) => ({ path: `/dl/v0.4.0/${name}`, headers: SENT })),
    );
    // Again: the complete files are kept, nothing is asked for.
    await downloadRelease("0.4.0", "linux-x64", dir, served.source);
    expect(served.seen).toHaveLength(names.length);
  });

  test("a transfer that breaks off, a missing file or one larger than a release file leaves no file behind", async () => {
    const [archive = "", sums = "", sig = ""] = downloadNames("0.4.0", "linux-x64");
    const dir = join(folder(), "0.4.0");
    const broken = await serve({ status: 200, body: {} }, { [`/dl/v0.4.0/${archive}`]: "break" });
    expect(await refusal(downloadRelease("0.4.0", "linux-x64", dir, broken.source))).toMatch(
      /could not be downloaded: the transfer broke off/,
    );
    expect(readdirSync(dir)).toEqual([]);
    const missing = await serve(
      { status: 200, body: {} },
      { [`/dl/v0.4.0/${archive}`]: Buffer.from("a") },
    );
    expect(await refusal(downloadRelease("0.4.0", "linux-x64", dir, missing.source))).toMatch(
      /SHA256SUMS could not be downloaded \(GitHub answered 404\)/,
    );
    expect(readdirSync(dir)).toEqual([archive]);
    rmSync(join(dir, archive));
    const large = await serve(
      { status: 200, body: {} },
      {
        [`/dl/v0.4.0/${archive}`]: Buffer.alloc(64),
        [`/dl/v0.4.0/${sums}`]: Buffer.alloc(1),
        [`/dl/v0.4.0/${sig}`]: Buffer.alloc(1),
      },
    );
    expect(await refusal(downloadRelease("0.4.0", "linux-x64", dir, large.source, 32))).toMatch(
      /larger than a release file can be/,
    );
    expect(existsSync(join(dir, `${archive}.part`))).toBe(false);
    writeFileSync(join(dir, "unrelated"), "");
    expect(readdirSync(dir)).toEqual(["unrelated"]);
  });

  test("a full disk or a folder this account may not write is said as that, with the folder; complete files stay", async () => {
    const names = downloadNames("0.4.0", "linux-x64");
    const files = Object.fromEntries(
      names.map((name) => [`/dl/v0.4.0/${name}`, Buffer.from(`bytes of ${name}`)]),
    );
    const served = await serve({ status: 200, body: {} }, files);
    const dir = join(folder(), "0.4.0");
    // Each small file comes in one chunk: the third file's write finds the drive full.
    let writes = 0;
    const full = {
      write: (fd: number, chunk: Uint8Array) => {
        writes += 1;
        if (writes === 3) throw Object.assign(new Error("full"), { code: "ENOSPC" });
        writeSync(fd, chunk);
      },
    };
    const said = await refusal(
      downloadRelease("0.4.0", "linux-x64", dir, served.source, undefined, full),
    );
    expect(said).toBe(
      `The download could not be kept in ${dir}: there is no room left on its drive.`,
    );
    expect(readdirSync(dir).sort()).toEqual(names.slice(0, 2).sort());
    const denied = {
      write: () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
    };
    expect(
      await refusal(downloadRelease("0.4.0", "linux-x64", dir, served.source, undefined, denied)),
    ).toBe(`The download could not be kept in ${dir}: this account may not write there.`);
    // The two complete files stayed and were not asked for again; the third is still missing.
    expect(readdirSync(dir).sort()).toEqual(names.slice(0, 2).sort());
  });
});

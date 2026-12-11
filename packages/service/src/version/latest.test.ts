// The newest release as `ttasks update` finds and downloads it, against a release served on this
// machine at TTasks's own paths: nothing in this file reaches the internet.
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
import { afterEach, describe, expect, test } from "vitest";
import { downloadNames, downloadRelease, findLatest, LatestError, readFeed } from "./latest.ts";
import { feedText } from "./release.ts";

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
  readonly origin: string;
  /** Every request's path and all of its headers but `host`. */
  readonly seen: { path: string; headers: Record<string, unknown> }[];
}

/**
 * The whole of what a request says: the product's name, and what Node's fetch adds to every
 * request (formats, compression, no language).
 */
const SENT = {
  connection: "keep-alive",
  "user-agent": "TTasks",
  accept: "*/*",
  "accept-language": "*",
  "sec-fetch-mode": "cors",
  "accept-encoding": "gzip, deflate",
};

/**
 * One answer: a status with a body, a redirect, a body that breaks off, or one that stalls before
 * or after its headers.
 */
type Answer =
  | { status: number; body?: string | Buffer }
  | { to: string }
  | "break"
  | "stall"
  | "stall after headers";

/** A server of its own: each path's answer; any other path answers 404. */
async function serve(answers: Record<string, Answer>): Promise<Served> {
  const seen: Served["seen"] = [];
  const server: Server = createServer((req: IncomingMessage, res) => {
    const path = req.url ?? "";
    // The host names the test's own port.
    const headers: Record<string, unknown> = { ...req.headers };
    delete headers["host"];
    seen.push({ path, headers });
    const answer = answers[path] ?? { status: 404 };
    if (answer === "stall") return;
    if (answer === "stall after headers") {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"version":');
      return;
    }
    if (answer === "break") {
      res.writeHead(200, { "content-length": "1000000" });
      res.flushHeaders();
      // The body breaks off once its first part is on its way.
      res.write(Buffer.alloc(1000), () => {
        res.destroy();
      });
      return;
    }
    if ("to" in answer) {
      res.writeHead(302, { location: answer.to });
      res.end();
      return;
    }
    res.writeHead(answer.status);
    res.end(answer.body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { origin: `http://127.0.0.1:${String(port)}`, seen };
}

/** The feed as the domain's rule serves it: a redirect to the release's file. */
const feed = (body: string): Record<string, Answer> => ({
  "/updates/latest.json": { to: "/release/latest.json" },
  "/release/latest.json": { status: 200, body },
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

describe("[A2.3.12.6.update.latest] ttasks update finds the newest release by its update feed and downloads its files for this platform", () => {
  test("the feed a release writes is read as its version, with the notes page at TTasks's own address, from requests that carry nothing but the product's name", async () => {
    const served = await serve(feed(feedText("0.4.0")));
    expect(await findLatest(served.origin)).toEqual({
      version: "0.4.0",
      page: `${served.origin}/releases/v0.4.0`,
    });
    expect(served.seen).toEqual([
      { path: "/updates/latest.json", headers: SENT },
      { path: "/release/latest.json", headers: SENT },
    ]);
    // A field it does not know is passed over; a pre-release is a version like any other.
    expect(readFeed('{"version":"0.5.0-rc.1","notes":"later"}')).toBe("0.5.0-rc.1");
  });

  test("only a feed that was read says which version is newest: every other answer is a check that could not be made, in plain words", async () => {
    const cases: [Record<string, Answer>, string][] = [
      [{}, "Could not check for updates (HTTP 404)."],
      [{ "/updates/latest.json": { status: 503 } }, "Could not check for updates (HTTP 503)."],
      [
        { "/updates/latest.json": { to: "/elsewhere" }, "/elsewhere": { status: 404 } },
        "Could not check for updates (HTTP 404).",
      ],
      [
        feed("<!doctype html><title>TTasks</title>"),
        "Could not check for updates: the answer was not an update feed.",
      ],
      [
        feed('{"tag_name":"v0.4.0"}'),
        "Could not check for updates: the answer was not an update feed.",
      ],
      [
        feed('{"version":"../0.4.0"}'),
        "Could not check for updates: the answer was not an update feed.",
      ],
      [
        feed('{"version":"latest"}'),
        "Could not check for updates: the answer was not an update feed.",
      ],
      // A feed is read up to 64 KiB: a larger answer is none, even when it would parse.
      [
        feed(JSON.stringify({ version: "0.4.0", more: "x".repeat(64 * 1024) })),
        "Could not check for updates: the answer was not an update feed.",
      ],
    ];
    for (const [answers, words] of cases) {
      const served = await serve(answers);
      expect(await refusal(findLatest(served.origin)), JSON.stringify(answers)).toBe(words);
    }
    // Nothing listens.
    expect(await refusal(findLatest("http://127.0.0.1:9"))).toBe(
      "Could not check for updates: nothing answered.",
    );
    // An answer that stalls, before its headers or in its body, is a check that timed out.
    for (const stall of ["stall", "stall after headers"] as const) {
      const served = await serve({ "/updates/latest.json": stall });
      expect(await refusal(findLatest(served.origin, 300)), stall).toBe(
        "The update check timed out.",
      );
    }
  });

  test("downloads the archive, SHA256SUMS and its signature by the exact version at TTasks's own address, owner-only, and keeps a complete file for the next try", async () => {
    const names = downloadNames("0.4.0", "linux-x64");
    expect(names).toEqual(["ttasks-0.4.0-linux-x64.tar.gz", "SHA256SUMS", "SHA256SUMS.sig"]);
    const files = names.map((name): [string, Answer] => [
      `/downloads/v0.4.0/${name}`,
      { status: 200, body: Buffer.from(`bytes of ${name}`) },
    ]);
    const served = await serve(Object.fromEntries(files));
    const dir = join(folder(), "downloads", "0.4.0");
    const archive = await downloadRelease("0.4.0", "linux-x64", dir, served.origin);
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
      names.map((name) => ({ path: `/downloads/v0.4.0/${name}`, headers: SENT })),
    );
    // Again: the complete files are kept, nothing is asked for.
    await downloadRelease("0.4.0", "linux-x64", dir, served.origin);
    expect(served.seen).toHaveLength(names.length);
  });

  test("a transfer that breaks off, a missing file or one larger than a release file leaves no file behind", async () => {
    const [archive = "", sums = "", sig = ""] = downloadNames("0.4.0", "linux-x64");
    const dir = join(folder(), "0.4.0");
    const broken = await serve({ [`/downloads/v0.4.0/${archive}`]: "break" });
    expect(await refusal(downloadRelease("0.4.0", "linux-x64", dir, broken.origin))).toBe(
      `${archive} could not be downloaded: the transfer broke off.`,
    );
    expect(readdirSync(dir)).toEqual([]);
    const missing = await serve({
      [`/downloads/v0.4.0/${archive}`]: { status: 200, body: Buffer.from("a") },
    });
    expect(await refusal(downloadRelease("0.4.0", "linux-x64", dir, missing.origin))).toBe(
      "SHA256SUMS could not be downloaded (HTTP 404).",
    );
    expect(readdirSync(dir)).toEqual([archive]);
    rmSync(join(dir, archive));
    expect(await refusal(downloadRelease("0.4.0", "linux-x64", dir, "http://127.0.0.1:9"))).toBe(
      `${archive} could not be downloaded: nothing answered.`,
    );
    const large = await serve({
      [`/downloads/v0.4.0/${archive}`]: { status: 200, body: Buffer.alloc(64) },
      [`/downloads/v0.4.0/${sums}`]: { status: 200, body: Buffer.alloc(1) },
      [`/downloads/v0.4.0/${sig}`]: { status: 200, body: Buffer.alloc(1) },
    });
    expect(await refusal(downloadRelease("0.4.0", "linux-x64", dir, large.origin, 32))).toMatch(
      /larger than a release file can be/,
    );
    expect(existsSync(join(dir, `${archive}.part`))).toBe(false);
    writeFileSync(join(dir, "unrelated"), "");
    expect(readdirSync(dir)).toEqual(["unrelated"]);
  });

  test("a full disk or a folder this account may not write is said as that, with the folder; complete files stay", async () => {
    const names = downloadNames("0.4.0", "linux-x64");
    const files = names.map((name): [string, Answer] => [
      `/downloads/v0.4.0/${name}`,
      { status: 200, body: Buffer.from(`bytes of ${name}`) },
    ]);
    const served = await serve(Object.fromEntries(files));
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
      downloadRelease("0.4.0", "linux-x64", dir, served.origin, undefined, full),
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
      await refusal(downloadRelease("0.4.0", "linux-x64", dir, served.origin, undefined, denied)),
    ).toBe(`The download could not be kept in ${dir}: this account may not write there.`);
    // The two complete files stayed and were not asked for again; the third is still missing.
    expect(readdirSync(dir).sort()).toEqual(names.slice(0, 2).sort());
  });
});

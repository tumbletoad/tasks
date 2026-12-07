// The build's downloads against a fetch the test answers: a 5xx or a dropped connection is tried
// again after a pause and said in the log; a 4xx fails at once; and bytes whose pinned checksum
// does not match fail at once, never tried again. Processes that unpack Electron at the same moment
// (Playwright's workers) each write a part of their own, and the first complete one stays.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { fetchElectron, partOf, settle } from "../../apps/desktop/build.ts";
import { download, DownloadError, RETRY_PAUSES_MS, type Fetch } from "./download.ts";

const URL = "https://example.invalid/file.zip";
const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fetch that answers each call in turn: a status, or "dropped" for a failed connection. */
function answering(...answers: (number | "dropped")[]): { fetch: Fetch; calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    fetch: () => {
      const answer = answers[calls] ?? 200;
      calls += 1;
      if (answer === "dropped") return Promise.reject(new TypeError("fetch failed"));
      return Promise.resolve(new Response(answer === 200 ? "bytes" : "", { status: answer }));
    },
  };
}

describe("[A2.3.12.2.build.download] the build's downloads try again only where trying again can help", () => {
  test("a 500, then a 200: the bytes, and the log says it tried again", async () => {
    const lines: string[] = [];
    const paused: number[] = [];
    const server = answering(500, 200);
    const bytes = await download(URL, {
      fetch: server.fetch,
      pause: (ms) => {
        paused.push(ms);
        return Promise.resolve();
      },
      log: (line) => lines.push(line),
    });
    expect(bytes.toString()).toBe("bytes");
    expect(server.calls()).toBe(2);
    expect(paused).toEqual([RETRY_PAUSES_MS[0]]);
    expect(lines).toEqual([`GET ${URL}: HTTP 500; trying again in 2 s`]);
  });

  test("a dropped connection is tried again too; a 5xx every time fails after four tries", async () => {
    const quiet = { pause: () => Promise.resolve(), log: () => undefined };
    expect((await download(URL, { ...quiet, ...answering("dropped", 200) })).toString()).toBe(
      "bytes",
    );
    const down = answering(503, 502, 500, 504);
    await expect(download(URL, { ...quiet, fetch: down.fetch })).rejects.toThrow(
      `GET ${URL}: HTTP 504 (tried 4 times)`,
    );
    expect(down.calls()).toBe(4);
    expect(RETRY_PAUSES_MS.reduce((a, b) => a + b, 0)).toBeLessThan(60_000);
  });

  test("a 404 fails at once, with its own words", async () => {
    const missing = answering(404);
    const failed = download(URL, {
      fetch: missing.fetch,
      pause: () => Promise.reject(new Error("no pause")),
    });
    await expect(failed).rejects.toThrow(DownloadError);
    await expect(failed).rejects.toThrow(`GET ${URL}: HTTP 404`);
    expect(missing.calls()).toBe(1);
  });

  test("bytes that do not match the pinned checksum fail at once: a retry is never a way past a check", async () => {
    const cache = mkdtempSync(join(tmpdir(), "ttasks-download-"));
    work.push(cache);
    const server = answering(200);
    await expect(
      fetchElectron("linux-x64", cache, {
        fetch: server.fetch,
        pause: () => Promise.reject(new Error("no pause")),
      }),
    ).rejects.toThrow(/does not match its pinned SHA-256/);
    expect(server.calls()).toBe(1);
  });
});

describe("[A2.desktop.electron-unpack] processes that fetch or unpack Electron at once end with one complete copy", () => {
  test("an unpack that finds another process's complete copy in place keeps it and drops its own", () => {
    const cache = mkdtempSync(join(tmpdir(), "ttasks-download-"));
    work.push(cache);
    const to = join(cache, "electron");
    const theirs = partOf(to);
    const mine = partOf(to);
    expect(mine).not.toBe(theirs);
    for (const [part, who] of [
      [theirs, "theirs"],
      [mine, "mine"],
    ] as const) {
      mkdirSync(part);
      writeFileSync(join(part, "electron"), who);
    }
    settle(theirs, to);
    settle(mine, to);
    expect(readFileSync(join(to, "electron"), "utf8")).toBe("theirs");
    expect(existsSync(mine)).toBe(false);
  });
});

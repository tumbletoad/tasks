// The store of attached files: received, published under the hash of their bytes, found by an
// operation, copied out with a check, and cleaned of what no row names. Every file is made here.
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, test } from "vitest";
import {
  copyStored,
  publishReceived,
  receiveFile,
  storedFile,
  storedPath,
  sweepFiles,
  typeOf,
} from "../src/attachments/store.ts";
import { StorageError } from "../src/errors.ts";
import { tempFolders } from "./space-helpers.ts";

const folders = tempFolders("attachments-store");
afterEach(() => {
  folders.cleanup();
});

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const chunks = (...parts: Uint8Array[]): AsyncIterable<Uint8Array> => Readable.from(parts);

/** What the store folder holds besides its hash folder: temporary files. */
const leftovers = (root: string): string[] =>
  readdirSync(join(root, "attachments")).filter((name) => name !== "sha256");

const DAY = 86_400_000;

describe("[A1.5.attachments.store] the files attached to notes and runs", () => {
  test("a received file takes its hash's name, owner-only and whole, and leaves no temporary file", async () => {
    const root = folders.make();
    const received = await receiveFile(root, chunks(PNG.subarray(0, 5), PNG.subarray(5)));
    expect(received).toMatchObject({ sha256: sha(PNG), size: PNG.length });
    publishReceived(root, received);
    const path = storedPath(root, sha(PNG));
    expect(readFileSync(path)).toEqual(Buffer.from(PNG));
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(leftovers(root)).toEqual([]);
    expect(storedFile(root, sha(PNG))).toEqual({ size: PNG.length, type: "image/png" });
    expect(storedFile(root, "0".repeat(64))).toBeUndefined();
  });

  test("a file past the limit is refused and nothing of it stays", async () => {
    const root = folders.make();
    const error = await receiveFile(root, chunks(new Uint8Array(6), new Uint8Array(6)), 10).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).code).toBe("ATTACHMENT_TOO_LARGE");
    expect(leftovers(root)).toEqual([]);
  });

  test("the same bytes again keep the whole file and give it a fresh time; a part a crash left is replaced", async () => {
    const root = folders.make();
    publishReceived(root, await receiveFile(root, chunks(PNG)));
    const path = storedPath(root, sha(PNG));
    const old = new Date(Date.now() - 10 * DAY);
    utimesSync(path, old, old);
    publishReceived(root, await receiveFile(root, chunks(PNG)));
    expect(Date.now() - statSync(path).mtimeMs).toBeLessThan(DAY);
    expect(readFileSync(path)).toEqual(Buffer.from(PNG));
    // The part an exclusive copy cut short by a crash leaves under the name.
    writeFileSync(path, PNG.subarray(0, 4));
    publishReceived(root, await receiveFile(root, chunks(PNG)));
    expect(readFileSync(path)).toEqual(Buffer.from(PNG));
    expect(leftovers(root)).toEqual([]);
  });

  test("the clean-up removes what no row names after a week, and a temporary file after a day", async () => {
    const root = folders.make();
    const now = Date.now();
    const files = [Uint8Array.of(1), Uint8Array.of(2), Uint8Array.of(3), Uint8Array.of(4)];
    for (const bytes of files) publishReceived(root, await receiveFile(root, chunks(bytes)));
    const [oldUnnamed, youngUnnamed, oldNamed, young] = files.map((b) => sha(b)) as [
      string,
      string,
      string,
      string,
    ];
    const aged = (hash: string, days: number): void => {
      const at = new Date(now - days * DAY);
      utimesSync(storedPath(root, hash), at, at);
    };
    aged(oldUnnamed, 8);
    aged(youngUnnamed, 6);
    aged(oldNamed, 30);
    const stale = await receiveFile(root, chunks(PNG));
    const fresh = await receiveFile(root, chunks(PNG));
    const twoDays = new Date(now - 2 * DAY);
    utimesSync(join(root, "attachments", stale.temp), twoDays, twoDays);
    const removed = sweepFiles(root, (hash) => hash === oldNamed, now);
    expect(removed).toBe(2);
    expect(existsSync(storedPath(root, oldUnnamed))).toBe(false);
    for (const kept of [youngUnnamed, oldNamed, young]) {
      expect(existsSync(storedPath(root, kept))).toBe(true);
    }
    expect(leftovers(root)).toEqual([fresh.temp]);
  });

  test("a copy out checks the bytes: missing, damaged or copied, and a bad copy leaves nothing", async () => {
    const root = folders.make();
    const out = folders.make();
    publishReceived(root, await receiveFile(root, chunks(PNG)));
    const hash = sha(PNG);
    const from = storedPath(root, hash);
    expect(copyStored(from, hash, PNG.length, join(out, "a.png"))).toBe("copied");
    expect(readFileSync(join(out, "a.png"))).toEqual(Buffer.from(PNG));
    expect(copyStored(join(root, "none"), hash, PNG.length, join(out, "b.png"))).toBe("missing");
    // The same length, other bytes: only the hash finds it.
    const damaged = Uint8Array.from(PNG);
    damaged[9] = 0;
    writeFileSync(from, damaged);
    expect(copyStored(from, hash, PNG.length, join(out, "c.png"))).toBe("damaged");
    expect(readdirSync(out)).toEqual(["a.png"]);
  });

  test("a picture is told by its first bytes; anything else is a file", () => {
    const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b);
    const text = (t: string): Uint8Array => new TextEncoder().encode(t);
    expect(typeOf(PNG)).toBe("image/png");
    expect(typeOf(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(typeOf(text("GIF89a...."))).toBe("image/gif");
    expect(typeOf(text("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(typeOf(text("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBe(
      "application/octet-stream",
    );
    expect(typeOf(text("\0\0\0\x18ftypheic"))).toBe("application/octet-stream");
    expect(typeOf(text("%PDF-1.7"))).toBe("application/octet-stream");
  });
});

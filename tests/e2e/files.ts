// Files the e2e tests attach: drawn or written here, in a folder of the test's own.
import { expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import type { World } from "./world.ts";

/** A PNG of `width` by `height`, each pixel's colour from `paint`. */
export function png(
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number],
): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      rows.set(paint(x, y), y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** The files written to a folder of the test's own: the folder, and their paths by name. */
export function written(files: Readonly<Record<string, Buffer>>): {
  folder: string;
  path: Record<string, string>;
} {
  const folder = mkdtempSync(join(tmpdir(), "ttasks-files-"));
  const path = Object.fromEntries(
    Object.entries(files).map(([name, bytes]) => {
      const at = join(folder, name);
      writeFileSync(at, bytes);
      return [name, at];
    }),
  );
  return { folder, path };
}

/** Removes a stored file's bytes from the world's spaces: the space lost it. */
export function lose(world: World, bytes: Buffer): void {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const spaces = join(dirname(world.home), "spaces");
  const found = readdirSync(spaces, { recursive: true, encoding: "utf8" }).filter((path) =>
    path.endsWith(sha),
  );
  expect(found.length).toBeGreaterThan(0);
  for (const path of found) rmSync(join(spaces, path));
}

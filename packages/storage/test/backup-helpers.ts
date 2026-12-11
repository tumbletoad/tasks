// Shared set-up for the backup, migration and restore tests: commits written through the
// write path, as the testkit builds its sample, the facts a sidecar records, read from a
// live space, and copies of a folder tree taken at a crash point. Fixture data only.
import {
  closeSync,
  cpSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  writeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { expect } from "vitest";
import type { Connection } from "../src/driver.ts";
import { isId } from "../src/ids.ts";
import { DATABASE_FILE } from "../src/manifest.ts";
import { openReader, openWriter } from "../src/open.ts";
import { decodeSpaceRow, type SpaceRow } from "../src/rows.ts";
import { makeDurableFolder } from "../src/backup/backup.ts";
import { tableCounts } from "../src/backup/snapshot.ts";
import { openSpace, openSpaceWith } from "../src/space.ts";
import type { SchemaStep } from "../src/schema.ts";
import { TreeSpaceWriter } from "../src/tree/space-writer.ts";
import { createRequest, FIXTURE_MACHINE, ownerCredential } from "./fixture-requests.ts";
import { checkedDriver } from "./space-helpers.ts";

/**
 * A raw writer on a space's database, for tests that damage or rewrite a space on purpose. The
 * caller closes it.
 */
export async function rawWriter(folder: string): Promise<Connection> {
  return openWriter(await checkedDriver(), join(folder, DATABASE_FILE));
}

/**
 * Brings the space at `folder` `count` commits further through the write path, as the
 * testkit builds its sample: this machine's `machine.register` when the writer opens the space for
 * the first time, then one `task.create` per commit. Returns the space's last seq. `steps` opens
 * it as a build with that chain would (stand-in-steps.ts).
 */
export async function writeCommits(
  folder: string,
  count: number,
  tag = "s",
  steps?: readonly SchemaStep[],
): Promise<number> {
  const checked = await checkedDriver();
  const opened =
    steps === undefined
      ? openSpace(checked, folder, { role: "writer" })
      : openSpaceWith(checked, folder, { role: "writer" }, { steps });
  const owner = opened.conn.prepare("SELECT id FROM actors WHERE kind = 'human'").get()?.["id"];
  if (!isId(owner, "ac")) throw new Error("the fixture space has no owner");
  const tree = new TreeSpaceWriter(opened.conn, FIXTURE_MACHINE);
  try {
    let written = count > 0 && tree.registerMachine() ? 1 : 0;
    for (; written < count; written += 1) {
      const title = `Task ${tag}${String(written)}`;
      const result = tree.submit({
        ...createRequest(opened.space.spaceId, ownerCredential(owner), title),
        intent: { entry: "task.add", input: { tasks: [{ title }] } },
      });
      expect(result.status, JSON.stringify(result.error)).toBe("applied");
    }
    return Number(opened.conn.prepare("SELECT last_seq FROM space").get()?.["last_seq"]);
  } finally {
    tree.close();
  }
}

/** `count` notes on the space's first task, each `words` words longer than its name. */
export async function addNotes(folder: string, count = 3, words = 0): Promise<void> {
  const opened = openSpace(await checkedDriver(), folder, { role: "writer" });
  const tree = new TreeSpaceWriter(opened.conn, FIXTURE_MACHINE);
  try {
    const owner = opened.conn.prepare("SELECT id FROM actors WHERE kind = 'human'").get()?.["id"];
    if (!isId(owner, "ac")) throw new Error("the fixture space has no owner");
    const task = String(opened.conn.prepare("SELECT id FROM tasks").get()?.["id"]);
    for (let i = 1; i <= count; i += 1) {
      const body = `Fixture note ${String(i)}${" and more of it".repeat(words)}`;
      const done = tree.submit({
        ...createRequest(opened.space.spaceId, ownerCredential(owner), "unused"),
        command: "note.add",
        input: { on: task, body },
      });
      expect(done.status, JSON.stringify(done.error)).toBe("applied");
    }
  } finally {
    tree.close();
  }
}

/**
 * Damages the space's database file as a disk does: the root page of `object` overwritten, with
 * nothing open on the file. The caller has closed every connection to it.
 */
export async function damagePage(folder: string, object: string): Promise<void> {
  const { page, size } = await rootPage(folder, object);
  const fd = openSync(join(folder, DATABASE_FILE), "r+");
  try {
    writeSync(fd, Buffer.alloc(size, 0x5a), 0, size, (page - 1) * size);
  } finally {
    closeSync(fd);
  }
}

/**
 * Damages `object`, a table or an index whose rows fit in its root page, so that it reads without
 * an error but shows `hidden` rows fewer: the page's count of cells lowered, as one flipped bit can.
 */
export async function hideRows(folder: string, object: string, hidden: number): Promise<void> {
  const { page, size } = await rootPage(folder, object);
  const fd = openSync(join(folder, DATABASE_FILE), "r+");
  try {
    const header = Buffer.alloc(5);
    readSync(fd, header, 0, 5, (page - 1) * size);
    expect([0x0d, 0x0a], "its rows fit in one leaf page").toContain(header[0]);
    header.writeUInt16BE(header.readUInt16BE(3) - hidden, 3);
    writeSync(fd, header, 3, 2, (page - 1) * size + 3);
  } finally {
    closeSync(fd);
  }
}

/**
 * Damages the first leaf page below the root of `object`, a table too large for one page: the rows
 * on that page no longer read, and those on the others still do.
 */
export async function damageLeaf(folder: string, object: string): Promise<void> {
  const { page, size } = await rootPage(folder, object);
  const fd = openSync(join(folder, DATABASE_FILE), "r+");
  try {
    const head = Buffer.alloc(14);
    readSync(fd, head, 0, 14, (page - 1) * size);
    expect(head[0], "its root is an interior page").toBe(0x05);
    // The first cell's left child: a 4-byte page number where the cell pointer array points.
    const cell = Buffer.alloc(4);
    readSync(fd, cell, 0, 4, (page - 1) * size + head.readUInt16BE(12));
    const leaf = cell.readUInt32BE(0);
    writeSync(fd, Buffer.alloc(size, 0x5a), 0, size, (leaf - 1) * size);
  } finally {
    closeSync(fd);
  }
}

/** The root page of `object` and the page size, with the file checkpointed and closed. */
async function rootPage(folder: string, object: string): Promise<{ page: number; size: number }> {
  const conn = await rawWriter(folder);
  let page: number;
  let size: number;
  try {
    conn.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    page = Number(
      conn.prepare("SELECT rootpage FROM sqlite_master WHERE name = $name").get({ name: object })?.[
        "rootpage"
      ],
    );
    size = Number(conn.pragma("page_size"));
  } finally {
    conn.close();
  }
  expect(page).toBeGreaterThan(1);
  return { page, size };
}

/** What a sidecar records, read from a space folder's database through a reader. */
export interface LiveFacts {
  space: SpaceRow;
  userVersion: number;
  counts: Record<string, number>;
  integrity: unknown;
}

export async function readFacts(folder: string): Promise<LiveFacts> {
  const conn = openReader(await checkedDriver(), join(folder, DATABASE_FILE));
  try {
    return conn.transaction("deferred", () => ({
      space: decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get()),
      userVersion: Number(conn.pragma("user_version")),
      counts: tableCounts(conn),
      integrity: conn.pragma("integrity_check"),
    }));
  } finally {
    conn.close();
  }
}

/** Copies a folder tree as it is now: what a crash at this moment would leave on disk. */
export function copyTree(from: string, to: string): void {
  cpSync(from, to, { recursive: true });
}

/** Every file under `folder`, by relative path, with the SHA-256 of its bytes. */
export function treeDigest(folder: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else {
        out[relative(folder, path).replaceAll("\\", "/")] = createHash("sha256")
          .update(readFileSync(path))
          .digest("hex");
      }
    }
  };
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true) walk(folder);
  return out;
}

/** A backups folder for the space at `folder`: beside it, never inside it, made when missing. */
export function backupsBeside(folder: string): string {
  const dir = `${folder}.backups`;
  makeDurableFolder(dir);
  return dir;
}

// The attached files in backups and restores. Every backup carries the files its snapshot names
// into one store its backups folder keeps, files before the sidecar; a verification checks them by
// hash where they are; a file lost anywhere never stops the tasks from coming back, and the restore
// names it. Every file and space is made here.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, test } from "vitest";
import { receiveFile, storedName, storedPath } from "../src/attachments/store.ts";
import { backupSpace, backupSpaceWith } from "../src/backup/backup.ts";
import { provenBackup } from "../src/backup/barrier.ts";
import { BUNDLE_POLICY } from "../src/backup/policy.ts";
import { listBackups } from "../src/backup/list.ts";
import { applyRetention, planRetention } from "../src/backup/retention.ts";
import { exportBundle, exportBundleWith } from "../src/bundle/export.ts";
import { ZipReader } from "../src/bundle/zip.ts";
import type { StorageError } from "../src/errors.ts";
import { isId } from "../src/ids.ts";
import { DATABASE_FILE } from "../src/manifest.ts";
import { openReader } from "../src/open.ts";
import { recoverSpace } from "../src/restore/recover.ts";
import { restoreLatest, rescueSpace } from "../src/restore/rescue.ts";
import {
  restoreBackup,
  restoreBackupWith,
  restoreInPlace,
  verifyBackupFile,
} from "../src/restore/restore.ts";
import { openSpace } from "../src/space.ts";
import { TreeSpaceWriter } from "../src/tree/space-writer.ts";
import { backupsBeside, rawWriter, treeDigest } from "./backup-helpers.ts";
import { createRequest, FIXTURE_MACHINE, ownerCredential } from "./fixture-requests.ts";
import { checkedDriver, createFixtureSpace, TEST_MACHINE, tempFolders } from "./space-helpers.ts";

const folders = tempFolders("attachments-backup");
afterEach(() => {
  folders.cleanup();
});

const SCAN = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const INVOICE = new TextEncoder().encode("Invoice 7: 40 hours\n");
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const DAY = 86_400_000;
/** Noon on a Wednesday, so ten daily backups before it span the retention rules. */
const NOW = Date.UTC(2026, 11, 2, 12);

/** Ten daily backups of the space, one a day up to NOW, listed. */
async function tenDays(folder: string, backups: string) {
  const checked = await checkedDriver();
  for (let i = 0; i < 10; i += 1) {
    await backupSpace(checked, folder, {
      backupDir: backups,
      kind: "daily",
      now: () => NOW - i * DAY,
    });
  }
  return listBackups(backups);
}

/** A space with one task whose note carries the scan and the invoice. */
async function spaceWithFiles(): Promise<{ folder: string; backups: string }> {
  const { folder } = await createFixtureSpace(folders.make());
  const opened = openSpace(await checkedDriver(), folder, { role: "writer" });
  const tree = new TreeSpaceWriter(opened.conn, FIXTURE_MACHINE, Date.now, {}, folder);
  try {
    tree.registerMachine();
    const owner = opened.conn.prepare("SELECT id FROM actors WHERE kind = 'human'").get()?.["id"];
    if (!isId(owner, "ac")) throw new Error("the fixture space has no owner");
    const spaceId = opened.space.spaceId;
    expect(
      tree.submit(createRequest(spaceId, ownerCredential(owner), "Pay the invoice")).status,
    ).toBe("applied");
    const task = String(opened.conn.prepare("SELECT id FROM tasks").get()?.["id"]);
    const uploads = [];
    for (const [bytes, name] of [
      [SCAN, "scan.png"],
      [INVOICE, "invoice.txt"],
    ] as const) {
      tree.publishFile(await receiveFile(folder, Readable.from([bytes])));
      uploads.push({ sha256: sha(bytes), size: bytes.length, name });
    }
    const note = tree.submit({
      ...createRequest(spaceId, ownerCredential(owner), "unused"),
      command: "note.add",
      input: { on: task, body: "The scan and the invoice", uploads },
    });
    expect(note.status, JSON.stringify(note.error)).toBe("applied");
  } finally {
    tree.close();
  }
  return { folder, backups: backupsBeside(folder) };
}

const notes = async (folder: string): Promise<number> => {
  const conn = openReader(await checkedDriver(), join(folder, DATABASE_FILE));
  try {
    return Number(conn.prepare("SELECT count(*) AS n FROM attachments").get()?.["n"]);
  } finally {
    conn.close();
  }
};

describe("[A1.5.attachments.backup] the attached files in backups and restores", () => {
  test("every backup carries its files into the backups' store before its sidecar, and verifies", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    let atSidecar: boolean[] = [];
    const record = await backupSpaceWith(
      checked,
      folder,
      { backupDir: backups, kind: "daily" },
      {
        at: (point) => {
          if (point === "data-published") {
            atSidecar = [SCAN, INVOICE].map((b) => existsSync(storedPath(backups, sha(b))));
          }
        },
      },
    );
    expect(atSidecar).toEqual([true, true]);
    expect(record.sidecar.lost_files).toBeUndefined();
    expect(readFileSync(storedPath(backups, sha(SCAN)))).toEqual(Buffer.from(SCAN));
    expect(await verifyBackupFile(checked, record.file)).toMatchObject({ state: "verified" });
    // Each kind goes the same way: a pre-migration backup is proven with its files.
    const proven = await provenBackup(checked, folder, { backupDir: backups, kind: "pre-migrate" });
    expect(proven.sidecar.lost_files).toBeUndefined();
  });

  test("a backup that lacks a file the space holds is partial, and the next backup mends the store", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    const first = await backupSpace(checked, folder, { backupDir: backups, kind: "manual" });
    // A copy in the store damaged on disk: same size, other bytes.
    writeFileSync(storedPath(backups, sha(INVOICE)), Buffer.alloc(INVOICE.length, 0x21));
    expect(await verifyBackupFile(checked, first.file)).toMatchObject({
      state: "partial",
      missing: [{ name: "invoice.txt", sha256: sha(INVOICE) }],
    });
    const second = await backupSpace(checked, folder, {
      backupDir: backups,
      kind: "manual",
      now: () => Date.now() + 1000,
    });
    expect(await verifyBackupFile(checked, second.file)).toMatchObject({ state: "verified" });
    expect(await verifyBackupFile(checked, first.file)).toMatchObject({ state: "verified" });
  });

  test("a partial backup is not good for pruning, nor for a change behind a proven backup", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    const listing = await tenDays(folder, backups);
    rmSync(storedPath(backups, sha(SCAN)));
    const spaceId = listing.backups[0]?.sidecar?.space_id;
    if (spaceId === undefined) throw new Error("no backup listed");
    const plan = planRetention(listing, { now: NOW, utcOffsetMinutes: 0 }, { spaceId });
    expect(plan.remove.length).toBeGreaterThan(0);
    const applied = await applyRetention(checked, listing, plan);
    // None verifies in full, so none goes.
    expect(applied.verified).toBeUndefined();
    expect(applied.removed).toEqual([]);
    // A proven backup whose file went between its sidecar and its trial does not prove a change.
    const refused = await provenBackup(
      checked,
      folder,
      { backupDir: backups, kind: "pre-migrate" },
      {
        at: (point) => {
          if (point === "sidecar-published") rmSync(storedPath(backups, sha(SCAN)));
        },
      },
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ code: "BACKUP_FAILED" });
    // The backup was made and stays: the failure names it, so a person is not told none was made.
    const kept = (refused as StorageError).backup;
    expect(kept).toMatch(/^pre-migrate-/);
    expect(existsSync(join(backups, `${String(kept)}.db.gz`))).toBe(true);
  });

  test("a file the space itself lost is named in the sidecar, and its backups still prove a change", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    rmSync(storedPath(folder, sha(SCAN)));
    const proven = await provenBackup(checked, folder, { backupDir: backups, kind: "pre-claim" });
    expect(proven.sidecar.lost_files).toEqual([sha(SCAN)]);
    expect(proven.lostFiles).toEqual([{ name: "scan.png", sha256: sha(SCAN) }]);
    expect(await verifyBackupFile(checked, proven.file)).toMatchObject({ state: "verified" });
    // Restored, the tasks and the note come back, with the invoice, and the restore names the scan.
    const target = join(folders.make(), "restored");
    const restored = await restoreBackup(checked, proven.file, target);
    expect(restored.missing).toEqual([{ name: "scan.png", sha256: sha(SCAN) }]);
    expect(await notes(target)).toBe(2);
    expect(existsSync(storedPath(target, sha(INVOICE)))).toBe(true);
  });

  test("a file the space lost that the backups' store holds counts as there, and a restore brings it back", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    await backupSpace(checked, folder, { backupDir: backups, kind: "manual" });
    rmSync(storedPath(folder, sha(SCAN)));
    const later = await backupSpace(checked, folder, {
      backupDir: backups,
      kind: "manual",
      now: () => Date.now() + 1000,
    });
    expect(later.sidecar.lost_files).toBeUndefined();
    expect(later.lostFiles).toBeUndefined();
    expect(await verifyBackupFile(checked, later.file)).toMatchObject({ state: "verified" });
    const target = join(folders.make(), "restored");
    expect((await restoreBackup(checked, later.file, target)).missing).toEqual([]);
    expect(existsSync(storedPath(target, sha(SCAN)))).toBe(true);
  });

  test("a restore from a backup refuses before its first copy when the disk cannot hold its files", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    const backup = await backupSpace(checked, folder, { backupDir: backups, kind: "manual" });
    // Room for the database, then the reserve and 10 bytes: not the files' 31.
    let asked = 0;
    const freeBytes = () =>
      BUNDLE_POLICY.freeSpaceReserveBytes + ((asked += 1) === 1 ? backup.sidecar.size : 10);
    const target = join(folders.make(), "from-backup");
    const refused = await restoreBackupWith(checked, backup.file, target, {}, { freeBytes }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ code: "BUNDLE_LIMIT_EXCEEDED" });
    expect(existsSync(storedPath(target, sha(SCAN)))).toBe(false);
    expect(existsSync(storedPath(target, sha(INVOICE)))).toBe(false);
  });

  test("restore latest restores the newest sound database with every good file, and names the rest", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    const now = Date.now();
    await backupSpace(checked, folder, { backupDir: backups, kind: "daily", now: () => now - DAY });
    const newest = await backupSpace(checked, folder, {
      backupDir: backups,
      kind: "manual",
      now: () => now,
    });
    rmSync(storedPath(backups, sha(INVOICE)));
    const target = join(folders.make(), "latest");
    const latest = await restoreLatest(checked, [backups], newest.sidecar.space_id, target);
    expect(latest.backup).toBe(newest.name);
    expect(latest.restored.missing).toEqual([{ name: "invoice.txt", sha256: sha(INVOICE) }]);
    expect(readFileSync(storedPath(target, sha(SCAN)))).toEqual(Buffer.from(SCAN));
  });

  test("a restore in place takes a file the backup lacks from the space, and names a lost one before it switches", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    const record = await backupSpace(checked, folder, { backupDir: backups, kind: "manual" });
    rmSync(storedPath(backups, sha(SCAN)));
    // The live space still holds the scan: nothing is missing.
    const whole = await restoreInPlace(checked, record.file, folder, { machineId: TEST_MACHINE });
    expect(whole.missing).toEqual([]);
    expect(existsSync(storedPath(folder, sha(SCAN)))).toBe(true);
    // Lost from both: the restore names it and switches nothing.
    rmSync(storedPath(folder, sha(SCAN)));
    // What the folder holds; the files a reader's open leaves beside the database aside.
    const files = () =>
      Object.entries(treeDigest(folder)).filter(([name]) => !/-(wal|shm)$/.test(name));
    const before = files();
    const refused = await restoreInPlace(checked, record.file, folder, {
      machineId: TEST_MACHINE,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({
      code: "FILES_MISSING",
      files: [{ name: "scan.png", sha256: sha(SCAN) }],
    });
    expect((refused as StorageError).message).not.toContain("scan.png");
    expect(files()).toEqual(before);
    // Accepted, it restores the tasks without the scan.
    const accepted = await restoreInPlace(checked, record.file, folder, {
      machineId: TEST_MACHINE,
      withoutMissingFiles: true,
    });
    expect(accepted.missing).toEqual([{ name: "scan.png", sha256: sha(SCAN) }]);
    expect(await notes(folder)).toBe(2);
  });

  test("a space recovered from a journal keeps its files", async () => {
    const checked = await checkedDriver();
    const { folder } = await spaceWithFiles();
    writeFileSync(join(folder, `${DATABASE_FILE}-journal`), "");
    recoverSpace(checked, folder);
    expect(readFileSync(storedPath(folder, sha(SCAN)))).toEqual(Buffer.from(SCAN));
    expect(readFileSync(storedPath(folder, sha(INVOICE)))).toEqual(Buffer.from(INVOICE));
  });

  test("rescue copies the files its rows name beside them and names each it could not copy", async () => {
    const checked = await checkedDriver();
    const { folder } = await spaceWithFiles();
    writeFileSync(storedPath(folder, sha(INVOICE)), "cut");
    const rescued = rescueSpace(checked, folder);
    expect(rescued.missing).toEqual([{ name: "invoice.txt", sha256: sha(INVOICE) }]);
    expect(readFileSync(rescued.file, "utf8")).toContain(sha(INVOICE));
    expect(readFileSync(storedPath(rescued.files ?? "", sha(SCAN)))).toEqual(Buffer.from(SCAN));
    expect(existsSync(storedPath(rescued.files ?? "", sha(INVOICE)))).toBe(false);
  });

  test("rescue copies the files of the rows it read before the damage in their table", async () => {
    const checked = await checkedDriver();
    const { folder } = await spaceWithFiles();
    const conn = await rawWriter(folder);
    try {
      // Rows enough to fill pages after the two real ones, each a copy of the first under a long name.
      const columns = conn
        .prepare("SELECT name FROM pragma_table_info('attachments')")
        .all()
        .map((row) => String(row["name"]));
      const copied = columns
        .map((c) => (c === "id" ? "'at_pad' || i" : c === "name" ? "printf('%0250d', i)" : c))
        .join(", ");
      conn
        .prepare(
          `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
           INSERT INTO attachments (${columns.join(", ")})
           SELECT ${copied} FROM n, (SELECT * FROM attachments ORDER BY rowid LIMIT 1)`,
        )
        .run();
    } finally {
      conn.close();
    }
    // The last quarter of the pages, where the copies' leaves are, is overwritten.
    const db = join(folder, DATABASE_FILE);
    const bytes = readFileSync(db);
    const raw = bytes.readUInt16BE(16);
    const pageSize = raw === 1 ? 65_536 : raw;
    bytes.fill(0xa5, Math.floor((bytes.length / pageSize) * 0.75) * pageSize);
    writeFileSync(db, bytes);
    const rescued = rescueSpace(checked, folder);
    expect(rescued.failed).toContain("attachments");
    expect(readFileSync(storedPath(rescued.files ?? "", sha(SCAN)))).toEqual(Buffer.from(SCAN));
    expect(readFileSync(storedPath(rescued.files ?? "", sha(INVOICE)))).toEqual(
      Buffer.from(INVOICE),
    );
    expect(rescued.missing).toEqual([]);
  });

  test("the backups' store is never pruned with the backups that named its files", async () => {
    const checked = await checkedDriver();
    const { folder, backups } = await spaceWithFiles();
    const listing = await tenDays(folder, backups);
    const spaceId = listing.backups[0]?.sidecar?.space_id;
    if (spaceId === undefined) throw new Error("no backup listed");
    const plan = planRetention(listing, { now: NOW, utcOffsetMinutes: 0 }, { spaceId });
    const applied = await applyRetention(checked, listing, plan);
    expect(applied.removed.length).toBeGreaterThan(0);
    expect([SCAN, INVOICE].map((b) => existsSync(storedPath(backups, sha(b))))).toEqual([
      true,
      true,
    ]);
  });
});

describe("[A1.5.attachments.export] the attached files in an export", () => {
  test("an export leaves out a file the space no longer holds whole and names it, as its restore does", async () => {
    const checked = await checkedDriver();
    const { folder } = await spaceWithFiles();
    writeFileSync(storedPath(folder, sha(INVOICE)), Buffer.alloc(INVOICE.length, 0x21));
    const bundle = await exportBundle(checked, folder, { mode: "backup" });
    expect(bundle.missing).toEqual([{ name: "invoice.txt", sha256: sha(INVOICE) }]);
    expect(Object.keys(bundle.manifest.files)).toContain(storedName(sha(SCAN)));
    expect(Object.keys(bundle.manifest.files)).not.toContain(storedName(sha(INVOICE)));
    const target = join(folders.make(), "from-bundle");
    const restored = await restoreBackup(checked, bundle.file, target);
    expect(restored.missing).toEqual([{ name: "invoice.txt", sha256: sha(INVOICE) }]);
    expect(await notes(target)).toBe(2);
    expect(readFileSync(storedPath(target, sha(SCAN)))).toEqual(Buffer.from(SCAN));
  });

  test("a bundle with one damaged file restores the tasks and every good file, and names it", async () => {
    const checked = await checkedDriver();
    const { folder } = await spaceWithFiles();
    const bundle = await exportBundle(checked, folder, { mode: "backup" });
    const zip = ZipReader.open(bundle.file, BUNDLE_POLICY);
    const entry = zip.entries.find((e) => e.name === storedName(sha(INVOICE)));
    zip.close();
    if (entry === undefined) throw new Error("the bundle holds no invoice");
    const bytes = readFileSync(bundle.file);
    bytes[entry.dataStart] = (bytes[entry.dataStart] ?? 0) ^ 0xff;
    writeFileSync(bundle.file, bytes);
    const target = join(folders.make(), "from-bundle");
    const restored = await restoreBackup(checked, bundle.file, target);
    expect(restored.missing).toEqual([{ name: "invoice.txt", sha256: sha(INVOICE) }]);
    expect(await notes(target)).toBe(2);
    expect(readFileSync(storedPath(target, sha(SCAN)))).toEqual(Buffer.from(SCAN));
    expect(existsSync(storedPath(target, sha(INVOICE)))).toBe(false);
  });

  test("a bundle that brings every file restores on a disk that holds only it and the reserve", async () => {
    const checked = await checkedDriver();
    const { folder } = await spaceWithFiles();
    const bundle = await exportBundle(checked, folder, { mode: "backup" });
    // The disk had room for the bundle's files as they were unpacked, and has none to spare after.
    let asked = 0;
    const freeBytes = () =>
      (asked += 1) === 1 ? BUNDLE_POLICY.freeSpaceReserveBytes + 64 * 1024 * 1024 : 0;
    const target = join(folders.make(), "from-bundle");
    const restored = await restoreBackupWith(checked, bundle.file, target, {}, { freeBytes });
    expect(restored.missing).toEqual([]);
    expect(readFileSync(storedPath(target, sha(INVOICE)))).toEqual(Buffer.from(INVOICE));
  });

  test("an export that outgrows a limit names it before it writes anything", async () => {
    const checked = await checkedDriver();
    const { folder } = await spaceWithFiles();
    const refused = await exportBundleWith(
      checked,
      folder,
      { mode: "backup" },
      { policy: { ...BUNDLE_POLICY, maxEntries: 3 } },
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({
      code: "BUNDLE_LIMIT_EXCEEDED",
      message: expect.stringContaining("the number of entries") as unknown,
    });
    expect(existsSync(join(folder, "exports"))).toBe(false);
  });
});

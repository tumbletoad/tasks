// A backup of a space whose database file is damaged, the way a disk damages it: a page of the
// live file overwritten, or a page's count of rows lowered. With `rebuild` a copy that fails its
// check is made again from its tables: "whole" only when no row is seen to be gone, "readable"
// with every row that still reads.
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { backupSpace } from "../src/backup/backup.ts";
import { listBackups } from "../src/backup/list.ts";
import { StorageError } from "../src/errors.ts";
import { restoreBackup } from "../src/restore/restore.ts";
import {
  addNotes,
  backupsBeside,
  damagePage,
  hideRows,
  readFacts,
  writeCommits,
} from "./backup-helpers.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";

const folders = tempFolders("damaged-backup");

afterEach(() => {
  folders.cleanup();
});

async function damagedSpace(damage: (folder: string) => Promise<void>) {
  const { folder } = await createFixtureSpace(folders.make());
  await writeCommits(folder, 12);
  await addNotes(folder);
  const before = await readFacts(folder);
  await damage(folder);
  return { folder, before, dir: backupsBeside(folder) };
}

/** The backup failed, and says the cause: the database is damaged. */
async function corruptOf(work: () => Promise<unknown>): Promise<StorageError> {
  const error = await work().then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StorageError);
  expect((error as StorageError).code).toBe("BACKUP_FAILED");
  expect((error as StorageError).causeCode).toBe("STORAGE_CORRUPT");
  return error as StorageError;
}

/** Fails as damaged with `rebuild: "whole"`, and leaves no backup. */
async function notWhole(folder: string, dir: string): Promise<void> {
  const checked = await checkedDriver();
  await corruptOf(() =>
    backupSpace(checked, folder, { backupDir: dir, kind: "manual", rebuild: "whole" }),
  );
  const listed = listBackups(dir);
  expect(listed.backups).toEqual([]);
  expect(listed.leftovers).toEqual([]);
}

describe("[A1.5.backup.rebuild] a backup of a damaged database file", () => {
  test.each(["changes_entity", "search_fts_data"])(
    "a damaged page of %s: refused as damaged without rebuild, a whole backup with it, which restores every row",
    async (object) => {
      const checked = await checkedDriver();
      const { folder, before, dir } = await damagedSpace((at) => damagePage(at, object));
      await corruptOf(() => backupSpace(checked, folder, { backupDir: dir, kind: "manual" }));
      expect(listBackups(dir).backups).toEqual([]);

      const backup = await backupSpace(checked, folder, {
        backupDir: dir,
        kind: "manual",
        rebuild: "whole",
      });
      expect(backup.rebuilt).toBe(true);
      expect(backup.short).toBeUndefined();
      const target = join(folders.make(), "mira");
      await restoreBackup(checked, backup.file, target);
      const after = await readFacts(target);
      expect(after.integrity).toBe("ok");
      expect(after.counts).toEqual(before.counts);
      expect(after.space.lastSeq).toBe(before.space.lastSeq);
    },
  );

  test("a damaged page of a table is no whole backup: it fails as damaged, and leaves none", async () => {
    const { folder, dir } = await damagedSpace((at) => damagePage(at, "tasks"));
    await notWhole(folder, dir);
  });

  test("a note its table no longer shows, that the table's index still knows, is no whole backup; the readable one keeps the rest and names the table", async () => {
    const checked = await checkedDriver();
    const { folder, before, dir } = await damagedSpace((at) => hideRows(at, "notes", 1));
    await notWhole(folder, dir);

    const backup = await backupSpace(checked, folder, {
      backupDir: dir,
      kind: "manual",
      rebuild: "readable",
    });
    expect(backup.short).toEqual(["notes"]);
    const target = join(folders.make(), "mira");
    await restoreBackup(checked, backup.file, target);
    const after = await readFacts(target);
    expect(after.integrity).toBe("ok");
    expect(after.counts).toEqual({ ...before.counts, notes: 2 });
  });

  test("rows that no longer make a space are no readable backup either: a task's own row gone", async () => {
    const checked = await checkedDriver();
    const { folder, dir } = await damagedSpace((at) => hideRows(at, "tasks", 2));
    await corruptOf(() =>
      backupSpace(checked, folder, { backupDir: dir, kind: "manual", rebuild: "readable" }),
    );
    expect(listBackups(dir).backups).toEqual([]);
  });
});

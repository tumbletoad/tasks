// A backup of a space whose database file is damaged, the way a disk damages it: a page of the
// live file overwritten. With `rebuild` a copy whose indexes or search index fail their check is
// made again from its tables, and is a whole backup; a damaged page of a table is not.
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { backupSpace } from "../src/backup/backup.ts";
import { listBackups } from "../src/backup/list.ts";
import { StorageError } from "../src/errors.ts";
import { restoreBackup } from "../src/restore/restore.ts";
import { backupsBeside, damagePage, readFacts, writeCommits } from "./backup-helpers.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";

const folders = tempFolders("damaged-backup");

afterEach(() => {
  folders.cleanup();
});

async function damagedSpace(object: string) {
  const { folder } = await createFixtureSpace(folders.make());
  await writeCommits(folder, 12);
  const before = await readFacts(folder);
  await damagePage(folder, object);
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

describe("[A1.5.backup.rebuild] a backup of a damaged database file", () => {
  test.each(["changes_entity", "search_fts_data"])(
    "a damaged page of %s: refused as damaged without rebuild, a whole backup with it, which restores every row",
    async (object) => {
      const checked = await checkedDriver();
      const { folder, before, dir } = await damagedSpace(object);
      await corruptOf(() => backupSpace(checked, folder, { backupDir: dir, kind: "manual" }));
      expect(listBackups(dir).backups).toEqual([]);

      const backup = await backupSpace(checked, folder, {
        backupDir: dir,
        kind: "manual",
        rebuild: true,
      });
      expect(backup.rebuilt).toBe(true);
      const target = join(folders.make(), "mira");
      await restoreBackup(checked, backup.file, target);
      const after = await readFacts(target);
      expect(after.integrity).toBe("ok");
      expect(after.counts).toEqual(before.counts);
      expect(after.space.lastSeq).toBe(before.space.lastSeq);
    },
  );

  test("a damaged page of a table is no whole backup: it fails as damaged, and leaves none", async () => {
    const checked = await checkedDriver();
    const { folder, dir } = await damagedSpace("tasks");
    await corruptOf(() =>
      backupSpace(checked, folder, { backupDir: dir, kind: "manual", rebuild: true }),
    );
    const listed = listBackups(dir);
    expect(listed.backups).toEqual([]);
    expect(listed.leftovers).toEqual([]);
  });
});

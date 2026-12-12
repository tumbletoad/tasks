// Step 1006, format 1.6: the search index's list of words, a view over search_fts that stores
// nothing. A space the build before made is rehearsed and migrated to it; its backups and export
// bundles restore with it; and the build before reads a 1.6 space and refuses to write it.
// Fixture data only.
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { SCHEMA_STEPS } from "../migrations/index.ts";
import { backupSpace } from "../src/backup/backup.ts";
import { listBackups, verifyBackup } from "../src/backup/list.ts";
import { exportBundle } from "../src/bundle/export.ts";
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { migrateSpaceWith } from "../src/migrate/runner.ts";
import { rehearseMigration } from "../src/migrate/rehearse.ts";
import { restoreBackup } from "../src/restore/restore.ts";
import { SEARCH_WORDS } from "../src/search/tables.ts";
import { openSpace, openSpaceWith } from "../src/space.ts";
import { backupsBeside, writeCommits } from "./backup-helpers.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";

const folders = tempFolders("search-words");
afterEach(() => {
  folders.cleanup();
});

/** The steps of the build before: format 1.5. */
const BEFORE = SCHEMA_STEPS.slice(0, -1);
const BEFORE_REVISION = { major: 1, minor: 5 };
const THIS_REVISION = { major: 1, minor: 6 };

/** The words the index lists, with the number of documents that hold each. */
function words(conn: Connection): Record<string, number> {
  const rows = conn
    .prepare(`SELECT term, doc FROM ${SEARCH_WORDS} ORDER BY term`)
    .all<{ term: string; doc: number }>();
  return Object.fromEntries(rows.map((row) => [row.term, row.doc]));
}

async function wordsIn(folder: string): Promise<Record<string, number>> {
  const opened = openSpace(await checkedDriver(), folder, { role: "reader" });
  try {
    return words(opened.conn);
  } finally {
    opened.conn.close();
  }
}

/** A space as the build before made it, with three tasks of its own. */
async function spaceBefore(): Promise<string> {
  const { folder } = await createFixtureSpace(folders.make(), "mira", {}, BEFORE);
  await writeCommits(folder, 3, "s", BEFORE);
  return folder;
}

describe("[A1.5.migration.search-words] the index's list of words, step 1006", () => {
  test("a space of the build before rehearses, then migrates behind a proven backup, and lists its words", async () => {
    const checked = await checkedDriver();
    const folder = await spaceBefore();
    const backups = backupsBeside(folder);
    const rehearsed = await rehearseMigration(checked, folder, { scratch: () => backups });
    expect(rehearsed).toMatchObject({
      state: "rehearsed",
      from: BEFORE_REVISION,
      to: THIS_REVISION,
    });
    const outcome = await migrateSpaceWith(checked, folder, { backupDir: backups }, {});
    expect(outcome).toMatchObject({ state: "migrated", from: BEFORE_REVISION });
    // Each task's title holds "task", and the writer's own first commit holds none.
    expect((await wordsIn(folder))["task"]).toBe(2);
    const writer = openSpace(checked, folder, { role: "writer" });
    expect(writer.readOnlyReasons).toEqual([]);
    writer.conn.close();
  });

  test("a backup and an export bundle of a 1.6 space pass a trial restore and restore with the list", async () => {
    const checked = await checkedDriver();
    const { folder } = await createFixtureSpace(folders.make());
    await writeCommits(folder, 3);
    const listed = await wordsIn(folder);
    expect(listed["task"]).toBe(2);
    const backups = backupsBeside(folder);
    await backupSpace(checked, folder, { backupDir: backups, kind: "manual" });
    const [backup] = listBackups(backups).backups;
    if (backup === undefined) throw new Error("expected a backup");
    expect((await verifyBackup(checked, backup)).state).toBe("verified");
    const restored = await restoreBackup(checked, backup.file, join(folders.make(), "mira"));
    expect(restored.revision).toEqual(THIS_REVISION);
    expect(await wordsIn(restored.folder)).toEqual(listed);
    const bundle = await exportBundle(checked, folder, { mode: "backup" });
    const imported = await restoreBackup(checked, bundle.file, join(folders.make(), "mira"));
    expect(await wordsIn(imported.folder)).toEqual(listed);
  });

  test("the build before reads a 1.6 space and refuses to write it, saying a newer app is needed", async () => {
    const checked = await checkedDriver();
    const { folder } = await createFixtureSpace(folders.make());
    let refused: unknown;
    try {
      openSpaceWith(checked, folder, { role: "writer" }, { steps: BEFORE }).conn.close();
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(StorageError);
    expect(refused).toMatchObject({
      code: "SPACE_TOO_NEW",
      message: "This space needs a newer app version to write it",
    });
    const reader = openSpaceWith(checked, folder, { role: "reader" }, { steps: BEFORE });
    try {
      expect(reader.readOnlyReasons).toEqual(["newer_revision"]);
    } finally {
      reader.conn.close();
    }
  });
});

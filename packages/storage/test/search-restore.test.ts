// The search index is derived from what the space holds, so a backup is never judged by it: a
// restore and the trial restore that verifies a backup leave it out, and every restore makes it
// again from the copy's own rows. A damaged index never costs a backup. Fixture text only.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "vitest";
import { backupSpace } from "../src/backup/backup.ts";
import { listBackups, verifyBackup } from "../src/backup/list.ts";
import type { Connection } from "../src/driver.ts";
import { DATABASE_FILE } from "../src/manifest.ts";
import { restoreBackup } from "../src/restore/restore.ts";
import { openSpace } from "../src/space.ts";
import { searchTree } from "../src/tree/search.ts";
import { TreeSpaceWriter } from "../src/tree/space-writer.ts";
import { SCHEMA_STEPS } from "../migrations/index.ts";
import { backupsBeside, rawWriter, writeCommits } from "./backup-helpers.ts";
import { FIXTURE_MACHINE } from "./fixture-requests.ts";
import { treeHistoryProblems } from "./tree-helpers.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";

const folders = tempFolders("search-restore");

afterEach(() => {
  folders.cleanup();
});

/** Reads the space at `folder` through a reader. */
async function read<T>(folder: string, fn: (conn: Connection) => T): Promise<T> {
  const { conn } = openSpace(await checkedDriver(), folder, { role: "reader" });
  try {
    return fn(conn);
  } finally {
    conn.close();
  }
}

/** What the tree's checks find wrong with the index of the space at `folder`. */
const indexProblems = (folder: string): Promise<string[]> =>
  read(folder, (conn) => treeHistoryProblems(conn).filter((p) => p.startsWith("search:")));

/** A space with four commits of tasks titled `Task <tag>…`. */
async function indexedSpace(tag: string): Promise<string> {
  const { folder } = await createFixtureSpace(folders.make());
  await writeCommits(folder, 4, tag);
  return folder;
}

/** Damages the closed space's search index as a failing disk or another program could. */
function damageIndex(folder: string): void {
  const conn = new DatabaseSync(join(folder, DATABASE_FILE), { defensive: false });
  try {
    conn.exec("DELETE FROM search_fts_content WHERE id = (SELECT min(id) FROM search_fts_content)");
  } finally {
    conn.close();
  }
}

describe("[A1.5.restore.search-derived] a restore makes the search index again from the copy's tasks", () => {
  test("a backup whose index lost a document and holds a stray one verifies, and restores with the index a rebuild makes of its own tasks", async () => {
    const checked = await checkedDriver();
    const folder = await indexedSpace("tree");
    const conn = await rawWriter(folder);
    try {
      conn.exec("DELETE FROM search_docs WHERE doc = (SELECT min(doc) FROM search_docs)");
      conn.exec(
        "INSERT INTO search_docs (kind, entity_id, node_id, seq) " +
          "SELECT kind, 't_stray', node_id, seq FROM search_docs LIMIT 1",
      );
    } finally {
      conn.close();
    }
    expect((await indexProblems(folder)).length).toBeGreaterThan(1);
    const backup = await backupSpace(checked, folder, {
      backupDir: backupsBeside(folder),
      kind: "manual",
    });
    const [listed] = listBackups(backupsBeside(folder)).backups;
    expect(listed?.name).toBe(backup.name);
    if (listed === undefined) return;
    expect((await verifyBackup(checked, listed)).state).toBe("verified");
    const copy = await restoreBackup(checked, backup.file, join(folders.make(), "mira"));
    await read(copy.folder, (restored) => {
      expect(treeHistoryProblems(restored)).toEqual([]);
    });
  });

  test("a backup whose search tables are gone verifies, and restores with the index made again", async () => {
    const checked = await checkedDriver();
    const folder = await indexedSpace("missing");
    const conn = await rawWriter(folder);
    try {
      conn.exec("DROP TABLE search_fts");
      conn.exec("DROP TABLE search_docs");
    } finally {
      conn.close();
    }
    const backup = await backupSpace(checked, folder, {
      backupDir: backupsBeside(folder),
      kind: "manual",
    });
    const [listed] = listBackups(backupsBeside(folder)).backups;
    expect(listed?.name).toBe(backup.name);
    if (listed === undefined) return;
    expect((await verifyBackup(checked, listed)).state).toBe("verified");
    const copy = await restoreBackup(checked, backup.file, join(folders.make(), "mira"));
    await read(copy.folder, (restored) => {
      expect(treeHistoryProblems(restored)).toEqual([]);
      const found = restored
        .prepare("SELECT count(*) AS n FROM search_fts WHERE search_fts MATCH 'missing1'")
        .get();
      expect(found?.["n"]).toBe(1);
    });
  });
});

describe("[A1.5.search.repair] a damaged search index is made again and never costs a backup", () => {
  test("a space whose index alone is damaged still backs up, and the backup restores whole", async () => {
    const checked = await checkedDriver();
    const folder = await indexedSpace("broken");
    damageIndex(folder);
    const backup = await backupSpace(checked, folder, {
      backupDir: backupsBeside(folder),
      kind: "manual",
    });
    expect(backup.searchIndexRemade).toBe(true);
    const copy = await restoreBackup(checked, backup.file, join(folders.make(), "mira"));
    await read(copy.folder, (restored) => {
      expect(treeHistoryProblems(restored)).toEqual([]);
    });
  });

  test("the damage a backup found is repaired on the space's writer, and the space's own search finds its tasks again", async () => {
    const checked = await checkedDriver();
    const folder = await indexedSpace("broken");
    damageIndex(folder);
    expect(await indexProblems(folder)).not.toEqual([]);
    const backup = await backupSpace(checked, folder, {
      backupDir: backupsBeside(folder),
      kind: "manual",
    });
    expect(backup.searchIndexRemade).toBe(true);
    const { conn } = openSpace(checked, folder, { role: "writer" });
    const writer = new TreeSpaceWriter(conn, FIXTURE_MACHINE);
    try {
      expect(writer.repairSearchIndex(checked, SCHEMA_STEPS)).toBe("remade");
      expect(writer.repairSearchIndex(checked, SCHEMA_STEPS)).toBe("sound");
    } finally {
      writer.close();
    }
    expect(await indexProblems(folder)).toEqual([]);
    const titles = await read(folder, (live) =>
      ["broken0", "broken1", "broken2", "broken3"].flatMap((word) =>
        searchTree(live, word).map((hit) => hit.entityId),
      ),
    );
    expect(titles).toHaveLength(3);
  });
});

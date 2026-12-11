// Removing backups a person chose, through the one function the clean-up also uses, and restore
// latest across the folders a space's backups stand in after its backups folder changed.
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { removeStore, storeBytes } from "../src/attachments/store.ts";
import { backupSpace } from "../src/backup/backup.ts";
import { listBackups, type ListedBackup } from "../src/backup/list.ts";
import { backupIdentity, removeListedBackup } from "../src/backup/remove.ts";
import { restoreLatest } from "../src/restore/rescue.ts";
import { writeCommits } from "./backup-helpers.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";

const folders = tempFolders("remove-backup");

afterEach(() => {
  folders.cleanup();
});

const HOUR = 3_600_000;

/** The backup listed in `dir` by `name`, or its only one. */
function listedIn(dir: string, name?: string): ListedBackup {
  const found = listBackups(dir).backups.find((b) => name === undefined || b.name === name);
  if (found === undefined) throw new Error("no such backup");
  return found;
}
const NOON = Date.UTC(2026, 11, 9, 12);

describe("[A1.5.backup.remove] a backup a person deletes", () => {
  test("goes, its two files and nothing else", async () => {
    const checked = await checkedDriver();
    const root = folders.make();
    const a = await createFixtureSpace(root);
    const dir = join(root, "backups");
    mkdirSync(dir);
    const kept = await backupSpace(checked, a.folder, {
      backupDir: dir,
      kind: "daily",
      now: () => NOON,
    });
    const gone = await backupSpace(checked, a.folder, {
      backupDir: dir,
      kind: "manual",
      now: () => NOON + HOUR,
    });
    const freed = await removeListedBackup(listedIn(dir, gone.name));
    expect(freed).toBeGreaterThan(0);
    expect(listBackups(dir).backups.map((x) => x.name)).toEqual([kept.name]);
    expect(existsSync(gone.file) || existsSync(gone.sidecarFile)).toBe(false);
  });

  test("stays when it changed since it was listed, and its identity says so", async () => {
    const checked = await checkedDriver();
    const root = folders.make();
    const { folder } = await createFixtureSpace(root);
    const dir = join(root, "backups");
    mkdirSync(dir);
    const made = await backupSpace(checked, folder, {
      backupDir: dir,
      kind: "daily",
      now: () => NOON,
    });
    const listed = listedIn(dir);
    const identity = backupIdentity(listed);
    // Another program writes other bytes under the backup's name.
    rmSync(made.file);
    writeFileSync(made.file, "not the backup");
    expect(backupIdentity(listedIn(dir))).not.toBe(identity);
    expect(await removeListedBackup(listed)).toBeUndefined();
    expect(existsSync(made.sidecarFile) && existsSync(made.file)).toBe(true);
  });

  test("an incomplete one goes by the file that is there", async () => {
    const checked = await checkedDriver();
    const root = folders.make();
    const { folder } = await createFixtureSpace(root);
    const dir = join(root, "backups");
    mkdirSync(dir);
    const made = await backupSpace(checked, folder, {
      backupDir: dir,
      kind: "daily",
      now: () => NOON,
    });
    rmSync(made.sidecarFile);
    const listed = listedIn(dir);
    expect(listed.state).toBe("missing_sidecar");
    expect(await removeListedBackup(listed)).toBeGreaterThan(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a folder that went away removes nothing", async () => {
    const checked = await checkedDriver();
    const root = folders.make();
    const { folder } = await createFixtureSpace(root);
    const dir = join(root, "backups");
    mkdirSync(dir);
    await backupSpace(checked, folder, { backupDir: dir, kind: "daily", now: () => NOON });
    const listed = listedIn(dir);
    rmSync(dir, { recursive: true });
    expect(await removeListedBackup(listed)).toBeUndefined();
  });

  test("the attached files' store goes by its own names, and nothing else in the folder", () => {
    const dir = folders.make();
    const hash = "ab".padEnd(64, "0");
    mkdirSync(join(dir, "attachments", "sha256", "ab"), { recursive: true });
    writeFileSync(join(dir, "attachments", "sha256", "ab", hash), "12345");
    writeFileSync(join(dir, "attachments", "notes.txt"), "a person's file");
    expect(storeBytes(dir)).toBe(5);
    expect(removeStore(dir)).toBe(5);
    expect(readdirSync(join(dir, "attachments"))).toEqual(["notes.txt"]);
  });
});

describe("[A1.5.backup.latest-across] restore latest after the backups folder changed", () => {
  test("takes the newest backup of the copy's history, whichever folder holds it, and names the folder", async () => {
    const checked = await checkedDriver();
    const root = folders.make();
    const { folder, space } = await createFixtureSpace(root);
    const first = join(root, "first");
    const second = join(root, "second");
    mkdirSync(first);
    mkdirSync(second);
    await backupSpace(checked, folder, { backupDir: second, kind: "daily", now: () => NOON });
    await writeCommits(folder, 3);
    // The folder was changed back: the newer work is in the folder the space uses less long.
    const newer = await backupSpace(checked, folder, {
      backupDir: first,
      kind: "daily",
      now: () => NOON + HOUR,
    });
    const restored = await restoreLatest(
      checked,
      [second, first],
      space.spaceId,
      join(folders.make(), "copy"),
    );
    expect(restored.backup).toBe(newer.name);
    expect(restored.folder).toBe(first);
  });
});

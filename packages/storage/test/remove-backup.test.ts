// Removing backups a person chose, through the one function the clean-up also uses, and restore
// latest across the folders a space's backups stand in after its backups folder changed.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { removeStore, storeBytes } from "../src/attachments/store.ts";
import { backupSpace } from "../src/backup/backup.ts";
import { listBackups, type ListedBackup } from "../src/backup/list.ts";
import { backupIdentity, removeListedBackup } from "../src/backup/remove.ts";
import { restoreLatest } from "../src/restore/rescue.ts";
import { writeCommits } from "./backup-helpers.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";

const folders = tempFolders("remove-backup");

// A file a program holds open, as Windows refuses to remove one: by its path.
const held = vi.hoisted(() => ({ path: undefined as string | undefined }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const rmSync: typeof fs.rmSync = (path, options) => {
    if (path === held.path) throw Object.assign(new Error("held open"), { code: "EBUSY" });
    fs.rmSync(path, options);
  };
  return { ...fs, rmSync, default: { ...fs, rmSync } };
});

afterEach(() => {
  held.path = undefined;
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
    const removed = await removeListedBackup(listedIn(dir, gone.name));
    expect(removed?.whole).toBe(true);
    expect(removed?.freed).toBeGreaterThan(0);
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
    expect((await removeListedBackup(listed))?.freed).toBeGreaterThan(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  test("whose data a program holds open is not whole: only the sidecar's room is freed", async () => {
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
    held.path = made.file;
    const removed = await removeListedBackup(listedIn(dir));
    expect(removed?.whole).toBe(false);
    expect(removed?.freed).toBeLessThan(made.sidecar.compressed_size);
    expect(existsSync(made.sidecarFile)).toBe(false);
    expect(listedIn(dir).state).toBe("missing_sidecar");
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
    expect(removeStore(dir)).toEqual({ freed: 5, whole: true });
    expect(readdirSync(join(dir, "attachments"))).toEqual(["notes.txt"]);
  });

  test("the store's folders are taken only as folders: a link in their place is not followed", () => {
    const dir = folders.make();
    const elsewhere = folders.make();
    const hash = "ab".padEnd(64, "0");
    mkdirSync(join(elsewhere, "sha256", "ab"), { recursive: true });
    writeFileSync(join(elsewhere, "sha256", "ab", hash), "12345");
    // A junction on Windows, which needs no privilege.
    symlinkSync(
      elsewhere,
      join(dir, "attachments"),
      process.platform === "win32" ? "junction" : "dir",
    );
    expect(storeBytes(dir)).toBe(0);
    removeStore(dir);
    expect(existsSync(join(elsewhere, "sha256", "ab", hash))).toBe(true);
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

  test("a backup in two folders whose first copy does not restore leaves the other copy to try", async () => {
    const checked = await checkedDriver();
    const root = folders.make();
    const { folder, space } = await createFixtureSpace(root);
    const first = join(root, "first");
    const second = join(root, "second");
    mkdirSync(first);
    mkdirSync(second);
    await backupSpace(checked, folder, { backupDir: second, kind: "daily", now: () => NOON });
    await writeCommits(folder, 3);
    const newer = await backupSpace(checked, folder, {
      backupDir: second,
      kind: "daily",
      now: () => NOON + HOUR,
    });
    // The folder was copied whole, and one byte of the copy in the folder listed first changed.
    copyFileSync(newer.sidecarFile, join(first, basename(newer.sidecarFile)));
    const data = readFileSync(newer.file);
    const at = Math.floor(data.length / 2);
    data[at] = (data[at] ?? 0) ^ 0xff;
    writeFileSync(join(first, basename(newer.file)), data);
    const restored = await restoreLatest(
      checked,
      [first, second],
      space.spaceId,
      join(folders.make(), "copy"),
    );
    expect(restored.backup).toBe(newer.name);
    expect(restored.folder).toBe(second);
  });
});

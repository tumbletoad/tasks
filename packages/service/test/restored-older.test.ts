// A backup of a space an earlier build made (`fixtures/older-tree`), restored into a new folder:
// the read-only copy is at this build's schema, so the service reads it as it reads any space. A
// backup the build cannot bring forward is said as that, and a restore of the latest stops at it.
// Fixture text only.
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  backupSpace,
  openSpace,
  rehearseMigration,
  restoreBackup,
  restoreLatest,
  SCHEMA_STEPS,
  StorageError,
  type SchemaStep,
} from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { restoreBackupWith } from "../../storage/src/restore/restore.ts";
import { rawWriter } from "../../storage/test/backup-helpers.ts";
import { readSnapshot } from "../src/http/feed.ts";
import { opCall } from "../src/ops/index.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { classSession } from "./ops-helpers.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "older-tree");
const SPACE = "sp_4w0pn1cggvehvt8566krj16vf7";
let w: ContractWorld & { root: string };

beforeAll(async () => {
  w = await contractWorld("restored-older", {});
  const older = join(w.root, "older");
  cpSync(join(FIXTURE, "space"), older, { recursive: true });
  const backupDir = join(w.root, "backups");
  mkdirSync(backupDir);
  const checked = await checkedDriver();
  const backup = await backupSpace(checked, older, { backupDir, kind: "manual" });
  const folder = join(w.root, "s", "restored");
  mkdirSync(join(w.root, "s"), { recursive: true });
  await restoreBackup(checked, backup.file, folder);
  const person = await classSession(w.home, w.path, "cli-interactive");
  try {
    await person.call("space/open", { path: folder });
  } finally {
    person.close();
  }
}, 120_000);
afterAll(async () => {
  await w.close();
});

describe("[A1.5.restore.older-backup] a backup an earlier build made, restored into a new folder", () => {
  test("opens as a read-only copy that the feed and a task's read serve", async () => {
    const served = w.service.ops.spaces().find((s) => s.id === SPACE);
    expect(served?.state).toBe("read_only");
    const reader = served?.reader;
    if (reader === undefined) throw new Error("The space is not served");
    const snapshot = await readSnapshot(reader);
    expect(snapshot.tasks.length).toBeGreaterThan(0);
    const task = (await opCall(
      w.service.ops,
      { class: "cli-interactive", env: {} },
      { op: "task.get", input: { task: "M-1", sections: ["notes", "history"] }, space: SPACE },
    )) as { task?: { ref?: string } };
    expect(task.task?.ref).toBe("M-1");
  });
});

/** A copy of the fixture space in a folder of its own under the world's root. */
function olderCopy(name: string): string {
  const folder = join(w.root, name);
  cpSync(join(FIXTURE, "space"), folder, { recursive: true });
  return folder;
}

/** This build's steps, its newest failing on the copy's rows after it ran. */
const FAILING_NEWEST: readonly SchemaStep[] = SCHEMA_STEPS.map((step, i) =>
  i === SCHEMA_STEPS.length - 1
    ? {
        ...step,
        verify: () => {
          throw new StorageError("SPACE_INVALID", "Fixture: the step does not hold");
        },
      }
    : step,
);

async function expectNotBroughtForward(work: Promise<unknown>, backup: string): Promise<void> {
  const error: unknown = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StorageError);
  expect((error as StorageError).code).toBe("BACKUP_NOT_BROUGHT_FORWARD");
  expect((error as StorageError).backup).toBe(backup);
  expect((error as StorageError).message).toContain("The backup is intact");
}

describe("[A1.5.migration.rehearsal] an update's trial of this build's own step on a space an earlier build made", () => {
  test("this build's steps rehearse on a copy, and the space stays at 1.0", async () => {
    const checked = await checkedDriver();
    const older = olderCopy("older-rehearsed");
    const scratch = join(w.root, "backups-rehearsed");
    mkdirSync(scratch);
    const outcome = await rehearseMigration(checked, older, { scratch: () => scratch });
    expect(outcome).toMatchObject({
      state: "rehearsed",
      from: { major: 1, minor: 0 },
      to: SCHEMA_STEPS.at(-1)?.revision,
    });
    const header = readFileSync(join(older, "space.db")).readUInt32BE(60);
    expect(header).toBe(1000);
  });
});

describe("[A1.5.restore.older-backup] an older backup restored into a new folder by storage", () => {
  test("a backup without its search index restores, with the index made from its own tasks", async () => {
    const checked = await checkedDriver();
    const older = olderCopy("older-unindexed");
    const raw = await rawWriter(older);
    try {
      raw.exec("DROP TABLE search_fts; DROP TABLE search_docs");
    } finally {
      raw.close();
    }
    const backupDir = join(w.root, "backups-unindexed");
    mkdirSync(backupDir);
    const backup = await backupSpace(checked, older, { backupDir, kind: "manual" });
    const folder = join(w.root, "restored-unindexed");
    await restoreBackup(checked, backup.file, folder);
    const { conn } = openSpace(checked, folder, { role: "reader" });
    try {
      const docs = conn.prepare("SELECT count(*) AS n FROM search_docs").get()?.["n"];
      expect(docs).toBeGreaterThan(0);
    } finally {
      conn.close();
    }
  });

  test("a step that fails on a sound backup says the backup is intact, and restore latest stops at the newest", async () => {
    const checked = await checkedDriver();
    const older = olderCopy("older-failing");
    const backupDir = join(w.root, "backups-failing");
    mkdirSync(backupDir);
    const at = Date.parse("2026-12-01T08:00:00Z");
    await backupSpace(checked, older, { backupDir, kind: "manual", now: () => at });
    const newest = await backupSpace(checked, older, {
      backupDir,
      kind: "manual",
      now: () => at + 3_600_000,
    });
    const target = join(w.root, "restored-failing");
    await expectNotBroughtForward(
      restoreBackupWith(checked, newest.file, target, {}, { steps: FAILING_NEWEST }),
      basename(newest.file),
    );
    expect(existsSync(target)).toBe(false);
    // The newest is the one it stops at: an older one in its place would lose the work after it.
    await expectNotBroughtForward(
      restoreLatest(checked, [backupDir], SPACE, target, {}, { steps: FAILING_NEWEST }),
      basename(newest.file),
    );
    expect(existsSync(target)).toBe(false);
  });
});

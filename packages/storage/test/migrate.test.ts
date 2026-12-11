// The migration runner behind its barrier backup, on tree spaces this build made, with a
// made-up next step that lives in the test tree only (stand-in-steps.ts), in the calling thread and
// on open in the storage worker, where the space's writer migrates it under its own claim before
// the write path attaches. "This build" is the real one; "the next build" knows the next step.
import { copyFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { BackupPoint } from "../src/backup/backup.ts";
import { listBackups } from "../src/backup/list.ts";
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { DATABASE_FILE, MANIFEST_FILE, readManifest } from "../src/manifest.ts";
import {
  migrateSpaceWith,
  type MigrationOutcome,
  type MigrationPoint,
} from "../src/migrate/runner.ts";
import { openWriter } from "../src/open.ts";
import { restoreBackup } from "../src/restore/restore.ts";
import { openSpace, openSpaceWith } from "../src/space.ts";
import { StorageWorker } from "../src/worker/client.ts";
import { backupsBeside, readFacts, writeCommits } from "./backup-helpers.ts";
import { createRequest, FIXTURE_MACHINE, ownerCredential } from "./fixture-requests.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";
import {
  NEXT,
  NEXT_TEXT,
  NEXT_VERSION,
  STEP_SETS,
  STEPS_NEXT,
  THIS_BUILD,
  THIS_BUILD_TEXT,
  THIS_BUILD_VERSION,
} from "./stand-in-steps.ts";
import { treeHistoryProblems } from "./tree-helpers.ts";
import { rejection, workerWithSteps } from "./worker-helpers.ts";

/** A space the build before files made, at 1.1, with tasks and their history. */
const OLDER_WORDS = join(import.meta.dirname, "../../service/test/fixtures/older-words/space");

const folders = tempFolders("migrate");
const workers: StorageWorker[] = [];

afterEach(async () => {
  await Promise.all(workers.splice(0).map((w) => w.close()));
  folders.cleanup();
});

async function expectCode(fn: () => unknown, code: string): Promise<StorageError> {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).code).toBe(code);
    return error as StorageError;
  }
  throw new Error(`expected ${code}, but nothing was thrown`);
}

/**
 * A tree space as this build makes it, with `commits` commits from its writer after its creation
 * commit: its last seq is `commits + 1`.
 */
async function treeSpace(commits = 3): Promise<string> {
  const { folder } = await createFixtureSpace(folders.make());
  await writeCommits(folder, commits, "s");
  return folder;
}

/** A storage worker of the next build, or of a build with failing stand-in steps. */
async function worker(set?: keyof typeof STEP_SETS): Promise<StorageWorker> {
  const started = await workerWithSteps(set ?? "next");
  workers.push(started);
  return started;
}

/** A storage worker of this build. */
async function thisBuild(): Promise<StorageWorker> {
  const started = await StorageWorker.start({ driver: "node:sqlite" });
  workers.push(started);
  return started;
}

/** What a migration must leave untouched when it does not happen. */
async function state(folder: string) {
  const facts = await readFacts(folder);
  return {
    userVersion: facts.userVersion,
    lastSeq: facts.space.lastSeq,
    format: facts.space.format,
    counts: facts.counts,
    undoFloor: facts.space.undoFloorSeq,
  };
}

/** Reads the space at `folder` as a reader of the next build. */
async function read<T>(folder: string, fn: (conn: Connection) => T): Promise<T> {
  const opened = openSpaceWith(
    await checkedDriver(),
    folder,
    { role: "reader" },
    { steps: STEPS_NEXT },
  );
  try {
    return fn(opened.conn);
  } finally {
    opened.conn.close();
  }
}

function failed(
  outcome: MigrationOutcome | undefined,
): Extract<MigrationOutcome, { state: "failed" }> {
  if (outcome?.state !== "failed") throw new Error("expected a failed migration");
  return outcome;
}

function migrated(
  outcome: MigrationOutcome | undefined,
): Extract<MigrationOutcome, { state: "migrated" }> {
  if (outcome?.state !== "migrated") throw new Error("expected a migrated space");
  return outcome;
}

describe("[A1.5.migration.barrier] a migration whose backup fails never starts", () => {
  const POINTS: BackupPoint[] = [
    "copied",
    "checked",
    "compressed",
    "data-published",
    "sidecar-published",
  ];

  test("a backup failure at any point: nothing migrates, and the space opens read-only", async () => {
    const checked = await checkedDriver();
    const folder = await treeSpace();
    const before = await state(folder);
    for (const point of POINTS) {
      const outcome = failed(
        await migrateSpaceWith(
          checked,
          folder,
          { backupDir: backupsBeside(folder) },
          {
            steps: STEPS_NEXT,
            backup: {
              at: (p) => {
                if (p === point) throw new Error("a stand-in fault");
              },
            },
          },
        ),
      );
      expect(outcome.stage, point).toBe("backup");
      expect(outcome.error.code, point).toBe("BACKUP_FAILED");
      // The state it was tried on, so the next build does not try it again by itself.
      expect(outcome.error.attempt, point).toMatchObject({
        from: THIS_BUILD_VERSION,
        to: NEXT_VERSION,
      });
      expect(outcome.backup, point).toBeUndefined();
      expect(await state(folder), point).toEqual(before);
      // A failure after the sidecar was published leaves the pair to the reader's checks:
      // a backup of the state before, though no migration stands behind it.
      expect(
        listBackups(backupsBeside(folder)).backups.map((b) => [b.state, b.sidecar?.kind]),
        point,
      ).toEqual(point === "sidecar-published" ? [["ok", "pre-migrate"]] : []);
    }
    // The space still opens: as this build's writer, and read-only, with the reason, for the next
    // build, which would migrate it. Only the migration runner's writer accepts the older revision.
    openSpace(checked, folder, { role: "writer" }).conn.close();
    await expectCode(
      () => openSpaceWith(checked, folder, { role: "writer" }, { steps: STEPS_NEXT }),
      "SPACE_NEEDS_MIGRATION",
    );
    const reader = openSpaceWith(checked, folder, { role: "reader" }, { steps: STEPS_NEXT });
    expect(reader.readOnlyReasons).toEqual(["older_revision"]);
    reader.conn.close();
  });

  test("a backups folder that is a file: the writer's open fails, names no state, and a reader reads with the reason", async () => {
    const folder = await treeSpace();
    const before = await state(folder);
    const blocked = `${folder}.backups`;
    writeFileSync(blocked, "a file where the backups folder should be");
    const w = await worker();
    const error = await rejection(
      w.openSpaceWriter(folder, { backupDir: blocked, machine: FIXTURE_MACHINE }),
    );
    expect(error.code).toBe("BACKUP_FAILED");
    expect(error.message).toBe(
      "This space waits for its upgrade, which makes a backup first, and its backups folder is missing. Reconnect the drive it is on.",
    );
    expect(error.message).not.toContain(folder);
    expect(await state(folder)).toEqual(before);
    // A folder that is away says nothing about the database: the next open tries again.
    expect(error.attempt).toBeUndefined();
    const { conn, info } = await w.openSpaceReader(folder);
    expect(info.readOnlyReasons).toEqual(["older_revision"]);
    expect(info.revision).toEqual(THIS_BUILD);
    await conn.close();
  });

  test("a write between the backup and the migration stops it before any step", async () => {
    const checked = await checkedDriver();
    const folder = await treeSpace();
    const outcome = failed(
      await migrateSpaceWith(
        checked,
        folder,
        { backupDir: backupsBeside(folder) },
        {
          steps: STEPS_NEXT,
          backup: {
            at: (p) => {
              if (p !== "sidecar-published") return;
              // Another connection commits after the snapshot: the backup is no longer the state.
              const other = openWriter(checked, join(folder, DATABASE_FILE));
              try {
                other.exec("UPDATE space SET name = 'Mira two' WHERE one = 1");
              } finally {
                other.close();
              }
            },
          },
        },
      ),
    );
    expect(outcome.stage).toBe("migration");
    expect(outcome.error.code).toBe("SPACE_CHANGED");
    // The verified backup stays: it is a good backup of the state before that write.
    expect(outcome.backup?.sidecar.kind).toBe("pre-migrate");
    expect(outcome.error.message).toContain(`The backup is ${outcome.backup?.name ?? "?"}`);
    expect((await state(folder)).userVersion).toBe(THIS_BUILD_VERSION);
  });

  test("a space whose writer is open is never migrated beside it: the migration runs under the writer's claim, and the tree's writer then writes", async () => {
    const folder = await treeSpace(2);
    const current = await thisBuild();
    const newer = await worker();
    // This build's writer has the space: the next build, which would migrate it, cannot open it.
    const writer = await current.openSpaceWriter(folder, {
      backupDir: backupsBeside(folder),
      machine: FIXTURE_MACHINE,
    });
    expect(
      (
        await rejection(
          newer.openSpaceWriter(folder, {
            backupDir: backupsBeside(folder),
            machine: FIXTURE_MACHINE,
          }),
        )
      ).code,
    ).toBe("SPACE_WRITER_TAKEN");
    expect(await state(folder)).toMatchObject({ userVersion: THIS_BUILD_VERSION, lastSeq: 3 });
    expect(listBackups(backupsBeside(folder)).backups).toEqual([]);
    await writer.close();

    // Now the next build's writer opens it: migrated first, then the tree's write path attaches.
    const migratedWriter = await newer.openSpaceWriter(folder, {
      backupDir: backupsBeside(folder),
      machine: FIXTURE_MACHINE,
    });
    expect(migratedWriter.revision).toEqual(NEXT);
    expect(migratedWriter.readOnlyReasons).toEqual([]);
    expect(migratedWriter.migration).toMatchObject({
      from: THIS_BUILD,
      to: NEXT,
      seqs: [4],
      manifestWritten: true,
    });
    expect(migratedWriter.migration?.backup.sidecar).toMatchObject({
      kind: "pre-migrate",
      user_version: THIS_BUILD_VERSION,
      seq: 3,
    });
    // While it is open, no other writer of the process opens the space.
    expect(
      (
        await rejection(
          current.openSpaceWriter(folder, {
            backupDir: backupsBeside(folder),
            machine: FIXTURE_MACHINE,
          }),
        )
      ).code,
    ).toBe("SPACE_WRITER_TAKEN");
    // The tree's write path works on the migrated schema, and the history plays back.
    const facts = await readFacts(folder);
    const owner = await readOwner(folder);
    const title = "After the migration";
    const result = await migratedWriter.submit({
      ...createRequest(facts.space.spaceId, ownerCredential(owner), title),
      intent: { entry: "task.add", input: { tasks: [{ title }] } },
    });
    expect(result.status).toBe("applied");
    expect(result.seq).toBe(5);
    await migratedWriter.close();
    expect(await state(folder)).toMatchObject({ userVersion: NEXT_VERSION, lastSeq: 5 });
    await read(folder, (conn) => {
      expect(treeHistoryProblems(conn)).toEqual([]);
    });
  });
});

describe("[A1.5.migration.barrier] only the authority migrates", () => {
  test("a space whose authority is another machine is not migrated by this machine's writer", async () => {
    const { folder } = await createFixtureSpace(folders.make(), "mira", {
      machineId: "m_7q7k9d2xw8f4r6t1c5v0b2n8aa",
    });
    const before = await state(folder);
    const w = await worker();
    const error = await rejection(
      w.openSpaceWriter(folder, { backupDir: backupsBeside(folder), machine: FIXTURE_MACHINE }),
    );
    expect(error.code).toBe("SPACE_NEEDS_MIGRATION");
    expect(await state(folder)).toEqual(before);
    expect(listBackups(backupsBeside(folder)).backups).toEqual([]);
    // It reads, with the reason; and the claim ended, so it can be opened again.
    const { conn, info } = await w.openSpaceReader(folder);
    expect(info.readOnlyReasons).toEqual(["older_revision"]);
    await conn.close();
    expect(
      (
        await rejection(
          w.openSpaceWriter(folder, { backupDir: backupsBeside(folder), machine: FIXTURE_MACHINE }),
        )
      ).code,
    ).toBe("SPACE_NEEDS_MIGRATION");
  });
});

/** The fixture space's owner. */
async function readOwner(folder: string) {
  return read(folder, (conn) => {
    const id = conn.prepare("SELECT id FROM actors WHERE kind = 'human'").get()?.["id"];
    if (typeof id !== "string" || !id.startsWith("ac_")) throw new Error("no owner");
    return id as `ac_${string}`;
  });
}

describe("[A1.5.migration.stand-in-steps] the runner from this build's revision to a made-up next", () => {
  test("to the next revision: a system commit, user_version, format, undo floor, space.json, the index made again, the history whole", async () => {
    const checked = await checkedDriver();
    const folder = await treeSpace(3);
    const at = Date.UTC(2026, 10, 13, 9, 0, 0);
    const outcome = migrated(
      await migrateSpaceWith(
        checked,
        folder,
        { backupDir: backupsBeside(folder), now: () => at },
        { steps: STEPS_NEXT },
      ),
    );
    expect(outcome.from).toEqual(THIS_BUILD);
    expect(outcome.to).toEqual(NEXT);
    expect(outcome.seqs).toEqual([5]);
    expect(outcome.manifestWritten).toBe(true);
    // The barrier backup is of the revision the runner started from.
    expect(outcome.backup.sidecar).toMatchObject({
      kind: "pre-migrate",
      user_version: THIS_BUILD_VERSION,
      seq: 4,
    });
    expect(outcome.backup.name.startsWith("pre-migrate-")).toBe(true);

    const facts = await readFacts(folder);
    expect(facts.userVersion).toBe(NEXT_VERSION);
    expect(facts.space.format).toEqual(NEXT);
    expect(facts.space.lastSeq).toBe(5);
    expect(facts.space.undoFloorSeq).toBe(5);
    expect(facts.counts["test_labels"]).toBe(0);
    await read(folder, (conn) => {
      const commit = conn
        .prepare(
          "SELECT kind, origin, actor_kind, scope_id, request_id, epoch, incarnation, ops, at, " +
            "affected FROM commits WHERE seq = 5",
        )
        .get();
      const { spaceId, authority } = facts.space;
      // The writer's own system commit (writeSystemCommit), as a restore's claim.
      expect(commit).toMatchObject({
        kind: "migration",
        origin: "migration",
        actor_kind: "system",
        scope_id: "system",
        request_id: `migrate-${String(NEXT_VERSION)}-${authority.incarnation.slice(3)}`,
        epoch: 1,
        incarnation: authority.incarnation,
        affected: 0,
      });
      expect(commit?.["at"]).toBeGreaterThanOrEqual(at);
      expect(JSON.parse(String(commit?.["ops"]))).toEqual([
        {
          v: 1,
          op: "schema.migrate",
          target: spaceId,
          input: { step: 9101, from: THIS_BUILD_TEXT, to: NEXT_TEXT },
        },
      ]);
      // A migration changes no row of the tree: no change rows.
      expect(conn.prepare("SELECT count(*) AS n FROM changes WHERE seq = 5").get()?.["n"]).toBe(0);
      // The new column has its default on the old rows: the two tasks.
      expect(conn.prepare("SELECT count(*) AS n FROM tasks WHERE test_flag = 0").get()?.["n"]).toBe(
        2,
      );
      // The tree's own checks: the history plays back to the rows, and the index, which the step
      // emptied, is made again on the final schema and equals a rebuild: the older tasks are found.
      expect(treeHistoryProblems(conn)).toEqual([]);
      for (const word of ["s1", "s2"]) {
        expect(
          conn.prepare("SELECT count(*) AS n FROM search_fts WHERE search_fts MATCH $w").get({
            w: word,
          })?.["n"],
          word,
        ).toBe(1);
      }
    });
    // space.json speaks for the next revision, and the space opens as the writer of a build with
    // these steps.
    const manifest = readManifest(folder);
    expect(manifest.state === "present" && manifest.manifest?.format).toEqual(NEXT);
    const writer = openSpaceWith(checked, folder, { role: "writer" }, { steps: STEPS_NEXT });
    expect(writer.manifestRebuilt).toBe(false);
    writer.conn.close();
    // This build ends one step before: a writer refuses the newer space, a reader reads it.
    await expectCode(() => openSpace(checked, folder, { role: "writer" }), "SPACE_TOO_NEW");
    const reader = openSpace(checked, folder, { role: "reader" });
    expect(reader.readOnlyReasons).toEqual(["newer_revision"]);
    reader.conn.close();
    // The downgrade is a restore of the pre-migration backup.
    const restored = await restoreBackup(
      checked,
      outcome.backup.file,
      join(folders.make(), "mira"),
    );
    expect(restored.revision).toEqual(THIS_BUILD);
    expect(restored.space.lastSeq).toBe(4);
  });

  test("a migrated space is current at its next open, and the runner takes no second backup", async () => {
    const checked = await checkedDriver();
    const folder = await treeSpace(1);
    expect(
      migrated(
        await migrateSpaceWith(
          checked,
          folder,
          { backupDir: backupsBeside(folder) },
          { steps: STEPS_NEXT },
        ),
      ).seqs,
    ).toEqual([3]);
    expect(
      await migrateSpaceWith(
        checked,
        folder,
        { backupDir: backupsBeside(folder) },
        { steps: STEPS_NEXT },
      ),
    ).toEqual({
      state: "current",
      revision: NEXT,
    });
    expect(listBackups(backupsBeside(folder)).backups.map((b) => b.sidecar?.user_version)).toEqual([
      THIS_BUILD_VERSION,
    ]);
  });

  const FAILING = [
    ["fails midway through its up", "midway", "STORAGE_SQL"],
    ["fails its own verify", "verify", "SPACE_INVALID"],
    ["leaves a broken foreign key", "foreign-key", "STORAGE_CONSTRAINT"],
  ] as const;

  test.each(FAILING)(
    "a step that %s: the writer's open fails, the space stays at its revision and opens read-only",
    async (_, set, cause) => {
      const checked = await checkedDriver();
      const folder = await treeSpace(3);
      const before = await state(folder);
      const w = await worker(set);
      const error = await rejection(
        w.openSpaceWriter(folder, { backupDir: backupsBeside(folder), machine: FIXTURE_MACHINE }),
      );
      expect(error.code).toBe("MIGRATION_FAILED");
      const backup = listBackups(backupsBeside(folder)).backups[0];
      expect(backup?.state).toBe("ok");
      expect(backup?.sidecar).toMatchObject({
        kind: "pre-migrate",
        user_version: THIS_BUILD_VERSION,
        seq: 4,
      });
      // The words: the cause, that nothing changed, and the barrier backup.
      expect(error.message).toBe(
        `This space waits for its upgrade: the upgrade failed (${cause}) and was undone, so ` +
          `nothing in it changed. The backup from just before it is ${backup?.name ?? "?"}.`,
      );
      // The step rolled back whole: one transaction holds it.
      expect(await state(folder)).toEqual(before);
      expect((await readFacts(folder)).counts["test_labels"]).toBeUndefined();
      // Read-only, with the reason: the space is at this build's revision.
      const { conn, info } = await w.openSpaceReader(folder);
      expect(info.readOnlyReasons).toEqual(["older_revision"]);
      expect(info.revision).toEqual(THIS_BUILD);
      expect(info.lastSeq).toBe(4);
      await conn.close();
      // The error names the state it was tried on, across the worker's boundary, so the service
      // can tell a later open on the same state: the state the reader reads now.
      expect(error.attempt).toEqual({
        from: THIS_BUILD_VERSION,
        to: NEXT_VERSION,
        epoch: info.authority.epoch,
        incarnation: info.authority.incarnation,
        lastSeq: 4,
        backup: backup?.name,
      });
      // This build's writer opens it.
      openSpace(checked, folder, { role: "writer" }).conn.close();
    },
  );

  test("two steps in one migration are one transaction: a second step that fails takes the first back with it", async () => {
    const checked = await checkedDriver();
    const folder = await treeSpace(2);
    const before = await state(folder);
    const outcome = failed(
      await migrateSpaceWith(
        checked,
        folder,
        { backupDir: backupsBeside(folder) },
        { steps: STEP_SETS["failing-after-next"] },
      ),
    );
    expect(outcome.stage).toBe("migration");
    expect(outcome.error.message).toMatch(
      /^This space waits for its upgrade: the upgrade failed \(STORAGE_SQL\) and was undone/u,
    );
    expect(await state(folder)).toEqual(before);
    expect((await readFacts(folder)).counts["test_labels"]).toBeUndefined();
  });

  test("a crash inside the transaction leaves this build's revision; after COMMIT, the next with space.json repaired", async () => {
    const checked = await checkedDriver();
    const folder = await treeSpace(2);
    const crashes = new Map<string, string>();
    const crash = (label: string): void => {
      // A crash now leaves the database and its -wal as they are on disk, and space.json.
      const copy = join(folders.make(), "mira");
      mkdirSync(copy);
      for (const f of [DATABASE_FILE, `${DATABASE_FILE}-wal`, MANIFEST_FILE]) {
        if (existsSync(join(folder, f))) copyFileSync(join(folder, f), join(copy, f));
      }
      crashes.set(label, copy);
    };
    const points: MigrationPoint[] = [];
    migrated(
      await migrateSpaceWith(
        checked,
        folder,
        { backupDir: backupsBeside(folder) },
        {
          steps: STEPS_NEXT,
          at: (point, step) => {
            points.push(point);
            crash(step === undefined ? point : `${point}:${String(step.id)}`);
          },
        },
      ),
    );
    expect(points).toEqual(["backed-up", "step-applied", "checked", "committed"]);
    for (const [label, copy] of crashes) {
      const facts = await readFacts(copy);
      expect(facts.integrity, label).toBe("ok");
      if (label === "committed") {
        expect(facts.userVersion, label).toBe(NEXT_VERSION);
        // space.json is still the older revision's: the next writer rebuilds it from the database.
        const writer = openSpaceWith(checked, copy, { role: "writer" }, { steps: STEPS_NEXT });
        expect(writer.manifestRebuilt).toBe(true);
        writer.conn.close();
      } else {
        expect(facts.userVersion, label).toBe(THIS_BUILD_VERSION);
        expect(facts.space.lastSeq, label).toBe(3);
        openSpace(checked, copy, { role: "writer" }).conn.close();
      }
    }
  });

  test("openSpaceWriter opens a current space without a migration, and an older one after it", async () => {
    const folder = await treeSpace(1);
    const current = await thisBuild();
    const writer = await current.openSpaceWriter(folder, {
      backupDir: backupsBeside(folder),
      machine: FIXTURE_MACHINE,
    });
    expect(writer.migration).toBeUndefined();
    expect(writer.revision).toEqual(THIS_BUILD);
    await writer.close();
    // The next build migrates on open, its barrier backup where it is told.
    const backupDir = join(folders.make(), "elsewhere", "backups");
    mkdirSync(backupDir, { recursive: true });
    const newer = await worker();
    const next = await newer.openSpaceWriter(folder, { machine: FIXTURE_MACHINE, backupDir });
    expect(next.migration?.to).toEqual(NEXT);
    expect(next.migration?.seqs).toEqual([3]);
    expect(listBackups(backupDir).backups.map((b) => b.name)).toEqual([
      next.migration?.backup.name,
    ]);
    await next.close();
    // [A1.5.backup.folder-away] Told a folder that is not there (a drive away), nothing is
    // migrated, no backup is made anywhere, and the failure names no state to hold back a later
    // open. Nothing is made at the folder's path.
    const other = await treeSpace(1);
    const drive = join(folders.make(), "drive");
    const away = await rejection(
      newer.openSpaceWriter(other, { machine: FIXTURE_MACHINE, backupDir: join(drive, "backups") }),
    );
    expect(away.code).toBe("BACKUP_FAILED");
    expect(away.attempt).toBeUndefined();
    expect(existsSync(drive)).toBe(false);
    expect(existsSync(join(other, "backups"))).toBe(false);
    expect((await readFacts(other)).space.format).toEqual(THIS_BUILD);
    expect((await readFacts(folder)).space.format).toEqual(NEXT);
    // A refusal other than an older revision is thrown as open throws it.
    expect(
      (
        await rejection(
          newer.openSpaceWriter(join(folders.make(), "gone"), { machine: FIXTURE_MACHINE }),
        )
      ).code,
    ).toBe("SPACE_NOT_FOUND");
  });
});

describe("[A1.5.migration.attachments] a space from before files gets the attachments table", () => {
  test("a space the build before files made migrates with an empty attachments table and its history whole", async () => {
    const checked = await checkedDriver();
    const folder = join(folders.make(), "mira");
    cpSync(OLDER_WORDS, folder, { recursive: true });
    const tasks = (await readFacts(folder)).counts["tasks"];
    expect(tasks).toBeGreaterThan(0);
    const outcome = migrated(
      await migrateSpaceWith(checked, folder, { backupDir: backupsBeside(folder) }, {}),
    );
    expect(outcome.from).toEqual({ major: 1, minor: 1 });
    const facts = await readFacts(folder);
    expect(facts.counts["attachments"]).toBe(0);
    expect(facts.counts["tasks"]).toBe(tasks);
    const opened = openSpace(checked, folder, { role: "reader" });
    try {
      expect(opened.readOnlyReasons).toEqual([]);
      expect(treeHistoryProblems(opened.conn)).toEqual([]);
    } finally {
      opened.conn.close();
    }
  });
});

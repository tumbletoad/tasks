// An update's trial rehearses a migration on a snapshot while the older build's writer keeps the
// space open and writing: the rehearsal judges and copies through read-only connections, runs the
// steps on the copy, rolls them back and deletes it. In and beside the space nothing changes but
// what a reader may leave (an empty -wal and the -shm).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { rehearseMigration } from "../src/migrate/rehearse.ts";
import { openSpace } from "../src/space.ts";
import { backupsBeside, readFacts, writeCommits } from "./backup-helpers.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";
import { SCHEMA_STEPS } from "../migrations/index.ts";
import { failingMidway, NEXT, STEPS_NEXT, THIS_BUILD } from "./stand-in-steps.ts";

const folders = tempFolders("rehearse");
afterEach(() => {
  folders.cleanup();
});

/** What a reader may leave in a space folder: SQLite's -wal and -shm beside the database. */
const READER_MAY_LEAVE = new Set(["space.db-wal", "space.db-shm"]);

const names = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

/** The names that are new in `after`, leaving out what a reader may leave. */
const added = (before: readonly string[], after: readonly string[]): string[] =>
  after.filter((name) => !before.includes(name) && !READER_MAY_LEAVE.has(name));

describe("[A1.5.migration.rehearsal] a migration rehearsed on a snapshot changes nothing", () => {
  test("rehearsed while the older build's writer holds the space open and writes", async () => {
    const checked = await checkedDriver();
    const { folder } = await createFixtureSpace(folders.make());
    await writeCommits(folder, 3, "s");
    const backups = backupsBeside(folder);
    const before = await readFacts(folder);
    const spaceBefore = names(folder);
    const backupsBefore = names(backups);
    // The older build's writer, open for the whole rehearsal, as the running service holds it.
    const writer = openSpace(checked, folder, { role: "writer" });
    let written = 0;
    try {
      const writing = (async () => {
        for (; written < 10; written += 1) {
          await writeCommits(folder, 1, `w${String(written)}`);
          await new Promise((resolve) => setImmediate(resolve));
        }
      })();
      const [outcome] = await Promise.all([
        rehearseMigration(checked, folder, { scratch: () => backups }, { steps: STEPS_NEXT }),
        writing,
      ]);
      expect(outcome.state).toBe("rehearsed");
      if (outcome.state === "rehearsed") {
        expect(outcome.from).toEqual(THIS_BUILD);
        expect(outcome.to).toEqual(NEXT);
      }
    } finally {
      writer.conn.close();
    }
    // The space: still at this build's revision, every write of the older build's in it and no
    // migration's commit.
    const after = await readFacts(folder);
    expect(after.userVersion).toBe(before.userVersion);
    expect(after.space.lastSeq).toBeGreaterThan(before.space.lastSeq);
    expect(added(spaceBefore, names(folder))).toEqual([]);
    expect(names(backups)).toEqual(backupsBefore);
  });

  test("a step that fails on the copy is reported and the space is as it was", async () => {
    const checked = await checkedDriver();
    const { folder } = await createFixtureSpace(folders.make());
    await writeCommits(folder, 2, "s");
    const backups = backupsBeside(folder);
    const before = await readFacts(folder);
    const spaceBefore = names(folder);
    const outcome = await rehearseMigration(
      checked,
      folder,
      { scratch: () => backups },
      { steps: [...SCHEMA_STEPS, failingMidway] },
    );
    expect(outcome.state).toBe("failed");
    if (outcome.state === "failed") {
      expect(outcome.error.code).toBe("MIGRATION_FAILED");
      expect(outcome.error.message).toContain("The space itself was not changed.");
      expect(outcome.error.message).not.toContain(folder);
    }
    const after = await readFacts(folder);
    expect(after.userVersion).toBe(before.userVersion);
    expect(after.space.lastSeq).toBe(before.space.lastSeq);
    expect(after.counts).toEqual(before.counts);
    expect(added(spaceBefore, names(folder))).toEqual([]);
    expect(names(backups)).toEqual([]);
  });

  test("a space at this build's revision has nothing to rehearse and gets no copy", async () => {
    const checked = await checkedDriver();
    const { folder } = await createFixtureSpace(folders.make());
    const backups = backupsBeside(folder);
    const outcome = await rehearseMigration(checked, folder, {
      scratch: () => {
        throw new Error("no copy is made of a space at this build's revision");
      },
    });
    expect(outcome.state).toBe("current");
    expect(names(backups)).toEqual([]);
    expect(existsSync(join(folder, "space.db"))).toBe(true);
  });

  test("no room for the migration's backup fails the trial with the space it needs, and copies nothing", async () => {
    const checked = await checkedDriver();
    const { folder } = await createFixtureSpace(folders.make());
    const backups = backupsBeside(folder);
    const outcome = await rehearseMigration(
      checked,
      folder,
      { scratch: () => backups },
      // Only the reserve the backup keeps free: no room for the backup the real migration starts with.
      { steps: STEPS_NEXT, freeBytes: () => 1024 ** 3 },
    );
    expect(outcome.state).toBe("failed");
    if (outcome.state === "failed") {
      expect(outcome.error.code).toBe("BUNDLE_LIMIT_EXCEEDED");
      expect(outcome.error.message).toMatch(/needs \d+\.\d GB free .* it has \d+\.\d GB/);
    }
    expect(names(backups)).toEqual([]);
  });

  test("a copy an interrupted trial left is replaced by the next trial of that space, and goes", async () => {
    const checked = await checkedDriver();
    const { folder, space } = await createFixtureSpace(folders.make());
    const backups = backupsBeside(folder);
    const tag = createHash("sha256").update(space.spaceId).digest("hex").slice(0, 16);
    const left = join(backups, `.backup.tmp-${tag}.db`);
    writeFileSync(left, "what a killed trial left");
    writeFileSync(`${left}-wal`, "");
    const outcome = await rehearseMigration(
      checked,
      folder,
      { scratch: () => backups },
      { steps: STEPS_NEXT },
    );
    expect(outcome.state).toBe("rehearsed");
    expect(names(backups)).toEqual([]);
  });
});

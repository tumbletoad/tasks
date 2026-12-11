// A space whose database file is damaged, the way a disk damages it: it opens read-only and says
// so, a write is refused in one short line, and `space restore latest --in-place` brings it back,
// from a new backup of all the file still holds when nothing is seen missing, else from this
// copy's newest backup that restores. Services run in this process on temporary homes; fixture
// spaces only.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { RpcSession } from "@ttasks/bridge/protocol";
import { backupSpace, createSpace } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { CLI_NAME } from "@ttasks/brand";
import { afterEach, describe, expect, test } from "vitest";
import {
  addNotes,
  damageLeaf,
  damagePage,
  hideRows,
  readFacts,
  writeCommits,
} from "../../storage/test/backup-helpers.ts";
import { FIXTURE_MACHINE } from "../../storage/test/fixture-requests.ts";
import { DAMAGED_REFUSAL } from "../src/hub/space-ways.ts";
import { startService, type RunningService } from "../src/hub/service.ts";
import {
  backupsOf,
  readLog,
  registerSpaces,
  removeRuntimeDir,
  serviceEnv,
  stateOf,
  tempRoot,
} from "./harness.ts";
import { classSession, errorOf } from "./ops-helpers.ts";

const SLOW = 120_000;
const running: RunningService[] = [];
const sessions: RpcSession[] = [];
const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const s of sessions.splice(0)) s.close();
  for (const service of running.splice(0)) {
    await service.stop();
    removeRuntimeDir(service);
  }
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** Forty-five notes, then one page of them damaged: those before and after it still read. */
const damagedNotes = async (folder: string) => {
  await addNotes(folder, 45, 12);
  await damageLeaf(folder, "notes");
};

/** Three notes, then one of them hidden from its table: what a flipped bit in a page can do. */
const hiddenNote = async (folder: string) => {
  await addNotes(folder);
  await hideRows(folder, "notes", 1);
};

/**
 * A home whose machine.json names a new machine, and in its spaces folder a space with commits,
 * a backup made before the damage when `backedUp`, then the damage: `object`'s page overwritten,
 * or what `damage` does. `ownFolder`: the space's backups go to a folder this machine set for it.
 */
async function damagedSpace(
  label: string,
  object: string | ((folder: string) => Promise<void>),
  backedUp = true,
  ownFolder = false,
) {
  const { root, cleanup } = tempRoot(label);
  cleanups.push(cleanup);
  // The machine the fixture's commits are written as (backup-helpers.ts writeCommits).
  const machine = FIXTURE_MACHINE.id;
  const home = join(root, "h");
  mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(stateOf(home), "machine.json"),
    JSON.stringify({
      machine_id: machine,
      name: "fixture-machine",
      created_at: "2026-12-11T08:00:00.000Z",
    }),
    { mode: 0o600 },
  );
  const spaces = join(root, "spaces");
  mkdirSync(spaces);
  const created = createSpace(await checkedDriver(), join(spaces, "work"), {
    name: "Work",
    ownerLabel: "Mira Okafor",
    machineId: machine,
  });
  const { folder } = created;
  const spaceId = created.space.spaceId;
  await writeCommits(folder, 6);
  let older: string | undefined;
  let olderAt: number | undefined;
  if (backedUp) {
    let dir = backupsOf(home, spaceId);
    if (ownFolder) {
      const chosen = join(root, "elsewhere");
      dir = join(chosen, spaceId);
      mkdirSync(join(stateOf(home), "spaces"), { recursive: true, mode: 0o700 });
      writeFileSync(
        join(stateOf(home), "spaces", `${spaceId}.json`),
        JSON.stringify({ format: 1, backups: { folder: chosen } }),
        { mode: 0o600 },
      );
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const made = await backupSpace(await checkedDriver(), folder, {
      backupDir: dir,
      kind: "daily",
    });
    older = made.name;
    olderAt = made.sidecar.created_at;
  }
  await writeCommits(folder, 3, "after");
  const counts = (await readFacts(folder)).counts;
  await (typeof object === "string" ? damagePage(folder, object) : object(folder));
  registerSpaces(home, [folder]);
  const service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    say: () => undefined,
    maintenance: false,
  });
  running.push(service);
  await service.spacesSettled;
  const user = await classSession(home, service.endpoint.path, "cli-interactive");
  sessions.push(user);
  return { home, spaces, folder, spaceId, older, olderAt, counts, service, user };
}

const call = (s: RpcSession, method: string, params: Record<string, unknown>) =>
  s.call(method, params, { timeoutMs: 120_000 }) as Promise<Record<string, unknown>>;

async function refused(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (error) {
    return errorOf(error) as unknown as Record<string, unknown>;
  }
  throw new Error("expected a refusal");
}

describe("[A2.3.1.hub.damaged] a space whose database file is damaged", () => {
  test(
    "opens read-only and says so, refuses a write in one line, and restore latest in place loses nothing when a new backup is whole",
    async () => {
      const { home, spaces, folder, spaceId, counts, service, user } = await damagedSpace(
        "damagedindex",
        "changes_entity",
      );
      expect(service.spaces()).toEqual([
        expect.objectContaining({ state: "read_only", reason: "damaged" }),
      ]);
      expect(service.spaces()[0]?.message).toContain(
        `${CLI_NAME} space restore latest --in-place <folder>`,
      );
      expect(readLog(home)).toContainEqual(
        expect.objectContaining({ ev: "space.damaged", check: "quick_check" }),
      );
      const write = await refused(
        call(user, "op/call", {
          op: "task.add",
          input: { tasks: [{ title: "Fixture task" }], request_id: "fixture-damaged-000001" },
          space: spaceId,
        }),
      );
      expect(write).toMatchObject({ code: "read_only", message: DAMAGED_REFUSAL });

      const restored = await call(user, "space/restore", { backup: "latest", space: folder });
      expect(restored).toMatchObject({ whole: true, space: { state: "open" } });
      expect(restored["skipped"]).toBeUndefined();
      // Every task the damaged file held, also those written after the daily backup.
      const after = (await readFacts(folder)).counts;
      expect([after["tasks"], after["nodes"]]).toEqual([counts["tasks"], counts["nodes"]]);
      // The damaged folder is kept beside the space, and the answer names it.
      const kept = readdirSync(spaces).find((name) => name.startsWith("work.replaced-"));
      expect(restored["replaced"]).toBe(join(spaces, kept ?? "none"));
      expect(service.spaces()).toEqual([expect.objectContaining({ state: "open" })]);
    },
    SLOW,
  );

  test(
    "a damaged table: the space's backup is refused as damaged, and restore latest in place takes the backup from before",
    async () => {
      const { folder, older, user } = await damagedSpace("damagedtable", "tasks");
      const backup = await refused(call(user, "space/backup", { space: folder }));
      expect(backup).toMatchObject({ code: "read_only", data: { reason: "damaged" } });
      expect(String(backup["message"])).toContain("database file is damaged");
      const restored = await call(user, "space/restore", { backup: "latest", space: folder });
      expect(restored).toMatchObject({ whole: false, backup: older, space: { state: "open" } });
    },
    SLOW,
  );

  test(
    "a note gone from its table that its index still knows: no new backup is called whole, and the backup from before is taken",
    async () => {
      const { folder, older, service, user } = await damagedSpace("damagednote", hiddenNote);
      expect(service.spaces()).toEqual([
        expect.objectContaining({ state: "read_only", reason: "damaged" }),
      ]);
      const restored = await call(user, "space/restore", { backup: "latest", space: folder });
      expect(restored).toMatchObject({ whole: false, backup: older, space: { state: "open" } });
    },
    SLOW,
  );

  test(
    "a damaged table of a space whose backups go to its own folder: the backup from before is taken from there",
    async () => {
      const { home, spaceId, folder, older, user } = await damagedSpace(
        "damagedown",
        "tasks",
        true,
        true,
      );
      expect(existsSync(backupsOf(home, spaceId))).toBe(false);
      const restored = await call(user, "space/restore", { backup: "latest", space: folder });
      expect(restored).toMatchObject({ whole: false, backup: older, space: { state: "open" } });
    },
    SLOW,
  );

  test(
    "a damaged page of many notes: the backup from before is taken, by its date",
    async () => {
      const { folder, older, olderAt, user } = await damagedSpace("damagedmany", damagedNotes);
      const restored = await call(user, "space/restore", { backup: "latest", space: folder });
      expect(restored).toMatchObject({ whole: false, backup: older, space: { state: "open" } });
      expect(Date.parse(String(restored["made_at"]))).toBe(olderAt);
    },
    SLOW,
  );

  test(
    "a damaged page of many notes and no backup of this copy: nothing is restored or changed, and rescue is named",
    async () => {
      const { folder, spaces, service, user } = await damagedSpace(
        "damagednone",
        damagedNotes,
        false,
      );
      const body = await refused(call(user, "space/restore", { backup: "latest", space: folder }));
      expect(body).toMatchObject({ code: "not_found", data: { reason: "no_backup" } });
      expect(String(body["hint"])).toContain(`${CLI_NAME} space rescue`);
      expect(readdirSync(spaces)).toEqual(["work"]);
      expect(service.spaces()).toEqual([
        expect.objectContaining({ state: "read_only", reason: "damaged" }),
      ]);
    },
    SLOW,
  );

  test(
    "a database file emptied is damaged: not open, with Restore, and a backup is refused with the same words",
    async () => {
      const { folder, service, user } = await damagedSpace("damagedempty", (at) => {
        truncateSync(join(at, "space.db"), 0);
        return Promise.resolve();
      });
      expect(service.spaces()).toEqual([
        expect.objectContaining({ state: "unavailable", reason: "damaged" }),
      ]);
      expect(service.spaces()[0]?.message).toContain(
        `${CLI_NAME} space restore latest --in-place <folder>`,
      );
      const backup = await refused(call(user, "space/backup", { space: folder }));
      expect(backup).toMatchObject({ code: "read_only", data: { reason: "damaged" } });
      const restored = await call(user, "space/restore", { backup: "latest", space: folder });
      expect(restored).toMatchObject({ whole: false, space: { state: "open" } });
    },
    SLOW,
  );

  test.skipIf(process.platform === "win32")(
    "a new backup that fails for a cause other than the damage stops the restore with its cause, and changes nothing",
    async () => {
      const { home, spaces, folder, spaceId, service, user } = await damagedSpace(
        "damagedaway",
        "changes_entity",
      );
      const dir = backupsOf(home, spaceId);
      chmodSync(dir, 0o500);
      cleanups.unshift(() => {
        chmodSync(dir, 0o700);
      });
      const body = await refused(call(user, "space/restore", { backup: "latest", space: folder }));
      expect(body).toMatchObject({
        data: { reason: "backup_failed", cause_code: "STORAGE_CANT_OPEN" },
      });
      expect(readdirSync(spaces)).toEqual(["work"]);
      expect(service.spaces()).toEqual([
        expect.objectContaining({ state: "read_only", reason: "damaged" }),
      ]);
    },
    SLOW,
  );
});

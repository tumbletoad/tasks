// A migration that fails, and an open that runs past its bound, as the service serves them.
// Every migration attempt takes its own new barrier backup and verifies it, so the
// copies are bounded by acts: a failure is recorded in the space's machine-local settings, and the
// same build does not try the same state of the database again until something changed that could
// change the outcome (another build, another state, the person's retry). Services run in this
// process on temporary homes; fixture spaces only. "This build" here is the next build, one step
// on (workerWithSteps("next"), stand-in-steps.ts), and every space one the real build made.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { RpcSession } from "@ttasks/bridge/protocol";
import { createSpace, listBackups, StorageWorker, type Id } from "@ttasks/storage";
import { checkedDriver, digestSpace } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { writeCommits } from "../../storage/test/backup-helpers.ts";
import { FIXTURE_MACHINE } from "../../storage/test/fixture-requests.ts";
import {
  NEXT,
  NEXT_TEXT,
  NEXT_VERSION,
  SLOW_BARRIER_MS,
  type StepSet,
  THIS_BUILD_TEXT,
  THIS_BUILD_VERSION,
} from "../../storage/test/stand-in-steps.ts";
import { workerWithSteps } from "../../storage/test/worker-helpers.ts";
import { BUILD } from "../src/hub/build.ts";
import { startService, type RunningService, type StartOptions } from "../src/hub/service.ts";
import { readSpaceSettings, recordMigration, SPACES_FOLDER } from "../src/hub/space-settings.ts";
import { homeFolder, hostFacts, shownPath } from "../src/hub/paths.ts";
import { RETRY_MIGRATION } from "../src/hub/spaces.ts";
import {
  backupsOf,
  readLog,
  registerSpaces,
  removeRuntimeDir,
  serviceEnv,
  stateOf,
  tempRoot,
} from "./harness.ts";
import { classSession, errorOf, type CliClass } from "./ops-helpers.ts";

const LONG = 240_000;

/**
 * The open's bound in the tests whose barrier backup is slow: shorter than the slow barrier, so the
 * migration always runs past it, and long enough for the open's other steps on a loaded runner.
 */
const SLOW_OPEN_BOUND_MS = SLOW_BARRIER_MS - 500;
const running: RunningService[] = [];
const sessions: RpcSession[] = [];
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const s of sessions.splice(0)) s.close();
  for (const service of running.splice(0)) {
    await service.stop();
    removeRuntimeDir(service);
  }
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** The machine of every service here: the fixture writer's (writeCommits), so it may write. */
const MACHINE = FIXTURE_MACHINE.id;

/** What a recorded failure's words end with: when it is tried again, and how to try it now. */
const TRIED_AGAIN = `It is tried again after an update. To try the upgrade again now: ${RETRY_MIGRATION}.`;

/** A temporary root, a home whose machine.json names MACHINE, and a folder for spaces. */
function setUp(label: string): { home: string; spaces: string } {
  const { root, cleanup } = tempRoot(label);
  cleanups.push(cleanup);
  const home = join(root, "h");
  mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(stateOf(home), "machine.json"),
    JSON.stringify({
      machine_id: MACHINE,
      name: "fixture-machine",
      created_at: "2026-11-14T08:00:00.000Z",
    }),
    { mode: 0o600 },
  );
  const spaces = join(root, "spaces");
  mkdirSync(spaces);
  return { home, spaces };
}

/** A tree space as the build before made it, with this machine as its authority. */
async function treeSpace(folder: string) {
  return createSpace(await checkedDriver(), folder, {
    name: "Work",
    ownerLabel: "Mira Okafor",
    machineId: MACHINE,
  });
}

/** The storage workers of a build with the named steps, or of this build. */
const workers = (set: () => StepSet | undefined) => () => workerWithSteps(set() ?? "next");

/** A storage worker of this build. */
const thisBuild = (): Promise<StorageWorker> => workerWithSteps("next");

async function start(
  home: string,
  folder: string,
  spaceOptions: StartOptions["spaceOptions"] = {},
): Promise<RunningService> {
  registerSpaces(home, [folder]);
  const service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    say: () => undefined,
    maintenance: false,
    spaceOptions: { startWorker: thisBuild, ...spaceOptions },
  });
  running.push(service);
  await service.spacesSettled;
  return service;
}

async function stop(service: RunningService): Promise<void> {
  running.splice(running.indexOf(service), 1);
  await service.stop();
  removeRuntimeDir(service);
}

async function session(home: string, service: RunningService, cls: CliClass): Promise<RpcSession> {
  const s = await classSession(
    home,
    service.endpoint.path,
    cls,
    cls === "cli-agent" ? { CLAUDECODE: "1" } : {},
  );
  sessions.push(s);
  return s;
}

const call = (s: RpcSession, method: string, params: Record<string, unknown>) =>
  s.call(method, params, { timeoutMs: 120_000 }) as Promise<Record<string, unknown>>;

async function refused(promise: Promise<unknown>): Promise<ReturnType<typeof errorOf>> {
  let result: unknown;
  try {
    result = await promise;
  } catch (error) {
    return errorOf(error);
  }
  throw new Error(`expected a refusal, got ${JSON.stringify(result)}`);
}

const settingsFile = (home: string, id: Id<"sp">): string =>
  join(stateOf(home), SPACES_FOLDER, `${id}.json`);

const sha = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

/**
 * Everything an open could write for the space, by name with its bytes' SHA-256: the space
 * folder's files (the database, space.json, writer.json, writer.lock), the backups folder's, and
 * the space's settings file.
 */
function written(home: string, folder: string, id: Id<"sp">): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [prefix, dir] of [
    ["", folder],
    ["backups/", backupsOf(home, id)],
  ] as const) {
    for (const name of existsSync(dir) ? readdirSync(dir).sort() : []) {
      const path = join(dir, name);
      files[`${prefix}${name}`] = statSync(path).isFile() ? sha(path) : "folder";
    }
  }
  const settings = settingsFile(home, id);
  files["settings"] = existsSync(settings) ? sha(settings) : "none";
  return files;
}

/** The state of the space's database, read with this build's reader: what a record names. */
async function dbState(
  folder: string,
): Promise<{ revision: unknown; epoch: number; incarnation: string; lastSeq: number }> {
  const worker = await thisBuild();
  try {
    const { conn, info } = await worker.openSpaceReader(folder);
    await conn.close();
    return {
      revision: info.revision,
      epoch: info.authority.epoch,
      incarnation: info.authority.incarnation,
      lastSeq: info.lastSeq,
    };
  } finally {
    await worker.close();
  }
}

/** The space's barrier backups that are complete, oldest first. */
const barrierBackups = (
  home: string,
  space: { readonly folder: string; readonly space: { readonly spaceId: Id<"sp"> } },
): string[] =>
  listBackups(backupsOf(home, space.space.spaceId))
    .backups.filter((b) => b.state === "ok" && b.sidecar?.kind === "pre-migrate")
    .map((b) => b.name)
    .sort();

const events = (home: string, ev: string) => readLog(home).filter((e) => e["ev"] === ev);

/** The view of a space whose migration this open tried, and which failed (a failing next step). */
const failedNow = (id: Id<"sp">, backup: string) => ({
  entry: 0,
  state: "unavailable",
  reason: "migration_failed",
  code: "MIGRATION_FAILED",
  message:
    "This space waits for its upgrade: the upgrade failed (STORAGE_SQL) and was undone, so " +
    `nothing in it changed. The backup from just before it is ${backup}. ${TRIED_AGAIN}`,
  migration_backup: backup,
  id,
});

/** The view of a space whose migration failed before with this build on this state. */
const notTried = (id: Id<"sp">, backup: string) => ({
  entry: 0,
  state: "unavailable",
  reason: "migration_failed",
  code: "MIGRATION_FAILED",
  message:
    "This space waits for its upgrade: it failed with this version before (MIGRATION_FAILED), " +
    `so it was not tried again. The backup from just before it is ${backup}. ${TRIED_AGAIN}`,
  migration_backup: backup,
  id,
});

/** The settings' record of a failure of `build` on the space's state. */
const failure = (
  state: { epoch: number; incarnation: string; lastSeq: number },
  backup: string,
  build: { version: string; build: string } = BUILD,
) => ({
  build: { version: build.version, build: build.build },
  from: THIS_BUILD_VERSION,
  to: NEXT_VERSION,
  epoch: state.epoch,
  incarnation: state.incarnation,
  lastSeq: state.lastSeq,
  code: "MIGRATION_FAILED",
  backup,
});

describe("[A2.3.1.hub.failed-migration] a failed migration is not tried again by itself", () => {
  test(
    "ten opens of a space whose migration fails leave one barrier backup and one record, and the nine later opens write nothing",
    async () => {
      const { home, spaces } = setUp("ten");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const failing = { startWorker: workers(() => "midway") };
      const fixture = digestSpace(await checkedDriver(), space.folder);

      // Open 1: the migration is tried behind its own barrier backup, fails, and is recorded.
      let service = await start(home, space.folder, failing);
      const [backup = "?"] = barrierBackups(home, space);
      expect(barrierBackups(home, space)).toEqual([backup]);
      expect(service.spaces()).toEqual([failedNow(id, backup)]);
      expect(readSpaceSettings(stateOf(home), id).failedMigrations).toEqual([
        failure(await dbState(space.folder), backup),
      ]);
      // The record names the build, the revisions, the state and the backup: no path, no text.
      const record = readFileSync(settingsFile(home, id), "utf8");
      for (const text of [space.folder, spaces, "Work", "Mira"]) expect(record).not.toContain(text);
      await stop(service);
      const after = written(home, space.folder, id);

      // Opens 2 to 10, each a start of the service: not open, with what happened, nothing
      // opened for writing, backed up or written; the record survives each restart.
      for (let open = 2; open <= 10; open += 1) {
        service = await start(home, space.folder, failing);
        expect(service.spaces(), `open ${String(open)}`).toEqual([notTried(id, backup)]);
        await stop(service);
        expect(written(home, space.folder, id), `open ${String(open)}`).toEqual(after);
      }
      expect(barrierBackups(home, space)).toEqual([backup]);
      expect(digestSpace(await checkedDriver(), space.folder)).toBe(fixture);
      // One attempt, nine opens it held back, and the message never in the log.
      expect(events(home, "space.unavailable").map((e) => [e["code"], e["tried"]])).toEqual([
        ["MIGRATION_FAILED", true],
        ...Array.from({ length: 9 }, () => ["MIGRATION_FAILED", false]),
      ]);
      expect(events(home, "space.open")).toEqual([]);
      expect(JSON.stringify(readLog(home))).not.toContain("waits for its upgrade");
    },
    LONG,
  );

  test(
    "another build tries again behind a new barrier backup, and its record replaces the first build's",
    async () => {
      const { home, spaces } = setUp("build");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const state = await dbState(space.folder);
      const startWorker = workers(() => "midway");

      let service = await start(home, space.folder, { startWorker });
      const [first = "?"] = barrierBackups(home, space);
      await stop(service);

      // An update: another build tries the same state again, behind its own barrier backup.
      const update = { version: "0.0.0", build: "fixture-update" };
      service = await start(home, space.folder, { startWorker, build: update });
      const made = barrierBackups(home, space);
      expect(made).toHaveLength(2);
      const second = made.find((name) => name !== first) ?? "?";
      expect(service.spaces()).toEqual([failedNow(id, second)]);
      expect(readSpaceSettings(stateOf(home), id).failedMigrations).toEqual([
        failure(state, second, update),
      ]);
      await stop(service);

      // That build does not try it again either.
      const after = written(home, space.folder, id);
      service = await start(home, space.folder, { startWorker, build: update });
      expect(service.spaces()).toEqual([notTried(id, second)]);
      await stop(service);
      expect(written(home, space.folder, id)).toEqual(after);
    },
    LONG,
  );

  test(
    "another state of the database tries again: a restore in place, then another writer's commit",
    async () => {
      const { home, spaces } = setUp("state");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const startWorker = workers(() => "midway");

      let service = await start(home, space.folder, { startWorker });
      const [first = "?"] = barrierBackups(home, space);

      // A restore in place of the barrier backup: a new epoch and incarnation, the record forgotten,
      // and the open after it tries, behind its own barrier backup.
      const change = await service.spaceManager.restoreInPlace(
        0,
        join(backupsOf(home, id), `${first}.db.gz`),
      );
      const afterRestore = barrierBackups(home, space);
      expect(afterRestore).toHaveLength(2);
      const second = afterRestore.find((name) => name !== first) ?? "?";
      expect(service.spaces()).toEqual([failedNow(id, second)]);
      const restored = await dbState(space.folder);
      expect(restored).toMatchObject({ epoch: change.epoch, incarnation: change.incarnation });
      expect(readSpaceSettings(stateOf(home), id).failedMigrations).toEqual([
        failure(restored, second),
      ]);
      await stop(service);

      // Another writer (the build before's) commits while the service is stopped: a new last_seq.
      const lastSeq = await writeCommits(space.folder, 1, "x");
      expect(lastSeq).toBeGreaterThan(restored.lastSeq);
      service = await start(home, space.folder, { startWorker });
      const afterWrite = barrierBackups(home, space);
      expect(afterWrite).toHaveLength(3);
      const third = afterWrite.find((name) => name !== first && name !== second) ?? "?";
      expect(service.spaces()).toEqual([failedNow(id, third)]);
      // Each state that failed is remembered: two folders can hold one space.
      expect(readSpaceSettings(stateOf(home), id).failedMigrations).toEqual([
        failure(restored, second),
        failure({ ...restored, lastSeq }, third),
      ]);
    },
    LONG,
  );

  test(
    "the person's retry tries again behind a new barrier backup, any other caller is refused, and a successful retry migrates and forgets the record",
    async () => {
      const { home, spaces } = setUp("retry");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const state = await dbState(space.folder);
      let set: StepSet | undefined = "midway";
      const service = await start(home, space.folder, { startWorker: workers(() => set) });
      const [first = "?"] = barrierBackups(home, space);
      expect(service.spaces()).toEqual([failedNow(id, first)]);
      const user = await session(home, service, "cli-interactive");

      // Only the user asks for a retry: a script and an agent are refused, and nothing is written.
      const before = written(home, space.folder, id);
      for (const cls of ["cli-script", "cli-agent"] as const) {
        const other = await session(home, service, cls);
        const error = await refused(
          call(other, "space/open", { path: space.folder, retry_migration: true }),
        );
        expect(error.code, cls).toBe("forbidden");
      }
      expect(written(home, space.folder, id)).toEqual(before);
      expect(service.spaces()).toEqual([failedNow(id, first)]);

      // Opened again without the retry: not tried.
      await call(user, "space/close", { space: space.folder });
      const reopened = await call(user, "space/open", { path: space.folder });
      expect(reopened["space"]).toMatchObject({ state: "unavailable", code: "MIGRATION_FAILED" });
      expect(service.spaces()).toEqual([notTried(id, first)]);
      expect(barrierBackups(home, space)).toEqual([first]);

      // The retry: tried, behind a new barrier backup, and it fails again on the same state.
      await call(user, "space/open", { path: space.folder, retry_migration: true });
      const made = barrierBackups(home, space);
      expect(made).toHaveLength(2);
      const second = made.find((name) => name !== first) ?? "?";
      expect(service.spaces()).toEqual([failedNow(id, second)]);
      expect(readSpaceSettings(stateOf(home), id).failedMigrations).toEqual([
        failure(state, second),
      ]);

      // A fixed build of the same identity is not tried by itself; the retry migrates the space.
      set = undefined;
      await call(user, "space/close", { space: space.folder });
      await call(user, "space/open", { path: space.folder });
      expect(service.spaces()).toEqual([notTried(id, second)]);
      expect(barrierBackups(home, space)).toHaveLength(2);
      const migrated = await call(user, "space/open", {
        path: space.folder,
        retry_migration: true,
      });
      expect(migrated["space"]).toMatchObject({ state: "open", id });
      expect(service.spaces()).toEqual([{ entry: 0, state: "open", id }]);
      expect(barrierBackups(home, space)).toHaveLength(3);
      expect(readSpaceSettings(stateOf(home), id).failedMigrations).toBeUndefined();
      expect(readFileSync(settingsFile(home, id), "utf8")).not.toContain("failed_migrations");
      const added = await call(user, "op/call", {
        op: "task.add",
        input: { tasks: [{ title: "Fixture task" }], request_id: "fixture-retry-request-000001" },
        space: id,
      });
      expect(added).toHaveProperty("tasks");
      expect(events(home, "space.migrated")).toHaveLength(1);
    },
    LONG,
  );

  test(
    "a damaged or unreadable record is no record: the open tries, behind a new barrier backup",
    async () => {
      const { home, spaces } = setUp("damaged");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const startWorker = workers(() => "midway");
      const file = settingsFile(home, id);
      let service = await start(home, space.folder, { startWorker });
      await stop(service);
      const good = JSON.parse(readFileSync(file, "utf8")) as { failed_migrations: object[] };
      const entry = good.failed_migrations[0] ?? {};

      const damages: [string, () => void][] = [
        [
          "not JSON",
          () => {
            writeFileSync(file, "{ not json");
          },
        ],
        [
          "an entry with a field that does not read back",
          () => {
            writeFileSync(
              file,
              JSON.stringify({ ...good, failed_migrations: [{ ...entry, last_seq: "1" }] }),
            );
          },
        ],
        [
          "an entry without its build",
          () => {
            writeFileSync(
              file,
              JSON.stringify({ ...good, failed_migrations: [{ ...entry, build: undefined }] }),
            );
          },
        ],
        [
          "an unreadable file (a folder in its place), which the failure cannot be written to",
          () => {
            rmSync(file);
            mkdirSync(file);
          },
        ],
      ];
      let count = 1;
      for (const [what, damage] of damages) {
        damage();
        service = await start(home, space.folder, { startWorker });
        count += 1;
        expect(barrierBackups(home, space), what).toHaveLength(count);
        expect(service.spaces()[0], what).toMatchObject({
          state: "unavailable",
          reason: "migration_failed",
          code: "MIGRATION_FAILED",
        });
        await stop(service);
      }
      // A failure that could not be recorded is tried again at the next open, and its words do
      // not promise otherwise.
      service = await start(home, space.folder, { startWorker });
      expect(barrierBackups(home, space)).toHaveLength(count + 1);
      expect(service.spaces()[0]?.message).not.toContain("It is tried again after an update");
    },
    LONG,
  );
});

/** A storage worker, started before the service, whose close the test can wait for. */
async function watched(
  set: StepSet,
): Promise<{ worker: StorageWorker; closed: () => Promise<void> | undefined }> {
  const worker = await workerWithSteps(set);
  let closing: Promise<void> | undefined;
  const close = worker.close.bind(worker);
  worker.close = () => (closing ??= close());
  cleanups.push(() => worker.close().catch(() => undefined));
  return { worker, closed: () => closing };
}

/**
 * The workers in order, then plain ones started when asked for. A plain worker is never started
 * ahead of the service: on Windows, a storage worker that a test started before `startService`
 * beside the slow one made the test process crash (STATUS_HEAP_CORRUPTION or a fast fail) in about
 * one run in five, whether or not the hub used it, while the same flows with every other worker
 * started by the hub did not. The cause is not known yet.
 */
const inOrder = (ready: StorageWorker[]) => () => Promise.resolve(ready.shift() ?? thisBuild());

describe("[A2.3.1.hub.migration-timeout] a migration that runs past the open's bound", () => {
  test(
    "a migration that succeeds after the bound passed is waited for: the space opens for writing, migrated, without a restart",
    async () => {
      const { home, spaces } = setUp("slowok");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const before = await dbState(space.folder);
      // Its barrier backup takes longer than the open's bound, as a large space's does.
      const slow = await watched("slow-real");
      const service = await start(home, space.folder, {
        startWorker: inOrder([slow.worker]),
        openTimeoutMs: SLOW_OPEN_BOUND_MS,
        closeTimeoutMs: 30_000,
      });
      // The open waited for its own worker's migration: nothing was stopped or tried again.
      expect(slow.closed()).toBeUndefined();
      expect(service.spaces()).toEqual([{ entry: 0, state: "open", id }]);
      expect(events(home, "space.migrating")).toEqual([expect.objectContaining({ entry: 0 })]);
      expect(events(home, "space.open")).toEqual([
        expect.objectContaining({ entry: 0, space: id, migrated: true }),
      ]);
      const [backup] = barrierBackups(home, space);
      expect(barrierBackups(home, space)).toHaveLength(1);
      // What the space list and doctor tell the person: the revisions, and the backup from before.
      // Outside the TTasks home, never in the space's own folder any more.
      expect(readSpaceSettings(stateOf(home), id).lastMigration).toMatchObject({
        from: THIS_BUILD_TEXT,
        to: NEXT_TEXT,
        backup,
        backup_folder: backupsOf(home, id),
      });
      expect(existsSync(join(space.folder, "backups"))).toBe(false);
      const user = await session(home, service, "cli-interactive");
      const added = await call(user, "op/call", {
        op: "task.add",
        input: { tasks: [{ title: "Fixture task" }], request_id: "fixture-slow-request-0000001" },
        space: id,
      });
      expect(added).toHaveProperty("tasks");
      const listed = (await call(user, "space/list", {}))["spaces"] as Record<string, unknown>[];
      expect(listed[0]?.["migrated"]).toMatchObject({
        from: THIS_BUILD_TEXT,
        to: NEXT_TEXT,
        backup,
        backup_folder: backupsOf(home, id),
      });
      // A month later the backup from before is still there, and still named: retention keeps it.
      recordMigration(
        stateOf(home),
        id,
        {
          from: THIS_BUILD_VERSION,
          to: NEXT_VERSION,
          ...(backup === undefined ? {} : { backup }),
          backupFolder: backupsOf(home, id),
        },
        new Date(Date.now() - 31 * 86_400_000),
      );
      const later = (await call(user, "space/list", {}))["spaces"] as Record<string, unknown>[];
      expect(later[0]?.["migrated"]).toMatchObject({
        from: THIS_BUILD_TEXT,
        to: NEXT_TEXT,
        backup,
        backup_listed: true,
      });
      // Where it is no longer whole, the list still names it, as no longer there: its data file
      // alone does not restore.
      rmSync(join(backupsOf(home, id), `${backup ?? ""}.json`));
      const gone = (await call(user, "space/list", {}))["spaces"] as Record<string, unknown>[];
      expect(gone[0]?.["migrated"]).toMatchObject({ backup, backup_listed: false });
      await stop(service);
      const after = await dbState(space.folder);
      expect(after.revision).toEqual(NEXT);
      // The fixture's commit, then the migration's, this machine's registration, the effort levels
      // the open stored and the task's.
      expect(after.lastSeq).toBe(before.lastSeq + 4);
    },
    LONG,
  );

  test(
    "a migration that fails after the bound passed is a failed migration like any other: the space stays unchanged and unopened, and the failure is recorded",
    async () => {
      const { home, spaces } = setUp("slowfail");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const fixture = digestSpace(await checkedDriver(), space.folder);
      const state = await dbState(space.folder);
      const slow = await watched("slow-failing");
      const service = await start(home, space.folder, {
        startWorker: inOrder([slow.worker]),
        openTimeoutMs: SLOW_OPEN_BOUND_MS,
        closeTimeoutMs: 30_000,
      });
      const [backup = "?"] = barrierBackups(home, space);
      expect(service.spaces()).toEqual([failedNow(id, backup)]);
      expect(readSpaceSettings(stateOf(home), id).failedMigrations).toEqual([
        failure(state, backup),
      ]);
      await stop(service);
      expect(digestSpace(await checkedDriver(), space.folder)).toBe(fixture);
    },
    LONG,
  );
});

/** The titles a search through the request path finds, best first. */
async function titlesFound(
  s: RpcSession,
  space: Id<"sp">,
  q: string,
  scope: "active" | "all" = "active",
): Promise<string[]> {
  const result = await call(s, "op/call", {
    op: "task.search",
    input: { q, scope, limit: 50 },
    space,
  });
  return (result["rows"] as { title: string }[]).map((row) => row.title);
}

/** A tree space the real build made, with two tasks titled `Task early1` and `Task early2`. */
async function earlySpace(folder: string) {
  const created = await treeSpace(folder);
  await writeCommits(created.folder, 3, "early");
  return created;
}

/** A path as the service shows it: the home as `~`. */
const shown = (path: string): string =>
  shownPath(process.platform, homeFolder(hostFacts(process.env, process.platform)), path);

/**
 * The view of a space whose upgrade waits for its backups folder `folder`: nothing recorded, no
 * backup.
 */
const awayNow = (id: Id<"sp">, folder: string) => ({
  entry: 0,
  state: "unavailable",
  reason: "migration_failed",
  code: "BACKUP_FAILED",
  message:
    `This space waits for its upgrade, which makes a backup first, and its backups folder (${shown(folder)}) is ` +
    "missing. Reconnect the drive it is on. To try the upgrade again now: " +
    `${RETRY_MIGRATION}.`,
  id,
});

describe("[A1.5.backup.folder-away] an upgrade whose backups folder set for the space is not there", () => {
  test(
    "leaves the space unopened at its revision with no backup anywhere, and a plain open migrates it once the folder is back",
    async () => {
      const { home, spaces } = setUp("away-upgrade");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const fixture = digestSpace(await checkedDriver(), space.folder);
      // The drive the folder is on is not connected; the path's parent can be written.
      const drive = join(spaces, "drive");
      mkdirSync(join(stateOf(home), SPACES_FOLDER), { recursive: true, mode: 0o700 });
      writeFileSync(
        join(stateOf(home), SPACES_FOLDER, `${id}.json`),
        JSON.stringify({ format: 1, backup: { dir: join(drive, "backups") } }),
        { mode: 0o600 },
      );
      const service = await start(home, space.folder);
      expect(service.spaces()).toEqual([awayNow(id, join(drive, "backups"))]);
      expect(readSpaceSettings(stateOf(home), id).failedMigrations).toBeUndefined();
      expect(existsSync(drive)).toBe(false);
      expect(existsSync(join(space.folder, "backups"))).toBe(false);
      expect(digestSpace(await checkedDriver(), space.folder)).toBe(fixture);

      // Connected again: a plain open migrates, behind a backup in that folder.
      mkdirSync(join(drive, "backups"), { recursive: true });
      const user = await session(home, service, "cli-interactive");
      await call(user, "space/open", { path: space.folder });
      expect(service.spaces()).toEqual([{ entry: 0, state: "open", id }]);
      const barriers = listBackups(join(drive, "backups")).backups.filter(
        (b) => b.state === "ok" && b.sidecar?.kind === "pre-migrate",
      );
      expect(barriers).toHaveLength(1);
      expect(existsSync(join(space.folder, "backups"))).toBe(false);
    },
    LONG,
  );
});

describe("[A1.5.backup.outside-home] an upgrade whose backups folder beside the home cannot be made", () => {
  test(
    "leaves the space unopened at its revision, with no backup in the space's own folder",
    async () => {
      const { home, spaces } = setUp("unmade-upgrade");
      const space = await treeSpace(join(spaces, "work"));
      const id = space.space.spaceId;
      // A file where the folder beside the home goes.
      writeFileSync(`${home}-backups`, "not a folder");
      const service = await start(home, space.folder);
      // The known limit: a file in place of the folder gets the words for a missing one.
      expect(service.spaces()).toEqual([awayNow(id, join(`${home}-backups`, id))]);
      expect(existsSync(join(space.folder, "backups"))).toBe(false);
    },
    LONG,
  );
});

describe("[A2.3.1.hub.search-after-migration] word search on a migrated space, a new one, and one whose update failed", () => {
  test(
    "a tree space migrates on open and answers words, and the index follows adds, edits, notes and completion through the request path",
    async () => {
      const { home, spaces } = setUp("search-migrated");
      const space = await earlySpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const service = await start(home, space.folder);
      expect(service.spaces()).toEqual([{ entry: 0, state: "open", id }]);
      expect(await dbState(space.folder)).toMatchObject({ revision: NEXT });
      const user = await session(home, service, "cli-interactive");

      // What the space held before its migration is found by its words.
      expect(await titlesFound(user, id, "early2")).toEqual(["Task early2"]);

      let requests = 0;
      const write = async (op: string, input: Record<string, unknown>) =>
        call(user, "op/call", {
          op,
          input: { ...input, request_id: `fixture-search-request-${String((requests += 1))}` },
          space: id,
        });
      const asOf = async () =>
        (await call(user, "op/call", { op: "space.status", input: {}, space: id }))["as_of"];

      const added = await write("task.add", { tasks: [{ title: "Quokka fence repair" }] });
      const ref = (added["tasks"] as { ref: string }[])[0]?.ref ?? "";
      expect(await titlesFound(user, id, "quokka")).toEqual(["Quokka fence repair"]);
      expect(await titlesFound(user, id, "fence")).toEqual(["Quokka fence repair"]);

      // A new title replaces the old words.
      await write("task.update", {
        task: ref,
        set: { title: "Wombat fence repair" },
        base: await asOf(),
      });
      expect(await titlesFound(user, id, "quokka")).toEqual([]);
      expect(await titlesFound(user, id, "wombat")).toEqual(["Wombat fence repair"]);

      // A note's words find its task.
      await write("entry.add", { task: ref, kind: "note", text: "Ask about the zebrafish pond." });
      expect(await titlesFound(user, id, "zebrafish")).toEqual(["Wombat fence repair"]);

      // A finished task leaves the active scope and stays in all.
      await write("task.finish", { task: ref, status: "done", base: await asOf() });
      expect(await titlesFound(user, id, "wombat")).toEqual([]);
      expect(await titlesFound(user, id, "wombat", "all")).toEqual(["Wombat fence repair"]);
    },
    LONG,
  );

  test(
    "a space this build creates answers words from its first task",
    async () => {
      const { home, spaces } = setUp("search-new");
      const created = await treeSpace(join(spaces, "work"));
      const id = created.space.spaceId;
      const service = await start(home, created.folder, {
        startWorker: () => StorageWorker.start({ driver: "node:sqlite" }),
      });
      const user = await session(home, service, "cli-interactive");
      await call(user, "op/call", {
        op: "task.add",
        input: {
          tasks: [{ title: "Order the platypus feed" }],
          request_id: "fixture-search-new-request-1",
        },
        space: id,
      });
      expect(await titlesFound(user, id, "platypus")).toEqual(["Order the platypus feed"]);
    },
    LONG,
  );

  test(
    "a space whose update failed answers no search: one refusal says it waits for its upgrade",
    async () => {
      const { home, spaces } = setUp("search-failed");
      const space = await earlySpace(join(spaces, "work"));
      const id = space.space.spaceId;
      const service = await start(home, space.folder, { startWorker: workers(() => "midway") });
      expect(service.spaces()[0]).toMatchObject({
        state: "unavailable",
        reason: "migration_failed",
        code: "MIGRATION_FAILED",
      });
      for (const cls of ["cli-interactive", "cli-agent"] as const) {
        const caller = await session(home, service, cls);
        const error = await refused(titlesFound(caller, id, "early1"));
        expect(error.code, cls).toBe("space_unavailable");
        expect(error.data, cls).toMatchObject({ reason: "not_served", state: "migration_failed" });
        expect(error.hint, cls).toContain("This space waits for its upgrade");
      }
    },
    LONG,
  );
});

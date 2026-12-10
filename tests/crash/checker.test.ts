// The crash harness's checker must be able to fail: each guarantee it checks is broken on purpose
// in a real space written through the write path, and the checker must name it. A checker that
// passes everything would make every clean crash run worthless. Fixture data only, in temporary
// folders.
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  backupSpaceWith,
  makeDurableFolder,
  type BackupRecord,
} from "../../packages/storage/src/backup/backup.ts";
import { newId, osRandom, type Id } from "../../packages/storage/src/ids.ts";
import { claimSpace } from "../../packages/storage/src/restore/claim.ts";
import { swapIntoPlace, swapNames } from "../../packages/storage/src/restore/folders.ts";
import { restoreInPlaceWith } from "../../packages/storage/src/restore/restore.ts";
import { inFolder, unpackBackup } from "../../packages/storage/src/restore/unpack.ts";
import { DATABASE_FILE, manifestFor, writeManifest } from "../../packages/storage/src/manifest.ts";
import { openWriter } from "../../packages/storage/src/open.ts";
import { createSpace, openSpace, SOURCE_APP_VERSION } from "../../packages/storage/src/space.ts";
import type { CheckedDriver } from "../../packages/storage/src/startup-check.ts";
import { formatAsOf } from "../../packages/storage/src/write/request.ts";
import { TreeSpaceWriter } from "../../packages/storage/src/tree/space-writer.ts";
import { FIXTURE_MACHINE } from "../../packages/storage/test/fixture-requests.ts";
import { checkedDriver } from "../../packages/storage/test/space-helpers.ts";
import { checkFolders, checkSpace } from "./checker.ts";
import { Ledger, type Violation } from "./ledger.ts";
import type { Command } from "./protocol.ts";

/** A log entry on a task as the service sends one: the tree's note command. */
const logOn = (task: string, body: string): Command => ({
  command: "note.add",
  input: { task, body, kind: "progress" },
});

/** One draft as the service sends a task's creation: its create, its log and each source a slot. */
const draft = (
  fields: Record<string, unknown>,
  log?: string,
  sources: Record<string, unknown>[] = [],
): Command => ({
  command: "tasks.draft",
  input: {
    groups: [],
    drafts: [{ draft: fields, ...(log === undefined ? {} : { log }), sources }],
    folders: [],
  },
});
import { backupsBeside, reduce, type Acked, type BackupFacts } from "./protocol.ts";
import {
  NEXT,
  NEXT_VERSION,
  THIS_BUILD_VERSION,
} from "../../packages/storage/test/stand-in-steps.ts";
import { HARNESS_STEPS } from "./steps.ts";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Built {
  checked: CheckedDriver;
  ledger: Ledger;
  folder: string;
  /** The task the requests created first. */
  task: Id<"t">;
}

/**
 * A space at this build's revision with a history the ledger acknowledged: creates (one with a note
 * and a source in the same request), an agent actor's registration and its first request, patches,
 * a request decided twice-in-one, a note, a log entry, a conflict and a rejection.
 */
async function build(): Promise<Built> {
  const dir = mkdtempSync(join(tmpdir(), "ttasks-crash-checker-"));
  made.push(dir);
  mkdirSync(join(dir, "s1"));
  const checked = await checkedDriver();
  // At this build's revision, as the harness creates its spaces (steps.ts).
  const created = createSpace(checked, join(dir, "s1", "space"), {
    name: "Crash",
    ownerLabel: "Crash owner",
    machineId: FIXTURE_MACHINE.id,
    refPrefix: "CR",
  });
  makeDurableFolder(backupsBeside(created.folder));
  const { authority } = created.space;
  const ledger = new Ledger(created.folder, created.space.spaceId, created.actors.human);
  ledger.incarnation = authority.incarnation;
  ledger.epoch = authority.epoch;
  ledger.epochs.add(authority.epoch);
  ledger.revision = THIS_BUILD_VERSION;
  const { conn } = openSpace(checked, created.folder, { role: "writer" });
  const writer = new TreeSpaceWriter(conn, FIXTURE_MACHINE);
  writer.registerMachine();
  /** The space's as_of now. */
  const asOf = () => {
    const row = conn
      .prepare("SELECT authority_epoch AS e, authority_incarnation AS i, last_seq AS s FROM space")
      .get<{ e: number; i: Id<"ai">; s: number }>();
    return { epoch: row?.e ?? 0, incarnation: row?.i ?? ("" as Id<"ai">), seq: row?.s ?? 0 };
  };
  const task = newId("t");
  const other = newId("t");
  let n = 0;
  const send = (
    sent: Command[] | Command,
    base?: string,
    agent?: { label: string; id: Id<"ac"> },
  ): Acked => {
    const commands = Array.isArray(sent) ? sent : [sent];
    n += 1;
    const request_id = `checker-request-${String(n).padStart(4, "0")}`;
    const scope_id = agent === undefined ? "cli:crash-1" : "cli:crash-9";
    // Planned as the harness plans: the checker compares each commit with its request.
    const key = `${scope_id} ${request_id}`;
    ledger.requests.set(key, {
      key,
      request_id,
      scope_id,
      base: base === undefined ? "none" : "fresh",
      commands,
      ...(agent === undefined ? {} : { agent: agent.label }),
    });
    const result = reduce(
      writer.submit({
        space_id: created.space.spaceId,
        request_id,
        actor: {
          scope_id,
          principal_id: agent?.id ?? created.actors.human,
          actor_kind: agent === undefined ? "human" : "agent",
          machine_id: FIXTURE_MACHINE.id,
          origin: "cli",
        },
        commands,
        ...(base === undefined ? {} : { base }),
      }),
    );
    ledger.take({ t: "ack", key, result });
    return result;
  };
  const first = send(
    draft({ id: task, title: "Crash task 1" }, "Log first", [
      { kind: "ticket", title: "Source 1", key: "crash:k1" },
    ]),
  );
  send(draft({ id: other, title: "Crash task 2" }));
  // An agent actor joins on its first act (actor.register, a system commit), then writes.
  const script = { label: "script", id: writer.actor("agent", "script") };
  send(draft({ id: newId("t"), title: "Crash task 3" }), undefined, script);
  send(logOn(other, "Log 0"), undefined, script);
  const stale = first.as_of;
  const latest = send(
    { command: "task.patch", input: { task, set: { brief: "Summary 1" } } },
    stale,
  );
  send(
    [
      { command: "task.patch", input: { task: other, set: { brief: "First" } } },
      { command: "task.patch", input: { task: other, set: { brief: "Second" } } },
    ],
    latest.as_of,
  );
  send(logOn(other, "Log 1"));
  send({ command: "task.patch", input: { task, set: { brief: "Late" } } }, stale);
  send({ command: "task.complete", input: { task: newId("t") } });
  // A no-op: the task already holds this brief.
  send({ command: "task.patch", input: { task, set: { brief: "Summary 1" } } }, latest.as_of);
  send({ command: "task.complete", input: { task: other } }, formatAsOf(asOf()));
  const space = asOf();
  conn.close();
  ledger.base = formatAsOf(space);
  return { checked, ledger, folder: created.folder, task };
}

/** Runs SQL on the space's database with a raw writer, around the write path. */
function damage(built: Built, sql: string): void {
  const conn = openWriter(built.checked, join(built.folder, DATABASE_FILE));
  try {
    conn.exec(sql);
  } finally {
    conn.close();
  }
}

async function check(built: Built): Promise<Violation[]> {
  return [
    ...checkFolders(built.ledger),
    ...(await checkSpace(built.checked, built.ledger, new Set())).violations,
  ];
}

const names = (violations: readonly Violation[]): string[] => [
  ...new Set(violations.map((v) => v.invariant)),
];

/** What the child reports of a completed backup. */
const facts = (record: BackupRecord): BackupFacts => ({
  name: record.name,
  seq: record.sidecar.seq,
  incarnation: record.sidecar.incarnation,
  userVersion: record.sidecar.user_version,
});

const NEWEST = "(SELECT max(seq) FROM commits)";
/** The commit of an agent actor's registration. */
const REGISTER = "json_extract(ops, '$[0].command') = 'actor.register'";

// A test builds one to three spaces (about 40 ms each on a developer's machine) and some take
// backups. 60 s leaves room for a CI runner seen 60 times slower than that, and a stall on it.
describe(
  "[A1.5.crash.checker] the crash harness's checker names each broken guarantee",
  { timeout: 60_000 },
  () => {
    test("a space written through the write path passes, and the statuses the history needs are there", async () => {
      const built = await build();
      const statuses = [...built.ledger.expected.values()].map((a) => a.status);
      expect(new Set(statuses)).toEqual(new Set(["applied", "unchanged", "conflict", "rejected"]));
      const result = await checkSpace(built.checked, built.ledger, new Set());
      expect(result.violations).toEqual([]);
      expect(result.observed?.space.lastSeq).toBeGreaterThan(4);
    });

    test("a lost commit: an acknowledged commit, its changes and its receipt gone", async () => {
      const built = await build();
      damage(
        built,
        `DELETE FROM changes WHERE seq = ${NEWEST}; DELETE FROM receipts WHERE seq = ${NEWEST};
       DELETE FROM commits WHERE seq = ${NEWEST}; UPDATE space SET last_seq = last_seq - 1`,
      );
      expect(names(await check(built))).toContain("acked-present");
    });

    test("a commit without its receipt, and a receipt without its commit", async () => {
      const built = await build();
      damage(built, `DELETE FROM receipts WHERE seq = ${NEWEST}`);
      expect(names(await check(built))).toContain("receipt-per-commit");
      const other = await build();
      damage(
        other,
        "UPDATE receipts SET seq = 999 WHERE status = 'applied' AND seq = " +
          "(SELECT min(seq) FROM receipts WHERE status = 'applied')",
      );
      expect(names(await check(other))).toContain("receipt-per-commit");
      const third = await build();
      damage(third, "UPDATE receipts SET scope_id = 'system' WHERE status = 'conflict'");
      expect(names(await check(third))).toContain("receipt-per-commit");
    });

    test("half a request: one of the rows a request created is missing its create change", async () => {
      const built = await build();
      damage(built, "DELETE FROM changes WHERE entity = 'notes'");
      expect(names(await check(built))).toEqual(
        expect.arrayContaining(["request-whole", "history"]),
      );
      const ops = await build();
      damage(
        ops,
        "UPDATE commits SET ops = json_remove(ops, '$[2]') WHERE json_array_length(ops) = 3",
      );
      expect(names(await check(ops))).toContain("request-whole");
    });

    test("history: fv off its latest change, two rows for one field in one commit, a broken chain", async () => {
      const built = await build();
      damage(built, `UPDATE nodes SET fv = json_set(fv, '$.brief', 1) WHERE id = '${built.task}'`);
      expect(names(await check(built))).toContain("history");
      const doubled = await build();
      damage(
        doubled,
        "INSERT INTO changes SELECT seq, n + 100, entity, entity_id, node_id, action, field, " +
          "before, after, before_ver, before_prov, after_prov, op FROM changes WHERE field = 'brief' LIMIT 1",
      );
      expect(names(await check(doubled))).toContain("history");
      const value = await build();
      damage(
        value,
        `UPDATE nodes SET brief = 'Changed around the write path' WHERE id = '${value.task}'`,
      );
      expect(names(await check(value))).toContain("history");
    });

    test("a commit that does not hold a value its request set: a two-field patch that kept the priority and lost the brief", async () => {
      const built = await build();
      const { conn } = openSpace(built.checked, built.folder, { role: "writer" });
      const writer = new TreeSpaceWriter(conn, FIXTURE_MACHINE);
      const request_id = "checker-request-0200";
      const key = `cli:crash-1 ${request_id}`;
      // What the harness planned, and what reached the space: the brief is gone from it.
      built.ledger.requests.set(key, {
        key,
        request_id,
        scope_id: "cli:crash-1",
        base: "none",
        commands: [
          {
            command: "task.patch",
            input: { task: built.task, set: { priority: 1, brief: "Kept?" } },
          },
        ],
      });
      const result = writer.submit({
        space_id: built.ledger.spaceId,
        request_id,
        actor: {
          scope_id: "cli:crash-1",
          principal_id: built.ledger.owner as Id<"ac">,
          actor_kind: "human",
          machine_id: FIXTURE_MACHINE.id,
          origin: "cli",
        },
        base: built.ledger.base,
        commands: [{ command: "task.patch", input: { task: built.task, set: { priority: 1 } } }],
      });
      conn.close();
      expect(result.status).toBe("applied");
      built.ledger.take({ t: "ack", key, result: reduce(result) });
      const found = await check(built);
      expect(names(found)).toEqual(["request-whole"]);
      expect(found.map((v) => v.detail).join()).toContain("does not hold the brief");
    });

    test("a migration that reached its backup keeps that backup whole, its sidecar too, after any kill", async () => {
      const built = await build();
      const barrier = await backupSpaceWith(
        built.checked,
        built.folder,
        { kind: "pre-migrate", backupDir: backupsBeside(built.folder) },
        { steps: HARNESS_STEPS },
      );
      // A kill at a point of the migration: its backup was published before it.
      built.ledger.take({ t: "at", where: "migrate", point: "step-applied", nth: 1 });
      expect(names(await check(built))).toEqual([]);
      unlinkSync(barrier.sidecarFile);
      expect(names(await check(built))).toEqual(["backup-complete-or-absent"]);
    });

    test("a migration half done: the step's revision without its table, or its table without its revision", async () => {
      // What a migration cut short would leave: the next revision without its table, or its table
      // at this build's revision. The build's chain has no revision between the two.
      const bare = await build();
      damage(
        bare,
        `UPDATE space SET format_minor = ${String(NEXT.minor)}; PRAGMA user_version = ${String(NEXT_VERSION)}`,
      );
      expect(names(await check(bare))).toContain("migration-atomic");
      const table = await build();
      damage(table, "CREATE TABLE test_labels (id TEXT PRIMARY KEY) STRICT");
      expect(names(await check(table))).toContain("migration-atomic");
    });

    test("counters going back: last_seq below its high water, next_ref at a used reference, an ordinal gap", async () => {
      const built = await build();
      const { incarnation } = built.ledger;
      built.ledger.highWater.set(incarnation, { seq: 1_000, nextRef: 1 });
      expect(names(await check(built))).toContain("counters-monotonic");
      const ref = await build();
      damage(ref, "UPDATE space SET next_ref = 1");
      expect(names(await check(ref))).toContain("counters-monotonic");
      const ordinal = await build();
      damage(
        ordinal,
        "UPDATE notes SET ordinal = ordinal + 100 WHERE rowid = (SELECT max(rowid) FROM notes)",
      );
      expect(names(await check(ordinal))).toContain("counters-monotonic");
    });

    test("an incarnation that changed without a restore, or in the history without a claim", async () => {
      // A claim the harness never asked for: a whole, valid new incarnation.
      const built = await build();
      const conn = openWriter(built.checked, join(built.folder, DATABASE_FILE));
      try {
        claimSpace(conn, {
          kind: "restore_claim",
          machineId: FIXTURE_MACHINE.id,
          now: Date.now(),
          random: osRandom,
        });
      } finally {
        conn.close();
      }
      expect(names(await check(built))).toEqual(["incarnation"]);
      const history = await build();
      damage(history, `UPDATE commits SET incarnation = '${newId("ai")}' WHERE seq = 3`);
      expect(names(await check(history))).toContain("incarnation");
    });

    test("a backup that is incomplete, does not verify, or went missing", async () => {
      for (const harm of ["data", "bytes", "both"] as const) {
        const built = await build();
        const record = await backupSpaceWith(
          built.checked,
          built.folder,
          {
            kind: "manual",
            backupDir: backupsBeside(built.folder),
          },
          { steps: HARNESS_STEPS },
        );
        built.ledger.take({ t: "backup-start", n: 1 });
        built.ledger.take({
          t: "backup-done",
          n: 1,
          backup: {
            name: record.name,
            seq: record.sidecar.seq,
            incarnation: record.sidecar.incarnation,
            userVersion: record.sidecar.user_version,
          },
        });
        if (harm === "data") unlinkSync(record.file);
        if (harm === "bytes")
          writeFileSync(record.file, Buffer.alloc(record.sidecar.compressed_size, 7));
        if (harm === "both") {
          unlinkSync(record.file);
          unlinkSync(record.sidecarFile);
        }
        expect(names(await check(built)), harm).toContain("backup-complete-or-absent");
      }
    });

    test("a folder a restore in place replaced that is gone", async () => {
      const built = await build();
      built.ledger.replaced.push({ incarnation: newId("ai"), expected: new Map() });
      expect(names(await check(built))).toContain("old-folder-kept");
    });

    test("a space folder that is gone, with no swap in progress", async () => {
      const built = await build();
      renameSync(built.folder, `${built.folder}-moved`);
      expect(names(checkFolders(built.ledger))).toEqual(["space-present"]);
    });

    test("a retry decided again, and a replay that differs from the first answer", async () => {
      const built = await build();
      const [key, acked] = [...built.ledger.expected.entries()][0] ?? [];
      if (key === undefined || acked === undefined) throw new Error("the history is empty");
      expect(
        names(built.ledger.take({ t: "ack", key, result: { ...acked, replayed: false } })),
      ).toEqual(["retry-applies-once"]);
      expect(
        names(
          built.ledger.take({
            t: "ack",
            key,
            result: { ...acked, replayed: true, seq: acked.seq + 1 },
          }),
        ),
      ).toEqual(["retry-replays-identically"]);
      expect(built.ledger.take({ t: "ack", key, result: { ...acked, replayed: true } })).toEqual(
        [],
      );
      // A replay of a conflict that lost what the receipt keeps of it: its conflicting fields.
      const [conflictKey, conflict] =
        [...built.ledger.expected.entries()].find(([, a]) => a.status === "conflict") ?? [];
      if (conflictKey === undefined || conflict === undefined) throw new Error("no conflict");
      expect(conflict.conflicts.length).toBeGreaterThan(0);
      expect(
        names(
          built.ledger.take({
            t: "ack",
            key: conflictKey,
            result: { ...conflict, replayed: true, conflicts: [] },
          }),
        ),
      ).toEqual(["retry-replays-identically"]);
    });

    test("a decision a kill cut off after COMMIT must stay, one cut off before COMMIT must not", async () => {
      // After COMMIT: the seam's decision is held like an acknowledged one, and retried. Here it
      // is a conflict whose receipt the space does not have, as if it had been written outside
      // the request's transaction and lost with the kill.
      const built = await build();
      const conflict = [...built.ledger.expected.values()].find((a) => a.status === "conflict");
      if (conflict === undefined) throw new Error("no conflict");
      const lost = "cli:crash-2 checker-lost-0001";
      built.ledger.requests.set(lost, {
        key: lost,
        request_id: "checker-lost-0001",
        scope_id: "cli:crash-2",
        base: "none",
        commands: [],
      });
      expect(
        built.ledger.take({
          t: "at",
          where: "write",
          point: "after-commit",
          nth: 1,
          decided: { key: lost, result: conflict },
        }),
      ).toEqual([]);
      expect(built.ledger.inflight.has(lost)).toBe(true);
      expect(names(await check(built))).toEqual(["acked-present"]);
      // Before COMMIT: the decision rolled back, so its receipt must be gone.
      const early = await build();
      const [earlyKey, earlyAcked] = [...early.ledger.expected.entries()][0] ?? [];
      if (earlyKey === undefined || earlyAcked === undefined)
        throw new Error("the history is empty");
      early.ledger.take({
        t: "at",
        where: "write",
        point: "before-commit",
        nth: 1,
        decided: { key: earlyKey, result: earlyAcked },
      });
      expect(names(await check(early))).toContain("rolled-back");
      // A replay at before-commit decided nothing new: nothing to roll back.
      const replay = await build();
      const [replayKey, replayAcked] = [...replay.ledger.expected.entries()][0] ?? [];
      if (replayKey === undefined || replayAcked === undefined) throw new Error("empty");
      replay.ledger.take({
        t: "at",
        where: "write",
        point: "before-commit",
        nth: 1,
        decided: { key: replayKey, result: { ...replayAcked, replayed: true } },
      });
      expect(await check(replay)).toEqual([]);
    });

    test("a restore that swapped in a copy it had not claimed", async () => {
      // A fresh backup of the live incarnation, swapped in without its claim, then the kill: no
      // acknowledged result is lost and no counter goes back, but the old incarnation now has
      // the space's name and the folder it replaced.
      const built = await build();
      const record = await backupSpaceWith(
        built.checked,
        built.folder,
        {
          kind: "manual",
          backupDir: backupsBeside(built.folder),
        },
        { steps: HARNESS_STEPS },
      );
      built.ledger.take({ t: "backup-start", n: 1 });
      built.ledger.take({ t: "backup-done", n: 1, backup: facts(record) });
      built.ledger.take({ t: "restore-start", backup: record.name });
      const swap = swapNames(built.folder, Date.now());
      mkdirSync(swap.staging);
      const unpacked = await unpackBackup(
        built.checked,
        record.file,
        inFolder(swap.staging),
        {},
        { steps: HARNESS_STEPS },
      );
      writeManifest(swap.staging, manifestFor(unpacked.space, unpacked.step, SOURCE_APP_VERSION));
      swapIntoPlace(swap);
      expect(names(await check(built))).toContain("incarnation");
    });

    test("a backup or a replaced folder harmed after it was checked is checked again", async () => {
      const built = await build();
      const record = await backupSpaceWith(
        built.checked,
        built.folder,
        {
          kind: "manual",
          backupDir: backupsBeside(built.folder),
        },
        { steps: HARNESS_STEPS },
      );
      built.ledger.take({ t: "backup-start", n: 1 });
      built.ledger.take({ t: "backup-done", n: 1, backup: facts(record) });
      built.ledger.take({ t: "restore-start", backup: record.name });
      const restored = await restoreInPlaceWith(
        built.checked,
        record.file,
        built.folder,
        {
          machineId: FIXTURE_MACHINE.id,
          knownEpochs: [...built.ledger.epochs],
        },
        { steps: HARNESS_STEPS },
      );
      built.ledger.take({
        t: "restore-done",
        backup: record.name,
        epoch: restored.claim.epoch,
        incarnation: restored.claim.incarnation,
        seq: restored.claim.seq,
      });
      const verified = new Set<string>();
      const again = async (): Promise<string[]> =>
        names([
          ...checkFolders(built.ledger),
          ...(await checkSpace(built.checked, built.ledger, verified)).violations,
        ]);
      expect(await again()).toEqual([]);
      // The backup, verified once, overwritten with bytes of the same size, and its modification
      // time put back: only its content tells.
      const backupFile = join(backupsBeside(built.folder), basename(record.file));
      const { atime, mtime } = statSync(backupFile);
      writeFileSync(backupFile, Buffer.alloc(record.sidecar.compressed_size, 7));
      utimesSync(backupFile, atime, mtime);
      expect(await again()).toEqual(["backup-complete-or-absent"]);
      unlinkSync(backupFile);
      unlinkSync(join(backupsBeside(built.folder), basename(record.sidecarFile)));
      built.ledger.backups.clear();
      expect(await again()).toEqual([]);
      // The replaced folder, checked once: a note's body changed there, then its receipts lost.
      const harm = (sql: string): void => {
        const conn = openWriter(built.checked, join(restored.replaced, DATABASE_FILE));
        try {
          conn.exec(sql);
        } finally {
          conn.close();
        }
      };
      harm("UPDATE notes SET body = 'Changed around the write path'");
      expect(await again()).toEqual(["old-folder-kept"]);
      harm("DELETE FROM receipts");
      expect(await again()).toEqual(["old-folder-kept"]);
    });

    test("a restore that reported its end but claimed another backup than it was asked for", async () => {
      // Both backups hold every acknowledged result, so only the claim tells them apart.
      const built = await build();
      const asked = await backupSpaceWith(
        built.checked,
        built.folder,
        {
          kind: "manual",
          backupDir: backupsBeside(built.folder),
        },
        { steps: HARNESS_STEPS },
      );
      built.ledger.take({ t: "backup-start", n: 1 });
      built.ledger.take({ t: "backup-done", n: 1, backup: facts(asked) });
      const { conn } = openSpace(built.checked, built.folder, { role: "writer" });
      const writer = new TreeSpaceWriter(conn, FIXTURE_MACHINE);
      const request_id = "checker-request-0100";
      const key = `cli:crash-1 ${request_id}`;
      const command = logOn(built.task, "Log 2");
      built.ledger.requests.set(key, {
        key,
        request_id,
        scope_id: "cli:crash-1",
        base: "none",
        commands: [command],
      });
      const result = writer.submit({
        space_id: built.ledger.spaceId,
        request_id,
        actor: {
          scope_id: "cli:crash-1",
          principal_id: built.ledger.owner as Id<"ac">,
          actor_kind: "human",
          machine_id: FIXTURE_MACHINE.id,
          origin: "cli",
        },
        commands: [command],
      });
      conn.close();
      built.ledger.take({ t: "ack", key, result: reduce(result) });
      const other = await backupSpaceWith(
        built.checked,
        built.folder,
        {
          kind: "manual",
          backupDir: backupsBeside(built.folder),
        },
        { steps: HARNESS_STEPS },
      );
      built.ledger.take({ t: "backup-start", n: 2 });
      built.ledger.take({ t: "backup-done", n: 2, backup: facts(other) });
      built.ledger.take({ t: "restore-start", backup: asked.name });
      const restored = await restoreInPlaceWith(
        built.checked,
        other.file,
        built.folder,
        {
          machineId: FIXTURE_MACHINE.id,
          knownEpochs: [...built.ledger.epochs],
        },
        { steps: HARNESS_STEPS },
      );
      built.ledger.take({
        t: "restore-done",
        backup: asked.name,
        epoch: restored.claim.epoch,
        incarnation: restored.claim.incarnation,
        seq: restored.claim.seq,
      });
      expect(names(await check(built))).toEqual(["incarnation"]);
    });

    test("a system commit whose operation no system writes", async () => {
      // The machine's registration renamed, its machine row and change left as they were.
      const built = await build();
      damage(
        built,
        "UPDATE commits SET ops = json_set(ops, '$[0].command', 'space.rename') " +
          "WHERE json_extract(ops, '$[0].command') = 'machine.register'",
      );
      expect(names(await check(built))).toEqual(["system-commit"]);
    });

    test("an actor.register that names another label than its actor holds", async () => {
      const built = await build();
      damage(
        built,
        `UPDATE commits SET ops = json_set(ops, '$[0].input.label', 'other') WHERE ${REGISTER}`,
      );
      expect(names(await check(built))).toEqual(["system-commit"]);
    });

    test("a change row in an actor.register's commit: actors carry no versions", async () => {
      const built = await build();
      damage(
        built,
        "INSERT INTO changes SELECT (SELECT seq FROM commits WHERE " +
          REGISTER +
          "), n, entity, entity_id, node_id, action, field, before, after, before_ver, " +
          "before_prov, after_prov, op FROM changes WHERE entity = 'machines'",
      );
      expect(names(await check(built))).toContain("system-commit");
    });

    test("an agent actor that joined around the writer, with no actor.register", async () => {
      const built = await build();
      damage(
        built,
        "INSERT INTO actors (id, kind, label, created_at) " +
          `VALUES ('${newId("ac")}', 'agent', 'stray', 1)`,
      );
      expect(names(await check(built))).toEqual(["system-commit"]);
    });

    test("an agent's request recorded as the human's", async () => {
      // Everything it created still names the agent, so only the commit's principal tells.
      const built = await build();
      damage(
        built,
        `UPDATE commits SET principal_id = '${built.ledger.owner}', ` +
          `author_id = '${built.ledger.owner}', actor_kind = 'human' ` +
          "WHERE actor_kind = 'agent'",
      );
      const byHuman = await check(built);
      expect(names(byHuman)).toContain("request-whole");
      expect(byHuman.map((v) => v.detail).join()).toContain("is not by its request's agent actor");
    });

    test("a stored result that differs from the answer, checked every round, not only on a retry", async () => {
      const built = await build();
      damage(
        built,
        "UPDATE receipts SET result = json_set(result, '$.results[0].version', 999999)",
      );
      expect(names(await check(built))).toContain("acked-present");
    });
  },
);

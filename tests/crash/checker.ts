// The invariant checker: it opens what a kill left and checks every guarantee of the
// space's storage that a process kill can test. It reports violations as data (the
// invariant's name and a detail of names, codes and numbers, never a value or task text), so the
// harness can stop with the seed and the round.
//
// It runs in two phases. Before the restart, it looks at the folders as the kill left them (a
// restore in place may be between its two renames). Then the harness runs what the service runs
// before a space opens (finishInterruptedRestore), and the checker opens the space read-only and
// checks the database, the backups and every folder a restore replaced.
//
// It checks the database against an independent record, not only against itself: the results the
// child saw or the write seam reported (every one must stay true). A check that compared the
// database only with itself would pass a decision lost with its reply.
//
// The invariants, by name:
// - space-present: the space's folder is there, or a swap is between its two renames with both
//   folders complete, which the restart completes. Never neither.
// - space-opens, integrity: the space opens with no reason to refuse its next writer but an older
//   revision, and passes integrity_check and foreign_key_check.
// - migration-atomic: the schema revision is one the build reaches by whole migrations (this
//   build's or the stand-in next, never one between), the stand-in's table, column and index are
//   there exactly at the next, the format matches, and the history holds the migration commit
//   there only.
// - seq-gapless: commits are numbered 1 to last_seq without a gap.
// - counters-monotonic: within an incarnation, last_seq and the next task reference never go back
//   between checks; a task keeps its reference; references and entry ordinals are unique.
// - incarnation: the epoch never goes down along the history, the incarnation changes only at a
//   claim commit, the space's authority is the newest commit's, and the lineage ends with it. A
//   new replaced folder means a swap, which must have put the restore's claimed incarnation in
//   place; every restore's claim names the backup it was asked for; and no replaced folder holds
//   the space's own incarnation.
// - receipt-per-commit: every commit of a request has its receipt (applied, its seq and commit
//   ID), every applied receipt has its commit, no other receipt has one, and the system scope has
//   none.
// - system-commit: every commit the space wrote for itself (scope `system`) is one of the writer's
//   own operations and holds exactly what it writes: `machine.register` its machine's create
//   change, `actor.register` no change row and the agent actor it names, with that kind, label and
//   time, and a claim or a migration step no change row. Every actor but the human and the system
//   a space starts with joined through its own `actor.register`, before its first commit, and no
//   two agent actors share a label.
// - request-whole: every row an acknowledged commit created has its create change in that commit.
// - acked-present (no lost committed write): every result the child acknowledged, or the write
//   seam reported after COMMIT, is still there: its receipt with the whole result it answered, an
//   applied one's commit with the same ID, and every row it created with its reference.
// - rolled-back: a decision the write seam reported before COMMIT left no receipt and no commit.
// - history: the tree's own check (tree-helpers.ts treeHistoryProblems): every row is its history
//   played back, each commit has its receipt, and the search index is what a rebuild writes.
// - files: a pass of the readable files into a view beside the space, as the service's start
//   runs one, fails on nothing and leaves exactly a fresh render of the space.
// - old-folder-kept: every folder a restore in place replaced is still there, opens, holds every
//   result acknowledged before that restore and passes the live space's content checks, again
//   after every round.
// - backup-complete-or-absent: every backup with a sidecar is complete and verifies as a restore
//   would (again whenever its bytes change), every backup that completed is still there, and only
//   leftovers and a data file whose sidecar was never published are incomplete.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { listBackups, verifyBackup } from "../../packages/storage/src/backup/list.ts";
import type { Connection } from "../../packages/storage/src/driver.ts";
import { StorageError } from "../../packages/storage/src/errors.ts";
import { DATABASE_FILE, MANIFEST_FILE } from "../../packages/storage/src/manifest.ts";
import { decodeSpaceRow, type SpaceRow } from "../../packages/storage/src/rows.ts";
import { encodeRevision } from "../../packages/storage/src/schema.ts";
import { openSpaceWith } from "../../packages/storage/src/space.ts";
import type { CheckedDriver } from "../../packages/storage/src/startup-check.ts";
import { formatAsOf, type WriteResult } from "../../packages/storage/src/write/request.ts";
import type { Ledger, Violation } from "./ledger.ts";
import { backupsBeside, differingParts, reduce, sameResult, type Acked } from "./protocol.ts";
import {
  FilesProjector,
  readSnapshot as readFiles,
  renderTree,
} from "../../packages/projection/src/index.ts";
import { filesBelow } from "../../packages/projection/test/files-helpers.ts";
import { FIXTURE_MACHINE } from "../../packages/storage/test/fixture-requests.ts";
import { treeHistoryProblems } from "../../packages/storage/test/tree-helpers.ts";
import {
  NEXT,
  NEXT_TEXT,
  NEXT_VERSION,
  STAND_IN_TABLE,
  THIS_BUILD,
  THIS_BUILD_VERSION,
} from "../../packages/storage/test/stand-in-steps.ts";
import { HARNESS_STEPS } from "./steps.ts";

const BUSY_TIMEOUT_MS = 60_000;

/** What the check read: the next plan starts from it. */
export interface Observed {
  space: SpaceRow;
  revision: number;
  base: string;
}

class Found {
  readonly list: Violation[] = [];
  add(invariant: string, detail: string): void {
    this.list.push({ invariant, detail });
  }
}

const isDirectory = (path: string): boolean =>
  statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/** A file's SHA-256, or `absent`. */
function fileHash(path: string): string {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return "absent";
  }
}

const STAMP = String.raw`\d{8}T\d{6}\.\d{3}Z`;

/** The `<slug>.replaced-<stamp>` folders beside the space, by stamp. */
function replacedFolders(parent: string, slug: string): Map<string, string> {
  const pattern = new RegExp(`^${slug}\\.replaced-(${STAMP})$`);
  const out = new Map<string, string>();
  for (const name of readdirSync(parent)) {
    const stamp = pattern.exec(name)?.[1];
    if (stamp !== undefined) out.set(stamp, join(parent, name));
  }
  return out;
}

/**
 * Phase 1, before the restart: the folders as the kill left them. The space's folder is there, or
 * a swap stopped between its renames, with the replaced folder and the complete new folder of the
 * same stamp both there, which the restart completes.
 */
export function checkFolders(ledger: Ledger): Violation[] {
  const found = new Found();
  if (existsSync(join(ledger.folder, DATABASE_FILE))) return found.list;
  for (const stamp of replacedFolders(ledger.parent, ledger.slug).keys()) {
    const staging = join(ledger.parent, `.${ledger.slug}.restoring-${stamp}`);
    if (
      isDirectory(staging) &&
      existsSync(join(staging, DATABASE_FILE)) &&
      existsSync(join(staging, MANIFEST_FILE))
    ) {
      return found.list;
    }
  }
  found.add("space-present", "neither the space nor a swap between its renames is there");
  return found.list;
}

const codeOf = (error: unknown): string =>
  error instanceof StorageError ? error.code : error instanceof Error ? error.name : "unknown";

/**
 * Phase 2, after the restart's own repair: opens the space read-only and checks it, then the
 * replaced folders and the backups. Returns what it read, or undefined when the space did not open.
 */
export async function checkSpace(
  checked: CheckedDriver,
  ledger: Ledger,
  verified: Set<string>,
): Promise<{ violations: Violation[]; observed: Observed | undefined }> {
  const found = new Found();
  let observed: Observed | undefined;
  let opened;
  try {
    opened = openSpaceWith(
      checked,
      ledger.folder,
      { role: "reader", busyTimeoutMs: BUSY_TIMEOUT_MS },
      { steps: HARNESS_STEPS },
    );
  } catch (error) {
    found.add("space-opens", `the space does not open (${codeOf(error)})`);
    return { violations: found.list, observed };
  }
  const { conn } = opened;
  // The next writer must be able to open what the kill left: a reader's reason other than the
  // older revision the writer migrates would refuse it, which a reader alone hides.
  const allowed = encodeRevision(opened.revision) < NEXT_VERSION ? ["older_revision"] : [];
  for (const reason of opened.readOnlyReasons) {
    if (!allowed.includes(reason)) {
      found.add("space-opens", `the space opens read-only for its writer (${reason})`);
    }
  }
  try {
    observed = conn.transaction("deferred", () => checkDatabase(conn, ledger, found));
    checkFiles(conn, ledger, found);
  } catch (error) {
    found.add("space-opens", `reading the space failed (${codeOf(error)})`);
  } finally {
    conn.close();
  }
  checkReplaced(checked, ledger, observed?.space.authority.incarnation, found);
  await checkBackups(checked, ledger, verified, found);
  return { violations: found.list, observed };
}

/** A task field a request sets, as the tree keeps it: its table and its column. */
const TREE_FIELDS: Readonly<Record<string, readonly [string, string]>> = {
  title: ["nodes", "title"],
  brief: ["nodes", "brief"],
  priority: ["tasks", "priority"],
  status: ["tasks", "status"],
};

/**
 * Every decided request holds the values it asked for at the state its receipt names: each field a
 * create or a patch set (the last one, when a request sets it twice) is that value at the commit's
 * seq, or, for a no-op, at the seq it was judged on; each entry it added has its words. A commit
 * whose reply a kill cut off is held to the same.
 */
function checkValues(conn: Connection, ledger: Ledger, found: Found): void {
  const decided = conn
    .prepare(
      `SELECT r.scope_id, r.request_id, r.status, json_extract(r.result, '$.seq') AS judged,
              c.seq AS commit_seq
         FROM receipts r LEFT JOIN commits c
           ON c.scope_id = r.scope_id AND c.request_id = r.request_id
        WHERE r.status IN ('applied', 'unchanged')`,
    )
    .all<{
      scope_id: string;
      request_id: string;
      status: string;
      judged: number | null;
      commit_seq: number | null;
    }>();
  const lastSet = conn.prepare(
    "SELECT after FROM changes WHERE entity = $entity AND entity_id = $id AND field = $field " +
      "AND action = 'set' AND seq <= $seq ORDER BY seq DESC, n DESC LIMIT 1",
  );
  const created = conn.prepare(
    "SELECT after FROM changes WHERE entity = $entity AND entity_id = $id AND action = 'create' " +
      "AND seq <= $seq",
  );
  const entry = conn.prepare(
    "SELECT count(*) AS n FROM changes WHERE seq = $seq AND entity = 'notes' AND action = 'create' " +
      "AND json_extract(after, '$.owner_id') = $task AND json_extract(after, '$.body') = $body",
  );
  /** The field's value at `seq`: its last set by then, else its create's. */
  const valueAt = (entity: string, id: string, field: string, seq: number): string | undefined => {
    const set = lastSet.get<{ after: string }>({ entity, id, field, seq });
    if (set !== undefined) return set.after;
    const row = created.get<{ after: string }>({ entity, id, seq });
    if (row === undefined) return undefined;
    return JSON.stringify((JSON.parse(row.after) as Record<string, unknown>)[field] ?? null);
  };
  for (const d of decided) {
    const planned = ledger.requests.get(`${d.scope_id} ${d.request_id}`);
    const seq = d.status === "applied" ? d.commit_seq : d.judged;
    if (planned === undefined || seq === null) continue;
    const want = new Map<string, { entity: string; id: string; field: string; value: unknown }>();
    /** The fields a request set on a task, the last one it set of each. */
    const setOn = (id: unknown, set: unknown): void => {
      if (typeof id !== "string" || typeof set !== "object" || set === null) return;
      for (const [name, value] of Object.entries(set)) {
        const column = TREE_FIELDS[name];
        if (column === undefined) continue;
        const [entity, field] = column;
        want.set(`${entity} ${field} ${id}`, { entity, id, field, value });
      }
    };
    /** An entry a request added: its words are in the commit, once. */
    const wrote = (task: unknown, body: unknown): void => {
      if (d.status !== "applied" || typeof body !== "string") return;
      const n = entry.get<{ n: number }>({ seq, task: String(task), body })?.n ?? 0;
      if (n === 0) {
        found.add("request-whole", `the commit at seq ${String(seq)} lost the words of an entry`);
      } else if (n > 1) {
        found.add("request-whole", `the commit at seq ${String(seq)} wrote an entry twice`);
      }
    };
    for (const { command, input } of planned.commands) {
      if (command === "tasks.draft") {
        for (const one of input["drafts"] as { draft: Record<string, unknown>; log?: string }[]) {
          setOn(one.draft["id"], one.draft);
          wrote(one.draft["id"], one.log);
        }
      } else if (command === "task.patch") setOn(input["task"], input["set"]);
      else if (command === "note.add") wrote(input["task"], input["body"]);
    }
    for (const w of want.values()) {
      if (valueAt(w.entity, w.id, w.field, seq) !== JSON.stringify(w.value)) {
        found.add(
          "request-whole",
          `the ${d.status === "applied" ? "commit" : "no-op"} at seq ${String(seq)} does not hold the ${w.field} its request set`,
        );
      }
    }
  }
}

/**
 * Every commit of a request the harness sent as an agent is by that agent's actor: everything it
 * created names the agent, so only the commit's principal tells.
 */
function checkPrincipals(conn: Connection, ledger: Ledger, found: Found): void {
  const commit = conn.prepare(
    "SELECT c.seq, a.kind, a.label FROM commits c JOIN actors a ON a.id = c.principal_id " +
      "WHERE c.scope_id = $scope AND c.request_id = $request",
  );
  for (const request of ledger.requests.values()) {
    const c = commit.get<{ seq: number; kind: string; label: string }>({
      scope: request.scope_id,
      request: request.request_id,
    });
    if (c === undefined) continue;
    const agent = request.agent;
    if (agent === undefined ? c.kind !== "human" : c.kind !== "agent" || c.label !== agent) {
      found.add(
        "request-whole",
        `the commit at seq ${String(c.seq)} is not by its request's ${agent === undefined ? "human" : "agent actor"}`,
      );
    }
  }
}

/**
 * The readable files after what the kill left, as the service's start writes them: a pass of the
 * files into a view beside the space, which the next round's pass carries on, fails on nothing and
 * leaves exactly a fresh render of the space.
 */
function checkFiles(conn: Connection, ledger: Ledger, found: Found): void {
  const view = join(ledger.parent, `${ledger.slug}.view`);
  const files = new FilesProjector({
    conn,
    machine: FIXTURE_MACHINE.id,
    dir: view,
    spaceFolder: ledger.folder,
    record: join(ledger.parent, `${ledger.slug}.view.json`),
    timeZone: "UTC",
  });
  // As the service's start: the record read and checked first, then a pass.
  files.start();
  if (files.pass().failed !== 0) found.add("files", "a pass of the readable files failed");
  const want = renderTree(readFiles(conn, FIXTURE_MACHINE.id), "UTC");
  const have = filesBelow(view);
  const differs =
    [...want].some(([path, text]) => have.get(path) !== text) ||
    [...have.keys()].some((path) => !want.has(path));
  if (differs) found.add("files", "the readable files are not a fresh render of the space");
}

const one = (
  conn: Connection,
  sql: string,
  params: Record<string, string | number> = {},
): unknown => Object.values(conn.prepare(sql).get(params) ?? {})[0];

function checkDatabase(conn: Connection, ledger: Ledger, found: Found): Observed {
  const integrity = conn.pragma("integrity_check");
  if (integrity !== "ok") found.add("integrity", "integrity_check does not pass");
  if (conn.prepare("PRAGMA foreign_key_check").all().length > 0) {
    found.add("integrity", "foreign_key_check finds rows");
  }
  const space = decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get());
  const revision = Number(conn.pragma("user_version"));
  reconcile(space, ledger, found);
  checkMigration(conn, space, revision, found);
  checkSequence(conn, space, found);
  checkCounters(conn, space, ledger, found);
  checkReceipts(conn, found);
  checkSystemCommits(conn, ledger, found);
  checkExpected(conn, ledger.expected, found, "acked-present");
  checkUncommitted(conn, ledger, found);
  checkPrincipals(conn, ledger, found);
  checkValues(conn, ledger, found);
  // Every row is its history played back, each commit has its receipt, and the search index is
  // what a rebuild writes (the tree's own check, tree-helpers.ts).
  for (const problem of treeHistoryProblems(conn)) found.add("history", problem);
  return {
    space,
    revision,
    base: formatAsOf({
      epoch: space.authority.epoch,
      incarnation: space.authority.incarnation,
      seq: space.lastSeq,
    }),
  };
}

/**
 * Whether a restore in place the kill interrupted took effect, from two independent records: the
 * file system and the database. A swap leaves a new `<slug>.replaced-<stamp>` folder, one per
 * restore since the last check; restores that reported their end account for theirs. One more
 * means the interrupted restore swapped, and then the space must hold a new incarnation whose
 * claim names the restored backup (the copy is claimed before the swap, so no crash
 * leaves the old incarnation under the space's name). No new folder means it did not swap, and the
 * incarnation must be the one the ledger holds. Anything else is a violation.
 *
 * Every restore applied since the last check, the ones that reported their end included, is then
 * found in the lineage by the incarnation its claim took, and that claim must name the backup the
 * harness asked for (its incarnation and seq): a restore of another backup that holds as much
 * would pass every other check. A round plans at most one restore, so its claim is in the lineage.
 */
function reconcile(space: SpaceRow, ledger: Ledger, found: Found): void {
  const stamps = new Set(replacedFolders(ledger.parent, ledger.slug).keys());
  const fresh = [...stamps].filter((stamp) => !ledger.replacedSeen.has(stamp)).length;
  const swapped = fresh - ledger.swapsSinceCheck;
  ledger.replacedSeen = stamps;
  ledger.swapsSinceCheck = 0;
  const sameIncarnation = space.authority.incarnation === ledger.incarnation;
  if (swapped === 1 && ledger.pending !== undefined) {
    // The interrupted restore swapped: its claim must be what now holds the space's name.
    if (sameIncarnation) {
      found.add("incarnation", "a restore swapped in a copy it had not claimed");
    } else {
      for (const v of ledger.applyRestore(space.authority.incarnation, space.authority.epoch)) {
        found.add(v.invariant, v.detail);
      }
    }
  } else if (swapped < 0) {
    found.add("old-folder-kept", "a restore in place reported its end and left no replaced folder");
  } else if (swapped > 0) {
    found.add("incarnation", "a folder was swapped in without a restore");
  } else if (!sameIncarnation) {
    found.add("incarnation", "the space's incarnation changed without a swap");
  }
  // The interrupted restore did not take effect, or a violation stops the run.
  ledger.pending = undefined;
  for (const claim of ledger.claimsSinceCheck.splice(0)) {
    const entry = space.lineage.incarnations.find((e) => e.incarnation === claim.incarnation);
    if (
      entry?.kind !== "restore_claim" ||
      entry.parent?.incarnation !== claim.backup.incarnation ||
      entry.parent.through_seq !== claim.backup.seq
    ) {
      found.add("incarnation", "a restore's claim does not name the backup it was asked for");
    }
  }
}

function checkMigration(conn: Connection, space: SpaceRow, revision: number, found: Found): void {
  if (revision !== THIS_BUILD_VERSION && revision !== NEXT_VERSION) {
    found.add(
      "migration-atomic",
      `the schema is at revision ${String(revision)}, between whole migrations`,
    );
    return;
  }
  const at = revision === NEXT_VERSION ? NEXT : THIS_BUILD;
  if (space.format.major !== at.major || space.format.minor !== at.minor) {
    found.add("migration-atomic", "the space's format is not its revision's");
  }
  // The stand-in next step: its table, its column on the tasks and its index.
  const count = (sql: string): unknown => one(conn, sql);
  const table = count(
    `SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = '${STAND_IN_TABLE}'`,
  );
  const column = count("SELECT count(*) FROM pragma_table_info('tasks') WHERE name = 'test_flag'");
  const index = count(
    `SELECT count(*) FROM sqlite_schema WHERE type = 'index' AND name = '${STAND_IN_TABLE}_name'`,
  );
  const atNext = revision === NEXT_VERSION;
  if ((table === 1) !== atNext || (column === 1) !== atNext || (index === 1) !== atNext) {
    found.add(
      "migration-atomic",
      "the next step's table, column and index do not match the revision",
    );
  }
  const steps = conn
    .prepare("SELECT seq, incarnation, ops FROM commits WHERE kind = 'migration' ORDER BY seq")
    .all<{ seq: number; incarnation: string; ops: string }>();
  const targets = steps.map((s) => {
    const entry = (JSON.parse(s.ops) as { input?: { to?: string } }[])[0];
    return entry?.input?.to ?? "?";
  });
  const expected = atNext ? [NEXT_TEXT] : [];
  if (targets.join() !== expected.join()) {
    found.add(
      "migration-atomic",
      `the history holds migrations to [${targets.join(", ")}] at revision ${String(revision)}`,
    );
  }
}

function checkSequence(conn: Connection, space: SpaceRow, found: Found): void {
  const count = one(conn, "SELECT count(*) FROM commits");
  const max = one(conn, "SELECT coalesce(max(seq), 0) FROM commits");
  const min = one(conn, "SELECT coalesce(min(seq), 1) FROM commits");
  if (count !== space.lastSeq || max !== space.lastSeq || min !== 1) {
    found.add(
      "seq-gapless",
      `last_seq ${String(space.lastSeq)}, ${String(count)} commits from ${String(min)} to ${String(max)}`,
    );
  }
  const orphans = one(
    conn,
    "SELECT count(*) FROM changes WHERE seq NOT IN (SELECT seq FROM commits)",
  );
  if (orphans !== 0) found.add("seq-gapless", `${String(orphans)} change rows belong to no commit`);
}

function checkCounters(conn: Connection, space: SpaceRow, ledger: Ledger, found: Found): void {
  const high = ledger.highWater.get(space.authority.incarnation);
  if (high !== undefined && (space.lastSeq < high.seq || space.nextRef < high.nextRef)) {
    found.add(
      "counters-monotonic",
      `last_seq ${String(space.lastSeq)} and next_ref ${String(space.nextRef)} went below ${String(high.seq)} and ${String(high.nextRef)} in one incarnation`,
    );
  }
  const maxRef = Number(one(conn, "SELECT coalesce(max(ref), 0) FROM tasks"));
  if (space.nextRef <= maxRef) {
    found.add(
      "counters-monotonic",
      `next_ref ${String(space.nextRef)} is not above the highest reference ${String(maxRef)}`,
    );
  }
  // A node's notes and log entries are one thread, numbered from 1 without a gap.
  const next = conn
    .prepare("SELECT count(*) AS n FROM notes GROUP BY owner_id HAVING count(*) <> max(ordinal)")
    .all();
  if (next.length > 0) found.add("counters-monotonic", "notes ordinals have a gap or a repeat");
  // The epoch never goes down along the history, the incarnation changes only at a claim, and the
  // authority is the newest commit's.
  let epoch = 0;
  let incarnation: string | undefined;
  for (const c of conn
    .prepare("SELECT seq, epoch, incarnation, ops FROM commits ORDER BY seq")
    .iterate<{ seq: number; epoch: number; incarnation: string; ops: string }>()) {
    if (c.epoch < epoch) found.add("incarnation", `the epoch goes down at seq ${String(c.seq)}`);
    if (incarnation !== undefined && c.incarnation !== incarnation) {
      const first = (JSON.parse(c.ops) as { op?: string; command?: string }[])[0];
      if ((first?.op ?? first?.command) !== "space.claim") {
        found.add("incarnation", `the incarnation changes at seq ${String(c.seq)} without a claim`);
      }
    }
    epoch = c.epoch;
    incarnation = c.incarnation;
  }
  if (incarnation !== undefined && incarnation !== space.authority.incarnation) {
    found.add("incarnation", "the authority is not the newest commit's incarnation");
  }
  const last = space.lineage.incarnations.at(-1);
  if (last?.incarnation !== space.authority.incarnation || last.epoch !== space.authority.epoch) {
    found.add("incarnation", "the lineage does not end with the authority");
  }
}

interface CommitJoin {
  seq: number;
  id: string;
  scope_id: string;
  ops: number;
  status: string | null;
  rseq: number | null;
  rcommit: string | null;
  results: number | null;
  changes: number;
}

function checkReceipts(conn: Connection, found: Found): void {
  const rows = conn
    .prepare(
      `SELECT c.seq, c.id, c.scope_id, json_array_length(c.ops) AS ops, r.status, r.seq AS rseq,
              json_extract(r.result, '$.commit') AS rcommit,
              json_array_length(r.result, '$.results') AS results,
              (SELECT count(*) FROM changes WHERE changes.seq = c.seq) AS changes
         FROM commits c LEFT JOIN receipts r
           ON r.scope_id = c.scope_id AND r.request_id = c.request_id
        WHERE c.scope_id <> 'system'`,
    )
    .all<CommitJoin>();
  for (const c of rows) {
    if (c.status === null) {
      found.add("receipt-per-commit", `the commit at seq ${String(c.seq)} has no receipt`);
      continue;
    }
    if (c.status !== "applied" || c.rseq !== c.seq || c.rcommit !== c.id) {
      found.add(
        "receipt-per-commit",
        `the receipt of seq ${String(c.seq)} does not name its commit`,
      );
    }
    if (c.changes === 0)
      found.add("request-whole", `the commit at seq ${String(c.seq)} changed nothing`);
    if (c.results !== c.ops) {
      found.add(
        "request-whole",
        `the commit at seq ${String(c.seq)} has ${String(c.ops)} operations and ${String(c.results)} results`,
      );
    }
  }
  const lonely = one(
    conn,
    `SELECT count(*) FROM receipts r LEFT JOIN commits c ON c.seq = r.seq
      WHERE r.status = 'applied'
        AND (c.seq IS NULL OR c.scope_id <> r.scope_id OR c.request_id <> r.request_id)`,
  );
  if (lonely !== 0)
    found.add("receipt-per-commit", `${String(lonely)} applied receipts have no commit`);
  const undecided = one(
    conn,
    `SELECT count(*) FROM receipts r JOIN commits c
        ON c.scope_id = r.scope_id AND c.request_id = r.request_id WHERE r.status <> 'applied'`,
  );
  if (undecided !== 0)
    found.add("receipt-per-commit", `${String(undecided)} unapplied receipts have a commit`);
  if (one(conn, "SELECT count(*) FROM receipts WHERE scope_id = 'system'") !== 0) {
    found.add("receipt-per-commit", "the system scope has receipts");
  }
}

interface SystemCommit {
  seq: number;
  at: number;
  kind: string;
  actor_kind: string;
  ops: string;
  changes: number;
  machine_creates: number;
}

/** The commit kind of each operation the writer, a claim or a migration writes as the system. */
/** The system's own commits on a tree, by the command each records: the commit's kind. */
const SYSTEM_OPERATIONS: Readonly<Record<string, string>> = {
  "space.create": "space.create",
  "machine.register": "machine.register",
  "actor.register": "actor.register",
  "space.claim": "ops",
  "schema.migrate": "migration",
};

/**
 * Every commit the space wrote for itself is accounted for, as every request's commit is by its
 * receipt and its request: one of the system's own operations, holding exactly what that operation
 * writes. `machine.register` creates its machine's row with its change. `actor.register`
 * adds the agent actor it names, with the kind, label and time of its commit, and
 * writes no change row: actors carry no versions. A claim and this build's migration steps change
 * no row with history. And every actor is accounted for: the human and the system a space is created
 * with, and each agent through its own `actor.register`, before any commit of its, one per label.
 */
function checkSystemCommits(conn: Connection, ledger: Ledger, found: Found): void {
  const commits = conn
    .prepare(
      `SELECT c.seq, c.at, c.kind, c.actor_kind, c.ops,
              (SELECT count(*) FROM changes WHERE changes.seq = c.seq) AS changes,
              (SELECT count(*) FROM changes WHERE changes.seq = c.seq AND entity = 'machines'
                  AND action = 'create') AS machine_creates
         FROM commits c WHERE c.scope_id = 'system' ORDER BY c.seq`,
    )
    .all<SystemCommit>();
  const actor = conn.prepare(
    "SELECT id, kind, label, created_at FROM actors WHERE kind = 'agent' AND label = $label",
  );
  /** The agent actors their `actor.register` added, with that commit's seq. */
  const registered = new Map<string, number>();
  for (const c of commits) {
    const where = `the system commit at seq ${String(c.seq)}`;
    const ops = JSON.parse(c.ops) as { op?: unknown; command?: unknown; input?: unknown }[];
    const [entry] = ops;
    // The space's own first commit records no operation: it is the space made.
    const op =
      typeof entry?.op === "string"
        ? entry.op
        : typeof entry?.command === "string"
          ? entry.command
          : ops.length === 0 && c.kind === "space.create"
            ? "space.create"
            : "";
    const expectedKind = SYSTEM_OPERATIONS[op];
    if (expectedKind === undefined || (op !== "space.create" && ops.length !== 1)) {
      found.add("system-commit", `${where} holds no single operation of the system's`);
      continue;
    }
    if (c.kind !== expectedKind || c.actor_kind !== "system") {
      found.add("system-commit", `${where} (${op}) is not the system's ${expectedKind} commit`);
    }
    if (op === "space.create") continue;
    if (op === "machine.register") {
      if (c.changes !== 1 || c.machine_creates !== 1) {
        found.add("system-commit", `${where} (${op}) does not create exactly its machine`);
      }
      continue;
    }
    if (c.changes !== 0) {
      found.add("system-commit", `${where} (${op}) has change rows`);
    }
    if (op !== "actor.register") continue;
    const input = entry?.input as Record<string, unknown> | undefined;
    const label = input?.["label"];
    const row = actor.get({ label: typeof label === "string" ? label : null });
    const target = typeof row?.["id"] === "string" ? row["id"] : "";
    if (
      input === undefined ||
      Object.keys(input).sort().join() !== "kind,label" ||
      input["kind"] !== "agent" ||
      row === undefined ||
      row["kind"] !== input["kind"] ||
      row["label"] !== input["label"] ||
      row["created_at"] !== c.at
    ) {
      found.add("system-commit", `${where} (${op}) does not hold the actor it registers`);
    }
    if (registered.has(target)) {
      found.add("system-commit", `${where} (${op}) registers an actor a second time`);
    }
    registered.set(target, c.seq);
  }
  const actors = conn
    .prepare("SELECT id, kind FROM actors ORDER BY created_at, id")
    .all<{ id: string; kind: string }>();
  let systems = 0;
  for (const a of actors) {
    if (a.kind === "system") systems += 1;
    else if (a.id !== ledger.owner && !registered.has(a.id)) {
      found.add("system-commit", `an actor of kind ${a.kind} joined without its actor.register`);
    }
  }
  if (systems !== 1 || !actors.some((a) => a.id === ledger.owner && a.kind === "human")) {
    found.add("system-commit", "the space does not hold its own human and system actors once");
  }
  // The writer adds an agent only when none has its label, in one IMMEDIATE transaction.
  const shared = one(
    conn,
    "SELECT count(*) FROM (SELECT 1 FROM actors WHERE kind = 'agent' GROUP BY label HAVING count(*) > 1)",
  );
  if (shared !== 0) found.add("system-commit", "two agent actors share a label");
  const early = conn.prepare(
    "SELECT count(*) AS n FROM commits WHERE principal_id = $id AND seq <= $seq",
  );
  for (const [id, seq] of registered) {
    if (early.get({ id, seq })?.["n"] !== 0) {
      found.add("system-commit", `an agent acted before its actor.register at seq ${String(seq)}`);
    }
  }
}

/** The table an entry reference names: a node's notes and log entries are one thread. */
const ENTITY: Record<string, string> = { n: "notes", l: "notes" };

/** Every acknowledged result in `expected` is still in the database on `conn`. */
function checkExpected(
  conn: Connection,
  expected: ReadonlyMap<string, Acked>,
  found: Found,
  invariant: string,
): void {
  const receipt = conn.prepare(
    "SELECT status, seq, epoch, incarnation, json_extract(result, '$.commit') AS commit_id, " +
      "result FROM receipts WHERE scope_id = $scope AND request_id = $request",
  );
  const commit = conn.prepare("SELECT id, scope_id, request_id FROM commits WHERE seq = $seq");
  // A created row's create change: the row's own, or for source.add on a known source, its new
  // link's, since the operation names the source.
  const created = conn.prepare(
    "SELECT count(*) AS n FROM changes WHERE seq = $seq AND action = 'create' " +
      "AND (entity_id = $id OR (entity = 'links' AND entity_id IN " +
      "(SELECT id FROM links WHERE target_id = $id)))",
  );
  const taskRef = conn.prepare("SELECT ref FROM tasks WHERE id = $id");
  for (const [key, acked] of expected) {
    const [scope = "", request = ""] = key.split(" ");
    const where = `${acked.status} at seq ${String(acked.seq)}`;
    const r = receipt.get({ scope, request });
    if (r === undefined) {
      found.add(invariant, `the receipt of an acknowledged request (${where}) is gone`);
      continue;
    }
    if (
      r["status"] !== acked.status ||
      r["epoch"] !== acked.epoch ||
      r["incarnation"] !== acked.incarnation
    ) {
      found.add(invariant, `the receipt of an acknowledged request (${where}) changed`);
      continue;
    }
    // The whole stored result, as a replay would return it, every round: a retry samples only a
    // few, and a space's last round has none.
    const stored = reduce(JSON.parse(String(r["result"])) as WriteResult);
    if (!sameResult(stored, acked)) {
      found.add(
        invariant,
        `the receipt of an acknowledged request (${where}) holds another result (${differingParts(stored, acked).join(", ")})`,
      );
    }
    if (acked.status !== "applied") continue;
    if (r["seq"] !== acked.seq || r["commit_id"] !== acked.commit) {
      found.add(invariant, `the receipt of an acknowledged commit (${where}) names another commit`);
    }
    const c = commit.get({ seq: acked.seq });
    if (
      c === undefined ||
      c["id"] !== acked.commit ||
      c["scope_id"] !== scope ||
      c["request_id"] !== request
    ) {
      found.add(invariant, `an acknowledged commit (${where}) is gone`);
      continue;
    }
    for (const op of acked.ops) {
      if (op.status !== "created") continue;
      const n = created.get<{ n: number }>({ seq: acked.seq, id: op.id })?.n ?? 0;
      if (n === 0) {
        found.add(
          "request-whole",
          `a row the commit at seq ${String(acked.seq)} created has no create change there`,
        );
      }
      if (op.ref !== undefined && op.id.startsWith("t_")) {
        const ref = Number(op.ref.slice(op.ref.lastIndexOf("-") + 1));
        if (taskRef.get<{ ref: number }>({ id: op.id })?.ref !== ref) {
          found.add(
            "counters-monotonic",
            `a task created at seq ${String(acked.seq)} lost its reference`,
          );
        }
      }
      if (op.entry !== undefined) {
        const table = ENTITY[op.entry.charAt(0)];
        const ordinal = Number(op.entry.slice(1));
        const row =
          table === undefined
            ? undefined
            : conn
                .prepare(`SELECT ordinal FROM ${table} WHERE id = $id`)
                .get<{ ordinal: number }>({ id: op.id });
        if (row?.ordinal !== ordinal) {
          found.add(
            "counters-monotonic",
            `an entry created at seq ${String(acked.seq)} lost its ordinal`,
          );
        }
      }
    }
  }
}

/**
 * Every decision a kill stopped before its COMMIT left nothing: no receipt and no commit of its
 * request. The next round retries it, so this holds only now.
 */
function checkUncommitted(conn: Connection, ledger: Ledger, found: Found): void {
  const receipt = conn.prepare(
    "SELECT 1 AS n FROM receipts WHERE scope_id = $scope AND request_id = $request",
  );
  const commit = conn.prepare(
    "SELECT 1 AS n FROM commits WHERE scope_id = $scope AND request_id = $request",
  );
  for (const [key, decided] of ledger.uncommitted) {
    const [scope = "", request = ""] = key.split(" ");
    if (
      receipt.get({ scope, request }) !== undefined ||
      commit.get({ scope, request }) !== undefined
    ) {
      found.add(
        "rolled-back",
        `a request killed before its COMMIT (${decided.status}) left its receipt or commit`,
      );
    }
  }
  ledger.uncommitted.clear();
}

/**
 * Every folder a restore in place moved aside is still there and holds what it held, checked
 * again after every round (a later restore or a cleanup could harm it), and none holds the
 * incarnation that now has the space's name: the copy is claimed before the swap.
 * A recovery that swaps without a claim must be told apart here when it joins the workload.
 */
function checkReplaced(
  checked: CheckedDriver,
  ledger: Ledger,
  live: string | undefined,
  found: Found,
): void {
  const folders = [...replacedFolders(ledger.parent, ledger.slug).values()];
  if (ledger.replaced.length === 0 && folders.length === 0) return;
  const byIncarnation = new Map<string, string>();
  for (const folder of folders) {
    try {
      const conn = checked.driver.open(join(folder, DATABASE_FILE), {
        readOnly: true,
        busyTimeoutMs: BUSY_TIMEOUT_MS,
      });
      try {
        const space = decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get());
        byIncarnation.set(space.authority.incarnation, folder);
      } finally {
        conn.close();
      }
    } catch (error) {
      found.add("old-folder-kept", `a replaced folder does not open (${codeOf(error)})`);
    }
  }
  if (live !== undefined && byIncarnation.has(live)) {
    found.add("incarnation", "the space has the incarnation of a folder it replaced");
  }
  for (const replaced of ledger.replaced) {
    const folder = byIncarnation.get(replaced.incarnation);
    if (folder === undefined) {
      found.add("old-folder-kept", "the folder a restore in place replaced is gone");
      continue;
    }
    try {
      const conn = checked.driver.open(join(folder, DATABASE_FILE), {
        readOnly: true,
        busyTimeoutMs: BUSY_TIMEOUT_MS,
      });
      // The whole content, as for the live space: the replaced folder is the state before the
      // restore byte for byte, so its history, receipts and requests must hold as they did.
      const inner = new Found();
      try {
        conn.transaction("deferred", () => {
          if (conn.pragma("integrity_check") !== "ok") {
            inner.add("integrity", "integrity_check does not pass");
          }
          const space = decodeSpaceRow(conn.prepare("SELECT * FROM space WHERE one = 1").get());
          checkSequence(conn, space, inner);
          checkReceipts(conn, inner);
          checkSystemCommits(conn, ledger, inner);
          checkExpected(conn, replaced.expected, inner, "acked-present");
          for (const problem of treeHistoryProblems(conn)) inner.add("history", problem);
        });
      } finally {
        conn.close();
      }
      for (const v of inner.list) {
        found.add("old-folder-kept", `in a replaced folder, ${v.invariant}: ${v.detail}`);
      }
    } catch (error) {
      found.add("old-folder-kept", `reading a replaced folder failed (${codeOf(error)})`);
    }
  }
}

/** Every backup with a sidecar is complete and verified; every completed backup is still there. */
async function checkBackups(
  checked: CheckedDriver,
  ledger: Ledger,
  verified: Set<string>,
  found: Found,
): Promise<void> {
  const present = new Set<string>();
  let barriers = 0;
  try {
    for (const backup of listBackups(backupsBeside(ledger.folder)).backups) {
      // A kill between the publication of the data and of its sidecar leaves this.
      if (backup.state === "missing_sidecar") continue;
      if (backup.state !== "ok" || backup.sidecar === undefined) {
        found.add("backup-complete-or-absent", `a backup is ${backup.state}`);
        continue;
      }
      present.add(backup.name);
      if (backup.sidecar.kind === "pre-migrate") barriers += 1;
      // Verified once per content: the key holds both files' SHA-256 (cheap at the harness's
      // sizes), so a backup whose bytes changed after its check, by any means, is checked again.
      const id = [backup.name, fileHash(backup.file), fileHash(backup.sidecarFile)].join(" ");
      if (verified.has(id)) continue;
      const verdict = await verifyBackup(checked, backup, { steps: HARNESS_STEPS });
      if (verdict.state === "failed") {
        found.add("backup-complete-or-absent", "a complete backup does not verify");
      } else if (verdict.state === "unchecked") {
        found.add(
          "backup-complete-or-absent",
          `a complete backup could not be trial restored (${verdict.code ?? "a bug"})`,
        );
      } else verified.add(id);
    }
  } catch (error) {
    found.add("backup-complete-or-absent", `reading the backups failed (${codeOf(error)})`);
  }
  for (const name of ledger.backups.keys()) {
    if (!present.has(name))
      found.add("backup-complete-or-absent", "a backup that completed is gone");
  }
  if (barriers < ledger.barriers) {
    found.add(
      "backup-complete-or-absent",
      `${String(ledger.barriers)} migrations reached their backup, and ${String(barriers)} pre-migration backups are whole`,
    );
  }
}

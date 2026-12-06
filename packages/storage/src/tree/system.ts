// The commits a space makes of its own accord outside its writer's requests: a claim's (A1 3.18)
// and a schema step's (A1 3.17), each written in its caller's IMMEDIATE transaction as the space's
// system actor in the system scope. Their `commits.ops` entry names the operation and its target.
import type { Connection } from "../driver.ts";
import { misuse, StorageError } from "../errors.ts";
import { isId, newId, type Id, type RandomSource } from "../ids.ts";
import { decodeSpaceRow, inRange, invalidValue } from "../rows.ts";
import { REQUEST_ID, REQUEST_ID_RULE, SYSTEM_SCOPE } from "../write/request.ts";

/** One entry of a system commit's `commits.ops`. */
interface OpsEntry {
  v: 1;
  op: string;
  target: string;
  input: Record<string, unknown>;
}

/**
 * A commit TTasks makes on its own: an operation such as `space.claim`, of kind `ops` and origin
 * `system`, or a schema step, of kind `migration` and origin `migration`.
 */
export interface SystemCommit {
  kind: "ops" | "migration";
  origin: "system" | "migration";
  /** Unique in the system scope (A1 3.8: 16 to 64 characters from [A-Za-z0-9_-]). */
  request: string;
  ops: readonly OpsEntry[];
  /** The authority it is written under. A claim's commit carries the new one. */
  epoch: number;
  incarnation: Id<"ai">;
  /** The machine it was made on. */
  machine: Id<"m">;
  /** Milliseconds since 1970. The commit's `at` never goes below the previous commit's. */
  now: number;
  random: RandomSource;
}

const SQL = {
  space: "SELECT * FROM space WHERE one = 1",
  systemActor: "SELECT id FROM actors WHERE kind = 'system' ORDER BY created_at, id LIMIT 1",
  lastAt: "SELECT at FROM commits ORDER BY seq DESC LIMIT 1",
  insert:
    "INSERT INTO commits (seq, id, epoch, incarnation, at, actor_kind, principal_id, author_id, " +
    "scope_id, machine_id, origin, request_id, kind, ops) VALUES ($seq, $id, $epoch, " +
    "$incarnation, $at, 'system', $actor, $actor, $scope, $machine, $origin, $request, $kind, $ops)",
  lastSeq: "UPDATE space SET last_seq = $seq WHERE one = 1",
} as const;

/**
 * Writes one system commit inside the caller's IMMEDIATE transaction: the commit row and
 * `space.last_seq`. The caller writes what the commit changes, with the returned seq, in the same
 * transaction.
 */
export function writeSystemCommit(
  conn: Connection,
  commit: SystemCommit,
): { seq: number; id: Id<"op">; at: number } {
  if (!conn.inTransaction) throw misuse("A system commit is written inside a write transaction");
  if (!REQUEST_ID.test(commit.request)) {
    throw misuse(`A system commit's request ID is invalid. ${REQUEST_ID_RULE}.`);
  }
  const space = decodeSpaceRow(conn.prepare(SQL.space).get());
  const system = conn.prepare(SQL.systemActor).get()?.["id"];
  if (!isId(system, "ac")) {
    throw new StorageError("SPACE_INVALID", "The space has no system actor");
  }
  const seq = space.lastSeq + 1;
  if (!inRange(seq, "seq")) {
    throw new StorageError("STORAGE_CONSTRAINT", "The space has used every commit number");
  }
  // The commit's instant: `now`, or the newest commit's when the clock stepped back (A1 3.9).
  if (!inRange(commit.now, "instant")) throw misuse("The clock gave an instant outside its range");
  const previous = conn.prepare(SQL.lastAt).get()?.["at"] ?? 0;
  if (!inRange(previous, "instant")) throw invalidValue("commits", "at");
  const at = Math.max(commit.now, previous);
  const id = newId("op", commit.random);
  conn.prepare(SQL.insert).run({
    seq,
    id,
    epoch: commit.epoch,
    incarnation: commit.incarnation,
    at,
    actor: system,
    scope: SYSTEM_SCOPE,
    machine: commit.machine,
    origin: commit.origin,
    request: commit.request,
    kind: commit.kind,
    ops: JSON.stringify(commit.ops),
  });
  conn.prepare(SQL.lastSeq).run({ seq });
  return { seq, id, at };
}

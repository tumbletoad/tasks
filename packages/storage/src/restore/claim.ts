// A claim (A1 3.18 "Claims and new incarnations", A6 3.5): a new random authority incarnation and a
// new epoch, in one commit. The new epoch is one more than the highest epoch known on this machine:
// the copy's own, every epoch in its lineage, and what the caller knows besides (the live space a
// restore in place replaces, and `spaces_seen` once machine-local state exists, M1.08). The lineage
// gains `{incarnation, epoch, kind, parent: {incarnation, through_seq}, machine_id, at}`, whose
// parent is the copy's incarnation at its last commit. So two claims of one backup make two
// incarnations, and a base or cursor from before the claim no longer matches.
//
// Two kinds: `restore_claim`, which a restore in place makes in its staging folder before the swap,
// and `claim`, which makes a space this machine does not write its own where it is: a read-only
// copy (a backup restored into a new folder), or a space another machine or an earlier install
// wrote. Either ends the read-only copy state: the same transaction clears `space.transfer`, where a
// restore into a new folder marks the copy (restore.ts), so the claim and the end of the copy state
// commit together or not at all.
//
// A copy comes from an earlier state, so its counter of task references may stand below references
// this machine has given out since in the space elsewhere. The claim raises the counter to the
// caller's `refFloor`, in its own commit, so a reference such as M-14 never names a second task.
//
// The claim commit is the first of the new incarnation: its seq is `last_seq + 1`, and
// `authority_since` is that seq. It is a system commit of kind `ops` with one `space.claim`
// operation, written by writeSystemCommit (tree/system.ts).
import type { Connection } from "../driver.ts";
import { misuse, StorageError } from "../errors.ts";
import { isId, newId, type Id, type RandomSource } from "../ids.ts";
import { manifestFor, writeManifest } from "../manifest.ts";
import { stepPosition } from "../migrate/steps.ts";
import { decodeSpaceRow, inRange, RANGES, type LineageEntry, type SpaceRow } from "../rows.ts";
import { encodeRevision, type SchemaStep } from "../schema.ts";
import type { OpenedSpace } from "../space.ts";
import { writeSystemCommit } from "../tree/system.ts";

export interface ClaimOptions {
  kind: "claim" | "restore_claim";
  /** This machine: the new authority. */
  machineId: Id<"m">;
  /** Epochs known on this machine besides the copy's own and its lineage's. */
  knownEpochs?: readonly number[];
  /**
   * The lowest next task reference the claimed space may give: one past the highest this machine
   * gave out in the space elsewhere (the live space a restore replaces, other copies). The claim
   * raises the copy's counter to it, so no reference is given to a second task.
   */
  refFloor?: number;
  /** Milliseconds since 1970. */
  now: number;
  random: RandomSource;
}

export interface Claim {
  epoch: number;
  incarnation: Id<"ai">;
  /** The claim's commit. */
  seq: number;
  parent: { incarnation: Id<"ai">; through_seq: number };
  space: SpaceRow;
}

const SPACE = "SELECT * FROM space WHERE one = 1";

/** Whether `machineId` may claim the space: a read-only copy, or a space another machine writes. */
export const claimable = (space: SpaceRow, machineId: Id<"m">): boolean =>
  space.transfer !== null || space.authority.machineId !== machineId;

/**
 * Claims the space that `opened` holds as its writer (opened with `read_only_copy` and
 * `older_revision` allowed, under its process's claim: the storage worker's claimSpace), then
 * rewrites space.json. Once the claim committed it is the result: a space.json that cannot be
 * written, or a crash before it is, leaves a stale one, which the next writer's open rebuilds from
 * the database. The caller closes the connection.
 */
export function claimCopy(
  opened: OpenedSpace,
  options: Omit<ClaimOptions, "kind"> & { appVersion: string; steps: readonly SchemaStep[] },
): Claim {
  if (opened.role !== "writer" || !claimable(opened.space, options.machineId)) {
    throw misuse("Only a read-only copy or another machine's space is claimed");
  }
  const position = stepPosition(options.steps, encodeRevision(opened.revision));
  if (position.state !== "known") throw misuse("The writer opened a revision it does not know");
  const claim = claimSpace(opened.conn, { ...options, kind: "claim" });
  try {
    writeManifest(opened.folder, manifestFor(claim.space, position.step, options.appVersion));
  } catch {
    // The next writer's open rebuilds it.
  }
  return claim;
}

/** Claims the space on `conn`, a writer connection, in one IMMEDIATE transaction. */
export function claimSpace(conn: Connection, options: ClaimOptions): Claim {
  return conn.transaction("immediate", () => claimInTransaction(conn, options));
}

/**
 * The claim's writes, inside the caller's write transaction on `conn`: claimSpace's body, which a
 * restore's first write also runs on its copy and takes back (mark.ts), so a copy that cannot be
 * claimed never restores or verifies.
 */
export function claimInTransaction(conn: Connection, options: ClaimOptions): Claim {
  if (!conn.inTransaction) throw misuse("A claim is written inside a write transaction");
  if (!isId(options.machineId, "m")) throw misuse("The machine ID is not an m_ ID");
  if (!inRange(options.now, "instant")) throw misuse("The clock gave an instant outside its range");
  for (const epoch of options.knownEpochs ?? []) {
    if (!inRange(epoch, "epoch")) throw misuse("A known epoch is outside its range");
  }
  const floor = options.refFloor;
  if (
    floor !== undefined &&
    (!Number.isSafeInteger(floor) || floor < RANGES.taskRef.min || floor > RANGES.taskRef.max + 1)
  ) {
    throw misuse("A reference floor is a next task reference");
  }
  const before = decodeSpaceRow(conn.prepare(SPACE).get());
  // The raised counter is part of the claim's operation, so its commit says what it changed.
  const nextRef = floor !== undefined && floor > before.nextRef ? floor : undefined;
  const known = [
    before.authority.epoch,
    ...before.lineage.incarnations.map((entry) => entry.epoch),
    ...(options.knownEpochs ?? []),
  ];
  const epoch = known.reduce((a, b) => Math.max(a, b), 0) + 1;
  if (!inRange(epoch, "epoch")) {
    throw new StorageError("STORAGE_CONSTRAINT", "The space's authority epochs are used up");
  }
  const incarnation = newId("ai", options.random);
  const parent = { incarnation: before.authority.incarnation, through_seq: before.lastSeq };
  const { seq, at } = writeSystemCommit(conn, {
    kind: "ops",
    origin: "system",
    // The new incarnation is random, so the request ID is unique in the system scope.
    request: `claim-${incarnation.slice(3)}`,
    ops: [
      {
        v: 1,
        op: "space.claim",
        target: before.spaceId,
        input: {
          kind: options.kind,
          epoch,
          incarnation,
          parent,
          ...(nextRef === undefined ? {} : { next_ref: nextRef }),
        },
      },
    ],
    epoch,
    incarnation,
    machine: options.machineId,
    now: options.now,
    random: options.random,
  });
  const entry: LineageEntry = {
    incarnation,
    epoch,
    kind: options.kind,
    parent,
    machine_id: options.machineId,
    at,
  };
  conn
    .prepare(
      `UPDATE space SET authority_machine = $machine, authority_epoch = $epoch,
         authority_incarnation = $incarnation, authority_since = $seq, lineage = $lineage,
         transfer = NULL, next_ref = $nextRef
       WHERE one = 1`,
    )
    .run({
      machine: options.machineId,
      epoch,
      incarnation,
      seq,
      nextRef: nextRef ?? before.nextRef,
      lineage: JSON.stringify({
        forked_from: before.lineage.forked_from,
        incarnations: [...before.lineage.incarnations, entry],
      }),
    });
  const space = decodeSpaceRow(conn.prepare(SPACE).get());
  return { epoch, incarnation, seq, parent, space };
}

// A request's results as its receipt keeps them, for good: one per slot, each with what it did and
// the version of the row it names. A command that stands for an operation of the service's fills
// its slot (`Command.slot`); one that names rows gives one result per row (`namedResults`).
import type { OpResult } from "../write/request.ts";
import type { RowEntity, Slot, Tx } from "./tx.ts";

const VERSION: Readonly<Record<Exclude<RowEntity, "task" | "preference">, string>> = {
  node: "SELECT version FROM nodes WHERE id = $id",
  page: "SELECT version FROM pages WHERE id = $id",
  note: "SELECT version FROM notes WHERE id = $id",
  source: "SELECT version FROM sources WHERE id = $id",
  link: "SELECT version FROM links WHERE id = $id",
  folder: "SELECT version FROM folders WHERE id = $id",
  launch: "SELECT version FROM launches WHERE id = $id",
  run: "SELECT version FROM runs WHERE id = $id",
};
const TASK_VERSION =
  "SELECT max(n.version, t.version) AS version FROM nodes n JOIN tasks t ON t.id = n.id " +
  "WHERE n.id = $id";
const PREFERENCE_VERSION = "SELECT version FROM preferences WHERE key = $key";

/**
 * The version a result gives of the row it names: the request's own commit when it wrote, else
 * the row's as it stands.
 */
export function versionOf(
  tx: Tx,
  row: { readonly entity: RowEntity; readonly id: string },
  status: string,
): number {
  if (status !== "unchanged" && status !== "existing") return tx.seq;
  const found =
    row.entity === "task"
      ? tx.get(TASK_VERSION, { id: row.id })
      : row.entity === "preference"
        ? tx.get(PREFERENCE_VERSION, { key: row.id })
        : tx.get(VERSION[row.entity], { id: row.id });
  return Number(found?.["version"] ?? 0);
}

/**
 * The results of one of the tree's own commands, by the rows it named: each with what it did (what
 * the command said, else what its writes did) and its version.
 */
export function namedResults(tx: Tx): OpResult[] {
  const did = tx.did(0, tx.mark);
  return tx.named.map((row, i) => {
    const status = row.status ?? did;
    return { i, status, id: row.id, version: versionOf(tx, row, status) };
  });
}

/** The results of a command that stands for operations: its slots, in order. */
export function slotResults(tx: Tx, slots: readonly Slot[]): OpResult[] {
  return slots.map((slot, i) => {
    // The operation a slot stands for is its commit's record's, not its result's.
    const { row, status: given, ...rest } = slot;
    delete (rest as { op?: string }).op;
    const span = tx.spans[i] ?? { from: 0, to: tx.mark };
    const status = given ?? tx.did(span.from, span.to);
    return { i, ...rest, status, version: versionOf(tx, row, status) };
  });
}

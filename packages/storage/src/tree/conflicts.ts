// A request's conflicts as its receipt keeps them, for good, and as a person reads them: each by
// the tree's table and its row's ID, a node's place as `under`, a page's with no task; a task's
// fields in the order of its row, or of the update that met them.
import { TASK_FIELDS } from "../write/fields.ts";
import type { TreeConflict, Tx } from "./tx.ts";

const SQL = {
  node: "SELECT id, kind FROM nodes WHERE id = $id",
} as const;

/** A task's fields in the order of its row, as its conflicts are named when no update orders them. */
export const TASK_ORDER: readonly string[] = Object.keys(TASK_FIELDS);
/** A task node's fields its row of fields does not have: a conflict on one is not named. */
const NODE_ONLY: ReadonlySet<string> = new Set(["for_agents", "color", "archived"]);

/** The conflicts of slot `i` met from `from` on, named and ordered (`order`: a task's fields). */
export function namedConflicts(tx: Tx, from: number, i: number, order: readonly string[]): void {
  const mine = tx.conflicts.splice(from);
  const kept: TreeConflict[] = [];
  for (const c of mine) {
    const task = c.entity === "nodes" && tx.get(SQL.node, { id: c.id })?.["kind"] === "task";
    if (task && NODE_ONLY.has(c.field)) continue;
    named(c, i);
    kept.push(c);
  }
  // A task's fields in order; each row's place among the others as it came.
  const rank = (c: TreeConflict) => {
    const at = order.indexOf(c.field);
    return c.task === undefined || at < 0 ? order.length : at;
  };
  const rows = [...new Set(kept.map((c) => `${c.entity}|${c.id}`))];
  kept.sort(
    (a, b) =>
      rows.indexOf(`${a.entity}|${a.id}`) - rows.indexOf(`${b.entity}|${b.id}`) ||
      rank(a) - rank(b),
  );
  tx.conflicts.push(...kept);
}

/**
 * The conflicts met from `from` on, each of the slot that met it (else `first`), named and ordered
 * slot by slot (`order`: a slot's task fields).
 */
export function slotConflicts(
  tx: Tx,
  from: number,
  first: number,
  order: (slot: number) => readonly string[],
): void {
  const mine = tx.conflicts.splice(from);
  const slots = [...new Set(mine.map((c) => c.op ?? first))].sort((a, b) => a - b);
  for (const slot of slots) {
    const at = tx.conflicts.length;
    tx.conflicts.push(...mine.filter((c) => (c.op ?? first) === slot));
    namedConflicts(tx, at, slot, order(slot));
  }
}

/** One conflict, of slot `i`, as a person reads it. */
function named(c: TreeConflict, i: number): void {
  c.op = i;
  if (c.entity === "pages") delete c.task;
  // Where a task or a project sits is `under`, as every tool names it.
  if (c.entity === "nodes" && c.field === "place") c.field = "under";
}

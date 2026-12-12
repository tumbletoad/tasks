// Undo's and Redo's own command for what no ordinary command writes back: a folder set, changed or
// cleared, with the folders that moved along, and a source moved, with the links that moved with
// it. Each row goes back by its ID, as the step's change rows kept it, so a folder stays on the
// computer it belongs to. Nothing on disk is touched.
import type { SqlValue } from "../driver.ts";
import { problem, type Check } from "./commands.ts";
import type { Command, Tx } from "./tx.ts";

/** The fields Undo writes back, by table, and the one that takes a new row back. */
const BACK = {
  folders: { fields: ["path", "deleted"], tombstone: "deleted" },
  sources: { fields: ["owner"], tombstone: undefined },
  links: { fields: ["removed"], tombstone: "removed" },
} as const;

type Table = keyof typeof BACK;

/** A row written back: `set` as the step's change rows kept it, or `gone`: a new one tombstoned. */
export interface Back {
  readonly entity: Table;
  readonly id: string;
  readonly set?: Readonly<Record<string, SqlValue>>;
  readonly gone?: true;
}

const SQL = {
  folders: "SELECT * FROM folders WHERE id = $id",
  sources: "SELECT * FROM sources WHERE id = $id",
  links: "SELECT * FROM links WHERE id = $id",
  /** Another live default folder of the owner on that computer. */
  otherFolder:
    "SELECT 1 FROM folders WHERE owner_id = $owner AND machine_id = $machine AND is_default = 1 " +
    "AND deleted_at IS NULL AND id <> $id",
} as const;

function writeBack(tx: Tx, { entity, id, set, gone }: Back): void {
  const row = tx.get(SQL[entity], { id }) ?? problem("NOT_FOUND", "The row is gone", "rows");
  const values: Record<string, SqlValue> =
    // The check lets `gone` through only for a table with a tombstone.
    gone === true ? { [BACK[entity].tombstone as string]: tx.at } : { ...set };
  if (entity === "folders" && values["deleted"] === null) {
    const other = tx.get(SQL.otherFolder, {
      owner: String(row["owner_id"]),
      machine: String(row["machine_id"]),
      id,
    });
    if (other !== undefined)
      problem("INVALID_TRANSITION", "It has another folder there now", "rows");
  }
  const node = String(
    entity === "sources" ? (values["owner"] ?? row["owner_id"]) : row["owner_id"],
  );
  tx.set(entity, id, node, values, false);
}

const rowBack: Command["run"] = (tx, input) => {
  if (!tx.history) problem("VALIDATION_FAILED", "No command of that name", "command");
  for (const row of input["rows"] as Back[]) writeBack(tx, row);
  return {};
};

const checkBack: Check = (f) => ({
  rows: f.each("rows", 1000).map((row) => {
    const entity = row.raw("entity");
    if (typeof entity !== "string" || !(entity in BACK))
      return row.fail("VALIDATION_FAILED", "Not a table Undo writes back", "entity");
    const { fields, tombstone }: { fields: readonly string[]; tombstone: string | undefined } =
      BACK[entity as Table];
    const set = row.raw("set");
    const gone = row.raw("gone") === true;
    if (gone && tombstone === undefined)
      row.fail("VALIDATION_FAILED", "Undo takes no row of this table back whole", "gone");
    if (!gone) {
      const whole =
        typeof set === "object" &&
        set !== null &&
        !Array.isArray(set) &&
        Object.entries(set).every(
          ([field, v]) =>
            fields.includes(field) && (v === null || ["string", "number"].includes(typeof v)),
        );
      if (!whole) row.fail("VALIDATION_FAILED", "Not a field Undo writes back", "set");
    }
    return { entity, id: row.name("id"), ...(gone ? { gone: true } : { set }) };
  }),
});

export const BACK_COMMANDS: Readonly<Record<string, Command>> = {
  "row.back": { check: checkBack, run: rowBack },
};

// Making a backup's private copy again from its tables when what is derived from them is damaged:
// its indexes and its search index. A damaged index cannot be dropped or reindexed in place,
// because SQLite reads the old index to free it. So the rows go into a new database instead, each
// table read through its own b-tree alone (NOT INDEXED), and every index, view and the search index
// is made there afresh.
//
// A table that reads without an error can still have lost rows: a damaged page header can hide
// some. So each table's count is compared with the count of each of its indexes that still reads
// (partial ones aside): an index that knows more rows than its table read means rows are gone, and
// the copy fails as damaged. An index that cannot be read, or knows fewer, is the damaged thing and
// decides nothing. Rows gone from a table and from every index of it alike are not seen; a table
// with no index of its own (`space`, one row) is compared with nothing.
//
// The driver refuses ATTACH, so the rows pass through statements. Triggers and the statistics
// tables are left out, as a restore drops them before its first write (snapshot.ts isDropped).
// Only for a backup of a space whose live database failed its check, on the person's word.
import { renameSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Connection, SqlValue } from "../driver.ts";
import { StorageError } from "../errors.ts";
import { createEmptyFile, FILE_MODE, fsCall, removeQuietly, temporaryTag } from "../files.ts";
import { openReader, openWriter } from "../open.ts";
import type { SchemaStep } from "../schema.ts";
import { remakeSearchIndex } from "../search/remake.ts";
import { isSearchObject } from "../search/tables.ts";
import { AUTO_VACUUM_INCREMENTAL } from "../space.ts";
import type { CheckedDriver } from "../startup-check.ts";
import { BACKUP_TEMP_PREFIX } from "./sidecar.ts";
import { ALL_OBJECTS, isDropped, TABLE_NAME } from "./snapshot.ts";

interface SchemaRow {
  type: unknown;
  name: unknown;
  tbl_name: unknown;
  sql: unknown;
}

/** A name of the copy's own schema, quoted; one TTasks's steps could not make is refused. */
function quoted(name: string): string {
  if (!TABLE_NAME.test(name)) {
    throw new StorageError("SPACE_INVALID", "The database has a name that is not a space's");
  }
  return `"${name}"`;
}

/** The objects the new database makes from the copy's own statements, search and triggers aside. */
function ownObjects(conn: Connection): { type: string; name: string; sql: string }[] {
  return conn
    .prepare(ALL_OBJECTS)
    .all<SchemaRow>()
    .filter(
      (row) =>
        typeof row.name === "string" &&
        typeof row.sql === "string" &&
        !row.name.startsWith("sqlite_") &&
        !isDropped(row.type, row.name) &&
        !isSearchObject(row.name, row.tbl_name),
    )
    .map((row) => ({ type: String(row.type), name: String(row.name), sql: String(row.sql) }));
}

/**
 * Copies the rows of `table`, by its own b-tree, from `from` into the same table on `to`, and
 * returns how many it copied.
 */
function copyRows(from: Connection, to: Connection, table: string, withoutRowid: boolean): number {
  const columns = to
    .prepare(`SELECT name FROM pragma_table_info('${quoted(table).slice(1, -1)}')`)
    .all<{ name: string }>()
    .map((c) => c.name);
  const names = withoutRowid ? columns : ["rowid", ...columns];
  const list = names.map((n) => (n === "rowid" ? "rowid" : quoted(n))).join(", ");
  const read = from.prepare(`SELECT ${list} FROM ${quoted(table)} NOT INDEXED`);
  const params = names.map((_, i) => `$c${String(i)}`);
  const write = to.prepare(`INSERT INTO ${quoted(table)} (${list}) VALUES (${params.join(", ")})`);
  let copied = 0;
  for (const row of read.iterate<Record<string, SqlValue>>()) {
    const bound: Record<string, SqlValue> = {};
    names.forEach((name, i) => {
      bound[`c${String(i)}`] = row[name] ?? null;
    });
    write.run(bound);
    copied += 1;
  }
  return copied;
}

/**
 * Whether an index of `table` that still reads knows more rows than `copied`: rows are gone. Each
 * index counts a column it holds (the row ID, or a table without one its first key column), as
 * SQLite answers a bare count(*) from whichever index is smallest, whatever INDEXED BY names.
 */
function indexKnowsMore(
  from: Connection,
  table: string,
  withoutRowid: boolean,
  copied: number,
): boolean {
  const name = quoted(table).slice(1, -1);
  const key = withoutRowid
    ? quoted(
        String(
          from.prepare(`SELECT name FROM pragma_table_info('${name}') WHERE pk = 1`).get()?.[
            "name"
          ],
        ),
      )
    : "rowid";
  const indexes = from
    .prepare(`SELECT name FROM pragma_index_list('${name}') WHERE partial = 0`)
    .all<{ name: string }>()
    .map((i) => quoted(i.name));
  for (const index of indexes) {
    let known: number;
    try {
      known = Number(
        from.prepare(`SELECT count(${key}) AS n FROM ${quoted(table)} INDEXED BY ${index}`).get()?.[
          "n"
        ],
      );
    } catch {
      continue;
    }
    if (known > copied) return true;
  }
  return false;
}

/**
 * Makes the database file `copy`, a backup's private copy that failed its check, again from its
 * tables, in its place. Throws STORAGE_CORRUPT when a table cannot be read whole or an index knows
 * rows its table lost, and then leaves `copy` as it was. The file must be a private copy: nothing
 * else may have it open.
 */
export function rebuildCopy(
  checked: CheckedDriver,
  copy: string,
  steps: readonly SchemaStep[],
  busyTimeoutMs?: number,
): void {
  const timeout = busyTimeoutMs === undefined ? {} : { busyTimeoutMs };
  const fresh = join(dirname(copy), `${BACKUP_TEMP_PREFIX}${temporaryTag()}.db`);
  const from = openReader(checked, copy, timeout);
  let to: Connection | undefined;
  try {
    fsCall(() => {
      createEmptyFile(fresh, FILE_MODE);
    });
    to = openWriter(checked, fresh, { ...timeout, formatPragmas: [AUTO_VACUUM_INCREMENTAL] });
    const target = to;
    const objects = ownObjects(from);
    const withoutRowid = new Set(
      from
        .prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND wr = 1")
        .all<{ name: string }>()
        .map((t) => t.name),
    );
    const hasSequence =
      from.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_sequence'").get() !==
      undefined;
    const sequence = hasSequence
      ? from.prepare("SELECT name, seq FROM sqlite_sequence").all<Record<string, SqlValue>>()
      : [];
    // Tables fill one after another, so a row may name one not copied yet: the keys are checked
    // once every table is in.
    target.pragma("foreign_keys", "OFF");
    target.transaction("immediate", () => {
      target.pragma("application_id", Number(from.pragma("application_id")));
      target.pragma("user_version", Number(from.pragma("user_version")));
      const tables = objects.filter((o) => o.type === "table");
      for (const table of tables) target.exec(table.sql);
      for (const table of tables) {
        const rowless = withoutRowid.has(table.name);
        const copied = copyRows(from, target, table.name, rowless);
        if (indexKnowsMore(from, table.name, rowless, copied)) {
          throw new StorageError("STORAGE_CORRUPT", "Rows of the copy's tables are gone");
        }
      }
      for (const object of objects) {
        if (object.type === "index" || object.type === "view") target.exec(object.sql);
      }
      if (sequence.length > 0) {
        target.exec("DELETE FROM sqlite_sequence");
        const put = target.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ($name, $seq)");
        for (const row of sequence) put.run({ name: row["name"] ?? null, seq: row["seq"] ?? null });
      }
      remakeSearchIndex(checked, target, steps);
      if (target.prepare("PRAGMA foreign_key_check").get() !== undefined) {
        throw new StorageError("STORAGE_CORRUPT", "The copy's rows do not hold together");
      }
    });
  } catch (error) {
    to?.close();
    to = undefined;
    removeQuietly(fresh);
    removeQuietly(`${fresh}-wal`);
    removeQuietly(`${fresh}-shm`);
    throw error instanceof StorageError
      ? error
      : new StorageError("STORAGE_CORRUPT", "The copy could not be made again from its tables");
  } finally {
    from.close();
    to?.close();
    removeQuietly(`${copy}-wal`);
    removeQuietly(`${copy}-shm`);
  }
  removeQuietly(`${fresh}-wal`);
  removeQuietly(`${fresh}-shm`);
  fsCall(() => {
    renameSync(fresh, copy);
  });
}

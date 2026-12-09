// The files a space's database names: what a backup carries, a verification checks and a restore
// brings back. A database from before attachments names none.
import { join } from "node:path";
import type { Connection } from "../driver.ts";
import type { MissingFile } from "../errors.ts";
import { DATABASE_FILE } from "../manifest.ts";
import { openReader } from "../open.ts";
import type { CheckedDriver } from "../startup-check.ts";

/** A file as the rows name it: by its hash, with its size. */
export interface NamedFile {
  readonly sha256: string;
  readonly size: number;
}

/** Whether the database has the table of attached files: one from before them does not. */
export const hasAttachments = (conn: Connection): boolean =>
  conn
    .prepare(
      "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name = 'attachments'",
    )
    .get()?.["n"] === 1;

/** Each file the database's rows name, once. */
export function namedFiles(conn: Connection): NamedFile[] {
  if (!hasAttachments(conn)) return [];
  return conn
    .prepare("SELECT DISTINCT sha256, size FROM attachments ORDER BY sha256")
    .all()
    .map((row) => ({ sha256: String(row["sha256"]), size: Number(row["size"]) }));
}

/** The rows whose file is one of `lost`, each by its name, in the order of their names. */
export function missingFiles(conn: Connection, lost: Iterable<string>): MissingFile[] {
  const hashes = [...lost];
  if (hashes.length === 0) return [];
  return conn
    .prepare(
      "SELECT name, sha256 FROM attachments WHERE sha256 IN (SELECT value FROM json_each($lost)) " +
        "ORDER BY name, id",
    )
    .all({ lost: JSON.stringify(hashes) })
    .map((row) => ({ name: String(row["name"]), sha256: String(row["sha256"]) }));
}

/**
 * The names the rows of the space at `folder` give the files `lost` (a backup's `lost_files`),
 * once each, in the order of their names.
 */
export function lostNames(
  checked: CheckedDriver,
  folder: string,
  lost: readonly string[],
): string[] {
  if (lost.length === 0) return [];
  const conn = openReader(checked, join(folder, DATABASE_FILE));
  try {
    return [...new Set(missingFiles(conn, lost).map((f) => f.name))];
  } finally {
    conn.close();
  }
}

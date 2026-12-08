// The files a space's database names: what a backup carries, a verification checks and a restore
// brings back. A database from before attachments names none.
import type { Connection } from "../driver.ts";

/** A file as the rows name it: by its hash, with its size. */
export interface NamedFile {
  readonly sha256: string;
  readonly size: number;
}

/** An attached file a restore could not bring back: the name it is shown by, and its hash. */
export interface MissingFile {
  readonly name: string;
  readonly sha256: string;
}

const hasAttachments = (conn: Connection): boolean =>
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

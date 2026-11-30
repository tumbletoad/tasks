// A space or a backup as an older build left it, for the tests of its refusal. This build makes it
// as a tree, then writes the older revision where the refusal reads it: the database file's header
// (bytes 60 to 63, SQLite's user_version) and space.json's format, or a backup's sidecar. No code of
// the older storage makes it, and the refusal reads nothing else before it refuses. Exported as
// @ttasks/storage/older-format for other packages' tests. Fixture data only.
import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DATA_SUFFIX, SIDECAR_SUFFIX } from "../src/backup/sidecar.ts";
import { DATABASE_FILE, MANIFEST_FILE } from "../src/manifest.ts";
import { encodeRevision } from "../src/schema.ts";

/** A revision of the older storage: 0.1 to 0.6. */
export interface OlderRevision {
  readonly major: 0;
  readonly minor: 1 | 2 | 3 | 4 | 5 | 6;
}

/** The last revision of the older storage: what a 0.6 build wrote. */
export const OLDER_REVISION: OlderRevision = { major: 0, minor: 6 };

/** SQLite's header field PRAGMA user_version reads: four bytes, big-endian. */
const USER_VERSION_AT = 60;

/** A JSON file written back with one more field, as its writer writes it. */
function rewrite(file: string, fields: Record<string, unknown>): void {
  const json = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  writeFileSync(file, `${JSON.stringify({ ...json, ...fields }, null, 2)}\n`);
}

/**
 * Gives the space in `folder`, closed, an older revision (0.6 unless named): its database header
 * and space.json say it. The rest of the file is this build's, which the refusal never reaches.
 */
export function markOlder(folder: string, revision: OlderRevision = OLDER_REVISION): void {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(encodeRevision(revision));
  const fd = openSync(join(folder, DATABASE_FILE), "r+");
  try {
    writeSync(fd, header, 0, 4, USER_VERSION_AT);
  } finally {
    closeSync(fd);
  }
  rewrite(join(folder, MANIFEST_FILE), { format: revision });
}

/** Gives the backup `file` (its `.db.gz`) an older revision (0.6 unless named) in its sidecar. */
export function markOlderBackup(file: string, revision: OlderRevision = OLDER_REVISION): void {
  const sidecar = join(dirname(file), `${basename(file, DATA_SUFFIX)}${SIDECAR_SUFFIX}`);
  rewrite(sidecar, { user_version: encodeRevision(revision) });
}

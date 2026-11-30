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

/** The last revision of the older storage: what a 0.6 build wrote. */
export const OLDER_REVISION = { major: 0, minor: 6 } as const;

/** SQLite's header field PRAGMA user_version reads: four bytes, big-endian. */
const USER_VERSION_AT = 60;

/**
 * Gives the space in `folder`, closed, the older revision: its database header and space.json say
 * 0.6. The rest of the file is this build's, which the refusal never reaches.
 */
export function markOlder(folder: string): void {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(encodeRevision(OLDER_REVISION));
  const fd = openSync(join(folder, DATABASE_FILE), "r+");
  try {
    writeSync(fd, header, 0, 4, USER_VERSION_AT);
  } finally {
    closeSync(fd);
  }
  const manifest = join(folder, MANIFEST_FILE);
  const json = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, unknown>;
  writeFileSync(manifest, `${JSON.stringify({ ...json, format: OLDER_REVISION }, null, 2)}\n`);
}

/** Gives the backup `file` (its `.db.gz`) an older build's revision in its sidecar. */
export function markOlderBackup(file: string): void {
  const sidecar = join(dirname(file), `${basename(file, DATA_SUFFIX)}${SIDECAR_SUFFIX}`);
  const json = JSON.parse(readFileSync(sidecar, "utf8")) as Record<string, unknown>;
  writeFileSync(
    sidecar,
    `${JSON.stringify({ ...json, user_version: encodeRevision(OLDER_REVISION) }, null, 2)}\n`,
  );
}

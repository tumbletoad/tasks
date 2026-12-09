// 1.2: files attached to a note or to a run's request. A row names one file of the space's store
// (`attachments/sha256/<first two hex>/<hash>`, attachments/store.ts) by its content's SHA-256, and
// the node it belongs to. A row never changes and is never removed: the file shows and hides with
// its note or its run's node, and stays in the space, as a text's replaced words do.
import { ATTACHMENT_MAX_BYTES } from "@ttasks/contracts/limits";
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, type SchemaStep } from "../src/schema.ts";
import { ONE_LINE, VERSIONS } from "../src/tree/schema.ts";
import { NODE_LAUNCHES_STEP, NODE_LAUNCHES_USER_VERSION } from "./1001-node-launches.ts";

const ATTACHMENTS_FORMAT = { major: 1, minor: 2 } as const;

const STATEMENTS: readonly string[] = [
  `CREATE TABLE attachments (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES nodes(id),
  note_id TEXT REFERENCES notes(id), run_id TEXT REFERENCES runs(id),
  name TEXT NOT NULL CHECK (length(name) >= 1) ${ONE_LINE("name", 255)},
  type TEXT NOT NULL CHECK (length(type) BETWEEN 1 AND 100),
  size INTEGER NOT NULL CHECK (size BETWEEN 0 AND ${String(ATTACHMENT_MAX_BYTES)}),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  created_at INTEGER NOT NULL, created_by TEXT NOT NULL REFERENCES actors(id),
  ${VERSIONS},
  CHECK (note_id IS NULL OR run_id IS NULL)
) STRICT`,
  "CREATE INDEX attachments_note ON attachments(note_id) WHERE note_id IS NOT NULL",
  "CREATE INDEX attachments_run ON attachments(run_id) WHERE run_id IS NOT NULL",
  "CREATE INDEX attachments_file ON attachments(sha256)",
];

function up(conn: Connection): void {
  for (const statement of STATEMENTS) conn.exec(statement);
}

function verify(conn: Connection): void {
  const made = conn
    .prepare(
      "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name = 'attachments'",
    )
    .get<{ n: number }>()?.n;
  if (made !== 1) throw new StorageError("SPACE_INVALID", "The attachments table is not there");
}

export const ATTACHMENTS_STEP: SchemaStep = {
  id: 1002,
  from: NODE_LAUNCHES_USER_VERSION,
  revision: ATTACHMENTS_FORMAT,
  // A build of 1.1 refuses a table it does not know: it cannot read this.
  kind: "breaking",
  format: ATTACHMENTS_FORMAT,
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: false,
  tables: [...NODE_LAUNCHES_STEP.tables, "attachments"],
  up,
  verify,
};

/** The user_version of a space at this step. */
export const ATTACHMENTS_USER_VERSION = encodeRevision(ATTACHMENTS_FORMAT);

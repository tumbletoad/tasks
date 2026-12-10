// 1.4: an agent's routine keeps what each of its runs starts with besides its agent: the model, its
// effort, the options and the access the person chose, as JSON. None is the app's own, and full
// access, as every routine ran before.
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, type SchemaStep } from "../src/schema.ts";
import { BLOCKED_STEP, BLOCKED_USER_VERSION } from "./1003-blocked.ts";

const ROUTINE_CHOICE_FORMAT = { major: 1, minor: 4 } as const;

function up(conn: Connection): void {
  conn.exec(
    "ALTER TABLE routines ADD COLUMN choice TEXT " +
      "CHECK (choice IS NULL OR (json_valid(choice) AND instance IS NOT NULL))",
  );
}

function verify(conn: Connection): void {
  const has = conn
    .prepare("SELECT count(*) AS n FROM pragma_table_info('routines') WHERE name = 'choice'")
    .get<{ n: number }>()?.n;
  if (has !== 1) throw new StorageError("SPACE_INVALID", "The routines table has no choice");
}

export const ROUTINE_CHOICE_STEP: SchemaStep = {
  id: 1004,
  from: BLOCKED_USER_VERSION,
  revision: ROUTINE_CHOICE_FORMAT,
  // A build of 1.3 refuses a column it does not know: it cannot read this.
  kind: "breaking",
  format: ROUTINE_CHOICE_FORMAT,
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: false,
  tables: BLOCKED_STEP.tables,
  up,
  verify,
};

/** The user_version of a space at this step. */
export const ROUTINE_CHOICE_USER_VERSION = encodeRevision(ROUTINE_CHOICE_FORMAT);

// 1.5: a picture keeps the size it is shown at, read from its header when it is attached, so the
// page gives it its box before its bytes arrive. A picture attached before has none and keeps a
// fixed frame.
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, type SchemaStep } from "../src/schema.ts";
import { ROUTINE_CHOICE_STEP, ROUTINE_CHOICE_USER_VERSION } from "./1004-routine-choice.ts";

const PICTURE_SIZE_FORMAT = { major: 1, minor: 5 } as const;

const SIDE = "BETWEEN 1 AND 2147483647";

function up(conn: Connection): void {
  conn.exec(
    `ALTER TABLE attachments ADD COLUMN width INTEGER CHECK (width IS NULL OR width ${SIDE})`,
  );
  conn.exec(
    "ALTER TABLE attachments ADD COLUMN height INTEGER " +
      `CHECK ((height IS NULL) = (width IS NULL) AND (height IS NULL OR height ${SIDE}))`,
  );
}

function verify(conn: Connection): void {
  const has = conn
    .prepare(
      "SELECT count(*) AS n FROM pragma_table_info('attachments') WHERE name IN ('width', 'height')",
    )
    .get<{ n: number }>()?.n;
  if (has !== 2) throw new StorageError("SPACE_INVALID", "The attachments table has no size");
}

export const PICTURE_SIZE_STEP: SchemaStep = {
  id: 1005,
  from: ROUTINE_CHOICE_USER_VERSION,
  revision: PICTURE_SIZE_FORMAT,
  // A build of 1.4 refuses a column it does not know: it cannot read this.
  kind: "breaking",
  format: PICTURE_SIZE_FORMAT,
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: false,
  tables: ROUTINE_CHOICE_STEP.tables,
  up,
  verify,
};

/** The user_version of a space at this step. */
export const PICTURE_SIZE_USER_VERSION = encodeRevision(PICTURE_SIZE_FORMAT);

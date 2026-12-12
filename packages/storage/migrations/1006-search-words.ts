// 1.6: the search index lists its own words (`search_words`, FTS5's vocabulary of `search_fts`),
// so a search that finds nothing can name the words close to what was typed. The table stores
// nothing: it reads the index, and a restore or an export makes it again with the index.
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { encodeRevision, type SchemaStep } from "../src/schema.ts";
import { SEARCH_WORDS } from "../src/search/tables.ts";
import { PICTURE_SIZE_STEP, PICTURE_SIZE_USER_VERSION } from "./1005-picture-size.ts";

const SEARCH_WORDS_FORMAT = { major: 1, minor: 6 } as const;

function up(conn: Connection): void {
  conn.exec(`CREATE VIRTUAL TABLE ${SEARCH_WORDS} USING fts5vocab(search_fts, row)`);
}

function verify(conn: Connection): void {
  const has = conn
    .prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name = $name")
    .get<{ n: number }>({ name: SEARCH_WORDS })?.n;
  if (has !== 1) throw new StorageError("SPACE_INVALID", "The search index lists no words");
}

export const SEARCH_WORDS_STEP: SchemaStep = {
  id: 1006,
  from: PICTURE_SIZE_USER_VERSION,
  revision: SEARCH_WORDS_FORMAT,
  // A build of 1.5 reads every table it knows: the new one is the index's, which it never reads.
  kind: "additive",
  format: SEARCH_WORDS_FORMAT,
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: false,
  tables: [...PICTURE_SIZE_STEP.tables, SEARCH_WORDS],
  up,
  verify,
};

/** The user_version of a space at this step. */
export const SEARCH_WORDS_USER_VERSION = encodeRevision(SEARCH_WORDS_FORMAT);

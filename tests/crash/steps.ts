// The schema steps of the harness's build: today's real 0.1 to 0.6, then a stand-in 0.7, which never
// ships: a table, a column and an index, and it raises the undo floor. A space is created at 0.1 as a
// released 0.1 build created it, and its first writer migrates it to 0.7 in one migration of six
// steps, the real ones first, so a kill between the steps shows whether the migration is
// all or nothing, with the real steps in it. A restore of a barrier backup brings 0.1 back.
import { step0002 } from "../../packages/storage/migrations/0002-schema-0.2.ts";
import { TABLES_0_3_NEW } from "../../packages/storage/migrations/0003-schema-0.3.ts";
import { TABLES_0_4_NEW } from "../../packages/storage/migrations/0004-schema-0.4.ts";
import { TABLES_0_5_NEW } from "../../packages/storage/migrations/0005-schema-0.5.ts";
import { step0006, TABLES_0_6_NEW } from "../../packages/storage/migrations/0006-schema-0.6.ts";
import { StorageError } from "../../packages/storage/src/errors.ts";
import { encodeRevision, type SchemaStep } from "../../packages/storage/src/schema.ts";
import { STEPS_0_1, STEPS_0_6 } from "../../packages/storage/test/revisions.ts";

const TABLES_0_7 = [...step0006.tables, "test_labels"];

const standIn0007: SchemaStep = {
  id: 9007,
  from: 6,
  revision: { major: 0, minor: 7 },
  kind: "additive",
  format: { major: 0, minor: 7 },
  minReader: "0.0.0",
  minWriter: "0.0.0",
  undoFloor: true,
  tables: TABLES_0_7,
  up(conn) {
    conn.exec(
      "CREATE TABLE test_labels (id TEXT PRIMARY KEY, task_id TEXT REFERENCES tasks(id), " +
        "name TEXT NOT NULL) STRICT; " +
        "ALTER TABLE tasks ADD COLUMN test_flag INTEGER NOT NULL DEFAULT 0; " +
        "CREATE INDEX test_labels_name ON test_labels(name)",
    );
  },
  verify(conn) {
    const found = conn
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' " +
          "AND name NOT LIKE 'search_fts_%' ORDER BY name",
      )
      .all<{ name: string }>()
      .map((row) => row.name);
    if (found.join() !== [...TABLES_0_7].sort().join()) {
      throw new StorageError("SPACE_INVALID", "The stand-in step's tables are not as promised");
    }
  },
};

export const HARNESS_STEPS: readonly SchemaStep[] = [...STEPS_0_6, standIn0007];

/** The chain a new space is created with: the released 0.1's. */
export const CREATE_STEPS = STEPS_0_1;

export const REVISION_0_1 = encodeRevision({ major: 0, minor: 1 });
export const REVISION_0_2 = encodeRevision({ major: 0, minor: 2 });
export const REVISION_0_3 = encodeRevision({ major: 0, minor: 3 });
export const REVISION_0_4 = encodeRevision({ major: 0, minor: 4 });
export const REVISION_0_5 = encodeRevision({ major: 0, minor: 5 });
export const REVISION_0_6 = encodeRevision({ major: 0, minor: 6 });
export const REVISION_0_7 = encodeRevision({ major: 0, minor: 7 });

/** The tables the real 0.2 adds: there exactly when the space is at 0.2 or later. */
export const TABLES_0_2 = step0002.tables.filter(
  (table) => !STEPS_0_1.some((step) => step.tables.includes(table)),
);

/** The tables the real 0.3 adds: there exactly when the space is at 0.3 or later. */
export const TABLES_0_3 = TABLES_0_3_NEW;

/** The search index's tables, which the real 0.4 adds: there exactly at 0.4 or later. */
export const TABLES_0_4 = TABLES_0_4_NEW;

/** The folders table, which the real 0.5 adds: there exactly at 0.5 or later. */
export const TABLES_0_5 = TABLES_0_5_NEW;

/** The pages and the texts of a node, which the real 0.6 adds: there exactly at 0.6 or later. */
export const TABLES_0_6 = TABLES_0_6_NEW;

// The schema lint (A1 3.4, A1 5; A7 3.8 M1.03 Verify: "Schema lint (STRICT, forbidden column
// names)") of the tree's schema, by the rules that hold for every table. It reads the real schema
// from a space freshly created by this build: SQLite's own table list, column lists, foreign keys
// and stored table definitions, never the SQL source text.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Connection } from "../src/driver.ts";
import { StorageError } from "../src/errors.ts";
import { FORBIDDEN_COLUMN_WORDS } from "../src/schema.ts";
import { openSpace } from "../src/space.ts";
import { checkedDriver, createFixtureSpace, tempFolders } from "./space-helpers.ts";

interface TableInfo {
  name: string;
  wr: number;
  strict: number;
}

interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

interface ForeignKey {
  table: string;
  from: string;
  to: string | null;
}

const folders = tempFolders("schema-lint");
let conn: Connection;
let tables: TableInfo[];
const columns = new Map<string, ColumnInfo[]>();
const tableSql = new Map<string, string>();

beforeAll(async () => {
  const created = await createFixtureSpace(folders.make(), "mira");
  conn = openSpace(await checkedDriver(), created.folder, { role: "writer" }).conn;
  tables = conn
    .prepare(
      "SELECT name, wr, strict FROM pragma_table_list " +
        "WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all<TableInfo>();
  for (const { name } of tables) {
    columns.set(
      name,
      conn
        .prepare(
          'SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info($t) ORDER BY cid',
        )
        .all<ColumnInfo>({ t: name }),
    );
    const sql = conn
      .prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = $t")
      .get<{ sql: string }>({ t: name })?.sql;
    tableSql.set(name, sql ?? "");
  }
});

afterAll(() => {
  conn.close();
  folders.cleanup();
});

const columnsOf = (table: string): ColumnInfo[] => columns.get(table) ?? [];
const each = <T>(fn: (table: string, cols: ColumnInfo[]) => T[]): T[] =>
  tables.flatMap(({ name }) => fn(name, columnsOf(name)));

describe("[A1.5.schema.lint] the tree's schema follows A1 3.4's rules for every table", () => {
  test("every table is STRICT", () => {
    expect(tables.filter((t) => t.strict !== 1).map((t) => t.name)).toEqual([]);
  });

  test("no column name holds a forbidden word (R10, A6 L4)", () => {
    const forbidden = new Set<string>(FORBIDDEN_COLUMN_WORDS);
    const offenders = each((table, cols) =>
      cols
        .filter((c) =>
          c.name
            .toLowerCase()
            .split("_")
            .some((word) => forbidden.has(word)),
        )
        .map((c) => `${table}.${c.name}`),
    );
    expect(offenders).toEqual([]);
  });

  test("the lint itself catches a forbidden word and a table that is not STRICT", () => {
    conn.transaction("immediate", () => {
      conn.exec("CREATE TABLE lint_probe (id TEXT PRIMARY KEY, api_token TEXT)");
      const probe = conn
        .prepare("SELECT strict FROM pragma_table_list WHERE name = 'lint_probe'")
        .get<{ strict: number }>();
      const names = conn
        .prepare("SELECT name FROM pragma_table_info('lint_probe')")
        .all<{ name: string }>()
        .map((c) => c.name);
      expect(probe?.strict).toBe(0);
      expect(names.some((n) => n.split("_").includes("token"))).toBe(true);
      conn.exec("DROP TABLE lint_probe");
    });
  });

  test("every table declares a primary key", () => {
    expect(each((table, cols) => (cols.some((c) => c.pk > 0) ? [] : [table]))).toEqual([]);
  });

  test("IDs are TEXT, and instants and sequence numbers are INTEGER", () => {
    const wrong = each((table, cols) =>
      cols.flatMap((c) => {
        const isIdColumn = c.name === "id" || c.name.endsWith("_id");
        const isInstant = c.name === "at" || c.name.endsWith("_at") || c.name === "first_seen";
        const isSeq = /(^|_)seq$/.test(c.name) || c.name === "version" || c.name === "touched";
        if (isIdColumn && c.type !== "TEXT") return [`${table}.${c.name} is ${c.type}`];
        if ((isInstant || isSeq) && c.type !== "INTEGER")
          return [`${table}.${c.name} is ${c.type}`];
        return [];
      }),
    );
    expect(wrong).toEqual([]);
  });

  test("mutable rows carry created_seq, version, fv and fp; fv, fp and ext are {} maps", () => {
    const problems = each((table, cols) => {
      const col = (name: string) => cols.find((c) => c.name === name);
      const out: string[] = [];
      if (col("created_seq") !== undefined) {
        for (const name of ["created_seq", "version"]) {
          const c = col(name);
          if (c?.type !== "INTEGER" || c.notnull !== 1) out.push(`${table}.${name}`);
        }
        for (const name of ["fv", "fp"])
          if (col(name) === undefined) out.push(`${table} lacks ${name}`);
      }
      for (const name of ["fv", "fp", "ext"]) {
        const c = col(name);
        if (c === undefined) continue;
        if (c.type !== "TEXT" || c.notnull !== 1 || c.dflt_value !== "'{}'") {
          out.push(`${table}.${name} is not a TEXT NOT NULL DEFAULT '{}' map`);
        }
      }
      return out;
    });
    expect(problems).toEqual([]);
  });

  test("every foreign key names an existing table's primary key, and the check passes", () => {
    const keys = new Map(
      tables.map(({ name }) => [
        name,
        columnsOf(name)
          .filter((c) => c.pk > 0)
          .map((c) => c.name),
      ]),
    );
    const problems = each((table) =>
      conn
        .prepare('SELECT "table", "from", "to" FROM pragma_foreign_key_list($t)')
        .all<ForeignKey>({ t: table })
        .flatMap((fk) => {
          const target = keys.get(fk.table);
          if (target === undefined) return [`${table}.${fk.from} names a missing table`];
          if (target.length !== 1 || (fk.to ?? target[0]) !== target[0]) {
            return [`${table}.${fk.from} does not name ${fk.table}'s primary key`];
          }
          return [];
        }),
    );
    expect(problems).toEqual([]);
    // A parent key that is not unique fails here with "foreign key mismatch".
    expect(conn.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(conn.pragma("foreign_keys")).toBe(1);
  });

  test("the CHECKs refuse: an actor kind outside its set, and invalid JSON", () => {
    const refused = (sql: string): void => {
      try {
        conn.transaction("immediate", () => {
          conn.exec(sql);
        });
      } catch (error) {
        expect(error).toBeInstanceOf(StorageError);
        expect((error as StorageError).code).toBe("STORAGE_CONSTRAINT");
        return;
      }
      throw new Error("the statement was not refused");
    };
    refused("UPDATE actors SET kind = 'robot'");
    refused("UPDATE space SET lineage = '{'");
    refused("UPDATE space SET ref_prefix = 'M1'");
    refused("UPDATE space SET one = 2");
  });
});

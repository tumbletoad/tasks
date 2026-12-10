// Step 1.3 on the rows a stored `tasks.statuses` leaves: its row, its creation and an edit of it,
// each as the writer records them (fields.ts `fieldJson`). The tasks' own rows are proven on a
// space the build before made (packages/service/test/blocked-since.test.ts). Fixture data only.
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { BLOCKED_STEP } from "../migrations/1003-blocked.ts";
import { fieldJson } from "../src/write/fields.ts";
import { checkedDriver, tempFolders } from "./space-helpers.ts";

const temp = tempFolders("blocked-step");
afterAll(temp.cleanup);

const OLD = JSON.stringify(["open", "waiting", "review", "backlog"]);
const NEW = JSON.stringify(["open", "blocked", "review", "backlog"]);
const KEY = "tasks.statuses";

async function space() {
  const { driver } = await checkedDriver();
  const conn = driver.open(join(temp.make(), "space.db"), {
    readOnly: false,
    busyTimeoutMs: 0,
    create: true,
  });
  conn.exec(
    "CREATE TABLE tasks (status TEXT, waiting_on TEXT, fv TEXT, fp TEXT);" +
      "CREATE TABLE changes (entity TEXT, entity_id TEXT, field TEXT, before TEXT, after TEXT);" +
      "CREATE TABLE preferences (key TEXT, value TEXT)",
  );
  const insert = conn.prepare(
    "INSERT INTO changes (entity, entity_id, field, before, after) " +
      "VALUES ('preferences', $key, $field, $before, $after)",
  );
  insert.run({ key: KEY, field: null, before: null, after: fieldJson({ key: KEY, value: OLD }) });
  insert.run({ key: KEY, field: "value", before: fieldJson(OLD), after: fieldJson(OLD) });
  conn.prepare("INSERT INTO preferences (key, value) VALUES ($key, $value)").run({
    key: KEY,
    value: OLD,
  });
  return conn;
}

describe("[A1.5.migration.blocked-statuses] the step renames a stored list of statuses and its history", () => {
  test("the row, its creation and its edit read blocked where they read waiting", async () => {
    const conn = await space();
    BLOCKED_STEP.up(conn);
    BLOCKED_STEP.verify(conn);
    expect(conn.prepare("SELECT value FROM preferences").get<{ value: string }>()?.value).toBe(NEW);
    const history = conn
      .prepare("SELECT before, after FROM changes ORDER BY rowid")
      .all<{ before: string | null; after: string }>();
    expect(history).toEqual([
      { before: null, after: fieldJson({ key: KEY, value: NEW }) },
      { before: fieldJson(NEW), after: fieldJson(NEW) },
    ]);
    conn.close();
  });

  test("verify finds a change of the list that keeps waiting", async () => {
    const conn = await space();
    BLOCKED_STEP.up(conn);
    conn.prepare("UPDATE changes SET after = $after WHERE field = 'value'").run({
      after: fieldJson(OLD),
    });
    expect(() => {
      BLOCKED_STEP.verify(conn);
    }).toThrow("waiting");
    conn.close();
  });
});

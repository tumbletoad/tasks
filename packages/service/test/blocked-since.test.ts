// When a blocked task's wait began, as its compact row says it (the Blocked view's age), across an
// undo of Move to Open: the wait an undo brings back keeps the day it began, also across the schema
// step that renamed Waiting to Blocked. Against a tree space in this thread, with the writer's clock
// set per request. Fixture text only.
import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { checkedDriver } from "@ttasks/testkit";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { migrateSpaceWith } from "../../storage/src/migrate/runner.ts";
import { THIS_BUILD } from "../../storage/test/stand-in-steps.ts";
import { treeHistoryProblems } from "../../storage/test/tree-helpers.ts";
import { readSnapshot } from "../src/http/feed.ts";
import { tempRoot } from "./harness.ts";
import { treeHost, type TreeHost } from "./tree-host.ts";

let temp: { root: string; cleanup: () => void };
let space: TreeHost;
const DAY = 86_400_000;
/**
 * Monday 09:00 UTC of a week after the space was made, one week per test: the writer's commit
 * times only move forward.
 */
const mondayOf = (week: number): number => {
  const day = new Date(Date.now() + 7 * (week + 1) * DAY);
  day.setUTCHours(9, 0, 0, 0);
  return day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY;
};

beforeAll(async () => {
  temp = tempRoot("blocked-since");
  space = await treeHost(join(temp.root, "space"));
}, 60_000);

afterAll(() => {
  space.close();
  temp.cleanup();
});

/** The person's own change at `at`, by one of the tree's commands. Returns the task it named. */
function submit(command: string, input: Record<string, unknown>, at: number): string {
  space.at = at;
  const result = space.send(command, input);
  if (result.status !== "applied") throw new Error(JSON.stringify(result.error));
  return String(result.results[0]?.id);
}

const rowOf = async (id: string, host: TreeHost = space) =>
  (await readSnapshot(host.reader)).tasks.find((t) => t["id"] === id);

describe("[A5.3.5.service.blocked-undo] a wait an undo brings back keeps the day it began", () => {
  test("blocked since Monday, moved to Open on Wednesday, undone on Thursday: still Monday", async () => {
    const MONDAY = mondayOf(0);
    const [WEDNESDAY, THURSDAY] = [MONDAY + 2 * DAY, MONDAY + 3 * DAY];
    const task = submit(
      "tasks.add",
      { tasks: [{ title: "Fixture is blocked", inbox: true }] },
      MONDAY - DAY,
    );
    submit(
      "task.patch",
      { task, set: { status: "blocked", blocked_on: "Fixture One", inbox: true } },
      MONDAY,
    );
    expect((await rowOf(task))?.["blocked_since"]).toBe(MONDAY);
    submit("task.patch", { task, set: { inbox: false, status: "open" } }, WEDNESDAY);
    expect(await rowOf(task)).not.toHaveProperty("blocked_since");
    submit("undo", {}, THURSDAY);
    expect((await rowOf(task))?.["blocked_since"]).toBe(MONDAY);
  });

  test("a task made blocked keeps its creation as the start when an undo brings the wait back", async () => {
    const MONDAY = mondayOf(1);
    const [WEDNESDAY, THURSDAY] = [MONDAY + 2 * DAY, MONDAY + 3 * DAY];
    const task = submit(
      "tasks.add",
      {
        tasks: [
          {
            title: "Fixture is blocked from the start",
            status: "blocked",
            blocked_on: "Fixture Two",
            inbox: true,
          },
        ],
      },
      MONDAY,
    );
    submit("task.patch", { task, set: { inbox: false, status: "open" } }, WEDNESDAY);
    submit("undo", {}, THURSDAY);
    expect((await rowOf(task))?.["blocked_since"]).toBe(MONDAY);
  });
});

/**
 * A space the build before Blocked made (`fixtures/older-waiting`, made at 0958f63ca with this
 * file's first test's steps, `requests.json`): a task waiting since Monday, 30 November, moved to
 * Open on Wednesday as its last change, and tasks waiting, checked off while waiting and open with
 * someone named.
 */
const OLDER = join(import.meta.dirname, "fixtures", "older-waiting", "space");

describe("[A5.3.5.service.blocked-step] the step to Blocked between a move to Open and its Undo", () => {
  test("every wait reads Blocked, an Undo brings the wait back with its day, and Redo takes it again", async () => {
    const MONDAY = Date.UTC(2026, 10, 30, 9);
    const THURSDAY = MONDAY + 3 * DAY;
    const folder = join(temp.root, "older");
    cpSync(OLDER, folder, { recursive: true });
    const backups = join(temp.root, "older-backups");
    mkdirSync(backups);
    const migrated = await migrateSpaceWith(
      await checkedDriver(),
      folder,
      { backupDir: backups, now: () => THURSDAY - DAY },
      {},
    );
    expect(migrated).toMatchObject({ state: "migrated", to: THIS_BUILD });
    const older = await treeHost(folder, Date.now, { made: true });
    try {
      const stored = () =>
        older.conn
          .prepare(
            "SELECT n.title, t.lifecycle, t.status, t.blocked_on FROM tasks t " +
              "JOIN nodes n ON n.id = t.id ORDER BY t.ref",
          )
          .all();
      expect(stored()).toEqual([
        {
          title: "Fixture stays waiting",
          lifecycle: "active",
          status: "blocked",
          blocked_on: "Fixture Two",
        },
        {
          title: "Fixture done while waiting",
          lifecycle: "completed",
          status: "blocked",
          blocked_on: "Fixture Three",
        },
        {
          title: "Fixture names someone",
          lifecycle: "active",
          status: "open",
          blocked_on: "Fixture Four",
        },
        { title: "Fixture waits", lifecycle: "active", status: "open", blocked_on: "Fixture One" },
      ]);
      const task = String(
        older.conn.prepare("SELECT id FROM nodes WHERE title = 'Fixture waits'").get()?.["id"],
      );
      older.at = THURSDAY;
      expect(older.send("undo", {}).status).toBe("applied");
      expect(await rowOf(task, older)).toMatchObject({
        status: "blocked",
        inbox: true,
        blocked_on: "Fixture One",
        blocked_since: MONDAY,
      });
      older.at = THURSDAY + 60_000;
      expect(older.send("redo", {}).status).toBe("applied");
      expect(await rowOf(task, older)).toMatchObject({ status: "open", inbox: false });
      expect(await rowOf(task, older)).not.toHaveProperty("blocked_since");
      expect(treeHistoryProblems(older.conn)).toEqual([]);
    } finally {
      older.close();
    }
  });
});

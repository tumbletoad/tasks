// When a waiting task's wait began, as its compact row says it (the Waiting view's age), across an
// undo of Move to Open: the wait an undo brings back keeps the day it began. Against a tree space in
// this thread, with the writer's clock set per request. Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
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
  temp = tempRoot("waiting-since");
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

const rowOf = async (id: string) =>
  (await readSnapshot(space.reader)).tasks.find((t) => t["id"] === id);

describe("[A5.3.5.service.waiting-undo] a wait an undo brings back keeps the day it began", () => {
  test("waiting since Monday, moved to Open on Wednesday, undone on Thursday: still Monday", async () => {
    const MONDAY = mondayOf(0);
    const [WEDNESDAY, THURSDAY] = [MONDAY + 2 * DAY, MONDAY + 3 * DAY];
    const task = submit(
      "tasks.add",
      { tasks: [{ title: "Fixture waits", inbox: true }] },
      MONDAY - DAY,
    );
    submit("task.update", { task, set: { status: "waiting", waiting_on: "Fixture One" } }, MONDAY);
    expect((await rowOf(task))?.["waiting_since"]).toBe(MONDAY);
    submit("task.update", { task, set: { inbox: false, status: "open" } }, WEDNESDAY);
    expect(await rowOf(task)).not.toHaveProperty("waiting_since");
    submit("undo", {}, THURSDAY);
    expect((await rowOf(task))?.["waiting_since"]).toBe(MONDAY);
  });

  test("a task made waiting keeps its creation as the start when an undo brings the wait back", async () => {
    const MONDAY = mondayOf(1);
    const [WEDNESDAY, THURSDAY] = [MONDAY + 2 * DAY, MONDAY + 3 * DAY];
    const task = submit(
      "tasks.add",
      {
        tasks: [
          {
            title: "Fixture waits from the start",
            status: "waiting",
            waiting_on: "Fixture Two",
            inbox: true,
          },
        ],
      },
      MONDAY,
    );
    submit("task.update", { task, set: { inbox: false, status: "open" } }, WEDNESDAY);
    submit("undo", {}, THURSDAY);
    expect((await rowOf(task))?.["waiting_since"]).toBe(MONDAY);
  });
});

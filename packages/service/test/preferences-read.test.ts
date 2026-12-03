// The service's reads of preferences: status, the snapshot and the feed take every stored value
// through the registry. A tree space with its writer in this thread, and its reader as the
// service serves it.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { WriteResult } from "@ttasks/storage";
import { readBatch, readHead, readSnapshot } from "../src/http/feed.ts";
import { readStatus } from "../src/ops/read.ts";
import { tempRoot } from "./harness.ts";
import { treeHost, type TreeHost } from "./tree-host.ts";

let temp: { root: string; cleanup: () => void };
let space: TreeHost;

beforeAll(async () => {
  temp = tempRoot("preferences-read");
  space = await treeHost(join(temp.root, "space"));
});

afterAll(() => {
  space.close();
  temp.cleanup();
});

/** The person sets a preference, by the tree's own command. */
function submit(key: string, value: unknown): WriteResult {
  const result = space.send("pref.set", { key, value });
  expect(result.status, JSON.stringify(result.error)).toBe("applied");
  return result;
}

const status = () =>
  readStatus(space.reader, {
    clock: { today: "2026-11-12", now: Date.UTC(2026, 10, 12, 9), timeZone: "Europe/Lisbon" },
    since: 0,
    include: [],
  });

describe("[A1.3.16.prefs.read] the service reads preferences through the registry", () => {
  test("status follows the space's statuses, and their default after a reset", async () => {
    const before = await status();
    expect(before.statuses.map((s) => s.status)).toEqual(["open", "waiting", "review", "backlog"]);
    submit("tasks.statuses", ["open", "doing"]);
    const set = await status();
    expect(set.statuses.map((s) => s.status)).toEqual(["open", "doing"]);
    submit("tasks.statuses", null);
    const reset = await status();
    expect(reset.statuses.map((s) => s.status)).toEqual(["open", "waiting", "review", "backlog"]);
  });

  test("the snapshot carries every space preference; a batch names a changed one", async () => {
    const start = (await readHead(space.reader)).cursor.seq;
    const result = submit("tasks.dedupe_window_days", 7);
    const snapshot = await readSnapshot(space.reader);
    expect(snapshot.preferences.map((p) => p.key)).toEqual([
      "tasks.statuses",
      "tasks.effort_scale",
      "tasks.dedupe_window_days",
    ]);
    expect(snapshot.preferences.find((p) => p.key === "tasks.dedupe_window_days")).toEqual({
      key: "tasks.dedupe_window_days",
      value: 7,
      state: "set",
    });
    expect(snapshot.preferences.find((p) => p.key === "tasks.statuses")).toMatchObject({
      state: "default",
    });
    const { batch } = await readBatch(space.reader, start);
    const event = batch.events.find((e) => e.seq === result.seq);
    expect(event?.entities).toEqual([
      {
        type: "preference",
        id: "tasks.dedupe_window_days",
        row: null,
        changed: [],
        created: true,
      },
    ]);
  });
});

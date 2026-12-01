// The service's reads of preferences (A1 3.16, A5 3.15; A7 3.10 M3.11): status, the snapshot, the
// feed and `readPreferences` take every stored value through the registry. A tree space with its
// writer in this thread, and its reader as the service serves it.
import { join } from "node:path";
import { PREFERENCES } from "@ttasks/contracts";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { WriteResult } from "@ttasks/storage";
import { parseMachineConfig } from "../src/config/machine-toml.ts";
import { readBatch, readHead, readSnapshot } from "../src/http/feed.ts";
import { readPreferences } from "../src/ops/preferences.ts";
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
      "grouping.names",
    ]);
    expect(snapshot.preferences.find((p) => p.key === "tasks.dedupe_window_days")).toEqual({
      key: "tasks.dedupe_window_days",
      value: 7,
      state: "set",
    });
    expect(snapshot.preferences.find((p) => p.key === "grouping.names")).toMatchObject({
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

  test("readPreferences gives each declared key with its declaration, this machine's from machine.toml", async () => {
    const { config } = parseMachineConfig('[preferences]\n"ui.theme" = "washi"\n', "linux");
    submit("tasks.dedupe_window_days", 9);
    const all = await readPreferences(space.reader, config);
    expect(all.find((p) => p.key === "ui.theme")).toEqual({
      key: "ui.theme",
      value: "washi",
      state: "set",
      scope: "machine",
      writers: ["human"],
      default: "system",
      summary: expect.any(String) as string,
    });
    expect(all.find((p) => p.key === "tasks.dedupe_window_days")).toMatchObject({
      value: 9,
      state: "set",
      default: 30,
    });
    expect(all).toHaveLength(PREFERENCES.length);
  });
});

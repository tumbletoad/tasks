// An agent's status and digest against the table the page's Today is tested with (day-cases.ts):
// the same tasks in Today and in the week, in the same order, the same counts and the same stars.
// Against a tree space in this thread, through the request path. Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { SpaceStatusResult, TaskGetResult } from "@ttasks/contracts";
import {
  DAY_CASES,
  DAY_CLOCK,
  DAY_COUNTS,
  DAY_STARRED,
  DAY_STATUSES,
  DAY_TODAY,
  DAY_WEEK,
} from "@ttasks/contracts/day-cases";
import type { Caller } from "../src/ops/caller.ts";
import { opCall, type OpsHost } from "../src/ops/index.ts";
import { tempRoot } from "./harness.ts";
import { treeHost, type TreeHost } from "./tree-host.ts";

let temp: { root: string; cleanup: () => void };
let space: TreeHost;
/** The writer's clock: each case is created a moment after the one before it. */
let clock = DAY_CLOCK.now - 3_600_000;
/** The counts before the cases: the space's own tasks. */
let before: ReturnType<typeof SpaceStatusResult.parse>["counts"];

const host = (): OpsHost =>
  space.host({ now: () => DAY_CLOCK.now, timeZone: () => DAY_CLOCK.timeZone });
const agent: Caller = { class: "cli-script", env: {} };
const call = async (op: string, input: Record<string, unknown>) =>
  opCall(host(), agent, { op, input });
const status = async (include: string[] = []) =>
  SpaceStatusResult.parse(await call("space.status", { include }));

const title = (name: string) => `Fixture ${name}`;
/** Each case's task ID, by its name. */
const ids = new Map<string, string>();

/**
 * No call sets a task's planned day on a tree space: the cases planned for a day are made without
 * it, and are in neither Today nor the week by it.
 */
const PLANNED = new Set(DAY_CASES.filter((c) => c.planned_for !== undefined).map((c) => c.name));
const unplanned = (names: readonly string[]): string[] => names.filter((n) => !PLANNED.has(n));

beforeAll(async () => {
  temp = tempRoot("day");
  space = await treeHost(join(temp.root, "space"), () => clock);
  before = (await status()).counts;
  // A build fixes the statuses a person sets: the table's own list reaches the space through the
  // tree's writer, as a space another build made would hold it.
  const statuses = space.send("pref.set", { key: "tasks.statuses", value: [...DAY_STATUSES] });
  if (statuses.status !== "applied") throw new Error(JSON.stringify(statuses.error));
  for (const c of DAY_CASES) {
    clock += 1000;
    const draft = {
      title: title(c.name),
      status: c.status,
      inbox: c.inbox === true,
      ...(c.priority === undefined ? {} : { priority: c.priority }),
      ...(c.due_date === undefined ? {} : { due: { date: c.due_date } }),
      ...(c.due_at === undefined ? {} : { due: { at: c.due_at, tz: DAY_CLOCK.timeZone } }),
      ...(c.focus_on === undefined ? {} : { focus: c.focus_on }),
    };
    const result = space.send("tasks.add", { tasks: [draft] });
    if (result.status !== "applied") throw new Error(JSON.stringify(result.error));
    ids.set(c.name, String(result.results[0]?.id));
  }
}, 60_000);

afterAll(() => {
  space.close();
  temp.cleanup();
});

describe("[A5.3.4.day.one-rule] an agent's day follows the page's rule", () => {
  test("today and week hold the page's tasks, in the page's order", async () => {
    const { sections } = await status(["today", "week"]);
    const [today, week] = sections ?? [];
    // A section lists 8 rows and counts the rest.
    expect(today?.tasks.map((t) => t.title)).toEqual(unplanned(DAY_TODAY).slice(0, 8).map(title));
    expect(today?.total).toBe(unplanned(DAY_TODAY).length);
    expect(week?.tasks.map((t) => t.title)).toEqual(unplanned(DAY_WEEK).map(title));
    expect(week?.total).toBe(unplanned(DAY_WEEK).length);
  });

  test("each active task counts once: the Inbox by its flag, else its status", async () => {
    const { counts } = await status();
    const of = (c: typeof counts, status: string) =>
      c.statuses.find((s) => s.status === status)?.count ?? 0;
    expect(counts.inbox - before.inbox).toBe(DAY_COUNTS.inbox);
    for (const key of DAY_STATUSES) {
      expect(of(counts, key) - of(before, key), key).toBe(DAY_COUNTS.statuses[key]);
    }
  });

  test("the digest's focus is the page's star, which carries over until it is cleared", async () => {
    for (const { name } of DAY_CASES) {
      const read = TaskGetResult.parse(await call("task.get", { task: ids.get(name) }));
      expect(read.view === "digest" && read.task.focus, name).toBe(
        (DAY_STARRED as readonly string[]).includes(name),
      );
    }
  });

  test("a ninth task due today is counted and not listed: 8 rows, 9 in all", async () => {
    clock += 1000;
    const draft = {
      title: title("a ninth due today"),
      status: "open",
      due: { date: "2026-11-20" },
    };
    expect(space.send("tasks.add", { tasks: [draft] }).status).toBe("applied");
    const [today] = (await status(["today"])).sections ?? [];
    expect(unplanned(DAY_TODAY)).toHaveLength(8);
    expect(today?.tasks).toHaveLength(8);
    expect(today?.total).toBe(9);
  });
});

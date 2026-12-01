// The page's read of finished tasks (`task.finished`): every completed or dropped task, newest first
// by the time it was finished, a page at a time from a key, with the feed's compact rows. Against a
// tree space in this thread, through the request path, its tasks made and finished through the
// tree's writer at the times a test names. Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AppError, FinishedRow, TaskFinishedResult } from "@ttasks/contracts";
import { newId, type WriteResult } from "@ttasks/storage";
import { readBatch } from "../src/http/feed.ts";
import type { Caller } from "../src/ops/caller.ts";
import { opCall, type OpsHost } from "../src/ops/index.ts";
import { readEffortHeld } from "../src/ops/read.ts";
import { tempRoot } from "./harness.ts";
import { treeHost, type TreeCommand, type TreeHost } from "./tree-host.ts";

let temp: { root: string; cleanup: () => void };
let space: TreeHost;
/** The writer's clock: each test moves it on, so commits land at the times it names. */
let clock = Date.UTC(2026, 10, 20, 9, 0, 0);
/** The project the tasks are made in. */
let home = "";

beforeAll(async () => {
  temp = tempRoot("finished");
  space = await treeHost(join(temp.root, "space"), () => clock);
  home = String(send("project.create", { title: "Home" }).results[0]?.id);
}, 60_000);

afterAll(() => {
  space.close();
  temp.cleanup();
});

const host = (): OpsHost => space.host({ now: () => clock, timeZone: () => "Europe/Lisbon" });
const user: Caller = { class: "cli-interactive", env: {} };

type Result = ReturnType<typeof TaskFinishedResult.parse>;

const finished = async (input: Record<string, unknown>): Promise<Result> =>
  TaskFinishedResult.parse(await opCall(host(), user, { op: "task.finished", input }));

/** Every page of a read, in order. */
async function all(input: Record<string, unknown>): Promise<Result["rows"]> {
  const rows: Result["rows"][number][] = [];
  let cursor: string | undefined;
  do {
    const page = await finished({ ...input, ...(cursor === undefined ? {} : { cursor }) });
    rows.push(...page.rows);
    cursor = page.cursor;
  } while (cursor !== undefined);
  return rows;
}

/** One of the tree's commands, as the person, at the writer's clock. */
function send(command: string, input: Record<string, unknown>): WriteResult {
  const result = space.send(command, input);
  if (result.status !== "applied") throw new Error(JSON.stringify(result.error));
  return result;
}

/** The person's own command at `at`. */
function submit(command: string, input: Record<string, unknown>, at: number): WriteResult {
  clock = at;
  return send(command, input);
}

/** Tasks made and finished at `at`: their IDs. */
function finish(
  count: number,
  at: number,
  how: "wrapped" | "pending" | "dropped",
  title = "Fixture finished",
): string[] {
  const ids = Array.from({ length: count }, () => newId("t"));
  const drafts = ids.map((id, i) => ({
    draft: { id, title: `${title} ${String(i)}`, under: home },
    sources: [],
  }));
  const ends = ids.flatMap((task): TreeCommand[] =>
    how === "dropped"
      ? [{ command: "task.archive", input: { task } }]
      : how === "pending"
        ? [{ command: "task.complete", input: { task } }]
        : [
            { command: "task.complete", input: { task } },
            { command: "task.wrap_up", input: { task, outcome: "Done as planned." } },
          ],
  );
  clock = at;
  // A request finds every task it names before it writes: the tasks are made first.
  const made = { command: "tasks.draft", input: { groups: [], drafts, folders: [] } };
  for (const commands of [[made], ends]) {
    const result = space.tree.submit(space.request(space.human, commands, { base: space.base() }));
    if (result.status !== "applied") throw new Error(JSON.stringify(result.error));
  }
  return ids;
}

/** Newest first by finish time, then by ID. */
const ordered = (rows: readonly { finished_at: number; id: string }[]): boolean =>
  rows.every((row, i) => {
    const prev = rows[i - 1];
    return (
      prev === undefined ||
      prev.finished_at > row.finished_at ||
      (prev.finished_at === row.finished_at && prev.id > row.id)
    );
  });

const HOUR = 3_600_000;

describe("[A5.3.5.service.finished] the read of finished tasks behind Completed", () => {
  const wrapped: string[] = [];
  const pending: string[] = [];
  const dropped: string[] = [];

  beforeAll(() => {
    // 2,500 completed and wrapped up in one month, 25 at a time, so 25 share
    // each instant.
    for (let i = 0; i < 100; i += 1) {
      wrapped.push(...finish(25, Date.UTC(2026, 10, 20, 10) + i * HOUR, "wrapped"));
    }
    pending.push(...finish(25, Date.UTC(2026, 10, 25, 12), "pending"));
    dropped.push(...finish(5, Date.UTC(2026, 10, 25, 13), "dropped"));
  }, 120_000);

  test("several thousand in one month: every one reachable once, newest first, past any cap", async () => {
    const rest = await all({ checked_off: false, limit: 200 });
    expect(rest).toHaveLength(2_505);
    expect(new Set(rest.map((r) => r.id)).size).toBe(2_505);
    expect(ordered(rest)).toBe(true);
    expect(
      rest
        .slice(0, 5)
        .map((r) => r.id)
        .sort(),
    ).toEqual([...dropped].sort());
    expect(new Set(rest.slice(5).map((r) => r.id))).toEqual(new Set(wrapped));
    for (const row of rest) expect(FinishedRow.safeParse(row).success).toBe(true);

    // The checked-off list: completed, its wrap-up waiting. All of it is the two parts together.
    const checked = await all({ checked_off: true });
    expect(checked.map((r) => r.id).sort()).toEqual([...pending].sort());
    expect(checked.every((r) => r.lifecycle === "completed" && r.wrap_state === "pending")).toBe(
      true,
    );
    const every = await all({ limit: 200 });
    expect(every).toHaveLength(2_530);
    expect(ordered(every)).toBe(true);
  }, 120_000);

  test("the feed's compact row: its parent, the area, the version, the creation time, no lookup by name", async () => {
    const [row] = (await finished({ checked_off: true, limit: 1 })).rows;
    expect(row).toMatchObject({
      lifecycle: "completed",
      wrap_state: "pending",
      parent: home,
      completed_at: Date.UTC(2026, 10, 25, 12),
      finished_at: Date.UTC(2026, 10, 25, 12),
    });
    expect(row?.version).toBeGreaterThan(0);
    expect(row?.created_at).toBe(Date.UTC(2026, 10, 25, 12));
    expect(row?.ref).toMatch(/^M-\d+$/);
  });

  test("a dropped task has its place: the time it was dropped, and no completion", async () => {
    const [kept] = finish(1, Date.UTC(2026, 10, 26, 9), "wrapped", "Fixture dropped later");
    if (kept === undefined) throw new Error("no task");
    // Reopened, then dropped: it is finished when it was dropped, not when it was made or done.
    submit("task.reopen", { task: kept }, Date.UTC(2026, 10, 26, 10));
    submit(
      "task.finish",
      { task: kept, status: "dropped", reason: "Not needed." },
      Date.UTC(2026, 10, 26, 11),
    );
    const [top] = (await finished({ checked_off: false, limit: 1 })).rows;
    expect(top).toMatchObject({
      id: kept,
      lifecycle: "archived",
      finished_at: Date.UTC(2026, 10, 26, 11),
    });
    expect(top).not.toHaveProperty("completed_at");
    // A finished task in the Trash is not in the list.
    submit("nodes.trash", { task: kept }, Date.UTC(2026, 10, 26, 12));
    expect((await finished({ checked_off: false, limit: 1 })).rows[0]?.id).not.toBe(kept);
  });

  test("an undone reopen puts a finished task back at the time it was finished, not the undo's", async () => {
    const [task] = finish(1, Date.UTC(2026, 10, 26, 13), "wrapped", "Fixture done, reopened");
    if (task === undefined) throw new Error("no task");
    submit("task.reopen", { task }, Date.UTC(2026, 10, 26, 15));
    submit("undo", {}, Date.UTC(2026, 10, 26, 16));
    const rows = await all({ checked_off: false, limit: 200 });
    expect(rows.find((r) => r.id === task)).toMatchObject({
      lifecycle: "completed",
      finished_at: Date.UTC(2026, 10, 26, 13),
    });
    expect(ordered(rows)).toBe(true);
  });

  test("a task finished or reopened while the list is open neither repeats nor skips a row", async () => {
    const first = await finished({ checked_off: false, limit: 100 });
    const before = await all({ checked_off: false, limit: 200 });
    // Between the pages: a task finished now, and one further down reopened.
    const [late] = finish(1, Date.UTC(2026, 10, 27, 9), "wrapped", "Fixture finished late");
    const gone = before[700]?.id;
    if (gone === undefined || late === undefined) throw new Error("no task");
    submit("task.reopen", { task: gone }, Date.UTC(2026, 10, 27, 10));
    const seen = [...first.rows];
    let cursor = first.cursor;
    while (cursor !== undefined) {
      const page = await finished({ checked_off: false, limit: 100, cursor });
      seen.push(...page.rows);
      cursor = page.cursor;
    }
    const ids = seen.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Every task of the first read, but the one reopened after the first page passed it.
    expect(ids).toEqual(before.map((r) => r.id).filter((id) => id !== gone));
    expect(ids).not.toContain(late);
    // The list read again from the top has the new one first.
    expect((await finished({ checked_off: false, limit: 1 })).rows[0]?.id).toBe(late);
  });

  test("a cursor this read did not give is invalid input", async () => {
    for (const cursor of ["c_7m2k9q4w1z8r3c6d", "12.ts_x", "1.t_00000000000000000000000000"]) {
      const error = await opCall(host(), user, {
        op: "task.finished",
        input: { cursor },
      }).then(
        () => undefined,
        (e: unknown) => e,
      );
      if (cursor.startsWith("1.t_")) expect(error).toBeUndefined();
      else expect(error instanceof AppError && error.code).toBe("invalid_input");
    }
  });

  test("the feed's row of a finished task carries when it was finished", async () => {
    const after = Number(space.conn.prepare("SELECT max(seq) AS seq FROM commits").get()?.["seq"]);
    const [task] = finish(1, Date.UTC(2026, 10, 28, 9), "dropped", "Fixture dropped in the feed");
    const { batch } = await readBatch(space.reader, after);
    const rows = batch.events.flatMap((e) => e.entities).filter((e) => e.id === task);
    expect(rows.at(-1)?.row).toMatchObject({
      lifecycle: "archived",
      finished_at: Date.UTC(2026, 10, 28, 9),
    });
  });

  test("a row says how the task ended: its outcome's first line, or why it was dropped", async () => {
    const at = Date.UTC(2026, 10, 29, 9);
    const made = submit(
      "tasks.add",
      {
        tasks: Array.from({ length: 7 }, (_, i) => ({
          title: `Fixture ending ${String(i)}`,
          brief: `Fixture summary ${String(i)}`,
          under: home,
        })),
      },
      at,
    );
    const ids = made.results.map((r) => r.id);
    const [shipped, heading, long, again, why, droppedWrapped, plain] = ids;
    send("task.finish", {
      task: shipped,
      outcome: "Shipped the fix.\nEvidence: the nightly report balances.",
    });
    send("task.finish", { task: heading, outcome: "\n\n## Moved to the new host  \nDone." });
    send("task.finish", { task: long, outcome: "x".repeat(4_000) });
    send("task.finish", { task: again, outcome: "An earlier result." });
    send("task.finish", { task: why, status: "dropped", reason: "Not needed after all." });
    send("task.finish", {
      task: droppedWrapped,
      status: "dropped",
      outcome: "Superseded by the new plan.",
    });
    send("task.finish", { task: plain, status: "dropped" });
    // Reopened and checked off again: the earlier outcome is the previous result, not this ending.
    submit("task.reopen", { task: again }, at + 1);
    submit("task.finish", { task: again }, at + 2);

    const rows = await all({ limit: 200 });
    const of = (id: string | undefined) => rows.find((r) => r.id === id);
    expect(of(shipped)?.ending).toBe("Shipped the fix.");
    expect(of(heading)?.ending).toBe("Moved to the new host");
    const cut = of(long)?.ending ?? "";
    expect(cut.length).toBeLessThanOrEqual(300);
    expect(cut.endsWith("…")).toBe(true);
    expect(of(again)).toMatchObject({ wrap_state: "pending", summary: "Fixture summary 3" });
    expect(of(again)).not.toHaveProperty("ending");
    expect(of(why)?.ending).toBe("Not needed after all.");
    expect(of(droppedWrapped)?.ending).toBe("Superseded by the new plan.");
    expect(of(plain)).not.toHaveProperty("ending");
    expect(of(plain)?.summary).toBe("Fixture summary 6");
    for (const id of ids) expect(FinishedRow.safeParse(of(id)).success).toBe(true);
  });

  test("a routine is no task: a finished one made from a task with an effort is neither in Completed nor counted", async () => {
    const at = Date.UTC(2026, 10, 30, 9);
    const made = submit(
      "tasks.add",
      { tasks: [{ title: "Fixture weekly chore", under: home, effort: "XL" }] },
      at,
    );
    const id = String(made.results[0]?.id);
    expect(await readEffortHeld(space.reader)).toEqual([
      { effort: "XL", active: 1, finished: 0, trash: 0 },
    ]);
    send("routine.set", { task: id, rule: "FREQ=WEEKLY;BYDAY=SA", tz: "Europe/Lisbon" });
    submit("routine.finish", { routine: id }, at + 1);
    expect((await all({ limit: 200 })).map((r) => r.id)).not.toContain(id);
    expect(await readEffortHeld(space.reader)).toEqual([]);
  });
});

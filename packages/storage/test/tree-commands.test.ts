// A request of several of the tree's commands, as a tool's request sends it: every slot's index
// known from what each command stands for before anything runs; each slot with what its own writes
// did, its own conflicts in its own order, and what it says once the whole request ran; one label
// per slot in the commit's record, a command's input once; and a list of one the same request as
// that command alone. A scratch command that stands for two of today's operations holds each.
// Fixture text only.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { newId } from "../src/ids.ts";
import { COMMANDS } from "../src/tree/registry.ts";
import type { Command } from "../src/tree/tx.ts";
import type { WriteResult } from "../src/write/request.ts";
import { checkedDriver, tempFolders } from "./space-helpers.ts";
import { openTree, treeHistoryProblems, type TreeFixture } from "./tree-helpers.ts";

const temp = tempFolders("tree-commands");
afterAll(temp.cleanup);

const PRIORITY = "SELECT priority FROM tasks WHERE id = $id";

/**
 * Two updates of one task, a slot each: a slot whose update met a conflict says nothing. The second
 * says, in `ref`, the task's priority once the whole request ran.
 */
const PAIR: Command = {
  check: (f) => {
    const input = { task: f.raw("task"), first: f.raw("first"), second: f.raw("second") };
    f.done();
    return input;
  },
  stands: () => ["task.patch", "task.patch"],
  orders: (input) => [
    Object.keys(input["first"] as object),
    Object.keys(input["second"] as object),
  ],
  run: (tx, input) => {
    const at = tx.op ?? 0;
    const task = String(input["task"]);
    for (const [j, set] of [input["first"], input["second"]].entries()) {
      tx.op = at + j;
      const met = tx.conflicts.length;
      tx.call("task.patch", { task, set });
      if (tx.conflicts.length > met) continue;
      tx.say({
        id: task,
        row: { entity: "task", id: task },
        ...(j === 1
          ? { after: () => ({ ref: String(tx.get(PRIORITY, { id: task })?.["priority"]) }) }
          : {}),
      });
    }
  },
};
(COMMANDS as Record<string, Command>)["test.pair"] = PAIR;

describe("[S2.tree.commands] a request of several of the tree's commands", () => {
  let fx: TreeFixture;
  beforeEach(async () => {
    fx = openTree(await checkedDriver(), temp.make(), true);
  });
  afterEach(() => {
    const problems = treeHistoryProblems(fx.conn);
    fx.close();
    expect(problems).toEqual([]);
  });

  /** As a tool sends them. */
  const send = (
    commands: { command: string; input: Record<string, unknown> }[],
    base = fx.asOf(),
  ): WriteResult =>
    fx.writer.submitCommand({
      space_id: fx.spaceId,
      request_id: newId("op").slice(3),
      actor: fx.human,
      base,
      commands,
      intent: { entry: "task.update", input: { commands } },
    });
  const task = (): string =>
    (
      fx.send("tasks.add", { tasks: [{ title: "Mend the fence" }] }).result as {
        tasks: { id: string }[];
      }
    ).tasks[0]?.id ?? "";
  const pair = (id: string, first: object, second: object) => ({
    command: "test.pair",
    input: { task: id, first, second },
  });

  test("each slot says what its own writes did, and what it reads once every command ran; the record holds a command's input once", () => {
    const id = task();
    const done = send([
      pair(id, { title: "Mend the fence" }, { priority: 2 }),
      { command: "task.patch", input: { task: id, set: { priority: 3 } } },
    ]);
    expect(done.status).toBe("applied");
    expect(done.results.map((r) => [r.i, r.status, r.ref])).toEqual([
      [0, "unchanged", undefined],
      [1, "updated", "3"],
      [2, "updated", "M-1"],
    ]);
    const record = JSON.parse(
      String(
        fx.conn.prepare("SELECT ops FROM commits WHERE seq = $seq").get({ seq: done.seq })?.["ops"],
      ),
    ) as Record<string, unknown>[];
    expect(record.map((r) => [r["op"], r["command"], "input" in r])).toEqual([
      ["task.patch", "test.pair", true],
      ["task.patch", undefined, false],
      ["task.patch", "task.patch", true],
    ]);
  });

  test("a conflict is the slot's that met it, in that slot's order; a slot left unsaid moves no later one", () => {
    const id = task();
    const seen = fx.asOf();
    expect(
      fx.send("task.patch", { task: id, set: { priority: 2, effort: "S" } }, { who: fx.agent })
        .status,
    ).toBe("applied");
    // The second update's own order, not the task row's.
    const stale = send(
      [pair(id, { title: "Paint the fence" }, { effort: "L", priority: 1 })],
      seen,
    );
    expect(stale.status).toBe("conflict");
    expect(stale.conflicts.map((c) => [c.op, c.field])).toEqual([
      [1, "effort"],
      [1, "priority"],
    ]);

    // The second update met a conflict and said nothing: the setting after it is still slot 2.
    const read = fx.asOf();
    expect(
      fx.send("task.patch", { task: id, set: { priority: 3 } }, { who: fx.agent }).status,
    ).toBe("applied");
    expect(fx.send("pref.set", { key: "tasks.dedupe_window_days", value: 9 }).status).toBe(
      "applied",
    );
    const both = send(
      [
        pair(id, { effort: "M" }, { priority: 1 }),
        { command: "pref.set", input: { key: "tasks.dedupe_window_days", value: 4 } },
      ],
      read,
    );
    expect(both.conflicts.map((c) => [c.op, c.field])).toEqual([
      [1, "priority"],
      [2, "value"],
    ]);
  });

  test("a command sent alone and as a list of one is the same request", () => {
    const request_id = newId("op").slice(3);
    const one = { command: "pref.set", input: { key: "tasks.dedupe_window_days", value: 6 } };
    const sent = (form: object): WriteResult =>
      fx.writer.submitCommand({
        space_id: fx.spaceId,
        request_id,
        actor: fx.human,
        base: fx.asOf(),
        ...form,
      });
    const first = sent(one);
    expect(first.status).toBe("applied");
    const again = sent({ commands: [one] });
    expect(again).toMatchObject({ status: "applied", replayed: true, seq: first.seq });
  });

  test("a caller's intent with nothing to write keeps its receipt and writes nothing; no commands and no intent is refused", () => {
    const request_id = newId("op").slice(3);
    const sent = (intent: boolean): WriteResult =>
      fx.writer.submitCommand({
        space_id: fx.spaceId,
        request_id,
        actor: fx.human,
        commands: [],
        ...(intent ? { intent: { entry: "group.manage", input: { path: "Barn" } } } : {}),
      });
    expect(sent(false).error?.field).toBe("commands");
    const seq = fx.asOf();
    const first = sent(true);
    expect(first.results).toEqual([]);
    expect(first.commit).toBeUndefined();
    expect(fx.asOf()).toBe(seq);
    expect(sent(true)).toMatchObject({ status: first.status, replayed: true });
  });

  test("an area made by the key its caller gave it is found by that key later in the request, and its slot names it so", () => {
    const area = newId("a");
    const project = newId("p");
    const done = send([
      { command: "area.create", input: { id: area, title: "Yard" } },
      { command: "project.make", input: { id: project, title: "Shed", under: area } },
    ]);
    expect(done.status).toBe("applied");
    expect(done.results.map((r) => [r.i, r.id, r.status])).toEqual([
      [0, area, "created"],
      [1, project, "created"],
    ]);
    const node = fx.conn
      .prepare(
        "SELECT p.id, p.kind, p.title, a.title AS area FROM nodes p JOIN nodes a ON a.id = p.parent_id WHERE p.id = $id",
      )
      .get({ id: project });
    expect(node).toMatchObject({ kind: "project", title: "Shed", area: "Yard" });
    // The area's node has an ID of the tree's own; the caller's key names nothing stored.
    expect(
      fx.conn.prepare("SELECT id FROM nodes WHERE id = $id").get({ id: area }),
    ).toBeUndefined();
    const labels = JSON.parse(
      String(
        fx.conn.prepare("SELECT ops FROM commits WHERE seq = $seq").get({ seq: done.seq })?.["ops"],
      ),
    ) as { op?: string }[];
    expect(labels.map((r) => r.op)).toEqual(["area.create", "project.create"]);
  });
});

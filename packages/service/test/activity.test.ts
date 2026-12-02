// The read behind the Activity screen (`activity.list`): one line per change an agent or a routine
// made, newest first, with the tasks it touched and what it did, read a page at a time by commit
// number. Against a tree space in this thread, through the request path. Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ActivityListResult } from "@ttasks/contracts";
import type { Caller } from "../src/ops/caller.ts";
import { opCall, type OpsHost } from "../src/ops/index.ts";
import { tempRoot } from "./harness.ts";
import { treeHost, type TreeHost } from "./tree-host.ts";

let temp: { root: string; cleanup: () => void };
let space: TreeHost;
/** The project the tests file tasks in, and the one above it: `Lumen/Portal` and `Home`. */
let project = "";

const host = (): OpsHost => space.host({ now: () => Date.now(), timeZone: () => "Europe/Lisbon" });
const user: Caller = { class: "cli-interactive", env: {} };
/** Two agents: a script's calls, and an agent's shell's. */
const codex: Caller = { class: "cli-script", env: {} };
const claude: Caller = { class: "cli-agent", env: {} };

type Json = Record<string, unknown>;
type Result = ReturnType<typeof ActivityListResult.parse>;
type Line = Result["lines"][number];

let n = 0;
const call = async (caller: Caller, op: string, input: Json): Promise<Json> =>
  (await opCall(host(), caller, {
    op,
    input: { ...input, request_id: `fixture-activity-${String((n += 1)).padStart(6, "0")}` },
    space: space.spaceId,
  })) as Json;
const read = async (op: string, input: Json): Promise<Json> =>
  (await opCall(host(), user, { op, input })) as Json;
const asOf = async (): Promise<string> => String((await read("space.status", {}))["as_of"]);

const activity = async (input: Json = {}): Promise<Result> =>
  ActivityListResult.parse(await opCall(host(), user, { op: "activity.list", input }));

/** The commit a write made: the seq of the as_of it answered. */
const seqOf = (answer: Json): number => Number(String(answer["as_of"]).split(".")[1]);

/** A task `caller` adds: its ID. */
async function create(caller: Caller, title: string, extra: Json = {}): Promise<string> {
  const added = await call(caller, "task.add", { tasks: [{ title, ...extra }] });
  return String((added["tasks"] as { id: string }[])[0]?.id);
}

/** An update of `task` from the space as it is now: its commit. */
async function update(caller: Caller, task: string, input: Json): Promise<number> {
  return seqOf(await call(caller, "task.update", { task, ...input, base: await asOf() }));
}

beforeAll(async () => {
  temp = tempRoot("activity");
  space = await treeHost(join(temp.root, "space"));
  const made = await call(user, "group.manage", { action: "create", path: "Lumen/Portal" });
  project = (made["project"] as { id: string }).id;
  await call(user, "group.manage", { action: "create", path: "Home" });
}, 60_000);

afterAll(() => {
  space.close();
  temp.cleanup();
});

const only = (lines: readonly Line[], seq: number): Line => {
  const line = lines.find((l) => l.seq === seq);
  if (line === undefined) throw new Error(`no line for ${String(seq)}`);
  return line;
};

/** The ops each target of a line names, by target ID. */
const opsOf = (line: Line): Record<string, string[]> =>
  Object.fromEntries(line.targets.map((t) => [t.id, [...new Set(t.acts.map((a) => a.op))]]));

describe("[A5.activity.service] the lines of what agents did", () => {
  test("one line per change of an agent, newest first; the person's own changes are not there", async () => {
    const mine = await create(user, "Fixture person's task");
    const a = await create(codex, "Fixture agent task", { priority: 2 });
    const patched = await update(codex, a, { set: { priority: 1, due: "2026-12-03" } });
    await update(user, mine, { set: { priority: 1 } });

    const { lines } = await activity();
    expect(lines.map((l) => l.seq)).toEqual([...lines.map((l) => l.seq)].sort((x, y) => y - x));
    expect(lines.every((l) => l.actor === "agent")).toBe(true);
    expect(lines.some((l) => l.targets.some((t) => t.id === mine))).toBe(false);
    // Two fields set by one request: one line, each field with its value before and after.
    expect(only(lines, patched)).toMatchObject({
      by: "script",
      count: 1,
      targets: [
        {
          kind: "task",
          id: a,
          name: "Fixture agent task",
          acts: [
            { op: "task.patch", field: "priority", from: 2, to: 1 },
            { op: "task.patch", field: "due", from: null, to: "2026-12-03" },
          ],
        },
      ],
    });
  });

  test("several tasks made by one request are one line, each with the place it was made in", async () => {
    const added = await call(claude, "task.add", {
      tasks: [
        { title: "Fixture batch 0", under: "Lumen/Portal" },
        { title: "Fixture batch 1", under: "Home" },
        { title: "Fixture batch 2", under: "Lumen/Portal" },
      ],
    });
    const ids = (added["tasks"] as { id: string }[]).map((t) => t.id);
    const line = only((await activity()).lines, seqOf(added));
    expect(line.count).toBe(3);
    expect(line.targets.map((t) => [t.id, t.created, t.acts])).toEqual([
      [ids[0], true, [{ op: "task.create", to: "Portal" }]],
      [ids[1], true, [{ op: "task.create", to: "Home" }]],
      [ids[2], true, [{ op: "task.create", to: "Portal" }]],
    ]);
  });

  test("a finish that makes a follow-up names both, each with what happened to it", async () => {
    const task = await create(codex, "Fixture finished with a follow-up");
    const finished = await call(codex, "task.finish", {
      task,
      outcome: "Done",
      library: "nothing reusable",
      follow_ups: [{ title: "Fixture follow-up" }],
      base: await asOf(),
    });
    const line = only((await activity()).lines, seqOf(finished));
    const next = line.targets.find((t) => t.id !== task)?.id ?? "";
    expect(line.targets.map((t) => [t.id, t.name, t.created === true])).toEqual([
      [task, "Fixture finished with a follow-up", false],
      [next, "Fixture follow-up", true],
    ]);
    expect(opsOf(line)).toEqual({ [task]: ["task.complete"], [next]: ["task.create"] });
  });

  test("free text says that it changed, never what it says; a move names where", async () => {
    const task = await create(codex, "Fixture text task", { under: "Home" });
    const text = await update(codex, task, {
      set: { brief: "Fixture words that stay off the line" },
    });
    const waiting = await update(codex, task, { set: { waiting_on: "Fixture person waited on" } });
    const moved = await update(codex, task, { set: { under: "Lumen/Portal" } });
    const { lines } = await activity();
    expect(only(lines, text).targets[0]?.acts).toEqual([{ op: "task.patch", field: "brief" }]);
    expect(only(lines, waiting).targets[0]?.acts).toEqual([
      { op: "task.patch", field: "waiting_on" },
    ]);
    expect(JSON.stringify(lines)).not.toContain("Fixture words");
    expect(JSON.stringify(lines)).not.toContain("Fixture person waited on");
    expect(only(lines, moved).targets[0]?.acts).toEqual([
      { op: "task.move", field: "under", from: "Home", to: "Portal" },
    ]);
  });

  test("a task made a step of another in its project reads as moved under that task", async () => {
    const parent = await create(codex, "Fixture parent task", { under: "Home" });
    const step = await create(codex, "Fixture step task", { under: "Home" });
    const moved = await update(codex, step, { set: { under: parent } });
    const ref = String(((await read("task.get", { task: parent }))["task"] as Json)["ref"]);
    const { lines } = await activity();
    expect(only(lines, moved).targets[0]?.acts).toEqual([
      { op: "task.move", field: "under", from: "Home", to: ref },
    ]);
  });

  test("the Inbox flag reads as a flag, both ways", async () => {
    const task = await create(codex, "Fixture inbox task", { inbox: false });
    const into = await update(codex, task, { set: { inbox: true } });
    const out = await update(codex, task, { set: { inbox: false } });
    const { lines } = await activity();
    expect(only(lines, into).targets[0]?.acts).toEqual([
      { op: "task.patch", field: "inbox", from: false, to: true },
    ]);
    expect(only(lines, out).targets[0]?.acts).toEqual([
      { op: "task.patch", field: "inbox", from: true, to: false },
    ]);
  });

  test("a change to a project names the project; a task's note and Trash name their task", async () => {
    const renamed = seqOf(
      await call(codex, "group.manage", {
        action: "rename",
        path: "Lumen/Portal",
        to: "Fixture portal renamed",
        base: await asOf(),
      }),
    );
    const task = await create(codex, "Fixture finished by an agent");
    const note = seqOf(
      await call(codex, "entry.add", { task, kind: "note", text: "Fixture note body" }),
    );
    const trashed = seqOf(await call(codex, "task.delete", { tasks: [task], base: await asOf() }));
    const { lines } = await activity();
    expect(only(lines, renamed).targets).toEqual([
      {
        kind: "project",
        id: project,
        name: "Fixture portal renamed",
        // A tree's change of a project's own fields, which the screen words by field: "renamed".
        acts: [{ op: "project.set", field: "title" }],
      },
    ]);
    expect(opsOf(only(lines, note))).toEqual({ [task]: ["note.add"] });
    expect(only(lines, trashed).targets).toMatchObject([{ id: task, trash: true }]);
    expect(JSON.stringify(lines)).not.toContain("Fixture note body");
  });

  test("a log entry says its kind, never its words", async () => {
    const task = await create(codex, "Fixture task an agent asks about");
    const asked = seqOf(
      await call(codex, "entry.add", { task, kind: "question", text: "Fixture question body" }),
    );
    const progress = seqOf(
      await call(codex, "entry.add", { task, kind: "progress", text: "Fixture progress body" }),
    );
    const { lines } = await activity();
    expect(only(lines, asked).targets[0]?.acts).toEqual([{ op: "log.add", to: "question" }]);
    expect(only(lines, progress).targets[0]?.acts).toEqual([{ op: "log.add", to: "progress" }]);
    expect(JSON.stringify(lines)).not.toContain("Fixture question body");
  });

  test("pages by commit number: older ones before the last, newer ones after the first, none twice", async () => {
    for (let i = 0; i < 7; i += 1) await create(codex, `Fixture paged ${String(i)}`);
    const every = (await activity({ limit: 200 })).lines;
    const seen: number[] = [];
    let page = await activity({ limit: 3 });
    seen.push(...page.lines.map((l) => l.seq));
    while (page.more) {
      page = await activity({ limit: 3, before: seen.at(-1) });
      seen.push(...page.lines.map((l) => l.seq));
    }
    expect(seen).toEqual(every.map((l) => l.seq));

    const top = every[0]?.seq ?? 0;
    expect(await activity({ after: top })).toEqual({ lines: [], more: false });
    const fresh = [
      await create(claude, "Fixture newer 1"),
      await create(claude, "Fixture newer 2"),
    ];
    const newer = await activity({ after: top, limit: 1 });
    expect(newer.more).toBe(true);
    expect(newer.lines.map((l) => l.targets[0]?.id)).toEqual([fresh[0]]);
    const rest = await activity({ after: newer.lines[0]?.seq });
    expect(rest).toMatchObject({ more: false, lines: [{ targets: [{ id: fresh[1] }] }] });
  });
});

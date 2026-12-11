// The person's digest of a task lists who made it and who changed its words, sources, pages and
// place, oldest first, for the small lines of its thread. Against a tree space in this thread,
// through the request path. Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Caller } from "../src/ops/caller.ts";
import { opCall, type OpsHost } from "../src/ops/index.ts";
import { tempRoot } from "./harness.ts";
import { treeHost, type TreeHost } from "./tree-host.ts";

let temp: { root: string; cleanup: () => void };
let space: TreeHost;

const host = (): OpsHost => space.host({ now: () => Date.now(), timeZone: () => "Europe/Lisbon" });
const user: Caller = { class: "cli-interactive", env: {} };
const agent: Caller = { class: "cli-agent", env: {} };

type Json = Record<string, unknown>;

let n = 0;
const call = async (caller: Caller, op: string, input: Json): Promise<Json> =>
  (await opCall(host(), caller, {
    op,
    input: { ...input, request_id: `fixture-changes-${String((n += 1)).padStart(6, "0")}` },
    space: space.spaceId,
  })) as Json;
const asOf = async (): Promise<string> =>
  String(((await opCall(host(), user, { op: "space.status", input: {} })) as Json)["as_of"]);
const update = async (caller: Caller, task: string, input: Json): Promise<void> => {
  await call(caller, "task.update", { task, ...input, base: await asOf() });
};
const read = async (caller: Caller, input: Json): Promise<Json> =>
  (await opCall(host(), caller, { op: "task.get", input, space: space.spaceId })) as Json;
/** The digest's changes as `what by name to`, in order. */
const changes = async (task: string): Promise<string[]> =>
  (((await read(user, { task }))["changes"] ?? []) as Json[]).map((c) =>
    [c["what"], c["by"], c["name"], c["to"]].filter((v) => typeof v === "string").join(" "),
  );

async function create(caller: Caller, draft: Json): Promise<string> {
  const added = await call(caller, "task.add", { tasks: [draft] });
  return String((added["tasks"] as { id: string }[])[0]?.id);
}

beforeAll(async () => {
  temp = tempRoot("changes");
  space = await treeHost(join(temp.root, "space"));
  await call(user, "group.manage", { action: "create", path: "Home" });
  await call(user, "group.manage", { action: "create", path: "Lumen" });
}, 60_000);

afterAll(() => {
  space.close();
  temp.cleanup();
});

describe("[A3.task.changes] who made a task and changed it, for its thread", () => {
  test("its creation, then each change of its words, sources, pages and place, by who made it", async () => {
    const task = await create(agent, {
      title: "Fixture made by an agent",
      brief: "Fixture brief",
      under: "Home",
      sources: [{ kind: "ticket", title: "Fixture ticket", key: "jira:FIX-1" }],
    });
    await update(agent, task, { set: { title: "Fixture renamed", brief: "Fixture next brief" } });
    await update(user, task, { description: { mode: "replace", text: "Fixture text" } });
    await update(user, task, { add_sources: [{ kind: "ticket", title: "Fixture other" }] });
    await call(agent, "page.write", {
      action: "create",
      on: task,
      title: "Fixture page",
      brief: "Fixture page brief",
      body: "Fixture body",
      why: "fixture",
    });
    await update(user, task, { set: { under: "Lumen" } });

    // What the request that made it wrote with it is its creation: its source is no change.
    expect(await changes(task)).toEqual([
      "created agent:unknown",
      "title agent:unknown",
      "brief agent:unknown",
      "description user",
      "source user",
      "page agent:unknown Fixture page",
      "moved user Home Lumen",
    ]);
    const listed = (await read(user, { task }))["changes"] as Json[];
    const times = listed.map((c) => Date.parse(String(c["at"])));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  test("a status, a priority or a log entry is no line", async () => {
    const task = await create(user, { title: "Fixture made by the person", under: "Home" });
    await update(user, task, { set: { status: "blocked", priority: 1 } });
    await call(agent, "entry.add", { task, kind: "progress", text: "Fixture progress" });
    expect(await changes(task)).toEqual(["created user"]);
  });

  test("an edit that stands undone is no line, nor its Undo; a Redo brings the edit back at its own time", async () => {
    const task = await create(user, { title: "Fixture to rename", under: "Home" });
    await update(user, task, { set: { title: "Fixture renamed" } });
    const edited = ((await read(user, { task }))["changes"] as Json[])[1]?.["at"];
    await call(user, "history.undo", {});
    expect(await changes(task)).toEqual(["created user"]);
    await call(user, "history.redo", {});
    const back = (await read(user, { task }))["changes"] as Json[];
    expect(back.map((c) => c["what"])).toEqual(["created", "title"]);
    expect(back[1]?.["at"]).toBe(edited);
    // An Undo another actor's newer work held back leaves the edit standing, and its line.
    await update(user, task, { set: { brief: "Fixture brief" } });
    await update(agent, task, { set: { brief: "Fixture agent's brief" } });
    await call(user, "history.undo", {});
    expect(await changes(task)).toEqual([
      "created user",
      "title user",
      "brief user",
      "brief agent:unknown",
    ]);
  });

  test("an agent's read and a read of sections carry none", async () => {
    const task = await create(user, { title: "Fixture read by an agent" });
    await update(user, task, { set: { brief: "Fixture brief" } });
    expect(await read(agent, { task })).not.toHaveProperty("changes");
    expect(await read(user, { task, sections: ["notes"] })).not.toHaveProperty("changes");
  });
});

describe("[A3.task.changes-made-with] a task's creation says whether it had a description", () => {
  test("made with words, its creation says so; made without and written later, it does not", async () => {
    const created = async (task: string) =>
      (((await read(user, { task }))["changes"] ?? []) as Json[]).find(
        (c) => c["what"] === "created",
      );
    const described = await create(user, { title: "Fixture with words", description: "Fixture" });
    expect(await created(described)).toMatchObject({ with_description: true });
    const bare = await create(user, { title: "Fixture without words" });
    await update(agent, bare, { description: { mode: "replace", text: "Fixture later" } });
    expect(await created(bare)).not.toHaveProperty("with_description");
  });
});

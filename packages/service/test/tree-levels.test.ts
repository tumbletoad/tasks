// What an agent is told about the levels above a project or a task four levels deep in a space on
// the new storage: read of the project, and get_task of a task in it, list every level up to the
// space, nearest first, each by its own title with the person's instructions there. Fixture text.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PageReadResult, TaskGetResult } from "@ttasks/contracts";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
const ids: Record<string, string> = {};
let task = "";

const CHAIN = [
  ["top", "Harbour"],
  ["mid", "Harbour site"],
  ["low", "Bookings"],
  ["leaf", "Reminders"],
] as const;

beforeAll(async () => {
  world = await treeWorld("tree-levels");
  w = await world.space("tree", false, (send) => {
    let under: string | undefined;
    for (const [key, title] of CHAIN) {
      const made = send("project.create", { title, ...(under === undefined ? {} : { under }) });
      under = String((made["project"] as Json)["id"]);
      ids[key] = under;
    }
    const added = send("tasks.add", { tasks: [{ title: "Send the reminder texts", under }] });
    task = String(((added["tasks"] as Json[])[0] ?? {})["ref"]);
  });
  for (const [on, text] of [
    ["top", "Write in British English."],
    ["low", "Texts go through the shared inbox."],
  ] as const) {
    await w.call("entry.add", { on: ids[on], kind: "note", text, for_agents: true }, USER);
  }
}, 120_000);
afterAll(async () => {
  await world.close();
});

type Level = Extract<ReturnType<typeof PageReadResult.parse>, { view: "node" }>["above"][number];
const shown = (levels: readonly Level[]) =>
  levels.map((l) => [l.kind, l.id, l.title, (l.instructions ?? []).map((n) => n.text)]);

describe("[S2.tree.levels] a read on a tree names every level above, each as what it is", () => {
  test("a project four levels deep lists all three projects above it and the space, nearest first", async () => {
    const view = PageReadResult.parse(await w.call("page.read", { target: ids["leaf"] }, AGENT));
    if (view.view !== "node") throw new Error("not a node");
    expect(view.title).toBe("Reminders");
    expect(shown(view.above)).toEqual([
      ["project", ids["low"], "Bookings", ["Texts go through the shared inbox."]],
      ["project", ids["mid"], "Harbour site", []],
      ["area", ids["top"], "Harbour", ["Write in British English."]],
      ["space", expect.any(String), expect.any(String), []],
    ]);
    expect(await w.problems()).toEqual([]);
  });

  test("a task in that project lists the project it is in, every level above it and the space", async () => {
    const got = TaskGetResult.parse(await w.call("task.get", { task }, AGENT));
    if (got.view !== "digest") throw new Error("not a digest");
    expect(shown(got.trail ?? [])).toEqual([
      ["project", ids["leaf"], "Reminders", []],
      ["project", ids["low"], "Bookings", ["Texts go through the shared inbox."]],
      ["project", ids["mid"], "Harbour site", []],
      ["area", ids["top"], "Harbour", ["Write in British English."]],
      ["space", expect.any(String), expect.any(String), []],
    ]);
  });
});

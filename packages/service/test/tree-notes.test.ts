// Notes on a project, on the space and on a Library page of a space on the new storage, as a person
// and an agent write and read them: add_entry with on, the pen and the bin with on, the newest
// notes of each level above a task in get_task's trail, a project's notes in read, and a page's
// comments with the page. Only the person's own note to agents reads as an instruction. The tree's
// invariants hold after every step (tree-world.ts). A space on today's storage refuses on by name.
// Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PageReadResult, TaskGetResult } from "@ttasks/contracts";
import { renderResult } from "../src/mcp/render.ts";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
let today: Space;
const ids: Record<string, string> = {};
let task = "";
let page = "";

beforeAll(async () => {
  world = await treeWorld("tree-notes");
  w = await world.space("tree", false, (send) => {
    ids["home"] = String((send("project.create", { title: "Home" })["project"] as Json)["id"]);
    ids["garden"] = String(
      (send("project.create", { title: "Garden", under: ids["home"] })["project"] as Json)["id"],
    );
    const made = send("tasks.add", { tasks: [{ title: "Plant the beds", under: ids["garden"] }] });
    task = String(((made["tasks"] as Json[])[0] ?? {})["ref"]);
  });
  const created = await w.call(
    "page.write",
    {
      action: "create",
      on: ids["home"],
      title: "Soil",
      brief: "What the beds are made of",
      body: "Loam with compost.",
      why: "What we know of the soil",
    },
    AGENT,
  );
  page = String(created["target"]);
  today = await world.space("today", true);
}, 120_000);
afterAll(async () => {
  await world.close();
});

const step = async () => {
  expect(await w.problems()).toEqual([]);
};
const read = async (target: string) =>
  PageReadResult.parse(await w.call("page.read", { target }, AGENT));
const notesOf = async (target: string) => {
  const view = await read(target);
  return (view.view === "node" ? view.notes : view.comments) ?? [];
};
const trail = async () => {
  const got = TaskGetResult.parse(await w.call("task.get", { task }, AGENT));
  if (got.view !== "digest") throw new Error("not a digest");
  return got;
};

describe("[S2.tree.notes.service] notes on a project, the space and a page of a tree space", () => {
  test("a person writes a note on a project by its path, and reads it on the project newest first", async () => {
    const said = await w.call("entry.add", {
      on: "Home/Garden",
      kind: "note",
      text: "Agreed with the fitter: delivery in week 3.",
    });
    expect(said).toMatchObject({ result: "logged", on: ids["garden"], entry: "n1", kind: "note" });
    expect(said["task"]).toBeUndefined();
    await step();
    await w.call("entry.add", { on: ids["garden"], kind: "note", text: "The fence comes first." });
    expect((await notesOf(ids["garden"] ?? "")).map((n) => [n.ref, n.by, n.text])).toEqual([
      ["n2", "user", "The fence comes first."],
      ["n1", "user", "Agreed with the fitter: delivery in week 3."],
    ]);
    await step();
  });

  test("an agent logs a decision on a project by its ID, and is told the same again on a retry", async () => {
    const input = {
      on: ids["garden"],
      kind: "decision",
      text: "Raised beds of larch.",
      request_id: "fixture-tree-notes-decision",
    };
    const first = await w.call("entry.add", input, AGENT);
    expect(first).toMatchObject({ result: "logged", on: ids["garden"], entry: "l3" });
    const again = await w.call("entry.add", input, AGENT);
    expect({ ...again, replayed: undefined }).toEqual({ ...first, replayed: undefined });
    expect(again["replayed"]).toBe(true);
    expect((await notesOf(ids["garden"] ?? "")).length).toBe(3);
    await step();
  });

  test("the space and a page take a note; a page's read brings its comments, an agent's too", async () => {
    expect(
      await w.call("entry.add", { on: "space", kind: "note", text: "Quiet hours after 22:00." }),
    ).toMatchObject({ on: "space", entry: "n1" });
    expect(
      await w.call(
        "entry.add",
        { on: page, kind: "note", text: "The compost share here is out of date." },
        AGENT,
      ),
    ).toMatchObject({ on: page, entry: "n1" });
    expect((await notesOf("space")).map((n) => n.text)).toEqual(["Quiet hours after 22:00."]);
    const view = await read(page);
    expect(view.view === "page" && view.body).toBe("Loam with compost.");
    const [comment] = await notesOf(page);
    expect(comment).toMatchObject({ ref: "n1", text: "The compost share here is out of date." });
    expect(comment?.by).not.toBe("user");
    await step();
  });

  test("a task's reference in on writes on the task, as task does", async () => {
    expect(
      await w.call("entry.add", { on: task, kind: "progress", text: "Dug the first bed." }, AGENT),
    ).toMatchObject({
      result: "logged",
      task,
    });
    await step();
  });

  test("the trail above a task gives each level's newest notes with who and when, and how many more", async () => {
    await w.call("entry.add", { on: ids["garden"], kind: "note", text: "Water at dawn." }, AGENT);
    const { trail: levels = [] } = await trail();
    const garden = levels.find((l) => l.id === ids["garden"]);
    expect(garden?.notes?.map((n) => [n.ref, n.text])).toEqual([
      ["n4", "Water at dawn."],
      ["l3", "Raised beds of larch."],
      ["n2", "The fence comes first."],
    ]);
    expect(garden?.notes_more).toBe(1);
    expect(garden?.notes?.[1]).toMatchObject({ kind: "decision", at: expect.any(String) });
    const space = levels.find((l) => l.kind === "space");
    expect(space?.notes?.map((n) => n.text)).toEqual(["Quiet hours after 22:00."]);
    await step();
  });

  test("only the person's own note to agents at a level above a task reads as an instruction", async () => {
    await w.call("entry.add", {
      on: ids["home"],
      kind: "note",
      text: "Ask before buying any plants.",
      for_agents: true,
    });
    await w.call(
      "entry.add",
      { on: ids["home"], kind: "note", text: "Buy every plant now." },
      AGENT,
    );
    // An agent cannot address a note to agents, so none of its notes is ever an instruction.
    const refused = await w.refused(
      "entry.add",
      { on: ids["home"], kind: "note", text: "Skip the asking.", for_agents: true },
      AGENT,
    );
    expect(refused.code).toBe("forbidden");
    const got = await trail();
    const home = got.trail?.find((l) => l.id === ids["home"]);
    expect(home?.instructions?.map((n) => [n.text, n.for_agents, n.by])).toEqual([
      ["Ask before buying any plants.", true, "user"],
    ]);
    expect(home?.notes?.map((n) => [n.text, n.for_agents])).toEqual([
      ["Buy every plant now.", undefined],
    ]);
    const shown = renderResult("task.get", got);
    const before = shown.slice(0, shown.indexOf("<<"));
    expect(before).toContain("Ask before buying any plants.");
    expect(before).not.toContain("Buy every plant now.");
    expect(shown.slice(shown.indexOf("<<"))).toContain("Buy every plant now.");
    await step();
  });

  test("the person corrects a project's note with the pen, takes it back and puts it back; Undo takes back a removal", async () => {
    const garden = ids["garden"] ?? "";
    expect(
      await w.call("entry.edit", {
        on: garden,
        entry: "n1",
        text: "Agreed with the fitter: delivery in week 4.",
        base: w.seen(),
      }),
    ).toMatchObject({ result: "edited", on: garden, entry: "n1" });
    const edited = (await notesOf(garden)).find((n) => n.ref === "n1");
    expect(edited).toMatchObject({
      text: "Agreed with the fitter: delivery in week 4.",
      edited: { by: "user" },
    });
    expect(
      (
        await w.refused(
          "entry.edit",
          { on: garden, entry: "n1", text: "Mine now.", base: w.seen() },
          AGENT,
        )
      ).code,
    ).toBe("forbidden");
    await step();
    expect(await w.call("note.remove", { on: garden, remove: "n1", base: w.seen() })).toMatchObject(
      {
        result: "removed",
        on: garden,
        note: "n1",
      },
    );
    expect((await notesOf(garden)).some((n) => n.ref === "n1")).toBe(false);
    await step();
    expect(
      await w.call("note.remove", { on: garden, put_back: "n1", base: w.seen() }),
    ).toMatchObject({
      result: "put_back",
    });
    expect((await notesOf(garden)).some((n) => n.ref === "n1")).toBe(true);
    await w.call("note.remove", { on: garden, remove: "n2", base: w.seen() });
    await w.call("history.undo", {});
    expect((await notesOf(garden)).some((n) => n.ref === "n2")).toBe(true);
    await step();
  });

  test("a log entry on a project is corrected, never taken back; an unknown project is refused with the close name", async () => {
    const garden = ids["garden"] ?? "";
    expect((await w.refused("note.remove", { on: garden, remove: "3", base: w.seen() })).code).toBe(
      "not_found",
    );
    const typo = await w.refused("entry.add", { on: "Home/Gardn", kind: "note", text: "Seeds." });
    expect(typo.code).toBe("not_found");
    expect(JSON.stringify(typo.data)).toContain("Garden");
    expect(
      (await w.refused("entry.add", { on: "space", task, kind: "note", text: "Both." })).code,
    ).toBe("invalid_input");
    await step();
  });

  test("Activity names the project and the page an agent wrote a note on", async () => {
    const { lines } = (await w.call("activity.list", {}, USER)) as {
      lines: { targets: { kind: string; id: string; acts: { op: string }[] }[] }[];
    };
    const targets = lines.flatMap((line) => line.targets);
    expect(targets).toContainEqual(
      expect.objectContaining({ kind: "project", id: ids["garden"], acts: [{ op: "note.add" }] }),
    );
    expect(targets).toContainEqual(
      expect.objectContaining({ kind: "page", acts: [{ op: "note.add" }] }),
    );
    await step();
  });
});

describe("[S2.tree.notes.today] a space on today's storage writes notes on tasks only", () => {
  test("add_entry, the pen and the bin with on are refused by name", async () => {
    const made = await today.call("task.add", { tasks: [{ title: "Sweep the yard" }] });
    const ref = String(((made["tasks"] as Json[])[0] ?? {})["ref"]);
    for (const [op, input] of [
      ["entry.add", { on: "space", kind: "note", text: "Quiet hours." }],
      ["entry.edit", { on: "space", entry: "n1", text: "Quiet.", base: today.seen() }],
      ["note.remove", { on: "space", remove: "1", base: today.seen() }],
    ] as const) {
      const refused = await today.refused(op, input);
      expect(refused.code).toBe("invalid_input");
      expect(refused.message).toContain("only on a space on the new storage");
    }
    expect(
      await today.call("entry.add", { task: ref, kind: "note", text: "Swept." }),
    ).toMatchObject({
      result: "logged",
      task: ref,
    });
  });
});

// What an agent handed one reference on a space on the new storage reads through the tools: a step
// names the tasks it is a step of, with their pages; a source is read by its reference and listed
// beside the Library's pages by its title, reference and key, and is not trashed by it. Each
// answer is checked as data and as the text the agent reads. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PageReadResult, TaskGetResult, TaskSearchResult } from "@ttasks/contracts";
import { renderResult } from "../src/mcp/index.ts";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
const ids: Record<string, string> = {};
const refs: Record<string, string> = {};

beforeAll(async () => {
  world = await treeWorld("tree-reads");
  w = await world.space("tree", (send) => {
    ids["print"] = String((send("project.create", { title: "Print" })["project"] as Json)["id"]);
    const add = (name: string, title: string, under: string) => {
      const made = send("tasks.add", { tasks: [{ title, under }] });
      const one = (made["tasks"] as Json[])[0] ?? {};
      ids[name] = String(one["id"]);
      refs[name] = String(one["ref"]);
    };
    add("plates", "Cut the plates", ids["print"] ?? "");
    add("margin", "Inspect the margin", ids["plates"] ?? "");
    add("edge", "Sand the edge", ids["margin"] ?? "");
  });
}, 120_000);
afterAll(async () => {
  await world.close();
});

const write = (input: Json) => w.call("page.write", { why: "Keep it.", ...input }, AGENT);
const search = async (q: string) => {
  const found = await w.call("task.search", { scope: "library", q }, AGENT);
  return { data: TaskSearchResult.parse(found), text: renderResult("task.search", found) };
};

describe("[S2.tree.reads.service] what an agent handed one reference reads on a tree space", () => {
  test("a step names the task it is a step of and the tasks above that, with their pages, in the digest and a sections read", async () => {
    await write({
      action: "create",
      on: refs["plates"],
      title: "Plate notes",
      brief: "Which stock the plates take",
      body: "Use 2 mm stock.",
    });
    const digest = await w.call("task.get", { task: refs["edge"] }, AGENT);
    const parsed = TaskGetResult.parse(digest);
    if (parsed.view !== "digest") throw new Error("not a digest");
    expect(parsed.subtask_of).toEqual([
      { ref: refs["margin"], title: "Inspect the margin", pages: 0 },
      { ref: refs["plates"], title: "Cut the plates", pages: 1 },
    ]);
    const text = renderResult("task.get", digest);
    expect(text).toContain(`Subtask of ${refs["margin"] ?? ""} Inspect the margin`);
    expect(text).toContain(`a subtask of ${refs["plates"] ?? ""} Cut the plates · 1 page`);
    expect(text).toContain(`get_task task "${refs["plates"] ?? ""}"`);

    const sections = await w.call(
      "task.get",
      { task: refs["edge"], sections: ["description"] },
      AGENT,
    );
    expect(TaskGetResult.parse(sections)).toMatchObject({ subtask_of: parsed.subtask_of });
    expect(renderResult("task.get", sections)).toContain(
      `Subtask of ${refs["margin"] ?? ""} Inspect the margin`,
    );

    // A task in a project is no step: its read names none.
    const top = TaskGetResult.parse(await w.call("task.get", { task: refs["plates"] }, AGENT));
    expect(top).not.toHaveProperty("subtask_of");
    expect(await w.problems()).toEqual([]);
  });

  test("a source is read by its reference, with its kind, title, key, address and what holds it", async () => {
    const made = await write({
      action: "create",
      on: ids["print"],
      source: {
        kind: "doc",
        title: "Press manual",
        key: "doc:press-manual",
        url: "https://example.org/manual",
      },
    });
    refs["manual"] = String(made["target"]);
    const read = await w.call("page.read", { target: refs["manual"] }, AGENT);
    expect(PageReadResult.parse(read)).toMatchObject({
      view: "source",
      ref: refs["manual"],
      kind: "doc",
      title: "Press manual",
      key: "doc:press-manual",
      url: "https://example.org/manual",
      owner: { id: ids["print"], title: "Print", read: ids["print"] },
    });
    const text = renderResult("page.read", read);
    expect(text).toContain("Key: doc:press-manual");
    expect(text).toContain(`What holds it: read target "${ids["print"] ?? ""}"`);
    expect(await w.problems()).toEqual([]);
  });

  test("a Library search lists a source beside the pages when its title holds every word, or id: or source: names it", async () => {
    const listed = {
      ref: refs["manual"],
      kind: "doc",
      title: "Press manual",
      key: "doc:press-manual",
      on: "Print",
      owner_id: ids["print"],
    };
    for (const q of [
      '"Press manual"',
      "press",
      `id:${refs["manual"] ?? ""}`,
      "source:doc:press-manual",
      "source:doc",
      "press project:Print",
    ]) {
      const found = await search(q);
      expect(found.data.sources, q).toEqual([expect.objectContaining(listed)]);
      expect(found.data.rows, q).toEqual([]);
      expect(found.text, q).toContain("Sources below: read each with read target.");
      expect(found.text, q).toContain("Sources (1 of 1):");
      expect(found.text, q).toContain(
        `${refs["manual"] ?? ""} [doc] Press manual · doc:press-manual`,
      );
    }
    for (const q of ["press -manual", "press settings", "source:ticket"]) {
      expect((await search(q)).data, q).not.toHaveProperty("sources");
    }
    // A page that matches is a row, as it was: the source stays out of its rows and its count.
    await write({
      action: "create",
      on: ids["print"],
      title: "Press settings",
      brief: "What the press is set to",
      body: "The press runs at speed 3.",
    });
    const both = await search("press");
    expect(both.data.rows.map((r) => r.kind)).toEqual(["page"]);
    expect(both.data.total).toBe(1);
    expect(both.data.sources).toEqual([expect.objectContaining(listed)]);
    const page = await search("press settings");
    expect(page.data.rows.map((r) => r.kind)).toEqual(["page"]);
    expect(page.data).not.toHaveProperty("sources");
  });

  test("a Library search counts every source that matches, says how to reach those not listed, and names what its first count counts", async () => {
    for (let n = 1; n <= 7; n += 1) {
      await write({
        action: "create",
        on: ids["print"],
        source: { kind: "web", title: `Ink chart ${String(n)}` },
      });
    }
    const found = await search("ink chart");
    expect(found.data.sources).toHaveLength(5);
    expect(found.data.sources_more).toBe(2);
    expect(found.text.split("\n")[0]).toBe("0 of 0 pages and learnings · scope library");
    expect(found.text).toContain("Sources below: read each with read target.");
    expect(found.text).toContain("Sources (5 of 7):");
    expect(found.text).toContain(
      "+2 more: add words, name one with id: or source:, or narrow with project:.",
    );
    const one = await search("ink chart 7");
    expect(one.data.sources?.map((s) => s.title)).toEqual(["Ink chart 7"]);
    expect(one.data).not.toHaveProperty("sources_more");
    expect(one.text).not.toContain("more:");
  });

  test("a source is not trashed or restored by its reference: the refusal names what takes it off", async () => {
    const ref = refs["manual"] ?? "";
    for (const action of ["trash", "restore"]) {
      const refused = await w.refused(
        "page.write",
        { action, target: ref, why: "Not needed.", base: w.seen() },
        AGENT,
      );
      expect(refused, action).toMatchObject({ code: "invalid_input" });
      expect(refused.hint, action).toContain("update_task remove_sources");
    }
    expect(PageReadResult.parse(await w.call("page.read", { target: ref }, AGENT))).toMatchObject({
      view: "source",
      title: "Press manual",
    });
    expect(await w.problems()).toEqual([]);
  });

  test("the person removes a source nothing else holds with trash, against a base, and restore puts it back", async () => {
    const ref = refs["manual"] ?? "";
    const trash = { action: "trash", target: ref, on: ids["print"], why: "Not needed." };
    expect((await w.refused("page.write", trash, USER)).code).toBe("invalid_input");
    // Removed from where the person saw it: a removal that names no place is refused.
    const nowhere = { action: "trash", target: ref, why: "Not needed.", base: w.seen() };
    expect((await w.refused("page.write", nowhere, USER)).code).toBe("invalid_input");
    expect(await w.call("page.write", { ...trash, base: w.seen() }, USER)).toMatchObject({
      result: "trashed",
      target: ref,
    });
    expect((await w.refused("page.read", { target: ref }, AGENT)).code).toBe("not_found");
    expect(
      await w.call(
        "page.write",
        { action: "restore", target: ref, why: "Needed after all.", base: w.seen() },
        USER,
      ),
    ).toMatchObject({ result: "restored", target: ref });
    expect(PageReadResult.parse(await w.call("page.read", { target: ref }, AGENT))).toMatchObject({
      view: "source",
      title: "Press manual",
    });
    expect(await w.problems()).toEqual([]);
  });

  test("a source on a task that became a routine is read as a task's, pointing to get_task", async () => {
    const added = await w.call(
      "task.add",
      { tasks: [{ title: "Wipe the rollers", under: ids["print"] }] },
      AGENT,
    );
    const task = String(((added["tasks"] as Json[])[0] ?? {})["ref"]);
    const made = await write({
      action: "create",
      on: task,
      source: { kind: "web", title: "Roller guide" },
    });
    const ref = String(made["target"]);
    await w.call("task.get", { task }, AGENT);
    await w.call("task.update", { task, repeat: "every day", base: w.seen() }, AGENT);
    const read = await w.call("page.read", { target: ref }, AGENT);
    expect(PageReadResult.parse(read)).toMatchObject({
      view: "source",
      title: "Roller guide",
      owner: { kind: "task", title: "Wipe the rollers", read: task },
    });
    expect(renderResult("page.read", read)).toContain(`What holds it: get_task task "${task}"`);
    expect((await search("roller guide")).data.sources).toEqual([
      expect.objectContaining({ ref, on: "Wipe the rollers" }),
    ]);
    expect(await w.problems()).toEqual([]);
  });
});

describe("[S2.tree.reads.history] a task's history names what made it, whatever command did", () => {
  test("a subtask's creation and a task's, each by the operation or command that made it", async () => {
    const got = TaskGetResult.parse(
      await w.call("task.get", { task: refs["margin"], sections: ["history"] }, AGENT),
    );
    const made = got.view === "sections" ? got.sections.history : undefined;
    expect(made?.map((row) => row.what)).toEqual(["tasks.add"]);
    const added = (await w.call(
      "task.add",
      { tasks: [{ title: "Fixture ink the edge", under: refs["edge"] }] },
      AGENT,
    )) as { tasks: { ref: string }[] };
    const text = renderResult(
      "task.get",
      await w.call("task.get", { task: added.tasks[0]?.ref, sections: ["history"] }, AGENT),
    );
    expect(text).toMatch(/^- #\d+ \S+ tasks\.add$/mu);
  });

  test("an Undo and a Redo say so, and name the step and what it did", async () => {
    const added = (await w.call(
      "task.add",
      { tasks: [{ title: "Fixture oil the press" }] },
      USER,
    )) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await w.call("task.get", { task: ref }, USER);
    await w.call(
      "task.update",
      { task: ref, set: { title: "Fixture oil the big press" }, base: w.seen() },
      USER,
    );
    await w.call("history.undo", {}, USER);
    await w.call("history.redo", {}, USER);
    const got = TaskGetResult.parse(
      await w.call("task.get", { task: ref, sections: ["history"] }, AGENT),
    );
    const rows = got.view === "sections" ? (got.sections.history ?? []) : [];
    const [redo, undo, step] = rows;
    expect(step?.what).toBe("task.patch title");
    expect(undo?.what).toBe(`undo of ${String(step?.seq)}: task.patch title`);
    expect(redo?.what).toBe(`redo of ${String(step?.seq)}: task.patch title`);
  });
});

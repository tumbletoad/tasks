// What an agent handed one reference on a space on the new storage reads through the tools: a step
// names the tasks it is a step of, with their pages; a source is read by its reference, found in
// the Library by its title, reference and key, and taken out and put back by its reference. Each
// answer is checked as data and as the text the agent reads. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PageReadResult, TaskGetResult, TaskSearchResult } from "@ttasks/contracts";
import { renderResult } from "../src/mcp/index.ts";
import { AGENT, treeWorld, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
let today: Space;
const ids: Record<string, string> = {};
const refs: Record<string, string> = {};

beforeAll(async () => {
  world = await treeWorld("tree-reads");
  w = await world.space("tree", false, (send) => {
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
  today = await world.space("today", true);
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
    expect(parsed.step_of).toEqual([
      { ref: refs["margin"], title: "Inspect the margin", pages: 0 },
      { ref: refs["plates"], title: "Cut the plates", pages: 1 },
    ]);
    const text = renderResult("task.get", digest);
    expect(text).toContain(`Step of ${refs["margin"] ?? ""} Inspect the margin`);
    expect(text).toContain(`a step of ${refs["plates"] ?? ""} Cut the plates · 1 page`);
    expect(text).toContain(`get_task task "${refs["plates"] ?? ""}"`);

    const sections = await w.call("task.get", { task: refs["edge"], sections: ["context"] }, AGENT);
    expect(TaskGetResult.parse(sections)).toMatchObject({ step_of: parsed.step_of });
    expect(renderResult("task.get", sections)).toContain(
      `Step of ${refs["margin"] ?? ""} Inspect the margin`,
    );

    // A task in a project is no step: its read names none.
    const top = TaskGetResult.parse(await w.call("task.get", { task: refs["plates"] }, AGENT));
    expect(top).not.toHaveProperty("step_of");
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

  test("a Library search finds a source by its title, its reference, its key and its kind, and a word it lacks leaves it out", async () => {
    const row = {
      kind: "source",
      ref: refs["manual"],
      source: "doc",
      title: "Press manual",
      key: "doc:press-manual",
      on: "Print",
    };
    for (const q of [
      '"Press manual"',
      "press",
      `id:${refs["manual"] ?? ""}`,
      "source:doc:press-manual",
      "source:doc",
    ]) {
      const found = await search(q);
      expect(found.data.rows, q).toEqual([expect.objectContaining(row)]);
      expect(found.text, q).toContain(`${refs["manual"] ?? ""} [doc] Press manual`);
    }
    expect((await search("press -manual")).data.rows).toEqual([]);
    expect((await search("source:ticket")).data.rows).toEqual([]);
    // A page and a source both match: the source by its title, the page by its words.
    await write({
      action: "create",
      on: ids["print"],
      title: "Press settings",
      brief: "What the press is set to",
      body: "The press runs at speed 3.",
    });
    expect((await search("press")).data.rows.map((r) => r.kind)).toEqual(["source", "page"]);
  });

  test("an agent takes a source out by its reference and puts it back, each against the base it read", async () => {
    const ref = refs["manual"] ?? "";
    const seen = String((await w.call("page.read", { target: ref }, AGENT))["as_of"]);
    const out = await write({ action: "trash", target: ref, base: seen });
    expect(out).toMatchObject({ result: "trashed", target: ref, on: "Print" });
    expect((await search("source:doc:press-manual")).data.rows).toEqual([]);
    expect(await w.refused("page.read", { target: ref }, AGENT)).toMatchObject({
      code: "not_found",
    });
    const back = await write({ action: "restore", target: ref, base: String(out["as_of"]) });
    expect(back).toMatchObject({ result: "restored", target: ref, on: "Print" });
    expect(PageReadResult.parse(await w.call("page.read", { target: ref }, AGENT))).toMatchObject({
      view: "source",
      title: "Press manual",
    });
    expect(await w.problems()).toEqual([]);
  });

  test("a space on today's storage keeps its Library search: source: is refused by name", async () => {
    const refused = await today.refused(
      "task.search",
      { scope: "library", q: "source:doc:press-manual" },
      AGENT,
    );
    expect(refused).toMatchObject({ code: "invalid_input" });
    expect(refused.message).toContain("takes words, id:, project: and area:");
  });
});

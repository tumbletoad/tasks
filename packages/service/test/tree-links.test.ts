// Sources on a project and on the space, and links from a node to a page or a source elsewhere in
// the tree, of a space on the new storage, as an agent files and meets them and a person tidies
// them: write_page create with source, move of a source, link and unlink; a project's read and
// get_task's trail. A capture of a source's key still finds its task after the source moved. The
// tree's invariants hold after every step (tree-world.ts). A space on today's storage refuses
// them by name. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PageReadResult, PageWriteResult, TaskGetResult } from "@ttasks/contracts";
import { renderResult } from "../src/mcp/render.ts";
import { treeTables } from "../src/ops/tree.ts";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
let today: Space;
const ids: Record<string, string> = {};
let task = "";
let soil = "";

beforeAll(async () => {
  world = await treeWorld("tree-links");
  w = await world.space("tree", false, (send) => {
    ids["home"] = String((send("project.create", { title: "Home" })["project"] as Json)["id"]);
    for (const [key, title] of [
      ["garden", "Garden"],
      ["kitchen", "Kitchen"],
    ] as const) {
      ids[key] = String(
        (send("project.create", { title, under: ids["home"] })["project"] as Json)["id"],
      );
    }
    const made = send("tasks.add", { tasks: [{ title: "Tile the floor", under: ids["kitchen"] }] });
    task = String(((made["tasks"] as Json[])[0] ?? {})["ref"]);
  });
  const created = await w.call(
    "page.write",
    {
      action: "create",
      on: ids["garden"],
      title: "Soil",
      brief: "What the beds are made of",
      body: "Loam with compost.",
      why: "What we know of the soil",
    },
    AGENT,
  );
  soil = String(created["target"]);
  today = await world.space("today", true);
}, 120_000);
afterAll(async () => {
  await world.close();
});

const step = async () => {
  expect(await w.problems()).toEqual([]);
};
const node = async (target: string) => {
  const view = PageReadResult.parse(await w.call("page.read", { target }, AGENT));
  if (view.view !== "node") throw new Error("not a node");
  return view;
};
const write = async (input: Json, who = AGENT) =>
  PageWriteResult.parse(await w.call("page.write", { why: "fixture", ...input }, who));
const trail = async (of = task) => {
  const got = TaskGetResult.parse(await w.call("task.get", { task: of }, AGENT));
  if (got.view !== "digest") throw new Error("not a digest");
  return got;
};
/** The commit an as_of names. */
const seqOf = (asOf: unknown): number => Number(String(asOf).split(".")[1]);
const levelOf = async (id: string, of = task) =>
  (await trail(of)).trail?.find((level) => level.id === id);

const SPEC = {
  kind: "doc",
  title: "Tile adhesive data sheet",
  url: "https://example.com/adhesive.pdf",
  who: "Supplier",
};

describe("[S2.tree.links.service] sources on any node and links across the tree", () => {
  test("an agent files a source on a project: the project's read lists it whole, the trail below names it", async () => {
    const said = await write({ action: "create", on: "Home/Kitchen", source: SPEC });
    expect(said).toMatchObject({ result: "created", on: "Kitchen" });
    const ref = said.target;
    await step();
    const view = await node(ids["kitchen"] ?? "");
    expect(view.sources).toEqual([{ ref, ...SPEC }]);
    // The trail is read with every task: a reference, kind and title, never the address.
    expect((await levelOf(ids["kitchen"] ?? ""))?.sources).toEqual([
      { ref, kind: "doc", title: SPEC.title },
    ]);
    // The space takes one too.
    expect(
      await write({ action: "create", on: "space", source: { kind: "web", title: "House rules" } }),
    ).toMatchObject({ result: "created" });
    expect((await node("space")).sources?.map((s) => s.title)).toEqual(["House rules"]);
    await step();
  });

  test("a create with source and a page's text is refused by name, and writes nothing", async () => {
    const refused = await w.refused(
      "page.write",
      { action: "create", on: "Home/Kitchen", title: "Adhesive", source: SPEC, why: "fixture" },
      AGENT,
    );
    expect(refused.code).toBe("invalid_input");
    expect(JSON.stringify(refused.data)).toContain("title");
    expect((await node(ids["kitchen"] ?? "")).sources).toHaveLength(1);
  });

  test("a page of one project is linked from its sibling: the sibling's read and the trail below it name it and where it lives", async () => {
    const linked = await write({ action: "link", on: "Home/Kitchen", target: soil });
    expect(linked).toMatchObject({ result: "linked", target: soil, on: "Garden" });
    expect(await write({ action: "link", on: ids["kitchen"], target: soil })).toMatchObject({
      result: "no_change",
    });
    await step();
    expect((await node(ids["kitchen"] ?? "")).links).toEqual([
      { ref: soil, title: "Soil", on: "Garden", brief: "What the beds are made of" },
    ]);
    expect((await levelOf(ids["kitchen"] ?? ""))?.links).toEqual([
      { ref: soil, title: "Soil", on: "Garden" },
    ]);
    // The page itself stays where it is: one page, not a copy.
    expect((await node(ids["kitchen"] ?? "")).pages).toEqual([]);
    expect((await node(ids["garden"] ?? "")).pages.map((p) => p.ref)).toEqual([soil]);
  });

  test("a link follows its target: moved, it names the new home; in the Trash, it is gone until Restore", async () => {
    await write({ action: "move", target: soil, to: "Home" });
    expect((await node(ids["kitchen"] ?? "")).links?.map((l) => l.on)).toEqual(["Home"]);
    await write({ action: "trash", target: soil });
    expect((await node(ids["kitchen"] ?? "")).links).toBeUndefined();
    expect((await levelOf(ids["kitchen"] ?? ""))?.links).toBeUndefined();
    await write({ action: "restore", target: soil });
    expect((await node(ids["kitchen"] ?? "")).links?.map((l) => l.ref)).toEqual([soil]);
    // Moved onto the node that links it, it is that node's own page, listed once.
    await write({ action: "move", target: soil, to: ids["kitchen"] });
    const here = await node(ids["kitchen"] ?? "");
    expect(here.links).toBeUndefined();
    expect(here.pages.map((p) => p.ref)).toEqual([soil]);
    await write({ action: "move", target: soil, to: ids["garden"] });
    await step();
  });

  test("the person unlinks a page; linking it again brings the link back", async () => {
    expect(await write({ action: "unlink", on: ids["kitchen"], target: soil }, USER)).toMatchObject(
      { result: "unlinked", target: soil, on: "Garden" },
    );
    expect((await node(ids["kitchen"] ?? "")).links).toBeUndefined();
    expect(await write({ action: "unlink", on: ids["kitchen"], target: soil }, USER)).toMatchObject(
      { result: "no_change" },
    );
    expect(await write({ action: "link", on: ids["kitchen"], target: soil }, USER)).toMatchObject({
      result: "linked",
    });
    expect((await node(ids["kitchen"] ?? "")).links?.map((l) => l.ref)).toEqual([soil]);
    await step();
  });

  test("a source moves to where it belongs, and a project links a source that lives elsewhere", async () => {
    const made = await write({
      action: "create",
      on: ids["garden"],
      source: { kind: "email", title: "Delivery of the tiles" },
    });
    const ref = made.target;
    expect(await write({ action: "move", target: ref, to: "Home/Kitchen" })).toMatchObject({
      result: "moved",
      target: ref,
      on: "Kitchen",
    });
    expect((await node(ids["garden"] ?? "")).sources).toBeUndefined();
    expect((await node(ids["kitchen"] ?? "")).sources?.map((s) => s.ref)).toContain(ref);
    expect(await write({ action: "link", on: ids["garden"], target: ref })).toMatchObject({
      result: "linked",
      on: "Kitchen",
    });
    expect((await node(ids["garden"] ?? "")).links).toEqual([
      { ref, title: "Delivery of the tiles", on: "Kitchen", kind: "email" },
    ]);
    await step();
  });

  test("the person's trail names where each source and link is, which an agent's leaves out", async () => {
    const made = await write({
      action: "create",
      on: ids["home"],
      source: { kind: "web", title: "Tile catalogue", url: "https://example.com/tiles" },
    });
    await write({ action: "link", on: ids["home"], target: soil });
    const person = TaskGetResult.parse(await w.call("task.get", { task }, USER));
    if (person.view !== "digest") throw new Error("not a digest");
    const home = person.trail?.find((level) => level.id === ids["home"]);
    expect(home?.sources).toEqual([
      {
        ref: made.target,
        kind: "web",
        title: "Tile catalogue",
        url: "https://example.com/tiles",
      },
    ]);
    expect(home?.links).toEqual([{ ref: soil, title: "Soil", on: "Garden" }]);
    expect((await levelOf(ids["home"] ?? ""))?.sources).toEqual([
      { ref: made.target, kind: "web", title: "Tile catalogue" },
    ]);
    await write({ action: "unlink", on: ids["home"], target: soil });
    await write({ action: "trash", target: made.target, on: ids["home"], base: w.seen() }, USER);
    await step();
  });

  test("the person's trash of a source another node holds is refused, naming how many; of one nothing else holds it removes it, and Undo puts it back", async () => {
    const made = await write({
      action: "create",
      on: ids["garden"],
      source: { kind: "doc", title: "Wrong sheet" },
    });
    const ref = made.target;
    await write({ action: "link", on: ids["kitchen"], target: ref });
    const held = await w.refused(
      "page.write",
      { action: "trash", target: ref, on: ids["garden"], why: "fixture", base: w.seen() },
      USER,
    );
    expect(held.message).toContain("1 other place holds this source");
    expect((await node(ids["kitchen"] ?? "")).links?.map((l) => l.ref)).toContain(ref);
    await write({ action: "unlink", on: ids["kitchen"], target: ref }, USER);
    expect(
      await write({ action: "trash", target: ref, on: ids["garden"], base: w.seen() }, USER),
    ).toMatchObject({
      result: "trashed",
      target: ref,
      on: "Garden",
    });
    expect((await node(ids["garden"] ?? "")).sources?.map((s) => s.ref) ?? []).not.toContain(ref);
    await step();
    await w.call("history.undo", {});
    expect((await node(ids["garden"] ?? "")).sources?.map((s) => s.ref)).toContain(ref);
    await w.call("history.redo", {});
    expect((await node(ids["garden"] ?? "")).sources?.map((s) => s.ref) ?? []).not.toContain(ref);
    await step();
  });

  test("a link is on a project or the space: a task in on is refused by name", async () => {
    const refused = await w.refused(
      "page.write",
      { action: "link", on: task, target: soil, why: "fixture" },
      AGENT,
    );
    expect(refused.code).toBe("invalid_input");
    expect(refused.message).toContain("project or the space");
  });

  test("a capture finds its task again after its source moved to the project: one task, one source", async () => {
    const draft = {
      title: "Answer the fitter",
      under: ids["kitchen"],
      sources: [{ key: "mail:fitter-1", kind: "email", title: "When can you come?" }],
    };
    const first = await w.call("task.add", { tasks: [draft] }, AGENT);
    const captured = ((first["tasks"] as Json[])[0] ?? {})["ref"] as string;
    const got = TaskGetResult.parse(await w.call("task.get", { task: captured }, AGENT));
    const source = got.view === "digest" ? got.task.sources[0]?.id : undefined;
    expect(source).toBeDefined();
    expect(
      await write({ action: "move", target: String(source), to: ids["kitchen"] }),
    ).toMatchObject({ result: "moved", on: "Kitchen" });
    const again = await w.call("task.add", { tasks: [draft] }, AGENT);
    expect((again["tasks"] as Json[])[0]).toMatchObject({ result: "exists", ref: captured });
    const titles = (await node(ids["kitchen"] ?? "")).sources?.map((s) => s.title) ?? [];
    expect(titles.filter((t) => t === "When can you come?")).toHaveLength(1);
    await step();
  });

  test("a keyed source on a project, then captured: a new task holds that same source, and the next capture finds the task", async () => {
    const key = "mail:plumber-1";
    await write({
      action: "create",
      on: ids["kitchen"],
      source: { key, kind: "email", title: "Plumbing quote" },
    });
    const draft = {
      title: "Book the plumber",
      under: ids["kitchen"],
      sources: [{ key, kind: "email", title: "Plumbing quote" }],
    };
    const first =
      ((await w.call("task.add", { tasks: [draft] }, AGENT))["tasks"] as Json[])[0] ?? {};
    expect(first["result"]).toBe("created");
    const again = (await w.call("task.add", { tasks: [draft] }, AGENT))["tasks"] as Json[];
    expect(again[0]).toMatchObject({ result: "exists", ref: first["ref"] });
    const quotes = (await node(ids["kitchen"] ?? "")).sources?.filter(
      (s) => s.title === "Plumbing quote",
    );
    expect(quotes).toHaveLength(1);
    // Filed again on the project, the key's source is held there, not made twice.
    expect(
      await write({
        action: "create",
        on: ids["kitchen"],
        source: { key, kind: "email", title: "Plumbing quote" },
      }),
    ).toMatchObject({ result: "no_change", target: quotes?.[0]?.ref });
    await step();
  });

  test("the trail names a level's newest source and link and counts the rest, inside the data block", async () => {
    const level = await levelOf(ids["kitchen"] ?? "");
    expect(level?.sources).toHaveLength(1);
    expect((level?.sources_more ?? 0) > 0).toBe(true);
    const text = renderResult("task.get", await trail());
    const open = text.indexOf("<<");
    const sourceAt = text.indexOf("[email] Plumbing quote");
    expect(open).toBeGreaterThanOrEqual(0);
    expect(sourceAt).toBeGreaterThan(open);
    expect(text).toContain(`${soil} Soil · on Garden`);
    expect(text).not.toContain("example.com");
  });

  test("a read's as_of covers the links it shows: one made after the read took its snapshot is not shown", async () => {
    const served = world.service.ops.spaces().find((s) => s.id === w.id)?.reader;
    if (served === undefined) throw new Error("the space is not served");
    const reader = treeTables(served);
    const original = reader.transaction.bind(reader);
    const shed = await w.call("group.manage", { action: "create", path: "Home/Shed" });
    const id = (shed["group"] as { id: string }).id;
    let made: Json | undefined;
    const held: typeof reader.transaction = async (mode, queries) => {
      const answer = await original(mode, queries);
      if (made === undefined && queries.some((q) => q.sql.includes("FROM node_texts"))) {
        made = await w.call(
          "page.write",
          { action: "link", on: id, target: soil, why: "fixture" },
          AGENT,
        );
      }
      return answer;
    };
    reader.transaction = held;
    let view: Json;
    try {
      view = await w.call("page.read", { target: id }, USER);
    } finally {
      reader.transaction = original;
    }
    expect(made?.["result"]).toBe("linked");
    const shown = ((view["links"] as Json[] | undefined) ?? []).length > 0;
    // Shown only with an as_of at or after the link's commit.
    expect(!shown || seqOf(view["as_of"]) >= seqOf(made?.["as_of"])).toBe(true);
    expect(shown).toBe(false);
    await step();
  });

  test("a trail read while a source lands is read again: the answer's as_of covers the source it shows", async () => {
    const served = world.service.ops.spaces().find((s) => s.id === w.id)?.reader;
    if (served === undefined) throw new Error("the space is not served");
    const reader = treeTables(served);
    const original = reader.transaction.bind(reader);
    let made: Json | undefined;
    const held: typeof reader.transaction = async (mode, queries) => {
      const answer = await original(mode, queries);
      // Right after the trail takes the levels above the task, an agent files a source above it.
      if (made === undefined && queries.some((q) => q.sql.includes("up(id, depth)"))) {
        made = await w.call(
          "page.write",
          {
            action: "create",
            on: ids["kitchen"],
            source: { kind: "web", title: "Grout colours" },
            why: "fixture",
          },
          AGENT,
        );
      }
      return answer;
    };
    reader.transaction = held;
    let got: Awaited<ReturnType<typeof trail>>;
    try {
      got = await trail();
    } finally {
      reader.transaction = original;
    }
    expect(made?.["result"]).toBe("created");
    const level = got.trail?.find((l) => l.id === ids["kitchen"]);
    expect(level?.sources?.map((s) => s.title)).toEqual(["Grout colours"]);
    expect(seqOf(got.as_of)).toBeGreaterThanOrEqual(seqOf(made?.["as_of"]));
    await step();
  });

  test("a keyed source filed on a project and moved onto a task is held there: a capture finds that task, with one source", async () => {
    const key = "mail:tiler-1";
    const filed = await write({
      action: "create",
      on: ids["kitchen"],
      source: { key, kind: "email", title: "Tiler's offer" },
    });
    const made = await w.call(
      "task.add",
      { tasks: [{ title: "Accept the offer", under: ids["kitchen"] }] },
      AGENT,
    );
    const accept = String(((made["tasks"] as Json[])[0] ?? {})["ref"]);
    expect(await write({ action: "move", target: filed.target, to: accept })).toMatchObject({
      result: "moved",
      on: accept,
    });
    const held = TaskGetResult.parse(await w.call("task.get", { task: accept }, AGENT));
    expect(held.view === "digest" && held.task.sources.map((s) => s.title)).toEqual([
      "Tiler's offer",
    ]);
    const again = await w.call(
      "task.add",
      {
        tasks: [
          { title: "Tiler", under: ids["kitchen"], sources: [{ key, kind: "email", title: "x" }] },
        ],
      },
      AGENT,
    );
    expect((again["tasks"] as Json[])[0]).toMatchObject({ result: "exists", ref: accept });
    await step();
  });

  test("a key filed on a project again after its link there was removed comes back, with no base", async () => {
    const key = "mail:painter-1";
    const source = { key, kind: "email", title: "Paint quote" };
    await write({ action: "create", on: ids["garden"], source });
    const linked = await write({ action: "create", on: ids["kitchen"], source });
    expect(linked).toMatchObject({ result: "linked", on: "Garden" });
    await write({ action: "unlink", on: ids["kitchen"], target: linked.target }, USER);
    expect((await node(ids["kitchen"] ?? "")).links?.map((l) => l.ref) ?? []).not.toContain(
      linked.target,
    );
    expect(await write({ action: "create", on: ids["kitchen"], source }, USER)).toMatchObject({
      result: "linked",
      target: linked.target,
    });
    expect((await node(ids["kitchen"] ?? "")).links?.map((l) => l.ref)).toContain(linked.target);
    await step();
  });

  test("a key whose home is a task in the Trash, filed on a project, lives there from then on; the task's Restore still finds it", async () => {
    const key = "mail:roofer-1";
    const made = await w.call(
      "task.add",
      {
        tasks: [
          {
            title: "Call the roofer",
            under: ids["garden"],
            sources: [{ key, kind: "email", title: "Roof leak" }],
          },
        ],
      },
      AGENT,
    );
    const roofer = String(((made["tasks"] as Json[])[0] ?? {})["ref"]);
    await w.call("task.delete", { tasks: [roofer], base: w.seen() }, USER);
    const filed = await write({
      action: "create",
      on: ids["garden"],
      source: { key, kind: "email", title: "Roof leak" },
    });
    expect(filed).toMatchObject({ result: "linked", on: "Garden" });
    const here = await node(ids["garden"] ?? "");
    expect(here.sources?.filter((s) => s.title === "Roof leak").map((s) => s.ref)).toEqual([
      filed.target,
    ]);
    await w.call("task.delete", { tasks: [roofer], restore: true, base: w.seen() }, USER);
    const back = TaskGetResult.parse(await w.call("task.get", { task: roofer }, AGENT));
    expect(back.view === "digest" && back.task.sources.map((s) => s.title)).toEqual(["Roof leak"]);
    await step();
  });
});

describe("[S2.tree.links.today] a space on today's storage keeps sources on tasks and has no links", () => {
  test("link, unlink and create with source are refused by name, and a page is written as before", async () => {
    for (const input of [
      { action: "link", on: "space", target: "M-1" },
      { action: "unlink", on: "space", target: "M-1" },
      { action: "create", on: "space", source: { kind: "doc", title: "Rules" } },
    ]) {
      const refused = await today.refused("page.write", { ...input, why: "fixture" }, AGENT);
      expect(refused.code).toBe("invalid_input");
      expect(refused.message).toContain("new storage");
    }
    expect(
      await today.call(
        "page.write",
        { action: "create", on: "space", title: "Rules", brief: "House rules", why: "fixture" },
        AGENT,
      ),
    ).toMatchObject({ result: "created" });
  });
});

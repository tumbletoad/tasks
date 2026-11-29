// Projects at any depth on a space on the new storage, through organize (group.manage), as a person
// and an agent keep them: made inside a project at any depth, renamed, moved with what is under
// them, archived and back; the list as the tree; a search in: a project; get_task's trail. The
// tree's invariants hold after every step (tree-world.ts). A space on today's storage changes
// nothing and refuses what only the tree has by name. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { findEntry } from "@ttasks/contracts";
import type { Caller } from "../src/ops/index.ts";
import { AGENT, treeWorld, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
let today: Space;
beforeAll(async () => {
  world = await treeWorld("tree-projects");
  w = await world.space("tree");
  today = await world.space("today", true);
}, 120_000);
afterAll(async () => {
  await world.close();
});

interface Row {
  id: string;
  name: string;
  path: string;
  active: number;
  archived?: true;
}

/** organize, its answer held to the contract, and the tree's invariants after a write. */
const organize = async (action: string, input: Json = {}, who?: Caller) => {
  const answer = await w.call(
    "group.manage",
    { action, ...input, ...(action === "list" || action === "create" ? {} : { base: w.seen() }) },
    who,
  );
  expect(findEntry("group.manage")?.output.safeParse(answer).error).toBeUndefined();
  if (action !== "list") expect(await w.problems()).toEqual([]);
  return answer as Json & { projects: Row[]; group?: { id: string; name?: string } };
};
const paths = (answer: { projects: Row[] }) => answer.projects.map((p) => p.path);
const idOf = (answer: { group?: { id: string } }) => answer.group?.id ?? "";

describe("[S2.tree.projects.service] projects at any depth through organize on a tree space", () => {
  let renovation: string;
  let kitchen: string;
  let worktop: string;
  let measure: string;

  test("a project four levels deep, the new levels above one in one call, and one that exists", async () => {
    await organize("create", { path: "Home" });
    renovation = idOf(await organize("create", { path: "Home/Renovation" }));
    kitchen = idOf(await organize("create", { path: "home/renovation/Kitchen" }));
    const made = await organize("create", { path: "Home/Renovation/Kitchen/Worktop" });
    expect(made).toMatchObject({ result: "created", group: { kind: "project", name: "Worktop" } });
    worktop = idOf(made);

    const before = w.seen();
    const again = await organize("create", { path: "Home/Renovation/Kitchen/Worktop" });
    expect(again).toMatchObject({ result: "no_change", group: { id: worktop } });
    expect(again["as_of"]).toBe(before);

    const chain = await organize("create", { path: "Writing/Essays/Rivers" });
    expect(chain["result"]).toBe("created");
    expect(paths(chain)).toEqual([
      "Home",
      "Home/Renovation",
      "Home/Renovation/Kitchen",
      "Home/Renovation/Kitchen/Worktop",
      "Writing",
      "Writing/Essays",
      "Writing/Essays/Rivers",
    ]);
    // An agent makes one inside a project it names by ID.
    const sink = await organize("create", { path: `${kitchen}/Sink` }, AGENT);
    expect(sink).toMatchObject({ result: "created", group: { name: "Sink" } });
  });

  test("the list answers as the tree, with each project's open tasks below it counted once", async () => {
    const added = (await w.call("task.add", {
      tasks: [{ title: "Measure the corner", project: worktop }],
    })) as { tasks: { ref: string }[] };
    measure = added.tasks[0]?.ref ?? "";
    await w.call("task.add", { tasks: [{ title: "Book the electrician", project: renovation }] });
    expect(await w.problems()).toEqual([]);
    const list = await organize("list");
    const count = (path: string) => list.projects.find((p) => p.path === path)?.active;
    expect(count("Home")).toBe(2);
    expect(count("Home/Renovation")).toBe(2);
    expect(count("Home/Renovation/Kitchen/Worktop")).toBe(1);
    expect(list).toMatchObject({ areas: [], total_areas: 0, total_projects: 8 });

    const one = await organize("list", { path: "Home/Renovation/Kitchen" });
    expect(paths(one)).toEqual([
      "Home/Renovation/Kitchen",
      "Home/Renovation/Kitchen/Worktop",
      "Home/Renovation/Kitchen/Sink",
    ]);
  });

  test("get_task's trail has a level per project above the task, and in: means all under it", async () => {
    const got = (await w.call("task.get", { task: measure })) as {
      trail: { kind: string; title: string }[];
    };
    expect(got.trail.map((l) => l.title)).toEqual([
      "Worktop",
      "Kitchen",
      "Renovation",
      "Home",
      "Grove",
    ]);
    const found = async (q: string) =>
      ((await w.call("task.search", { q })) as { rows: { title: string }[] }).rows.map(
        (r) => r.title,
      );
    expect(await found("in:Home/Renovation")).toEqual([
      "Book the electrician",
      "Measure the corner",
    ]);
    expect(await found(`in:${kitchen}`)).toEqual(["Measure the corner"]);
    expect(await found("in:Writing")).toEqual([]);
    const unknown = await w.refused("task.search", { q: "in:Home/Attic" });
    expect(unknown.code).toBe("not_found");
  });

  test("a rename, a move with what is under it, a loop refused in one sentence, and to the top", async () => {
    const read = w.seen();
    const renamed = await organize("rename", { path: "Home/Renovation/Kitchen", to: "Galley" });
    expect(renamed).toMatchObject({ result: "renamed", group: { id: kitchen, name: "Galley" } });
    // A rename from the read before is a conflict that says to list the projects again.
    const stale = await w.refused("group.manage", {
      action: "rename",
      path: kitchen,
      to: "Scullery",
      base: read,
    });
    expect(stale.code).toBe("conflict");
    expect(stale.hint).toMatch(/^List the projects again/u);

    const moved = await organize("move", { path: renovation, to: "Writing" });
    expect(moved["result"]).toBe("moved");
    expect(paths(moved)).toContain("Writing/Renovation/Galley/Worktop");
    const got = (await w.call("task.get", { task: measure })) as {
      trail: { title: string }[];
    };
    expect(got.trail.map((l) => l.title)).toEqual([
      "Worktop",
      "Galley",
      "Renovation",
      "Writing",
      "Grove",
    ]);

    for (const to of ["Writing/Renovation", "Writing/Renovation/Galley/Worktop"]) {
      const loop = await w.refused("group.manage", {
        action: "move",
        path: renovation,
        to,
        base: w.seen(),
      });
      expect(loop.message).toBe("A project cannot go inside itself or a project in it");
      expect(loop.data["issues"]).toEqual([{ path: "to", message: loop.message }]);
    }
    const top = await organize("move", { path: "Writing/Renovation", to: "space" });
    expect(paths(top).slice(0, 5)).toEqual([
      "Home",
      "Writing",
      "Writing/Essays",
      "Writing/Essays/Rivers",
      "Renovation",
    ]);
    expect(await w.problems()).toEqual([]);
  });

  test("an archive leaves the project and what is under it out of the list until asked", async () => {
    await organize("archive", { path: "Renovation" });
    expect(paths(await organize("list")).some((p) => p.startsWith("Renovation"))).toBe(false);
    const all = await organize("list", { archived: true });
    expect(all.projects.find((p) => p.path === "Renovation")?.archived).toBe(true);
    expect(paths(all)).toContain("Renovation/Galley/Worktop");
    await organize("unarchive", { path: "Renovation" });
    expect(paths(await organize("list"))).toContain("Renovation/Galley");
  });

  test("a typo of a level above, a name nothing has, and a page that goes on where it ended", async () => {
    const typo = await w.refused("group.manage", { action: "create", path: "Hme/Shed" });
    expect(typo.code).toBe("invalid_input");
    expect(typo.data["suggestions"]).toEqual(["Home"]);
    const none = await w.refused("group.manage", {
      action: "rename",
      path: "Home/Attic",
      to: "Loft",
      base: w.seen(),
    });
    expect(none.code).toBe("not_found");

    for (let i = 0; i < 20; i += 1) {
      await w.call("group.manage", { action: "create", path: `Home/Room ${String(i)}` });
    }
    const first = await organize("list");
    expect(first.projects).toHaveLength(25);
    const rest = await organize("list", { cursor: first["cursor"] });
    expect(rest["cursor"]).toBeUndefined();
    const both = [...paths(first), ...paths(rest)];
    expect(new Set(both).size).toBe(both.length);
    expect(both).toHaveLength(Number(first["total_projects"]));
    expect(await w.problems()).toEqual([]);
  });

  test("organize takes no folder yet, and says who sets a project's and where a task's own goes", async () => {
    for (const input of [
      { action: "clear_folder", path: "Home", base: w.seen() },
      { action: "set_folder", path: "Home", folder: "cwd", base: w.seen() },
      { action: "create", path: "Home/New", folder: "cwd" },
    ]) {
      const refused = await w.refused("group.manage", input);
      expect(refused.message).toBe("organize takes no folder on this space yet.");
      expect(refused.hint).toBe(
        "A project's folder is the user's to set. A task's own goes in add_tasks or update_task as folder.",
      );
    }
  });
});

describe("[S2.tree.projects.today] a space on today's storage keeps its two levels", () => {
  test("its areas and projects are made as before; a third level and in: are refused by name", async () => {
    const made = await today.call("group.manage", {
      action: "create",
      path: "Client work/Lumen Health",
    });
    expect(made).toMatchObject({
      result: "created",
      group: { kind: "project", name: "Lumen Health" },
    });
    const deep = await today.refused("group.manage", {
      action: "create",
      path: "Client work/Lumen Health/Portal",
    });
    expect(deep.data["issues"]).toEqual([
      { path: "path", message: "Expected Area or Area/Project" },
    ]);
    const inside = await today.refused("task.search", { q: "in:Client work" });
    expect(inside.message).toBe(
      "in: works only on a space on the new storage, and this one is on today's.",
    );
  });
});

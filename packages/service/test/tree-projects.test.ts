// Projects at any depth on a space on the new storage, through organize (group.manage), as a person
// and an agent keep them: made inside a project at any depth, renamed, moved with what is under
// them, archived and back; the list as the tree; a search project: a project; get_task's trail; a
// project's folder here, made with it, set and cleared; a new task filed under a project. The
// tree's invariants hold after every step (tree-world.ts). A space on today's storage changes
// nothing and refuses what only the tree has by name. Fixture text only.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { findEntry } from "@ttasks/contracts";
import { renderResult } from "../src/mcp/render.ts";
import type { Caller } from "../src/ops/index.ts";
import { AGENT, treeWorld, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let work = "";
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "tree-projects-"));
});
let w: Space;
beforeAll(async () => {
  world = await treeWorld("tree-projects");
  w = await world.space("tree");
}, 120_000);
afterAll(async () => {
  await world.close();
  rmSync(work, { recursive: true, force: true });
});

/** A folder of this test, made on disk. */
const folder = (name: string): string => {
  const path = join(work, name);
  mkdirSync(path, { recursive: true });
  return path;
};
/** A folder as an answer names it: its stored form ends with its name. */
const stored = (name: string): unknown =>
  expect.stringMatching(new RegExp(String.raw`[\\/]${name}$`, "u")) as unknown;
/** The titles a search finds. */
const found = async (q: string) =>
  ((await w.call("task.search", { q })) as { rows: { title: string }[] }).rows.map((r) => r.title);

interface Row {
  id: string;
  depth: number;
  path: string;
  name?: string;
  active: number;
  archived?: true;
  archived_in?: string;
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
  return answer as Json & {
    projects: Row[];
    project?: { id: string; path?: string; name?: string; folder?: string };
  };
};
const paths = (answer: { projects: Row[] }) => answer.projects.map((p) => p.path);
const idOf = (answer: { project?: { id: string } }) => answer.project?.id ?? "";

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
    expect(made).toMatchObject({
      result: "created",
      project: { path: "Home/Renovation/Kitchen/Worktop" },
    });
    worktop = idOf(made);

    const before = w.seen();
    const again = await organize("create", { path: "Home/Renovation/Kitchen/Worktop" });
    expect(again).toMatchObject({ result: "no_change", project: { id: worktop } });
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
    expect(sink).toMatchObject({
      result: "created",
      project: { path: "Home/Renovation/Kitchen/Sink" },
    });
  });

  test("the list answers as the tree, with each project's open tasks below it counted once", async () => {
    const added = (await w.call("task.add", {
      tasks: [{ title: "Measure the corner", under: worktop }],
    })) as { tasks: { ref: string }[] };
    measure = added.tasks[0]?.ref ?? "";
    await w.call("task.add", { tasks: [{ title: "Book the electrician", under: renovation }] });
    expect(await w.problems()).toEqual([]);
    const list = await organize("list");
    const count = (path: string) => list.projects.find((p) => p.path === path)?.active;
    expect(count("Home")).toBe(2);
    expect(count("Home/Renovation")).toBe(2);
    expect(count("Home/Renovation/Kitchen/Worktop")).toBe(1);
    expect(list).toMatchObject({ total_projects: 8 });
    expect(list.projects.find((p) => p.id === worktop)?.depth).toBe(4);

    const one = await organize("list", { path: "Home/Renovation/Kitchen" });
    expect(paths(one)).toEqual([
      "Home/Renovation/Kitchen",
      "Home/Renovation/Kitchen/Worktop",
      "Home/Renovation/Kitchen/Sink",
    ]);
  });

  test("get_task's trail has a level per project above the task, and project: means all under it", async () => {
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
    expect(await found("project:Home/Renovation")).toEqual([
      "Book the electrician",
      "Measure the corner",
    ]);
    expect(await found(`project:${kitchen}`)).toEqual(["Measure the corner"]);
    expect(await found("project:Writing")).toEqual([]);
    const unknown = await w.refused("task.search", { q: "project:Home/Attic" });
    expect(unknown.code).toBe("not_found");
  });

  test("a rename, a move with what is under it, a loop refused in one sentence, and to the top", async () => {
    const read = w.seen();
    const renamed = await organize("rename", { path: "Home/Renovation/Kitchen", to: "Galley" });
    expect(renamed).toMatchObject({
      result: "renamed",
      project: { id: kitchen, path: "Home/Renovation/Galley" },
    });
    // A rename from the read before is a conflict that says to list the projects again.
    const stale = await w.refused("group.manage", {
      action: "rename",
      path: kitchen,
      to: "Scullery",
      base: read,
    });
    expect(stale.code).toBe("conflict");
    expect(stale.hint).toMatch(
      /^List the projects again.*\. If the newer value contradicts your change, keep it; else send the change/u,
    );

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

  test("an archived project is out of the list until asked, but for one that holds a live project", async () => {
    await organize("archive", { path: "Renovation/Galley/Worktop" });
    expect(paths(await organize("list"))).not.toContain("Renovation/Galley/Worktop");
    await organize("archive", { path: "Renovation" });
    const listed = await organize("list");
    expect(listed.projects.find((p) => p.path === "Renovation")?.archived).toBe(true);
    expect(paths(listed).filter((p) => p.startsWith("Renovation"))).toEqual([
      "Renovation",
      "Renovation/Galley",
      "Renovation/Galley/Sink",
    ]);
    // Each says the archived level it is in, also in a list of one project.
    const galley = listed.projects.find((p) => p.path === "Renovation/Galley");
    expect(galley?.archived_in).toBe("Renovation");
    const one = await organize("list", { path: "Renovation/Galley/Sink" });
    expect(one.projects.map((p) => [p.path, p.archived_in])).toEqual([
      ["Renovation/Galley/Sink", "Renovation"],
    ]);
    expect(paths(await organize("list", { archived: true }))).toContain(
      "Renovation/Galley/Worktop",
    );
    await organize("unarchive", { path: "Renovation" });
    await organize("unarchive", { path: "Renovation/Galley/Worktop" });
    expect(paths(await organize("list"))).toContain("Renovation/Galley/Worktop");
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

  test("a page goes on from its place in the list while projects move: every project that stayed put comes once", async () => {
    const s = await world.space("paging");
    const list = async (more: Json = {}) =>
      (await s.call("group.manage", { action: "list", ...more })) as {
        projects: Row[];
        cursor?: string;
      };
    const write = (input: Json) =>
      s.call("group.manage", input["action"] === "create" ? input : { ...input, base: s.seen() });
    const alpha = Array.from({ length: 24 }, (_, k) => `Item ${String(k + 1).padStart(2, "0")}`);
    for (const name of alpha) await write({ action: "create", path: `Alpha/${name}` });
    for (const name of ["Later 1", "Later 2", "Later 3", "Later 4"]) {
      await write({ action: "create", path: `Beta/${name}` });
    }
    await write({ action: "create", path: "Gamma" });
    const first = await list();
    const last = first.projects.at(-1)?.path ?? "";
    expect(last).toBe("Alpha/Item 24");
    // Between the pages: the last project listed moves to a later project, an unlisted one to an
    // earlier one, one is renamed and one archived.
    await write({ action: "move", path: last, to: "Beta" });
    await write({ action: "move", path: "Beta/Later 1", to: "Alpha" });
    await write({ action: "rename", path: "Beta/Later 2", to: "Later two" });
    await write({ action: "archive", path: "Beta/Later 3" });
    const second = await list({ cursor: first.cursor });
    const seen = [...first.projects, ...second.projects].map((p) => p.path);
    const stayed = [
      ...alpha.slice(0, -1).map((name) => `Alpha/${name}`),
      "Beta",
      "Beta/Later two",
      "Beta/Later 4",
      "Gamma",
    ];
    for (const path of stayed)
      expect(
        seen.filter((p) => p === path),
        path,
      ).toHaveLength(1);
    expect(seen).not.toContain("Beta/Later 3");
    // A cursor is a place: one whose project is no project still goes on from there.
    const place = (first.cursor ?? "").replace(/p_\w+$/u, `p_${"0".repeat(26)}`);
    const fromPlace = (await list({ cursor: place })).projects.map((p) => p.path);
    expect(fromPlace).toEqual(
      expect.arrayContaining(stayed.filter((p) => !p.startsWith("Alpha/"))),
    );
    expect(await s.problems()).toEqual([]);
  });

  test("a project made with its folder at any depth, and one that exists given its first folder", async () => {
    const made = await organize("create", {
      path: "Studio/Sites/Portal",
      folder: folder("portal"),
    });
    expect(made).toMatchObject({
      result: "created",
      project: { path: "Studio/Sites/Portal", folder: stored("portal") },
    });
    const listed = await organize("list", { path: "Studio" });
    expect(paths(listed)).toEqual(["Studio", "Studio/Sites", "Studio/Sites/Portal"]);
    expect(listed.projects[2]).toMatchObject({ folder: stored("portal") });

    // Asked again with the same folder nothing changes; with another one it is refused.
    const before = w.seen();
    const again = await organize("create", {
      path: "Studio/Sites/Portal",
      folder: folder("portal"),
    });
    expect(again).toMatchObject({ result: "no_change", project: { id: idOf(made) } });
    expect(again["as_of"]).toBe(before);
    const other = await w.refused("group.manage", {
      action: "create",
      path: "Studio/Sites/Portal",
      folder: folder("elsewhere"),
    });
    expect(other.message).toContain("The project has another folder here");

    // A level that exists without a folder takes its first one; a second project with the same
    // folder is told who else has it.
    const first = await organize("create", { path: "Studio/Sites", folder: folder("sites") });
    expect(first).toMatchObject({ result: "folder_set", project: { folder: stored("sites") } });
    const shared = await organize("create", { path: "Studio/Mirror", folder: folder("portal") });
    expect(shared).toMatchObject({ result: "created", also: [{ name: "Portal" }] });
  });

  test("New project naming one that exists, with a folder it has not, is a step: Undo takes the folder back, Redo sets it again", async () => {
    await organize("create", { path: "Orchard" });
    const set = await organize("create", { path: "Orchard", folder: folder("orchard") });
    expect(set).toMatchObject({ result: "folder_set" });
    const orchard = async () => (await organize("list", { path: "Orchard" })).projects[0];
    expect(await w.call("history.undo", {})).toMatchObject({ result: "undone" });
    // The folder went, and the project stays as it was: the step was the folder alone.
    const undone = await orchard();
    expect(undone).toMatchObject({ path: "Orchard" });
    expect(undone).not.toHaveProperty("archived");
    expect(undone).not.toHaveProperty("folder");
    expect(await w.call("history.redo", {})).toMatchObject({ result: "redone" });
    expect(await orchard()).toMatchObject({ path: "Orchard", folder: stored("orchard") });
    expect(await w.problems()).toEqual([]);
  });

  test("a new task with a folder joins the project whose folder holds it, at the top or deep", async () => {
    await organize("create", { path: "Api", folder: folder("api") });
    await w.call(
      "task.add",
      {
        tasks: [
          { title: "Version the routes", folder: folder("api") },
          { title: "Fix the footer", folder: folder("sites/blog") },
        ],
      },
      AGENT,
    );
    expect(await found("project:Api")).toEqual(["Version the routes"]);
    expect(await found('project:"Studio/Sites"')).toEqual(["Fix the footer"]);
    expect(await w.problems()).toEqual([]);
  });

  test("a folder set, changed, and cleared, each from the latest read", async () => {
    const set = await organize("set_folder", { path: "Studio/Mirror", folder: folder("mirror") });
    expect(set).toMatchObject({ result: "folder_set", project: { folder: stored("mirror") } });
    // The task's own folder inside the old one stays where it is, and the answer says so.
    const changed = await organize("set_folder", {
      path: "Studio/Sites",
      folder: folder("sites-2"),
    });
    expect(changed).toMatchObject({
      result: "folder_set",
      project: { folder: stored("sites-2") },
      stayed: 1,
    });

    // From a read before its last change it is a conflict, and nothing is written.
    await organize("set_folder", { path: "Studio/Mirror", folder: folder("mirror-2") });
    const stale = await w.refused("group.manage", {
      action: "set_folder",
      path: "Studio/Mirror",
      folder: folder("mirror-3"),
      base: set["as_of"],
    });
    expect(stale.code).toBe("conflict");
    const missing = await w.refused("group.manage", {
      action: "set_folder",
      path: "Studio/Mirror",
      folder: join(work, "not-made"),
      base: w.seen(),
    });
    expect(missing.code).toBe("invalid_input");
    const none = await w.refused("group.manage", {
      action: "set_folder",
      path: "Studio/Mirror",
      base: w.seen(),
    });
    expect(none.data["issues"]).toEqual([{ path: "folder", message: "Required to set_folder" }]);
    const renamed = await w.refused("group.manage", {
      action: "rename",
      path: "Studio/Mirror",
      to: "Copy",
      folder: folder("mirror"),
      base: w.seen(),
    });
    expect(renamed.data["issues"]).toEqual([
      { path: "folder", message: "Action rename takes no folder" },
    ]);

    const cleared = await organize("clear_folder", { path: "Studio/Mirror" });
    expect(cleared).toMatchObject({ result: "folder_cleared" });
    expect(cleared.project).not.toHaveProperty("folder");
    const nothing = await organize("clear_folder", { path: "Studio/Mirror" });
    expect(nothing["result"]).toBe("no_change");
  });

  test("a draft under a project is a task filed there, by path or ID, with every field a draft takes", async () => {
    const herbs = idOf(await organize("create", { path: "Garden/Beds/Herbs" }));
    const added = (await w.call(
      "task.add",
      {
        tasks: [
          {
            title: "Order the seeds",
            under: "Garden/Beds/Herbs",
            due: "2027-03-01",
            sources: [{ kind: "web", title: "Quote", url: "https://example.test/quote" }],
          },
          { title: "Pick the pots", under: herbs },
          { title: "Loose end", under: "space" },
        ],
      },
      AGENT,
    )) as { tasks: { result: string; ref: string }[] };
    expect(added.tasks.map((t) => t.result)).toEqual(["created", "created", "created"]);
    expect(await found(`project:${herbs}`)).toEqual(["Order the seeds", "Pick the pots"]);
    expect(await found("project:Garden")).not.toContain("Loose end");
    const seeds = (await w.call("task.get", { task: added.tasks[0]?.ref })) as {
      task: { due?: string; sources: unknown[] };
      trail: { title: string }[];
    };
    expect(seeds.task).toMatchObject({ due: "2027-03-01" });
    expect(seeds.task.sources).toHaveLength(1);
    expect(seeds.trail.map((l) => l.title).slice(0, 3)).toEqual(["Herbs", "Beds", "Garden"]);
    expect(await w.problems()).toEqual([]);

    // A finish's follow-up goes under a project the same way.
    const done = (await w.call(
      "task.finish",
      {
        task: added.tasks[1]?.ref,
        outcome: "Picked",
        library: "nothing reusable",
        follow_ups: [{ title: "Water them", under: "Garden/Beds" }],
        base: w.seen(),
      },
      AGENT,
    )) as { follow_ups: { result: string }[] };
    expect(done.follow_ups.map((f) => f.result)).toEqual(["created"]);
    expect(await found('project:"Garden/Beds"')).toContain("Water them");

    // A path whose new name is close to one there makes nothing, and says which names are close.
    const typo = await w.refused(
      "task.add",
      { tasks: [{ title: "Lost", under: "Garden/Beds/Hrbs" }] },
      AGENT,
    );
    expect(typo.code).toBe("invalid_input");
    expect(typo.data["issues"]).toEqual([expect.objectContaining({ path: "tasks.0.under" })]);
    expect(typo.data["suggestions"]).toEqual(["Garden/Beds/Herbs"]);
    // Where it goes is one field: the project a draft once named apart is no field now.
    const twice = await w.refused(
      "task.add",
      { tasks: [{ title: "Twice", under: "Garden", project: "Beds" }] },
      AGENT,
    );
    const [issue, ...more] = twice.data["issues"] as { path: string; message: string }[];
    expect(more).toEqual([]);
    expect(issue?.path).toBe("tasks.0.project");
    expect(issue?.message).toMatch(/^Unknown field\. Fields here: title, .*under/u);
  });

  test("what a draft names wins over where its folder lies: the top, another project, and a follow-up", async () => {
    await organize("create", { path: "Depot", folder: folder("depot") });
    await organize("create", { path: "Yard" });
    const added = (await w.call(
      "task.add",
      {
        tasks: [
          { title: "At the top", under: "space", folder: folder("depot/tools") },
          { title: "In the yard", under: "Yard", folder: folder("depot/yard") },
        ],
      },
      AGENT,
    )) as { tasks: { ref: string }[] };
    const folderOf = async (ref: string | undefined) =>
      ((await w.call("task.get", { task: ref })) as { task: Json }).task["folder"];
    expect(await found("project:Depot")).toEqual([]);
    expect(await found("project:Yard")).toEqual(["In the yard"]);
    expect(await folderOf(added.tasks[0]?.ref)).toMatchObject({
      path: stored("tools"),
      of: "task",
    });
    expect(await folderOf(added.tasks[1]?.ref)).toMatchObject({ path: stored("yard"), of: "task" });

    const done = (await w.call(
      "task.finish",
      {
        task: added.tasks[1]?.ref,
        outcome: "Swept",
        library: "nothing reusable",
        follow_ups: [{ title: "Top again", under: "space", folder: folder("depot/tools") }],
        base: w.seen(),
      },
      AGENT,
    )) as { follow_ups: { ref: string }[] };
    expect(await found("project:Depot")).toEqual([]);
    expect(await found("Top again")).toEqual(["Top again"]);
    expect(await folderOf(done.follow_ups[0]?.ref)).toMatchObject({
      path: stored("tools"),
      of: "task",
    });
    expect(await w.problems()).toEqual([]);
  });

  test("a project's completed search finds what was finished in it and in every project below", async () => {
    const added = (await w.call("task.add", {
      tasks: [
        { title: "Fit the drawer", under: `${kitchen}/Sink` },
        { title: "Sand the edge", under: kitchen },
      ],
    })) as { tasks: { ref: string }[] };
    await w.call(
      "task.finish",
      { task: added.tasks[0]?.ref, outcome: "Fitted", library: "nothing reusable", base: w.seen() },
      AGENT,
    );
    expect(await found(`project:${kitchen} is:completed`)).toEqual(["Fit the drawer"]);
    // By its path too, quoted, as the project's screen links to it.
    const path = (await organize("list", { path: kitchen })).projects[0]?.path ?? "";
    expect(await found(`project:"${path}" is:completed`)).toEqual(["Fit the drawer"]);
    expect(await w.problems()).toEqual([]);
  });
});

describe("[S2.tree.projects.sendable] a place is given as a call can send it back, wherever it is printed", () => {
  test("a project whose name holds a / is listed by its ID and name, and that ID files a task there", async () => {
    const made = await organize("create", { path: "Shed/Repairs in" });
    const repairs = idOf(made);
    const renamed = await organize("rename", { path: repairs, to: "In/out repairs" });
    expect(renamed.project).toMatchObject({ id: repairs, path: repairs, name: "In/out repairs" });
    // One name at the top that reads as a task's reference is named by its ID too, and by its name.
    const phase = await organize("create", { path: "Phase-2" });
    expect(phase.project).toMatchObject({ path: idOf(phase), name: "Phase-2" });
    await organize("create", { path: `${repairs}/Hinges` });
    const listed = await organize("list", { path: "Shed" });
    const [shed, slashed, below] = listed.projects;
    expect(shed).toMatchObject({ path: "Shed" });
    expect(shed).not.toHaveProperty("name");
    expect(slashed).toMatchObject({ id: repairs, path: repairs, name: "In/out repairs" });
    // A level above that holds a / makes no path of anything under it.
    expect(below).toMatchObject({ path: below?.id, name: "Hinges" });
    expect(renderResult("group.manage", listed)).toContain(`"In/out repairs" (0, id ${repairs})`);
    // Each path the list gives is taken back as under, and get_task gives the same.
    const added = (await w.call("task.add", {
      tasks: listed.projects.map((p) => ({ title: `Fixture in ${p.id}`, under: p.path })),
    })) as { tasks: { ref: string }[] };
    for (const [k, task] of added.tasks.entries()) {
      const got = (await w.call("task.get", { task: task.ref })) as { task: { under?: string } };
      expect(got.task.under).toBe(listed.projects[k]?.path);
    }
    expect(await w.problems()).toEqual([]);
  });
});

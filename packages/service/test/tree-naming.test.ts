// One way to name a project on a tree space: the path organize prints, or the name of one project
// at any depth, names the same project in every tool an agent calls (filing a task, moving it, reading and writing its Library, searching tasks and pages), and a name two
// projects have is answered with their paths. A project a call makes is named from the top or under
// an ID, and an ID after a named level lies in it. A renamed project answers to its new name only,
// and its former name is told the new one.
// Fixture text.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
const ids: Record<string, string> = {};
let plates = "";

beforeAll(async () => {
  world = await treeWorld("tree-naming");
  w = await world.space("tree", (send) => {
    let under: string | undefined;
    for (const title of ["Workshop", "Maps", "Print", "Proofs"]) {
      const made = send("project.create", { title, ...(under === undefined ? {} : { under }) });
      under = String((made["project"] as Json)["id"]);
      ids[title] = under;
    }
    const desk = send("project.create", { title: "Archive desk" });
    ids["desk"] = String((desk["project"] as Json)["id"]);
    const other = send("project.create", { title: "Proofs", under: ids["desk"] });
    ids["deskProofs"] = String((other["project"] as Json)["id"]);
    const added = send("tasks.add", { tasks: [{ title: "Check the plates", under }] });
    plates = String(((added["tasks"] as Json[])[0] ?? {})["ref"]);
  });
}, 120_000);
let work = "";
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "tree-naming-"));
});
afterAll(async () => {
  await world.close();
  rmSync(work, { recursive: true, force: true });
});

const PROOFS = "Workshop/Maps/Print/Proofs";

/** Each project as organize lists it: its path and ID. */
async function listed(): Promise<{ path: string; id: string }[]> {
  const list = await w.call("group.manage", { action: "list" }, AGENT);
  return (list["projects"] as Json[]).map((p) => ({
    path: String(p["path"]),
    id: String(p["id"]),
  }));
}

/** The project a task is in, by its ID. */
async function projectOf(ref: string): Promise<string> {
  const got = await w.call("task.get", { task: ref }, AGENT);
  const [nearest] = got["trail"] as Json[];
  return String(nearest?.["id"]);
}

const refOf = (answer: Json, k = 0): string => String((answer["tasks"] as Json[])[k]?.["ref"]);

describe("[S2.tree.naming] a tree project is named one way in every tool", () => {
  test("add_tasks files by a project's path in any case, a name under an ID, a nested project's name, or its ID", async () => {
    const before = await listed();
    const added = await w.call(
      "task.add",
      {
        tasks: [
          { title: "Check the proof run", under: PROOFS },
          { title: "Order paper", under: "Workshop/Maps/Print" },
          { title: "Trim the sheets", under: "workshop/MAPS/print" },
          { title: "Ink the margins", under: `${ids["Print"] ?? ""}/Proofs` },
          { title: "Fold the maps", under: "Maps" },
          { title: "File the proof", under: ids["Proofs"] },
        ],
      },
      AGENT,
    );
    expect(added["warnings"]).toEqual([]);
    const where = await Promise.all([0, 1, 2, 3, 4, 5].map((k) => projectOf(refOf(added, k))));
    expect(where).toEqual([
      ids["Proofs"],
      ids["Print"],
      ids["Print"],
      ids["Proofs"],
      ids["Maps"],
      ids["Proofs"],
    ]);
    expect(await listed()).toEqual(before);
    expect(await w.problems()).toEqual([]);
  });

  test("a new name after a path is one new project there, made once for every draft that names it", async () => {
    // A path's last level is made: a new branch goes top down, an earlier draft's level first.
    const added = await w.call(
      "task.add",
      {
        tasks: [
          { title: "Clean the stencils", under: "Workshop/Maps/Print/Stencils" },
          { title: "Cut the stencils", under: "Workshop/Maps/Print/Stencils/Large" },
          {
            title: "Cut the small stencils",
            under: "Workshop/Maps/Print/Stencils/Small",
          },
          { title: "Oil the press", under: "Workshop/Maps/Print/Stencils/Large" },
        ],
      },
      AGENT,
    );
    expect(added["warnings"]).toEqual([
      "Made 3 new projects for names that matched none: tasks.0.under, tasks.1.under, tasks.2.under.",
    ]);
    const paths = (await listed()).map((p) => p.path);
    expect(paths.filter((p) => p.includes("Stencils"))).toEqual([
      "Workshop/Maps/Print/Stencils",
      "Workshop/Maps/Print/Stencils/Large",
      "Workshop/Maps/Print/Stencils/Small",
    ]);
    // No project has a slash in its own name: every path is its names from the top.
    const list = await w.call("group.manage", { action: "list" }, AGENT);
    expect(
      (list["projects"] as Json[]).filter(
        (p) => String(p["path"]).split("/").length !== Number(p["depth"]),
      ),
    ).toEqual([]);
    expect(await w.problems()).toEqual([]);
  });

  test("a new name close to a project's in its level is refused with that project's path", async () => {
    const refused = await w.refused(
      "task.add",
      { tasks: [{ title: "A typo", under: "Workshop/Maps/Print/Prooofs" }] },
      AGENT,
    );
    expect(refused.code).toBe("invalid_input");
    expect(refused.data["suggestions"]).toEqual([PROOFS]);
  });

  test("a new name close to a project's folder name is refused with that project's path", async () => {
    await w.call("group.manage", { action: "create", path: "Customer Portal Design" }, USER);
    const refused = await w.refused(
      "task.add",
      { tasks: [{ title: "A typo", under: "customer-portal-desgn" }] },
      AGENT,
    );
    expect(refused.code).toBe("invalid_input");
    expect(refused.data["suggestions"]).toEqual(["Customer Portal Design"]);
  });

  test("update_task moves a task into the project a path or a nested name names", async () => {
    const added = await w.call("task.add", { tasks: [{ title: "Sort the offcuts" }] }, AGENT);
    const ref = refOf(added);
    await w.call("task.update", { task: ref, set: { under: PROOFS }, base: w.seen() }, AGENT);
    expect(await projectOf(ref)).toBe(ids["Proofs"]);
    await w.call("task.update", { task: ref, set: { under: "Maps" }, base: w.seen() }, AGENT);
    expect(await projectOf(ref)).toBe(ids["Maps"]);
  });

  test("read and write_page take the four-level path organize prints", async () => {
    const view = await w.call("page.read", { target: PROOFS }, AGENT);
    expect(view).toMatchObject({ view: "node", title: "Proofs" });
    const made = await w.call(
      "page.write",
      {
        action: "create",
        on: PROOFS,
        title: "Proof guide",
        brief: "Stock and margins.",
        body: "Use 8 mm margins.",
        task: plates,
        why: "Keep the margin setting.",
      },
      AGENT,
    );
    expect(made).toMatchObject({ result: "created", on: "Proofs", path: PROOFS });
    const read = await w.call("page.read", { target: String(made["target"]) }, AGENT);
    expect(read).toMatchObject({ view: "page", title: "Proof guide" });
  });

  test("a name two projects have is answered with their paths, by every tool", async () => {
    const both = [PROOFS, "Archive desk/Proofs"];
    for (const [op, input] of [
      ["page.read", { target: "Proofs" }],
      ["task.add", { tasks: [{ title: "Somewhere", under: "Proofs" }] }],
      ["task.add", { tasks: [{ title: "Somewhere", under: "Proofs" }] }],
      ["task.search", { q: "project:Proofs" }],
    ] as const) {
      const refused = await w.refused(op, input, AGENT);
      expect(refused.code, op).toBe("ambiguous");
      expect(new Set(refused.data["suggestions"] as string[]), op).toEqual(new Set(both));
    }
  });

  test("search's project: takes a path and finds every task below it", async () => {
    const found = await w.call("task.search", { q: 'project:"Workshop/Maps/Print"' }, AGENT);
    const titles = (found["rows"] as Json[]).map((t) => t["title"]);
    expect(titles).toContain("Check the plates");
    expect(titles).toContain("Order paper");
    const inProofs = await w.call("task.search", { q: `project:"${PROOFS}"` }, AGENT);
    expect((inProofs["rows"] as Json[]).map((t) => t["title"])).not.toContain("Order paper");
  });

  test("a name a nested project has is made at the top when the call makes it, as the page sends it", async () => {
    // The page's New project at the top, with a folder, and the place picker's new project.
    const made = await w.call(
      "group.manage",
      { action: "create", path: "Maps", folder: mkdtempSync(join(work, "maps-")) },
      USER,
    );
    const top = String((made["project"] as Json)["id"]);
    expect(top).not.toBe(ids["Maps"]);
    const paths = await listed();
    expect(paths.find((p) => p.id === top)?.path).toBe("Maps");
    expect(paths.find((p) => p.id === ids["Maps"])?.path).toBe("Workshop/Maps");
    const picked = await w.call("group.manage", { action: "create", path: "Print" }, USER);
    expect((await listed()).find((p) => p.id === (picked["project"] as Json)["id"])?.path).toBe(
      "Print",
    );
    // Under a parent the page sends it by its ID.
    const under = await w.call(
      "group.manage",
      { action: "create", path: `${ids["Workshop"] ?? ""}/Plates` },
      USER,
    );
    expect((await listed()).find((p) => p.id === (under["project"] as Json)["id"])?.path).toBe(
      "Workshop/Plates",
    );
    // A draft names a project it makes from the top: a nested name above it is a typo.
    const refused = await w.refused(
      "task.add",
      { tasks: [{ title: "Fixture sheets", under: "Stencils/Sheets" }] },
      AGENT,
    );
    expect(refused.code).toBe("invalid_input");
    expect(refused.data["suggestions"]).toEqual(["Workshop/Maps/Print/Stencils"]);
    expect(await w.problems()).toEqual([]);
  });

  test("a new project the page places just above another stands there, with a folder too", async () => {
    const desk = ids["desk"] ?? "";
    const lamp = await w.call(
      "group.manage",
      { action: "create", path: `${desk}/Lamp`, before: ids["deskProofs"] },
      USER,
    );
    const shelf = await w.call(
      "group.manage",
      {
        action: "create",
        path: `${desk}/Shelf`,
        before: String((lamp["project"] as Json)["id"]),
        folder: mkdtempSync(join(work, "shelf-")),
      },
      USER,
    );
    expect(shelf["result"]).toBe("created");
    const order = (await listed()).map((p) => p.path).filter((p) => p.startsWith("Archive desk/"));
    expect(order).toEqual(["Archive desk/Shelf", "Archive desk/Lamp", "Archive desk/Proofs"]);
    const elsewhere = await w.refused(
      "group.manage",
      { action: "create", path: "Stool", before: ids["deskProofs"] },
      USER,
    );
    expect(elsewhere.code).toBe("invalid_input");
    expect(await w.problems()).toEqual([]);
  });

  test("an ID after a named level must lie in that level", async () => {
    const refused = await w.refused(
      "task.add",
      { tasks: [{ title: "Fixture misfile", under: `Archive desk/${ids["Proofs"] ?? ""}` }] },
      AGENT,
    );
    expect(refused.code).toBe("invalid_input");
    // A tree has projects only: the refusal names no other kind of level.
    expect(refused.message).not.toMatch(/\barea\b/iu);
    expect(refused.data["suggestions"]).toEqual(["Workshop/Maps/Print"]);
  });

  test("the Library search takes a path, refuses a name two projects have, and takes what is under", async () => {
    await w.call(
      "page.write",
      {
        action: "create",
        on: "Archive desk/Proofs",
        title: "Desk proof notes",
        brief: "Where old proofs go.",
        body: "Shelve them by year.",
        task: plates,
        why: "Keep the shelving rule.",
      },
      AGENT,
    );
    const titles = async (q: string) =>
      ((await w.call("task.search", { scope: "library", q }, AGENT))["rows"] as Json[]).map(
        (r) => r["title"],
      );
    expect(await titles(`project:"${PROOFS}"`)).toEqual(["Proof guide"]);
    expect(await titles("project:Workshop")).toEqual(["Proof guide"]);
    expect(await titles('project:"Archive desk"')).toEqual(["Desk proof notes"]);
    const refused = await w.refused(
      "task.search",
      { scope: "library", q: "project:Proofs" },
      AGENT,
    );
    expect(refused.code).toBe("ambiguous");
  });

  test("a renamed project's former name is told the new name, and makes no project", async () => {
    const made = await w.call("group.manage", { action: "create", path: "Gamut" }, USER);
    const alpha = String((made["project"] as Json)["id"]);
    await w.call(
      "group.manage",
      { action: "rename", path: "Gamut", to: "Spectrum", base: w.seen() },
      USER,
    );
    const before = await listed();
    const filed = await w.refused(
      "task.add",
      { tasks: [{ title: "Mix the inks", under: "Gamut" }] },
      AGENT,
    );
    expect(filed.code).toBe("invalid_input");
    expect(filed.message).toMatch(/renamed/u);
    expect(filed.data["suggestions"]).toEqual(["Spectrum"]);
    for (const [op, input] of [
      ["page.read", { target: "Gamut" }],
      ["task.search", { q: "project:Gamut" }],
      ["task.search", { scope: "library", q: "project:Gamut" }],
    ] as const) {
      const refused = await w.refused(op, input, AGENT);
      expect(refused.code, op).toBe("not_found");
      expect(refused.data["suggestions"], op).toEqual(["Spectrum"]);
    }
    expect(await listed()).toEqual(before);
    expect(JSON.stringify(await w.call("page.read", { target: "Spectrum" }, AGENT))).toContain(
      alpha,
    );
    const found = await w.call("task.search", { q: "gamut" }, AGENT);
    expect(JSON.stringify(found["projects"] ?? [])).not.toContain(alpha);
  });

  test("a renamed project's folder name is told the new name", async () => {
    await w.call("group.manage", { action: "create", path: "Night Shift" }, USER);
    await w.call(
      "group.manage",
      { action: "rename", path: "Night Shift", to: "Late Rota", base: w.seen() },
      USER,
    );
    const refused = await w.refused(
      "task.add",
      { tasks: [{ title: "Lock the gate", under: "night-shift" }] },
      AGENT,
    );
    expect(refused.code).toBe("invalid_input");
    expect(refused.data["suggestions"]).toEqual(["Late Rota"]);
  });

  test("a project asked for by a former name is made, and the name means it from then on", async () => {
    const again = await w.call("group.manage", { action: "create", path: "Gamut" }, AGENT);
    expect(again).toMatchObject({ result: "created", project: { path: "Gamut" } });
    const id = String((again["project"] as Json)["id"]);
    const added = await w.call(
      "task.add",
      { tasks: [{ title: "Mix the inks", under: "Gamut" }] },
      AGENT,
    );
    expect(await projectOf(refOf(added))).toBe(id);
    expect(await w.problems()).toEqual([]);
  });

  test("a renamed project moves where only its former name is taken, and back", async () => {
    await w.call(
      "group.manage",
      { action: "rename", path: PROOFS, to: "Final proofs", base: w.seen() },
      USER,
    );
    const final = "Workshop/Maps/Print/Final proofs";
    await w.call(
      "group.manage",
      { action: "move", path: final, to: "Archive desk", base: w.seen() },
      USER,
    );
    const paths = (await listed()).map((p) => p.path);
    expect(paths).toContain("Archive desk/Final proofs");
    expect(paths).toContain("Archive desk/Proofs");
    // The former name names the desk's own project now; the old path names none.
    const desk = await w.call("page.read", { target: "Archive desk/Proofs" }, AGENT);
    expect(JSON.stringify(desk)).toContain(ids["deskProofs"]);
    expect((await w.refused("page.read", { target: PROOFS }, AGENT)).code).toBe("not_found");
    // Moving it back is the page's Undo of the move.
    await w.call(
      "group.manage",
      {
        action: "move",
        path: "Archive desk/Final proofs",
        to: "Workshop/Maps/Print",
        base: w.seen(),
      },
      USER,
    );
    expect((await listed()).map((p) => p.path)).toContain(final);
    // A project there of the same name still refuses the move.
    await w.call("group.manage", { action: "create", path: "Archive desk/Final proofs" }, USER);
    const clash = await w.refused(
      "group.manage",
      { action: "move", path: final, to: "Archive desk", base: w.seen() },
      USER,
    );
    expect(clash.message).toBe("A project there has this name already");
    expect(await w.problems()).toEqual([]);
  });
});

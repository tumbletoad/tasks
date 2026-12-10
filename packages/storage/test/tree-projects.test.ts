// Projects at any depth on the tree's own commands: made inside a project, with the new levels
// above it in the same commit; renamed; moved with everything under them; never inside
// themselves. Every row stays its history played back. Fixture text only.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { checkedDriver, tempFolders } from "./space-helpers.ts";
import { openTree, treeHistoryProblems, type TreeFixture } from "./tree-helpers.ts";

const temp = tempFolders("tree-projects");
afterAll(temp.cleanup);

describe("[S2.tree.projects] projects at any depth on the tree's own commands", () => {
  let fx: TreeFixture;
  beforeEach(async () => {
    fx = openTree(await checkedDriver(), temp.make(), true);
  });
  afterEach(() => {
    const problems = treeHistoryProblems(fx.conn);
    fx.close();
    expect(problems).toEqual([]);
  });

  const project = (title: string, under?: string, more: Record<string, unknown> = {}) => {
    const made = fx.send("project.create", {
      title,
      ...(under === undefined ? {} : { under }),
      ...more,
    });
    expect(made.error).toBeUndefined();
    return (made.result as { project: { id: string } }).project.id;
  };
  const parentOf = (id: string) =>
    fx.conn.prepare("SELECT parent_id FROM nodes WHERE id = $id").get({ id })?.["parent_id"];
  const titleOf = (id: string) =>
    fx.conn.prepare("SELECT title FROM nodes WHERE id = $id").get({ id })?.["title"];

  test("a project four levels deep, and the new levels above one made in the same commit", () => {
    const home = project("Home");
    const kitchen = project("Kitchen", project("Renovation", home));
    const worktop = project("Worktop", kitchen);
    expect(parentOf(worktop)).toBe(kitchen);
    const seq = Number(fx.conn.prepare("SELECT last_seq FROM space").get()?.["last_seq"]);
    const sink = project("Sink", home, { above: ["Garden", "Shed"] });
    const shed = String(parentOf(sink));
    expect(titleOf(shed)).toBe("Shed");
    const garden = String(parentOf(shed));
    expect(titleOf(garden)).toBe("Garden");
    expect(parentOf(garden)).toBe(home);
    expect(Number(fx.conn.prepare("SELECT last_seq FROM space").get()?.["last_seq"])).toBe(seq + 1);
  });

  test("a project made just before a sibling stands there, at the top and deeper; another place is refused", () => {
    const order = (parent: string) =>
      fx.conn
        .prepare(
          "SELECT title FROM nodes WHERE parent_id = $parent AND kind = 'project' ORDER BY position, id",
        )
        .all({ parent })
        .map((row) => row["title"]);
    const space = String(
      fx.conn.prepare("SELECT id FROM nodes WHERE kind = 'space'").get()?.["id"],
    );
    const home = project("Home");
    const writing = project("Writing");
    project("Garden", undefined, { before: home });
    project("Letters", undefined, { before: writing });
    expect(order(space)).toEqual(["Garden", "Home", "Letters", "Writing"]);
    const kitchen = project("Kitchen", home);
    project("Hall", home, { before: kitchen });
    project("Attic", home);
    expect(order(home)).toEqual(["Hall", "Kitchen", "Attic"]);
    // Undo archives the new project and Redo brings it back in its place.
    const live = (parent: string) =>
      fx.conn
        .prepare(
          "SELECT title FROM nodes WHERE parent_id = $parent AND kind = 'project' " +
            "AND archived_at IS NULL ORDER BY position, id",
        )
        .all({ parent })
        .map((row) => row["title"]);
    expect(fx.send("undo", {}).status).toBe("applied");
    expect(live(home)).toEqual(["Hall", "Kitchen"]);
    expect(fx.send("undo", {}).status).toBe("applied");
    expect(live(home)).toEqual(["Kitchen"]);
    expect(fx.send("redo", {}).status).toBe("applied");
    expect(live(home)).toEqual(["Hall", "Kitchen"]);
    expect(fx.send("project.create", { title: "Shed", before: kitchen }).error).toMatchObject({
      code: "VALIDATION_FAILED",
      field: "before",
    });
  });

  test("a rename changes the title and keeps the folder's slug; the same title again changes nothing", () => {
    const home = project("Home");
    const renamed = fx.send("project.set", { project: home, title: "House" });
    expect(renamed.result).toEqual({ project: { id: home }, renamed: true });
    expect(titleOf(home)).toBe("House");
    expect(
      fx.conn.prepare("SELECT slug FROM nodes WHERE id = $id").get({ id: home })?.["slug"],
    ).toBe("home");
    expect(fx.send("project.set", { project: "house", title: "House" }).status).toBe("unchanged");
    // The former name names no project, though the slug still has it.
    expect(fx.send("project.set", { project: "Home", title: "Hut" }).error).toMatchObject({
      code: "NOT_FOUND",
    });
  });

  test("a move takes what is under it, to another project or to the top; a loop is refused", () => {
    const home = project("Home");
    const renovation = project("Renovation", home);
    const kitchen = project("Kitchen", renovation);
    const writing = project("Writing");
    const made = fx.send("tasks.add", { tasks: [{ title: "Measure the corner", under: kitchen }] });
    const task = (made.result as { tasks: { id: string }[] }).tasks[0]?.id ?? "";

    expect(fx.send("project.move", { project: renovation, under: writing }).result).toEqual({
      project: { id: renovation },
      moved: true,
    });
    expect(parentOf(renovation)).toBe(writing);
    expect(parentOf(kitchen)).toBe(renovation);
    expect(parentOf(task)).toBe(kitchen);

    const top = fx.send("project.move", { project: renovation });
    expect(top.status).toBe("applied");
    expect(parentOf(renovation)).toBe(fx.spaceId);
    expect(fx.send("project.move", { project: renovation }).status).toBe("unchanged");

    for (const under of [renovation, kitchen]) {
      const loop = fx.send("project.move", { project: renovation, under });
      expect(loop.error).toMatchObject({
        code: "INVALID_TRANSITION",
        message: "A project cannot go inside itself or a project in it",
        field: "under",
      });
    }
    expect(fx.send("project.move", { project: kitchen, under: task }).error).toMatchObject({
      code: "VALIDATION_FAILED",
      field: "under",
    });
  });

  test("a move beside a project of the same name is refused in one sentence", () => {
    const home = project("Home");
    project("Kitchen", home);
    const other = project("kitchen");
    expect(fx.send("project.move", { project: other, under: home }).error).toMatchObject({
      code: "INVALID_TRANSITION",
      message: "A project there has this name already",
    });
    expect(parentOf(other)).toBe(fx.spaceId);
  });

  test("a renamed project moves where only its former name's slug is taken, with a free slug there", () => {
    const slugOf = (id: string) =>
      fx.conn.prepare("SELECT slug FROM nodes WHERE id = $id").get({ id })?.["slug"];
    const home = project("Home");
    project("Kitchen", home);
    const other = project("Kitchen");
    fx.send("project.set", { project: other, title: "Old kitchen" });
    const moved = fx.send("project.move", { project: other, under: home });
    expect(moved.error).toBeUndefined();
    expect(parentOf(other)).toBe(home);
    expect(slugOf(other)).toBe("old-kitchen");
    // A slug free where it goes stays.
    expect(fx.send("project.move", { project: other }).status).toBe("applied");
    expect(slugOf(other)).toBe("old-kitchen");
  });
});

// Undo and Redo on the tree writer, by the one rule of undo-rule.ts: a new project walks back to
// archived; a task's and a project's move walk back to their place among their siblings; any other
// change is no step and Undo passes over it; someone else's newer work keeps the step and says
// whose; one Undo takes back a finish of a task and all its subtasks. Fixture text only.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import type { TreeResult } from "../src/tree/core.ts";
import { UNDO_TARGET_SQL } from "../src/write/steps.ts";
import { checkedDriver, tempFolders } from "./space-helpers.ts";
import { openTree, treeHistoryProblems, type TreeFixture } from "./tree-helpers.ts";

const temp = tempFolders("tree-undo");
afterAll(temp.cleanup);

type Call = [string, Record<string, unknown>];

describe("[S2.tree.undo] Undo and Redo of the steps a person takes back, on the tree", () => {
  let fx: TreeFixture;
  beforeEach(async () => {
    fx = openTree(await checkedDriver(), temp.make(), true);
  });
  afterEach(() => {
    const problems = treeHistoryProblems(fx.conn);
    fx.close();
    expect(problems).toEqual([]);
  });

  const send = ([command, input]: Call): TreeResult => {
    const result = fx.send(command, input);
    expect(result.status).toBe("applied");
    return result;
  };
  const undo = () => fx.send("undo", {});
  const redo = () => fx.send("redo", {});
  const applied = (result: TreeResult) => {
    expect(result.status).toBe("applied");
    expect((result.result as { kept?: unknown } | undefined)?.kept).toBeUndefined();
  };
  /** A task's state as a person sees it, and its first note's: never when it was written. */
  const seen = (id: string): unknown => {
    const t =
      fx.conn.prepare("SELECT * FROM nodes n JOIN tasks t USING (id) WHERE id = $id").get({ id }) ??
      {};
    const note = fx.conn
      .prepare("SELECT body, deleted_at FROM notes WHERE owner_id = $id AND ordinal = 1")
      .get({ id });
    return {
      lifecycle: t["lifecycle"],
      trash: t["deleted_at"] !== null,
      wrap: t["wrap_state"],
      outcome: t["outcome"],
      title: t["title"],
      inbox: t["inbox"],
      status: t["status"],
      reviewed: t["reviewed_at"],
      note: note === undefined ? null : { body: note["body"], gone: note["deleted_at"] !== null },
    };
  };
  const task = (): string => {
    const made = send(["tasks.add", { tasks: [{ title: "Renew the passport" }] }]);
    return (made.result as { tasks: { id: string }[] }).tasks[0]?.id ?? "";
  };
  test("a new project, archived by hand, walks back to archived and forth to archived", () => {
    const made = send(["project.create", { title: "Garden" }]);
    const id = (made.result as { project: { id: string } }).project.id;
    const archived = () =>
      fx.conn.prepare("SELECT archived_at FROM nodes WHERE id = $id").get({ id })?.[
        "archived_at"
      ] !== null;
    send(["project.archive", { project: id }]);
    applied(undo());
    expect(archived()).toBe(false);
    applied(undo());
    expect(archived()).toBe(true);
    applied(redo());
    expect(archived()).toBe(false);
    applied(redo());
    expect(archived()).toBe(true);
  });

  const project = (title: string, under?: string): string => {
    const made = send(["project.create", { title, ...(under === undefined ? {} : { under }) }]);
    return (made.result as { project: { id: string } }).project.id;
  };
  const tasksIn = (under: string, ...titles: string[]): string[] => {
    const made = send(["tasks.add", { tasks: titles.map((title) => ({ title, under })) }]);
    return (made.result as { tasks: { id: string }[] }).tasks.map((t) => t.id);
  };
  /** The nodes of `kind` under `parent`, in their order. */
  const children = (parent: string, kind: string): string[] =>
    fx.conn
      .prepare(
        "SELECT id FROM nodes WHERE parent_id = $parent AND kind = $kind ORDER BY position, id",
      )
      .all({ parent, kind })
      .map((row) => String(row["id"]));
  const space = (): string =>
    String(fx.conn.prepare("SELECT space_id FROM space").get()?.["space_id"]);

  test("a task moved into another project walks back to its place among its siblings, and forth", () => {
    const home = project("Home");
    const garden = project("Garden");
    const [first = "", moved = "", last = ""] = tasksIn(
      home,
      "Fix the gate",
      "Oil the hinge",
      "Paint the shed",
    );
    send(["task.move", { task: moved, under: garden }]);
    expect(children(home, "task")).toEqual([first, last]);
    applied(undo());
    expect(children(home, "task")).toEqual([first, moved, last]);
    expect(children(garden, "task")).toEqual([]);
    applied(redo());
    expect(children(garden, "task")).toEqual([moved]);
    applied(undo());
    expect(children(home, "task")).toEqual([first, moved, last]);
  });

  test("a project moved into another walks back to its place among the space's projects, and forth", () => {
    const [home, garden, work] = [project("Home"), project("Garden"), project("Work")];
    send(["project.move", { project: garden, under: work }]);
    expect(children(space(), "project")).toEqual([home, work]);
    applied(undo());
    expect(children(space(), "project")).toEqual([home, garden, work]);
    applied(redo());
    expect(children(work, "project")).toEqual([garden]);
    applied(undo());
    expect(children(space(), "project")).toEqual([home, garden, work]);
  });

  /** As an agent: its changes are on no person's stack and end no Redo. */
  const byAgent = (command: string, input: Record<string, unknown>): TreeResult => {
    const result = fx.send(command, input, { who: fx.agent });
    expect(result.status).toBe("applied");
    return result;
  };

  test("a task's former place taken since: Undo and Redo put it just before the one that holds it", () => {
    const home = project("Home");
    const garden = project("Garden");
    const [first = "", moved = ""] = tasksIn(home, "Fix the gate", "Oil the hinge");
    send(["task.move", { task: moved, under: garden }]);
    // The next one added at the end of Home takes the place the moved one had.
    const added = byAgent("tasks.add", { tasks: [{ title: "Paint the shed", under: home }] });
    const [after = ""] = (added.result as { tasks: { id: string }[] }).tasks.map((t) => t.id);
    applied(undo());
    expect(children(home, "task")).toEqual([first, moved, after]);
    const other = byAgent("tasks.add", { tasks: [{ title: "Rake the leaves", under: garden }] });
    const [raked = ""] = (other.result as { tasks: { id: string }[] }).tasks.map((t) => t.id);
    applied(redo());
    expect(children(garden, "task")).toEqual([moved, raked]);
  });

  test("a project's former place taken since: Undo and Redo put it just before the one that holds it", () => {
    const home = project("Home");
    const garden = project("Garden");
    send(["project.move", { project: garden, under: home }]);
    const made = (title: string, under?: string) =>
      (
        byAgent("project.create", { title, ...(under === undefined ? {} : { under }) }).result as {
          project: { id: string };
        }
      ).project.id;
    const work = made("Work");
    applied(undo());
    expect(children(space(), "project")).toEqual([home, garden, work]);
    const shed = made("Shed", home);
    applied(redo());
    expect(children(home, "project")).toEqual([garden, shed]);
  });

  test("a chain of a task's moves walks back and forth when its place in the middle was taken since", () => {
    const [home, garden, work] = [project("Home"), project("Garden"), project("Work")];
    const [first = "", moved = "", last = ""] = tasksIn(
      home,
      "Fix the gate",
      "Oil the hinge",
      "Paint the shed",
    );
    send(["task.move", { task: moved, under: garden }]);
    send(["task.move", { task: moved, under: work }]);
    const added = byAgent("tasks.add", { tasks: [{ title: "Rake the leaves", under: garden }] });
    const [raked = ""] = (added.result as { tasks: { id: string }[] }).tasks.map((t) => t.id);
    applied(undo());
    expect(children(garden, "task")).toEqual([moved, raked]);
    applied(undo());
    expect(children(home, "task")).toEqual([first, moved, last]);
    applied(redo());
    expect(children(garden, "task")).toEqual([moved, raked]);
    applied(redo());
    expect(children(work, "task")).toEqual([moved]);
    expect(children(garden, "task")).toEqual([raked]);
  });

  test("a chain of a project's moves walks back and forth when its place in the middle was taken since", () => {
    const [moved, home, work] = [project("Garden"), project("Home"), project("Work")];
    send(["project.move", { project: moved, under: home }]);
    send(["project.move", { project: moved, under: work }]);
    const shed = (
      byAgent("project.create", { title: "Shed", under: home }).result as {
        project: { id: string };
      }
    ).project.id;
    applied(undo());
    expect(children(home, "project")).toEqual([moved, shed]);
    applied(undo());
    expect(children(space(), "project")).toEqual([moved, home, work]);
    applied(redo());
    applied(redo());
    expect(children(work, "project")).toEqual([moved]);
    expect(children(home, "project")).toEqual([shed]);
  });

  test("an agent's move of the moved task to another parent since keeps the step and says whose", () => {
    const [home, garden, work] = [project("Home"), project("Garden"), project("Work")];
    const [moved = ""] = tasksIn(home, "Oil the hinge");
    send(["task.move", { task: moved, under: garden }]);
    byAgent("task.move", { task: moved, under: work });
    const kept = undo();
    expect(kept.status).toBe("unchanged");
    const named = (kept.result as { kept: { work: { by: { label: string } }[] } }).kept.work;
    expect(named.map((w) => w.by.label)).toEqual(["agent:codex"]);
    expect(children(work, "task")).toEqual([moved]);
  });

  test("the reader that names the next step for the command line names the writer's, after a move, a setting, a new task, a new note, a project's name, a new page, source and link, a folder, a source moved and a new routine", () => {
    const garden = project("Garden");
    const next = (): unknown =>
      fx.conn.prepare(UNDO_TARGET_SQL).get({ principal: fx.human.principal_id })?.["id"];
    const routine = (
      send([
        "routine.set",
        { title: "Water the plants", rule: "FREQ=WEEKLY;BYDAY=SA", tz: "Europe/Amsterdam" },
      ]).result as { routine: { id: string } }
    ).routine.id;
    const id = task();
    send(["task.patch", { task: id, set: { title: "Renew the passport first" } }]);
    const plan = (
      send(["page.create", { on: garden, title: "Watering plan" }]).result as {
        page: { ref: string };
      }
    ).page.ref;
    const shop = (
      send(["source.add", { on: garden, source: { kind: "web", title: "Tool shop" } }]).result as {
        source: { id: string };
      }
    ).source.id;
    for (const move of [
      ["task.move", { task: routine, under: garden }],
      ["task.move", { task: id, under: garden }],
      ["project.move", { project: project("Shed"), under: garden }],
      ["task.patch", { task: id, set: { due: { date: "2026-12-14" }, priority: 2 } }],
      ["tasks.add", { tasks: [{ title: "Book a photo" }] }],
      ["note.add", { task: id, body: "The old one expires in March" }],
      ["project.set", { project: garden, title: "Back garden" }],
      ["page.create", { on: garden, title: "Planting plan" }],
      ["source.add", { on: garden, source: { kind: "web", title: "Seed shop" } }],
      ["link.add", { on: project("Lawn"), target: plan }],
      ["project.folder_set", { node: garden, path: "C:\\Work\\Garden" }],
      ["source.move", { source: shop, on: id }],
      [
        "routine.set",
        { title: "Sweep the porch", rule: "FREQ=WEEKLY;BYDAY=SU", tz: "Europe/Amsterdam" },
      ],
    ] as Call[]) {
      const moved = send(move).commit;
      expect(next()).toBe(moved);
      const undone = undo();
      applied(undone);
      expect((undone.result as { commit: string }).commit).toBe(moved);
      applied(redo());
    }
  });

  test("a move's Undo goes back into a project archived since, as a filing does; under a task in the Trash since, the step is kept and says why", () => {
    const home = project("Home");
    const garden = project("Garden");
    const [moved = ""] = tasksIn(home, "Oil the hinge");
    send(["task.move", { task: moved, under: garden }]);
    const archive = fx.send("project.archive", { project: home }, { who: fx.agent });
    expect(archive.status).toBe("applied");
    applied(undo());
    expect(children(home, "task")).toEqual([moved]);

    const parent = task();
    const [step = ""] = tasksIn(parent, "Find the old one");
    send(["task.move", { task: step, under: garden }]);
    const trashed = fx.send("task.delete", { task: parent }, { who: fx.agent });
    expect(trashed.status).toBe("applied");
    const kept = undo();
    expect(kept.status).toBe("unchanged");
    expect((kept.result as { kept: { reason?: string } }).kept.reason).toBe(
      "That task is in the Trash",
    );
    expect(children(garden, "task")).toEqual([step]);
  });

  /** A task's settings as its row holds them. */
  const settings = (id: string): unknown =>
    fx.conn
      .prepare(
        "SELECT status, inbox, priority, effort, due_date, due_at, due_tz, focus_on, blocked_on " +
          "FROM tasks WHERE id = $id",
      )
      .get({ id });

  test("a priority, a status and a due date: three Undos put back each, newest first, and three Redos set them again", () => {
    const id = task();
    send(["task.patch", { task: id, set: { status: "review" } }]);
    const before = settings(id);
    send(["task.patch", { task: id, set: { priority: 1 } }]);
    send(["task.patch", { task: id, set: { status: "blocked" } }]);
    send(["task.patch", { task: id, set: { due: { date: "2026-12-14" } } }]);
    const after = settings(id);
    applied(undo());
    expect(settings(id)).toMatchObject({ due_date: null, status: "blocked", priority: 1 });
    applied(undo());
    expect(settings(id)).toMatchObject({ status: "review", priority: 1 });
    applied(undo());
    expect(settings(id)).toEqual(before);
    for (let n = 0; n < 3; n += 1) applied(redo());
    expect(settings(id)).toEqual(after);
  });

  test("a due time with its zone, a star, what blocks it and an effort each come back exactly", () => {
    const id = task();
    const at = Date.UTC(2026, 11, 14, 8, 30);
    send(["task.patch", { task: id, set: { due: { at, tz: "Europe/Amsterdam" } } }]);
    const before = settings(id);
    send(["task.patch", { task: id, set: { due: { date: "2026-12-20" } } }]);
    send(["task.patch", { task: id, set: { focus: "2026-12-11", blocked_on: "The photo" } }]);
    send(["task.patch", { task: id, set: { effort: "S" } }]);
    for (let n = 0; n < 3; n += 1) applied(undo());
    expect(settings(id)).toEqual(before);
    expect(settings(id)).toMatchObject({ due_at: at, due_tz: "Europe/Amsterdam", due_date: null });
  });

  test("a new task: Undo moves it to the Trash and leaves the check-off before it, Redo brings it back with its reference", () => {
    const checked = task();
    send(["task.finish", { task: checked }]);
    const added = task();
    const ref = fx.conn.prepare("SELECT ref FROM tasks WHERE id = $id").get({ id: added })?.["ref"];
    applied(undo());
    expect(seen(added)).toMatchObject({ trash: true });
    expect(seen(checked)).toMatchObject({ lifecycle: "completed" });
    applied(redo());
    expect(seen(added)).toMatchObject({ trash: false, lifecycle: "active" });
    expect(
      fx.conn.prepare("SELECT ref FROM tasks WHERE id = $id").get({ id: added })?.["ref"],
    ).toBe(ref);
  });

  test("a new task an agent worked on since, or added a subtask to, keeps its Undo and the task", () => {
    const noted = task();
    byAgent("note.add", { task: noted, body: "Booked the photo" });
    const kept = undo();
    expect(kept.status).toBe("unchanged");
    expect(seen(noted)).toMatchObject({ trash: false });
    const parent = task();
    byAgent("tasks.add", { tasks: [{ title: "Find the old one", under: parent }] });
    expect(undo().status).toBe("unchanged");
    expect(seen(parent)).toMatchObject({ trash: false });
  });

  test("a new note: Undo removes it, Redo puts it back", () => {
    const id = task();
    send(["note.add", { task: id, body: "The old one expires in March" }]);
    applied(undo());
    expect(seen(id)).toMatchObject({ note: { gone: true } });
    applied(redo());
    expect(seen(id)).toMatchObject({ note: { body: "The old one expires in March", gone: false } });
  });

  const gone = (table: "pages" | "sources", id: string): boolean =>
    fx.conn.prepare(`SELECT deleted_at FROM ${table} WHERE id = $id`).get({ id })?.[
      "deleted_at"
    ] !== null;

  test("a new page: Undo moves it to the Trash, Redo brings it back, and a comment someone else wrote since keeps the step", () => {
    const garden = project("Garden");
    const made = (title: string): { id: string; ref: string } =>
      (send(["page.create", { on: garden, title }]).result as { page: { id: string; ref: string } })
        .page;
    const page = made("Planting plan");
    applied(undo());
    expect(gone("pages", page.id)).toBe(true);
    applied(redo());
    expect(gone("pages", page.id)).toBe(false);
    const commented = made("Seed list");
    byAgent("note.add", { on: commented.ref, body: "Order the seeds by March" });
    expect(undo().status).toBe("unchanged");
    expect(gone("pages", commented.id)).toBe(false);
  });

  test("a source added: to a project Undo removes it, to a task Undo takes it off the task, with a new task Undo takes both to the Trash", () => {
    const garden = project("Garden");
    const add = (on: string, title: string): string =>
      (
        send(["source.add", { on, source: { kind: "web", title } }]).result as {
          source: { id: string };
        }
      ).source.id;
    const shop = add(garden, "Seed shop");
    applied(undo());
    expect(gone("sources", shop)).toBe(true);
    applied(redo());
    expect(gone("sources", shop)).toBe(false);
    const id = task();
    const form = add(id, "Passport form");
    const held = () =>
      fx.conn
        .prepare("SELECT removed_at FROM links WHERE owner_id = $id AND target_id = $form")
        .get({ id, form })?.["removed_at"] === null;
    applied(undo());
    expect(held()).toBe(false);
    applied(redo());
    expect(held()).toBe(true);
    const made = send([
      "tasks.add",
      { tasks: [{ title: "Book a photo", sources: [{ kind: "web", title: "Photo shop" }] }] },
    ]).result as { tasks: { id: string }[] };
    applied(undo());
    expect(seen(made.tasks[0]?.id ?? "")).toMatchObject({ trash: true });
  });

  test("a link added and one taken off: Undo and Redo each, and an agent's change to the link since keeps the step", () => {
    const [garden, shed] = [project("Garden"), project("Shed")];
    const page = (
      send(["page.create", { on: garden, title: "Planting plan" }]).result as {
        page: { ref: string };
      }
    ).page.ref;
    /** Whether Shed's link to the page stands. */
    const link = (): boolean =>
      fx.conn.prepare("SELECT removed_at FROM links WHERE owner_id = $shed").get({ shed })?.[
        "removed_at"
      ] === null;
    send(["link.add", { on: shed, target: page }]);
    applied(undo());
    expect(link()).toBe(false);
    applied(redo());
    expect(link()).toBe(true);
    send(["link.remove", { on: shed, target: page }]);
    applied(undo());
    expect(link()).toBe(true);
    applied(redo());
    expect(link()).toBe(false);
    send(["link.add", { on: shed, target: page }]);
    byAgent("link.remove", { on: shed, target: page });
    const kept = undo();
    expect(kept.status).toBe("unchanged");
    const work = (kept.result as { kept: { work: { by: { label: string } }[] } }).kept.work;
    expect(work.map((w) => w.by.label)).toEqual(["agent:codex"]);
  });

  /** A node's live folder on this computer, or none. */
  const folder = (node: string): unknown =>
    fx.conn
      .prepare("SELECT path FROM folders WHERE owner_id = $node AND deleted_at IS NULL")
      .get({ node })?.["path"] ?? "none";

  test("a folder set, changed and cleared: each Undo puts back what was, each Redo does it again", () => {
    const home = project("Home");
    send(["project.folder_set", { node: home, path: "C:\\Work\\Home" }]);
    send(["project.folder_set", { node: home, path: "C:\\Work\\House" }]);
    send(["project.folder_clear", { node: home }]);
    const seen: unknown[] = [];
    for (let i = 0; i < 3; i++) {
      applied(undo());
      seen.push(folder(home));
    }
    for (let i = 0; i < 3; i++) {
      applied(redo());
      seen.push(folder(home));
    }
    expect(seen).toEqual([
      "C:\\Work\\House",
      "C:\\Work\\Home",
      "none",
      "C:\\Work\\Home",
      "C:\\Work\\House",
      "none",
    ]);
  });

  test("a change of path took the folders inside along: Undo takes every one back, Redo along again", () => {
    const home = project("Home");
    const [gate = "", shed = ""] = tasksIn(home, "Fix the gate", "Paint the shed");
    send(["project.folder_set", { node: home, path: "C:\\Work\\Home" }]);
    send(["task.folder_set", { node: gate, path: "C:\\Work\\Home\\gate" }]);
    send(["task.folder_set", { node: shed, path: "C:\\Work\\Home\\shed" }]);
    send(["project.folder_set", { node: home, path: "C:\\Work\\House", carry: [gate, shed] }]);
    const all = () => [folder(home), folder(gate), folder(shed)];
    applied(undo());
    expect(all()).toEqual(["C:\\Work\\Home", "C:\\Work\\Home\\gate", "C:\\Work\\Home\\shed"]);
    applied(redo());
    expect(all()).toEqual(["C:\\Work\\House", "C:\\Work\\House\\gate", "C:\\Work\\House\\shed"]);
  });

  test("a folder an agent changed since keeps the step, the path or the clear of a folder that moved along alike; a folder the person moved since keeps an older step", () => {
    const home = project("Home");
    send(["project.folder_set", { node: home, path: "C:\\Work\\Home" }]);
    byAgent("project.folder_set", { node: home, path: "C:\\Work\\Agent" });
    expect(undo().status).toBe("unchanged");
    expect(folder(home)).toBe("C:\\Work\\Agent");
    const [gate = "", shed = ""] = tasksIn(home, "Fix the gate", "Paint the shed");
    send(["task.folder_set", { node: gate, path: "C:\\Work\\Agent\\gate" }]);
    send(["task.folder_set", { node: shed, path: "C:\\Work\\Agent\\shed" }]);
    send(["project.folder_set", { node: home, path: "C:\\Work\\House", carry: [gate, shed] }]);
    byAgent("task.folder_clear", { node: gate });
    expect(undo().status).toBe("unchanged");
    // The shed's folder was made by the next step, and moved since by the step just kept.
    expect(undo().status).toBe("unchanged");
    expect([folder(home), folder(gate), folder(shed)]).toEqual([
      "C:\\Work\\House",
      "none",
      "C:\\Work\\House\\shed",
    ]);
  });

  test("a folder cleared that another took the place of since: Undo is kept and says it cannot be put back", () => {
    const home = project("Home");
    send(["project.folder_set", { node: home, path: "C:\\Work\\Home" }]);
    send(["project.folder_clear", { node: home }]);
    byAgent("project.folder_set", { node: home, path: "C:\\Work\\Agent" });
    const kept = undo();
    expect(kept.status).toBe("unchanged");
    expect((kept.result as { kept: { reason?: string } }).kept.reason).toBe(
      "It has another folder there now",
    );
    expect(folder(home)).toBe("C:\\Work\\Agent");
  });

  /** Where a source lies, and which nodes hold a live link to it. */
  const source = (id: string) => ({
    on: fx.conn.prepare("SELECT owner_id FROM sources WHERE id = $id").get({ id })?.["owner_id"],
    links: fx.conn
      .prepare(
        "SELECT owner_id FROM links WHERE target_id = $id AND removed_at IS NULL ORDER BY owner_id",
      )
      .all({ id })
      .map((row) => row["owner_id"]),
  });

  test("a source moved from a project to a task: Undo puts it back with the project's link, Redo moves it again", () => {
    const garden = project("Garden");
    const id = task();
    const added = (
      send(["source.add", { on: garden, source: { kind: "web", title: "Seed shop" } }]).result as {
        source: { id: string };
      }
    ).source.id;
    send(["source.move", { source: added, on: id }]);
    expect(source(added)).toEqual({ on: id, links: [id] });
    applied(undo());
    expect(source(added)).toEqual({ on: garden, links: [garden] });
    applied(redo());
    expect(source(added)).toEqual({ on: id, links: [id] });
  });

  test("Undo's own command takes back whole only a folder or a link, never a source", () => {
    const added = (
      send(["source.add", { on: project("Garden"), source: { kind: "web", title: "Seed shop" } }])
        .result as { source: { id: string } }
    ).source.id;
    const refused = fx.send("row.back", { rows: [{ entity: "sources", id: added, gone: true }] });
    expect(refused.error?.message).toBe("Undo takes no row of this table back whole");
  });

  test("a source moved off a task an agent moved to the Trash since: Undo is kept and names the agent", () => {
    const garden = project("Garden");
    const id = task();
    const added = (
      send(["source.add", { on: id, source: { kind: "web", title: "Seed shop" } }]).result as {
        source: { id: string };
      }
    ).source.id;
    send(["source.move", { source: added, on: garden }]);
    byAgent("task.delete", { task: id });
    const kept = undo();
    expect(kept.status).toBe("unchanged");
    const work = (kept.result as { kept: { work: { by: { label: string } }[] } }).kept.work;
    expect(work.map((w) => w.by.label)).toEqual(["agent:codex"]);
    expect(source(added).on).toBe(garden);
  });

  test("a keyed source added again while its task is in the Trash comes to the project: Undo gives it back to that task", () => {
    const garden = project("Garden");
    const id = task();
    const ticket = { kind: "ticket", title: "Gate ticket", key: "fixture:gate-1" };
    const added = (
      send(["source.add", { on: id, source: ticket }]).result as { source: { id: string } }
    ).source.id;
    send(["task.delete", { task: id }]);
    send(["source.add", { on: garden, source: ticket }]);
    expect(source(added)).toEqual({ on: garden, links: [garden, id] });
    applied(undo());
    expect(source(added)).toEqual({ on: id, links: [id] });
  });

  test("a project's new name: Undo puts back the old one, Redo the new", () => {
    const id = project("Garden");
    send(["project.set", { project: id, title: "Back garden" }]);
    const title = () =>
      fx.conn.prepare("SELECT title FROM nodes WHERE id = $id").get({ id })?.["title"];
    applied(undo());
    expect(title()).toBe("Garden");
    applied(redo());
    expect(title()).toBe("Back garden");
  });

  test("a Settings change is no step: Undo passes over it to the change before", () => {
    const id = task();
    send(["task.patch", { task: id, set: { priority: 2 } }]);
    send(["pref.set", { key: "tasks.effort_scale", value: [{ key: "Quick" }] }]);
    applied(undo());
    expect(settings(id)).toMatchObject({ priority: 4 });
  });

  test("a change of the effort levels that moves tasks and keeps the list is no step either", () => {
    const id = task();
    const levels = [{ key: "L" }, { key: "XL" }];
    send(["pref.set", { key: "tasks.effort_scale", value: levels }]);
    send(["task.patch", { task: id, set: { effort: "XL" } }]);
    send(["task.patch", { task: id, set: { priority: 2 } }]);
    const moved = send([
      "pref.set",
      { key: "tasks.effort_scale", value: levels, moves: [{ from: "XL", to: "L" }] },
    ]);
    expect(moved.step).toBeUndefined();
    applied(undo());
    expect(settings(id)).toMatchObject({ priority: 4, effort: "L" });
  });

  test("a step's result says so; the space's own act in the person's name, with system origin, is none and leaves Redo", () => {
    const id = task();
    expect(send(["task.patch", { task: id, set: { priority: 2 } }]).step).toBe(true);
    applied(undo());
    const own = fx.send(
      "task.patch",
      { task: id, set: { status: "blocked" } },
      { who: { ...fx.human, origin: "system" } },
    );
    expect(own.status).toBe("applied");
    expect(own.step).toBeUndefined();
    applied(redo());
    expect(settings(id)).toMatchObject({ priority: 2, status: "blocked" });
  });

  test("a date an agent changed since keeps the step: the agent's date stays, and the next Undo reaches the change before", () => {
    const id = task();
    send(["task.patch", { task: id, set: { priority: 1 } }]);
    send(["task.patch", { task: id, set: { due: { date: "2026-12-14" } } }]);
    byAgent("task.patch", { task: id, set: { due: { date: "2026-12-21" } } });
    const kept = undo();
    expect(kept.status).toBe("unchanged");
    const work = (kept.result as { kept: { work: { by: { label: string } }[] } }).kept.work;
    expect(work.map((w) => w.by.label)).toEqual(["agent:codex"]);
    applied(undo());
    expect(settings(id)).toMatchObject({ due_date: "2026-12-21", priority: 4 });
  });

  test("a new routine: Undo moves it to the Trash, Redo brings it back running, and an agent's work on it since keeps the step", () => {
    const made = (title: string): string =>
      (
        send(["routine.set", { title, rule: "FREQ=WEEKLY;BYDAY=SA", tz: "Europe/Amsterdam" }])
          .result as { routine: { id: string } }
      ).routine.id;
    const state = (id: string) =>
      fx.conn
        .prepare(
          "SELECT n.deleted_at IS NOT NULL AS trashed, r.paused FROM nodes n " +
            "JOIN routines r ON r.id = n.id WHERE n.id = $id",
        )
        .get({ id });
    const id = made("Water the plants");
    applied(undo());
    expect(state(id)).toEqual({ trashed: 1, paused: 1 });
    applied(redo());
    expect(state(id)).toEqual({ trashed: 0, paused: 0 });

    const other = made("Sweep the porch");
    byAgent("note.add", { task: other, body: "The broom is in the shed" });
    expect(undo().status).toBe("unchanged");
    expect(state(other)).toEqual({ trashed: 0, paused: 0 });
  });

  test("a status put back leaves New as it is now: an agent's New since stays", () => {
    const id = task();
    send(["task.patch", { task: id, set: { status: "review" } }]);
    send(["task.patch", { task: id, set: { status: "blocked" } }]);
    byAgent("task.patch", { task: id, set: { inbox: true } });
    applied(undo());
    expect(settings(id)).toMatchObject({ status: "review", inbox: 1 });
    applied(redo());
    expect(settings(id)).toMatchObject({ status: "blocked", inbox: 1 });
  });

  test("someone else's newer work keeps the step, takes it off the stack and names them", () => {
    const id = task();
    send(["task.finish", { task: id }]);
    send(["task.patch", { task: id, set: { title: "Renew the passport first" } }]);
    expect(
      fx.send("task.patch", { task: id, set: { title: "Renew it today" } }, { who: fx.agent })
        .status,
    ).toBe("applied");
    const kept = undo();
    expect(kept.status).toBe("unchanged");
    const work = (kept.result as { kept: { work: { by: { label: string } }[] } }).kept.work;
    expect(work.map((w) => w.by.label)).toEqual(["agent:codex"]);
    // The next Undo reaches the step below: the check-off.
    applied(undo());
    expect(seen(id)).toMatchObject({ lifecycle: "active", title: "Renew it today" });
  });

  test("one Undo takes back a finish of a task and all its subtasks, and Redo does it again", () => {
    const id = task();
    send([
      "tasks.add",
      {
        tasks: [
          { under: id, title: "Find the old one" },
          { under: id, title: "Book a photo" },
        ],
      },
    ]);
    send(["task.finish", { task: id, subtasks: "all" }]);
    const open = () =>
      Number(
        fx.conn.prepare("SELECT count(*) AS n FROM tasks WHERE lifecycle = 'active'").get()?.["n"],
      );
    expect(open()).toBe(0);
    applied(undo());
    expect(open()).toBe(3);
    applied(redo());
    expect(open()).toBe(0);
  });
});

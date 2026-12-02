// Undo and Redo on the tree writer, by the one rule of undo-rule.ts: a new project walks back to
// archived; a task's and a project's move walk back to their place among their siblings; any other
// change is no step and Undo passes over it; someone else's newer work keeps the step and says
// whose; one Undo takes back a finish of a task and all its subtasks. Fixture text only.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import type { TreeResult } from "../src/tree/core.ts";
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

  test("any other change is no step: Undo passes over it to the step below", () => {
    const id = task();
    send(["task.finish", { task: id }]);
    send(["task.reopen", { task: id }]);
    send(["task.patch", { task: id, set: { priority: 1 } }]);
    applied(undo());
    expect(seen(id)).toMatchObject({ lifecycle: "completed" });
    expect(
      fx.conn.prepare("SELECT priority FROM tasks WHERE id = $id").get({ id })?.["priority"],
    ).toBe(1);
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

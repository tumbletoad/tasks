// Sources and links on the tree writer, in a disposable tree space: a source sits on one node and
// takes the space's next reference; one live source holds a key, so the same key added elsewhere is
// linked there; a capture finds the task that holds its source, wherever that source has moved and
// also after the window for finished tasks, by any of its keys; a task lets go of a source and
// takes it back; links come and go; a source's fields and key are read as today's writer reads
// them. Fixture text only.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import type { TreeResult } from "../src/tree/core.ts";
import { checkedDriver, tempFolders } from "./space-helpers.ts";
import { openTree, treeHistoryProblems, type TreeFixture } from "./tree-helpers.ts";

const temp = tempFolders("tree-sources");
afterAll(temp.cleanup);

describe("[S2.tree.sources] sources, links and the capture by source on the tree", () => {
  let fx: TreeFixture;
  beforeEach(async () => {
    fx = openTree(await checkedDriver(), temp.make(), true);
  });
  afterEach(() => {
    const problems = treeHistoryProblems(fx.conn);
    fx.close();
    expect(problems).toEqual([]);
  });

  const ok = (result: TreeResult): Record<string, unknown> => {
    expect(result.status).toBe("applied");
    return result.result as Record<string, unknown>;
  };
  const task = (): string =>
    (
      ok(fx.send("tasks.add", { tasks: [{ title: "Renew the passport" }] })) as {
        tasks: { ref: string }[];
      }
    ).tasks[0]?.ref ?? "";
  const project = (title: string): string =>
    (ok(fx.send("project.create", { title })) as { project: { id: string } }).project.id;
  const count = (sql: string) => Number(fx.conn.prepare(sql).get()?.["n"]);

  test("a source's move takes no base; a removal or a putting back already there changes nothing", () => {
    const home = task();
    ok(fx.send("source.add", { on: home, source: { kind: "email", title: "Council reply" } }));
    const ref = String(fx.conn.prepare("SELECT ref FROM sources").get()?.["ref"]);
    const source = `M-${ref}`;
    const lumen = project("Lumen");
    ok(fx.send("source.move", { source, on: lumen }, { base: null }));
    // The task it came from still holds it: it lets go first.
    const id = String(fx.conn.prepare("SELECT id FROM sources").get()?.["id"]);
    ok(fx.send("source.detach", { on: home, source: id }));
    expect(fx.send("source.remove", { source, on: lumen }, { base: null }).error?.code).toBe(
      "BASE_REQUIRED",
    );
    ok(fx.send("source.remove", { source, on: lumen }));
    expect(fx.send("source.remove", { source, on: lumen }).status).toBe("unchanged");
    ok(fx.send("source.put_back", { source }));
    expect(fx.send("source.put_back", { source }).status).toBe("unchanged");
  });

  test("a source another node holds is not removed: a task by its key, a project by a link", () => {
    const home = project("Lumen");
    const added = ok(
      fx.send("source.add", {
        on: home,
        source: { kind: "web", title: "Catalogue", key: "web:catalogue" },
      }),
    ) as { source: { id: string; ref: string } };
    const source = added.source.ref;
    ok(fx.send("link.add", { on: project("Billing"), target: source }));
    ok(
      fx.send("tasks.add", {
        tasks: [
          { title: "Order", sources: [{ kind: "web", title: "Catalogue", key: "web:catalogue" }] },
        ],
      }),
    );
    const refused = fx.send("source.remove", { source, on: home });
    expect(refused.error).toMatchObject({ code: "INVALID_TRANSITION", field: "source" });
    expect(refused.error?.message).toContain("2 other places hold this source");
    expect(count("SELECT count(*) AS n FROM sources WHERE deleted_at IS NOT NULL")).toBe(0);
  });

  test("a source removed from where it was seen while it moved since, to a task or to a project, is not removed; one on a task never is", () => {
    const seen = project("Lumen");
    const add = (key: string) =>
      (
        ok(
          fx.send("source.add", {
            on: seen,
            source: { kind: "web", title: "Catalogue", key },
          }),
        ) as { source: { ref: string } }
      ).source.ref;
    const removed = () => count("SELECT count(*) AS n FROM sources WHERE deleted_at IS NOT NULL");
    // Moved to a task, which holds it now.
    const toTask = add("web:catalogue-1");
    const order = task();
    ok(fx.send("source.move", { source: toTask, on: order }, { base: null }));
    const moved = fx.send("source.remove", { source: toTask, on: seen });
    expect(moved.error).toMatchObject({ code: "INVALID_TRANSITION", field: "on" });
    expect(moved.error?.message).toContain("moved");
    // Named where it lies now, a task's source is still not removed here.
    const onTask = fx.send("source.remove", { source: toTask, on: order });
    expect(onTask.error?.message).toContain("update_task remove_sources");
    // Moved to another project.
    const toProject = add("web:catalogue-2");
    ok(fx.send("source.move", { source: toProject, on: project("Billing") }, { base: null }));
    expect(fx.send("source.remove", { source: toProject, on: seen }).error?.field).toBe("on");
    expect(removed()).toBe(0);
  });

  test("a removal is a step: Undo puts the source back and leaves an earlier edit alone, Redo removes it again", () => {
    const home = project("Lumen");
    const page = (
      ok(fx.send("page.create", { on: home, title: "Notes", body: "Before" })) as {
        page: { ref: string };
      }
    ).page.ref;
    ok(fx.send("page.set", { page, body: "After" }));
    const added = ok(
      fx.send("source.add", { on: home, source: { kind: "doc", title: "Wrong sheet" } }),
    ) as { source: { ref: string } };
    ok(fx.send("source.remove", { source: added.source.ref, on: home }));
    const body = () => String(fx.conn.prepare("SELECT body FROM pages").get()?.["body"]);
    const gone = () =>
      fx.conn.prepare("SELECT deleted_at FROM sources").get()?.["deleted_at"] !== null;
    expect(gone()).toBe(true);
    ok(fx.send("undo", {}));
    expect(gone()).toBe(false);
    expect(body()).toBe("After");
    ok(fx.send("redo", {}));
    expect(gone()).toBe(true);
    expect(body()).toBe("After");
  });

  test("a repeat capture finds its task through the source it came from, wherever the source moved", () => {
    const source = { kind: "ticket", title: "LUM-212", key: "jira:LUM-212" };
    const capture = (title: string, log?: string) =>
      // A capture that finds its task and adds nothing writes nothing: it is unchanged.
      (
        fx.send("tasks.add", {
          tasks: [{ title, sources: [source], ...(log === undefined ? {} : { log }) }],
        }).result as { tasks: { status: string; ref: string }[] }
      ).tasks[0];
    expect(capture("Fix the export")).toMatchObject({ status: "created", ref: "M-1" });
    const made = fx.conn.prepare("SELECT id, ref, owner_id FROM sources").get() ?? {};
    // The task holds its source: a link a capture made.
    expect(
      fx.conn
        .prepare("SELECT origin, removed_at FROM links WHERE owner_id = $o AND target_id = $t")
        .get({ o: String(made["owner_id"]), t: String(made["id"]) }),
    ).toEqual({ origin: 1, removed_at: null });
    // The source moves to a project: the next capture still finds the task.
    ok(fx.send("source.move", { source: "M-2", on: project("Lumen") }));
    expect(capture("Fix the export again", "Asked again")).toMatchObject({
      status: "exists",
      ref: "M-1",
    });
    // A completion dated long ago counts from when this space recorded it: the task is found.
    ok(fx.send("task.finish", { task: "M-1", at: 1 }));
    expect(capture("Fix the export, again")).toMatchObject({ status: "exists", ref: "M-1" });
    // Outside the window: a new task from the same source, and the next capture finds that one.
    ok(fx.send("pref.set", { key: "tasks.dedupe_window_days", value: 0 }));
    const second = capture("Fix the export, part two");
    expect(second).toMatchObject({ status: "created" });
    expect(capture("Once more")).toMatchObject({ status: "exists", ref: second?.ref });
    expect(count("SELECT count(*) AS n FROM sources")).toBe(1);
  });

  test("a source key is read as today's writer reads it: trimmed, its namespace lower-cased", () => {
    const source = { kind: "ticket", title: "LUM-212", key: "  JIRA:LUM-212 " };
    ok(fx.send("tasks.add", { tasks: [{ title: "Fix the export", sources: [source] }] }));
    expect(fx.conn.prepare("SELECT source_key FROM sources").get()?.["source_key"]).toBe(
      "jira:LUM-212",
    );
    const bad = fx.send("tasks.add", {
      tasks: [{ title: "A", sources: [{ ...source, key: "no namespace" }] }],
    });
    expect(bad.error).toMatchObject({ code: "VALIDATION_FAILED", field: "tasks.0.sources.0.key" });
    const kind = fx.send("tasks.add", {
      tasks: [{ title: "A", sources: [{ ...source, kind: "rumour" }] }],
    });
    expect(kind.error?.field).toBe("tasks.0.sources.0.kind");
    const refused = (extra: Record<string, unknown>) =>
      fx.send("tasks.add", { tasks: [{ title: "A", sources: [{ ...source, ...extra }] }] }).error;
    expect(refused({ title: "" })).toMatchObject({ field: "tasks.0.sources.0.title" });
    expect(refused({ title: "x".repeat(301) })).toMatchObject({
      code: "TOO_LARGE",
      field: "tasks.0.sources.0.title",
    });
    expect(refused({ url: "x".repeat(2049) })).toMatchObject({
      code: "TOO_LARGE",
      field: "tasks.0.sources.0.url",
    });
    expect(refused({ at: -1 })).toMatchObject({ field: "tasks.0.sources.0.at" });
    expect(refused({ body: "the whole message" })?.code).toBe("VALIDATION_FAILED");
  });

  test("a capture by two keys is found by either; a known key with a new one is new work; a match takes the draft's sources when it says so; a new task whatever matches", () => {
    const ticket = { kind: "ticket", title: "LUM-212", key: "jira:LUM-212" };
    const mail = { kind: "email", title: "About the export", key: "mail:212" };
    const order = { kind: "ticket", title: "LUM-300", key: "jira:LUM-300" };
    const capture = (title: string, sources: unknown[], onExisting?: string) =>
      (
        fx.send("tasks.add", {
          tasks: [
            { title, sources, ...(onExisting === undefined ? {} : { on_existing: onExisting }) },
          ],
        }).result as { tasks: { status: string; ref: string; sources?: { held_by?: string }[] }[] }
      ).tasks[0];
    expect(capture("Fix the export", [ticket, mail])).toMatchObject({
      status: "created",
      ref: "M-1",
    });
    expect(capture("By its mail", [mail])).toMatchObject({ status: "exists", ref: "M-1" });
    expect(capture("By both", [mail, ticket])).toMatchObject({ status: "exists", ref: "M-1" });
    // A key that finds nothing says this is another item: the known key stays with its task, and
    // the new task takes that source as a plain reference.
    const other = capture("Order the part", [ticket, order]);
    expect(other).toMatchObject({ status: "created", sources: [{ held_by: "M-1" }, {}] });
    expect(
      fx.conn.prepare("SELECT source_key, outside_ref FROM sources ORDER BY ref").all(),
    ).toEqual([
      { source_key: "jira:LUM-212", outside_ref: null },
      { source_key: "mail:212", outside_ref: null },
      { source_key: null, outside_ref: "jira:LUM-212" },
      { source_key: "jira:LUM-300", outside_ref: null },
    ]);
    expect(capture("The same draft again", [ticket, order])).toMatchObject({
      status: "exists",
      ref: other?.ref,
    });
    // What a match takes: the draft's new key finds the task from then on.
    const note = { kind: "other", title: "Export notes", key: "doc:export" };
    expect(capture("With its notes", [mail, note], "add_sources")).toMatchObject({
      status: "exists",
      ref: "M-1",
    });
    expect(capture("By its notes", [note])).toMatchObject({ status: "exists", ref: "M-1" });
    const anew = capture("Another export", [mail], "create_new");
    expect(anew).toMatchObject({ status: "created", sources: [{ held_by: "M-1" }] });
    expect(capture("By its mail again", [mail])).toMatchObject({ status: "exists", ref: "M-1" });
  });

  test("a finish's follow-up of the same ticket is new work, also when the task was finished before", () => {
    const ticket = { kind: "ticket", title: "LUM-212", key: "jira:LUM-212" };
    const follow = (title: string) => ({
      task: "M-1",
      outcome: "Fixed",
      follow_ups: [{ title, sources: [ticket] }],
    });
    ok(fx.send("tasks.add", { tasks: [{ title: "Fix the export", sources: [ticket] }] }));
    ok(fx.send("task.finish", { task: "M-1", outcome: "Fixed" }));
    // The finish changes nothing now, and still says the task is done.
    const first = ok(fx.send("task.finish", follow("Check the export"))) as {
      follow_ups: { status: string; ref: string }[];
    };
    expect(first.follow_ups).toMatchObject([{ status: "created" }]);
    // The next one finds the follow-up, which is open and holds the key.
    const again = fx.send("task.finish", follow("Check it again")).result as typeof first;
    expect(again.follow_ups).toMatchObject([{ status: "exists", ref: first.follow_ups[0]?.ref }]);
  });

  test("a restore leaves a key another open task took, and is a step Undo and Redo take", () => {
    const ticket = { kind: "ticket", title: "LUM-212", key: "jira:LUM-212" };
    const draft = (title: string) => ({ tasks: [{ title, sources: [ticket] }] });
    const live = () =>
      fx.conn
        .prepare(
          "SELECT t.ref FROM links l JOIN tasks t ON t.id = l.owner_id " +
            "WHERE l.removed_at IS NULL ORDER BY t.ref",
        )
        .all();
    const trashed = () =>
      fx.conn
        .prepare("SELECT deleted_at FROM nodes n JOIN tasks t USING (id) WHERE t.ref = 1")
        .get()?.["deleted_at"] !== null;
    ok(fx.send("tasks.add", draft("Fix the export")));
    ok(fx.send("nodes.trash", { task: "M-1" }));
    ok(fx.send("tasks.add", draft("Fix the export, anew")));
    const restored = ok(fx.send("nodes.restore", { task: "M-1" })) as { held_links: unknown[] };
    expect(restored.held_links).toMatchObject([{ by: "M-3" }]);
    expect(live()).toEqual([{ ref: 3 }]);
    ok(fx.send("undo", {}));
    expect(trashed()).toBe(true);
    ok(fx.send("redo", {}));
    expect(trashed()).toBe(false);
    expect(live()).toEqual([{ ref: 3 }]);
  });

  test("a task lets go of a source and takes it back, while no other open task holds its key", () => {
    const ticket = { kind: "ticket", title: "LUM-212", key: "jira:LUM-212" };
    const capture = (title: string) =>
      (
        fx.send("tasks.add", { tasks: [{ title, sources: [ticket] }] }).result as {
          tasks: { status: string; ref: string }[];
        }
      ).tasks[0];
    expect(capture("Fix the export")).toMatchObject({ status: "created", ref: "M-1" });
    const source = String(fx.conn.prepare("SELECT id FROM sources").get()?.["id"]);
    expect(fx.send("source.detach", { on: "M-1", source }, { base: null }).error?.code).toBe(
      "BASE_REQUIRED",
    );
    ok(fx.send("source.detach", { on: "M-1", source }));
    expect(fx.send("source.detach", { on: "M-1", source }).status).toBe("unchanged");
    // Captures stop finding it: the next one is new work, and holds the key.
    const second = capture("Fix the export, anew");
    expect(second).toMatchObject({ status: "created" });
    const held = fx.send("source.attach", { on: "M-1", source });
    expect(held.status).toBe("conflict");
    ok(fx.send("task.finish", { task: second?.ref }));
    ok(fx.send("source.attach", { on: "M-1", source }));
    expect(capture("Once more")).toMatchObject({ status: "exists", ref: "M-1" });
    // By the link's version as read, in place of a base.
    const version = Number(
      fx.conn.prepare("SELECT version FROM links ORDER BY created_seq").get()?.["version"],
    );
    expect(
      fx.send("source.detach", { on: "M-1", source, version: version - 1 }, { base: null }).status,
    ).toBe("conflict");
    ok(fx.send("source.detach", { on: "M-1", source, version }, { base: null }));
    expect(
      fx.send("source.detach", { on: "M-2", source: "s_00000000000000000000000000" }).error?.code,
    ).toBe("NOT_FOUND");
  });

  test("a source on a node; the same key elsewhere links it; links come and go; a held key stays put", () => {
    const home = project("Home");
    const ref = task();
    const reply = { kind: "email", title: "Council reply", key: "mail:1" };
    const added = ok(fx.send("source.add", { on: home, source: reply }));
    expect(added).toMatchObject({ status: "created" });
    expect(ok(fx.send("source.add", { on: ref, source: reply }))).toMatchObject({
      status: "exists",
    });
    // Each holds it: the project it is on, and the task it was added to.
    const links = () => fx.conn.prepare("SELECT removed_at FROM links").all();
    expect(links()).toEqual([{ removed_at: null }, { removed_at: null }]);
    const sourceRef = (added["source"] as { ref: string }).ref;
    ok(fx.send("link.remove", { on: ref, target: sourceRef }));
    ok(fx.send("link.add", { on: ref, target: sourceRef }));
    expect(links()).toEqual([{ removed_at: null }, { removed_at: null }]);
    // Removed only once the task no longer holds it.
    ok(fx.send("link.remove", { on: ref, target: sourceRef }));
    ok(fx.send("source.remove", { source: sourceRef, on: home }));
    ok(fx.send("source.add", { on: ref, source: { ...reply, title: "Council reply, again" } }));
    expect(fx.send("source.put_back", { source: sourceRef }).error?.code).toBe(
      "INVALID_TRANSITION",
    );
    const page = (
      ok(fx.send("page.create", { on: home, title: "Council" })) as { page: { ref: string } }
    ).page;
    ok(fx.send("link.add", { on: ref, target: page.ref }));
    expect(fx.send("link.add", { on: ref, target: "M-99" }).error?.code).toBe("NOT_FOUND");
  });

  test("a source under a task in the Trash is not found, and comes back with it", () => {
    const ref = task();
    const added = ok(fx.send("source.add", { on: ref, source: { kind: "email", title: "Form" } }));
    const sourceRef = (added["source"] as { ref: string }).ref;
    ok(fx.send("nodes.trash", { task: ref }));
    expect(fx.send("source.move", { source: sourceRef, on: "space" }).error?.code).toBe(
      "NOT_FOUND",
    );
    ok(fx.send("nodes.restore", { task: ref }));
    ok(fx.send("source.move", { source: sourceRef, on: "space" }));
  });

  test("a dropped task in the window is found with how it ended; one in the Trash holds its key until it is back", () => {
    const capture = (title: string, key: string) =>
      (
        fx.send("tasks.add", {
          tasks: [{ title, sources: [{ kind: "ticket", title: key, key: `jira:${key}` }] }],
        }).result as { tasks: Record<string, unknown>[] }
      ).tasks[0];
    expect(capture("Fix the export", "LUM-1")).toMatchObject({ status: "created", ref: "M-1" });
    ok(fx.send("task.finish", { task: "M-1", status: "dropped", reason: "Not needed" }));
    expect(capture("Fix the export again", "LUM-1")).toMatchObject({
      status: "exists",
      ref: "M-1",
      lifecycle: "archived",
    });
    expect(capture("Check the import", "LUM-2")).toMatchObject({ status: "created" });
    const held = String(fx.conn.prepare("SELECT ref FROM tasks ORDER BY ref DESC").get()?.["ref"]);
    ok(fx.send("nodes.trash", { task: `M-${held}` }));
    const fresh = capture("Check the import again", "LUM-2");
    expect(fresh).toMatchObject({ status: "created" });
    ok(fx.send("nodes.trash", { task: String(fresh?.["ref"]) }));
    ok(fx.send("nodes.restore", { task: `M-${held}` }));
    expect(capture("Check the import once more", "LUM-2")).toMatchObject({
      status: "exists",
      ref: `M-${held}`,
    });
  });
});

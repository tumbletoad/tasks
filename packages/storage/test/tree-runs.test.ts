// What Open and Run record on the tree writer: a launch and a run of a task, in a
// folder of the request's machine; a second click while a launch still opens gets that launch; a
// move by an edge of the state machine, one compare-and-set on what the caller saw, evidence that
// only grows, and a run's result written once, entering a final state. A node's default folder on
// the machine, as that machine spells it. Fixture text only.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { newId } from "../src/ids.ts";
import { INSIDE_KEPT, insideKept, type WriteResult } from "../src/write/request.ts";
import type { TreeResult } from "../src/tree/core.ts";
import { TreeSpaceWriter } from "../src/tree/space-writer.ts";
import { checkedDriver, tempFolders, TEST_MACHINE } from "./space-helpers.ts";
import { openTree, TREE_FILE, treeHistoryProblems, type TreeFixture } from "./tree-helpers.ts";

const temp = tempFolders("tree-runs");
afterAll(temp.cleanup);

const HASH = "a1b2c3d4".repeat(8);
const LIMITS = { max_turns: 50, wall_ms: 1_800_000, idle_ms: 600_000 };

describe("[S2.tree.runs] what Open and Run record, and a node's folder, on the tree", () => {
  let fx: TreeFixture;
  /** The writer's time: the machine's, until a test sets it. */
  let now: number | undefined;
  beforeEach(async () => {
    now = undefined;
    fx = openTree(await checkedDriver(), temp.make(), true, undefined, {
      file: TREE_FILE,
      machine: TEST_MACHINE,
      clock: () => now ?? Date.now(),
    });
  });
  afterEach(() => {
    const problems = treeHistoryProblems(fx.conn);
    fx.close();
    expect(problems).toEqual([]);
  });

  const ok = (result: TreeResult): Record<string, unknown> => {
    expect(result.status).toBe("applied");
    return (result.result ?? {}) as Record<string, unknown>;
  };
  const task = (): string =>
    (
      ok(fx.send("tasks.add", { tasks: [{ title: "Fix the export" }] })) as {
        tasks: { id: string }[];
      }
    ).tasks[0]?.id ?? "";
  const launch = (
    taskId: string,
    extra: Record<string, unknown> = {},
    more: Parameters<TreeFixture["send"]>[2] = {},
  ) =>
    fx.send(
      "launch.create",
      {
        task: taskId,
        instance: "codex-work",
        route: "terminal",
        folder: null,
        task_version: 3,
        brief_hash: HASH,
        ...extra,
      },
      more,
    );
  const row = (table: string, id: unknown) =>
    fx.conn.prepare(`SELECT * FROM ${table} WHERE id = $id`).get({ id: String(id) }) ?? {};

  test("a launch opens prepared; a second click gets it; it moves by the machine's edges only", () => {
    const id = task();
    const made = ok(launch(id, { evidence: { folder_id: "2049:131077" } })) as {
      launch: { id: string };
    };
    // The launch in flight is answered as it is: nothing is written.
    expect(launch(id)).toMatchObject({
      status: "unchanged",
      result: { launch: { id: made.launch.id, existing: true } },
    });
    // A click that continues an agent conversation is another launch than one that continues none.
    const resumed = ok(launch(id, { evidence: { resumes: "thread-7" } })) as {
      launch: { id: string; existing?: boolean };
    };
    expect(resumed.launch.existing).toBeUndefined();
    expect(launch(id, { evidence: { resumes: "thread-7" } }).result).toMatchObject({
      launch: { id: resumed.launch.id, existing: true },
    });
    const move = (expect_: string, next: string, more: Record<string, unknown> = {}) =>
      fx.send("launch.transition", { launch: made.launch.id, expect: expect_, next, ...more });
    expect(move("prepared", "confirmed").error).toMatchObject({
      code: "VALIDATION_FAILED",
      field: "next",
    });
    ok(move("prepared", "dispatching", { evidence: { grant: "grant-7" } }));
    expect(move("prepared", "dispatching").error).toMatchObject({
      code: "INVALID_TRANSITION",
      field: "expect",
    });
    expect(move("dispatching", "dispatched", { evidence: { grant: "grant-8" } }).error?.field).toBe(
      "evidence.grant",
    );
    expect(move("dispatching", "failed").error?.field).toBe("reason");
    ok(move("dispatching", "dispatched"));
    expect(row("launches", made.launch.id)).toMatchObject({ state: "dispatched", node_id: id });
  });

  test("a run is queued for a task with the person's instruction, and moves once to its result", () => {
    const id = task();
    const made = ok(
      fx.send("run.create", {
        task: id,
        instance: "codex-work",
        adapter: "codex",
        folder: null,
        request: "Check the export\r\nand fix the time zone.",
        brief_hash: HASH,
        permission: "full-access",
        limits: LIMITS,
      }),
    ) as { run: { id: string } };
    const run = made.run.id;
    expect(row("runs", run)).toMatchObject({
      state: "queued",
      request: "Check the export\nand fix the time zone.",
    });
    const version = () => Number(row("runs", run)["version"]);
    const move = (expect_: string, next: string, more: Record<string, unknown> = {}) =>
      fx.send("run.transition", { run, expect: expect_, expect_version: version(), next, ...more });
    expect(
      fx.send("run.transition", { run, expect: "queued", expect_version: 1, next: "starting" })
        .error?.field,
    ).toBe("expect_version");
    ok(move("queued", "starting", { evidence: { pid: 4242 } }));
    ok(move("starting", "running"));
    expect(move("running", "failed").error?.field).toBe("reason");
    expect(row("runs", run)["started_at"]).not.toBeNull();
    const noTask = fx.send("run.create", {
      instance: "codex-work",
      adapter: "codex",
      folder: null,
      brief_hash: HASH,
      permission: "full-access",
      limits: LIMITS,
    });
    expect(noTask.error?.field).toBe("task");
  });

  test("a run works on a project or the space; one queued after a run there ended asking replies to it, whatever notes came since, until a reply has started", () => {
    const project = (
      ok(fx.send("project.create", { title: "Fixture yard" })) as { project: { id: string } }
    ).project.id;
    const made = (on: string) =>
      (
        ok(
          fx.send("run.create", {
            task: on,
            instance: "codex-work",
            adapter: "codex",
            folder: null,
            request: "Fixture work through it.",
            brief_hash: HASH,
            permission: "full-access",
            limits: LIMITS,
          }),
        ) as { run: { id: string } }
      ).run.id;
    const asks = (run: string) => {
      const version = () => Number(row("runs", run)["version"]);
      const move = (expect_: string, next: string, more: Record<string, unknown> = {}) =>
        ok(
          fx.send("run.transition", {
            run,
            expect: expect_,
            expect_version: version(),
            next,
            ...more,
          }),
        );
      move("queued", "starting");
      move("starting", "running");
      move("running", "failed", {
        reason: "needs_input",
        result: {
          ok: false,
          outcome: "needs_input",
          exit_code: 0,
          signal: null,
          native_id: null,
          text: "Fixture which month?",
          error: null,
          usage: null,
          app_tools: null,
          declined: 0,
          permission_denials: 0,
          duration_ms: 1,
        },
      });
    };
    const replies = (run: string): unknown =>
      (JSON.parse(String(row("runs", run)["spec"])) as { replies?: unknown }).replies;
    const space = String(
      fx.conn.prepare("SELECT id FROM nodes WHERE kind = 'space'").get()?.["id"],
    );
    for (const on of [project, space]) {
      const first = made(on);
      expect(row("runs", first)).toMatchObject({ node_id: on, state: "queued" });
      asks(first);
      // A note on it, by an agent at work or the person, answers nothing: the run's question does.
      ok(fx.send("note.add", { on, body: "Fixture: sorted the shelves" }));
      const reply = made(on);
      expect(replies(reply)).toEqual([first]);
      // A run that started answers it: the next one replies to nothing.
      ok(
        fx.send("run.transition", {
          run: reply,
          expect: "queued",
          expect_version: Number(row("runs", reply)["version"]),
          next: "starting",
        }),
      );
      expect(replies(made(on))).toBeUndefined();
    }
  });

  test("a node's folder on this machine: set as the machine spells a path, changed, cleared", () => {
    const id = task();
    expect(fx.send("task.folder_set", { node: id, path: "relative\\path" }).error?.field).toBe(
      "path",
    );
    const set = ok(fx.send("task.folder_set", { node: id, path: "C:\\Work\\export" })) as {
      folder: { id: string };
    };
    ok(fx.send("task.folder_set", { node: id, path: "C:\\Work\\export-2" }));
    expect(row("folders", set.folder.id)).toMatchObject({
      path: "C:\\Work\\export-2",
      is_default: 1,
    });
    ok(launch(id, { folder: set.folder.id }));
    ok(fx.send("task.folder_clear", { node: id }));
    const gone = launch(task(), { folder: set.folder.id });
    expect(gone.error?.code).toBe("DELETED");
  });

  test("a folder moved takes along every folder inside it, however many, each path kept exactly as given", () => {
    const project = (
      ok(fx.send("project.create", { title: "Shed" })) as { project: { id: string } }
    ).project.id;
    ok(fx.send("project.folder_set", { node: project, path: "C:\\Work\\Shed" }));
    const inside: string[] = [];
    while (inside.length < 1001) {
      const drafts = Array.from({ length: 25 }, (_, i) => ({
        title: `Crate ${String(inside.length + i)}`,
      }));
      const made = ok(fx.send("tasks.add", { tasks: drafts })) as { tasks: { id: string }[] };
      inside.push(...made.tasks.map((t) => t.id));
    }
    inside.length = 1001;
    for (const [i, id] of inside.entries()) {
      ok(fx.send("task.folder_set", { node: id, path: `C:\\Work\\Shed\\${String(i)}` }));
    }
    // "Café", its accent stored as its own code point: another directory than its composed form.
    const cafe = "C:\\Work\\Cafe\u0301";
    // As a tool sends it: its answer names every folder that moved along, its receipt the first
    // ones an answer names, with the count of all of them.
    const tool = new TreeSpaceWriter(fx.conn, { id: TEST_MACHINE, name: "test", os: "windows" });
    const moved = tool.submit({
      space_id: fx.spaceId,
      request_id: newId("op").slice(3),
      actor: fx.human,
      command: "project.folder_set",
      input: { node: project, path: cafe, carry: inside },
      base: fx.asOf(),
    });
    expect(moved.status).toBe("applied");
    const [slot] = moved.results;
    expect(slot?.inside).toMatchObject({ moved: 1001, stayed: 0, left: [] });
    expect(slot?.inside?.along).toHaveLength(1001);
    const receipt = fx.conn
      .prepare("SELECT result FROM receipts WHERE seq = $seq")
      .get({ seq: moved.seq });
    const kept = (JSON.parse(String(receipt?.["result"])) as WriteResult).results[0];
    expect(kept?.inside).toEqual({
      moved: 1001,
      along: insideKept(slot?.inside?.along ?? []),
      stayed: 0,
      left: [],
    });
    expect(kept?.inside?.along).toHaveLength(INSIDE_KEPT);
    const paths = new Map(
      fx.conn
        .prepare("SELECT owner_id, path FROM folders WHERE deleted_at IS NULL")
        .all()
        .map((row) => [String(row["owner_id"]), String(row["path"])]),
    );
    expect(paths.get(project)).toBe(cafe);
    for (const [i, id] of inside.entries()) {
      expect(paths.get(id)).toBe(`${cafe}\\${String(i)}`);
    }
  });

  test("a folder's change is held to its path and its removal as the caller saw them", () => {
    const id = task();
    const first = "C:\\Work\\export";
    const other = "C:\\Work\\other";
    ok(fx.send("task.folder_set", { node: id, path: first }, { base: null }));
    expect(fx.send("task.folder_set", { node: id, path: first }, { base: null }).error?.code).toBe(
      "BASE_REQUIRED",
    );
    const seen = fx.asOf();
    ok(fx.send("task.folder_clear", { node: id }));
    // Cleared since the caller's read: setting one again is a change it has not seen.
    const late = fx.send("task.folder_set", { node: id, path: other }, { base: seen });
    expect(late.status).toBe("conflict");
    ok(fx.send("task.folder_set", { node: id, path: other }));
  });

  test("a launch of a task in the Trash is refused, and one may name a note of its task as its request", () => {
    const id = task();
    expect(launch(id, { evidence: { request: "n1" } }).error?.field).toBe("evidence.request");
    ok(fx.send("note.add", { on: id, body: "Please fix the export" }));
    ok(launch(id, { evidence: { request: "n1" } }));
    const trashed = task();
    ok(fx.send("task.delete", { task: trashed }));
    expect(launch(trashed).error?.code).toBe("DELETED");
  });
  test("only a person or the system makes a launch, and it holds IDs and codes only", () => {
    const count = () => Number(fx.conn.prepare("SELECT count(*) AS n FROM launches").get()?.["n"]);
    const fields = (taskId: string, extra: Record<string, unknown> = {}) => ({
      task: taskId,
      instance: "codex-work",
      route: "terminal",
      folder: null,
      task_version: 3,
      brief_hash: HASH,
      ...extra,
    });
    // An agent's launch of a task no launch was made for is refused by name.
    const agent = fx.send("launch.create", fields(task()), { who: fx.agent });
    expect(agent.status).toBe("rejected");
    expect(agent.error).toMatchObject({ code: "VALIDATION_FAILED", field: "actor.actor_kind" });
    // Text in the request beside its fields is refused, and kept nowhere.
    const reason = fx.send("launch.create", fields(task()), {
      extra: { reason: "Sentinel composer text: rewrite the invoice export" },
    });
    expect(reason.error).toMatchObject({ code: "VALIDATION_FAILED", field: "reason" });
    // A tool's entry would keep no receipt of its refusal: a launch names none.
    const entry = fx.send("launch.create", fields(task()), { extra: { entry: "task.get" } });
    expect(entry.error).toMatchObject({ code: "VALIDATION_FAILED", field: "entry" });
    for (const extra of [
      { route: "carrier-pigeon" },
      { brief_hash: "not a hash" },
      { instance: "Codex · work" },
      { evidence: { title: "Fix the export" } },
      { evidence: { "Fix the export": 1 } },
      { evidence: { thread: "has spaces in it" } },
    ]) {
      const refused = fx.send("launch.create", fields(task(), extra));
      expect(refused.error?.code, JSON.stringify(extra)).toBe("VALIDATION_FAILED");
      expect(JSON.stringify(refused.error)).not.toContain("Fix the export");
    }
    expect(count()).toBe(0);
    const kept = fx.conn.prepare("SELECT group_concat(ops, '') AS o FROM commits").get()?.["o"];
    expect(String(kept)).not.toContain("Sentinel");
    expect(
      String(fx.conn.prepare("SELECT group_concat(result, '') AS r FROM receipts").get()?.["r"]),
    ).not.toContain("Sentinel");
  });
  test("a machine's open launches and runs, oldest first: ended ones left out, a stop that awaits its confirmation kept", () => {
    const space = new TreeSpaceWriter(fx.conn, { id: TEST_MACHINE, name: "test", os: "windows" });
    // Each launch and run made a second after the one before: in one millisecond, two would come
    // in the order of their random IDs.
    let at = Date.now();
    const later = (): void => {
      at += 1000;
      now = at;
    };
    const made = (): string => {
      later();
      return (ok(launch(task())) as { launch: { id: string } }).launch.id;
    };
    const [a, b, c, d] = [made(), made(), made(), made()];
    const go = (id: string, expect_: string, next: string, more: Record<string, unknown> = {}) =>
      ok(fx.send("launch.transition", { launch: id, expect: expect_, next, ...more }));
    go(b, "prepared", "dispatching", { evidence: { grant: "grant-7" } });
    go(c, "prepared", "failed", { reason: "cancelled" });
    go(d, "prepared", "dispatching", { evidence: { grant: "grant-8" } });
    go(d, "dispatching", "unknown", { reason: "no_answer" });
    expect(space.openLaunches(TEST_MACHINE).map((l) => l.id)).toEqual([a, b]);
    expect(space.openLaunches(newId("m"))).toEqual([]);
    expect(space.openLaunches("not a machine")).toEqual([]);

    const queued = (): string => {
      later();
      return (
        ok(
          fx.send("run.create", {
            task: task(),
            instance: "codex-work",
            adapter: "codex",
            folder: null,
            request: "Check the export.",
            brief_hash: HASH,
            permission: "full-access",
            limits: LIMITS,
          }),
        ) as { run: { id: string } }
      ).run.id;
    };
    const step = (run: string, expect_: string, next: string, more: Record<string, unknown> = {}) =>
      ok(
        fx.send("run.transition", {
          run,
          expect: expect_,
          expect_version: Number(row("runs", run)["version"]),
          next,
          ...more,
        }),
      );
    const [r1, r2, r3, r4] = [queued(), queued(), queued(), queued()];
    step(r3, "queued", "cancelled");
    step(r4, "queued", "starting");
    step(r4, "starting", "cancelling");
    step(r4, "cancelling", "unknown", { reason: "stop_timed_out" });
    expect(space.openRuns(TEST_MACHINE).map((r) => r.id)).toEqual([r1, r2, r4]);
    expect(space.openRuns(newId("m"))).toEqual([]);
  });
});

// A tree space in a folder, opened as every space is: made with its manifest and the tree's step,
// recognised on open, its writer in the storage worker taking today's requests and keeping today's
// receipts, and its reader reading what they wrote. What only today's writer does is refused on
// it, as is what the tree does not take yet. Fixture text only.
import { afterAll, afterEach, describe, expect, test } from "vitest";
import { newId } from "../src/ids.ts";
import { StorageWorker } from "../src/worker/client.ts";
import { createFixtureSpace, tempFolders, TEST_MACHINE } from "./space-helpers.ts";
import { rejection } from "./worker-helpers.ts";
import { MACHINE } from "./write-helpers.ts";

const temp = tempFolders("tree-space");
const workers: StorageWorker[] = [];
afterEach(async () => {
  await Promise.all(workers.splice(0).map((w) => w.close()));
});
afterAll(temp.cleanup);

describe("[S2.tree.space] a tree space in a folder, served by the storage worker", () => {
  test("a tree space opens as a space: its writer takes today's requests, its reader reads them", async () => {
    const created = await createFixtureSpace(temp.make(), "mira");
    const worker = await StorageWorker.start({ driver: "node:sqlite" });
    workers.push(worker);
    const writer = await worker.openSpaceWriter(created.folder, { machine: MACHINE });
    expect(writer.backend).toBe("tree");
    expect(writer.revision).toEqual({ major: 1, minor: 0 });
    const human = await writer.actor("human", "user");
    const request = {
      space_id: writer.spaceId,
      request_id: newId("op").slice(3),
      actor: {
        scope_id: "cli:fixture",
        principal_id: human,
        actor_kind: "human",
        machine_id: TEST_MACHINE,
        origin: "cli",
      },
      intent: { entry: "task.add", input: { tasks: [{ title: "Fix the export" }] } },
      ops: [{ kind: "task.create", title: "Fix the export" }],
    };
    const result = await writer.submit(request);
    expect(result.status).toBe("applied");
    expect(result.results.map((r) => [r.i, r.status, r.ref])).toEqual([[0, "created", "M-1"]]);
    // A resend is answered from the receipt, which keeps that answer under the intent's fingerprint.
    expect(await writer.submit(request)).toEqual({ ...result, replayed: true });
    const receipt = await writer.receipt({
      scope_id: "cli:fixture",
      request_id: request.request_id,
    });
    expect(receipt?.result).toEqual({ ...result, replayed: true });
    // Another intent under the same ID is refused, as today's writer refuses it.
    const other = { ...request, intent: { entry: "task.add", input: { tasks: [{ title: "x" }] } } };
    expect((await writer.submit(other)).error?.code).toBe("REQUEST_ID_REUSED");
    // What the tree does not take yet is refused by name, never left out without a word.
    const finish = {
      ...request,
      request_id: newId("op").slice(3),
      intent: { entry: "task.finish", input: { task: "M-1", outcome: "Sent" } },
      ops: [{ kind: "task.complete", task: "M-1", outcome: "Sent" }],
      base: result.as_of,
    };
    expect((await writer.submit(finish)).error).toMatchObject({
      code: "VALIDATION_FAILED",
      op: 0,
      field: "outcome",
    });
    // A request of the tree's own command names the rows it made or acted on, in its receipt too,
    // each with what it did and its own version.
    const own = async (command: string, input: Record<string, unknown>, base?: string) => {
      const { space_id, actor } = request;
      const sent = {
        space_id,
        actor,
        request_id: newId("op").slice(3),
        command,
        input,
        ...(base === undefined ? {} : { base }),
      };
      const said = await writer.submit(sent);
      const kept = await writer.receipt({ scope_id: "cli:fixture", request_id: sent.request_id });
      expect(kept?.result.results).toEqual(said.results);
      return said;
    };
    const kinds = (said: { results: { status: string; id: string }[] }) =>
      said.results.map((r) => [r.status, r.id.slice(0, 2)]);
    const made = await own("project.create", { title: "Shed", above: ["Garden"] });
    expect(kinds(made)).toEqual([
      ["created", "p_"],
      ["created", "p_"],
    ]);
    const added = await own("tasks.add", { tasks: [{ title: "Oil the hinge" }] });
    expect(kinds(added)).toEqual([["created", "t_"]]);
    const [task] = added.results;
    expect(task?.version).toBe(added.seq);
    // After an unrelated write, a move to where the task is already changes nothing: its own version.
    const renamed = await own(
      "project.set",
      { project: made.results[1]?.id, title: "Barn" },
      added.as_of,
    );
    expect(kinds(renamed)).toEqual([["updated", "p_"]]);
    const stayed = await own("task.move", { task: task?.id, under: "space" }, renamed.as_of);
    const routine = await own("routine.set", {
      title: "Water the plants",
      rule: "FREQ=WEEKLY;BYDAY=SA",
      tz: "UTC",
    });
    expect(routine.results.map((r) => r.status)).toEqual(["created"]);
    expect(stayed.status).toBe("unchanged");
    expect(stayed.results).toEqual([
      { i: 0, status: "unchanged", id: task?.id, version: task?.version },
    ]);
    const { conn } = await worker.openSpaceReader(created.folder);
    // A reader alone says it reads a tree, so a space served read-only reads the tree's tables.
    expect(conn.backend).toBe("tree");
    expect(await conn.get("SELECT title FROM nodes WHERE kind = 'task'")).toEqual({
      title: "Fix the export",
    });
    // Open and Run read their records of a tree space; today's projector's queue is not a tree's.
    expect(await writer.openLaunches(TEST_MACHINE)).toEqual([]);
    expect(await writer.openRuns(TEST_MACHINE)).toEqual([]);
    expect((await rejection(writer.queueProjection())).code).toBe("STORAGE_UNSUPPORTED");
    await conn.close();
    await writer.close();
  });
  test("captures of one source sent at once from two sessions through the worker leave one task that holds it", async () => {
    const created = await createFixtureSpace(temp.make(), "mira");
    const worker = await StorageWorker.start({ driver: "node:sqlite" });
    workers.push(worker);
    const writer = await worker.openSpaceWriter(created.folder, { machine: MACHINE });
    const human = await writer.actor("human", "user");
    const capture = (n: number) => {
      const draft = {
        title: `Fixture capture ${String(n)}`,
        sources: [{ kind: "ticket", title: "LUM-212", key: "jira:LUM-212" }],
      };
      return writer.submit({
        space_id: writer.spaceId,
        request_id: newId("op").slice(3),
        // Two sessions, each its own writer scope.
        actor: {
          scope_id: n % 2 === 0 ? "cli:fixture" : "cli:other",
          principal_id: human,
          actor_kind: "human",
          machine_id: TEST_MACHINE,
          origin: "cli",
        },
        command: "tasks.add",
        input: { tasks: [draft] },
      });
    };
    const results = await Promise.all([1, 2, 3, 4, 5, 6].map(capture));
    expect(results.map((r) => r.status).sort()).toEqual(
      ["applied", "unchanged", "unchanged", "unchanged", "unchanged", "unchanged"].sort(),
    );
    expect(results.map((r) => r.results[0]?.status).sort()).toEqual([
      "created",
      "existing",
      "existing",
      "existing",
      "existing",
      "existing",
    ]);
    const held = results.map((r) => r.results[0]?.id);
    expect(new Set(held).size).toBe(1);
    // Read back: one live task, and it alone holds the key.
    const { conn } = await worker.openSpaceReader(created.folder);
    expect(await conn.get("SELECT count(*) AS n FROM nodes WHERE kind = 'task'")).toEqual({
      n: 1,
    });
    expect(
      await conn.all(
        "SELECT l.owner_id AS task FROM links l JOIN sources s ON s.id = l.target_id " +
          "WHERE s.source_key = 'jira:LUM-212' AND l.removed_at IS NULL",
      ),
    ).toEqual([{ task: held[0] }]);
    await conn.close();
    await writer.close();
  });
});

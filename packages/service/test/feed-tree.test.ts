// What the feed sends of a tree space: each project as a node with its brief, and a refiled task's
// page under its new project. A real service in this process, a real ttasks-local/1 session and
// fixture text.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { CompactNode } from "@ttasks/contracts";
import type { RpcSession } from "@ttasks/bridge/protocol";
import type { WorkerConnection } from "@ttasks/storage";
import { startService, type RunningService } from "../src/hub/service.ts";
import { readBatch, readHead, readSnapshot } from "../src/http/feed.ts";
import { classSession, ownSpace } from "./ops-helpers.ts";
import { removeRuntimeDir, serviceEnv, tempRoot } from "./harness.ts";

let service: RunningService;
let cleanup: () => void;
let user: RpcSession;
let home: string;
let spaces: string;

let n = 0;
const rid = () => `fixture-feed-tree-${String((n += 1)).padStart(6, "0")}`;

beforeAll(async () => {
  const temp = tempRoot("feed-tree");
  cleanup = temp.cleanup;
  home = join(temp.root, "h");
  spaces = join(temp.root, "spaces");
  service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    maintenance: false,
    say: () => undefined,
  });
  user = await classSession(home, service.endpoint.path, "cli-interactive");
}, 120_000);

afterAll(async () => {
  user.close();
  await service.stop();
  removeRuntimeDir(service);
  cleanup();
});

type Rows = readonly Readonly<Record<string, unknown>>[];
const titled = <R extends Readonly<Record<string, unknown>>>(rows: readonly R[], title: string) =>
  rows.find((r) => r["title"] === title);
const idOf = (rows: Rows, title: string) => String(titled(rows, title)?.["id"]);

describe("[A5.tree.http.feed] the feed of a tree space: a project's brief, and a refiled task's page", () => {
  let grove = "";
  let tree: WorkerConnection;
  const on = async (op: string, input: Record<string, unknown>) =>
    (await user.call("op/call", { space: grove, op, input }, { timeoutMs: 30_000 })) as Record<
      string,
      unknown
    >;
  const seen = async () => (await on("space.status", {}))["as_of"] as string;

  beforeAll(async () => {
    const made = await ownSpace(user, {
      name: "Grove",
      path: join(spaces, "grove"),
      ref_prefix: "G",
    });
    grove = made.space.id;
    const served = service.ops.spaces().find((s) => s.id === grove)?.reader;
    if (served === undefined) throw new Error("the tree space is not served");
    tree = served;
    await on("group.manage", { action: "create", path: "Client work/Portal", request_id: rid() });
    await on("group.manage", { action: "create", path: "Garden", request_id: rid() });
    const added = (await on("task.add", {
      tasks: [{ title: "Fixture fix the login", under: "Client work/Portal" }],
      request_id: rid(),
    })) as { tasks: { ref: string }[] };
    await on("page.write", {
      action: "create",
      on: added.tasks[0]?.ref ?? "",
      title: "Fixture login notes",
      brief: "Fixture brief",
      body: "Fixture body.",
      why: "fixture",
      request_id: rid(),
    });
  }, 120_000);

  test("a project's brief: its node row carries it, and the batch that changes it names it with the new row", async () => {
    const garden = idOf((await readSnapshot(tree)).nodes, "Garden");
    expect(titled((await readSnapshot(tree)).nodes, "Garden")).not.toHaveProperty("brief");
    const start = (await readHead(tree)).cursor.seq;
    await on("page.write", {
      action: "set",
      target: garden,
      brief: "Beds, the shed and the hedge",
      base: await seen(),
      request_id: rid(),
    });
    const row = titled((await readSnapshot(tree)).nodes, "Garden");
    expect(row).toMatchObject({ id: garden, brief: "Beds, the shed and the hedge" });
    expect(CompactNode.parse(row)).toEqual(row);
    const { batch } = await readBatch(tree, start);
    const changed = batch.events.flatMap((e) => e.entities.filter((x) => x.type === "node"));
    expect(changed).toEqual([expect.objectContaining({ id: garden, changed: ["brief"], row })]);
  });

  test("a batch: a task filed under another project carries its page's row, under the new project", async () => {
    const start = (await readHead(tree)).cursor.seq;
    const before = await readSnapshot(tree);
    const ref = titled(before.tasks, "Fixture fix the login")?.["ref"] as string;
    expect(titled(before.pages, "Fixture login notes")).toMatchObject({
      under: idOf(before.nodes, "Portal"),
    });
    await on("task.update", {
      task: ref,
      set: { under: "Garden" },
      base: await seen(),
      request_id: rid(),
    });

    const { batch } = await readBatch(tree, start);
    const snapshot = await readSnapshot(tree);
    const garden = idOf(snapshot.nodes, "Garden");
    expect(titled(snapshot.tasks, "Fixture fix the login")).toMatchObject({ parent: garden });
    const page = batch.events
      .flatMap((e) => e.entities)
      .find((x) => x.type === "page" && x.id === idOf(snapshot.pages, "Fixture login notes"));
    expect(page?.row).toMatchObject({ under: garden });
    expect(page?.row).toEqual(titled(snapshot.pages, "Fixture login notes"));
  });
});

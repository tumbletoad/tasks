// A tree space's readable files in the service: open as this machine's, it gets the tree's layout
// in its `view/`, kept by a worker of its own with its record beside the space's settings; a task
// added through the request path shows in it; `ttasks view rebuild` reads every file and puts back
// what a person changed, rescued first. Services run in this process on temporary homes; fixture
// spaces only.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createSpace, newId, type Id } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { startService, type RunningService } from "../src/hub/service.ts";
import { filesRecordOf } from "../src/hub/space-settings.ts";
import {
  registerSpaces,
  removeRuntimeDir,
  serviceEnv,
  stateOf,
  tempRoot,
  waitFor,
} from "./harness.ts";
import { bridge } from "./agents.ts";
import { bridgeContext } from "./mcp-helpers.ts";
import { classSession, errorOf, grantHome } from "./ops-helpers.ts";

const running: RunningService[] = [];
const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const service of running.splice(0)) {
    await service.stop();
    removeRuntimeDir(service);
  }
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A service of a temporary home that serves one tree space, open as this machine's. */
async function treeService(
  label: string,
): Promise<{ service: RunningService; home: string; folder: string }> {
  const { root, cleanup } = tempRoot(label);
  cleanups.push(cleanup);
  const machine = newId("m");
  const home = join(root, "h");
  mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(stateOf(home), "machine.json"),
    JSON.stringify({
      machine_id: machine,
      name: "fixture-machine",
      created_at: "2026-11-13T08:00:00.000Z",
    }),
    { mode: 0o600 },
  );
  mkdirSync(join(root, "spaces"));
  const folder = join(root, "spaces", "tree");
  createSpace(await checkedDriver(), folder, {
    name: "Mira",
    refPrefix: "M",
    machineId: machine,
    ownerLabel: "user",
    tree: true,
  });
  registerSpaces(home, [folder]);
  const service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    say: () => undefined,
  });
  running.push(service);
  await service.spacesSettled;
  return { service, home, folder };
}

describe("[S3.files.service] the service keeps a tree space's readable files, in the tree's layout", () => {
  test("an open tree space gets the tree's files and their record; a new task shows; a rebuild puts back an edit in files, and one that cannot run says so", async () => {
    const { service, home, folder } = await treeService("view-files");

    const view = join(folder, "view");
    await waitFor(
      () => (existsSync(join(view, "README.md")) ? true : undefined),
      30_000,
      "the first pass",
    );
    expect(existsSync(join(view, "_index.md"))).toBe(true);
    // Nothing of today's layout.
    expect(
      readdirSync(view).filter((name) => ["open", "catalog.jsonl", "index.md"].includes(name)),
    ).toEqual([]);
    const manifest = JSON.parse(readFileSync(join(folder, "space.json"), "utf8")) as {
      space_id: Id<"sp">;
    };
    expect(existsSync(filesRecordOf(stateOf(home), manifest.space_id, folder))).toBe(true);

    const s = await classSession(home, service.endpoint.path, "cli-script");
    try {
      await s.call(
        "op/call",
        {
          op: "task.add",
          input: {
            tasks: [{ title: "Added through the service" }],
            request_id: "view-files-000001",
          },
        },
        { timeoutMs: 30_000 },
      );
    } finally {
      s.close();
    }
    const file = await waitFor(
      () => readdirSync(view).find((name) => name.endsWith("-added-through-the-service.md")),
      30_000,
      "the new task's file",
    );
    const abs = join(view, file);
    expect(readFileSync(abs, "utf8")).toContain("# Added through the service");

    chmodSync(abs, 0o600);
    writeFileSync(abs, "A person's edit.\n");
    const user = await classSession(home, service.endpoint.path, "cli-interactive");
    try {
      const result = (await user.call(
        "view/rebuild",
        { space: folder },
        { timeoutMs: 30_000 },
      )) as Record<string, unknown>;
      // Counted in files: every file read, and the one changed written again.
      expect(result).toMatchObject({ rewritten: 1 });
      expect(Number(result["checked"])).toBeGreaterThanOrEqual(3);
    } finally {
      user.close();
    }
    expect(readFileSync(abs, "utf8")).toContain("# Added through the service");
    const rescued = join(folder, "rescued");
    const [box] = readdirSync(rescued);
    expect(readFileSync(join(rescued, box ?? "", file), "utf8")).toBe("A person's edit.\n");

    // A file where the files' folder goes: the rebuild cannot run, and answers as a failure.
    renameSync(view, join(folder, "view-moved-aside"));
    writeFileSync(view, "not a folder");
    const again = await classSession(home, service.endpoint.path, "cli-interactive");
    try {
      const error = await again
        .call("view/rebuild", { space: folder }, { timeoutMs: 30_000 })
        .catch((e: unknown) => e);
      expect(errorOf(error)).toMatchObject({ code: "internal" });
      expect(errorOf(error).message).toContain("could not be checked");
    } finally {
      again.close();
    }
  }, 120_000);
});

describe("[S3.files.named] get_task and Copy's brief name a task's file among the readable files", () => {
  test("the file a task's digest names is the one the service writes, also once the task is finished; Copy's brief names it, and an agent's get_task by the brief's reference; a task in the Trash has none", async () => {
    const { service, home, folder } = await treeService("view-named");
    const user = await classSession(home, service.endpoint.path, "cli-interactive");
    let n = 0;
    const call = async (op: string, input: Record<string, unknown>) =>
      (await user.call(
        "op/call",
        {
          op,
          input:
            op === "task.get"
              ? input
              : { ...input, request_id: `view-named-${String((n += 1)).padStart(6, "0")}` },
        },
        { timeoutMs: 30_000 },
      )) as Record<string, unknown>;
    const digest = async (task: string) =>
      (await call("task.get", { task })) as { as_of: string; task: { file?: string } };
    try {
      const added = (await call("task.add", {
        tasks: [{ title: "Fix the gate", area: "Garden", project: "Fence" }],
      })) as { tasks: { ref: string }[] };
      const ref = added.tasks[0]?.ref ?? "";

      // In its project's folder, under the files' own folder, and written there.
      const open = (await digest(ref)).task.file ?? "";
      expect(open).toBe(join(folder, "view", "garden", "fence", `${ref}-fix-the-gate.md`));
      await waitFor(() => (existsSync(open) ? true : undefined), 30_000, "the task's file");
      expect(readFileSync(open, "utf8")).toContain("# Fix the gate");

      const copied = (await call("launch.open", { task: ref })) as {
        copy: string;
        launch: { reference: string };
      };
      expect(copied.copy.split("\n")).toContain(`File: ${open}`);

      // What an agent reads through its app's bridge, by the task and by the brief's reference.
      const space = (
        JSON.parse(readFileSync(join(folder, "space.json"), "utf8")) as { space_id: string }
      ).space_id;
      const served = { service, home, path: service.endpoint.path };
      await grantHome(home, served.path, { instance: "test-agent", space });
      const agent = await bridge(served, bridgeContext({ space }));
      try {
        for (const input of [{ task: ref }, { launch: copied.launch.reference }]) {
          expect((await agent.call("task.get", input)).split("\n")).toContain(`File: ${open}`);
        }
      } finally {
        await agent.close();
      }

      // Finished, it is named where the files move it.
      const read = await digest(ref);
      await call("task.finish", { task: ref, outcome: "It swings", base: read.as_of });
      const done = (await digest(ref)).task.file ?? "";
      expect(done).toBe(join(folder, "view", "garden", "fence", "_done", `${ref}-fix-the-gate.md`));
      await waitFor(
        () => (existsSync(done) ? true : undefined),
        30_000,
        "the finished task's file",
      );

      const last = await digest(ref);
      await call("task.delete", { tasks: [ref], base: last.as_of });
      expect((await digest(ref)).task.file).toBeUndefined();
    } finally {
      user.close();
    }
  }, 120_000);
});

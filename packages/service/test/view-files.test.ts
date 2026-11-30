// A tree space's readable files in the service: open as this machine's, it gets the tree's layout
// in its `view/`, kept by a worker of its own with its record beside the space's settings; a task
// added through the request path shows in it; `ttasks view rebuild` reads every file and puts back
// what a person changed, rescued first, and gives a renamed project's folder its new name.
// Services run in this process on temporary homes; fixture spaces only.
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
import { classSession, errorOf } from "./ops-helpers.ts";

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
      // No project renamed, and the one file changed written again.
      expect(result).toMatchObject({ renamed: 0, written: 1 });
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
      expect(errorOf(error)).toMatchObject({ code: "space_unavailable" });
      expect(errorOf(error).message).toContain("could not finish");
    } finally {
      again.close();
    }
  }, 120_000);
});

describe("[S3.files.refresh] a refresh through the service gives a renamed project's folder its new name", () => {
  test("a rename moves no folder; view/rebuild renames it with the person's file, as one commit, and a second changes nothing", async () => {
    const { service, home, folder } = await treeService("view-refresh");
    const user = await classSession(home, service.endpoint.path, "cli-interactive");
    const call = async (method: string, params: Record<string, unknown>) =>
      (await user.call(method, params, { timeoutMs: 30_000 })) as Record<string, unknown>;
    /** The space's last commit: the middle of its `as_of`. */
    const lastSeq = async (): Promise<number> =>
      Number(
        String((await call("op/call", { op: "space.status", input: {} }))["as_of"]).split(".")[1],
      );
    try {
      const made = await call("op/call", {
        op: "group.manage",
        input: { action: "create", path: "Paper", request_id: "view-refresh-000001" },
      });
      const view = join(folder, "view");
      await waitFor(
        () => (existsSync(join(view, "paper", "_index.md")) ? true : undefined),
        30_000,
        "the project's folder",
      );
      writeFileSync(join(view, "paper", "notes.txt"), "mine");
      await call("op/call", {
        op: "group.manage",
        input: {
          action: "rename",
          path: "Paper",
          to: "Print",
          base: made["as_of"],
          request_id: "view-refresh-000002",
        },
      });
      await waitFor(
        () =>
          readFileSync(join(view, "paper", "_index.md"), "utf8").includes("Print")
            ? true
            : undefined,
        30_000,
        "the renamed project's index",
      );
      expect(existsSync(join(view, "print"))).toBe(false);

      const before = await lastSeq();
      expect(await call("view/rebuild", { space: folder })).toMatchObject({ renamed: 1 });
      expect(readFileSync(join(view, "print", "notes.txt"), "utf8")).toBe("mine");
      expect(existsSync(join(view, "paper"))).toBe(false);
      expect(await lastSeq()).toBe(before + 1);

      expect(await call("view/rebuild", { space: folder })).toMatchObject({
        renamed: 0,
        written: 0,
      });
      expect(await lastSeq()).toBe(before + 1);

      // A folder of the person's at the next name: the refresh says it is in the way.
      mkdirSync(join(view, "notes"));
      const status = await call("op/call", { op: "space.status", input: {} });
      await call("op/call", {
        op: "group.manage",
        input: {
          action: "rename",
          path: "Print",
          to: "Notes",
          base: status["as_of"],
          request_id: "view-refresh-000003",
        },
      });
      const error = await user
        .call("view/rebuild", { space: folder }, { timeoutMs: 30_000 })
        .catch((e: unknown) => e);
      expect(errorOf(error).message).toContain("view/notes stands where a project's folder");
      expect(readdirSync(join(view, "notes"))).toEqual([]);
      expect(readFileSync(join(view, "print", "notes.txt"), "utf8")).toBe("mine");
    } finally {
      user.close();
    }
  }, 120_000);
});

describe("[S3.files.service] an agent is not pointed at a tree space's readable files", () => {
  test("a task's digest names no file and Copy's brief has no line for one, while the task's file is there", async () => {
    const { service, home, folder } = await treeService("view-unnamed");
    const user = await classSession(home, service.endpoint.path, "cli-interactive");
    const call = async (op: string, input: Record<string, unknown>) =>
      (await user.call("op/call", { op, input }, { timeoutMs: 30_000 })) as Record<string, unknown>;
    try {
      const added = (await call("task.add", {
        tasks: [{ title: "Fix the gate" }],
        request_id: "view-unnamed-000001",
      })) as { tasks: { ref: string }[] };
      const ref = added.tasks[0]?.ref ?? "";
      const view = join(folder, "view");
      // The files' folder is made by the first pass.
      await waitFor(
        () =>
          existsSync(view)
            ? readdirSync(view).find((name) => name.endsWith("-fix-the-gate.md"))
            : undefined,
        30_000,
        "the task's file",
      );
      const digest = (await call("task.get", { task: ref })) as { task: Record<string, unknown> };
      expect(Object.keys(digest.task)).not.toContain("file");
      const copied = (await call("launch.open", {
        task: ref,
        request_id: "view-unnamed-000002",
      })) as { copy: string };
      expect(copied.copy.split("\n").filter((line) => line.startsWith("File:"))).toEqual([]);
    } finally {
      user.close();
    }
  }, 120_000);
});

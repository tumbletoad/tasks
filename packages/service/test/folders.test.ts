// Folders through the request path of a running service, over real ttasks-local/1 sessions: a
// project made for a folder in one change, the folder moved on disk with everything inside it
// following, a folder given another while it is still there, the undo and redo of a move, the
// repository's name in a project's list, an agent's project created by name, and the checks at
// bind: a folder inside TTasks's own data and a folder that is not there; a folder added again for
// a project of its name; and a retry that replays after a rename. The folders are temporary ones of
// this test. Fixture text only.
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { FolderManageResult, TaskAddResult, TaskUpdateResult } from "@ttasks/contracts";
import type { RpcSession } from "@ttasks/bridge/protocol";
import { readSnapshot as readFiles, renderTree } from "@ttasks/projection";
import {
  CheckedDriver,
  DATABASE_FILE,
  DEFAULT_DRIVER,
  loadDriver,
  openSpaceConnection,
} from "@ttasks/storage";
import { startService, type RunningService } from "../src/hub/service.ts";
import { readLaunchTask, readProjectFolderAll } from "../src/ops/read.ts";
import { classSession, errorOf, ownSpace, type CliClass } from "./ops-helpers.ts";
import { removeRuntimeDir, serviceEnv, tempRoot } from "./harness.ts";

let service: RunningService;
let home: string;
let root: string;
let cleanup: () => void;
let space: string;
const sessions: RpcSession[] = [];

const session = async (cls: CliClass, env: Record<string, string> = {}): Promise<RpcSession> => {
  const opened = await classSession(home, service.endpoint.path, cls, env);
  sessions.push(opened);
  return opened;
};

const call = (s: RpcSession, op: string, input: Record<string, unknown>) =>
  s.call("op/call", { op, input }, { timeoutMs: 30_000 });

async function refused(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return errorOf(error);
  }
  throw new Error("expected a refusal");
}

let n = 0;
const rid = () => `fixture-folders-${String((n += 1)).padStart(6, "0")}`;

const asOf = async (s: RpcSession): Promise<string> =>
  ((await call(s, "space.status", {})) as { as_of: string }).as_of;

/** A folder of this test, made with its parents. */
function folder(...parts: string[]): string {
  const path = join(root, "work", ...parts);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

const addProject = async (s: RpcSession, project: string, path: string) =>
  FolderManageResult.parse(
    await call(s, "folder.manage", {
      action: "add_project",
      project,
      folder: path,
      request_id: rid(),
    }),
  );

const setProject = async (s: RpcSession, project: string, path: string) =>
  FolderManageResult.parse(
    await call(s, "folder.manage", {
      action: "set",
      project,
      folder: path,
      base: await asOf(s),
      request_id: rid(),
    }),
  );

/** A folder inside `stored`, an owner's folder as the service stored it, spelled as it stores it. */
const inside = (stored: string | undefined, name: string) =>
  `${stored ?? ""}${stored?.includes("\\") === true ? "\\" : "/"}${name}`;

const projectPaths = async (project: string) =>
  (await readProjectFolderAll(reader(), project)).map((f) => f.stored);

const reader = () => {
  const served = service.ops.spaces().find((s) => s.id === space);
  if (served?.reader === undefined) throw new Error("the space is not served");
  return served.reader;
};

beforeAll(async () => {
  const temp = tempRoot("folders");
  cleanup = temp.cleanup;
  root = temp.root;
  home = join(temp.root, "h");
  service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    maintenance: false,
    say: () => undefined,
  });
  const user = await session("cli-interactive");
  const created = await ownSpace(user, {
    name: "Mira",
    path: join(temp.root, "spaces", "mira"),
    ref_prefix: "M",
  });
  expect(created.space.state).toBe("open");
  space = created.space.id;
}, 120_000);

afterAll(async () => {
  for (const s of sessions) s.close();
  await service.stop();
  removeRuntimeDir(service);
  cleanup();
}, 60_000);

describe("[A1.3.15.folders.request-path] folders through the request path of a running service", () => {
  test("a folder moved to a name stored decomposed keeps that name byte for byte, for its project, the task inside it, and the readable files", async () => {
    const user = await session("cli-interactive");
    const shed = folder("shed");
    const paint = folder("shed", "paint");
    const project = (await addProject(user, "Shed", shed)).owner.id;
    const [task] = TaskAddResult.parse(
      await call(user, "task.add", { tasks: [{ title: "Paint the shed" }], request_id: rid() }),
    ).tasks;
    const own = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "set",
        task: task?.ref ?? "",
        folder: paint,
        request_id: rid(),
      }),
    );
    // "Café" with its accent stored as its own code point, as some disks keep a name.
    const cafe = join(root, "work", "Cafe\u0301");
    expect(cafe).not.toBe(cafe.normalize("NFC"));
    renameSync(shed, cafe);
    const changed = await setProject(user, "Shed", cafe);
    expect(changed).toMatchObject({ result: "set", moved: 1 });
    // Stored as the service stores a folder (under ~ here), the name's bytes as they are on disk.
    const stored = changed.folder ?? "";
    expect(stored.endsWith(`${sep}Café`)).toBe(true);
    const inner = inside(stored, "paint");
    expect(existsSync(join(cafe, "paint"))).toBe(true);
    expect(await projectPaths(project)).toEqual([stored]);
    const after = (await readLaunchTask(reader(), own.owner.id, service.ops.machine.id)).folder;
    expect(after.kind === "task" && after.path).toBe(inner);
    // The readable files name the task's folder as stored, and no composed form of it.
    const served = service.ops.spaces().find((s) => s.id === space);
    const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
    const conn = openSpaceConnection(checked, join(served?.folder ?? "", DATABASE_FILE), "reader");
    try {
      const files = [...renderTree(readFiles(conn, service.ops.machine.id), "UTC").values()];
      const folders = files.flatMap((text) => {
        const value = /^folder: (.+)$/mu.exec(text)?.[1];
        if (value === undefined) return [];
        return [value.startsWith('"') ? (JSON.parse(value) as string) : value];
      });
      expect(folders).toContain(inner);
      expect(folders).not.toContain(inner.normalize("NFC"));
    } finally {
      conn.close();
    }
  });

  test("a project made for a folder, and the folder moved with a task's and another project's inside it", async () => {
    const user = await session("cli-interactive");
    const portal = folder("portal");
    const web = folder("portal", "web");
    const api = folder("portal", "api");
    const moved = join(root, "work", "portal2");
    const added = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "add_project",
        project: "Portal",
        under: "Client work",
        folder: portal,
        request_id: rid(),
      }),
    );
    expect(added).toMatchObject({
      result: "created",
      owner: { kind: "project", path: "Client work/Portal" },
    });
    expect(added.folder?.endsWith(`${sep}portal`)).toBe(true);
    const project = added.owner.id;
    // The project and its folder are one change.
    const [task] = TaskAddResult.parse(
      await call(user, "task.add", {
        tasks: [{ title: "Fix the header", under: "Client work/Portal" }],
        request_id: rid(),
      }),
    ).tasks;
    const ref = task?.ref ?? "";
    const own = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "set",
        task: ref,
        folder: web,
        request_id: rid(),
      }),
    );
    expect(own).toMatchObject({ result: "set", owner: { kind: "task", ref } });
    const taskId = own.owner.id;
    const machine = service.ops.machine.id;
    expect((await readLaunchTask(reader(), taskId, machine)).folder).toMatchObject({
      kind: "task",
      path: own.folder,
    });

    // A project of its own inside the portal's folder, named after its folder.
    const inner = FolderManageResult.parse(
      await call(user, "folder.manage", { action: "add_project", folder: api, request_id: rid() }),
    );
    expect(inner).toMatchObject({ result: "created", owner: { path: "api" } });

    // The person moves the folder, then tells TTasks: everything inside it moves along.
    renameSync(portal, moved);
    const changed = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "set",
        project: "Client work/Portal",
        folder: moved,
        base: await asOf(user),
        request_id: rid(),
      }),
    );
    const s = changed.folder?.includes("\\") === true ? "\\" : "/";
    expect(changed).toMatchObject({ result: "set", moved: 2 });
    expect(new Set(changed.followed?.map((f) => JSON.stringify(f)))).toEqual(
      new Set([
        JSON.stringify({ kind: "task", ref, folder: `${changed.folder ?? ""}${s}web` }),
        JSON.stringify({ kind: "project", name: "api", folder: `${changed.folder ?? ""}${s}api` }),
      ]),
    );
    const after = (await readLaunchTask(reader(), taskId, machine)).folder;
    expect(after.kind === "task" && after.path).toBe(`${changed.folder ?? ""}${s}web`);
    expect((await readProjectFolderAll(reader(), inner.owner.id)).map((f) => f.stored)).toEqual([
      `${changed.folder ?? ""}${s}api`,
    ]);
    expect((await readProjectFolderAll(reader(), project)).map((f) => f.stored)).toEqual([
      changed.folder,
    ]);

    // Adding the folder again for a project of that name under that project answers that project.
    const again = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "add_project",
        project: "portal",
        under: "Client work",
        folder: moved,
        request_id: rid(),
      }),
    );
    expect(again).toMatchObject({
      result: "exists",
      owner: { id: project, path: "Client work/Portal" },
    });
    // A project's folder is cleared on this machine; the task keeps its own.
    expect(
      FolderManageResult.parse(
        await call(user, "folder.manage", {
          action: "clear",
          project: project,
          base: await asOf(user),
          request_id: rid(),
        }),
      ),
    ).toMatchObject({ result: "cleared" });
    expect((await readLaunchTask(reader(), taskId, machine)).folder).toMatchObject({
      kind: "task",
    });
  });

  test("a folder given another while it is still there leaves the folders inside it where they are, and says which", async () => {
    const user = await session("cli-interactive");
    const wrong = folder("wrong");
    const right = folder("right");
    const made = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "add_project",
        project: "Repointed",
        folder: wrong,
        request_id: rid(),
      }),
    );
    const [task] = TaskAddResult.parse(
      await call(user, "task.add", {
        tasks: [{ title: "Inside the first folder", folder: folder("wrong", "inner") }],
        request_id: rid(),
      }),
    ).tasks;
    const changed = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "set",
        project: made.owner.id,
        folder: right,
        base: await asOf(user),
        request_id: rid(),
      }),
    );
    const s = made.folder?.includes("\\") === true ? "\\" : "/";
    expect(changed).toMatchObject({
      result: "set",
      stayed: 1,
      kept: [{ kind: "task", ref: task?.ref, folder: `${made.folder ?? ""}${s}inner` }],
    });
    expect(changed.moved).toBeUndefined();
  });

  test("a folder given another while the old one cannot be seen leaves the folders inside it where they are, and says why", async () => {
    const user = await session("cli-interactive");
    const drive = folder("drive");
    const made = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "add_project",
        project: "On a drive",
        folder: drive,
        request_id: rid(),
      }),
    );
    const [task] = TaskAddResult.parse(
      await call(user, "task.add", {
        tasks: [{ title: "Inside the drive's folder", folder: folder("drive", "inner") }],
        request_id: rid(),
      }),
    ).tasks;
    const inner = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "add_project",
        folder: folder("drive", "sub"),
        request_id: rid(),
      }),
    );
    const s = made.folder?.includes("\\") === true ? "\\" : "/";
    const before = {
      task: (await readLaunchTask(reader(), task?.id ?? "", service.ops.machine.id)).folder,
      project: (await readProjectFolderAll(reader(), inner.owner.id)).map((f) => f.stored),
    };
    // The drive is unplugged: its folder is no longer seen, and the person points the project at
    // an unrelated folder in the meantime.
    const away = join(root, "away");
    renameSync(drive, away);
    const changed = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "set",
        project: made.owner.id,
        folder: folder("unrelated"),
        base: await asOf(user),
        request_id: rid(),
      }),
    );
    expect(changed).toMatchObject({
      result: "set",
      stayed: 2,
      stayed_because: "old_folder_unseen",
    });
    expect(changed.moved).toBeUndefined();
    expect(new Set(changed.kept?.map((f) => f.folder))).toEqual(
      new Set([`${made.folder ?? ""}${s}inner`, `${made.folder ?? ""}${s}sub`]),
    );
    // The drive comes back: the folders inside it are still the task's and the project's.
    renameSync(away, drive);
    expect((await readLaunchTask(reader(), task?.id ?? "", service.ops.machine.id)).folder).toEqual(
      before.task,
    );
    expect((await readProjectFolderAll(reader(), inner.owner.id)).map((f) => f.stored)).toEqual(
      before.project,
    );
  });

  test("a project given back its earlier folder while the later one cannot be seen moves nothing: the marker it left there is no sign of a move", async () => {
    const user = await session("cli-interactive");
    const earlier = folder("earlier");
    const made = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "add_project",
        project: "Given back",
        folder: earlier,
        request_id: rid(),
      }),
    );
    const later = folder("later");
    await call(user, "folder.manage", {
      action: "set",
      project: made.owner.id,
      folder: later,
      base: await asOf(user),
      request_id: rid(),
    });
    await call(user, "task.add", {
      tasks: [{ title: "Inside the later folder", folder: folder("later", "inner") }],
      request_id: rid(),
    });
    const away = join(root, "later-away");
    renameSync(later, away);
    const changed = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "set",
        project: made.owner.id,
        folder: earlier,
        base: await asOf(user),
        request_id: rid(),
      }),
    );
    renameSync(away, later);
    expect(changed).toMatchObject({
      result: "set",
      stayed: 1,
      stayed_because: "old_folder_unseen",
    });
  });

  test("a folder copied to another drive with its marker, the old one removed, takes the folders inside it along", async () => {
    const user = await session("cli-interactive");
    const old = folder("copied");
    const made = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "add_project",
        project: "Copied across",
        folder: old,
        request_id: rid(),
      }),
    );
    const [task] = TaskAddResult.parse(
      await call(user, "task.add", {
        tasks: [{ title: "Inside the copied folder", folder: folder("copied", "inner") }],
        request_id: rid(),
      }),
    ).tasks;
    // A copy is a folder of its own: only the marker it carries says it is the project's folder.
    const copy = join(root, "work", "copied-on-the-other-drive");
    cpSync(old, copy, { recursive: true });
    rmSync(old, { recursive: true });
    const changed = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "set",
        project: made.owner.id,
        folder: copy,
        base: await asOf(user),
        request_id: rid(),
      }),
    );
    const s = changed.folder?.includes("\\") === true ? "\\" : "/";
    expect(changed).toMatchObject({
      result: "set",
      moved: 1,
      followed: [{ kind: "task", ref: task?.ref, folder: `${changed.folder ?? ""}${s}inner` }],
    });
  });

  test("a backup of a project's earlier folder, put at a new path while its folder is away, points no folder inside at a place that is not there", async () => {
    const user = await session("cli-interactive");
    const first = folder("first");
    const made = await addProject(user, "Backed up", first);
    const backup = join(root, "backups", "first");
    cpSync(first, backup, { recursive: true });
    const second = folder("second");
    await setProject(user, made.owner.id, second);
    const [task] = TaskAddResult.parse(
      await call(user, "task.add", {
        tasks: [{ title: "Inside the second folder", folder: folder("second", "inner") }],
        request_id: rid(),
      }),
    ).tasks;
    const inner = await addProject(user, "Nested in the second", folder("second", "sub"));
    const before = {
      task: (await readLaunchTask(reader(), task?.id ?? "", service.ops.machine.id)).folder,
      project: await projectPaths(inner.owner.id),
    };
    // The second folder's drive is away; the backup of the first is put back at a new path.
    const away = join(root, "second-away");
    renameSync(second, away);
    const restored = join(root, "work", "restored");
    cpSync(backup, restored, { recursive: true });
    const changed = await setProject(user, made.owner.id, restored);
    renameSync(away, second);
    expect(changed).toMatchObject({
      result: "set",
      stayed: 2,
      stayed_because: "not_in_new_folder",
    });
    expect(changed.moved).toBeUndefined();
    expect((await readLaunchTask(reader(), task?.id ?? "", service.ops.machine.id)).folder).toEqual(
      before.task,
    );
    expect(await projectPaths(inner.owner.id)).toEqual(before.project);
  });

  test("a folder moved to another drive and back to the path it once had takes the folders inside it along both times", async () => {
    const user = await session("cli-interactive");
    const original = folder("round-trip");
    const made = await addProject(user, "Round trip", original);
    const inner = await addProject(user, "Nested in the round trip", folder("round-trip", "sub"));
    const other = join(root, "other-drive", "round-trip");
    cpSync(original, other, { recursive: true });
    rmSync(original, { recursive: true });
    const there = await setProject(user, made.owner.id, other);
    expect(there).toMatchObject({ result: "set", moved: 1 });
    expect(await projectPaths(inner.owner.id)).toEqual([inside(there.folder, "sub")]);
    cpSync(other, original, { recursive: true });
    rmSync(other, { recursive: true });
    const back = await setProject(user, made.owner.id, original);
    expect(back).toMatchObject({ result: "set", moved: 1 });
    expect(back.stayed).toBeUndefined();
    expect(await projectPaths(inner.owner.id)).toEqual([inside(made.folder, "sub")]);
  });

  test("a copy that holds some of the folders inside takes those along, and leaves and names the others", async () => {
    const user = await session("cli-interactive");
    const old = folder("partial");
    const made = await addProject(user, "Partly copied", old);
    const kept = await addProject(user, "Not in the copy", folder("partial", "left"));
    const taken = await addProject(user, "In the copy", folder("partial", "taken"));
    const copy = join(root, "work", "partial-copy");
    cpSync(old, copy, { recursive: true });
    rmSync(join(copy, "left"), { recursive: true });
    rmSync(old, { recursive: true });
    const changed = await setProject(user, made.owner.id, copy);
    expect(changed).toMatchObject({
      result: "set",
      moved: 1,
      followed: [{ kind: "project", name: "In the copy", folder: inside(changed.folder, "taken") }],
      stayed: 1,
      stayed_because: "not_in_new_folder",
      kept: [{ kind: "project", name: "Not in the copy", folder: inside(made.folder, "left") }],
    });
    expect(await projectPaths(taken.owner.id)).toEqual([inside(changed.folder, "taken")]);
    expect(await projectPaths(kept.owner.id)).toEqual([inside(made.folder, "left")]);
  });

  test("update_task says why the folders inside a task's old folder stayed", async () => {
    const user = await session("cli-interactive");
    const [outer, inner] = TaskAddResult.parse(
      await call(user, "task.add", {
        tasks: [
          { title: "Outer task", folder: folder("task-old") },
          { title: "Inner task", folder: folder("task-old", "inner") },
        ],
        request_id: rid(),
      }),
    ).tasks;
    const updated = TaskUpdateResult.parse(
      await call(user, "task.update", {
        task: outer?.ref ?? "",
        set: { folder: folder("task-new") },
        base: await asOf(user),
        request_id: rid(),
      }),
    );
    expect(updated).toMatchObject({
      stayed: 1,
      stayed_because: "old_folder_there",
      kept: [{ kind: "task", ref: inner?.ref }],
    });
  });

  test("a project's list names the repository in its folder, never its address", async () => {
    const user = await session("cli-interactive");
    const checkout = folder("checkout");
    mkdirSync(join(checkout, ".git"), { mode: 0o700 });
    writeFileSync(
      join(checkout, ".git", "config"),
      '[remote "origin"]\n\turl = https://mira:fixture-token@git.example.com/mira/portal-web.git\n',
      { mode: 0o600 },
    );
    await call(user, "folder.manage", {
      action: "add_project",
      project: "Checked out",
      folder: checkout,
      request_id: rid(),
    });
    const listed = await call(user, "group.manage", { action: "list" });
    expect(JSON.stringify(listed)).not.toContain("fixture-token");
    expect(JSON.stringify(listed)).not.toContain("git.example.com");
    const projects = (listed as { projects: { path: string; repo?: string }[] }).projects;
    expect(projects.find((p) => p.path === "Checked out")).toMatchObject({ repo: "portal-web" });
  });

  test("a folder inside TTasks's own data, one that is not there, and a file are refused, and nothing is written", async () => {
    const user = await session("cli-interactive");
    const before = await asOf(user);
    const at = (path: string) =>
      refused(
        call(user, "folder.manage", {
          action: "add_project",
          project: "Not here",
          folder: path,
          request_id: rid(),
        }),
      );
    // The TTasks home of this service, a folder inside it, and the space's own folder.
    expect(await at(home)).toMatchObject({
      code: "invalid_input",
      data: { reason: "folder_reserved" },
    });
    expect(await at(join(home, "state"))).toMatchObject({ data: { reason: "folder_reserved" } });
    expect(await at(join(root, "spaces", "mira"))).toMatchObject({
      data: { reason: "folder_reserved" },
    });
    expect(await at(join(root, "work", "nowhere"))).toMatchObject({
      data: { reason: "folder_missing" },
    });
    const file = join(folder("files"), "notes.txt");
    writeFileSync(file, "fixture", { mode: 0o600 });
    expect(await at(file)).toMatchObject({ data: { reason: "not_a_directory" } });
    expect(await at("relative/folder")).toMatchObject({ data: { reason: "not_absolute" } });
    expect(await asOf(user)).toBe(before);
  });

  test("a retry of a folder set after the project was renamed says what it did and names the project as it is now", async () => {
    const user = await session("cli-interactive");
    const made = FolderManageResult.parse(
      await call(user, "folder.manage", {
        action: "add_project",
        project: "Old name",
        under: "Client work",
        folder: folder("replayed"),
        request_id: rid(),
      }),
    );
    const input = {
      action: "set",
      project: "Client work/Old name",
      folder: folder("replayed2"),
      base: await asOf(user),
      request_id: rid(),
    };
    const first = FolderManageResult.parse(await call(user, "folder.manage", input));
    expect(first).toMatchObject({ result: "set", owner: { id: made.owner.id } });
    await call(user, "group.manage", {
      action: "rename",
      path: "Client work/Old name",
      to: "Renamed",
      base: await asOf(user),
      request_id: rid(),
    });
    // The retry is told what the write did, dated by its commit, and names the project as it is
    // now.
    const retry = FolderManageResult.parse(await call(user, "folder.manage", input));
    expect(retry).toEqual({
      ...first,
      owner: { ...first.owner, path: "Client work/Renamed", name: "Renamed" },
      replayed: true,
    });
  });

  test("an agent files a task into a project it names first, which is created with it", async () => {
    const agent = await session("cli-agent", { TTASKS_SPACE: space });
    // A path's last level is made: a new branch goes top down, an earlier draft's level first.
    const added = TaskAddResult.parse(
      await call(agent, "task.add", {
        tasks: [
          { title: "Plan the releases", under: "Releases" },
          { title: "Draft the release notes", under: "Releases/Spring release" },
        ],
        request_id: rid(),
      }),
    );
    expect(added.tasks.map((t) => t.result)).toEqual(["created", "created"]);
    const user = await session("cli-interactive");
    const listed = (await call(user, "group.manage", { action: "list" })) as {
      projects: { path: string; active: number }[];
    };
    expect(listed.projects.filter((p) => p.path.startsWith("Releases/"))).toEqual([
      expect.objectContaining({ path: "Releases/Spring release", active: 1 }),
    ]);
  });

  test("a new project named by several drafts, or by calls at once, is made once", async () => {
    const agent = await session("cli-agent", { TTASKS_SPACE: space });
    await call(agent, "task.add", {
      tasks: [
        { title: "Plan the season", under: "Launches" },
        { title: "Plan the launch", under: "Launches/Autumn launch" },
        { title: "Book the venue", under: "Autumn launch" },
      ],
      request_id: rid(),
    });
    // Two calls at once, as an agent's parallel tool calls are.
    await Promise.all(
      ["Write the invite", "Order the banners"].map((title) =>
        call(agent, "task.add", {
          tasks: [{ title, under: "Launches/Winter launch" }],
          request_id: rid(),
        }),
      ),
    );
    const user = await session("cli-interactive");
    const listed = (await call(user, "group.manage", { action: "list" })) as {
      projects: { path: string; active: number }[];
    };
    expect(listed.projects.filter((p) => p.path === "Launches")).toHaveLength(1);
    expect(listed.projects.filter((p) => p.path.startsWith("Launches/"))).toEqual([
      expect.objectContaining({ path: "Launches/Autumn launch", active: 2 }),
      expect.objectContaining({ path: "Launches/Winter launch", active: 2 }),
    ]);
  });
});

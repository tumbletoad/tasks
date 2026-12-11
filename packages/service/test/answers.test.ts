// What an agent is told about its write is what happened: a retry with the same request ID gets
// what the write did, also for a write that changed nothing, with names as they are now; an import makes projects only
// for the drafts it adds; a task's history holds that task's changes, every one of them; a source's
// date is a real date, and the answer shows what was stored. A service in this process, fixture
// text and temporary folders only.
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PRODUCT_NAME } from "@ttasks/brand";
import { AppError, findEntry, parseInput, type ErrorBody } from "@ttasks/contracts";
import { newId, type Id, type Receipt, type WriteRequest, type WriteResult } from "@ttasks/storage";
import { toolCaller } from "../src/mcp/index.ts";
import { renderError } from "../src/mcp/render.ts";
import { appliedEarlier } from "../src/ops/errors.ts";
import { storedForm } from "../src/ops/folders.ts";
import { opCall, principalOf, type Binding, type Caller, type OpsHost } from "../src/ops/index.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";

type Json = Record<string, unknown>;
let w: ContractWorld & { root: string };
const LONG = 180_000;

beforeAll(async () => {
  w = await contractWorld("answers");
}, LONG);
afterAll(async () => {
  await w.close();
}, LONG);

/** An agent's shell, and the person at a terminal, whose changes Undo takes back. */
const AGENT: Caller = { class: "cli-script", env: {} };
const USER: Caller = { class: "cli-interactive", env: {} };

async function call(op: string, input: Json, caller: Caller = AGENT): Promise<Json> {
  return (await opCall(w.service.ops, caller, { op, input })) as Json;
}
async function refusal(op: string, input: Json, caller: Caller = AGENT): Promise<ErrorBody> {
  const error = await call(op, input, caller).then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!(error instanceof AppError)) throw new Error(`${op} was not refused`);
  return error.toBody();
}
/** What an agent reads back from a tool. */
async function tool(name: string, args: Json, ops: OpsHost = w.service.ops): Promise<string> {
  const binding: Binding = { kind: "none", space: w.space };
  const result = await toolCaller({
    ops,
    context: { space: null },
    conn: 1,
    binding,
  })(name, args);
  return result.content[0].text;
}

let n = 0;
const rid = () => `fixture-answers-${String((n += 1)).padStart(6, "0")}`;
const asOf = async () => (await call("space.status", {}))["as_of"] as string;

/** A folder of this test, made with its parents. */
function folder(...parts: string[]): string {
  const path = join(w.root, "work", "answers", ...parts);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

/** Every project's path in the space. */
async function groupPaths(): Promise<string[]> {
  const listed = (await call("group.manage", { action: "list" })) as {
    projects: { path: string }[];
  };
  return listed.projects.map((p) => p.path);
}

/** The writer, and `caller`'s actor as the writer knows it in its writer scope. */
async function writerAs(caller: Caller) {
  const writer = w.service.ops.spaces().find((s) => s.id === w.space)?.writer;
  if (writer === undefined) throw new Error("the world's space has no writer");
  const principal = principalOf(caller.class, w.service.ops.machine.id);
  const actor: WriteRequest["actor"] = {
    scope_id: principal.scope,
    principal_id: await writer.actor(principal.actorKind, principal.label),
    actor_kind: principal.actorKind,
    machine_id: w.service.ops.machine.id as Id<"m">,
    origin: principal.origin,
  };
  return { writer, actor };
}

/** One of the tree's own commands as a request sends it. */
interface Command {
  command: string;
  input: Json;
}

/** What a request sends the writer: one of the tree's commands, or several run in order. */
type Sent = Command | { commands: Command[] };

/** One new task as the tree's block of drafts. */
const drafted = (draft: Json): Command => ({
  command: "tasks.draft",
  input: { groups: [], drafts: [{ draft, sources: [] }], folders: [] },
});

/**
 * A request as another build decided it: the intent and the tree's commands it sent the writer,
 * and the record it kept for the answer, if any.
 */
async function decidedBefore(
  caller: Caller,
  request: { entry: string; input: Json; sent: Sent; record?: Json },
): Promise<string> {
  const { writer, actor } = await writerAs(caller);
  const id = rid();
  const { sent } = request;
  const history = "command" in sent && (sent.command === "undo" || sent.command === "redo");
  const result = await writer.submit({
    space_id: w.space,
    request_id: id,
    actor,
    ...(history ? {} : { base: await asOf() }),
    intent: { entry: request.entry, input: { ...request.input, request_id: id } },
    ...(request.record === undefined ? {} : { answer: request.record }),
    ...sent,
  });
  expect(result.status, request.entry).toBe("applied");
  return id;
}

describe("[A3.answers.replay] a retry gets what the write did", () => {
  test("a create of a group that exists, sent again after Undo archived the group, still changes nothing", async () => {
    const made = await call(
      "group.manage",
      { action: "create", path: "Shed", request_id: rid() },
      USER,
    );
    expect(made).toMatchObject({ result: "created", project: { path: "Shed" } });
    const again = { action: "create", path: "Shed", request_id: rid() };
    const first = await call("group.manage", again);
    expect(first).toMatchObject({ result: "no_change", project: { path: "Shed" } });
    await call("history.undo", { request_id: rid() }, USER);
    expect(await groupPaths()).not.toContain("Shed");
    // The answer was lost on the way, so the agent sends the same request again: it replays, and
    // names the group, archived now, as it is.
    const retry = await call("group.manage", again);
    const project = first["project"] as Json;
    expect(retry).toMatchObject({
      result: "no_change",
      replayed: true,
      project: { id: project["id"], path: "Shed" },
    });
    expect(await groupPaths()).not.toContain("Shed");
  });

  test("a project made for a folder another project has, sent again, makes no second one and names the other as before", async () => {
    const at = folder("held");
    const holder = await call(
      "folder.manage",
      { action: "add_project", project: "Holder", folder: at, request_id: rid() },
      USER,
    );
    const again = { action: "add_project", project: "Second", folder: at, request_id: rid() };
    const first = await call("folder.manage", again, USER);
    expect(first).toMatchObject({
      result: "created",
      owner: { kind: "project", path: "Second" },
      also: [{ id: (holder["owner"] as Json)["id"], name: "Holder" }],
    });
    const retry = await call("folder.manage", again, USER);
    expect(retry).toEqual({ ...first, replayed: true });
  });

  test("a folder change sent again names the folders that moved along with it, as the first answer did", async () => {
    const old = folder("before");
    const made = await call(
      "folder.manage",
      { action: "add_project", project: "Moving", folder: old, request_id: rid() },
      USER,
    );
    const owner = made["owner"] as { id: string };
    const markers = w.service.ops.markers;
    // A marker that a loaded disk did not take in time is taken at the next look.
    while (
      markers !== undefined &&
      !(await markers.mark(
        { space: w.space, kind: "project", id: owner.id },
        String(made["folder"]),
      ))
    );
    const added = await call(
      "task.add",
      {
        tasks: [{ title: "Inside the moving folder", folder: folder("before", "inner") }],
        request_id: rid(),
      },
      USER,
    );
    const ref = (added["tasks"] as Json[])[0]?.["ref"];
    renameSync(old, join(w.root, "work", "answers", "after"));
    const set = {
      action: "set",
      project: owner.id,
      folder: join(w.root, "work", "answers", "after"),
      base: await asOf(),
      request_id: rid(),
    };
    const first = await call("folder.manage", set, USER);
    expect(first).toMatchObject({ result: "set", moved: 1, followed: [{ kind: "task", ref }] });
    const retry = await call("folder.manage", set, USER);
    expect(retry).toEqual({ ...first, replayed: true });
  });

  test("a task's folder change names the project folder that moved along, as data, and so does its retry", async () => {
    const own = folder("task-own");
    const added = await call(
      "task.add",
      { tasks: [{ title: "A task with its own folder", folder: own }], request_id: rid() },
      USER,
    );
    const task = (added["tasks"] as Json[])[0] as { ref: string };
    await call(
      "folder.manage",
      {
        action: "add_project",
        project: "Nested inside",
        folder: folder("task-own", "nested"),
        request_id: rid(),
      },
      USER,
    );
    const markers = w.service.ops.markers;
    const read = await call("task.get", { task: task.ref }, USER);
    const digest = read["task"] as { id: string; folder: { path: string } };
    while (
      markers !== undefined &&
      !(await markers.mark({ space: w.space, kind: "task", id: digest.id }, digest.folder.path))
    );
    const moved = join(w.root, "work", "answers", "task-moved");
    renameSync(own, moved);
    const update = {
      task: task.ref,
      set: { folder: moved },
      base: await asOf(),
      request_id: rid(),
    };
    const first = await call("task.update", update, USER);
    expect(first).toMatchObject({
      result: "updated",
      fields: ["folder"],
      moved: 1,
      followed: [{ kind: "project", name: "Nested inside" }],
    });
    const retry = await call("task.update", update, USER);
    expect(retry).toEqual({ ...first, replayed: true });
  });
});

describe("[A3.answers.replay-meanwhile] a retry repeats what the write did, and names as of now", () => {
  const groupId = (answer: Json) => String((answer["project"] as Json)["id"]);
  /** Where an answer's project is: its path in the list the answer carries. */
  const pathOf = (answer: Json) =>
    (answer["projects"] as { id: string; path: string }[]).find((p) => p.id === groupId(answer))
      ?.path;
  const ticket = (key: string) => ({ key, kind: "ticket", title: "Fixture ticket" });

  test("a project's creation, sent again after the project moved, says it was created and where it is now", async () => {
    const create = { action: "create", path: "Farm/Barn", request_id: rid() };
    const first = await call("group.manage", create, USER);
    expect(first).toMatchObject({ result: "created", project: { path: "Farm/Barn" } });
    expect(pathOf(first)).toBe("Farm/Barn");
    await call("group.manage", { action: "create", path: "Coast", request_id: rid() }, USER);
    await call(
      "group.manage",
      { action: "move", path: groupId(first), to: "Coast", base: await asOf(), request_id: rid() },
      USER,
    );
    const retry = await call("group.manage", create, USER);
    expect(retry).toMatchObject({
      result: "created",
      replayed: true,
      project: { id: groupId(first), path: "Coast/Barn" },
    });
    expect(pathOf(retry)).toBe("Coast/Barn");
    // Dated by the write, which a base taken from it covers, never by the move after it.
    expect(retry["as_of"]).toBe(first["as_of"]);
    expect(retry["as_of"]).not.toBe(await asOf());
  });

  test("a folder change, sent again after its project was renamed, names the project as it is now", async () => {
    const made = await call(
      "folder.manage",
      { action: "add_project", project: "Kiln", folder: folder("kiln"), request_id: rid() },
      USER,
    );
    const project = String((made["owner"] as Json)["id"]);
    const set = {
      action: "set",
      project: "Kiln",
      folder: folder("kiln-next"),
      base: await asOf(),
      request_id: rid(),
    };
    const first = await call("folder.manage", set, USER);
    expect(first).toMatchObject({ result: "set", owner: { id: project, path: "Kiln" } });
    await call(
      "group.manage",
      {
        action: "rename",
        path: project,
        to: "Kiln renamed",
        base: await asOf(),
        request_id: rid(),
      },
      USER,
    );
    expect(await call("folder.manage", set, USER)).toEqual({
      ...first,
      owner: { ...(first["owner"] as Json), path: "Kiln renamed", name: "Kiln renamed" },
      replayed: true,
    });
  });

  test("an import that found its task by key, sent again after the task was renamed, finds the same task and names it as it is now", async () => {
    await call("task.add", {
      tasks: [{ title: "Keyed before", sources: [ticket("fixture:meanwhile-1")] }],
      request_id: rid(),
    });
    const again = {
      tasks: [{ title: "Keyed again", sources: [ticket("fixture:meanwhile-1")] }],
      request_id: rid(),
    };
    const first = await call("task.add", again);
    const found = (first["tasks"] as Json[])[0] as { result: string; ref: string; title: string };
    expect(found).toMatchObject({ result: "exists", title: "Keyed before" });
    await call("task.update", {
      task: found.ref,
      set: { title: "Keyed and renamed" },
      base: await asOf(),
      request_id: rid(),
    });
    expect(await call("task.add", again)).toEqual({
      ...first,
      tasks: [{ ...found, title: "Keyed and renamed" }],
      replayed: true,
    });
  });

  test("a follow-up that found its task by key, sent again after the task was renamed, names it as it is now", async () => {
    await call("task.add", {
      tasks: [{ title: "Keyed follow-up", sources: [ticket("fixture:meanwhile-2")] }],
      request_id: rid(),
    });
    const added = await call("task.add", {
      tasks: [{ title: "Finished here" }],
      request_id: rid(),
    });
    const done = (added["tasks"] as { ref: string }[])[0]?.ref ?? "";
    const finish = {
      task: done,
      outcome: "Fixture outcome.",
      follow_ups: [{ title: "Follow it up", sources: [ticket("fixture:meanwhile-2")] }],
      base: await asOf(),
      request_id: rid(),
    };
    const first = await call("task.finish", finish);
    const follow = (first["follow_ups"] as Json[])[0] as { result: string; ref: string };
    expect(follow).toMatchObject({ result: "exists", title: "Keyed follow-up" });
    await call("task.update", {
      task: follow.ref,
      set: { title: "Followed and renamed" },
      base: await asOf(),
      request_id: rid(),
    });
    expect(await call("task.finish", finish)).toEqual({
      ...first,
      follow_ups: [{ ...follow, title: "Followed and renamed" }],
      replayed: true,
    });
  });

  test("a preference set, sent again after another value was set, says the change it made and the value now", async () => {
    const key = "tasks.dedupe_window_days";
    const set = (value: number) => ({
      action: "set",
      set: [{ key, value }],
      request_id: rid(),
    });
    const fourteen = set(14);
    const first = await call("prefs.manage", { ...fourteen, base: await asOf() }, USER);
    expect(first).toMatchObject({
      result: "updated",
      changed: [{ key, to: 14 }],
      prefs: [{ key, value: 14 }],
    });
    await call("prefs.manage", { ...set(30), base: await asOf() }, USER);
    const retry = await call("prefs.manage", { ...fourteen, base: await asOf() }, USER);
    expect(retry).toMatchObject({
      result: "updated",
      changed: first["changed"],
      prefs: [{ key, value: 30 }],
      as_of: first["as_of"],
      replayed: true,
    });
  });

  test("a level change recorded by a build that recorded levels as names, sent again, says that change and the levels now", async () => {
    const key = "tasks.effort_scale";
    const get = async () =>
      ((await call("prefs.manage", { action: "get", keys: [key] }, USER))["prefs"] as Json[])[0];
    const held = (await get())?.["value"] as Json[];
    const turned = [...held].reverse();
    const names = (levels: Json[]) => levels.map((level) => String(level["key"]));
    const entry = findEntry("prefs.manage");
    if (entry === undefined) throw new Error("prefs.manage is no entry");
    const input = { action: "set", set: [{ key, value: names(turned) }], base: await asOf() };
    const parsed = parseInput(entry, "agent", { ...input, request_id: "fixture-answers-parse" });
    if (!parsed.success) throw new Error("the set does not parse");
    // That build kept this build's record version, with a level list as its names.
    const changed = [{ key, from: names(held), to: names(turned) }];
    const id = await decidedBefore(USER, {
      entry: "prefs.manage",
      input: parsed.data,
      sent: { command: "pref.set", input: { key, value: turned } },
      record: { version: 1, entry: "prefs.manage", changed },
    });
    expect(await call("prefs.manage", { ...input, request_id: id }, USER)).toMatchObject({
      result: "updated",
      changed,
      prefs: [{ key, value: turned, is_default: false }],
      replayed: true,
    });
    await call(
      "prefs.manage",
      { action: "set", set: [{ key, reset: true }], base: await asOf(), request_id: rid() },
      USER,
    );
    expect(await get()).toMatchObject({ value: held });
  });

  test("an undo, sent again after a script changed its task, says what it said", async () => {
    const added = await call("task.add", { tasks: [{ title: "Undone here" }], request_id: rid() });
    const ref = (added["tasks"] as { ref: string }[])[0]?.ref ?? "";
    await call(
      "task.update",
      { task: ref, set: { brief: "A change to undo" }, base: await asOf(), request_id: rid() },
      USER,
    );
    const undo = { request_id: rid() };
    const first = await call("history.undo", undo, USER);
    expect(first).toMatchObject({ result: "undone", tasks: [ref] });
    expect(first["script_change"]).toBeUndefined();
    await call("task.update", {
      task: ref,
      set: { brief: "A script's change after the undo" },
      base: await asOf(),
      request_id: rid(),
    });
    expect(await call("history.undo", undo, USER)).toEqual({ ...first, replayed: true });
  });
});

/**
 * The world's service, whose writer runs `before` once just before it takes the first request of
 * `entry` and `committed` once just after, and whose reader fails while `failing()` says so.
 */
function held(
  options: {
    readonly entry?: string;
    readonly before?: () => Promise<void>;
    readonly committed?: () => Promise<void>;
    readonly failing?: () => boolean;
    readonly after?: (result: WriteResult) => void;
  } = {},
): OpsHost {
  const ops = w.service.ops;
  let ran = false;
  let answered = false;
  const wrap = <T extends object>(target: T, replace: (key: string | symbol) => unknown): T =>
    new Proxy(target, {
      get(object, key) {
        const own = replace(key);
        if (own !== undefined) return own;
        const value: unknown = Reflect.get(object, key, object);
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(object)
          : value;
      },
    });
  return {
    ...ops,
    spaces: () =>
      ops.spaces().map((space) => {
        const { writer, reader } = space;
        if (writer === undefined || reader === undefined) return space;
        const submit = async (request: WriteRequest): Promise<WriteResult> => {
          if (!ran && options.before !== undefined && request.intent?.entry === options.entry) {
            ran = true;
            await options.before();
          }
          const result = await writer.submit(request);
          options.after?.(result);
          if (
            !answered &&
            options.committed !== undefined &&
            request.intent?.entry === options.entry
          ) {
            answered = true;
            await options.committed();
          }
          return result;
        };
        const broken = () => Promise.reject(new Error("Fixture: the read failed"));
        /** A reader whose reads fail while the test says so, a tree's own tables behind it too. */
        const failing = <T extends object>(target: T): T =>
          wrap(target, (key) => {
            if (typeof key === "string") return options.failing?.() === true ? broken : undefined;
            const behind: unknown = Reflect.get(target, key, target);
            return typeof behind === "object" && behind !== null ? failing(behind) : undefined;
          });
        return {
          ...space,
          writer: wrap(writer, (key) => (key === "submit" ? submit : undefined)),
          reader: options.failing === undefined ? reader : failing(reader),
        };
      }),
  };
}

describe("[A3.answers.what-the-writer-did] an answer says what the writer did, not what the service expected", () => {
  test("a folder move whose child was moved elsewhere just before the write names it nowhere, first and on its retry", async () => {
    const old = folder("parent-before");
    const made = await call(
      "folder.manage",
      { action: "add_project", project: "Parent", folder: old, request_id: rid() },
      USER,
    );
    const owner = made["owner"] as { id: string };
    const markers = w.service.ops.markers;
    // A marker that a loaded disk did not take in time is taken at the next look.
    while (
      markers !== undefined &&
      !(await markers.mark(
        { space: w.space, kind: "project", id: owner.id },
        String(made["folder"]),
      ))
    );
    const added = await call(
      "task.add",
      {
        tasks: [{ title: "The child", folder: folder("parent-before", "child") }],
        request_id: rid(),
      },
      USER,
    );
    const child = (added["tasks"] as Json[])[0]?.["ref"] as string;
    renameSync(old, join(w.root, "work", "answers", "parent-after"));
    const set = {
      action: "set",
      project: owner.id,
      folder: join(w.root, "work", "answers", "parent-after"),
      base: await asOf(),
      request_id: rid(),
    };
    // The service decides to carry the child along; before the writer takes the request, an
    // agent's update_task gives the child a folder of its own elsewhere. Written straight on the
    // writer: through the request path it would wait for the folder's own turn.
    const elsewhere = folder("child-elsewhere");
    const stored = storedForm(elsewhere, w.service.ops.home ?? "", process.platform);
    if (typeof stored === "string") throw new Error(`the fixture folder is ${stored}`);
    const host = held({
      entry: "folder.manage",
      before: async () => {
        await decidedBefore(AGENT, {
          entry: "task.update",
          input: { task: child, set: { folder: elsewhere } },
          sent: { command: "task.folder_set", input: { node: child, path: stored.stored } },
        });
      },
    });
    const first = (await opCall(host, USER, { op: "folder.manage", input: set })) as Json;
    expect(first).toMatchObject({ result: "set" });
    expect(first["moved"]).toBeUndefined();
    expect(first["followed"]).toBeUndefined();
    const read = await call("task.get", { task: child }, USER);
    expect((read["task"] as { folder: { path: string } }).folder.path).toMatch(/child-elsewhere$/u);
    expect(await call("folder.manage", set, USER)).toEqual({ ...first, replayed: true });
  });

  test("a project renamed between organize's decision and its write is named once, as it is now", async () => {
    const made = await call(
      "group.manage",
      { action: "create", path: "Yard/Shed", request_id: rid() },
      USER,
    );
    const project = String((made["project"] as Json)["id"]);
    await call("group.manage", { action: "create", path: "Garden", request_id: rid() }, USER);
    const move = {
      action: "move",
      path: project,
      to: "Garden",
      base: await asOf(),
      request_id: rid(),
    };
    // Straight on the writer: through the request path the rename would wait for the move's turn.
    const host = held({
      entry: "group.manage",
      before: async () => {
        await decidedBefore(USER, {
          entry: "group.manage",
          input: { action: "rename", path: project, to: "Tower" },
          sent: { command: "project.set", input: { project, title: "Tower" } },
        });
      },
    });
    const moved = (await opCall(host, USER, { op: "group.manage", input: move })) as Json;
    expect(moved).toMatchObject({
      result: "moved",
      project: { id: project, path: "Garden/Tower" },
    });
    const paths = (moved["projects"] as { path: string }[]).map((p) => p.path);
    expect(paths.filter((path) => path.startsWith("Garden/"))).toEqual(["Garden/Tower"]);
  });
});

describe("[A3.answers.read-fails] a read after the commit that fails leaves out names and lists, never what the write did", () => {
  let failing = false;
  let armed = false;
  /** The world's service, made once the world is. */
  let host: OpsHost | undefined;
  /** One call whose reads fail once its request has committed, then the same call again. */
  async function both(op: string, input: Json, caller: Caller = AGENT): Promise<[Json, Json]> {
    host ??= held({
      failing: () => failing,
      after: (result) => {
        if (armed && (result.status === "applied" || result.status === "unchanged")) failing = true;
      },
    });
    armed = true;
    try {
      const first = (await opCall(host, caller, { op, input })) as Json;
      return [first, await call(op, input, caller)];
    } finally {
      armed = false;
      failing = false;
    }
  }
  const asOfNow = /^[0-9]+\.[0-9]+\.[0-9a-z]+$/u;

  test("every write answers with what it did when the reads after its commit fail", async () => {
    // add_tasks: the tasks it made, without the titles it could not read.
    const [added, addedAgain] = await both("task.add", {
      tasks: [{ title: "Read fails one" }, { title: "Read fails two", log: "Fixture entry" }],
      request_id: rid(),
    });
    const tasks = added["tasks"] as Json[];
    expect(tasks.map((t) => [t["result"], typeof t["id"], typeof t["ref"], t["title"]])).toEqual([
      ["created", "string", "string", undefined],
      ["created", "string", "string", undefined],
    ]);
    expect(tasks[1]).toMatchObject({ log_added: true });
    expect((addedAgain["tasks"] as Json[]).map((t) => [t["id"], t["title"]])).toEqual([
      [tasks[0]?.["id"], "Read fails one"],
      [tasks[1]?.["id"], "Read fails two"],
    ]);
    const ref = String(tasks[0]?.["ref"]);
    const other = String(tasks[1]?.["ref"]);

    // update_task: the fields the writer changed, never the ones the call named.
    const [updated] = await both("task.update", {
      task: ref,
      set: { title: "Read fails one", brief: "Fixture summary" },
      base: await asOf(),
      request_id: rid(),
    });
    expect(updated).toMatchObject({ result: "updated", task: ref, fields: ["brief"] });

    // add_entry and remove_note.
    const [noted] = await both("entry.add", {
      task: ref,
      kind: "note",
      text: "Fixture note",
      request_id: rid(),
    });
    expect(noted).toMatchObject({ result: "logged", task: ref, entry: "n1", kind: "note" });
    const [removed] = await both(
      "note.remove",
      { task: ref, remove: "n1", base: await asOf(), request_id: rid() },
      USER,
    );
    expect(removed).toMatchObject({ result: "removed", task: ref, note: "n1" });

    // complete_task: how it left the task, and its follow-up by reference.
    const [finished, finishedAgain] = await both("task.finish", {
      task: ref,
      outcome: "Fixture outcome.",
      follow_ups: [{ title: "Read fails follow-up" }],
      base: await asOf(),
      request_id: rid(),
    });
    expect(finished).toMatchObject({
      result: "completed",
      task: ref,
      lifecycle: "completed",
      wrap_state: "wrapped",
    });
    const follow = (finished["follow_ups"] as Json[])[0];
    expect(follow).toMatchObject({ result: "created" });
    expect(typeof follow?.["ref"]).toBe("string");
    expect(follow?.["title"]).toBeUndefined();
    expect((finishedAgain["follow_ups"] as Json[])[0]).toMatchObject({
      ref: follow?.["ref"],
      title: "Read fails follow-up",
    });

    // reopen_task: the status the reopen gave it.
    const [reopened] = await both("task.reopen", {
      task: ref,
      reason: "A fixture reason.",
      base: await asOf(),
      request_id: rid(),
    });
    expect(reopened).toMatchObject({ result: "reopened", task: ref, lifecycle: "active" });
    expect(typeof reopened["status"]).toBe("string");

    // delete_tasks.
    const [trashed] = await both(
      "task.delete",
      { tasks: [other], base: await asOf(), request_id: rid() },
      USER,
    );
    expect(trashed).toMatchObject({ result: "moved", moved: [other] });

    // undo and redo: the tasks the commit changed, from the writer.
    await call(
      "task.update",
      { task: ref, set: { brief: "To be undone" }, base: await asOf(), request_id: rid() },
      USER,
    );
    const [undone] = await both("history.undo", { request_id: rid() }, USER);
    expect(undone).toMatchObject({ result: "undone", tasks: [ref], task_count: 1 });
    const [redone] = await both("history.redo", { request_id: rid() }, USER);
    expect(redone).toMatchObject({ result: "redone", tasks: [ref], task_count: 1 });

    // organize: the project by ID; its path and the list are left out.
    const [created, createdAgain] = await both(
      "group.manage",
      { action: "create", path: "Read fails area/Read fails project", request_id: rid() },
      USER,
    );
    expect(created).toMatchObject({
      action: "create",
      result: "created",
      project: { id: expect.any(String) as string },
    });
    expect((created["project"] as Json)["path"]).toBeUndefined();
    for (const part of ["projects", "total_projects"]) {
      expect(created[part], part).toBeUndefined();
    }
    expect(createdAgain).toMatchObject({
      project: {
        id: (created["project"] as Json)["id"],
        path: "Read fails area/Read fails project",
      },
      total_projects: expect.any(Number) as number,
    });

    // folder.manage: the project it made, by ID.
    const [owned] = await both(
      "folder.manage",
      {
        action: "add_project",
        project: "Read fails folder",
        folder: folder("read-fails"),
        request_id: rid(),
      },
      USER,
    );
    expect(owned).toMatchObject({ result: "created", owner: { kind: "project" } });
    expect(typeof (owned["owner"] as Json)["id"]).toBe("string");
    expect((owned["owner"] as Json)["path"]).toBeUndefined();

    // prefs: the change it made; the keys as they are now are left out.
    const key = "tasks.dedupe_window_days";
    const [set] = await both(
      "prefs.manage",
      { action: "set", set: [{ key, value: 9 }], base: await asOf(), request_id: rid() },
      USER,
    );
    expect(set).toMatchObject({ result: "updated", changed: [{ key, to: 9 }] });
    expect(set["prefs"]).toBeUndefined();
    for (const answer of [added, updated, noted, removed, finished, reopened, trashed, set]) {
      expect(answer["as_of"]).toMatch(asOfNow);
    }
  });
});

describe("[A3.answers.as-of] a write's answer is dated by its own commit, first and on every retry", () => {
  test("a retried create is no base for overwriting the summary a person gave the task since", async () => {
    const add = {
      tasks: [{ title: "Dated by its commit", brief: "The agent's summary" }],
      request_id: rid(),
    };
    const first = await call("task.add", add);
    const ref = String((first["tasks"] as Json[])[0]?.["ref"]);
    await call(
      "task.update",
      {
        task: ref,
        set: { brief: "The person's summary" },
        base: await asOf(),
        request_id: rid(),
      },
      USER,
    );
    const retry = await call("task.add", add);
    expect(retry["as_of"]).toBe(first["as_of"]);
    const update = {
      task: ref,
      set: { brief: "The agent's next summary" },
      base: retry["as_of"],
      request_id: rid(),
    };
    expect(await refusal("task.update", update)).toMatchObject({ code: "conflict" });
    const read = await call("task.get", { task: ref });
    expect((read["task"] as Json)["brief"]).toBe("The person's summary");
  });

  test("every write's first answer and its retry carry its commit's position, whatever was written in between", async () => {
    const bystander = String(
      (
        (await call("task.add", { tasks: [{ title: "Bystander" }], request_id: rid() }))[
          "tasks"
        ] as Json[]
      )[0]?.["ref"],
    );
    /** Another writer's change, which moves the space on. */
    const meanwhile = () =>
      call("entry.add", { task: bystander, text: "Fixture meanwhile", request_id: rid() });
    /**
     * A write whose answer waits, just after its commit, for another writer's change; then the same
     * request again after one more. Both answers must carry the position the commit left.
     */
    async function dated(op: string, input: Json, caller: Caller = AGENT): Promise<Json> {
      let commit = "";
      const host = held({
        entry: op,
        committed: async () => {
          commit = await asOf();
          await meanwhile();
        },
      });
      const first = (await opCall(host, caller, { op, input })) as Json;
      await meanwhile();
      const retry = await call(op, input, caller);
      expect(retry["replayed"], op).toBe(true);
      expect(first["as_of"], `${op}: its first answer`).toBe(commit);
      expect(retry["as_of"], `${op}: its retry`).toBe(commit);
      return first;
    }

    const added = await dated("task.add", {
      tasks: [{ title: "Dated one" }, { title: "Dated two" }],
      request_id: rid(),
    });
    const [ref, other] = (added["tasks"] as Json[]).map((t) => String(t["ref"]));
    await dated("task.update", {
      task: ref,
      set: { brief: "Dated summary" },
      base: await asOf(),
      request_id: rid(),
    });
    await dated("entry.add", { task: ref, kind: "note", text: "Dated note", request_id: rid() });
    await dated(
      "note.remove",
      { task: ref, remove: "n1", base: await asOf(), request_id: rid() },
      USER,
    );
    await dated("task.finish", {
      task: ref,
      outcome: "Fixture outcome.",
      follow_ups: [{ title: "Dated follow-up" }],
      base: await asOf(),
      request_id: rid(),
    });
    await dated("task.reopen", {
      task: ref,
      reason: "A fixture reason.",
      base: await asOf(),
      request_id: rid(),
    });
    await call(
      "task.update",
      { task: ref, set: { brief: "To be undone" }, base: await asOf(), request_id: rid() },
      USER,
    );
    await dated("history.undo", { request_id: rid() }, USER);
    await dated("history.redo", { request_id: rid() }, USER);
    await dated("task.delete", { tasks: [other], base: await asOf(), request_id: rid() }, USER);
    await dated(
      "group.manage",
      { action: "create", path: "Dated/Project", request_id: rid() },
      USER,
    );
    await dated(
      "folder.manage",
      {
        action: "add_project",
        project: "Dated folder",
        folder: folder("dated"),
        request_id: rid(),
      },
      USER,
    );
    await dated(
      "prefs.manage",
      {
        action: "set",
        set: [{ key: "tasks.dedupe_window_days", value: 11 }],
        base: await asOf(),
        request_id: rid(),
      },
      USER,
    );
  });
});

describe("[A3.answers.earlier-version] a request another version applied is answered as applied before, and nothing more", () => {
  /**
   * `id` sent again as each of `bodies`, while every read but the receipt's fails: the error each
   * got. Nothing is written: the space's position does not move.
   */
  async function sentAgain(
    caller: Caller,
    id: string,
    bodies: readonly { op: string; input: Json }[],
  ): Promise<ErrorBody[]> {
    const before = await asOf();
    const host = held({ failing: () => true });
    const answers: ErrorBody[] = [];
    for (const { op, input } of bodies) {
      const error = await opCall(host, caller, { op, input: { ...input, request_id: id } }).then(
        () => undefined,
        (e: unknown) => e,
      );
      if (!(error instanceof AppError)) throw new Error(`${op} was not answered as applied before`);
      answers.push(error.toBody());
    }
    expect(await asOf()).toBe(before);
    return answers;
  }

  async function added(title: string): Promise<{ id: Id<"t">; ref: string }> {
    const answer = await call("task.add", { tasks: [{ title }], request_id: rid() });
    const made = (answer["tasks"] as { id: Id<"t">; ref: string }[])[0];
    if (made === undefined) throw new Error("no task was added");
    return made;
  }

  test("every write's request an earlier version applied, sent again to its own tool or another, with a body that parses or not, gets one answer with the receipt's rows", async () => {
    const task = await added("Earlier version's task");
    const finished = await added("Earlier version's finished task");
    await call("task.finish", { task: finished.ref, base: await asOf(), request_id: rid() }, USER);
    const trashed = await added("Earlier version's trashed task");
    await call("entry.add", {
      task: task.ref,
      kind: "note",
      text: "Fixture note",
      request_id: rid(),
    });
    const area = newId("p");
    const project = newId("p");
    const cases: {
      caller: Caller;
      entry: string;
      input: Json;
      sent: Sent;
      before?: () => Promise<unknown>;
    }[] = [
      {
        caller: AGENT,
        entry: "task.add",
        input: { tasks: [{ title: "Added earlier" }] },
        sent: drafted({ id: newId("t"), title: "Added earlier", inbox: true }),
      },
      {
        caller: AGENT,
        entry: "task.update",
        input: { task: task.ref, set: { brief: "Set earlier" } },
        sent: { command: "task.patch", input: { task: task.id, set: { brief: "Set earlier" } } },
      },
      {
        caller: AGENT,
        entry: "entry.add",
        input: { task: task.ref, text: "Logged earlier" },
        sent: {
          command: "note.add",
          input: { task: task.id, body: "Logged earlier", kind: "progress" },
        },
      },
      {
        caller: USER,
        entry: "note.remove",
        input: { task: task.ref, remove: "n1" },
        sent: { command: "note.remove", input: { task: task.id, ordinal: 1 } },
      },
      {
        caller: AGENT,
        entry: "task.reopen",
        input: { task: finished.ref, reason: "Reopened earlier" },
        sent: {
          command: "task.reopen",
          input: { task: finished.id, reason: "Reopened earlier" },
        },
      },
      {
        caller: AGENT,
        entry: "task.finish",
        input: { task: finished.ref, outcome: "Finished earlier." },
        // A finish as the service sends it: the task done, and wrapped up with its outcome.
        sent: {
          commands: [
            { command: "task.complete", input: { task: finished.id } },
            { command: "task.wrap_up", input: { task: finished.id, outcome: "Finished earlier." } },
          ],
        },
      },
      {
        caller: USER,
        entry: "task.delete",
        input: { tasks: [trashed.ref] },
        sent: { command: "task.delete", input: { task: trashed.id } },
      },
      {
        caller: USER,
        entry: "history.undo",
        input: {},
        sent: { command: "undo", input: {} },
        before: async () =>
          call(
            "task.update",
            { task: task.ref, set: { brief: "To undo" }, base: await asOf(), request_id: rid() },
            USER,
          ),
      },
      { caller: USER, entry: "history.redo", input: {}, sent: { command: "redo", input: {} } },
      {
        caller: USER,
        entry: "group.manage",
        input: { action: "create", path: "Area made earlier" },
        sent: { command: "project.make", input: { id: area, title: "Area made earlier" } },
      },
      {
        caller: USER,
        entry: "folder.manage",
        input: {
          action: "add_project",
          project: "Project made earlier",
          folder: folder("earlier"),
        },
        sent: {
          commands: [
            { command: "project.make", input: { id: project, title: "Project made earlier" } },
            { command: "project.folder_set", input: { node: project, path: folder("earlier") } },
          ],
        },
      },
      {
        caller: USER,
        entry: "prefs.manage",
        input: { action: "set", set: [{ key: "tasks.dedupe_window_days", value: 6 }] },
        sent: { command: "pref.set", input: { key: "tasks.dedupe_window_days", value: 6 } },
      },
    ];
    for (const c of cases) {
      await c.before?.();
      const id = await decidedBefore(c.caller, c);
      const other = c.entry === "task.reopen" ? "task.update" : "task.reopen";
      const bodies: { op: string; input: Json; parses: boolean }[] = [
        { op: c.entry, input: { ...c.input, base: await asOf() }, parses: true },
        { op: c.entry, input: { ...c.input, retired: "Fixture" }, parses: false },
        {
          op: other,
          input:
            other === "task.reopen"
              ? { task: task.ref, reason: "Fixture reason", base: await asOf() }
              : { task: task.ref, set: { brief: "Fixture summary" }, base: await asOf() },
          parses: true,
        },
        { op: other, input: { retired: "Fixture" }, parses: false },
      ];
      const audience = principalOf(c.caller.class, w.service.ops.machine.id).audience;
      for (const body of bodies) {
        const entry = findEntry(body.op);
        if (entry === undefined) throw new Error(`${body.op} is no entry`);
        // An undo or a redo takes no base: its body without one is the one that parses.
        const input = Object.hasOwn(entry.input.shape, "base")
          ? body.input
          : Object.fromEntries(Object.entries(body.input).filter(([k]) => k !== "base"));
        body.input = input;
        const parsed = parseInput(entry, audience, { ...input, request_id: id }).success;
        expect(parsed, `${c.entry} as ${body.op}`).toBe(body.parses);
      }
      const answers = await sentAgain(c.caller, id, bodies);
      const receipt = await call("receipt.get", { request: id }, c.caller);
      expect(receipt, c.entry).toMatchObject({ found: true, request: id, status: "applied" });
      for (const answer of answers) {
        expect(answer, c.entry).toEqual({
          code: "applied_earlier",
          message: expect.stringMatching(
            new RegExp(
              `^Another version of ${PRODUCT_NAME} applied this request before \\(.+\\): nothing was written now\\.$`,
              "u",
            ),
          ) as string,
          hint: "Do not send it again under a new request ID. Read the task for how it is now.",
          data: { request: id, receipt },
        });
      }
      const refs = (receipt["results"] as Json[]).flatMap((r) =>
        typeof r["ref"] === "string" ? [r["ref"]] : [],
      );
      for (const ref of refs) expect(answers[0]?.message, c.entry).toContain(ref);
    }
  });

  test("an update an earlier version applied, sent again while every read but its receipt fails, is answered as applied before with its task", async () => {
    const task = await added("Updated earlier, reads failing");
    const id = await decidedBefore(AGENT, {
      entry: "task.update",
      input: { task: task.ref, set: { brief: "Set earlier" }, clear: ["place"] },
      sent: { command: "task.patch", input: { task: task.id, set: { brief: "Set earlier" } } },
    });
    const [answer] = await sentAgain(AGENT, id, [
      {
        op: "task.update",
        input: { task: task.ref, set: { brief: "Set earlier" }, clear: ["place"] },
      },
    ]);
    expect(answer).toMatchObject({
      code: "applied_earlier",
      message: `Another version of ${PRODUCT_NAME} applied this request before (${task.ref}): nothing was written now.`,
      data: { request: id, receipt: { results: [{ status: "updated", ref: task.ref }] } },
    });
  });

  test("an organize request an earlier version applied that only made a project at the top, sent to folder.manage with a body that cannot be compared, names that project and clears nothing", async () => {
    const area = newId("p");
    const id = await decidedBefore(USER, {
      entry: "group.manage",
      input: { action: "create", path: "Only an area" },
      sent: { command: "project.make", input: { id: area, title: "Only an area" } },
    });
    const [answer] = await sentAgain(USER, id, [
      {
        op: "folder.manage",
        input: { action: "clear", project: "Only an area", retired: "Fixture" },
      },
    ]);
    expect(answer).toMatchObject({
      code: "applied_earlier",
      message: `Another version of ${PRODUCT_NAME} applied this request before (${area}): nothing was written now.`,
      data: { request: id, receipt: { results: [{ status: "created", id: area }] } },
    });
    expect(JSON.stringify(answer)).not.toMatch(/clear/u);
  });

  test("a receipt whose stored result this version cannot read still says the request was applied before, with its request ID", () => {
    const receipt = {
      scope_id: "script:fixture",
      request_id: "fixture-answers-unread",
      fingerprint: "0".repeat(64),
      status: "applied",
      seq: 7,
      epoch: 1,
      incarnation: newId("ai"),
      at: 0,
      result: {
        status: "applied",
        as_of: "1.7.x",
        results: "not a list",
        conflicts: [],
        warnings: [],
      },
    } as unknown as Receipt;
    expect(appliedEarlier(receipt).toBody()).toEqual({
      code: "applied_earlier",
      message: `Another version of ${PRODUCT_NAME} applied this request before: nothing was written now.`,
      hint: "Do not send it again under a new request ID. Read the task for how it is now.",
      data: { request: "fixture-answers-unread" },
    });
  });

  test("a request a later version applied, whose record holds what this version reads and more, is answered as applied before too", async () => {
    const entry = findEntry("task.add");
    if (entry === undefined) throw new Error("task.add is no entry");
    const input = { tasks: [{ title: "Added by a later version" }] };
    const parsed = parseInput(entry, "agent", { ...input, request_id: "fixture-answers-parse" });
    if (!parsed.success) throw new Error("the later input does not parse");
    const task = newId("t");
    // The intent as this version parses it: without the version check, its fingerprint matches.
    const id = await decidedBefore(AGENT, {
      entry: "task.add",
      input: parsed.data,
      sent: drafted({ id: task, title: "Added by a later version", inbox: true }),
      record: { version: 2, entry: "task.add", paths: ["tasks.0"], made: [], later: { kept: 1 } },
    });
    const [answer] = await sentAgain(AGENT, id, [{ op: "task.add", input }]);
    expect(answer).toMatchObject({
      code: "applied_earlier",
      data: { request: id, receipt: { results: [{ status: "created", id: task }] } },
    });
    // The agent's text says it in two sentences, with the task's reference.
    const ref = String(((answer?.data?.["receipt"] as Json)["results"] as Json[])[0]?.["ref"]);
    if (answer === undefined) throw new Error("no answer");
    expect(renderError(answer)).toBe(
      `error applied_earlier: Another version of ${PRODUCT_NAME} applied this request before (${ref}): nothing was written now. Do not send it again under a new request ID. Read the task for how it is now.`,
    );
  });
});

describe("[A3.answers.retry-first] a request ID this version used holds it for that tool and that body", () => {
  test("a request ID used for one tool is another request for any other tool, whatever its body", async () => {
    const input = { tasks: [{ title: "Its tool's own" }], request_id: rid() };
    await call("task.add", input);
    const before = await asOf();
    for (const body of [{ request_id: input.request_id, reason: 7 }, input]) {
      expect(await refusal("task.reopen", body)).toMatchObject({
        code: "request_id_conflict",
        data: { field: "request_id" },
      });
    }
    expect(await asOf()).toBe(before);
  });

  test("a body that differs from the one its request ID was used for is refused as another request", async () => {
    const input = { tasks: [{ title: "First of its ID" }], request_id: rid() };
    await call("task.add", input);
    expect(
      await refusal("task.add", { ...input, tasks: [{ title: "Second under its ID" }] }),
    ).toMatchObject({ code: "request_id_conflict" });
  });
});

describe("[A3.answers.refusal-again] a refused request wrote nothing, and is decided again when sent again", () => {
  test("a refused batch sent again is refused at the same draft, and applies once the space takes it", async () => {
    const input = {
      tasks: [
        { title: "Makes a group", under: "Refused area" },
        { title: "Sized wrongly", effort: "Enormous" },
        { title: "Fine as it is" },
        { title: "Fine as well" },
      ],
      request_id: rid(),
    };
    const first = await refusal("task.add", input);
    expect(first).toMatchObject({ data: { issues: [{ path: "tasks.1.effort" }] } });
    const again = await refusal("task.add", input);
    expect(again).toEqual(first);
    expect(await groupPaths()).not.toContain("Refused area");
    const scale = (
      await call("prefs.manage", { action: "get", keys: ["tasks.effort_scale"] }, USER)
    )["prefs"] as { value: string[] }[];
    await call(
      "prefs.manage",
      {
        action: "set",
        set: [{ key: "tasks.effort_scale", value: [...(scale[0]?.value ?? []), "Enormous"] }],
        base: await asOf(),
        request_id: rid(),
      },
      USER,
    );
    const applied = await call("task.add", input);
    expect((applied["tasks"] as Json[]).map((t) => t["result"])).toEqual([
      "created",
      "created",
      "created",
      "created",
    ]);
    expect(applied["replayed"]).toBeUndefined();
    expect(await groupPaths()).toContain("Refused area");
    expect(await call("task.add", input)).toMatchObject({ replayed: true });
  });
});

describe("[A3.answers.unknown-field] a refused field is named, with the field it was likely meant as or the fields there", () => {
  test("a search with query, a draft with titel, a field no tool has, and a key that is no field's name", async () => {
    const search = await tool("search", { query: "fixture" });
    expect(search).toContain("- query: Unknown field; did you mean q?");
    const draft = await refusal("task.add", {
      tasks: [{ titel: "Fixture draft" }],
      request_id: rid(),
    });
    expect(draft.data?.["issues"]).toContainEqual({
      path: "tasks.0.titel",
      message: "Unknown field; did you mean title?",
    });
    const far = await refusal("task.search", { zebra: 1 });
    const issues = (body: ErrorBody) =>
      (body.data?.["issues"] as { path: string; message: string }[]).map((i) => [
        i.path,
        i.message,
      ]);
    expect(issues(far).map(([path]) => path)).toEqual(["zebra"]);
    // The fields a place takes are named, whatever the order and the words around them.
    const named = (message: string | undefined) =>
      new Set((message ?? "").split(/[^a-z_]+/u).filter((word) => word !== ""));
    expect(named(issues(far)[0]?.[1])).toContain("q");
    // A name from another tool, with nothing close to it: the fields the draft takes, once.
    const old = await refusal("task.add", {
      tasks: [{ title: "Fixture draft", summary: "Fixture words", project: "Home" }],
      request_id: rid(),
    });
    expect(issues(old).map(([path]) => path)).toEqual(["tasks.0.summary", "tasks.0.project"]);
    for (const field of ["title", "brief", "description", "under"]) {
      expect(named(issues(old)[0]?.[1])).toContain(field);
      expect(named(issues(old)[1]?.[1])).not.toContain(field);
      expect(renderError(old)).toContain(field);
    }
    // A key that is not shaped as a field's name may be text of a task: it is not repeated.
    const text = await tool("search", { q: "fixture", "Fixture secret plan": 1 });
    expect(text).toContain("- input: Unknown field");
    expect(text).not.toContain("Fixture secret plan");
  });
});

describe("[A3.answers.groups] an import makes groups only for the drafts it adds", () => {
  const ticket = (key: string) => ({ key, kind: "ticket", title: "Fixture ticket" });

  test("a draft that finds its task by key makes none of the groups it names", async () => {
    await call("task.add", {
      tasks: [{ title: "Keyed work", sources: [ticket("fixture:groups-1")] }],
      request_id: rid(),
    });
    const again = await call("task.add", {
      tasks: [
        {
          title: "Keyed work again",
          under: "Unused project",
          sources: [ticket("fixture:groups-1")],
        },
      ],
      request_id: rid(),
    });
    expect((again["tasks"] as Json[])[0]).toMatchObject({ result: "exists" });
    expect(again["warnings"]).toEqual([]);
    expect(await groupPaths()).not.toContain("Unused project");
  });

  test("a group named by a matched draft and an added one is made once, for the added one", async () => {
    await call("group.manage", { action: "create", path: "Shared area", request_id: rid() });
    await call("task.add", {
      tasks: [{ title: "Keyed elsewhere", sources: [ticket("fixture:groups-2")] }],
      request_id: rid(),
    });
    const added = await call("task.add", {
      tasks: [
        {
          title: "Keyed elsewhere again",
          under: "Shared area/Shared project",
          sources: [ticket("fixture:groups-2")],
        },
        { title: "New in the shared project", under: "Shared area/Shared project" },
      ],
      request_id: rid(),
    });
    expect((added["tasks"] as Json[]).map((t) => t["result"])).toEqual(["exists", "created"]);
    const listed = (await call("group.manage", { action: "list" })) as {
      projects: { path: string; active: number }[];
    };
    expect(listed.projects.filter((p) => p.path.startsWith("Shared area/"))).toEqual([
      expect.objectContaining({ path: "Shared area/Shared project", active: 1 }),
    ]);
  });
});

describe("[A3.answers.history] a task's history is its own changes, every one of them", () => {
  test("a task made in one call with another shows none of the other's entries", async () => {
    const added = await call("task.add", {
      tasks: [{ title: "Made without a log" }, { title: "Made with a log", log: "Fixture entry" }],
      request_id: rid(),
    });
    const [a] = added["tasks"] as { ref: string }[];
    const read = await call("task.get", { task: a?.ref, sections: ["history"] });
    const history = (read["sections"] as { history: { what: string }[] }).history;
    expect(history).toHaveLength(1);
    expect(history[0]?.what).not.toMatch(/log\.add|\bl1\b/u);
  });

  test("paging through a task's history reaches its first change, and a change made meanwhile moves no page", async () => {
    const added = await call("task.add", { tasks: [{ title: "Busy task" }], request_id: rid() });
    const ref = (added["tasks"] as { ref: string }[])[0]?.ref ?? "";
    for (let k = 0; k < 45; k += 1) {
      await call("entry.add", {
        task: ref,
        kind: "progress",
        text: `Step ${String(k)}`,
        request_id: rid(),
      });
    }
    const seen: number[] = [];
    let before: string | undefined;
    let pages = 0;
    do {
      const read = await call("task.get", {
        task: ref,
        sections: ["history"],
        ...(before === undefined ? {} : { before }),
      });
      seen.push(...(read["sections"] as { history: { seq: number }[] }).history.map((h) => h.seq));
      before = typeof read["before"] === "string" ? read["before"] : undefined;
      pages += 1;
      // A change made between two pages: the next page still starts where this one ended.
      if (pages === 1) {
        await call("entry.add", {
          task: ref,
          kind: "progress",
          text: "Meanwhile",
          request_id: rid(),
        });
      }
    } while (before !== undefined && pages < 10);
    expect(pages).toBeGreaterThan(1);
    expect(seen).toHaveLength(46);
    expect(new Set(seen).size).toBe(46);
    expect([...seen].sort((x, y) => y - x)).toEqual(seen);
  });
});

describe("[A3.answers.source-date] a source's date is a date, and the answer shows the one stored", () => {
  test("February 30 is refused at its field, and nothing is added", async () => {
    const before = await asOf();
    const refused = await refusal("task.add", {
      tasks: [
        {
          title: "Dated wrongly",
          sources: [{ kind: "doc", title: "Fixture document", at: "2026-02-30" }],
        },
      ],
      request_id: rid(),
    });
    expect(refused).toMatchObject({
      code: "invalid_input",
      data: { issues: [{ path: "tasks.0.sources.0.at" }] },
    });
    expect(await asOf()).toBe(before);
  });

  test("an agent reads back the date its source was stored with", async () => {
    const added = await call("task.add", {
      tasks: [
        {
          title: "Dated rightly",
          sources: [{ kind: "doc", title: "Fixture document", at: "2026-02-27T10:00:00+01:00" }],
        },
      ],
      request_id: rid(),
    });
    const ref = (added["tasks"] as { ref: string }[])[0]?.ref ?? "";
    const text = await tool("get_task", { task: ref, sections: ["sources"] });
    expect(text).toContain("2026-02-27T09:00:00.000Z");
  });
});

describe("[A3.answers.delete-base] delete_tasks says when it takes a base, and which", () => {
  test("its description says to pass base, and a call without one is told which read's as_of to send", async () => {
    expect(findEntry("task.delete")?.faces.mcp?.description).toContain(
      "Pass base, except with change.",
    );
    const added = await call("task.add", {
      tasks: [{ title: "Fixture duplicate" }],
      request_id: rid(),
    });
    const ref = (added["tasks"] as { ref: string }[])[0]?.ref ?? "";
    const text = await tool("delete_tasks", { tasks: [ref], request_id: rid() });
    expect(text).toMatch(
      /^error invalid_input: .*Send base: the as_of of the get_task or list_tree that showed the tasks\.$/mu,
    );
    expect(text).toContain("- base: ");
  });
});

describe("[A3.answers.inbox-flag] update_task's inbox puts a task in the Inbox where it sits", () => {
  test("a task of a project set New is New and stays in its project", async () => {
    const added = await call("task.add", {
      tasks: [
        { title: "Fixture back to the Inbox", under: "Inbox fixture project", status: "open" },
      ],
      request_id: rid(),
    });
    const ref = (added["tasks"] as { ref: string }[])[0]?.ref ?? "";
    await tool("update_task", {
      task: ref,
      set: { inbox: true },
      base: added["as_of"],
      request_id: rid(),
    });
    const read = await tool("get_task", { task: ref });
    expect(read.split("\n")[0]).toMatch(/ · new · as_of /u);
    expect(read).toContain("Under: Inbox fixture project");
  });
});

describe("[A3.answers.tree-cwd] list_tree takes cwd, as the other reads of tasks do", () => {
  test("a list of the space with cwd is answered", async () => {
    const text = await tool("list_tree", { root: "space", cwd: "/nowhere/in/particular" });
    expect(text).toMatch(/^Tree of the space: /u);
  });
});

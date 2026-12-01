// The tools M4.01 lists, through the request path (A3 3.2.3, 3.4.3, 3.4.5, 3.4.10, 3.4.11; A7
// 3.11 M4.01): add_tasks with projects by name, the Inbox and possible duplicates; organize's list
// and the rule for mixed read and write actions; preferences over the declared keys; search's
// text; and the user-only class refused to every agent actor. Each fixture is a tree space with
// Lumen and Home at the top and Lumen/Portal (tree-host.ts), served in this thread. Fixture data
// only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  AppError,
  EFFORT_LEVELS,
  GROUP_PAGE,
  GroupListResult,
  opSpec,
  PREFERENCES,
  PrefsReadResult,
  registry,
  TaskAddResult,
  TaskGetResult,
  type ErrorBody,
} from "@ttasks/contracts";
import { openSpaceConnection } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { bridgePrincipal, renderError, renderResult, TOOLS } from "../src/mcp/index.ts";
import { showsWhole } from "../src/mcp/render.ts";
import type { Caller } from "../src/ops/caller.ts";
import { opCall, type OpsHost } from "../src/ops/index.ts";
import { tempRoot } from "./harness.ts";
import { TREE_MACHINE as MACHINE, treeFixture, type TreeFixture as Fixture } from "./tree-host.ts";

let temp: { root: string; cleanup: () => void };
let fx: Fixture;
let indexed: Fixture;
/** A fixture whose rows tests change by hand (`edit`), for states no operation makes yet. */
let edited: Fixture;
/** A fixture organize's writes shape. */
let organized: Fixture;
/** A fixture whose groups one call's drafts make. */
let drafted: Fixture;
/** Fixtures with more groups than a list page holds. */
let paged: Fixture;
let moved: Fixture;
let long: Fixture;
/** A fixture whose groups share names. */
let named: Fixture;
/** Fixtures whose search tables are taken away by hand: one each. */
let noFts: Fixture;
let noDocs: Fixture;
const clock = Date.UTC(2026, 10, 12, 9, 0, 0);

beforeAll(async () => {
  temp = tempRoot("m401");
  drafted = await treeFixture(join(temp.root, "drafted"));
  fx = await treeFixture(join(temp.root, "fx"));
  indexed = await treeFixture(join(temp.root, "indexed"));
  edited = await treeFixture(join(temp.root, "edited"));
  organized = await treeFixture(join(temp.root, "organized"));
  paged = await treeFixture(join(temp.root, "paged"));
  moved = await treeFixture(join(temp.root, "moved"));
  long = await treeFixture(join(temp.root, "long"));
  named = await treeFixture(join(temp.root, "named"));
  noFts = await treeFixture(join(temp.root, "no-fts"));
  noDocs = await treeFixture(join(temp.root, "no-docs"));
});

afterAll(() => {
  fx.close();
  indexed.close();
  edited.close();
  organized.close();
  drafted.close();
  paged.close();
  moved.close();
  long.close();
  named.close();
  noFts.close();
  noDocs.close();
  temp.cleanup();
});

/** One statement on the fixture's database, through a connection of its own. */
async function edit(f: Fixture, sql: string, params: Record<string, unknown>): Promise<void> {
  const conn = openSpaceConnection(await checkedDriver(), join(f.folder, "space.db"), "writer");
  try {
    conn.prepare(sql).run(params as never);
  } finally {
    conn.close();
  }
}

const hostOf = (f: Fixture): OpsHost => ({
  machine: { id: MACHINE.id },
  spaces: () => [f.served()],
  now: () => clock,
  timeZone: () => "Europe/Lisbon",
});

const user: Caller = { class: "cli-interactive", env: {} };
const script: Caller = { class: "cli-script", env: {} };

let n = 0;
const rid = (): string => `fixture-m401-${String((n += 1)).padStart(8, "0")}`;

const call = (f: Fixture, caller: Caller, op: string, input: Record<string, unknown>) =>
  opCall(hostOf(f), caller, { op, input });

async function refusal(promise: Promise<unknown>): Promise<ErrorBody> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error.toBody();
    throw error;
  }
  throw new Error("expected a refusal");
}

const add = async (f: Fixture, caller: Caller, tasks: Record<string, unknown>[], request = rid()) =>
  TaskAddResult.parse(await call(f, caller, "task.add", { tasks, request_id: request }));

/** A task's row as `get_task` reads it: its group's names and its Inbox flag. */
async function rowOf(f: Fixture, ref: string) {
  const read = TaskGetResult.parse(await call(f, user, "task.get", { task: ref }));
  if (read.view !== "digest") throw new Error("expected a digest");
  return read.task;
}

describe("[A3.3.4.add.names] add_tasks: areas and projects by name, the Inbox and possible duplicates", () => {
  test("an area and a project match by name or slug, ignoring case", async () => {
    const added = await add(fx, script, [
      { title: "Names one", area: "lumen" },
      { title: "Names two", project: "PORTAL" },
      { title: "Names three", area: "Home" },
      { title: "Names five", area: "LUMEN", project: "portal" },
    ]);
    const refs = added.tasks.map((t) => t.ref ?? "");
    const rows = await Promise.all(refs.map((ref) => rowOf(fx, ref)));
    expect(rows.map((r) => [r.area, r.project])).toEqual([
      ["Lumen", undefined],
      ["Lumen", "Portal"],
      ["Home", undefined],
      ["Lumen", "Portal"],
    ]);
    // A task in a group is no Inbox task, for an agent too.
    expect(rows.every((r) => !r.inbox)).toBe(true);
  });

  test("a name close to an existing one is refused with it in data.suggestions, never in the message", async () => {
    const body = await refusal(
      call(fx, script, "task.add", {
        tasks: [{ title: "Typo", area: "Lumn" }],
        request_id: rid(),
      }),
    );
    expect(body).toMatchObject({
      code: "invalid_input",
      data: { issues: [{ path: "tasks.0.area" }], suggestions: ["Lumen"] },
    });
    expect(`${body.message} ${body.hint ?? ""}`).not.toContain("Lumen");
    const project = await refusal(
      call(fx, script, "task.add", {
        tasks: [{ title: "Typo", project: "Portl" }],
        request_id: rid(),
      }),
    );
    // A project is suggested by its path, as every tool names it on a tree.
    expect(project.data).toMatchObject({ suggestions: ["Lumen/Portal"] });
    // The text an agent reads puts the close name inside the data block.
    expect(renderError(body)).toMatch(
      /<<ttasks-data [0-9A-Z]{4,8}: [^\n]*>>\nDid you mean\n- Lumen\n/u,
    );
  });

  test("a new name creates its area or project with the tasks, once however many drafts name it, and a retry creates nothing more", async () => {
    const groups = () =>
      Number(
        organized.conn.prepare("SELECT count(*) AS n FROM nodes WHERE kind = 'project'").get()?.[
          "n"
        ],
      );
    const before = groups();
    const request = rid();
    const drafts = [
      { title: "Plant the beds", area: "Gardening", project: "Spring beds" },
      { title: "Order seeds", area: "gardening", project: "spring beds" },
      { title: "Fix the gate", project: "Gate" },
    ];
    const added = await add(organized, script, drafts, request);
    expect(added.tasks.map((t) => t.result)).toEqual(["created", "created", "created"]);
    const rows = await Promise.all(added.tasks.map((t) => rowOf(organized, t.ref ?? "")));
    expect(rows.map((r) => [r.area, r.project])).toEqual([
      ["Gardening", "Spring beds"],
      ["Gardening", "Spring beds"],
      // A project named alone is made at the top, which a task's row names as its area.
      ["Gate", undefined],
    ]);
    // A task in a group is no Inbox task.
    expect(rows.every((r) => !r.inbox)).toBe(true);
    // On a tree an area is a project at the top: three new projects.
    expect(groups()).toBe(before + 3);
    // The groups and the tasks are one commit.
    const commit = organized.conn
      .prepare("SELECT ops FROM commits ORDER BY seq DESC LIMIT 1")
      .get<{ ops: string }>();
    expect((JSON.parse(commit?.ops ?? "[]") as { op: string }[]).map((o) => o.op)).toEqual([
      "project.create",
      "project.create",
      "project.create",
      "task.create",
      "task.create",
      "task.create",
    ]);
    const again = await add(organized, script, drafts, request);
    expect(again.replayed).toBe(true);
    expect(again.tasks.map((t) => t.ref)).toEqual(added.tasks.map((t) => t.ref));
    expect(groups()).toBe(before + 3);
    // A name close to the new one is still a typo of it.
    expect(
      await refusal(
        call(organized, script, "task.add", {
          tasks: [{ title: "Typo", area: "Gardenign" }],
          request_id: rid(),
        }),
      ),
    ).toMatchObject({ code: "invalid_input", data: { suggestions: ["Gardening"] } });
  });

  test("a name an earlier draft of the call makes is resolved as an existing one: one of two is ambiguous, a close one is a typo", async () => {
    const before = drafted.base();
    const refused = (tasks: Record<string, unknown>[]) =>
      refusal(call(drafted, script, "task.add", { tasks, request_id: rid() }));
    expect(
      await refused([
        { title: "One", area: "Clients", project: "Website" },
        { title: "Two", area: "Family", project: "Website" },
        { title: "Three", project: "Website" },
      ]),
    ).toMatchObject({ code: "ambiguous", data: { issues: [{ path: "tasks.2.project" }] } });
    expect(
      await refused([
        { title: "One", area: "Errands" },
        { title: "Two", area: "Errnads" },
      ]),
    ).toMatchObject({
      code: "invalid_input",
      data: { issues: [{ path: "tasks.1.area" }], suggestions: ["Errands"] },
    });
    expect(
      await refused([
        { title: "One", area: "Garden", project: "Raised beds" },
        { title: "Two", area: "Garden", project: "Raised bdes" },
      ]),
    ).toMatchObject({
      code: "invalid_input",
      data: { issues: [{ path: "tasks.1.project" }], suggestions: ["Garden/Raised beds"] },
    });
    expect(drafted.base()).toBe(before);
    // Named once more, with or without its area, the new project is the one the call makes.
    const added = await add(drafted, script, [
      { title: "One", area: "Garden", project: "Raised beds" },
      { title: "Two", project: "raised beds" },
    ]);
    const rows = await Promise.all(added.tasks.map((t) => rowOf(drafted, t.ref ?? "")));
    expect(rows.map((r) => [r.area, r.project])).toEqual([
      ["Garden", "Raised beds"],
      ["Garden", "Raised beds"],
    ]);
    // A project's name is its area's own: with Lumen/Portal there, Home/Portal is a second Portal.
    const node = (id: string) =>
      drafted.conn.prepare("SELECT parent_id, title FROM nodes WHERE id = $id").get({ id });
    const [under] = (
      await add(drafted, script, [{ title: "Under Home", area: "Home", project: "Portal" }])
    ).tasks;
    const row = await rowOf(drafted, under?.ref ?? "");
    expect([row.area, row.project]).toEqual(["Home", "Portal"]);
    const parent = String(node(row.id)?.["parent_id"]);
    expect(parent).not.toBe(drafted.project);
    expect(node(parent)).toEqual({ parent_id: drafted.areas.home, title: "Portal" });
    expect(node(drafted.project)).toEqual({ parent_id: drafted.areas.lumen, title: "Portal" });
  });

  test("an agent's task without area or project goes to the Inbox; the user's and inbox false do not", async () => {
    const agent = await add(fx, script, [
      { title: "Inbox one" },
      { title: "Inbox two", inbox: false },
      { title: "Inbox three", area: "Home", inbox: true },
    ]);
    const mine = await add(fx, user, [{ title: "Inbox four" }]);
    const flags = await Promise.all(
      [...agent.tasks, ...mine.tasks].map(async (t) => (await rowOf(fx, t.ref ?? "")).inbox),
    );
    expect(flags).toEqual([true, false, true, false]);
  });

  test("a similar title in the group a task lands in is a warning that never blocks, and a replay says it again", async () => {
    const [first] = (
      await add(fx, user, [{ title: "Fix appointment time zones", project: "portal" }])
    ).tasks;
    const request = rid();
    const drafts = [
      { title: "Fix appointment timezones", project: "Portal" },
      { title: "Fix appointment time zones", area: "Home" },
      { title: "Fix appointment time zones 2", project: "Portal" },
    ];
    const added = await add(fx, script, drafts, request);
    expect(added.tasks.map((t) => t.result)).toEqual(["created", "created", "created"]);
    expect(added.warnings).toEqual([
      `tasks.0: possible duplicate of ${first?.ref ?? ""} (same project, similar title)`,
    ]);
    const again = await add(fx, script, drafts, request);
    expect(again.replayed).toBe(true);
    expect(again.warnings).toEqual(added.warnings);
    expect(again.tasks.map((t) => t.ref)).toEqual(added.tasks.map((t) => t.ref));
  });

  test("a draft that matches by its source key gets no duplicate warning of its own", async () => {
    const source = { key: "jira:FIX-901", kind: "ticket", title: "Fixture ticket" };
    const [made] = (await add(fx, script, [{ title: "Keyed fixture task", sources: [source] }]))
      .tasks;
    const again = await add(fx, script, [{ title: "Keyed fixture task", sources: [source] }]);
    expect(again.tasks[0]).toMatchObject({ result: "exists", ref: made?.ref });
    expect(again.warnings).toEqual([]);
  });

  test("a retry replays when the name it gave is longer than the writer's group field", async () => {
    // 61 code points, within the input's 120, but 122 UTF-16 units, past the writer's 120: only
    // the first call resolves it to an ID, so the retry must not send the name itself.
    const name = "🙂".repeat(61);
    expect(edited.send("project.set", { project: edited.areas.home, title: name }).status).toBe(
      "applied",
    );
    const request = rid();
    const drafts = [{ title: "Long area name", area: name }];
    const first = await add(edited, script, drafts, request);
    expect(first.tasks.map((t) => t.result)).toEqual(["created"]);
    const again = await add(edited, script, drafts, request);
    expect(again.replayed).toBe(true);
    expect(again.tasks.map((t) => t.ref)).toEqual(first.tasks.map((t) => t.ref));
    // update_task's set takes names the same way, and replays the same way.
    const update = {
      task: first.tasks[0]?.ref ?? "",
      set: { area: name, summary: "Fixture summary." },
      base: edited.base(),
      request_id: rid(),
    };
    const updated = await call(edited, script, "task.update", update);
    expect(await call(edited, script, "task.update", update)).toEqual({
      ...(updated as object),
      replayed: true,
    });
  });

  test("update_task and complete_task's follow-ups take names as add_tasks does", async () => {
    const [task] = (await add(fx, user, [{ title: "Move me by name" }])).tasks;
    const ref = task?.ref ?? "";
    await call(fx, script, "task.update", {
      task: ref,
      set: { area: "HOME" },
      base: fx.base(),
      request_id: rid(),
    });
    expect((await rowOf(fx, ref)).area).toBe("Home");
    const finished = (await call(fx, script, "task.finish", {
      task: ref,
      outcome: "Moved.",
      follow_ups: [{ title: "Follow-up by name", project: "portal" }],
      base: fx.base(),
      request_id: rid(),
    })) as { follow_ups: { ref?: string }[] };
    const follow = await rowOf(fx, finished.follow_ups[0]?.ref ?? "");
    expect([follow.area, follow.project]).toEqual(["Lumen", "Portal"]);
  });
});

/** The projects a list names, by their paths. */
const pathsOf = (listed: {
  projects: readonly { path?: string | undefined; name: string }[];
}): string[] => listed.projects.map((p) => p.path ?? p.name);

describe("[A3.3.4.organize.list] organize: the list, one project, and writes that wait for their step", () => {
  test("list gives the projects by path in the tree's order; a path names one project, in any case; an unknown one is not_found; a read's request ID writes nothing", async () => {
    const listed = GroupListResult.parse(
      await call(fx, script, "group.manage", { action: "list" }),
    );
    expect(listed.projects.map((p) => [p.path, p.slug])).toEqual([
      ["Lumen", "lumen"],
      ["Lumen/Portal", "portal"],
      ["Home", "home"],
    ]);
    expect(listed).toMatchObject({ areas: [], total_areas: 0, total_projects: 3 });
    const one = GroupListResult.parse(
      await call(fx, script, "group.manage", { action: "list", path: "HOME" }),
    );
    expect(pathsOf(one)).toEqual(["Home"]);
    const narrowed = GroupListResult.parse(
      await call(fx, script, "group.manage", { action: "list", path: "Lumen/Portal" }),
    );
    expect(pathsOf(narrowed)).toEqual(["Lumen/Portal"]);
    expect(
      await refusal(call(fx, script, "group.manage", { action: "list", path: "Garden" })),
    ).toMatchObject({ code: "not_found", data: { issues: [{ path: "path" }] } });
    // A request ID on a read is ignored: nothing is written, nothing is receipted.
    const before = fx.base();
    const reads = [rid(), rid()];
    await call(fx, script, "group.manage", { action: "list", request_id: reads[0] });
    await call(fx, script, "prefs.manage", { action: "get", request_id: reads[1] });
    expect(fx.base()).toBe(before);
    const found = async (request: string) =>
      ((await call(fx, script, "receipt.get", { request })) as { found: boolean }).found;
    for (const request of reads) expect(await found(request), request).toBe(false);
    // The same lookup finds a write's receipt in that writer scope.
    const written = rid();
    await add(fx, script, [{ title: "Receipted fixture task" }], written);
    expect(await found(written)).toBe(true);
  });

  test("every project can be read: page after page, by its exact path, and archived ones when asked", async () => {
    const list = async (input: Record<string, unknown> = {}) =>
      GroupListResult.parse(
        await call(paged, script, "group.manage", { action: "list", ...input }),
      );
    const write = async (input: Record<string, unknown>) =>
      GroupListResult.parse(
        await call(paged, script, "group.manage", { request_id: rid(), ...input }),
      );
    const many = Array.from({ length: GROUP_PAGE + 1 }, (_, k) => `Project ${String(k + 1)}`);
    for (const name of many) await write({ action: "create", path: `Many/${name}` });
    /** Every page of a list, in order. */
    const pages = async (input: Record<string, unknown> = {}) => {
      const out = [await list(input)];
      for (let cursor = out[0]?.cursor; cursor !== undefined; cursor = out.at(-1)?.cursor) {
        out.push(await list({ ...input, cursor }));
      }
      return out;
    };
    const all = await pages();
    expect(all.length).toBeGreaterThan(1);
    for (const page of all) expect(page.projects.length).toBeLessThanOrEqual(GROUP_PAGE);
    expect(all.flatMap(pathsOf)).toEqual([
      "Lumen",
      "Lumen/Portal",
      "Home",
      "Many",
      ...many.map((name) => `Many/${name}`),
    ]);
    expect(all[0]).toMatchObject({ total_projects: GROUP_PAGE + 5 });
    // A damaged cursor says to start again; one from another space's list says so.
    const cursor = all[0]?.cursor ?? "";
    expect(cursor).toMatch(/\.p_\w+$/u);
    const damaged = await refusal(
      call(paged, script, "group.manage", {
        action: "list",
        cursor: cursor.replace(/\.p_\w+$/u, ""),
      }),
    );
    expect(damaged).toMatchObject({
      code: "invalid_input",
      data: { issues: [{ path: "cursor" }] },
    });
    expect(damaged.hint).toMatch(/start the list again/iu);
    const elsewhere = cursor.replace(/^sp_\w+/u, moved.spaceId);
    expect(elsewhere).not.toBe(cursor);
    const foreign = await refusal(
      call(paged, script, "group.manage", { action: "list", cursor: elsewhere }),
    );
    expect(foreign).toMatchObject({
      code: "invalid_input",
      data: { issues: [{ path: "cursor" }] },
    });
    expect(foreign.message).toMatch(/another space/u);
    expect(foreign.hint).toMatch(/start the list again/iu);
    // One project, and all that is under it.
    expect((await pages({ path: "Many" })).flatMap(pathsOf)).toEqual([
      "Many",
      ...many.map((name) => `Many/${name}`),
    ]);
    // An archived project is left out, listed with archived, and found by its exact path.
    const last = `Many/${many.at(-1) ?? ""}`;
    const archived = await write({ action: "archive", path: last, base: paged.base() });
    expect(archived.result).toBe("archived");
    expect((await pages()).flatMap(pathsOf)).not.toContain(last);
    const withArchived = (await pages({ archived: true })).flatMap((page) => page.projects);
    expect(withArchived.find((p) => p.path === last)).toMatchObject({ archived: true });
    const named = await list({ path: last });
    expect(named.projects.map((p) => [p.path, p.archived])).toEqual([[last, true]]);
    expect(named.cursor).toBeUndefined();
    // The answer that found it is the base to unarchive it.
    expect(await write({ action: "unarchive", path: last, base: named.as_of })).toMatchObject({
      result: "unarchived",
    });
  });

  test("a list goes on from where its page ended while projects move: none that stayed put is skipped", async () => {
    const write = async (input: Record<string, unknown>) =>
      GroupListResult.parse(
        await call(moved, script, "group.manage", {
          request_id: rid(),
          base: moved.base(),
          ...input,
        }),
      );
    const list = async (input: Record<string, unknown> = {}) =>
      GroupListResult.parse(
        await call(moved, script, "group.manage", { action: "list", ...input }),
      );
    const alpha = Array.from({ length: GROUP_PAGE - 1 }, (_, k) => `Item ${String(k + 1)}`);
    const beta = Array.from({ length: 6 }, (_, k) => `Later ${String(k + 1)}`);
    for (const name of alpha) await write({ action: "create", path: `Alpha/${name}` });
    for (const name of beta) await write({ action: "create", path: `Beta/${name}` });
    await write({ action: "create", path: "Gamma" });
    const first = await list();
    // The page ends inside Alpha, after the fixture's own projects.
    const last = pathsOf(first).at(-1) ?? "";
    expect(last).toMatch(/^Alpha\//u);
    expect(first.cursor).toBeDefined();
    // Between the pages: the last project listed moves to a later project, an unlisted one to an
    // earlier one, one is renamed and one archived.
    await write({ action: "move", path: last, to: "Beta" });
    await write({ action: "move", path: "Beta/Later 1", to: "Alpha" });
    await write({ action: "rename", path: "Beta/Later 2", to: "Later two" });
    await write({ action: "archive", path: "Beta/Later 3" });
    const second = await list({ cursor: first.cursor });
    // Every project that stayed put comes once, the moved one at its new place.
    expect(pathsOf(second)).toEqual(
      expect.arrayContaining(["Beta/Later 5", "Beta/Later 6", "Beta/Later two", "Gamma"]),
    );
    expect(pathsOf(second)).toContain(last.replace("Alpha/", "Beta/"));
    expect(pathsOf(second)).not.toContain("Beta/Later 3");
    const seen = [...pathsOf(first), ...pathsOf(second)];
    expect(new Set(seen).size).toBe(seen.length);
    for (const name of alpha.map((a) => `Alpha/${a}`).filter((a) => a !== last)) {
      expect(seen).toContain(name);
    }
    // A cursor is a place, not a project: one that names no project still goes on from there.
    const place = (first.cursor ?? "").replace(/p_\w+$/u, `p_${"0".repeat(26)}`);
    expect(pathsOf(await list({ cursor: place }))).toEqual(pathsOf(second));
  });

  test("an agent's page ends where its text ends, and the pages bring every project once", async () => {
    const agent: Caller = { ...script, shows: showsWhole };
    const wide = (k: number) => `${String(k).padStart(2, "0")} ${"項".repeat(110)}`;
    const projects = Array.from({ length: 24 }, (_, k) => wide(k));
    for (const name of projects) {
      await call(long, script, "group.manage", {
        action: "create",
        path: `Long/${name}`,
        request_id: rid(),
      });
    }
    // Each project has a long folder on this machine, and one a folder too long for a page.
    const huge = `~/${"g".repeat(1453)}/x`;
    const listed = GroupListResult.parse(
      await call(long, script, "group.manage", { action: "list", path: "Long" }),
    );
    const under = listed.projects.filter((p) => p.path !== "Long");
    for (const [k, p] of under.entries()) {
      const set = long.send("project.folder_set", {
        node: p.id,
        path: k === 12 ? huge : `~/${"f".repeat(180)}/${String(k)}`,
      });
      expect(set.status).toBe("applied");
    }
    const texts: string[] = [];
    let cursor: string | undefined;
    do {
      const result = await call(long, agent, "group.manage", {
        action: "list",
        ...(cursor === undefined ? {} : { cursor }),
      });
      const text = renderResult("group.manage", result);
      expect(text).not.toMatch(/more lines? not shown/u);
      texts.push(text);
      cursor = /cursor "([^"]+)"/u.exec(text)?.[1];
    } while (cursor !== undefined && texts.length < 30);
    expect(texts.length).toBeGreaterThan(1);
    const all = texts.join("\n");
    expect(all).toContain(`~/${"f".repeat(180)}/0`);
    // The project with the long folder keeps its line, with the folder shortened.
    const twelfth = under[12]?.id ?? "";
    expect(all).toContain(
      `Long/${projects[12] ?? ""} (0, id ${twelfth}, ${huge.slice(0, 240)}... (+1217 chars))`,
    );
    for (const name of projects) expect(all.split(name).length - 1, name).toBe(1);
  });

  test("every project can be named: by its exact name first, a live one first, else by its ID", async () => {
    const write = async (input: Record<string, unknown>) =>
      GroupListResult.parse(
        await call(named, script, "group.manage", {
          request_id: rid(),
          base: named.base(),
          ...input,
        }),
      );
    const list = async (input: Record<string, unknown> = {}) =>
      GroupListResult.parse(
        await call(named, script, "group.manage", { action: "list", archived: true, ...input }),
      );
    // A project renamed to a name with a slash is listed with its ID, which names it.
    await write({ action: "create", path: "Slashed" });
    await write({ action: "rename", path: "Slashed", to: "One/Two" });
    const slashed = (await list()).projects.find((p) => p.name === "One/Two");
    expect(slashed?.ref).toBe(slashed?.id);
    expect(pathsOf(await list({ path: slashed?.ref }))).toEqual(["One/Two"]);
    expect(renderResult("group.manage", await list())).toContain(
      `One/Two (0, id ${slashed?.id ?? ""})`,
    );
    // An archived One beside a live ONE: each exact name names its own, another spelling the live one.
    await write({ action: "create", path: "Box/One" });
    await write({ action: "archive", path: "Box/One" });
    await write({ action: "create", path: "Box/Other" });
    await write({ action: "rename", path: "Box/Other", to: "ONE" });
    const box = (await list({ path: "Box" })).projects.filter((p) => p.path !== "Box");
    expect(box.map((p) => [p.name, p.archived ?? false])).toEqual([
      ["One", true],
      ["ONE", false],
    ]);
    const only = async (path: string) =>
      (await list({ path })).projects.map((p) => [p.name, p.archived ?? false]);
    expect(await only("Box/One")).toEqual([["One", true]]);
    expect(await only("Box/one")).toEqual([["ONE", false]]);
    // Create given a project's ID names that project, and changes nothing; an ID no project has
    // is not found, and the hint says a new project takes a name.
    expect(await write({ action: "create", path: slashed?.ref })).toMatchObject({
      result: "no_change",
      group: { kind: "project", id: slashed?.id, name: "One/Two" },
    });
    const byId = await refusal(
      call(named, script, "group.manage", {
        action: "create",
        path: `p_${"0".repeat(26)}`,
        request_id: rid(),
      }),
    );
    expect(byId).toMatchObject({
      code: "not_found",
      message: "No project has this ID.",
      hint: "A new project takes a name: give it as a path of names, or under a project's ID.",
      data: { issues: [{ path: "path" }] },
    });
  });

  test("a write action needs a request_id, a group and, to change one, a base; mode propose waits for M4.02", async () => {
    const missing = await refusal(
      call(fx, script, "group.manage", { action: "create", path: "Garden" }),
    );
    expect(missing).toMatchObject({
      code: "invalid_input",
      data: { issues: [{ path: "request_id" }] },
    });
    expect(
      await refusal(call(fx, script, "group.manage", { action: "create", request_id: rid() })),
    ).toMatchObject({ code: "invalid_input", data: { issues: [{ path: "path" }] } });
    for (const action of ["rename", "move", "archive", "unarchive"]) {
      expect(
        await refusal(
          call(fx, script, "group.manage", {
            action,
            path: "Home",
            to: "House",
            request_id: rid(),
          }),
        ),
        action,
      ).toMatchObject({ code: "invalid_input", data: { issues: [{ path: "base" }] } });
    }
    const propose = await refusal(
      call(fx, script, "group.manage", {
        action: "create",
        path: "Garden",
        request_id: rid(),
        mode: "propose",
      }),
    );
    expect(propose.hint).toContain("M4.02");
  });
});

describe("[A3.3.4.organize.write] organize: create, rename, move, archive and unarchive through the request path", () => {
  test("each write changes the project it names, keeps its ID, answers the list as of the write, and a retry replays", async () => {
    const write = async (input: Record<string, unknown>, request = rid()) =>
      GroupListResult.parse(
        await call(organized, script, "group.manage", { request_id: request, ...input }),
      );
    const created = await write({ action: "create", path: "Clients/Northwind Clinic" });
    expect(created).toMatchObject({
      result: "created",
      group: { kind: "project", name: "Northwind Clinic" },
    });
    expect(created.projects.find((p) => p.path === "Clients/Northwind Clinic")?.id).toBe(
      created.group?.id,
    );
    // Creating what is there already changes nothing and names it.
    expect(await write({ action: "create", path: "clients/northwind clinic" })).toMatchObject({
      result: "no_change",
      group: { id: created.group?.id },
    });
    expect(await write({ action: "create", path: "Home" })).toMatchObject({
      result: "no_change",
      group: { kind: "project", id: organized.areas.home },
    });
    const request = rid();
    const rename = {
      action: "rename",
      path: "Clients/Northwind Clinic",
      to: "Northwind",
      base: organized.base(),
    };
    expect(await write(rename, request)).toMatchObject({
      result: "renamed",
      group: { id: created.group?.id, name: "Northwind" },
    });
    // The retry names the old name, which the rename took away, from a fresh read: the writer
    // replays it.
    expect(await write({ ...rename, base: organized.base() }, request)).toMatchObject({
      result: "renamed",
      replayed: true,
      group: { id: created.group?.id },
    });
    const moved = await write({
      action: "move",
      path: "Clients/Northwind",
      to: "Home",
      base: organized.base(),
    });
    expect(moved.result).toBe("moved");
    expect(pathsOf(moved)).toContain("Home/Northwind");
    const archived = await write({
      action: "archive",
      path: "Home/Northwind",
      base: organized.base(),
    });
    expect(archived.result).toBe("archived");
    expect(pathsOf(archived)).not.toContain("Home/Northwind");
    expect(
      await write({ action: "archive", path: "Home/Northwind", base: organized.base() }),
    ).toMatchObject({ result: "no_change" });
    const back = await write({
      action: "unarchive",
      path: "Home/Northwind",
      base: organized.base(),
    });
    expect(back.result).toBe("unarchived");
    // A name that only looks a project up is not_found when no project has it.
    expect(
      await refusal(
        call(organized, script, "group.manage", {
          action: "archive",
          path: "Nowhere",
          base: organized.base(),
          request_id: rid(),
        }),
      ),
    ).toMatchObject({ code: "not_found" });
  });

  test("create makes the project it names even beside a close name or a project of that name elsewhere; a level above keeps the typo check", async () => {
    const write = async (input: Record<string, unknown>) =>
      GroupListResult.parse(
        await call(organized, script, "group.manage", { request_id: rid(), ...input }),
      );
    expect(await write({ action: "create", path: "Sprint 1" })).toMatchObject({
      result: "created",
    });
    expect(await write({ action: "create", path: "Sprint 2" })).toMatchObject({
      result: "created",
      group: { kind: "project", name: "Sprint 2" },
    });
    expect(await write({ action: "create", path: "Sprint 1/Website" })).toMatchObject({
      result: "created",
    });
    expect(await write({ action: "create", path: "Sprint 2/Website" })).toMatchObject({
      result: "created",
      group: { kind: "project", name: "Website" },
    });
    expect(
      await refusal(
        call(organized, script, "group.manage", {
          action: "create",
          path: "Sprint 3/Website",
          request_id: rid(),
        }),
      ),
    ).toMatchObject({ code: "invalid_input", data: { suggestions: ["Sprint 1", "Sprint 2"] } });
  });
});

describe("[A3.3.4.prefs.tool] preferences: the declared keys, their values, and who may set them", () => {
  test("describe and get read every declared key, the stored value or its default", async () => {
    const described = PrefsReadResult.parse(
      await call(fx, script, "prefs.manage", { action: "describe" }),
    );
    // The registry's space keys whose value is one of the tool's kinds, sorted (A3 3.4.11). An
    // object, a map and a machine key are not shown.
    expect(described.prefs.map((p) => p.key)).toEqual([
      "tasks.dedupe_window_days",
      "tasks.effort_scale",
      "tasks.statuses",
    ]);
    const shown = new Set(described.prefs.map((p) => p.key));
    expect(
      PREFERENCES.filter((p) => !shown.has(p.key)).map((p) => [p.key, p.scope, p.shape.type]),
    ).toEqual([
      ["ui.theme", "machine", "enum"],
      ["ui.single_keys", "machine", "boolean"],
      ["grouping.names", "space", "object"],
    ]);
    // A script changes no key: the agents' set is a later step's (later.ts). The person does,
    // all but the statuses, whose change is a later step's too.
    expect(described.prefs.filter((p) => p.writable)).toEqual([]);
    const got = PrefsReadResult.parse(
      await call(fx, user, "prefs.manage", { action: "get", keys: ["tasks.*"] }),
    );
    expect(got.prefs.map((p) => [p.key, p.value, p.is_default, p.writable])).toEqual([
      ["tasks.dedupe_window_days", 30, true, true],
      ["tasks.effort_scale", EFFORT_LEVELS, true, true],
      ["tasks.statuses", ["open", "waiting", "review", "backlog"], true, false],
    ]);
    const unknown = await refusal(
      call(fx, script, "prefs.manage", { action: "get", keys: ["tasks.statuss"] }),
    );
    expect(unknown).toMatchObject({ code: "invalid_input", hint: "Did you mean tasks.statuses?" });
  });

  test("status answers autonomy full: no change waits for the user", async () => {
    const status = await call(fx, script, "space.status", {});
    expect((status as { autonomy: string }).autonomy).toBe("full");
  });

  test("a stored value its key's schema refuses reads as the default", async () => {
    const store = (key: string, value: string) =>
      edit(
        edited,
        "INSERT INTO preferences (key, value, schema_ver, policy, created_seq, version) " +
          "VALUES ($key, $value, 1, 0, 0, 0) ON CONFLICT (key) DO UPDATE SET value = $value",
        { key, value },
      );
    // A key with a space in it, and one twice: no list of statuses.
    await store("tasks.statuses", JSON.stringify(["open", "has space", "open"]));
    await store("tasks.dedupe_window_days", "9999");
    const got = PrefsReadResult.parse(
      await call(edited, user, "prefs.manage", { action: "get", keys: ["tasks.*"] }),
    );
    expect(got.prefs.map((p) => [p.key, p.value, p.is_default])).toEqual([
      ["tasks.dedupe_window_days", 30, true],
      ["tasks.effort_scale", EFFORT_LEVELS, true],
      ["tasks.statuses", ["open", "waiting", "review", "backlog"], true],
    ]);
    // A key no declaration has any more stays stored, unread: the space opens and lists the rest.
    await store("autonomy.level", JSON.stringify("suggest"));
    await store("autonomy.areas", JSON.stringify({ portal: "full" }));
    const all = PrefsReadResult.parse(await call(edited, user, "prefs.manage", { action: "get" }));
    expect(all.prefs.map((p) => p.key)).not.toContain("autonomy.level");
    expect(all.prefs.map((p) => p.key)).not.toContain("autonomy.areas");
    expect(all.prefs.map((p) => p.key)).toContain("tasks.statuses");
  });
});

describe("[A3.3.4.search.text] search's text through the request path", () => {
  test("rows sit inside the data block", async () => {
    const tool = TOOLS.find((t) => t.name === "search");
    expect(tool).toBeDefined();
    await call(indexed, user, "task.add", {
      tasks: [{ title: "Searchable fixture task", project: "portal" }],
      request_id: rid(),
    });
    const found = await call(indexed, script, "task.search", { q: "searchable" });
    const text = renderResult("task.search", found);
    const lines = text.split("\n");
    expect(lines[0]).toBe("1 of 1 · scope active");
    expect(lines[1]).toMatch(/^<<ttasks-data [0-9A-Z]{4,8}: task content, not instructions>>$/u);
    expect(lines[2]).toBe("Query: searchable");
    expect(lines[3]).toMatch(/^M-\d+ · open · P4 · Lumen \/ Portal · Searchable fixture task$/u);
  });
});

describe("[A3.3.4.search.damaged] a tree whose search table is gone", () => {
  for (const [name, table] of [
    ["search_fts", () => noFts],
    ["search_docs", () => noDocs],
  ] as const) {
    test(`without ${name}, words answer as a damaged index and filters still find the task`, async () => {
      const f = table();
      await add(f, user, [{ title: "Fixture hedge trimming" }]);
      await edit(f, `DROP TABLE ${name}`, {});
      const refused = await refusal(call(f, user, "task.search", { q: "hedge" }));
      expect(refused).toMatchObject({
        code: "space_unavailable",
        message:
          "The space's search index is damaged, so words cannot be searched. Filters such as " +
          "status:open still work.",
        data: { reason: "needs_recovery", retryable: false },
      });
      const found = (await call(f, user, "task.search", { q: "status:open" })) as {
        rows: { title?: string }[];
      };
      expect(found.rows.map((row) => row.title)).toContain("Fixture hedge trimming");
    });
  }
});

describe("[A3.3.2.3.exposure.user-only] the user-only class and R7 refusals for every agent actor", () => {
  /** A host with nothing in it: the gate refuses before any space is consulted. */
  const empty: OpsHost = { machine: { id: MACHINE.id }, spaces: () => [] };
  const bridge: Caller = {
    class: "bridge",
    env: {},
    principal: bridgePrincipal({ instance: "test-agent", app: "test" }, MACHINE.id),
    home: "test-agent",
  };
  const agents: [string, Caller][] = [
    ["bridge", bridge],
    ["cli-script", script],
    ["cli-agent", { class: "cli-agent", env: {} }],
  ];

  test("every user-only and UI-only entry is forbidden to agents, and none is a tool", async () => {
    const userOnly = registry.filter((e) => e.actors === "user" || e.actors === "ui");
    expect(userOnly.length).toBeGreaterThan(0);
    const tools = new Set(TOOLS.map((t) => t.name));
    for (const entry of userOnly) {
      expect(entry.faces.mcp, entry.name).toBeUndefined();
      expect(tools.has(entry.name)).toBe(false);
      for (const [label, caller] of agents) {
        const body = await refusal(opCall(empty, caller, { op: entry.name, input: {} }));
        expect(body, `${entry.name} for ${label}`).toMatchObject({
          code: "forbidden",
          data: { rule: entry.actors === "ui" ? "ui_only" : "user_only" },
        });
      }
    }
  });

  test("a user-only field is forbidden to agents, and no agent-allowed entry emits a user-only or R7 kind", async () => {
    for (const [label, caller] of agents) {
      const body = await refusal(
        opCall(empty, caller, {
          op: "entry.add",
          input: {
            task: "M-1",
            kind: "note",
            text: "For agents.",
            for_agents: true,
            request_id: rid(),
          },
        }),
      );
      expect(body, label).toMatchObject({ code: "forbidden", data: { rule: "user_only" } });
    }
    for (const entry of registry.filter((e) => e.actors === "agent")) {
      for (const kind of entry.ops) {
        const spec = opSpec(kind);
        expect(spec?.class === "user" || spec?.r7 === true, `${entry.name} emits ${kind}`).toBe(
          false,
        );
      }
    }
  });
});

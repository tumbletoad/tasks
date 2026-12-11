// Folders inherited on a space on the new storage: a task without a folder of its own on this
// machine opens in the nearest level above that has one here, a project at the top included, and
// says so when the nearest folder is on another machine only. Set and cleared through folder.manage
// as the person does, the tree's invariants after every step (tree-world.ts), what get_task says
// (the level a folder comes from, and the other folders above as hints) and what a row shows.
// Fixture text only.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { renderResult } from "../src/mcp/render.ts";
import { treeWorld, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let work = "";
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "tree-folders-"));
});
let w: Space;
const ids: Record<string, string> = {};
const refs: Record<string, string> = {};

beforeAll(async () => {
  world = await treeWorld("tree-folders");
  w = await world.space("tree", (send) => {
    const project = (name: string, title: string, under?: string) => {
      ids[name] = String(
        (
          send("project.create", { title, ...(under === undefined ? {} : { under: ids[under] }) })[
            "project"
          ] as Json
        )["id"],
      );
    };
    project("home", "Home");
    project("renovation", "Renovation", "home");
    project("kitchen", "Kitchen", "renovation");
    project("worktop", "Worktop", "kitchen");
    project("writing", "Writing");
    project("essays", "Essays", "writing");
    const task = (name: string, title: string, under: string) => {
      const made = send("tasks.add", { tasks: [{ title, under: ids[under] }] });
      refs[name] = String((made["tasks"] as Json[])[0]?.["ref"]);
    };
    task("measure", "Measure the corner", "worktop");
    task("boiler", "Book the boiler service", "home");
    task("essay", "Draft the essay on rivers", "essays");
    // Writing's folder is set on another machine only.
    send("project.folder_set", { node: ids["writing"], path: "~/work/writing" }, "laptop");
  });
}, 120_000);
afterAll(async () => {
  await world.close();
  rmSync(work, { recursive: true, force: true });
});

/** A folder of this test, made on disk. */
const folder = (name: string): string => {
  const path = join(work, name);
  mkdirSync(path, { recursive: true });
  return path;
};
/** A folder as get_task names it: its stored form ends with its name. */
const stored = (name: string): unknown =>
  expect.stringMatching(new RegExp(String.raw`[\\/]${name}$`, "u")) as unknown;

const read = async (task: string) =>
  ((await w.call("task.get", { task: refs[task] })) as { task: Json }).task;
const opens = async (task: string) => (await read(task))["folder"];
/** The other folders above the task that get_task names as hints, nearest first. */
const hints = async (task: string) => (await read(task))["other_folders"];
/** The references a search finds. */
const found = async (q: string) =>
  ((await w.call("task.search", { q })) as { rows: { ref?: string }[] }).rows.map((r) => r.ref);

/** The pointer brief Open's Copy gives for the task. */
const copied = async (task: string) =>
  String((await w.call("launch.open", { task: refs[task] }))["copy"]);

/** Where the task's row says it opens, in the page's live store. */
const place = (task: string) => w.row(String(refs[task]))?.["place"];
const manage = async (input: Json) => {
  await w.call("folder.manage", { ...input, base: w.seen() });
  expect(await w.problems()).toEqual([]);
};

describe("[S2.tree.folders] a task opens in the nearest folder above it on this computer", () => {
  test("a project at the top takes a folder, and a task four levels down opens in it", async () => {
    expect(await opens("measure")).toBeUndefined();
    await manage({ action: "set", project: ids["home"], folder: folder("home") });
    expect(await opens("measure")).toEqual({ path: stored("home"), of: "project", level: "Home" });
    expect(await hints("measure")).toBeUndefined();
    // A task right under the project at the top: the same folder and level, and nothing above.
    expect(await opens("boiler")).toEqual({ path: stored("home"), of: "project", level: "Home" });
    expect(await hints("boiler")).toBeUndefined();
    expect(place("measure")).toEqual({ state: "here" });
    // Open's Copy points to it, and the searches by folder and machine find it.
    expect(await copied("measure")).toContain(join(basename(work), "home"));
    for (const q of ["has:folder", "on:this-computer", `folder:"${folder("home")}"`]) {
      expect(await found(q), q).toContain(refs["measure"]);
    }
  });

  test("a nearer level's folder wins, the farther one is a hint, and clearing it falls back to the next one up", async () => {
    await manage({ action: "set", project: ids["kitchen"], folder: folder("kitchen") });
    expect(await opens("measure")).toEqual({
      path: stored("kitchen"),
      of: "project",
      level: "Kitchen",
    });
    const text = renderResult("task.get", await w.call("task.get", { task: refs["measure"] }));
    expect(text).toMatch(/Folder: \S*kitchen \(from Kitchen\)/u);
    expect(await hints("measure")).toEqual([{ path: stored("home"), level: "Home" }]);
    await manage({ action: "clear", project: ids["kitchen"] });
    expect(await opens("measure")).toEqual({ path: stored("home"), of: "project", level: "Home" });
    expect(await hints("measure")).toBeUndefined();
  });

  test("the task's own folder wins over every level above it, which are hints, the nearest three", async () => {
    await manage({ action: "set", task: refs["measure"], folder: folder("corner") });
    expect(await opens("measure")).toEqual({ path: stored("corner"), of: "task" });
    expect(await hints("measure")).toEqual([{ path: stored("home"), level: "Home" }]);
    // What an agent reads: the hints in fixed words, the folders and their levels as data.
    const text = renderResult("task.get", await w.call("task.get", { task: refs["measure"] }));
    expect(text).toContain("Folder: its own folder on this computer; folders above it are hints");
    expect(text).toMatch(/Above: \S*home \(from Home\)/u);
    for (const level of ["worktop", "kitchen", "renovation"]) {
      await manage({ action: "set", project: ids[level], folder: folder(level) });
    }
    expect(await hints("measure")).toEqual([
      { path: stored("worktop"), level: "Worktop" },
      { path: stored("kitchen"), level: "Kitchen" },
      { path: stored("renovation"), level: "Renovation" },
    ]);
    for (const level of ["worktop", "kitchen", "renovation"]) {
      await manage({ action: "clear", project: ids[level] });
    }
    await manage({ action: "clear", task: refs["measure"] });
    expect(await opens("measure")).toEqual({ path: stored("home"), of: "project", level: "Home" });
  });

  test("a folder set only on another machine is said, until a level here has one", async () => {
    expect(await opens("essay")).toEqual({ machine: "laptop" });
    expect(await hints("essay")).toBeUndefined();
    expect(await w.problems()).toEqual([]);
    expect(place("essay")).toEqual({ state: "elsewhere", machine: "laptop" });
    expect(await copied("essay")).toContain("laptop");
    expect(await found("on:laptop")).toContain(refs["essay"]);
    expect(await found("on:this-computer")).not.toContain(refs["essay"]);
    await manage({ action: "set", project: ids["essays"], folder: folder("essays") });
    expect(await opens("essay")).toEqual({
      path: stored("essays"),
      of: "project",
      level: "Essays",
    });
    // Writing's folder is on another machine only: no hint here.
    expect(await hints("essay")).toBeUndefined();
  });
});

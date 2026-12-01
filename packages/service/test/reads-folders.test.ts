// What the reads of groups and folders give on a tree space: the folder a task or a routine opens
// in, its own or the nearest level's above it; a task's folder as a move and a bind read it; the
// folders `here` compares; and the groups with their open tasks, a project inside a project
// included. Every answer is held to the transcript the repository keeps. Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  readBind,
  readFoldersHere,
  readGroupNames,
  readGroups,
  readHereTasks,
  readLaunchTask,
  readMove,
  readProjectFolderAll,
  readProjectFolders,
  taskRow,
} from "../src/ops/read.ts";
import { Normaliser, Transcript } from "../../testkit/src/transcript.ts";
import { tempRoot } from "./harness.ts";
import { TREE_MACHINE, treeHost, type TreeHost } from "./tree-host.ts";

type Json = Record<string, unknown>;
let temp: { root: string; cleanup: () => void };
let space: TreeHost;
let now = Date.parse("2026-12-03T09:00:00Z");

beforeAll(async () => {
  temp = tempRoot("reads-folders");
  space = await treeHost(join(temp.root, "space"), () => now);
}, 120_000);
afterAll(() => {
  space.close();
  temp.cleanup();
});

/** One of the tree's commands as the person, a minute after the one before: the rows it named. */
function send(command: string, input: Json): string[] {
  now += 60_000;
  const said = space.send(command, input);
  if (said.status !== "applied") throw new Error(JSON.stringify(said.error));
  return said.results.map((r) => r.id);
}

const one = (command: string, input: Json): string => {
  const id = send(command, input)[0];
  if (id === undefined) throw new Error(`${command} named no row`);
  return id;
};

const task = (title: string, under?: string): string =>
  one("tasks.add", { tasks: [{ title, ...(under === undefined ? {} : { under }) }] });

/** Rows a statement gives in no stated order, by their folder: the order they are compared in. */
const byPath = <T>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => String((a as Json)["path"]).localeCompare(String((b as Json)["path"])));

/** Rows whose ties fall to a random ID, by their title. */
const byTitleOf = <T>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) =>
    String((a as Json)["title"]).localeCompare(String((b as Json)["title"])),
  );

/** Another machine, which holds no folder of this space. */
const ELSEWHERE = "m_0000000000000000000000other";

describe("[S2.replay.reads-folders] the folders a launch, a move, a bind and here read, and the groups, as recorded", () => {
  test("own folders over the levels' above, nearest first; a cleared one and one in the Trash; a routine's; groups at every depth", async () => {
    const transcript = new Transcript(
      join(import.meta.dirname, "transcripts", "replay", "reads-folders.jsonl"),
      true,
    );
    const named = new Normaliser({ root: temp.root });
    const at = (name: string) => `~/fixture/${name}`;
    const folder = (kind: "task" | "project", node: string, name: string) =>
      send(`${kind}.folder_set`, { node, path: at(name) });

    const house = one("project.create", { title: "Fixture house" });
    const attic = one("project.create", { title: "Fixture attic", under: house });
    const beams = one("project.create", { title: "Fixture beams", under: attic });
    const shed = one("project.create", { title: "Fixture shed", under: house });
    folder("project", house, "house");
    folder("project", attic, "attic");

    const own = task("Fixture own", attic);
    folder("task", own, "own");
    const inherits = task("Fixture inherits", attic);
    const deep = task("Fixture deep", beams);
    const cleared = task("Fixture cleared", attic);
    folder("task", cleared, "cleared");
    send("task.folder_clear", { node: cleared });
    const sub = task("Fixture sub", own);
    const top = task("Fixture top", house);
    const loose = task("Fixture loose");
    const trashed = task("Fixture trashed", shed);
    folder("task", trashed, "trashed");
    send("task.delete", { task: trashed });
    const done = task("Fixture done", attic);
    send("task.finish", { task: done, outcome: "done" });
    const ferns = one("routine.set", {
      title: "Fixture ferns",
      rule: "FREQ=DAILY",
      tz: "UTC",
      under: attic,
    });
    const mail = one("routine.set", { title: "Fixture mail", rule: "FREQ=DAILY", tz: "UTC" });
    folder("task", mail, "mail");

    // Where each opens, here and on another machine.
    for (const id of [own, inherits, deep, cleared, sub, top, loose, ferns, mail]) {
      for (const machine of [TREE_MACHINE.id, ELSEWHERE]) {
        const read = await readLaunchTask(space.reader, id, machine);
        transcript.add(named.value({ launch: id, machine, read }));
      }
    }
    const inTrash = await readLaunchTask(space.reader, trashed, TREE_MACHINE.id, { trash: true });
    transcript.add(named.value({ launch: trashed, trash: true, read: inTrash }));

    // A task's folder as a move reads it, by its ID and by its reference, with and without one.
    for (const id of [own, `M-1`, inherits, cleared]) {
      const read = await readMove(space.reader, { kind: "task", id }, TREE_MACHINE.id);
      transcript.add(named.value({ move: id, read: { ...read, here: byPath(read.here) } }));
    }
    for (const id of [attic, shed]) {
      const read = await readMove(space.reader, { kind: "project", id }, TREE_MACHINE.id);
      transcript.add(named.value({ move: id, read: { ...read, here: byPath(read.here) } }));
    }
    // A bind's read: a task's, an area's and a project's, with the tasks' folders in it.
    for (const [kind, id] of [
      ["task", own],
      ["task", loose],
      ["project", house],
      ["project", attic],
      ["project", shed],
    ] as const) {
      const read = await readBind(space.reader, { kind, id }, TREE_MACHINE.id);
      transcript.add(named.value({ bind: id, current: read.current ?? null, tasks: read.tasks }));
    }

    // What `here` compares, and the tasks it names.
    const here = await readFoldersHere(space.reader, TREE_MACHINE.id);
    const compared = { projects: byPath(here.projects), tasks: byPath(here.tasks) };
    transcript.add(named.value({ here: compared }));
    const ids = { machine: TREE_MACHINE.id, tasks: [own, trashed, done], projects: [attic, shed] };
    const hereTasks = await readHereTasks(space.reader, ids);
    // As `here` takes them: each row as a task shows, with what it matches by.
    const seen = byTitleOf(hereTasks.rows).map((row) => ({
      ...taskRow(row, hereTasks.space.refPrefix),
      project_id: row["project_id"],
      x_own_here: row["x_own_here"],
    }));
    transcript.add(named.value({ hereTasks: seen }));

    // The groups with their open tasks, and the names a draft resolves against.
    send("project.archive", { project: shed });
    const groups = await readGroups(space.reader);
    transcript.add(named.value({ areas: groups.areas, projects: byTitleOf(groups.projects) }));
    const names = await readGroupNames(space.reader);
    transcript.add(
      named.value({ names: { areas: names.areas, projects: byTitleOf(names.projects) } }),
    );
    transcript.add(
      named.value({
        projectFolders: await readProjectFolders(space.reader, TREE_MACHINE.id),
        house: await readProjectFolderAll(space.reader, house),
        shed: await readProjectFolderAll(space.reader, shed),
      }),
    );
    transcript.close();
    expect(ferns).not.toBe(mail);
  }, 120_000);
});

// What an agent's read of a tree space says it holds, and that the next call it offers works: a long
// note on a project is read whole and the project's read goes on past it; a trashed task's read
// gives a restore that works, and the Trash and the restore say what went with the task; an
// archived project says so on its read and on a filing into it; a project's read counts its open
// tasks with the search that lists them; a finished task shows no status. Each answer is followed
// as the text the agent reads. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PageReadResult, TaskSearchResult } from "@ttasks/contracts";
import { renderResult } from "../src/mcp/index.ts";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
const ids: Record<string, string> = {};
const refs: Record<string, string> = {};

beforeAll(async () => {
  world = await treeWorld("tree-agent-reads");
  w = await world.space("tree", false, (send) => {
    const project = (name: string, title: string, under?: string) => {
      const made = send("project.create", { title, ...(under === undefined ? {} : { under }) });
      ids[name] = String((made["project"] as Json)["id"]);
    };
    project("press", "Press");
    project("shelf", "Shelf");
    project("finishing", "Finishing", ids["shelf"]);
    const add = (name: string, title: string, under: string) => {
      const made = send("tasks.add", { tasks: [{ title, under }] });
      const one = (made["tasks"] as Json[])[0] ?? {};
      ids[name] = String(one["id"]);
      refs[name] = String(one["ref"]);
    };
    add("plates", "Cut the plates", ids["press"] ?? "");
    add("ink", "Mix the ink", ids["press"] ?? "");
    add("edge", "Sand the edge", ids["plates"] ?? "");
  });
}, 120_000);
afterAll(async () => {
  await world.close();
});

/** A call as the agent reads it in a text: `read target "X" cursor "Y"`. */
const cursorsIn = (text: string): string[] =>
  [...text.matchAll(/cursor "([^"]+)"/gu)].map((m) => m[1] ?? "");

const read = async (target: string, cursor?: string) => {
  const got = await w.call(
    "page.read",
    { target, ...(cursor === undefined ? {} : { cursor }) },
    AGENT,
  );
  return { data: PageReadResult.parse(got), text: renderResult("page.read", got) };
};

describe("[S2.tree.reads-on.service] an agent's read says what it holds and its next call works", () => {
  test("a note to agents longer than a read is shown cut with the read that goes on in it, and the project's read goes on to the older note", async () => {
    const handover = Array.from({ length: 700 }, (_, k) => `Step ${String(k)} done.`).join(" ");
    await w.call("entry.add", {
      on: ids["press"],
      kind: "note",
      text: "Use coated stock.",
      for_agents: true,
    });
    await w.call("entry.add", { on: ids["press"], kind: "note", text: handover, for_agents: true });
    const press = ids["press"] ?? "";

    const first = await read("Press");
    const [inNote, onList, ...rest] = cursorsIn(first.text);
    expect(rest).toEqual([]);
    expect(inNote).toMatch(/^n2@[1-9][0-9]*$/u);
    const shown = Number(inNote?.split("@")[1]);
    expect(first.text).toContain(
      `- ${handover.slice(0, shown)}... (+${String(handover.length - shown)} chars: read target "${press}" cursor "${inNote ?? ""}")`,
    );

    // The note's own cursor reads the rest of it, a part at a time, outside the data block.
    let words = "";
    for (let cursor: string | undefined = inNote; cursor !== undefined;) {
      const part = await read(press, cursor);
      if (part.data.view !== "note") throw new Error("not a note");
      expect(part.data.slice.from).toBe(shown + words.length);
      words += part.data.note.text;
      expect(part.text).toContain(`
- ${part.data.note.text}`);
      expect(part.text).not.toContain("<<");
      cursor = cursorsIn(part.text)[0];
      expect(cursor).toBe(part.data.cursor);
    }
    expect(handover.slice(0, shown) + words).toBe(handover);

    // The project's own cursor goes on past the long note, to the older one.
    expect(onList).toBe("l1");
    const next = await read(press, onList);
    expect(next.text).toContain("- Use coated stock.");
    expect(next.text).not.toContain("Step 0 done.");
  });

  test("a project's read counts its open tasks, steps included, with the search that lists them", async () => {
    const { text } = await read("Press");
    const call = /Open tasks: (\d+), listed by search q "(in:[^"]+)"/u.exec(text);
    expect(call?.[1]).toBe("3");
    const found = TaskSearchResult.parse(await w.call("task.search", { q: call?.[2] }, AGENT));
    expect(found.total).toBe(3);
    expect(found.rows.map((r) => ("ref" in r ? r.ref : "")).sort()).toEqual(
      [refs["plates"], refs["ink"], refs["edge"]].sort(),
    );
  });

  test("a trashed task's read gives the restore call with its base, which works, and the Trash and the restore say what went along", async () => {
    await w.call(
      "page.write",
      {
        action: "create",
        on: refs["plates"],
        title: "Plate notes",
        brief: "How many plates",
        body: "Two plates.",
        why: "Keep it.",
      },
      AGENT,
    );
    const moved = await w.call("task.delete", { tasks: [refs["plates"]], base: w.seen() }, USER);
    expect(moved).toMatchObject({ result: "moved", along: { steps: 1, pages: 1 } });
    expect(renderResult("task.delete", moved)).toMatch(
      new RegExp(`^moved to the Trash ${refs["plates"] ?? ""} with 1 step and 1 page · `, "u"),
    );

    const digest = renderResult(
      "task.get",
      await w.call("task.get", { task: refs["plates"] }, AGENT),
    );
    const hint = /delete_tasks with tasks \["([^"]+)"\], restore true and base "([^"]+)"\./u.exec(
      digest,
    );
    expect(hint?.[1]).toBe(refs["plates"]);
    const restored = await w.call(
      "task.delete",
      { tasks: [hint?.[1]], restore: true, base: hint?.[2] },
      AGENT,
    );
    expect(restored).toMatchObject({ result: "restored", along: { steps: 1, pages: 1 } });
    expect(renderResult("task.delete", restored)).toMatch(
      /^restored \S+ with 1 step and 1 page · /u,
    );
    expect(await w.problems()).toEqual([]);
  });

  test("an archived project says so on its read, a project below it too, and a filing there stands with a warning", async () => {
    await w.call("group.manage", { action: "list" }, USER);
    await w.call("group.manage", { action: "archive", path: "Shelf", base: w.seen() }, USER);
    const shelf = ids["shelf"] ?? "";
    expect((await read("Shelf")).data).toMatchObject({ archived: true });
    expect((await read("Shelf")).text).toContain("\nArchived. Its tasks stay open and found");
    const below = await read("Shelf/Finishing");
    expect(below.data).toMatchObject({ archived_in: shelf });
    expect(below.text).toContain(`\nArchived above: ${shelf} is archived.`);

    for (const [title, project, where] of [
      ["Put away the sheets", "Shelf/Finishing", "below"],
      ["Label the shelf", "Shelf", "in"],
    ] as const) {
      const added = await w.call("task.add", { tasks: [{ title, project }] }, AGENT);
      expect(added["tasks"]).toEqual([expect.objectContaining({ result: "created" })]);
      expect(renderResult("task.add", added)).toContain(
        `warning: tasks.0: filed ${where} archived project ${shelf}; the task is open and found as any other`,
      );
    }
    const live = await w.call(
      "task.add",
      { tasks: [{ title: "Clean the press", project: "Press" }] },
      AGENT,
    );
    expect(live["warnings"]).toEqual([]);
    expect(await w.problems()).toEqual([]);
  });

  test("a finished task shows no status, and reopening it says the status it has again", async () => {
    await w.call("task.get", { task: refs["ink"] }, AGENT);
    await w.call("task.finish", { task: refs["ink"], outcome: "Mixed", base: w.seen() }, AGENT);
    const finished = renderResult(
      "task.get",
      await w.call("task.get", { task: refs["ink"] }, AGENT),
    );
    expect(finished).toContain(" · completed · ");
    expect(finished).not.toContain("Status:");
    expect(finished).toContain("\nGroup: Press\n");
    const reopened = await w.call(
      "task.reopen",
      { task: refs["ink"], reason: "More to mix", base: w.seen() },
      AGENT,
    );
    expect(renderResult("task.reopen", reopened)).toContain("Status: open");
    const open = renderResult("task.get", await w.call("task.get", { task: refs["ink"] }, AGENT));
    expect(open).toContain("\nStatus: open · Group: Press\n");
  });
});

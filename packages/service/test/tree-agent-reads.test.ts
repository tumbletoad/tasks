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
  test("a read of a project with a long description and long notes to agents leads, by every call it prints, through each text exactly once and to the end", async () => {
    const made = await w.call("group.manage", { action: "create", path: "Shelf/Desk" }, USER);
    const desk = String((made["group"] as Json)["id"]);
    const description = Array.from(
      { length: 100 },
      (_, k) => `Line ${String(k)} of the desk's description, kept.`,
    ).join("\n");
    await w.call("page.read", { target: desk }, USER);
    await w.call(
      "page.write",
      { action: "set", target: desk, description, why: "Describe it.", base: w.seen() },
      USER,
    );
    const long = (word: string) =>
      Array.from({ length: 600 }, (_, k) => `${word} ${String(k)}.`).join(" ");
    const notes = { n1: "Keep one proof.", n2: long("Handover"), n3: long("Checklist") };
    for (const text of Object.values(notes)) {
      await w.call("entry.add", { on: desk, kind: "note", text, for_agents: true });
    }

    // Every call any answer prints is followed once; a call printed twice would be a loop.
    const followed = new Set<string>();
    const pending: string[] = [];
    const answers: { cursor: string | undefined; text: string; data: Json }[] = [];
    const take = (text: string) => {
      for (const cursor of cursorsIn(text)) {
        expect(followed.has(cursor) || pending.includes(cursor), cursor).toBe(false);
        pending.push(cursor);
      }
    };
    const first = await read("Shelf/Desk");
    answers.push({ cursor: undefined, text: first.text, data: first.data });
    take(first.text);
    while (pending.length > 0 && followed.size < 50) {
      const cursor = pending.shift() ?? "";
      followed.add(cursor);
      const next = await read(desk, cursor);
      answers.push({ cursor, text: next.text, data: next.data });
      take(next.text);
    }
    expect(pending).toEqual([]);

    // The description: its first part on the first read, then its own parts, in order, once.
    const parts = answers.filter((a) => a.data["view"] === "part");
    const of = (key: string) => parts.filter((a) => a.cursor?.startsWith(key) === true);
    const [firstDescribed] = first.text.match(/cursor "b(\d+)"/u)?.slice(1) ?? [];
    let shown = Number(firstDescribed);
    for (const line of description.slice(0, shown).split("\n").slice(0, -1)) {
      expect(first.text).toContain(`  ${line}`);
    }
    for (const part of of("b")) {
      expect((part.data["slice"] as Json)["from"]).toBe(shown);
      shown += Array.from(String(part.data["text"])).length;
    }
    expect(shown).toBe(description.length);
    // The lists' pages never show the description again.
    for (const a of answers.filter((x) => x.cursor?.startsWith("l") === true)) {
      expect(a.text).not.toContain("Line 0 of");
    }

    // Each note: its first part where the lists show it, then its own parts, in order, once.
    for (const [ref, text] of Object.entries(notes)) {
      const lists = answers.filter(
        (a) => a.data["view"] === "node" && a.text.includes(text.slice(0, 15)),
      );
      expect(lists, ref).toHaveLength(1);
      const cut = lists[0]?.text.match(new RegExp(`cursor "${ref}@(\\d+)"`, "u"))?.[1];
      let at = cut === undefined ? text.length : Number(cut);
      expect(lists[0]?.text).toContain(text.slice(0, at));
      for (const part of of(`${ref}@`)) {
        expect((part.data["slice"] as Json)["from"]).toBe(at);
        expect(part.text).toContain(`): ${String(part.data["text"])}`);
        expect(part.text).not.toContain("<<");
        at += Array.from(String(part.data["text"])).length;
      }
      expect(at, ref).toBe(text.length);
    }
  });

  test("a project's read gives a long instruction from the level above whole and its own oversized note cut, with the read of the note's rest", async () => {
    const above = Array.from({ length: 150 }, (_, k) => `Rule ${String(k)} holds.`).join(" ");
    const own = Array.from({ length: 700 }, (_, k) => `Room step ${String(k)}.`).join(" ");
    const made = await w.call("group.manage", { action: "create", path: "Press/Room" }, USER);
    const room = String((made["group"] as Json)["id"]);
    await w.call("entry.add", { on: ids["press"], kind: "note", text: above, for_agents: true });
    await w.call("entry.add", { on: room, kind: "note", text: own, for_agents: true });

    const first = await read("Press/Room");
    const instructions = first.text.slice(0, first.text.indexOf("<<"));
    expect(instructions).toContain(`Notes to agents, from the user, on ${ids["press"] ?? ""}:`);
    expect(instructions).toContain(above);
    const cursor = cursorsIn(first.text).find((c) => c.includes("@")) ?? "";
    const at = Number(cursor.split("@")[1]);
    expect(at).toBeGreaterThan(0);
    expect(instructions).toContain(
      `${own.slice(0, at)}... (+${String(own.length - at)} chars: read target "${room}" cursor "${cursor}")`,
    );
    let words = own.slice(0, at);
    for (let next: string | undefined = cursor; next !== undefined;) {
      const part = await read(room, next);
      if (part.data.view !== "part") throw new Error("not a part");
      words += part.data.text;
      next = cursorsIn(part.text)[0];
    }
    expect(words).toBe(own);
  });

  test("a part of a note asked past its end, after the person shortened it, says it changed and reads it from its start", async () => {
    const shelf = ids["shelf"] ?? "";
    const long = Array.from({ length: 300 }, (_, k) => `Word ${String(k)}.`).join(" ");
    const said = await w.call("entry.add", { on: shelf, kind: "note", text: long });
    const ref = String(said["entry"]);
    const cursor = `${ref}@1500`;
    expect((await read(shelf)).text).toContain(`cursor "${cursor}"`);
    await w.call("page.read", { target: shelf }, USER);
    await w.call("entry.edit", { on: shelf, entry: ref, text: "Only this now.", base: w.seen() });
    const changed = await read(shelf, cursor);
    expect(changed.data).toMatchObject({ view: "part", changed: true, text: "" });
    expect(changed.text).toContain(
      `note ${ref} is shorter than that cursor: it changed since. Read it from its start: read target "${shelf}" cursor "${ref}@0"`,
    );
    expect((await read(shelf, `${ref}@0`)).text).toContain("Only this now.");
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

    // The task's read and its step's: each prints the one call that brings them back.
    const plates = refs["plates"] ?? "";
    const call = (task: string) =>
      /delete_tasks with tasks \["([^"]+)"\], restore true and base "([^"]+)"\./u.exec(
        renderResult("task.get", digestOf(task)),
      );
    const digestOf = (task: string) => reads.get(task);
    const reads = new Map<string, unknown>();
    for (const task of [plates, refs["edge"] ?? ""]) {
      reads.set(task, await w.call("task.get", { task }, AGENT));
    }
    expect(call(plates)?.[1]).toBe(plates);
    const step = renderResult("task.get", digestOf(refs["edge"] ?? ""));
    expect(step).toContain(`it went there with ${plates}, and comes back with it: delete_tasks`);
    const hint = call(refs["edge"] ?? "");
    expect(hint?.[1]).toBe(plates);
    const restored = await w.call(
      "task.delete",
      { tasks: [hint?.[1]], restore: true, base: hint?.[2] },
      AGENT,
    );
    expect(restored).toMatchObject({ result: "restored", along: { steps: 1, pages: 1 } });
    expect(renderResult("task.delete", restored)).toMatch(
      /^restored \S+ with 1 step and 1 page · /u,
    );

    // A restore by its change names every task it brings back, so it counts no step again.
    const again = await w.call("task.delete", { tasks: [plates], base: w.seen() }, USER);
    const byChange = await w.call("task.delete", { restore: true, change: again["commit"] }, USER);
    expect(byChange["moved"]).toHaveLength(2);
    expect(renderResult("task.delete", byChange)).toMatch(
      new RegExp(`^restored ${plates}, ${refs["edge"] ?? ""} with 1 page · `, "u"),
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
    // A filing that makes its project under the archived one says so too.
    const made = await w.call(
      "task.add",
      { tasks: [{ title: "Sort the proofs", project: "Shelf/Reference" }] },
      AGENT,
    );
    expect(renderResult("task.add", made)).toContain(
      `warning: tasks.0: filed below archived project ${shelf};`,
    );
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

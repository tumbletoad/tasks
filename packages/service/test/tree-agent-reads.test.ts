// What an agent's read of a tree space says it holds, and that the next call it offers works: a
// node's read is paged by count, and every call it prints leads, once, through every text and row;
// a trashed task's read gives a restore that works, and the Trash and the restore say what went
// with the task; an archived project says so on its read and on a filing into it; a project's read
// counts its open tasks with the search that lists them; a finished task shows no status. Each
// answer is followed as the text the agent reads. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { findEntry, PageReadResult, TaskSearchResult } from "@ttasks/contracts";
import { renderResult } from "../src/mcp/index.ts";
import { showsWhole } from "../src/mcp/render.ts";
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
  test("a part of a note asked past its end, after the person shortened it, says it changed and reads it from its start", async () => {
    const shelf = ids["shelf"] ?? "";
    const long = Array.from({ length: 300 }, (_, k) => `Word ${String(k)}.`).join(" ");
    const said = await w.call("entry.add", { on: shelf, kind: "note", text: long });
    const ref = String(said["entry"]);
    const cursor = cursorsIn((await read(shelf)).text).find((c) => c.startsWith(`${ref}@`)) ?? "";
    expect(cursor).toMatch(/@[1-9]/u);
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

  test("an archived project says so on its read, a project below it too and no other level, and a filing there stands with a warning", async () => {
    await w.call("group.manage", { action: "list" }, USER);
    await w.call("group.manage", { action: "archive", path: "Shelf", base: w.seen() }, USER);
    const shelf = ids["shelf"] ?? "";
    expect((await read("Shelf")).data).toMatchObject({ archived: true });
    expect((await read("Shelf")).text).toContain("\nArchived. Its tasks stay open and found");
    const below = await read("Shelf/Finishing");
    expect(below.data).toMatchObject({ archived_in: shelf });
    expect(below.text).toContain(`\nArchived above: ${shelf} is archived.`);
    // The space and a project at the top with nothing archived above them say neither.
    for (const target of ["space", "Press"]) {
      const level = await read(target);
      expect(level.data).not.toHaveProperty("archived_in");
      expect(level.data).not.toHaveProperty("archived");
      expect(level.text).not.toContain("Archived");
    }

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

// ---------------------------------------------------------------------------------------------
// A node's read, page by page: every call any answer prints is followed once, from the first read
// to the end, and every text and row is met exactly once, whole; no answer leaves out a line.

/** One answer of a walk: the call that asked for it, and what it gave. */
interface Walked {
  readonly target: string;
  readonly cursor: string | undefined;
  readonly text: string;
  readonly data: Json;
  /** Its estimated tokens, the person's texts for agents left out: they have room of their own. */
  readonly tokens: number;
}

/** The estimated tokens of an answer's text without its block of the person's texts for agents. */
const tokensOf = (text: string): number =>
  Math.ceil(
    Buffer.byteLength(text.replace(/^(?:For agents|Notes to agents)[^]*?(?=^<<)/mu, "")) / 1.5,
  );

/** Every `read target "X" cursor "Y"` the answers print, followed once each, from `target` on. */
async function walk(s: Space, target: string): Promise<Walked[]> {
  const answers: Walked[] = [];
  const printed = new Set<string>();
  const pending: [string, string][] = [];
  const take = (text: string) => {
    for (const m of text.matchAll(/read target "([^"]+)" cursor "([^"]+)"/gu)) {
      const call = `${m[1] ?? ""} ${m[2] ?? ""}`;
      expect(printed.has(call), `printed twice: ${call}`).toBe(false);
      printed.add(call);
      pending.push([m[1] ?? "", m[2] ?? ""]);
    }
  };
  const ask = async (on: string, cursor?: string) => {
    const got = await s.call(
      "page.read",
      { target: on, ...(cursor === undefined ? {} : { cursor }) },
      AGENT,
    );
    const text = renderResult("page.read", got);
    // No answer leaves out a line: what the page holds fits it whole.
    expect(showsWhole("page.read", got), `${on} ${cursor ?? ""}`).toBe(true);
    expect(text).not.toContain("not shown. Read the rest");
    // Every row the answer holds of its page is in its text: none is counted and left out.
    if (got["view"] === "node") {
      for (const list of ["pages", "task_pages", "notes", "sources", "links"]) {
        for (const row of ((got[list] ?? []) as Json[]).slice(0, cursor === undefined ? 6 : 25)) {
          expect(text, `${list} ${String(row["ref"])}`).toMatch(
            new RegExp(`^- ${String(row["ref"])} `, "mu"),
          );
        }
      }
    }
    answers.push({ target: on, cursor, text, data: got, tokens: tokensOf(text) });
    take(text);
  };
  await ask(target);
  while (pending.length > 0) {
    expect(answers.length, "the walk ends").toBeLessThan(400);
    const [on, cursor] = pending.shift() ?? ["", ""];
    await ask(on, cursor);
  }
  return answers;
}

const pages = (answers: readonly Walked[]) => answers.filter((a) => a.data["view"] === "node");

/** Each row, by its reference, on exactly one page of the walk. */
function rowsOnce(answers: readonly Walked[], rows: readonly string[]): void {
  for (const ref of rows) {
    const on = pages(answers).filter((a) => new RegExp(`^- ${ref} `, "mu").test(a.text));
    expect(on.length, `row ${ref}`).toBe(1);
  }
}

/**
 * A text read whole and once: its start where `holder` shows it, up to the cursor printed for its
 * rest (`prefix` and a number), then its parts, each from where the one before stopped.
 */
function wholeOnce(
  answers: readonly Walked[],
  holder: Walked,
  prefix: string,
  full: string,
  lines = false,
): void {
  const printed = new RegExp(`cursor "${prefix}(\\d+)"`, "u").exec(holder.text)?.[1];
  let at = printed === undefined ? Array.from(full).length : Number(printed);
  const start = Array.from(full).slice(0, at).join("");
  if (lines) {
    for (const line of start.split("\n").slice(0, -1)) expect(holder.text).toContain(line);
  } else {
    expect(holder.text).toContain(start);
  }
  const parts = answers
    .filter((a) => a.data["view"] === "part" && a.cursor?.startsWith(prefix) === true)
    .filter((a) => /^\d+$/u.test(a.cursor?.slice(prefix.length) ?? ""));
  // Each part gives the text from where the one before stopped, up to the cursor it prints.
  for (const part of parts) {
    expect((part.data["slice"] as Json)["from"]).toBe(at);
    const next = new RegExp(`cursor "${prefix}(\\d+)"`, "u").exec(part.text)?.[1];
    const to = next === undefined ? Array.from(full).length : Number(next);
    const words = Array.from(full).slice(at, to).join("");
    for (const line of words.split("\n")) expect(part.text).toContain(line);
    at = to;
  }
  expect(at, prefix).toBe(Array.from(full).length);
}

/** A line that ends in `text`, in exactly one answer of the walk. */
const lineOnce = (answers: readonly Walked[], text: string) => {
  const line = new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`, "mu");
  expect(answers.filter((a) => line.test(a.text)).length, text).toBe(1);
};

/** `text` in exactly one answer of the walk. */
const once = (answers: readonly Walked[], text: string) => {
  expect(answers.filter((a) => a.text.includes(text)).length, text.slice(0, 40)).toBe(1);
};

/** A line of `n` code points of four bytes each: the longest a field of that limit holds. */
const wide = (n: number, seed: number) =>
  Array.from({ length: n }, (_, k) => String.fromCodePoint(0x20000 + seed * 97 + k)).join("");

const longText = (word: string, n: number) =>
  Array.from({ length: n }, (_, k) => `${word} ${String(k)}.`).join(" ");

let pw: TreeWorld;
let tree: Space;
let today: Space;

beforeAll(async () => {
  pw = await treeWorld("tree-read-pages");
  tree = await pw.space("tree");
  today = await pw.space("today", true);
}, 120_000);
afterAll(async () => {
  await pw.close();
});

/** A project path made on `s` (organize on a tree, an area and a project on today's), its ID. */
async function made(s: Space, path: string): Promise<string> {
  const said = await s.call("group.manage", { action: "create", path }, USER);
  return String((said["group"] as Json)["id"]);
}

const describeOn = async (s: Space, target: string, text: string) => {
  await s.call("page.read", { target }, USER);
  await s.call(
    "page.write",
    { action: "set", target, description: text, why: "Describe it.", base: s.seen() },
    USER,
  );
};

const instruct = async (s: Space, target: string, text: string) => {
  await s.call("page.read", { target }, USER);
  await s.call("node.instruct", { target, text, base: s.seen() }, USER);
};

const note = async (s: Space, on: string, text: string, forAgents = false) =>
  String(
    (
      await s.call("entry.add", {
        on,
        kind: "note",
        text,
        ...(forAgents ? { for_agents: true } : {}),
      })
    )["entry"],
  );

const page = async (s: Space, on: string, title: string, brief: string) =>
  String(
    (
      await s.call(
        "page.write",
        { action: "create", on, title, brief, body: "Body.", why: "Keep it." },
        USER,
      )
    )["target"],
  );

describe("[S2.tree.reads-on.pages] a node's read is paged by count, and every call it prints leads on", () => {
  test("a long text for agents on the space: the description and every row are still met, on both storages", async () => {
    for (const s of [tree, today]) {
      const forAgents = longText("Standing rule", 520);
      const description = Array.from({ length: 100 }, (_, k) => `Space line ${String(k)}.`).join(
        "\n",
      );
      await instruct(s, "space", forAgents);
      await describeOn(s, "space", description);
      const rows = [
        await page(s, "space", "Space page one", "First"),
        await page(s, "space", "Space page two", "Second"),
      ];
      const answers = await walk(s, "space");
      once(answers, forAgents);
      const first = answers[0];
      if (first === undefined) throw new Error("no answer");
      wholeOnce(answers, first, "b", description, true);
      rowsOnce(answers, rows);
    }
  });

  test("the longest first row of every list, in four-byte script within the write limits, is shown on its page and never skipped", async () => {
    const pile = await made(tree, "Pile");
    const task = String(
      ((
        (await tree.call("task.add", { tasks: [{ title: "Sort the pile", under: pile }] }))[
          "tasks"
        ] as Json[]
      )[0] ?? {})["ref"],
    );
    const elsewhere = await made(tree, "Elsewhere");
    const rows: string[] = [];
    const notes: [string, string][] = [];
    for (let k = 0; k < 7; k += 1) {
      rows.push(await page(tree, pile, wide(300, k), wide(400, k + 10)));
      rows.push(await page(tree, task, wide(300, k + 20), wide(400, k + 30)));
      const source = await tree.call(
        "page.write",
        {
          action: "create",
          on: pile,
          source: {
            kind: "doc",
            title: wide(300, k + 40),
            url: `https://example.org/${"a".repeat(2_000)}${String(k)}`,
          },
          why: "Keep it.",
        },
        USER,
      );
      rows.push(String(source["target"]));
      const linked = await page(tree, elsewhere, wide(300, k + 50), wide(400, k + 60));
      await tree.call(
        "page.write",
        { action: "link", on: pile, target: linked, why: "Link it." },
        USER,
      );
      rows.push(linked);
      const text = wide(3_000, k + 70);
      notes.push([await note(tree, pile, text), text]);
    }
    const answers = await walk(tree, pile);
    rowsOnce(answers, rows);
    for (const [ref, text] of notes) {
      const holder = pages(answers).find((a) => a.text.includes(text.slice(0, 10)));
      if (holder === undefined) throw new Error(`note ${ref} not shown`);
      wholeOnce(answers, holder, `${ref}@`, text);
    }
  });

  test("the person's oversized note to agents, oldest of 32, comes first, before every data note", async () => {
    const hall = await made(tree, "Hall");
    const oldest = longText("Oldest rule", 520);
    const ref = await note(tree, hall, oldest, true);
    const data: string[] = [];
    for (let k = 0; k < 31; k += 1) data.push(await note(tree, hall, `Hall note ${String(k)}.`));
    const answers = await walk(tree, hall);
    const first = answers[0];
    if (first === undefined) throw new Error("no answer");
    expect(first.text.indexOf("Oldest rule 0.")).toBeLessThan(first.text.indexOf("Hall note"));
    wholeOnce(answers, first, `${ref}@`, oldest);
    for (let k = 0; k < 31; k += 1) lineOnce(answers, `Hall note ${String(k)}.`);
    expect(data).toHaveLength(31);
  });

  test("four levels down, the instructions from above are given once, on the first page only", async () => {
    const four = await made(tree, "One/Two/Three/Four");
    const listed = (await tree.call("group.manage", { action: "list" }, USER))[
      "projects"
    ] as Json[];
    const idOf = (path: string) => String(listed.find((p) => p["path"] === path)?.["id"]);
    const above = [longText("Top rule", 560), longText("Second rule", 500)];
    await note(tree, idOf("One"), above[0] ?? "", true);
    await note(tree, idOf("One/Two"), above[1] ?? "", true);
    await describeOn(tree, four, longText("Four says", 600));
    const own = [longText("Local one", 540), longText("Local two", 540), "Local short."];
    const refsOwn: string[] = [];
    for (const text of own) refsOwn.push(await note(tree, four, text, true));
    const rows: string[] = [];
    for (let k = 0; k < 8; k += 1)
      rows.push(await page(tree, four, `Four page ${String(k)}`, "A page"));
    const answers = await walk(tree, four);
    for (const text of above) once(answers, text);
    const first = answers[0];
    if (first === undefined) throw new Error("no answer");
    wholeOnce(answers, first, "b", longText("Four says", 600));
    own.forEach((text, k) => {
      wholeOnce(answers, first, `${refsOwn[k] ?? ""}@`, text);
    });
    rowsOnce(answers, rows);
    for (const later of pages(answers).slice(1)) {
      expect(later.text).not.toContain("Notes to agents");
      expect(later.text).not.toContain("Description");
    }
  });

  test("a long description with a short and two long notes to agents, on the space, a top project and one four levels down", async () => {
    for (const path of ["space", "Desk", "A/B/C/Desk"]) {
      const target = path === "space" ? "space" : await made(tree, path);
      const description = Array.from({ length: 100 }, (_, k) => `${path} line ${String(k)}.`).join(
        "\n",
      );
      await describeOn(tree, target, description);
      const texts = [
        "Keep one proof.",
        longText(`${path} handover`, 600),
        longText(`${path} list`, 600),
      ];
      const notesHere: string[] = [];
      for (const text of texts) notesHere.push(await note(tree, target, text, true));
      const answers = await walk(tree, target);
      const first = answers[0];
      if (first === undefined) throw new Error("no answer");
      wholeOnce(answers, first, "b", description, true);
      texts.forEach((text, k) => {
        wholeOnce(answers, first, `${notesHere[k] ?? ""}@`, text);
      });
    }
  });

  test("thirty short notes and a long one in the middle are each met once", async () => {
    const yard = await made(tree, "Yard");
    const all: [string, string][] = [];
    for (let k = 0; k < 31; k += 1) {
      const text = k === 15 ? longText("Middle", 600) : `Yard note ${String(k)}.`;
      all.push([await note(tree, yard, text), text]);
    }
    const answers = await walk(tree, yard);
    for (const [k, [, text]] of all.entries()) if (k !== 15) lineOnce(answers, text);
    const [ref, text] = all[15] ?? ["", ""];
    const holder = pages(answers).find((a) => a.text.includes(text.slice(0, 20)));
    if (holder === undefined) throw new Error("not shown");
    wholeOnce(answers, holder, `${ref}@`, text);
  });

  test("a page an agent makes or moves says where it lies, and a make that names no place in an unbound call is told both", async () => {
    const finishing = ids["finishing"] ?? "";
    const ink = refs["ink"] ?? "";
    const page = {
      title: "Fixture press notes",
      brief: "Fixture how it runs",
      body: "Fixture oil it.",
      why: "Fixture for the press.",
    };
    const reused = await w.call(
      "page.write",
      { action: "create", on: "Shelf/Finishing", ...page },
      AGENT,
    );
    expect(reused).toMatchObject({ holder: { kind: "project", ref: finishing } });
    expect(renderResult("page.write", reused)).toMatch(
      new RegExp(`^created ${String(reused["target"])} on project ${finishing} · `, "u"),
    );
    // A project at the top is a project too.
    const top = await w.call("page.write", { action: "create", on: "Press", ...page }, AGENT);
    expect(renderResult("page.write", top)).toContain(` on project ${ids["press"] ?? ""} · `);
    const own = await w.call("page.write", { action: "create", on: ink, ...page }, AGENT);
    expect(renderResult("page.write", own)).toMatch(
      new RegExp(`^created ${String(own["target"])} on task ${ink} · `, "u"),
    );
    const moved = await w.call(
      "page.write",
      { action: "move", target: own["target"], to: "space", why: "Fixture for all." },
      AGENT,
    );
    expect(renderResult("page.write", moved)).toMatch(/^moved \S+ to the space · /u);

    const unplaced = await w.refused("page.write", { action: "create", ...page }, AGENT);
    expect(unplaced.code).toBe("unbound");
    expect(unplaced.hint).toBe(
      "Pass on: a project's path or ID for what other tasks reuse, or a task's reference for that task's own page.",
    );
    expect(await w.problems()).toEqual([]);
  });

  test("the worst case the write limits allow, in every list at once, fits each page whole: on the space, a top project and four levels down, on both storages", async () => {
    const set = async (s: Space, target: string, input: Json) => {
      await s.call("page.read", { target }, USER);
      await s.call(
        "page.write",
        { action: "set", target, why: "Set it.", ...input, base: s.seen() },
        USER,
      );
    };
    const created = async (s: Space, input: Json) =>
      String(
        (await s.call("page.write", { action: "create", why: "Keep it.", ...input }, USER))[
          "target"
        ],
      );
    /** Seven rows of each list the storage holds, each field at its longest, in four-byte script. */
    const fill = async (s: Space, target: string, onTree: boolean, seed: number) => {
      await describeOn(s, target, wide(16_000, seed));
      await set(s, target, { brief: wide(400, seed + 1) });
      // A tree files a task under its project; today's by its area or project.
      const place = onTree
        ? { under: target }
        : target === "space"
          ? {}
          : { [target.startsWith("a_") ? "area" : "project"]: target };
      const task = String(
        ((
          (await s.call("task.add", { tasks: [{ title: wide(300, seed + 2), ...place }] }))[
            "tasks"
          ] as Json[]
        )[0] ?? {})["ref"],
      );
      const rows: string[] = [];
      for (let k = 0; k < 7; k += 1) {
        const at = seed + 10 + k * 5;
        rows.push(
          await created(s, {
            on: target,
            title: wide(300, at),
            brief: wide(400, at + 1),
            body: "Body.",
          }),
        );
        const onTask = await created(s, {
          on: task,
          title: wide(300, at + 2),
          brief: wide(400, at + 3),
          body: "Body.",
        });
        // The space lists no pages of the tasks loose in it.
        if (target !== "space") rows.push(onTask);
        if (!onTree) continue;
        rows.push(
          await created(s, {
            on: target,
            source: {
              kind: "doc",
              title: wide(300, at + 4),
              who: wide(120, at),
              url: `https://example.org/${"b".repeat(2_020)}${String(k)}`,
              at: "2026-11-29T12:00:00+14:00",
            },
          }),
        );
        const elsewhere = await created(s, {
          on: "space",
          title: wide(300, at + 3),
          brief: wide(400, at + 2),
          body: "Body.",
        });
        await s.call(
          "page.write",
          { action: "link", on: target, target: elsewhere, why: "Link it." },
          USER,
        );
        rows.push(elsewhere);
        await note(s, target, wide(16_000, at + 1));
      }
      return rows;
    };
    for (const [s, onTree] of [
      [tree, true],
      [today, false],
    ] as const) {
      // Names past the bytes a row shows: an organize path takes at most 250 characters.
      const name = (seed: number) => wide(120, seed);
      const places = ["space", "top", "deep"] as const;
      for (const [n, place] of places.entries()) {
        let target = "space";
        if (place === "top") target = await made(s, name(9));
        if (place === "deep") {
          // Each level made under the one before by its ID, at its longest, with a brief and a
          // description; on a tree four levels, the top one archived, so the read says so.
          const ids: string[] = [];
          for (let k = 0; k < (onTree ? 4 : 2); k += 1) {
            const at = ids.at(-1);
            ids.push(await made(s, at === undefined ? name(k + 1) : `${at}/${name(k + 1)}`));
          }
          for (const [k, id] of ids.slice(0, -1).entries()) {
            await set(s, id, { brief: wide(400, 30 + k) });
            await describeOn(s, id, wide(100, k));
          }
          target = ids.at(-1) ?? "";
          if (onTree) {
            await s.call("group.manage", { action: "list" }, USER);
            await s.call("group.manage", { action: "archive", path: ids[0], base: s.seen() }, USER);
          }
        }
        const rows = await fill(s, target, onTree, 100 * (n + 1));
        rowsOnce(await walk(s, target), rows);
      }
    }
  }, 120_000);
  test("an ordinary project, 30 pages, 6 sources, 4 links and 12 notes, reads in its first answer and one call each for its pages and its notes", async () => {
    const office = await made(tree, "Office");
    const rows: string[] = [];
    for (let k = 0; k < 30; k += 1) {
      rows.push(
        await page(
          tree,
          office,
          `Office page ${String(k)} on the quarterly report`,
          "What the report holds and who signs it",
        ),
      );
    }
    for (let k = 0; k < 6; k += 1) {
      const source = await tree.call(
        "page.write",
        {
          action: "create",
          on: office,
          source: {
            kind: "doc",
            title: `Office source ${String(k)}`,
            url: `https://example.org/office/${String(k)}`,
          },
          why: "Keep it.",
        },
        USER,
      );
      rows.push(String(source["target"]));
    }
    for (let k = 0; k < 4; k += 1) {
      const linked = await page(tree, "space", `Shared guide ${String(k)}`, "How the team writes");
      await tree.call(
        "page.write",
        { action: "link", on: office, target: linked, why: "Link it." },
        USER,
      );
      rows.push(linked);
    }
    for (let k = 0; k < 12; k += 1)
      await note(tree, office, `Office note ${String(k)}: the printer is fixed.`);
    const answers = await walk(tree, office);
    expect(answers.map((a) => a.cursor)).toEqual([undefined, "lp6", "ln6"]);
    rowsOnce(answers, rows);
    for (let k = 0; k < 12; k += 1)
      lineOnce(answers, `Office note ${String(k)}: the printer is fixed.`);
  });

  test("the largest answers the counts give, four levels down, fit the budget in Latin text, and at most four times it in the densest script", async () => {
    const budget = findEntry("page.read")?.budget?.max ?? 0;
    const latin = (n: number, seed: number) => `${String(seed)} ${"word ".repeat(n)}`.slice(0, n);
    // Each on a space of its own, so no other test's words are in it.
    const largest = async (letters: (n: number, seed: number) => string, name: string) => {
      const s = await pw.space(name.toLowerCase());
      // Four levels deep, every name at the longest an organize path takes (220 after an ID),
      // each level and the space with its longest brief and a description, the top archived.
      const brief = async (target: string, seed: number) => {
        await s.call("page.read", { target }, USER);
        await s.call(
          "page.write",
          { action: "set", target, brief: letters(400, seed), why: "Set it.", base: s.seen() },
          USER,
        );
      };
      await brief("space", 900);
      await describeOn(s, "space", letters(100, 901));
      const levels: string[] = [];
      for (let k = 0; k < 4; k += 1) {
        const above = levels.at(-1);
        const title = letters(220, 910 + k);
        levels.push(await made(s, above === undefined ? title : `${above}/${title}`));
      }
      for (const [k, level] of levels.slice(0, -1).entries()) {
        await brief(level, 920 + k);
        await describeOn(s, level, letters(100, 930 + k));
      }
      await s.call("group.manage", { action: "list" }, USER);
      await s.call("group.manage", { action: "archive", path: levels[0], base: s.seen() }, USER);
      const target = levels.at(-1) ?? "";
      await describeOn(s, target, letters(16_000, 1));
      await s.call("page.read", { target }, USER);
      await s.call(
        "page.write",
        { action: "set", target, brief: letters(400, 2), why: "Set it.", base: s.seen() },
        USER,
      );
      const task = String(
        ((
          (await s.call("task.add", { tasks: [{ title: letters(300, 3), under: target }] }))[
            "tasks"
          ] as Json[]
        )[0] ?? {})["ref"],
      );
      const away = await made(s, letters(220, 950));
      for (let k = 0; k < 26; k += 1) {
        const at = 10 + k * 7;
        await page(s, target, letters(300, at), letters(400, at + 1));
        await page(s, task, letters(300, at + 2), letters(400, at + 3));
        await s.call(
          "page.write",
          {
            action: "create",
            on: target,
            source: {
              kind: "doc",
              title: letters(300, at + 4),
              who: letters(120, at + 5),
              url: `https://example.org/${letters(1_000, at + 7)}`,
              at: "2026-11-29T12:00:00+14:00",
            },
            why: "Keep it.",
          },
          USER,
        );
        // What it links to lives on a project of the longest name: a page, or a source with the
        // longest address.
        const elsewhere =
          k % 2 === 0
            ? await page(s, away, letters(300, at + 5), letters(400, at + 6))
            : String(
                (
                  await s.call(
                    "page.write",
                    {
                      action: "create",
                      on: away,
                      source: {
                        kind: "doc",
                        title: letters(300, at + 5),
                        url: `https://example.org/${letters(1_000, at + 8)}`,
                      },
                      why: "Keep it.",
                    },
                    USER,
                  )
                )["target"],
              );
        await s.call(
          "page.write",
          { action: "link", on: target, target: elsewhere, why: "Link it." },
          USER,
        );
        await note(s, target, letters(16_000, at + 6));
      }
      const answers = await walk(s, target);
      return Math.max(...answers.filter((a) => a.data["view"] === "node").map((a) => a.tokens));
    };
    // Latin text at every field's limit: the budget holds it.
    const inLatin = await largest(latin, "Latin");
    expect(inLatin).toBeLessThanOrEqual(budget);
    // Four bytes a character, every field at its limit: each field is cut by characters, so this
    // is at most four times the answer in Latin text, the stated limit.
    const dense = await largest(wide, "Dense");
    expect(dense).toBeLessThanOrEqual(4 * inLatin);
    expect(dense).toBeLessThanOrEqual(4 * budget);
  }, 120_000);
});

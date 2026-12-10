// Written sequences on a tree space, each a case no other tree test holds, with what it must
// answer: dates; projects an Undo took back, renamed to a taken name, filed and refiled, and a
// write's receipt; search by its filters, by who made a task and by when it changed; the effort
// levels changed with a move; many folders inside one, and one two top projects share; a project's
// brief and a page's earlier version; the Trash's arguments and the space's text; a person's
// detach; Undo after a run and in a task's history; a restore with steps; an agent's question on
// the page; a queued run sent again; the learnings a space brought along; and what a tree space's
// skills tell an agent. Most play through the replay's runner (replay-helpers.ts `play`): the
// tree's checks after every step, and what each call promises.
// Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { openTree } from "../../storage/test/tree-helpers.ts";
import { bridge, launchContext, Refused } from "./agents.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { readSnapshot } from "../src/http/feed.ts";
import { taskRow } from "@ttasks/client/store";
import { holds } from "@ttasks/client/today";
import {
  backend,
  foldersUnder,
  newSpace,
  play,
  REPLAY_INSTANCES,
  worldSteps,
  type Answer,
  type Outside,
  type Step,
} from "./replay-helpers.ts";

const LONG = 180_000;
let w: ContractWorld & { root: string };
let outside: Outside;

beforeAll(async () => {
  w = await contractWorld("replay", { instances: REPLAY_INSTANCES });
  outside = worldSteps(w);
  foldersUnder(join(w.root, "work", "replay"));
}, LONG);
afterAll(async () => {
  await w.close();
}, LONG);

/** Plays `steps` on a new tree space and returns what each step answered. */
async function answers(name: string, steps: readonly Step[]): Promise<Answer[]> {
  const space = await newSpace(w, name);
  try {
    return (await play(w, space, steps, outside)).map((played) => played.answer);
  } finally {
    await space.close();
  }
}

type Said = Record<string, unknown>;
const said = (answer: Answer | undefined): Said => (answer?.said ?? {}) as Said;

/** What a task read answered of the task. */
const taskOf = (answer: Answer | undefined): Said => (said(answer)["task"] ?? {}) as Said;

/** The titles a search answered, in its order. */
const titles = (answer: Answer | undefined): string[] =>
  ((said(answer)["rows"] ?? []) as { title: string }[]).map((row) => row.title);

/** The paths organize's list holds, each with whether it or a level above is archived. */
const pathsOf = (listed: Said): string[] =>
  ((listed["projects"] ?? []) as { path: string; archived?: true; archived_in?: string }[]).map(
    (p) =>
      `${p.path}${p.archived === true ? " (archived)" : ""}` +
      (p.archived_in === undefined ? "" : ` (in archived ${p.archived_in})`),
  );

const manage = (input: Record<string, unknown>, more: Partial<Step> = {}): Step => ({
  op: "folder.manage",
  input,
  user: true,
  ...more,
});

const organize = (input: Record<string, unknown>, more: Partial<Step> = {}): Step => ({
  op: "group.manage",
  input,
  ...more,
});

describe("[S2.replay.dates] dates, a star and a wait in drafts and updates", () => {
  test(
    "a due date, a phrase and one refused; a finished status refused as the wrong tool; a star taken away; a due date and a wait cleared, and cleared again",
    async () => {
      // A phrase is a day of this machine's calendar: the day the call was made, or the next when
      // the steps ran across midnight.
      const day = (offset: number) => (at: number) =>
        new Date(at + offset * 86_400_000).toLocaleDateString("sv-SE");
      const started = Date.now();
      const got = await answers("dates", [
        {
          op: "task.add",
          input: {
            tasks: [
              { title: "Pay the invoice", due: "2026-12-01", focus: true, blocked_on: "The bank" },
            ],
          },
          as: "pay",
          user: true,
        },
        {
          op: "task.add",
          input: { tasks: [{ title: "Call the office", due: "tomorrow" }] },
          as: "call",
        },
        { op: "task.add", input: { tasks: [{ title: "Undated", due: "someday soon" }] } },
        {
          op: "task.update",
          input: { task: "{pay}", set: { due: "+3d" } },
          base: true,
          user: true,
        },
        {
          op: "task.update",
          input: { task: "{pay}", set: { status: "done" } },
          base: true,
          user: true,
        },
        {
          op: "task.update",
          input: { task: "{pay}", set: { focus: false } },
          base: true,
          user: true,
        },
        {
          op: "task.update",
          input: { task: "{pay}", clear: ["due", "blocked_on"] },
          base: true,
          user: true,
        },
        {
          op: "task.update",
          input: { task: "{pay}", clear: ["due", "blocked_on"] },
          base: true,
          user: true,
        },
        {
          op: "task.update",
          input: { task: "{pay}", set: { due: "+3d" } },
          base: true,
          user: true,
        },
        { op: "task.get", input: { task: "{pay}" }, user: true },
        { op: "task.get", input: { task: "{call}" }, user: true },
      ]);
      expect(got.map((a) => a.code ?? a.status)).toEqual([
        "ok",
        "ok",
        "invalid_input",
        "ok",
        "wrong_tool",
        "ok",
        "ok",
        "ok",
        "ok",
        "ok",
        "ok",
      ]);
      const ended = Date.now();
      const days = (offset: number) => [day(offset)(started), day(offset)(ended)];
      expect(days(3)).toContain(taskOf(got[9])["due"]);
      expect(days(1)).toContain(taskOf(got[10])["due"]);
      expect(said(got[2])["data"]).toEqual({
        issues: [{ path: "tasks.0.due", message: "Not a date this service reads" }],
      });
      expect(said(got[3])["fields"]).toEqual(["due"]);
      expect(said(got[5])["fields"]).toEqual(["focus"]);
      expect(said(got[6])).toMatchObject({ result: "updated", fields: ["due", "blocked_on"] });
      expect(said(got[7])).toMatchObject({ result: "no_change", fields: [] });
    },
    LONG,
  );
});

/** The refs of the tasks a step named by `as`, from what each add answered. */
const refsOf = (got: readonly Answer[], steps: readonly Step[]): Map<string, string> =>
  new Map(
    steps.flatMap((step, i) => {
      const ref = (said(got[i])["tasks"] as { ref?: string }[] | undefined)?.[0]?.ref;
      return step.as === undefined || ref === undefined ? [] : [[step.as, ref] as const];
    }),
  );

/** The refs a search answered, in its order. */
const refs = (answer: Answer | undefined): string[] =>
  ((said(answer)["rows"] ?? []) as { ref: string }[]).map((row) => row.ref);

describe("[S2.replay.search] search by words and the filters a person and an agent use most", () => {
  test(
    "words, OR and a negation; status, due, area and project, alone and together; New and the Inbox, the star, id: and has:questions; a finished task by scope",
    async () => {
      const search = (q: string, more: Record<string, unknown> = {}): Step => ({
        op: "task.search",
        input: { q, ...more },
        user: true,
      });
      const steps: Step[] = [
        // An add makes only a path's last level: the level above is there first.
        { op: "group.manage", input: { action: "create", path: "Home" }, user: true },
        {
          op: "task.add",
          input: {
            tasks: [
              {
                title: "Renew the passport",
                brief: "Bring a photo",
                under: "Home/Papers",
              },
            ],
          },
          as: "a",
          user: true,
        },
        {
          op: "task.add",
          input: { tasks: [{ title: "Pay the invoice", due: "2026-12-01" }] },
          as: "b",
        },
        {
          op: "task.add",
          input: { tasks: [{ title: "Call the bank", focus: true, under: "Home" }] },
          as: "c",
          user: true,
        },
        {
          op: "task.update",
          input: { task: "{b}", set: { status: "blocked", inbox: true } },
          base: true,
        },
        { op: "task.update", input: { task: "{c}", set: { status: "review" } }, base: true },
        {
          op: "entry.add",
          input: { task: "{a}", kind: "note", text: "Ask about the photo booth" },
          user: true,
        },
        { op: "entry.add", input: { task: "{c}", kind: "question", text: "Which branch?" } },
        search("photo"),
        search("passport OR invoice"),
        search("status:blocked"),
        search("due<2026-12-05"),
        search("project:Home"),
        search("project:Papers photo"),
        search("project:Home is:focus"),
        search("status:blocked due<2026-12-05"),
        search("is:new"),
        search("is:inbox"),
        search("is:focus"),
        search("id:{a}"),
        search("bank -photo"),
        search("has:questions"),
        search("Home passport"),
        { op: "task.finish", input: { task: "{a}", outcome: "Renewed" }, base: true, user: true },
        search("photo"),
        search("photo", { scope: "all" }),
        search("is:completed"),
      ];
      const got = await answers("search", steps);
      expect(got.map((a) => a.code ?? a.status)).toEqual(got.map(() => "ok"));
      const ref = refsOf(got, steps);
      const [a, b, c] = ["a", "b", "c"].map((name) => ref.get(name) ?? name);
      const found = got.slice(8).map((answer) => refs(answer).sort());
      expect(found).toEqual([
        [a],
        [a, b].sort(),
        [b],
        [b],
        [a, c].sort(),
        [a],
        [c],
        [b],
        [b],
        [b, c].sort(),
        [c],
        [a],
        [c],
        [c],
        [a],
        [],
        [],
        [a],
        [a],
      ]);
    },
    LONG,
  );
});

describe("[S2.replay.inbox] the page's Inbox and is:inbox hold the same tasks", () => {
  test(
    "a New task and one in Review are in both, an open and a blocked task in neither; an agent's sections list a New task in New only",
    async () => {
      const steps: Step[] = [
        { op: "group.manage", input: { action: "create", path: "Home" }, user: true },
        { op: "task.add", input: { tasks: [{ title: "Captured" }] }, as: "n" },
        ...["Draft", "Planned", "Lease"].map((title): Step => ({
          op: "task.add",
          input: { tasks: [{ title, under: "Home" }] },
          as: title,
          user: true,
        })),
        { op: "task.update", input: { task: "{Draft}", set: { status: "review" } }, base: true },
        {
          op: "task.update",
          input: { task: "{Lease}", set: { status: "blocked", blocked_on: "Ana" } },
          base: true,
        },
        { op: "task.search", input: { q: "is:inbox" }, user: true },
        // A blocked task made New again is in New only, as the counts have it.
        { op: "task.update", input: { task: "{Lease}", set: { inbox: true } }, base: true },
        { op: "space.status", input: { include: ["new", "review", "blocked"] }, user: true },
        { op: "task.search", input: { q: "is:inbox" }, user: true },
      ];
      const space = await newSpace(w, "inbox");
      try {
        const got = (await play(w, space, steps, outside)).map((played) => played.answer);
        const reader = w.service.ops.spaces().find((x) => x.id === space.id)?.reader;
        if (reader === undefined) throw new Error("The space is not served");
        const page = (await readSnapshot(reader)).tasks
          .map(taskRow)
          .filter((row) => row !== undefined && holds("inbox", row))
          .map((row) => row?.ref);
        const ref = refsOf(got, steps);
        const [n, draft, lease] = ["n", "Draft", "Lease"].map((name) => ref.get(name) ?? name);
        expect(refs(got.at(-4)).sort()).toEqual([n, draft].sort());
        const status = said(got.at(-2)) as {
          counts: { statuses: { status: string; count: number }[]; new: number };
          sections: { name: string; tasks: { ref: string }[] }[];
        };
        const section = (name: string) =>
          status.sections
            .find((x) => x.name === name)
            ?.tasks.map((t) => t.ref)
            .sort();
        expect(section("new")).toEqual([n, lease].sort());
        expect(section("review")).toEqual([draft]);
        expect(section("blocked") ?? []).toEqual([]);
        expect(status.counts.new).toBe(2);
        expect(status.counts.statuses.find((x) => x.status === "blocked")?.count).toBe(0);
        expect(page.sort()).toEqual([n, draft, lease].sort());
        expect(refs(got.at(-1)).sort()).toEqual(page);
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.prefs] the effort levels changed with a move", () => {
  test(
    "a preview keeps the task's level and the setting; the change moves the task and its row on the page; a reset gives the default back",
    async () => {
      const LEVELS = "tasks.effort_scale";
      const set = (change: Record<string, unknown>, more: Record<string, unknown> = {}): Step => ({
        op: "prefs.manage",
        input: { action: "set", set: [{ key: LEVELS, ...change }], ...more },
        user: true,
        base: true,
      });
      const get: Step = {
        op: "prefs.manage",
        input: { action: "get", keys: [LEVELS] },
        user: true,
      };
      const large: Step = { op: "task.get", input: { task: "{large}" }, user: true };
      const space = await newSpace(w, "levels");
      try {
        const change = { value: "XS, S, M, XL", moves: [{ from: "L", to: "XL" }] };
        // One session for the whole sequence: each part reads the page's row in between.
        const side = backend(w.service.ops, () => space.id, outside);
        const s = side.open();
        const run = async (steps: Step[]): Promise<Answer[]> => {
          const got: Answer[] = [];
          for (const step of steps) got.push(await side.step(s, step));
          return got;
        };
        const [, before, previewed, afterPreview, keptPreview] = await run([
          {
            op: "task.add",
            input: { tasks: [{ title: "Fixture large", effort: "L" }] },
            as: "large",
            user: true,
          },
          get,
          set(change, { dry_run: true }),
          large,
          get,
        ]);
        const value = (answer: Answer | undefined) => JSON.stringify(said(answer));
        expect(previewed?.status).toBe("ok");
        expect((said(afterPreview)["task"] as { effort?: unknown }).effort).toBe("L");
        expect(value(keptPreview)).toBe(value(before));
        const row = async (ref: string) => {
          const reader = w.service.ops.spaces().find((x) => x.id === space.id)?.reader;
          if (reader === undefined) throw new Error("The space is not served");
          return (await readSnapshot(reader)).tasks.find((t) => t.ref === ref) as
            Record<string, unknown> | undefined;
        };
        const ref = String((said(afterPreview)["task"] as { ref?: unknown }).ref);
        expect((await row(ref))?.["effort"]).toBe("L");
        const levels = (answer: Answer | undefined) => {
          const [pref] = said(answer)["prefs"] as {
            value: { key: string }[];
            is_default: boolean;
          }[];
          return { keys: pref?.value.map((level) => level.key), isDefault: pref?.is_default };
        };
        const [applied, afterApply, setting] = await run([set(change), large, get]);
        expect(applied?.status).toBe("ok");
        expect((said(afterApply)["task"] as { effort?: unknown }).effort).toBe("XL");
        expect((await row(ref))?.["effort"]).toBe("XL");
        expect(levels(setting)).toEqual({ keys: ["XS", "S", "M", "XL"], isDefault: false });
        const [reset, afterReset] = await run([set({ reset: true }), get]);
        expect(reset?.status).toBe("ok");
        expect(levels(afterReset)).toEqual({ ...levels(before), isDefault: true });
        expect(levels(before).keys).toEqual(["XS", "S", "M", "L", "XL"]);
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.projects] a project an Undo took back", () => {
  test(
    "it is archived with the new level above it; what is made in it again by organize, a draft or add_project is listed with it",
    async () => {
      const got = await answers("remade", [
        organize({ action: "create", path: "Top/One" }, { user: true }),
        { op: "history.undo", input: {}, user: true },
        organize({ action: "list" }),
        organize({ action: "create", path: "Top/Two" }, { user: true }),
        organize({ action: "list", path: "Top/Two" }),
        {
          op: "task.add",
          input: { tasks: [{ title: "Filed in the archived level", under: "Top/Two" }] },
          user: true,
        },
        organize({ action: "create", path: "Side/Three" }, { user: true }),
        { op: "history.undo", input: {}, user: true },
        {
          op: "task.add",
          input: { tasks: [{ title: "Filed again", under: "Side/Three" }] },
          user: true,
        },
        manage({ action: "add_project", project: "Five", under: "Near", folder: "{dir:five}" }),
        { op: "history.undo", input: {}, user: true },
        manage({ action: "add_project", project: "Five", under: "Near", folder: "{dir:five}" }),
        organize({ action: "list" }),
      ]);
      expect(got.map((a) => a.code ?? a.status)).toEqual(got.map(() => "ok"));
      expect(pathsOf(said(got[2]))).toEqual([]);
      expect(pathsOf(said(got[3]))).toEqual(["Top (archived)", "Top/Two (in archived Top)"]);
      expect(pathsOf(said(got[4]))).toEqual(["Top/Two (in archived Top)"]);
      expect(said(got[5])["warnings"]).toEqual([
        expect.stringMatching(
          /^tasks\.0: filed below archived project p_[0-9a-z]{26}; the task is open/u,
        ),
      ]);
      expect(said(got[8])["warnings"]).toEqual([
        expect.stringMatching(
          /^tasks\.0: filed in archived project p_[0-9a-z]{26}; the task is open/u,
        ),
      ]);
      expect(said(got[11])).toMatchObject({
        result: "exists",
        owner: { path: "Near/Five" },
      });
      expect(pathsOf(said(got[12]))).toEqual(["Top (archived)", "Top/Two (in archived Top)"]);
    },
    LONG,
  );
});

describe("[S2.replay.projects] a rename to a name taken", () => {
  test(
    "a rename to another project's name in its level, in any letters and archived or not, is refused; in another level, or its own name in other letters, it is made",
    async () => {
      const rename = (path: string, to: string): Step =>
        organize({ action: "rename", path, to }, { base: true, user: true });
      const got = await answers("renamed", [
        organize({ action: "create", path: "Home/Bath" }, { user: true }),
        organize({ action: "create", path: "Home/Kitchen" }, { user: true }),
        organize({ action: "create", path: "Home/Attic" }, { user: true }),
        organize({ action: "create", path: "Garden/Bath" }, { user: true }),
        rename("Home/Kitchen", "Bath"),
        rename("Home/Kitchen", "bath"),
        organize({ action: "archive", path: "Home/Attic" }, { base: true, user: true }),
        rename("Home/Kitchen", "Attic"),
        rename("Home/Bath", "Bath"),
        rename("Home/Bath", "BATH"),
        rename("Garden/Bath", "Kitchen"),
        // The same spelling outside A to Z is the same name too.
        organize({ action: "create", path: "École" }, { user: true }),
        organize({ action: "create", path: "Atelier" }, { user: true }),
        rename("Atelier", "École"),
      ]);
      expect(got.map((a) => (a.status === "error" ? a.code : said(a)["result"]))).toEqual([
        "created",
        "created",
        "created",
        "created",
        "invalid_input",
        "invalid_input",
        "archived",
        "invalid_input",
        "no_change",
        "renamed",
        "renamed",
        "created",
        "created",
        "invalid_input",
      ]);
      // The refusal says why, at the field that named the new name, and that one only the
      // Archived list shows is archived.
      expect(said(got[4])).toMatchObject({
        message: "A project there has this name already",
        data: { issues: [{ path: "to", message: "A project there has this name already" }] },
      });
      expect(said(got[7])).toMatchObject({
        message: "A project there has this name already: it is archived",
      });
      expect(got.slice(9, 11).map((a) => (said(a)["project"] as { path: string }).path)).toEqual([
        "Home/BATH",
        "Garden/Kitchen",
      ]);
    },
    LONG,
  );
});

describe("[S2.replay.projects] a write's receipt", () => {
  test(
    "the receipt of a create names the rows it made, the level above too; of a rename, the project; of a create that found its project, none",
    async () => {
      // A new space's first run: its request IDs are known.
      const receipt = (n: number): Step => ({
        op: "receipt.get",
        input: { request: `replay-1-request-${String(n).padStart(6, "0")}` },
        user: true,
      });
      const got = await answers("receipts", [
        organize({ action: "create", path: "Home/Shed" }, { user: true }),
        receipt(1),
        organize({ action: "create", path: "Garden/Beds" }, { user: true }),
        receipt(3),
        organize({ action: "rename", path: "Home/Shed", to: "Barn" }, { base: true, user: true }),
        receipt(5),
        organize({ action: "create", path: "Home/Barn" }, { user: true }),
        receipt(7),
      ]);
      const rows = (answer: Answer | undefined) =>
        ((said(answer)["results"] ?? []) as { status: string; id: string }[]).map((r) => [
          r.status,
          r.id,
        ]);
      const group = (answer: Answer | undefined) => said(answer)["project"] as { id: string };
      // The level a create made above its project: a new project's ID too.
      const above: unknown = expect.stringMatching(/^p_/u);
      expect(said(got[1])["status"]).toBe("applied");
      expect(rows(got[1])).toEqual([
        ["created", above],
        ["created", group(got[0]).id],
      ]);
      expect(rows(got[3])).toEqual([
        ["created", above],
        ["created", group(got[2]).id],
      ]);
      expect(rows(got[5])).toEqual([["updated", group(got[4]).id]]);
      expect(said(got[6])["result"]).toBe("no_change");
      expect(said(got[7])).toMatchObject({ status: "unchanged", results: [] });
    },
    LONG,
  );
});

describe("[S2.replay.changes] tasks by who made them, when they last changed and their size", () => {
  test(
    "by:, -by: and by:agent:<name>; sort:effort both ways and with a filter, sort:size refused; updated: by day and by a date",
    async () => {
      const search = (q: string, more: Partial<Step> = {}): Step => ({
        op: "task.search",
        input: { q },
        ...more,
      });
      const got = await answers("changes", [
        {
          op: "task.add",
          input: { tasks: [{ title: "Renew the passport", effort: "M" }] },
          user: true,
        },
        { op: "task.add", input: { tasks: [{ title: "Book the van", effort: "S" }] }, as: "van" },
        { op: "task.add", input: { tasks: [{ title: "Pay the invoice", effort: "XL" }] } },
        { op: "task.add", input: { tasks: [{ title: "Call the bank" }] }, user: true },
        search("by:user"),
        search("by:agent"),
        search("-by:user", { user: true }),
        search("by:agent:nobody"),
        search("sort:effort"),
        search("sort:-effort"),
        search("sort:effort by:agent"),
        search("sort:size"),
        search("updated:today"),
        search("updated<2026-01-01"),
        { op: "task.update", input: { task: "{van}", set: { priority: 1 } }, base: true },
        search("updated>=today sort:effort"),
      ]);
      const mine = ["Call the bank", "Renew the passport"];
      const theirs = ["Book the van", "Pay the invoice"];
      const bySize = ["Book the van", "Renew the passport", "Pay the invoice", "Call the bank"];
      expect(titles(got[4]).sort()).toEqual(mine);
      expect(titles(got[5]).sort()).toEqual(theirs);
      expect(titles(got[6]).sort()).toEqual(theirs);
      expect(titles(got[7])).toEqual([]);
      expect(titles(got[8])).toEqual(bySize);
      expect(titles(got[9])).toEqual([
        "Pay the invoice",
        "Renew the passport",
        "Book the van",
        "Call the bank",
      ]);
      expect(titles(got[10])).toEqual(theirs);
      expect(got[11]).toMatchObject({ status: "error", code: "invalid_input" });
      expect(titles(got[12])).toHaveLength(4);
      expect(titles(got[13])).toEqual([]);
      expect(titles(got[15])).toEqual(bySize);
    },
    LONG,
  );
});

const two = (n: number): string => String(n).padStart(2, "0");

describe("[S2.replay.folders] many folders inside one", () => {
  test(
    "a move with more folders inside than an answer names, taken along and left: the first twenty by path, the same when it is sent again, and the tasks of one folder by their references",
    async () => {
      const got = await answers("many-folders", [
        manage({ action: "add_project", project: "Big", under: "Home", folder: "{dir:big}" }),
        {
          op: "task.add",
          input: {
            tasks: [
              ...Array.from({ length: 21 }, (_, k) => ({
                title: `Part ${two(21 - k)}`,
                folder: `{dir:big/sub${two(21 - k)}}`,
              })),
              ...Array.from({ length: 4 }, (_, k) => ({
                title: `Shared ${String(k + 1)}`,
                folder: "{dir:big/shared}",
              })),
            ],
          },
          user: true,
        },
        // Moved on disk: all of them move along. Then set elsewhere: all of them stay.
        manage(
          { action: "set", project: "Home/Big", folder: "{dir:bigger}" },
          { base: true, retry: true, moved: ["big", "bigger"] },
        ),
        manage(
          { action: "set", project: "Home/Big", folder: "{dir:big-elsewhere}" },
          { base: true, retry: true },
        ),
      ]);
      const named = (answer: Answer | undefined, key: string): string[] =>
        ((said(answer)[key] ?? []) as { folder: string }[]).map(
          (f) => f.folder.split(/[\\/]/u).at(-1) ?? "",
        );
      const first20 = [
        ...Array.from({ length: 4 }, () => "shared"),
        ...Array.from({ length: 16 }, (_, k) => `sub${two(k + 1)}`),
      ];
      expect(said(got[2])).toMatchObject({ result: "set", moved: 25 });
      expect(named(got[2], "followed")).toEqual(first20);
      expect(said(got[3])).toMatchObject({
        result: "set",
        stayed: 25,
        stayed_because: "old_folder_there",
      });
      expect(named(got[3], "kept")).toEqual(first20);
      // The tasks of one folder by their references, in order, then one task of each folder.
      const added = new Map(
        (said(got[1])["tasks"] as { title: string; ref: string }[]).map((t) => [t.title, t.ref]),
      );
      const order = (ref: string | undefined) => Number(ref?.split("-")[1]);
      const want = [
        ...["Shared 1", "Shared 2", "Shared 3", "Shared 4"]
          .map((title) => added.get(title))
          .sort((a, b) => order(a) - order(b)),
        ...Array.from({ length: 16 }, (_, k) => added.get(`Part ${two(k + 1)}`)),
      ];
      for (const [answer, key] of [
        [got[2], "followed"],
        [got[3], "kept"],
      ] as const) {
        expect(((said(answer)[key] ?? []) as { ref: string }[]).map((f) => f.ref)).toEqual(want);
      }
    },
    LONG,
  );
});

describe("[S2.replay.pages] a project's brief on a tree space", () => {
  test(
    "Undo takes back a change of a project's brief, as it does its description",
    async () => {
      const space = await newSpace(w, "brief-undo");
      try {
        const set = (texts: Record<string, string>): Step => ({
          op: "page.write",
          input: { action: "set", target: "Home/Papers", ...texts },
          base: true,
          user: true,
        });
        const played = await play(
          w,
          space,
          [
            // An add makes only a path's last level: the level above is there first.
            { op: "group.manage", input: { action: "create", path: "Home" }, user: true },
            {
              op: "task.add",
              input: { tasks: [{ title: "Renew the passport", under: "Home/Papers" }] },
              user: true,
            },
            set({ description: "Papers to keep at home." }),
            set({ brief: "Papers we keep" }),
            { op: "history.undo", input: {}, user: true },
            { op: "page.read", input: { target: "Home/Papers" } },
          ],
          outside,
        );
        expect(played.map((p) => p.answer.status)).toEqual(played.map(() => "ok"));
        expect(said(played.at(-1)?.answer)).toMatchObject({
          brief: "",
          description: "Papers to keep at home.",
        });
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.folders] a session's new task from a folder that two projects at the top of a tree share", () => {
  test(
    "it joins the project its own task is right under",
    async () => {
      const space = await newSpace(w, "bound-shared");
      try {
        const side = backend(w.service.ops, () => space.id, outside);
        const s = side.open();
        const ok = async (step: Step): Promise<Record<string, unknown>> => {
          const got = await side.step(s, step);
          expect(got.status, JSON.stringify(step.input)).toBe("ok");
          return got.said as Record<string, unknown>;
        };
        await ok(organize({ action: "create", path: "Left", folder: "{dir:b-shared}" }));
        await ok(organize({ action: "create", path: "Right", folder: "{dir:b-shared}" }));
        await ok({
          op: "task.add",
          input: { tasks: [{ title: "Mend the left side", under: "Left" }] },
          as: "t",
          user: true,
        });
        await ok({ op: "world.launch", input: { task: "{t}" }, launch: "term" });
        await ok({
          op: "world.agent",
          input: {
            launch: "{term}",
            calls: [
              [
                "task.add",
                { tasks: [{ title: "Found on the way", folder: "cwd" }], cwd: "{dir:b-shared}" },
              ],
            ],
          },
        });
        const left = await ok({ op: "task.search", input: { q: "project:Left" } });
        expect(left["total"]).toBe(2);
        const right = await ok({ op: "task.search", input: { q: "project:Right" } });
        expect(right["total"]).toBe(0);
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.changes] a restore by its change on a tree space brings back a task with the tasks below it", () => {
  test(
    "a parent and its subtask come back together and both are named, whichever of the two was made first",
    async () => {
      const machine = w.service.ops.machine.id as `m_${string}`;
      // The tree's own commands make the tasks and their steps before the service opens the space.
      const space = await newSpace(w, "subtrees", (folder, checked) => {
        const fx = openTree(checked, folder, false, undefined, { file: "space.db", machine });
        try {
          const sent = [
            fx.send("tasks.add", {
              tasks: [
                { title: "Older child" },
                { title: "Newer parent" },
                { title: "Older parent" },
              ],
            }),
            fx.send("task.move", { task: "M-1", under: "M-2" }),
            fx.send("tasks.add", { tasks: [{ title: "Newer child", under: "M-3" }] }),
          ];
          expect(sent.map((result) => result.status)).toEqual(sent.map(() => "applied"));
        } finally {
          fx.close();
        }
      });
      try {
        const tree = backend(w.service.ops, () => space.id);
        const s = tree.open();
        expect((await tree.step(s, { op: "space.status", input: {}, user: true })).status).toBe(
          "ok",
        );
        // A task out of the Trash is found by its reference; one in it is not.
        const found = async (task: string): Promise<number> => {
          const got = await tree.step(s, { op: "task.search", input: { q: `id:${task}` } });
          return (got.said as { total: number }).total;
        };
        for (const [parent, child] of [
          ["M-2", "M-1"],
          ["M-3", "M-4"],
        ] as const) {
          const trashed = await tree.step(s, {
            op: "task.delete",
            input: { tasks: [parent] },
            base: true,
            user: true,
            change: "moved",
          });
          expect(trashed.status, parent).toBe("ok");
          expect(await found(child), child).toBe(0);
          const back = await tree.step(s, {
            op: "task.delete",
            input: { restore: true, change: "{moved}" },
            base: true,
            user: true,
          });
          expect(back, parent).toMatchObject({ status: "ok", said: { result: "restored" } });
          const said = back.said as { restored: unknown[]; moved: unknown[]; already?: unknown };
          expect(said.restored).toHaveLength(2);
          expect(said.moved).toHaveLength(2);
          expect(said.already).toBeUndefined();
          for (const task of [parent, child]) expect(await found(task), task).toBe(1);
        }
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.knowledge] the learnings a tree space brought along", () => {
  test(
    "a task's learnings in its digest, its outcome and the searches; a finish takes no learnings",
    async () => {
      const lessons = ["Bring two photos", "Book the slot a month ahead"];
      const machine = w.service.ops.machine.id as `m_${string}`;
      // No entry writes a learning on a tree space: it holds those it was made with.
      const space = await newSpace(w, "learned", (folder, checked) => {
        const fx = openTree(checked, folder, false, undefined, { file: "space.db", machine });
        try {
          const sent = [
            fx.send("tasks.add", { tasks: [{ title: "Renew the passport", inbox: true }] }),
            fx.send("task.finish", { task: "M-1", outcome: "Renewed" }),
            ...lessons.map((body) => fx.send("note.add", { on: "M-1", body, kind: "learning" })),
          ];
          expect(sent.map((result) => result.status)).toEqual(sent.map(() => "applied"));
        } finally {
          fx.close();
        }
      });
      try {
        const played = await play(
          w,
          space,
          [
            { op: "task.get", input: { task: "M-1" } },
            { op: "task.get", input: { task: "M-1", sections: ["outcome"] } },
            { op: "task.search", input: { q: "has:learnings", scope: "all" } },
            { op: "task.search", input: { q: "photos", scope: "learnings" } },
            { op: "task.search", input: { q: "photos", scope: "all" } },
            {
              op: "task.finish",
              input: { task: "M-1", outcome: "Renewed", learnings: ["One more"] },
              base: true,
            },
          ],
          outside,
        );
        const [digest, outcome, has, learnings, all, refused] = played.map((p) => p.answer);
        for (const read of [digest, outcome]) {
          for (const lesson of lessons)
            expect(JSON.stringify(read?.said), lesson).toContain(lesson);
        }
        expect(titles(has)).toEqual(["Renew the passport"]);
        expect(JSON.stringify(learnings?.said)).toContain("Bring two photos");
        expect(JSON.stringify(all?.said)).toContain("Bring two photos");
        expect(refused).toMatchObject({ status: "error", code: "invalid_input" });
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

describe("[A3.3.6.mcp.skills] what a tree space's skills tell an agent is so", () => {
  test(
    "an agent is told of subtasks, of projects by their path and of project:, and that organize gives a project its folder",
    async () => {
      const space = await newSpace(w, "skills");
      try {
        const side = backend(w.service.ops, () => space.id);
        const s = side.open();
        const got = await side.step(s, {
          op: "space.status",
          input: { skills: ["working-a-task", "writing-tasks", "organizing"] },
        });
        expect(got.status).toBe("ok");
        const asked = (got.said as { asked: { text?: string }[] }).asked;
        const text = asked.map((skill) => skill.text ?? "").join("\n");
        for (const line of [
          'subtasks, "all" only when this work did them all',
          "a task's reference makes it a subtask of that task",
          "project:<path> keeps it to one project",
          "create or set_folder",
        ]) {
          expect(text, line).toContain(line);
        }
      } finally {
        await space.close();
      }
    },
    LONG,
  );

  test(
    "a project made by its path with the levels above it, a task filed by under alone, found by project:, a step under a task, a finish that asks about its open step, and a project's folder through organize",
    async () => {
      const space = await newSpace(w, "skills-true");
      try {
        const tree = backend(w.service.ops, () => space.id);
        const s = tree.open();
        const ok = async (step: Step): Promise<Record<string, unknown>> => {
          const got = await tree.step(s, step);
          expect(got.status, JSON.stringify(step.input)).toBe("ok");
          return got.said as Record<string, unknown>;
        };
        const organize = (input: Record<string, unknown>, base = true): Step => ({
          op: "group.manage",
          input,
          ...(base ? { base: true as const } : {}),
        });
        await ok(organize({ action: "create", path: "Home/Papers/Tax" }, false));
        const listed = await ok(organize({ action: "list", path: "Home" }, false));
        expect(pathsOf(listed)).toEqual(["Home", "Home/Papers", "Home/Papers/Tax"]);
        await ok({ op: "task.add", input: { tasks: [{ title: "File the return" }] }, as: "t" });
        await ok({
          op: "task.update",
          input: { task: "{t}", set: { under: "Home/Papers/Tax" } },
          base: true,
        });
        await ok({
          op: "task.update",
          input: { task: "{t}", set: { status: "blocked", inbox: false } },
          base: true,
        });
        const found = await ok({ op: "task.search", input: { q: "project:Home/Papers" } });
        expect(found["total"]).toBe(1);
        // A draft filed by under, three levels deep.
        await ok({
          op: "task.add",
          input: { tasks: [{ title: "Keep the receipts", under: "Home/Papers/Tax" }] },
        });
        const filed = await ok({ op: "task.search", input: { q: "project:Home/Papers/Tax" } });
        expect(filed["total"]).toBe(2);
        // A step, and the finish that asks what becomes of it.
        await ok({
          op: "task.add",
          input: { tasks: [{ title: "Find the form", under: "{t}" }] },
        });
        const asked = await tree.step(s, {
          op: "task.finish",
          input: { task: "{t}", outcome: "Filed" },
          base: true,
        });
        expect(asked).toMatchObject({ status: "error", code: "invalid_input" });
        await ok({
          op: "task.finish",
          input: { task: "{t}", outcome: "Filed", subtasks: "all", library: "nothing reusable" },
          base: true,
        });
        await ok(organize({ action: "move", path: "Home/Papers/Tax", to: "space" }));
        await ok(organize({ action: "rename", path: "Tax", to: "Taxes" }));
        const folder = await ok(
          organize({ action: "set_folder", path: "Taxes", folder: "{dir:a}" }),
        );
        expect(folder["result"]).toBe("folder_set");
      } finally {
        await space.close();
      }
    },
    LONG,
  );

  // Through an agent's own tools, in the text it reads: what it is told to send is what it can
  // take from an answer.
  test(
    "an agent reads each project by its path and files by one, each filing call with the as_of of its get_task; a long path; a last name made as written; a task's steps before its finish",
    async () => {
      const space = await newSpace(w, "skills-agent");
      try {
        // The agent of a task the person opened: it may write in the space.
        const person = backend(w.service.ops, () => space.id);
        const opened = person.open();
        await person.step(opened, {
          op: "task.add",
          input: { tasks: [{ title: "File the return" }] },
          as: "t",
          user: true,
        });
        const ref = opened.names.get("t") ?? "";
        const launch = await w.launch(ref, { space: space.id });
        const agent = await bridge(w, launchContext(space.id, launch));
        try {
          let sent = 0;
          const write = (op: string, input: Record<string, unknown>): Promise<string> => {
            sent += 1;
            return agent.call(op, { ...input, request_id: `skills-agent-${String(sent)}-000000` });
          };
          const refused = (op: string, input: Record<string, unknown>): Promise<string> =>
            write(op, input).then(
              () => "",
              (error: unknown) => (error instanceof Refused ? error.refusal.text : ""),
            );
          const asOf = (text: string): string => /as_of (\S+)/u.exec(text)?.[1] ?? "";
          const long = "Home/Workshop renovations/Procurement and scheduling";
          await write("group.manage", { action: "create", path: "Home/Papers/Tax" });
          await write("group.manage", { action: "create", path: long });

          const listed = await agent.call("group.manage", { action: "list", path: "Home/Papers" });
          expect(listed).toMatch(/^Home\/Papers \(0, id p_[0-9a-z]{26}\)$/mu);
          expect(listed).toMatch(/^Home\/Papers\/Tax \(0, id p_[0-9a-z]{26}\)$/mu);
          expect(listed).not.toContain("No area");
          expect(listed).toContain("2 projects");
          expect(listed).not.toContain("0 areas");

          // A level above named close to one that exists is a typo; the last name is made.
          expect(
            await refused("group.manage", { action: "create", path: "Home/Paprs/Fixture" }),
          ).toContain("one is close to it");
          expect(await write("group.manage", { action: "create", path: "Home/Paprs" })).toContain(
            "created",
          );

          // Without base the move is not taken; with the as_of of get_task it is, with the rest.
          expect(
            await refused("task.update", { task: ref, set: { under: "Home/Papers/Tax" } }),
          ).toContain("base");
          const base = asOf(await agent.call("task.get", { task: ref }));
          await write("task.update", {
            task: ref,
            set: { under: "Home/Papers/Tax", status: "blocked", inbox: false },
            base,
          });
          const filed = await agent.call("task.search", { q: 'project:"Home/Papers"' });
          expect(filed).toContain(ref);
          const moved = asOf(await agent.call("task.get", { task: ref }));
          await write("task.update", { task: ref, set: { under: long }, base: moved });
          expect(await agent.call("task.search", { q: `project:"${long}"` })).toContain(ref);

          // Its steps, each with whether it is open, stand in what the agent reads of the task.
          await write("task.add", { tasks: [{ title: "Find the form", under: ref }] });
          await write("task.add", { tasks: [{ title: "Sign it", under: ref }] });
          const read = await agent.call("task.get", { task: ref });
          expect(read).toMatch(/Under M-\d+: 2 subtasks \(2 open, 0 finished\)/u);
          expect(read).toMatch(/- M-\d+ · open · Find the form/u);
          expect(read).toMatch(/- M-\d+ · open · Sign it/u);
          const finish = { task: ref, outcome: "Filed", library: "nothing reusable" };
          expect(await refused("task.finish", { ...finish, base: asOf(read) })).toContain(
            'subtasks: "all" only if this work finished its open subtasks',
          );
          await write("task.finish", { ...finish, subtasks: "all", base: asOf(read) });
        } finally {
          await agent.close();
        }
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

const PERSON = { user: true, base: true } as const;
const undo: Step = { op: "history.undo", input: {}, user: true };
const redo: Step = { op: "history.redo", input: {}, user: true };

describe("[S2.replay.notes] the Trash's arguments and the space's text", () => {
  test(
    "a removal that names a task the space lacks refuses the whole call and leaves the known task where it is; a change beside tasks, to remove or to restore, is refused",
    async () => {
      const change = "op_0000000000000000000000000a";
      const got = await answers("trash-arguments", [
        { op: "task.add", input: { tasks: [{ title: "Old invoice" }] }, as: "a", user: true },
        { op: "task.delete", input: { tasks: ["{a}", "X-999"] }, ...PERSON, want: "not_found" },
        { op: "task.get", input: { task: "{a}" }, user: true },
        { op: "task.delete", input: { tasks: ["{a}"], change }, ...PERSON, want: "invalid_input" },
        {
          op: "task.delete",
          input: { restore: true, tasks: ["{a}"], change },
          ...PERSON,
          want: "invalid_input",
        },
        { op: "task.trash", input: {}, user: true },
      ]);
      expect(taskOf(got[2])).toMatchObject({ title: "Old invoice", lifecycle: "active" });
      expect(said(got[5])["rows"]).toEqual([]);
    },
    LONG,
  );

  test(
    "the space's text for agents, set again as it is, changes nothing",
    async () => {
      const instruct: Step = {
        op: "node.instruct",
        input: { target: "space", text: "Ask before you file a task." },
        ...PERSON,
      };
      // The space as read first: the as_of the text is set from.
      const got = await answers("space-text", [
        { op: "space.status", input: {}, user: true },
        instruct,
        instruct,
      ]);
      expect(got.slice(1).map((a) => a.code ?? said(a)["result"])).toEqual(["set", "no_change"]);
    },
    LONG,
  );
});

describe("[S2.replay.projects] a filing with Undo and Redo, and from an older read", () => {
  test(
    "a filing reads back after Undo and Redo; one from a read before it is a conflict and leaves the task where it is; a project made for a folder, undone and redone, takes the next draft from that folder",
    async () => {
      const get: Step = { op: "task.get", input: { task: "{t}" }, user: true };
      const got = await answers("filing", [
        {
          op: "task.add",
          // The later drafts make the projects the moves go in, top down: a move makes none.
          input: {
            tasks: [
              { title: "To be filed" },
              { title: "Keep the house", under: "Home" },
              { title: "Keep the deeds", under: "Home/Papers" },
            ],
          },
          as: "t",
          user: true,
          mark: "read",
        },
        {
          op: "task.update",
          input: { task: "{t}", set: { under: "Home/Papers" } },
          ...PERSON,
        },
        get,
        undo,
        get,
        redo,
        get,
        {
          op: "task.update",
          input: { task: "{t}", set: { under: "Home" } },
          user: true,
          baseOf: "read",
          want: "conflict",
        },
        get,
        {
          op: "folder.manage",
          input: { action: "add_project", project: "Shed", under: "Home", folder: "{dir:shed}" },
          user: true,
        },
        undo,
        redo,
        {
          op: "task.add",
          input: { tasks: [{ title: "In the shed", folder: "{dir:shed}" }] },
          user: true,
        },
      ]);
      const where = (answer: Answer | undefined) => {
        const { under } = taskOf(answer);
        return { under };
      };
      expect(where(got[2])).toEqual({ under: "Home/Papers" });
      expect(where(got[4])).toEqual({ under: undefined });
      expect(where(got[6])).toEqual({ under: "Home/Papers" });
      expect(where(got[8])).toEqual({ under: "Home/Papers" });
      expect(got.slice(10, 12).map((a) => said(a)["result"])).toEqual(["undone", "redone"]);
      expect((said(got[12])["tasks"] as Said[])[0]).toMatchObject({
        title: "In the shed",
        under: "Home/Shed",
      });
    },
    LONG,
  );
});

describe("[S2.replay.pages] a page's earlier version", () => {
  test(
    "the person restores a page's first version, and it reads with its first words",
    async () => {
      const body = "## Steps\n\nBring a photo.\n\n## Fees\n\nPay at the desk.";
      const got = await answers("page-version", [
        {
          op: "task.add",
          input: { tasks: [{ title: "Renew the passport", under: "Papers" }] },
          as: "t",
          user: true,
        },
        {
          op: "page.write",
          input: {
            action: "create",
            task: "{t}",
            title: "Passport",
            brief: "What to bring",
            body,
            why: "what the renewal needs",
          },
          page: "page",
        },
        {
          op: "page.write",
          input: {
            action: "edit",
            target: "{page}",
            old: "Bring a photo.",
            new: "Bring two photos.",
            why: "two",
          },
        },
        { op: "page.read", input: { target: "{page}" } },
        { op: "page.history", input: { target: "{page}" }, user: true, version: "first" },
        {
          op: "page.write",
          input: { action: "set", target: "{page}", from_seq: "{#first}" },
          ...PERSON,
        },
        { op: "page.read", input: { target: "{page}" } },
      ]);
      expect(got.map((a) => a.code ?? a.status)).toEqual(got.map(() => "ok"));
      expect(said(got[3])["body"]).toBe(body.replace("Bring a photo.", "Bring two photos."));
      expect(said(got[5])["result"]).toBe("set");
      expect(said(got[6])["body"]).toBe(body);
    },
    LONG,
  );
});

describe("[S2.replay.sources] a person's detach", () => {
  test(
    "it is no step to undo; the key then finds no task, and a capture by it is new work",
    async () => {
      const ticket = { key: "fixture:gate-1", kind: "ticket", title: "Fixture ticket" };
      const got = await answers("detach", [
        {
          op: "task.add",
          input: { tasks: [{ title: "Fix the gate", sources: [ticket] }] },
          as: "gate",
          user: true,
        },
        { op: "task.search", input: { q: "source:fixture:gate-1" }, user: true },
        {
          op: "task.update",
          input: { task: "{gate}", remove_sources: ["fixture:gate-1"] },
          ...PERSON,
        },
        { ...undo, want: "not_found" },
        { op: "task.search", input: { q: "source:fixture:gate-1" }, user: true },
        {
          op: "task.add",
          input: { tasks: [{ title: "Fix the gate, anew", sources: [ticket] }] },
          names: "Fix the gate, anew",
        },
      ]);
      expect(titles(got[1])).toEqual(["Fix the gate"]);
      expect(said(got[2])).toMatchObject({ result: "updated", fields: ["sources"] });
      expect(titles(got[4])).toEqual([]);
      expect((said(got[5])["tasks"] as Said[])[0]?.["result"]).toBe("created");
    },
    LONG,
  );
});

describe("[S2.replay.changes] Undo after a background run, and a task's history", () => {
  test(
    "an Undo of a restore a run worked on since keeps it, and says the run did",
    async () => {
      const got = await answers("run-since", [
        { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] }, as: "t" },
        { op: "task.delete", input: { tasks: ["{t}"] }, ...PERSON },
        { op: "task.delete", input: { tasks: ["{t}"], restore: true }, ...PERSON },
        { op: "world.run", input: { task: "{t}" } },
        undo,
      ]);
      expect((said(got[3])["run"] as Said | null)?.["state"]).toBe("succeeded");
      expect(said(got[4])).toMatchObject({
        result: "kept",
        newer_work: [{ by: "run" }],
      });
    },
    LONG,
  );

  test(
    "an Undo and a Redo of an edit are each a change of the task's history, by the person, and the title reads back each time",
    async () => {
      const history: Step = {
        op: "task.get",
        input: { task: "{t}", sections: ["history"] },
        user: true,
      };
      const got = await answers("history-undone", [
        {
          op: "task.add",
          input: { tasks: [{ title: "Renew the passport" }] },
          as: "t",
          user: true,
        },
        { op: "task.update", input: { task: "{t}", set: { title: "Renew both" } }, ...PERSON },
        { ...undo, reads: { task: "t", title: "Renew the passport" } },
        history,
        { ...redo, reads: { task: "t", title: "Renew both" } },
        history,
      ]);
      // An Undo or a Redo names the step it took back or made again by its sequence number.
      const lines = (answer: Answer | undefined) =>
        (said(answer)["sections"] as { history: { actor: string; what: string }[] }).history.map(
          (line) => `${line.actor}: ${line.what.replace(/ of \d+:/u, " of N:")}`,
        );
      expect(lines(got[3])).toEqual([
        "user: undo of N: task.patch title",
        "user: task.patch title",
        "user: task.create",
      ]);
      expect(lines(got[5])).toEqual([
        "user: redo of N: task.patch title",
        "user: undo of N: task.patch title",
        "user: task.patch title",
        "user: task.create",
      ]);
    },
    LONG,
  );
});

describe("[S2.replay.feed] an agent's question on the page", () => {
  test(
    "a question the bound agent asks reaches its task's row",
    async () => {
      const space = await newSpace(w, "question");
      try {
        await play(
          w,
          space,
          [
            {
              op: "task.add",
              input: { tasks: [{ title: "Fix the gate" }] },
              as: "gate",
              user: true,
            },
            { op: "world.launch", input: { task: "{gate}" }, launch: "term" },
            {
              op: "world.agent",
              input: {
                launch: "{term}",
                calls: [["entry.add", { kind: "question", text: "Which paint?" }]],
              },
            },
          ],
          outside,
        );
        const reader = w.service.ops.spaces().find((x) => x.id === space.id)?.reader;
        if (reader === undefined) throw new Error("The space is not served");
        const row = (await readSnapshot(reader)).tasks.find((t) => t.title === "Fix the gate") as
          { questions?: { text: string }[] } | undefined;
        expect(row?.questions?.map((q) => q.text)).toEqual(["Which paint?"]);
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.run] a queued run sent again", () => {
  test(
    "the same request ID queues one run, which the task's runs list once with its end",
    async () => {
      const space = await newSpace(w, "queued");
      try {
        const [added] = await play(
          w,
          space,
          [{ op: "task.add", input: { tasks: [{ title: "Look into it" }] }, user: true }],
          outside,
        );
        const ref = String((said(added?.answer)["tasks"] as { ref: string }[])[0]?.ref);
        const queue = () =>
          w.service.runs.queueTask(space.id, {
            task: ref,
            request: null,
            requestId: "fixture-queue-000001",
          });
        const first = await queue();
        const again = await queue();
        expect(again.id).toBe(first.id);
        const ended = await w.service.runs.ended(space.id, first.id);
        // The world's instance runs no agent: the run ends as failed to start.
        expect({ state: ended?.state, reason: ended?.reason }).toEqual({
          state: "failed",
          reason: "spawn_failed",
        });
        const listed = await w.service.runs.list(space.id, ref);
        expect(listed.map(({ run }) => [run.id, run.state])).toEqual([[first.id, "failed"]]);
      } finally {
        await space.close();
      }
    },
    LONG,
  );
});

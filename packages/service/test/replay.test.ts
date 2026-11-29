// The replay (piece iii): today's service requests sent through both backends, one service serving
// a space on today's writer and a tree space, and compared step by step by the strict helper
// (replay-helpers.ts): the whole answer each call got and what a reader then sees of every task any
// answer named, and of every node a read hands out. The calls are those `answers.test.ts` and its
// kin send, one family at a time: the readable cases beside the generated replay
// (replay.prop.test.ts). A step where the backends may differ names those fields and says why.
// Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { CheckedDriver, createSpace, loadDriver, DEFAULT_DRIVER } from "@ttasks/storage";
import { both, type Sequence } from "../../storage/test/both-helpers.ts";
import { openTree } from "../../storage/test/tree-helpers.ts";
import { bridge, launchContext, Refused } from "./agents.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { classSession } from "./ops-helpers.ts";
import { readBatch, readSnapshot } from "../src/http/feed.ts";
import {
  backend,
  foldersUnder,
  newSpaces,
  normal,
  REPLAY_INSTANCES,
  worldSteps,
  type Outside,
  type Session,
  type Side,
  type Step,
} from "./replay-helpers.ts";

const LONG = 180_000;
let w: ContractWorld & { root: string };
let tree: string;
let outside: Outside;

beforeAll(async () => {
  w = await contractWorld("replay", { instances: REPLAY_INSTANCES });
  outside = worldSteps(w);
  foldersUnder(join(w.root, "work", "replay"));
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const folder = join(w.root, "s", "tree");
  createSpace(checked, folder, {
    name: "Mira",
    // The prefix of the contract world's space: a status shows it.
    refPrefix: "M",
    machineId: w.service.ops.machine.id as `m_${string}`,
    ownerLabel: "user",
    tree: true,
  });
  const person = await classSession(w.home, w.path, "cli-interactive");
  try {
    const opened = (await person.call("space/open", { path: folder })) as { space: { id: string } };
    tree = opened.space.id;
  } finally {
    person.close();
  }
}, LONG);
afterAll(async () => {
  await w.close();
}, LONG);

const replay = (steps: Sequence<Step>) =>
  both(
    { today: backend(w.service.ops, () => w.space), tree: backend(w.service.ops, () => tree) },
    steps,
  );

/** The tasks family, as `answers.test.ts` sends it. */
const TASKS: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] }, as: "passport" },
  { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] }, again: 1 },
  {
    op: "task.update",
    input: { task: "{passport}", set: { title: "Renew both passports", priority: 2 } },
    base: true,
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Book the van", summary: "Before the move" }] },
    as: "van",
  },
  { op: "task.finish", input: { task: "{van}", outcome: "Booked for Monday" }, base: true },
  { op: "task.reopen", input: { task: "{van}" }, base: true, user: true },
  { op: "task.delete", input: { tasks: ["{passport}"] }, base: true, user: true },
];

const ticket = (key: string) => ({ key, kind: "ticket", title: "Fixture ticket" });

/** Captures, a lost reply after a rename, a request ID reused, a stale base and repeats. */
const AGAIN: Sequence<Step> = [
  {
    op: "task.add",
    input: {
      tasks: [{ title: "Keyed before", sources: [ticket("fixture:meanwhile-1")], log: "Asked" }],
    },
    as: "keyed",
  },
  {
    op: "task.add",
    input: {
      tasks: [{ title: "Keyed again", sources: [ticket("fixture:meanwhile-1")], log: "Asked" }],
    },
  },
  {
    op: "task.update",
    input: { task: "{keyed}", set: { title: "Keyed and renamed" } },
    base: true,
  },
  {
    op: "task.add",
    input: {
      tasks: [{ title: "Keyed again", sources: [ticket("fixture:meanwhile-1")], log: "Asked" }],
    },
    again: 2,
  },
  { op: "task.add", input: { tasks: [{ title: "Second under its ID" }] }, again: 1 },
  {
    op: "task.update",
    input: { task: "{keyed}", set: { title: "From a stale read" } },
    baseFrom: 1,
  },
  { op: "task.update", input: { task: "{keyed}", set: { priority: 1 } }, base: true },
  { op: "task.update", input: { task: "{keyed}", set: { priority: 1 } }, base: true },
  { op: "task.finish", input: { task: "{keyed}", outcome: "Answered" }, base: true, user: true },
  { op: "task.finish", input: { task: "{keyed}", outcome: "Answered" }, base: true, user: true },
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "Keyed later", sources: [ticket("fixture:meanwhile-1")], log: "Asked again" },
      ],
    },
  },
  { op: "task.delete", input: { tasks: ["{keyed}"] }, base: true, user: true },
  { op: "task.delete", input: { tasks: ["{keyed}"] }, base: true, user: true },
  { op: "task.get", input: { task: "X-999" } },
];

/** What review found the tree answered otherwise, and what `answers.test.ts` holds a write to. */
const HELD: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Plan the trip" }] }, as: "trip" },
  // A finish as dropped archives the task; its request ID reused as done is another request.
  { op: "task.finish", input: { task: "{trip}", status: "dropped" }, base: true, user: true },
  {
    op: "task.finish",
    input: { task: "{trip}", status: "done" },
    base: true,
    user: true,
    again: 2,
  },
  // A finished task is not edited by an update.
  { op: "task.update", input: { task: "{trip}", set: { title: "Edited after" } }, base: true },
  { op: "task.add", input: { tasks: [{ title: "Pay the fee" }] }, as: "fee" },
  {
    op: "task.finish",
    input: { task: "{fee}", finished: "2999-01-01T00:00:00Z" },
    base: true,
    user: true,
  },
  {
    op: "task.finish",
    input: { task: "{fee}", finished: "2020-01-01T00:00:00Z", outcome: "Paid" },
    base: true,
    user: true,
  },
  // The Trash with arguments that do not go together.
  {
    op: "task.delete",
    input: { tasks: ["{fee}"], change: "op_0000000000000000000000000a" },
    base: true,
    user: true,
  },
  // A refused batch writes nothing, and the same ID then carries the corrected batch.
  {
    op: "task.add",
    input: { tasks: [{ title: "First of two" }, { title: "Second", status: "x" }] },
  },
  { op: "task.add", input: { tasks: [{ title: "First of two" }, { title: "Second" }] }, again: 9 },
  { op: "task.add", input: { tasks: [{ title: "Same title" }, { title: "Same title" }] } },
  {
    op: "task.add",
    input: {
      tasks: [
        {
          title: "Dated",
          sources: [{ kind: "email", title: "Fixture mail", at: "2026-01-02T03:04:05Z" }],
        },
      ],
    },
    as: "dated",
  },
  // An update without its base, and an accepted ID reused on other tools, well-formed or not.
  { op: "task.update", input: { task: "{dated}", set: { title: "No base" } } },
  { op: "task.update", input: { task: "{dated}", set: { priority: 9 } }, again: 1 },
  { op: "task.reopen", input: { task: "{trip}" }, base: true, again: 1 },
  // A person's edit between a write and its retry: the retry is answered as the write was decided.
  {
    op: "task.add",
    input: { tasks: [{ title: "Call the bank", summary: "About the card" }] },
    as: "bank",
  },
  {
    op: "task.update",
    input: { task: "{bank}", set: { summary: "About the new card" } },
    base: true,
    user: true,
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Call the bank", summary: "About the card" }] },
    again: 16,
  },
];

describe("[S2.replay.tasks] today's service requests through both backends: the tasks family", () => {
  test(
    "add, a lost reply sent again, update, finish, reopen and the Trash, with what a reader then sees",
    async () => {
      await replay(TASKS);
    },
    LONG,
  );

  test(
    "captures by source with their log, a lost reply after a rename, a request ID reused, a stale base and repeats",
    async () => {
      await replay(AGAIN);
    },
    LONG,
  );

  test(
    "a finish dropped and done, a finished task's edit, a future finish, the Trash's arguments, a refused batch, a reused ID, an edit before a retry",
    async () => {
      await replay(HELD);
    },
    LONG,
  );
});

/** Notes, log entries and the person's texts, as the entry tests send them. */
const NOTES: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] }, as: "t" },
  {
    op: "entry.add",
    input: { task: "{t}", kind: "note", text: "Bring the old one", for_agents: true },
    entry: "note",
    user: true,
  },
  {
    op: "entry.add",
    input: { task: "{t}", kind: "progress", text: "Called the office" },
    entry: "log",
  },
  {
    op: "entry.add",
    input: {
      task: "{t}",
      kind: "decision",
      text: "Go in person",
      links: [{ title: "Opening hours", url: "https://example.org/hours" }],
    },
  },
  {
    op: "entry.add",
    input: { task: "{t}", kind: "note", text: "Dated", at: "2026-11-01" },
    user: true,
  },
  {
    op: "entry.add",
    input: { task: "{t}", kind: "progress", text: "For agents", for_agents: true },
  },
  {
    op: "entry.edit",
    input: { task: "{t}", entry: "{note}", text: "Bring the old one and a photo" },
    base: true,
    user: true,
  },
  {
    op: "entry.edit",
    input: { task: "{t}", entry: "{note}", text: "Bring the old one and a photo" },
    base: true,
    user: true,
  },
  { op: "note.remove", input: { task: "{t}", remove: "{note}" }, base: true, user: true },
  { op: "note.remove", input: { task: "{t}", remove: "{note}" }, base: true, user: true },
  { op: "note.remove", input: { task: "{t}", put_back: "{note}" }, base: true, user: true },
  { op: "note.remove", input: { task: "{t}" }, base: true, user: true },
  {
    op: "node.instruct",
    input: { target: "space", text: "Ask before you book anything" },
    base: true,
    user: true,
  },
  {
    op: "node.instruct",
    input: { target: "space", text: "Ask before you book anything" },
    base: true,
    user: true,
  },
];

/** A task read by its sections, a page at a time. */
const SECTIONS: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Read in sections", context: "Why it matters" }] },
    as: "s",
  },
  { op: "entry.add", input: { task: "{s}", kind: "note", text: "First note" }, user: true },
  { op: "entry.add", input: { task: "{s}", kind: "progress", text: "First step" } },
  {
    op: "task.get",
    input: {
      task: "{s}",
      sections: ["instructions", "context", "notes", "log", "sources", "outcome"],
    },
  },
  { op: "task.get", input: { task: "{s}", sections: ["log"], log_limit: 1 } },
];

/** Undo and Redo of the person's steps, and a step kept by an agent's work since. */
const HISTORY: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Fixture task the person changes" }] }, as: "mine" },
  {
    op: "task.update",
    input: { task: "{mine}", set: { summary: "Fixture summary to undo" } },
    base: true,
    user: true,
  },
  { op: "history.undo", input: {}, user: true },
  { op: "history.undo", input: {}, again: 3, user: true },
  { op: "history.redo", input: {}, user: true },
  {
    op: "task.update",
    input: { task: "{mine}", set: { summary: "An agent's change since" } },
    base: true,
  },
  { op: "history.undo", input: {}, user: true },
  { op: "task.finish", input: { task: "{mine}", outcome: "Done" }, base: true, user: true },
  { op: "history.undo", input: {}, user: true },
  { op: "history.redo", input: {}, user: true },
  { op: "history.redo", input: {}, user: true },
];

/** Several tasks to the Trash in one call, as a person selects rows, its list, and its Undo. */
const TRASH: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Old invoice" }] }, as: "a" },
  { op: "task.add", input: { tasks: [{ title: "Old receipt" }] }, as: "b" },
  { op: "task.trash", input: {}, user: true },
  { op: "task.delete", input: { tasks: ["{a}", "{b}"] }, base: true, user: true },
  { op: "task.trash", input: {}, user: true },
  { op: "task.trash", input: { limit: 1 }, user: true },
  { op: "task.delete", input: { tasks: ["{a}", "{b}"] }, base: true, user: true },
  { op: "history.undo", input: {}, user: true },
  { op: "task.delete", input: { tasks: ["{a}", "X-999"] }, base: true, user: true },
  { op: "task.delete", input: { tasks: ["{b}"] }, base: true, user: true },
  { op: "task.delete", input: { tasks: ["{a}", "{b}"] }, base: true, user: true },
];

describe("[S2.replay.notes] today's service requests through both backends: notes, texts, Undo", () => {
  test(
    "a note for agents, log entries with links, the refused forms, an edit, a removal and its put back, the space's text",
    async () => {
      await replay(NOTES);
    },
    LONG,
  );

  test(
    "several tasks to the Trash in one call, again, its Undo, one the space lacks, and one already there",
    async () => {
      await replay(TRASH);
    },
    LONG,
  );

  test(
    "a task read by its sections",
    async () => {
      await replay(SECTIONS);
    },
    LONG,
  );

  test(
    "Undo, a lost reply to it, Redo, and a step kept by an agent's work since",
    async () => {
      await replay(HISTORY);
    },
    LONG,
  );
});

/** Areas and projects named in drafts, as `answers.test.ts` and the group rules send them. */
const GROUPS: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Keyed work", sources: [ticket("fixture:groups-1")] }] },
  },
  {
    op: "task.add",
    input: {
      tasks: [
        {
          title: "Keyed work again",
          area: "Unused area",
          project: "Unused project",
          sources: [ticket("fixture:groups-1")],
        },
      ],
    },
  },
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "New in the shared project", area: "Shared area", project: "Shared project" },
      ],
    },
    as: "shared",
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Another in the area", area: "Shared area" }] },
    as: "inarea",
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "By its slugs", area: "shared-area", project: "shared-project" }] },
    as: "byslug",
  },
  { op: "task.add", input: { tasks: [{ title: "A typo", area: "Shared aera" }] } },
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "First of two", area: "Farm", project: "Barn" },
        { title: "Second of two", area: "Farm", project: "Barn" },
      ],
    },
    as: "barn",
    user: true,
  },
  { op: "task.add", input: { tasks: [{ title: "To be filed" }] }, as: "filed" },
  {
    op: "task.update",
    input: { task: "{filed}", set: { area: "Shared area", project: "Shared project" } },
    base: true,
    user: true,
  },
  {
    op: "task.update",
    input: { task: "{filed}", set: { area: "Shared area", project: "Shared project" } },
    base: true,
    user: true,
  },
  {
    op: "task.update",
    input: { task: "{filed}", set: { area: "Workshop", project: "Bench" } },
    base: true,
    user: true,
  },
  { op: "history.undo", input: {}, user: true },
  // A project's ID named beside an area it is not in.
  { op: "group.manage", input: { action: "create", path: "Desk/Ledger" }, group: "ledger" },
  {
    op: "task.add",
    input: { tasks: [{ title: "Misfiled", area: "Shared area", project: "{ledger}" }] },
  },
  {
    step: {
      op: "task.add",
      input: { tasks: [{ title: "A project alone", project: "Lone" }] },
      as: "lone",
    },
    // The one task this step adds, as its answer and its read name it, and its project's read.
    field: [
      "answer.said.tasks.0.project",
      "seen.lone.task.area",
      "seen.lone.task.project",
      "seen.lone.trail.0.kind",
      "seen.read Lone.kind",
    ],
    differs:
      "a project without an area: today's is a project, the tree's a top-level project, read as an area",
  },
];

/**
 * A task a person made in a new area, filed right after into a new project of that area: a step
 * Undo takes back, since the area it is in was made just before.
 */
const FILED: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Prune the trees", area: "Orchard" }] },
    as: "t",
    user: true,
  },
  {
    op: "task.update",
    input: { task: "{t}", set: { area: "Orchard", project: "Trees" } },
    base: true,
    user: true,
  },
  { op: "history.undo", input: { check_script: true }, user: true },
  { op: "history.redo", input: {}, user: true },
];

describe("[S2.replay.projects] today's service requests through both backends: areas and projects", () => {
  test(
    "names a found task's draft gives make nothing; new names make their groups once; slugs, a typo",
    async () => {
      await replay(GROUPS);
    },
    LONG,
  );

  test(
    "a task made in a new area and filed right after into a new project of it: Undo and Redo",
    async () => {
      await replayIn("filed", FILED);
    },
    LONG,
  );
});

const BODY = "## Steps\n\nBring a photo.\n\n## Fees\n\nPay at the desk.";

/** Pages through the request path, as `library.test.ts` sends them. */
const PAGES: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Renew the passport", area: "Home", project: "Papers" }] },
    as: "t",
    user: true,
  },
  { op: "page.write", input: { action: "create", task: "{t}", title: "Passport", why: "x" } },
  {
    op: "page.write",
    input: {
      action: "create",
      task: "{t}",
      title: "Passport",
      brief: "What to bring",
      body: BODY,
      why: "what the renewal needs",
    },
    page: "page",
  },
  { op: "page.read", input: { target: "{page}", section: "Fees" } },
  { op: "page.read", input: { target: "Home/Papers" } },
  {
    op: "page.write",
    input: { action: "edit", target: "{page}", old: "Bring a pen.", new: "Bring two.", why: "fix" },
  },
  {
    op: "page.write",
    input: {
      action: "edit",
      target: "{page}",
      old: "Bring a photo.",
      new: "Bring two photos.",
      why: "the office asks for two",
    },
  },
  {
    op: "page.write",
    input: { action: "append", target: "{page}", text: "Take a pen.", why: "pen" },
  },
  {
    op: "page.write",
    input: { action: "set", target: "{page}", title: "Passport renewal" },
    base: true,
    user: true,
  },
  { op: "page.history", input: { target: "{page}" }, user: true, version: "first" },
  // "Restore this version": the first words back, as a change of their own, and again.
  {
    op: "page.write",
    input: { action: "set", target: "{page}", from_seq: "{#first}" },
    base: true,
    user: true,
  },
  {
    op: "page.write",
    input: { action: "set", target: "{page}", from_seq: "{#first}" },
    base: true,
    user: true,
  },
  { op: "page.read", input: { target: "{page}" } },
  { op: "page.history", input: { target: "{page}" }, user: true },
  { op: "page.history", input: { target: "{page}", seq: "{#first}" }, user: true },
  {
    op: "page.write",
    input: { action: "set", target: "{page}", from_seq: 1 },
    base: true,
    user: true,
  },
  {
    op: "task.finish",
    input: { task: "{t}", outcome: "Renewed.", library: ["X-999"] },
    base: true,
  },
  {
    op: "task.finish",
    input: { task: "{t}", outcome: "Renewed.", library: ["{page}"] },
    base: true,
  },
  { op: "page.write", input: { action: "move", target: "{page}", to: "space", why: "for all" } },
  { op: "page.write", input: { action: "trash", target: "{page}", why: "the trip is off" } },
  { op: "page.read", input: { target: "{page}" } },
  { op: "page.trashed", input: {}, user: true },
  { op: "page.write", input: { action: "restore", target: "{page}", why: "back" } },
  {
    op: "page.write",
    input: { action: "set", target: "Home/Papers", description: "Papers to keep at home." },
    base: true,
    user: true,
  },
  { op: "page.history", input: { target: "Home/Papers" }, user: true },
  // A project's and an area's brief, as the pen in its screen's head sets it: again, and from a
  // stale read.
  {
    op: "page.write",
    input: { action: "set", target: "Home/Papers", brief: "Papers we keep" },
    base: true,
    user: true,
  },
  {
    op: "page.write",
    input: { action: "set", target: "Home/Papers", brief: "Papers we keep" },
    base: true,
    user: true,
  },
  {
    op: "page.write",
    input: { action: "set", target: "Home", brief: "The house" },
    base: true,
    user: true,
  },
  {
    op: "page.write",
    input: { action: "set", target: "Home/Papers", brief: "From a stale read" },
    stale: true,
    user: true,
  },
  { op: "page.read", input: { target: "Home/Papers" } },
  { op: "page.read", input: { target: "space" } },
  // A page grown past the library's budget, and back under it.
  ...[4_000, 4_000, 4_000, 4_000, 1_000].map((chars) => ({
    op: "page.write",
    input: { action: "append", target: "{page}", text: "word ".repeat(chars / 5), why: "grow" },
  })),
  {
    op: "page.write",
    input: { action: "set", target: "{page}", body: BODY, why: "split by subject" },
    base: true,
  },
];

describe("[S2.replay.pages] today's service requests through both backends: pages", () => {
  test(
    "a page made on its task's project, read by heading and by node, edited, appended, set, its history, a finish's library, moved, the Trash and back",
    async () => {
      await replay(PAGES);
    },
    LONG,
  );

  // Where the backends differ by decision: on a tree a project's brief is one of its words, as
  // its description is, so Undo takes a change of it back. Today's keeps the brief in the
  // project's own row, which is no step, and its Undo passes it over to the step before.
  test(
    "Undo takes back a project's brief on a tree space, and passes it over today",
    async () => {
      const spaces = await newSpaces(w, "brief-undo");
      const papers = async (space: string) => {
        const side = backend(w.service.ops, () => space);
        const session = await side.open();
        const set = (texts: Record<string, string>): Step => ({
          op: "page.write",
          input: { action: "set", target: "Home/Papers", ...texts },
          base: true,
          user: true,
        });
        const steps: Step[] = [
          {
            op: "task.add",
            input: { tasks: [{ title: "Renew the passport", area: "Home", project: "Papers" }] },
            user: true,
          },
          set({ description: "Papers to keep at home." }),
          set({ brief: "Papers we keep" }),
          { op: "history.undo", input: {}, user: true },
        ];
        for (const step of steps)
          expect(await side.step(session, step)).toMatchObject({ status: "ok" });
        const read = await side.step(session, {
          op: "page.read",
          input: { target: "Home/Papers" },
        });
        const { brief, description } = read.said as { brief: string; description: string };
        return { brief, description };
      };
      try {
        expect(await papers(spaces.tree)).toEqual({
          brief: "",
          description: "Papers to keep at home.",
        });
        expect(await papers(spaces.today)).toEqual({ brief: "Papers we keep", description: "" });
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

/** Dates, a star and a wait in drafts and updates, and a finished status refused. */
const DATES: Sequence<Step> = [
  {
    op: "task.add",
    input: {
      tasks: [{ title: "Pay the invoice", due: "2026-12-01", focus: true, waiting_on: "The bank" }],
    },
    as: "pay",
    user: true,
  },
  { op: "task.add", input: { tasks: [{ title: "Call the office", due: "tomorrow" }] }, as: "call" },
  { op: "task.add", input: { tasks: [{ title: "Undated", due: "someday soon" }] } },
  { op: "task.update", input: { task: "{pay}", set: { due: "+3d" } }, base: true, user: true },
  { op: "task.update", input: { task: "{pay}", set: { status: "done" } }, base: true, user: true },
  { op: "task.update", input: { task: "{pay}", set: { focus: false } }, base: true, user: true },
  {
    op: "task.update",
    input: { task: "{pay}", clear: ["due", "waiting_on"] },
    base: true,
    user: true,
  },
  {
    op: "task.update",
    input: { task: "{pay}", clear: ["due", "waiting_on"] },
    base: true,
    user: true,
  },
  { op: "task.update", input: { task: "{call}", set: { waiting_on: "A reply" } }, base: true },
];

/**
 * Work recreated from another tool keeps when it happened: when a task was created, by day and by
 * instant, when it was done, when a log entry was made; a time in the future refused.
 */
const EARLIER: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Dated by day", area: "History", created: "2025-03-04" }] },
    as: "day",
  },
  {
    op: "task.add",
    input: {
      tasks: [{ title: "Dated by instant", area: "History", created: "2025-03-04T14:05:00+01:00" }],
    },
    as: "instant",
  },
  {
    op: "task.finish",
    input: {
      task: "{instant}",
      outcome: "Shipped in the old tool.",
      finished: "2025-04-01T10:00:00Z",
    },
    base: true,
  },
  { op: "task.finished", input: {}, user: true },
  {
    op: "entry.add",
    input: { task: "{day}", kind: "evidence", text: "Measured in the old tool.", at: "2025-03-05" },
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Not yet", created: "2999-01-01" }] },
  },
  {
    op: "entry.add",
    input: { task: "{day}", kind: "evidence", text: "Later.", at: "2999-01-01" },
  },
];

describe("[S2.replay.dates] today's service requests through both backends: dates", () => {
  test(
    "a due date, a phrase and one refused; a star and a wait; a finished status refused; cleared twice",
    async () => {
      await replay(DATES);
    },
    LONG,
  );

  test(
    "when work recreated from another tool was created, done and logged, by day and by instant; a time in the future refused",
    async () => {
      await replayIn("earlier", EARLIER);
    },
    LONG,
  );
});

/** What review found the tree answered otherwise in the four families. */
const REVIEWED: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "File me" }] }, as: "f", user: true },
  // A person files a task into a new project, a script renames it, the person's guarded Undo.
  {
    op: "task.update",
    input: { task: "{f}", set: { area: "Shed", project: "Tools" } },
    base: true,
    user: true,
  },
  { op: "task.update", input: { task: "{f}", set: { title: "Renamed by a script" } }, base: true },
  { op: "history.undo", input: { check_script: true }, user: true },
  // A removed note is not edited: its words come back as they were when it is put back.
  {
    op: "entry.add",
    input: { task: "{f}", kind: "note", text: "Original words" },
    entry: "n",
    user: true,
  },
  { op: "note.remove", input: { task: "{f}", remove: "{n}" }, base: true, user: true },
  {
    op: "entry.edit",
    input: { task: "{f}", entry: "{n}", text: "Replaced" },
    base: true,
    user: true,
  },
  { op: "note.remove", input: { task: "{f}", put_back: "{n}" }, base: true, user: true },
  // A filing from a stale read.
  {
    op: "task.update",
    input: { task: "{f}", set: { area: "Shed", project: "Bench" } },
    baseFrom: 1,
  },
  // Several tasks to the Trash in the order a person selected them, and its Undo.
  { op: "task.add", input: { tasks: [{ title: "Selected second" }] }, as: "z", user: true },
  { op: "task.add", input: { tasks: [{ title: "Selected first" }] }, as: "y", user: true },
  { op: "task.delete", input: { tasks: ["{y}", "{z}"] }, base: true, user: true },
  { op: "history.undo", input: {}, user: true },
  // An area's text for agents, then its description, and the description's history.
  {
    op: "node.instruct",
    input: { target: "Shed", text: "Ask before you buy tools" },
    base: true,
    user: true,
  },
  {
    op: "page.write",
    input: { action: "set", target: "Shed", description: "Tools and seeds." },
    base: true,
    user: true,
  },
  {
    step: { op: "page.history", input: { target: "Shed" }, user: true },
    field: "answer.said.versions",
    differs:
      "today counts the texts' row its text for agents made as a first, empty version; the tree has the description's own",
  },
  // An open task reopened from a read before it was made: a conflict first, as today's.
  { op: "task.add", input: { tasks: [{ title: "Made after the read" }] }, as: "late", user: true },
  { op: "task.reopen", input: { task: "{late}" }, baseFrom: 16, user: true },
];

describe("[S2.replay.reviewed] what review found in the four families, through both backends", () => {
  test(
    "a guarded Undo after a script's change, a removed note's edit, an area's trail, a stale filing, a Trash's order",
    async () => {
      await replay(REVIEWED);
    },
    LONG,
  );
});

const search = (q: string, more: Record<string, unknown> = {}): Step => ({
  op: "task.search",
  input: { q, ...more },
  user: true,
});

/** Search by words and the filters a person and an agent use most, as the search tests send it. */
const SEARCH: Sequence<Step> = [
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "Renew the passport", summary: "Bring a photo", area: "Home", project: "Papers" },
      ],
    },
    as: "a",
    user: true,
  },
  { op: "task.add", input: { tasks: [{ title: "Pay the invoice", due: "2026-12-01" }] }, as: "b" },
  {
    op: "task.add",
    input: { tasks: [{ title: "Call the bank", focus: true, area: "Home" }] },
    as: "c",
    user: true,
  },
  { op: "task.update", input: { task: "{b}", set: { status: "waiting" } }, base: true },
  {
    op: "entry.add",
    input: { task: "{a}", kind: "note", text: "Ask about the photo booth" },
    user: true,
  },
  search("photo"),
  search("passport OR invoice"),
  search("status:waiting"),
  search("due<2026-12-05"),
  search("area:Home"),
  search("project:Papers photo"),
  search("is:inbox"),
  search("is:focus"),
  search("id:{a}"),
  search("bank -photo"),
  { op: "task.finish", input: { task: "{a}", outcome: "Renewed" }, base: true, user: true },
  search("photo"),
  search("photo", { scope: "all" }),
  search("is:completed"),
  // A task's words hold its area's and its project's names, and two words find it together.
  search("Home"),
  search("Home passport"),
  search("is:overdue"),
  search("photo", { scope: "learnings" }),
  // An agent searches too.
  { op: "task.search", input: { q: "invoice" } },
  { op: "task.search", input: { q: "id:{b}" } },
  { op: "task.finished", input: {}, user: true },
  { op: "space.status", input: {}, user: true },
  { op: "space.status", input: {} },
];

describe("[S2.replay.search] today's service requests through both backends: search", () => {
  test(
    "words, OR and a negation, status, due, area and project, the Inbox, the star, id:, a finished task by scope",
    async () => {
      await replay(SEARCH);
    },
    LONG,
  );
});

/** A backend whose reader then sees the feed: the snapshot, and the batch since the last step. */
const feedBackend = (space: () => string): Side<Step, Session & { seq: number }> => {
  const inner = backend(w.service.ops, space, outside);
  const reader = (s: Session) => {
    const found = w.service.ops.spaces().find((x) => x.id === s.space)?.reader;
    if (found === undefined) throw new Error("The space is not served");
    return found;
  };
  return {
    // From the space as it is when the sequence starts: the first batch is the first step's.
    open: async () => {
      const session = await inner.open();
      return { ...session, seq: (await readSnapshot(reader(session), undefined, 0)).cursor.seq };
    },
    step: (s, step) => inner.step(s, step),
    seen: async (s) => {
      const read = await readSnapshot(reader(s), undefined, 0);
      // Tasks at one position under different parents come in the order of their random IDs; a
      // page places each under its parent, so they are compared in the order they were made.
      const byRef = (row: { ref?: unknown }) => Number(String(row.ref).split("-")[1]);
      // Projects at one position in different areas, likewise, so nodes are compared by title.
      const snapshot = {
        ...read,
        tasks: [...read.tasks].sort((a, b) => byRef(a) - byRef(b)),
        nodes: [...read.nodes].sort((a, b) => a.title.localeCompare(b.title)),
      };
      const { batch } = await readBatch(reader(s), s.seq);
      s.seq = snapshot.cursor.seq;
      // The batch since the step before.
      return normal({ snapshot, batch }, s);
    },
    close: () => undefined,
  };
};

/** What the page's feed sends of a tree space: the tree from the tree, and each change. */
const FEED: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Fix the gate", area: "Garden", project: "Fence" }] },
    as: "gate",
    user: true,
  },
  { op: "task.add", input: { tasks: [{ title: "Water the beds", area: "Garden" }] }, as: "beds" },
  {
    op: "task.update",
    input: { task: "{beds}", set: { title: "Water the raised beds", priority: 2 } },
    base: true,
    user: true,
  },
  { op: "entry.add", input: { task: "{gate}", kind: "question", text: "Which paint?" } },
  { op: "task.finish", input: { task: "{beds}", outcome: "Watered" }, base: true, user: true },
  { op: "task.delete", input: { tasks: ["{gate}"] }, base: true, user: true },
];

const manage = (input: Record<string, unknown>, more: Partial<Step> = {}): Step => ({
  op: "folder.manage",
  input,
  user: true,
  ...more,
});

/** The feed's rows of a task with a folder of its own and one in a project with a folder. */
const FEED_FOLDERS: Sequence<Step> = [
  manage({ action: "add_project", project: "Fence", area: "Garden", folder: "{dir:fence}" }),
  {
    op: "task.add",
    input: { tasks: [{ title: "Fix the gate", area: "Garden", project: "Fence" }] },
    as: "gate",
    user: true,
  },
  { op: "task.add", input: { tasks: [{ title: "Order the paint" }] }, as: "paint", user: true },
  manage({ action: "set", task: "{paint}", folder: "{dir:paint}" }, { base: true }),
  manage({ action: "set", project: "Garden/Fence", folder: "{dir:fence-2}" }, { base: true }),
  manage({ action: "clear", task: "{paint}" }, { base: true }),
  manage({ action: "clear", project: "Garden/Fence" }, { base: true }),
];

/** How a setting is sent unless a step says otherwise: by the person, from the latest read. */
const PERSON: Partial<Step> = { user: true, base: true };

const prefs = (input: Record<string, unknown>, how: Partial<Step> = { user: true }): Step => ({
  op: "prefs.manage",
  input,
  ...how,
});
const setPref = (
  key: string,
  change: Record<string, unknown>,
  how: Partial<Step> = PERSON,
  rest: Record<string, unknown> = {},
): Step => prefs({ action: "set", set: [{ key, ...change }], ...rest }, how);

const LEVELS = "tasks.effort_scale";
const WINDOW = "tasks.dedupe_window_days";

/** The feed's settings and the rows of the tasks a change of levels moves. */
const FEED_PREFS: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Fixture large", effort: "L" }, { title: "Fixture small" }] },
    user: true,
  },
  setPref(WINDOW, { value: 14 }),
  setPref(LEVELS, { value: "XS, S, M, XL", moves: [{ from: "L", to: "XL" }] }),
  setPref(WINDOW, { reset: true }),
];

describe("[S2.replay.feed] the feed of both backends: the snapshot and each batch", () => {
  test(
    "the tree of areas and projects, a task's row, a question waiting, a finish and the Trash",
    async () => {
      // A space of each backend of its own: the feed sends all of a space, and the order of what
      // other sequences left at one position or one instant is chance.
      const spaces = await newSpaces(w, "feed");
      try {
        await both(
          { today: feedBackend(() => spaces.today), tree: feedBackend(() => spaces.tree) },
          FEED,
        );
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );

  test(
    "a task's row with its project's folder and with its own, as each is set, changed and cleared",
    async () => {
      const spaces = await newSpaces(w, "feed-folders");
      try {
        await both(
          { today: feedBackend(() => spaces.today), tree: feedBackend(() => spaces.tree) },
          FEED_FOLDERS,
        );
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );

  test(
    "a setting changed and reset, and the row of a task a change of levels moved",
    async () => {
      const spaces = await newSpaces(w, "feed-prefs");
      try {
        await both(
          { today: feedBackend(() => spaces.today), tree: feedBackend(() => spaces.tree) },
          FEED_PREFS,
        );
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

/** Folders on a project and a task, as the page and the folder tests send them. */
const FOLDERS: Sequence<Step> = [
  manage({ action: "add_project", project: "Holder", area: "Home", folder: "{dir:held}" }),
  // Another project for the same folder names the first, and its lost reply is answered again.
  manage({ action: "add_project", project: "Second", area: "Home", folder: "{dir:held}" }),
  manage(
    { action: "add_project", project: "Second", area: "Home", folder: "{dir:held}" },
    { again: 2 },
  ),
  // Asked again under a new ID: the project of that name in that area has the folder already.
  manage({ action: "add_project", project: "Second", area: "Home", folder: "{dir:held}" }),
  // A project named after its folder, in a new area.
  manage({ action: "add_project", area: "Garden", folder: "{dir:shed}" }),
  // A draft's folder files it: in the one project that has it, with a folder of its own when it
  // is inside the project's; in none when two projects share it.
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "On the bench", folder: "{dir:shed/bench}" },
        { title: "In the shed", folder: "{dir:shed}" },
        { title: "Inside the held folder", folder: "{dir:held/inner}" },
      ],
    },
    user: true,
  },
  { op: "task.add", input: { tasks: [{ title: "Sorted later" }] }, as: "t" },
  manage({ action: "set", task: "{t}", folder: "{dir:held/own}" }, { base: true }),
  // An agent's draft in its working folder, and its search from there.
  {
    op: "task.add",
    input: { tasks: [{ title: "From the shed", folder: "cwd" }], cwd: "{dir:shed}" },
    as: "cwd",
  },
  { op: "task.search", input: { q: "on:cwd", cwd: "{dir:shed}" } },
  { op: "task.search", input: { q: "on:this-machine" }, user: true },
  { op: "task.search", input: { q: "folder:cwd", cwd: "{dir:held}" } },
  { op: "task.search", input: { q: "has:folder" }, user: true },
  // A project's folder set elsewhere: the folders inside the old one stay, and are named.
  manage({ action: "set", project: "Home/Holder", folder: "{dir:elsewhere}" }, { base: true }),
  // The person moved a folder on disk, then says where it is: the folders inside it move along.
  manage(
    { action: "set", project: "Garden/shed", folder: "{dir:barn}" },
    { base: true, moved: ["shed", "barn"] },
  ),
  {
    op: "task.update",
    input: { task: "{t}", set: { folder: "{dir:own}" } },
    base: true,
    user: true,
  },
  { op: "task.update", input: { task: "{t}", clear: ["folder"] }, base: true, user: true },
  { op: "task.update", input: { task: "{t}", clear: ["folder"] }, base: true, user: true },
  manage({ action: "clear", task: "{cwd}" }, { base: true }),
  manage({ action: "clear", project: "Holder" }, { base: true }),
  manage({ action: "clear", project: "Holder" }, { base: true }),
  // A project's folder set from a read before its last change is a conflict.
  manage({ action: "set", project: "Second", folder: "{dir:second}" }, { base: true }),
  manage({ action: "set", project: "Second", folder: "{dir:third}" }, { stale: true }),
  // A folder that is not there, and a project the space lacks.
  manage({ action: "set", project: "Second", folder: "{dir:held}/missing" }, { base: true }),
  manage({ action: "set", project: "Nowhere", folder: "{dir:held}" }, { base: true }),
  // A project made for a folder is one step: its Undo, and its Redo. Undone, the project is
  // archived and keeps its folder, which another project made for that folder then names.
  manage({ action: "add_project", project: "Tried", area: "Home", folder: "{dir:tried}" }),
  { op: "history.undo", input: {}, user: true },
  { op: "history.redo", input: {}, user: true },
  { op: "history.undo", input: {}, user: true },
  manage({ action: "add_project", project: "Again", area: "Home", folder: "{dir:tried}" }),
  { op: "task.add", input: { tasks: [{ title: "Tried here", folder: "{dir:tried}" }] } },
];

const organize = (input: Record<string, unknown>, more: Partial<Step> = {}): Step => ({
  op: "group.manage",
  input,
  ...more,
});

/**
 * A project's folder through organize, as an agent sets one: made with it, given to a project
 * that exists, changed and cleared. Paths of two levels, which both storages have.
 */
const ORGANIZE_FOLDERS: Sequence<Step> = [
  organize({ action: "create", path: "Home/Holder", folder: "{dir:o-held}" }),
  // Asked again it changes nothing; with another folder it is refused.
  organize({ action: "create", path: "Home/Holder", folder: "{dir:o-held}" }),
  organize({ action: "create", path: "Home/Holder", folder: "{dir:o-other}" }),
  // A project that exists takes its first folder, and is told who else has it.
  organize({ action: "create", path: "Home/Second" }),
  organize({ action: "create", path: "Home/Second", folder: "{dir:o-held}" }, { retry: true }),
  // A project in a new area, from the agent's working folder.
  organize({ action: "create", path: "Garden/Shed", folder: "cwd", cwd: "{dir:o-shed}" }),
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "On the bench", folder: "{dir:o-shed/bench}" },
        { title: "In the shed", folder: "{dir:o-shed}" },
        { title: "Inside the held folder", folder: "{dir:o-held/inner}" },
      ],
    },
  },
  // Set elsewhere: the folders inside the old one stay, and are named.
  organize(
    { action: "set_folder", path: "Home/Holder", folder: "{dir:o-elsewhere}" },
    { base: true },
  ),
  // The person moved the folder on disk, then the agent says where it is: what is inside moves along.
  organize(
    { action: "set_folder", path: "Garden/Shed", folder: "{dir:o-barn}" },
    { base: true, moved: ["o-shed", "o-barn"] },
  ),
  // From a read before its last change it is a conflict.
  organize({ action: "set_folder", path: "Home/Second", folder: "{dir:o-second}" }, { base: true }),
  organize({ action: "set_folder", path: "Home/Second", folder: "{dir:o-third}" }, { stale: true }),
  // A folder that is not there, a folder on an action that takes none, and none where one is needed.
  organize(
    { action: "set_folder", path: "Home/Second", folder: "{dir:o-held}/missing" },
    { base: true },
  ),
  organize({ action: "archive", path: "Home/Second", folder: "{dir:o-held}" }, { base: true }),
  organize({ action: "set_folder", path: "Home/Second" }, { base: true }),
  organize({ action: "clear_folder", path: "Home/Holder" }, { base: true }),
  organize({ action: "clear_folder", path: "Home/Holder" }, { base: true }),
  // The create that found the folder there, its reply lost, sent again after the clear: answered
  // as it was, and nothing is set again.
  organize({ action: "create", path: "Home/Holder", folder: "{dir:o-held}" }, { again: 2 }),
  // A project made for a folder is one step: its Undo, and its Redo.
  organize({ action: "create", path: "Home/Tried", folder: "{dir:o-tried}" }, { user: true }),
  { op: "history.undo", input: {}, user: true },
  { op: "history.redo", input: {}, user: true },
  { op: "task.add", input: { tasks: [{ title: "Tried here", folder: "{dir:o-tried}" }] } },
  { op: "task.search", input: { q: "has:folder" }, user: true },
];

describe("[S2.replay.folders] today's service requests through both backends: folders", () => {
  test(
    "organize makes a project with its folder, gives one that exists its first, changes one with what is inside it and clears one; refusals, a conflict, Undo and Redo",
    async () => {
      await replayIn("organize-folders", ORGANIZE_FOLDERS);
    },
    LONG,
  );

  test(
    "a project made for a folder, another for the same folder, drafts filed by their folders, an agent's working folder, a project's folder set elsewhere and moved on disk, a task's set and cleared, a stale set, Undo and Redo",
    async () => {
      await replay(FOLDERS);
    },
    LONG,
  );

  test(
    "projects at the top, named in what a folder write did; a project made in an archived one says so; a plain create that found its project keeps its receipt",
    async () => {
      await replayIn("top-projects", TOP);
    },
    LONG,
  );
});

/**
 * Projects at the top, as every project of a tree space's first level is: made for a folder,
 * another for the same folder, one inside it, the first set elsewhere and the second moved on
 * disk. A project made in an archived area by both writes. A plain create that found its project,
 * its lost reply answered again after an Undo.
 */
const TOP: Sequence<Step> = [
  manage({ action: "add_project", project: "Holder", folder: "{dir:held}" }),
  manage({ action: "add_project", project: "Second", folder: "{dir:held}" }),
  manage({ action: "add_project", project: "Inner", folder: "{dir:held/inner}" }),
  manage({ action: "set", project: "Holder", folder: "{dir:elsewhere}" }, { base: true }),
  manage(
    { action: "set", project: "Second", folder: "{dir:barn}" },
    { base: true, moved: ["held", "barn"] },
  ),
  { op: "task.add", input: { tasks: [{ title: "Old work", area: "Old" }] }, user: true },
  {
    step: organize({ action: "archive", path: "Old" }, { base: true }),
    field: "answer.said.group.kind",
    differs: "a group at the top: today's is an area, the tree's a project",
  },
  organize({ action: "create", path: "Old/New" }),
  manage({ action: "add_project", project: "Newer", area: "Old", folder: "{dir:newer}" }),
  organize({ action: "create", path: "Home/Shed" }, { user: true }),
  organize({ action: "create", path: "Home/Shed" }, { user: true }),
  { op: "history.undo", input: {}, user: true },
  organize({ action: "create", path: "Home/Shed" }, { again: 11, user: true }),
  // An agent's draft from inside a top project's folder joins it.
  {
    step: {
      op: "task.add",
      input: { tasks: [{ title: "From inside", folder: "cwd" }], cwd: "{dir:held/inner/deep}" },
      as: "inside",
    },
    field: [
      "answer.said.tasks.0.project",
      "seen.inside.task.area",
      "seen.inside.task.project",
      "seen.inside.trail.0.kind",
      "seen.read Inner.kind",
    ],
    differs:
      "a project without an area: today's is a project, the tree's a top-level project, read as an area",
  },
];

/**
 * The person's new project taken back by Undo is archived, with the new area or project above it.
 * What is made in it again, by organize, a draft's group or add_project, is listed with it, as in
 * that archived level, also in a list of it alone.
 */
const REMADE: Sequence<Step> = [
  organize({ action: "create", path: "Top/One" }, { user: true }),
  { op: "history.undo", input: {}, user: true },
  organize({ action: "list" }),
  organize({ action: "create", path: "Top/Two" }, { user: true }),
  {
    step: organize({ action: "create", path: "Top" }, { user: true }),
    field: "answer.said.group.kind",
    differs: "a group at the top: today's is an area, the tree's a project",
  },
  organize({ action: "list" }),
  organize({ action: "list", path: "Top/Two" }),
  {
    op: "task.add",
    input: { tasks: [{ title: "Filed in the archived level", area: "Top", project: "Two" }] },
    user: true,
  },
  organize({ action: "create", path: "Side/Three" }, { user: true }),
  { op: "history.undo", input: {}, user: true },
  {
    op: "task.add",
    input: { tasks: [{ title: "Filed again", area: "Side", project: "Three" }] },
    as: "filed",
    user: true,
  },
  organize({ action: "create", path: "Far/Four" }, { user: true }),
  { op: "history.undo", input: {}, user: true },
  {
    op: "task.update",
    input: { task: "{filed}", set: { area: "Far", project: "Four" } },
    base: true,
    user: true,
  },
  manage({ action: "add_project", project: "Five", area: "Near", folder: "{dir:five}" }),
  { op: "history.undo", input: {}, user: true },
  manage({ action: "add_project", project: "Five", area: "Near", folder: "{dir:five}" }),
  organize({ action: "list" }),
];

describe("[S2.replay.projects] today's service requests through both backends: a project an Undo took back", () => {
  test(
    "a new project an Undo took back is archived; what is made in it again by organize, a draft or add_project is listed with it",
    async () => {
      await replayIn("remade", REMADE);
    },
    LONG,
  );
});

/**
 * A project renamed to the name of another in its area, in other letters too, of one archived
 * there, and to its own name: each is renamed, as today's renames it.
 */
const RENAMED: Sequence<Step> = [
  organize({ action: "create", path: "Home/Bath" }, { user: true }),
  organize({ action: "create", path: "Home/Kitchen" }, { user: true }),
  organize({ action: "create", path: "Home/Attic" }, { user: true }),
  organize({ action: "create", path: "Garden/Bath" }, { user: true }),
  organize({ action: "rename", path: "Home/Kitchen", to: "Bath" }, { base: true, user: true }),
  organize({ action: "rename", path: "Home/Kitchen", to: "bath" }, { base: true, user: true }),
  organize({ action: "archive", path: "Home/Attic" }, { base: true, user: true }),
  organize({ action: "rename", path: "Home/Kitchen", to: "Attic" }, { base: true, user: true }),
  organize({ action: "rename", path: "Home/Bath", to: "Bath" }, { base: true, user: true }),
];

describe("[S2.replay.projects] today's service requests through both backends: a rename to a name taken", () => {
  test(
    "a rename to another project's name in its area, in other letters, of an archived one, and to its own",
    async () => {
      await replayIn("renamed", RENAMED);
    },
    LONG,
  );
});

/**
 * A write's receipt, as the page asks for it when a reply is slow: the rows a create made, the
 * level above it too, the project a rename acted on, and none of a create that found its project.
 * Each sequence of a new space is its first run there, so its request IDs are known.
 */
const RECEIPTS: Sequence<Step> = [
  organize({ action: "create", path: "Home/Shed" }, { user: true }),
  { op: "receipt.get", input: { request: "replay-1-request-000001" }, user: true },
  organize({ action: "create", path: "Garden/Beds" }, { user: true }),
  { op: "receipt.get", input: { request: "replay-1-request-000003" }, user: true },
  organize({ action: "rename", path: "Home/Shed", to: "Barn" }, { base: true, user: true }),
  { op: "receipt.get", input: { request: "replay-1-request-000005" }, user: true },
  organize({ action: "create", path: "Home/Barn" }, { user: true }),
  { op: "receipt.get", input: { request: "replay-1-request-000007" }, user: true },
];

describe("[S2.replay.projects] today's service requests through both backends: a write's receipt", () => {
  test(
    "the receipt of a create names the rows it made, the level above too; of a rename, the project; of a create that found its project, none",
    async () => {
      await replayIn("receipts", RECEIPTS);
    },
    LONG,
  );
});

/** A sequence in a new space of each backend: what it sets is the space's, for every later read. */
async function replayIn(name: string, steps: Sequence<Step>): Promise<void> {
  const spaces = await newSpaces(w, name);
  try {
    await both(
      {
        today: backend(w.service.ops, () => spaces.today, outside),
        tree: backend(w.service.ops, () => spaces.tree, outside),
      },
      steps,
    );
  } finally {
    await spaces.close();
  }
}

const two = (n: number): string => String(n).padStart(2, "0");

/**
 * More folders inside a moved one than an answer names, made in another order than their paths,
 * and four tasks that share one folder: the answer names the first twenty by path, the tasks of
 * one folder by their references, and the same ones when the request is sent again.
 */
const MANY: Sequence<Step> = [
  manage({ action: "add_project", project: "Big", area: "Home", folder: "{dir:big}" }),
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
];

describe("[S2.replay.folders] a session's new task from a folder that two projects at the top of a tree share", () => {
  test(
    "it joins the project its own task is right under",
    async () => {
      const spaces = await newSpaces(w, "bound-shared");
      try {
        const side = backend(w.service.ops, () => spaces.tree, outside);
        const s = await side.open();
        try {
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
          const left = await ok({ op: "task.search", input: { q: "in:Left" } });
          expect(left["total"]).toBe(2);
          const right = await ok({ op: "task.search", input: { q: "in:Right" } });
          expect(right["total"]).toBe(0);
        } finally {
          side.close(s);
        }
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.folders] today's service requests through both backends: many folders inside one", () => {
  test(
    "a move with more folders inside than an answer names, taken along and left: the same twenty by path when it is sent again, and the tasks of one folder by their references",
    async () => {
      await replayIn("many-folders", MANY);
    },
    LONG,
  );
});

/** A space's settings, as the settings page and `prefs-set.test.ts` send them. */
const PREFS: Sequence<Step> = [
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "Fixture small", effort: "S" },
        { title: "Fixture medium", effort: "M" },
        { title: "Fixture large", effort: "L" },
      ],
    },
    as: "small",
  },
  { op: "task.finish", input: { task: "{small}", outcome: "Done" }, base: true, user: true },
  prefs({ action: "describe" }),
  prefs({ action: "get" }),
  prefs({ action: "get", keys: ["tasks.*"] }, {}),
  // A number: set, its lost reply, the same value again, by an agent, from a stale read, reset.
  setPref(WINDOW, { value: 14 }),
  setPref(WINDOW, { value: 14 }, { ...PERSON, again: 6 }),
  setPref(WINDOW, { value: 14 }),
  setPref(WINDOW, { value: 7 }, { base: true }),
  setPref(WINDOW, { value: 60 }, { user: true, baseFrom: 5 }),
  setPref(WINDOW, { value: "21" }),
  setPref(WINDOW, { reset: true }),
  setPref(WINDOW, { reset: true }),
  // The levels: one added by name, the list reordered, and a task on the new level.
  setPref(LEVELS, { value: "XS, S, M, L, XL, Two weeks" }),
  setPref(LEVELS, { value: "S, XS, M, L, XL, Two weeks" }),
  { op: "task.add", input: { tasks: [{ title: "Fixture long", effort: "Two weeks" }] } },
  { op: "task.add", input: { tasks: [{ title: "Fixture huge", effort: "XXL" }] } },
  // A draft that finds its task by its source is held to the space's sizes and statuses too.
  { op: "task.add", input: { tasks: [{ title: "Keyed", sources: [ticket("fixture:prefs-1")] }] } },
  {
    op: "task.add",
    input: { tasks: [{ title: "Keyed", effort: "XXL", sources: [ticket("fixture:prefs-1")] }] },
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Keyed", status: "parked", sources: [ticket("fixture:prefs-1")] }] },
  },
  { op: "task.search", input: { q: 'effort:"Two weeks"' } },
  // A level dropped while tasks hold it: refused with how many, previewed with its move, then
  // done, the tasks moving with it; and a level renamed by its move.
  setPref(LEVELS, { value: "XS, S, M, XL, Two weeks" }),
  setPref(LEVELS, { value: "XS, S, M, XL, Two weeks", moves: [{ from: "L", to: "XL" }] }, PERSON, {
    dry_run: true,
  }),
  setPref(LEVELS, { value: "XS, S, M, XL, Two weeks", moves: [{ from: "L", to: "XL" }] }),
  setPref(LEVELS, { value: "XS, Small, M, XL", moves: [{ from: "S", to: "Small" }] }),
  setPref(LEVELS, {
    value: "XS, Small, M, XL",
    moves: [
      { from: "S", to: "Small" },
      { from: "Two weeks", to: null },
    ],
  }),
  prefs({ action: "get", keys: [LEVELS] }),
  // A change of a setting is no step of the person's: Undo takes the step before it, the finish.
  { op: "history.undo", input: {}, user: true },
  { op: "history.redo", input: {}, user: true },
  // The whole value with its base: a change in between is a conflict, not written over.
  setPref(LEVELS, {
    value: [{ key: "Quick", time: { amount: 15, unit: "minutes" } }, { key: "M" }],
  }),
  setPref(LEVELS, { value: "XS, M" }, { user: true, baseFrom: 23 }),
  setPref(LEVELS, { reset: true, moves: [{ from: "Quick", to: "XS" }] }),
  // What a build fixes, a key no build has, a value that does not fit, a name too long.
  setPref("tasks.statuses", { value: "open,parked,waiting" }),
  setPref("tasks.dedupe_window", { value: 3 }),
  setPref(WINDOW, { value: "soon" }),
  setPref(LEVELS, { value: "XS, A level with a far too long name" }),
  { op: "space.status", input: {}, user: true },
];

const mail = (key: string) => ({ key, kind: "email", title: "Fixture mail" });
const sourcesOf = (task: string): Step => ({
  op: "task.get",
  input: { task: `{${task}}`, sections: ["sources", "log"] },
});

/**
 * Captures by more than one key, what a match takes (`on_existing`), and a task's sources added,
 * detached and put back: the task each key finds is read after every change.
 */
const SOURCES: Sequence<Step> = [
  // A ticket and the mail about it: either key finds the task again, and so do both.
  {
    op: "task.add",
    input: {
      tasks: [
        {
          title: "Fix the gate",
          sources: [ticket("fixture:gate-1"), mail("fixture:gate-mail-1")],
          log: "Reported",
        },
      ],
    },
    as: "gate",
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Gate again", sources: [mail("fixture:gate-mail-1")] }] },
  },
  {
    op: "task.add",
    input: {
      tasks: [
        {
          title: "Gate, both again",
          sources: [mail("fixture:gate-mail-1"), ticket("fixture:gate-1")],
          log: "Asked twice",
        },
      ],
    },
  },
  sourcesOf("gate"),
  // A known key with a new one is new work: the known key goes with it as a plain reference.
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "Paint the gate", sources: [ticket("fixture:gate-1"), ticket("fixture:gate-2")] },
      ],
    },
    as: "paint",
  },
  sourcesOf("paint"),
  // The same draft again finds the task it made.
  {
    op: "task.add",
    input: {
      tasks: [
        { title: "Paint the gate", sources: [ticket("fixture:gate-1"), ticket("fixture:gate-2")] },
      ],
    },
  },
  // What a match takes: the draft's sources, so its new key finds the task from then on.
  {
    op: "task.add",
    input: {
      tasks: [
        {
          title: "Gate with its order",
          on_existing: "add_sources",
          sources: [mail("fixture:gate-mail-1"), ticket("fixture:gate-order-1")],
          log: "Ordered the hinge",
        },
      ],
    },
  },
  sourcesOf("gate"),
  {
    op: "task.add",
    input: { tasks: [{ title: "Order", sources: [ticket("fixture:gate-order-1")] }] },
  },
  // A new task whatever the key matches: the key stays with the task that holds it.
  {
    op: "task.add",
    input: {
      tasks: [
        {
          title: "Another gate",
          on_existing: "create_new",
          sources: [mail("fixture:gate-mail-1")],
        },
      ],
    },
    as: "other",
  },
  sourcesOf("other"),
  { op: "task.add", input: { tasks: [{ title: "Mail", sources: [mail("fixture:gate-mail-1")] }] } },
  // A task's sources on an update: added, detached by its key, and what a capture then finds.
  {
    op: "task.update",
    input: { task: "{gate}", add_sources: [ticket("fixture:gate-3")] },
    base: true,
  },
  { op: "task.add", input: { tasks: [{ title: "Three", sources: [ticket("fixture:gate-3")] }] } },
  { op: "task.update", input: { task: "{gate}", remove_sources: ["fixture:gate-3"] }, base: true },
  { op: "task.update", input: { task: "{gate}", remove_sources: ["fixture:gate-3"] }, base: true },
  sourcesOf("gate"),
  {
    op: "task.add",
    input: { tasks: [{ title: "Three, anew", sources: [ticket("fixture:gate-3")] }] },
    as: "three",
  },
  // Put back while another open task holds the key is refused; once that one is finished, it is not.
  {
    op: "task.update",
    input: { task: "{gate}", put_back_sources: ["fixture:gate-3"] },
    base: true,
  },
  { op: "task.finish", input: { task: "{three}", outcome: "Done" }, base: true, user: true },
  {
    op: "task.update",
    input: { task: "{gate}", put_back_sources: ["fixture:gate-3"] },
    base: true,
  },
  sourcesOf("gate"),
  sourcesOf("three"),
  {
    op: "task.add",
    input: { tasks: [{ title: "Three, again", sources: [ticket("fixture:gate-3")] }] },
  },
  // Without a base, a detach is held to the link as it was read; an unknown name is refused.
  { op: "task.update", input: { task: "{gate}", remove_sources: ["fixture:gate-order-1"] } },
  { op: "task.update", input: { task: "{gate}", remove_sources: ["fixture:none"] }, base: true },
  {
    op: "task.update",
    input: {
      task: "{gate}",
      remove_sources: ["fixture:gate-1"],
      put_back_sources: ["fixture:gate-1"],
    },
    base: true,
  },
  // A person's detach is no step of theirs to undo: Undo takes back the finish before it.
  {
    op: "task.update",
    input: { task: "{gate}", remove_sources: ["fixture:gate-1"] },
    base: true,
    user: true,
  },
  { op: "history.undo", input: {}, user: true },
  sourcesOf("gate"),
  { op: "history.redo", input: {}, user: true },
  sourcesOf("gate"),
  { op: "task.search", input: { q: "source:fixture:gate-2" } },
  { op: "task.search", input: { q: "source:fixture:gate-1" } },
  { op: "task.search", input: { q: "has:sources" } },
  // The Trash: a task there holds no key. Restored, it takes back the keys no other open task
  // holds by then, and the one that went elsewhere stays there.
  { op: "task.delete", input: { tasks: ["{paint}"] }, base: true, user: true },
  {
    op: "task.add",
    input: { tasks: [{ title: "Two", sources: [ticket("fixture:gate-2")] }] },
    as: "two",
  },
  sourcesOf("two"),
  { op: "task.delete", input: { tasks: ["{paint}"], restore: true }, base: true, user: true },
  sourcesOf("paint"),
  {
    op: "task.add",
    input: { tasks: [{ title: "Two again", sources: [ticket("fixture:gate-2")] }] },
  },
  { op: "task.delete", input: { tasks: ["{two}"] }, base: true, user: true },
  { op: "task.delete", input: { tasks: ["{two}"], restore: true }, base: true, user: true },
  {
    op: "task.add",
    input: { tasks: [{ title: "Two once more", sources: [ticket("fixture:gate-2")] }] },
  },
  // A draft's source that says other things than the one the space holds is named as differing.
  {
    op: "task.add",
    input: {
      tasks: [
        {
          title: "Renamed ticket",
          on_existing: "add_sources",
          sources: [
            { key: "fixture:gate-2", kind: "ticket", title: "Another title", who: "Tomas" },
          ],
        },
      ],
    },
  },
  // A key two open tasks hold: a capture of it asks which.
  {
    op: "task.update",
    input: { task: "{gate}", add_sources: [ticket("fixture:gate-2")] },
    base: true,
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Which", sources: [ticket("fixture:gate-2")], log: "Asked" }] },
  },
  sourcesOf("gate"),
  // A finish with a follow-up of the same ticket: new work, never the task just finished. The
  // next capture of the ticket finds the follow-up.
  {
    op: "task.add",
    input: { tasks: [{ title: "Fence", sources: [ticket("fixture:gate-5")] }] },
    as: "fence",
  },
  {
    op: "task.finish",
    input: {
      task: "{fence}",
      outcome: "Fenced",
      follow_ups: [{ title: "Paint the fence", sources: [ticket("fixture:gate-5")] }],
    },
    base: true,
    user: true,
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Fence again", sources: [ticket("fixture:gate-5")] }] },
  },
  sourcesOf("fence"),
  // A task finished before, and finished again with a follow-up of its ticket: the request says
  // the task is done, so the follow-up is new work also when the finish changes nothing.
  {
    op: "task.add",
    input: { tasks: [{ title: "Latch", sources: [ticket("fixture:gate-6")] }] },
    as: "latch",
  },
  { op: "task.finish", input: { task: "{latch}", outcome: "Latched" }, base: true, user: true },
  {
    op: "task.finish",
    input: {
      task: "{latch}",
      outcome: "Latched",
      follow_ups: [{ title: "Oil the latch", sources: [ticket("fixture:gate-6")] }],
    },
    base: true,
  },
  {
    op: "task.add",
    input: { tasks: [{ title: "Latch again", sources: [ticket("fixture:gate-6")] }] },
  },
  sourcesOf("latch"),
  // A restore that left a key with the task that took it is a step: Undo puts the task back in
  // the Trash, and Redo brings it back without the key again.
  {
    op: "task.add",
    input: { tasks: [{ title: "Hinge", sources: [ticket("fixture:gate-7")] }] },
    as: "hinge",
  },
  { op: "task.delete", input: { tasks: ["{hinge}"] }, base: true, user: true },
  {
    op: "task.add",
    input: { tasks: [{ title: "Hinge, anew", sources: [ticket("fixture:gate-7")] }] },
  },
  { op: "task.delete", input: { tasks: ["{hinge}"], restore: true }, base: true, user: true },
  { op: "history.undo", input: {}, user: true },
  { op: "task.trash", input: {}, user: true },
  { op: "task.get", input: { task: "{hinge}", sections: ["history"] }, user: true },
  { op: "history.redo", input: {}, user: true },
  { op: "task.get", input: { task: "{hinge}", sections: ["history"] }, user: true },
  sourcesOf("hinge"),
  {
    op: "task.add",
    input: { tasks: [{ title: "Hinge again", sources: [ticket("fixture:gate-7")] }] },
  },
];

/**
 * What a space knows: a task's notes, questions and pages, found by `has:` and by a search of the
 * library, and a finish that names the pages it updated.
 */
const KNOWLEDGE: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Renew the passport", area: "Home", log: "Booked the slot" }] },
    as: "passport",
  },
  { op: "task.add", input: { tasks: [{ title: "Book the van", area: "Home" }] }, as: "van" },
  {
    op: "entry.add",
    input: { task: "{passport}", kind: "note", text: "Bring two photos" },
    user: true,
  },
  { op: "entry.add", input: { task: "{van}", kind: "question", text: "Which size of van?" } },
  {
    op: "page.write",
    input: {
      action: "create",
      task: "{passport}",
      title: "Passports",
      brief: "What a renewal needs",
      body: "Photos must be recent.\n\nBook the slot a month ahead.",
      why: "what the renewal needs",
    },
    page: "page",
  },
  { op: "task.search", input: { q: "has:notes" } },
  { op: "task.search", input: { q: "has:notes" }, user: true },
  { op: "task.search", input: { q: "has:questions" } },
  { op: "task.search", input: { q: "has:learnings", scope: "all" } },
  { op: "task.search", input: { q: "photos", scope: "library" } },
  { op: "task.search", input: { q: "slot OR photos", scope: "library" } },
  { op: "task.search", input: { q: "nothing-of-this", scope: "library" } },
  { op: "task.search", input: { q: "photos", scope: "learnings" } },
  // A finish names the pages it updated, or says there were none.
  {
    op: "task.finish",
    input: { task: "{passport}", outcome: "Renewed", library: ["{page}"] },
    base: true,
  },
  {
    op: "task.finish",
    input: { task: "{van}", outcome: "Booked", library: "nothing reusable" },
    base: true,
  },
  { op: "task.get", input: { task: "{passport}", sections: ["outcome"] } },
  { op: "task.search", input: { q: "photos", scope: "library" } },
  { op: "task.search", input: { q: "has:questions", scope: "finished" } },
];

describe("[S2.replay.sources] today's service requests through both backends: sources", () => {
  test(
    "a capture by two keys found by either; a known key with a new one; a match that takes the draft's sources; a new task whatever matches; sources added, detached and put back on an update; Undo and Redo; the search by a key; the Trash",
    async () => {
      await replayIn("sources", SOURCES);
    },
    LONG,
  );
});

/** Who made a task, when it last changed, and the order by size. */
const CHANGES: Sequence<Step> = [
  {
    op: "task.add",
    input: { tasks: [{ title: "Renew the passport", effort: "M" }] },
    as: "passport",
    user: true,
  },
  { op: "task.add", input: { tasks: [{ title: "Book the van", effort: "S" }] }, as: "van" },
  { op: "task.add", input: { tasks: [{ title: "Pay the invoice", effort: "XL" }] }, as: "invoice" },
  { op: "task.add", input: { tasks: [{ title: "Call the bank" }] }, as: "bank", user: true },
  { op: "task.search", input: { q: "by:user" } },
  { op: "task.search", input: { q: "by:agent" } },
  { op: "task.search", input: { q: "-by:user" }, user: true },
  { op: "task.search", input: { q: "by:agent:nobody" } },
  { op: "task.search", input: { q: "sort:effort" } },
  { op: "task.search", input: { q: "sort:-effort" } },
  { op: "task.search", input: { q: "sort:effort by:agent" } },
  { op: "task.search", input: { q: "sort:size" } },
  { op: "task.search", input: { q: "updated:today" } },
  { op: "task.search", input: { q: "updated<2026-01-01" } },
  { op: "task.update", input: { task: "{van}", set: { priority: 1 } }, base: true },
  { op: "task.search", input: { q: "updated>=today sort:effort" } },
];

const trashOf = (tasks: string[], change: string): Step => ({
  op: "task.delete",
  input: { tasks: tasks.map((task) => `{${task}}`) },
  base: true,
  user: true,
  change,
});
const bringBack = (change: string): Step => ({
  op: "task.delete",
  input: { restore: true, change: `{${change}}` },
  base: true,
  user: true,
});

/**
 * Restore by change: what one move to the Trash took comes back together, as the Trash's own
 * button does it, and only what is still there from that move.
 */
const RESTORED: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Renew the passport", area: "Home" }] }, as: "a" },
  { op: "task.add", input: { tasks: [{ title: "Book the van" }] }, as: "b" },
  { op: "task.add", input: { tasks: [{ title: "Pay the invoice" }] }, as: "c" },
  trashOf(["a", "b"], "first"),
  trashOf(["c"], "second"),
  { op: "task.trash", input: {}, user: true },
  bringBack("first"),
  { op: "task.trash", input: {}, user: true },
  // Again: nothing of that change is in the Trash any more.
  bringBack("first"),
  // A task that went to the Trash again by a later change stays with that one.
  trashOf(["a"], "third"),
  bringBack("first"),
  bringBack("third"),
  // One task of two brought back by its name: the change still brings back the other.
  trashOf(["a", "b"], "fourth"),
  { op: "task.delete", input: { tasks: ["{a}"], restore: true }, base: true, user: true },
  bringBack("fourth"),
  // What is no move to the Trash, what the space does not hold, and the forms that are refused.
  { op: "task.update", input: { task: "{a}", set: { priority: 1 } }, base: true, user: true },
  {
    op: "task.delete",
    input: { restore: true, change: "op_0000000000000000000000000a" },
    base: true,
    user: true,
  },
  {
    op: "task.delete",
    input: { restore: true, change: "{second}", tasks: ["{c}"] },
    base: true,
    user: true,
  },
  { op: "task.delete", input: { change: "{second}" }, base: true, user: true },
  bringBack("second"),
  { op: "task.search", input: { q: "passport OR van OR invoice" } },
];

const undo: Step = { op: "history.undo", input: {}, user: true };
const redo: Step = { op: "history.redo", input: {}, user: true };
const historyOf = (task: string): Step => ({
  op: "task.get",
  input: { task: `{${task}}`, sections: ["history"] },
  user: true,
});

/** A task's history after an Undo and a Redo of each kind of step: what each commit did, by name. */
const UNDONE: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] }, as: "t", user: true },
  {
    op: "task.update",
    input: { task: "{t}", set: { title: "Renew both" } },
    base: true,
    user: true,
  },
  undo,
  historyOf("t"),
  redo,
  { op: "task.finish", input: { task: "{t}", outcome: "Renewed" }, base: true, user: true },
  undo,
  historyOf("t"),
  redo,
  historyOf("t"),
  { op: "task.reopen", input: { task: "{t}" }, base: true, user: true },
  undo,
  historyOf("t"),
  // Open again, then dropped with an outcome, reopened, and the reopen undone: an archive and a
  // wrap-up of its own.
  { op: "task.reopen", input: { task: "{t}" }, base: true, user: true },
  {
    op: "task.finish",
    input: { task: "{t}", status: "dropped", outcome: "Not needed" },
    base: true,
    user: true,
  },
  { op: "task.reopen", input: { task: "{t}" }, base: true, user: true },
  undo,
  historyOf("t"),
  { op: "task.get", input: { task: "{t}", sections: ["outcome"] }, user: true },
  redo,
  historyOf("t"),
  { op: "task.delete", input: { tasks: ["{t}"] }, base: true, user: true },
  undo,
  { op: "task.delete", input: { tasks: ["{t}"] }, base: true, user: true },
  { op: "task.delete", input: { tasks: ["{t}"], restore: true }, base: true, user: true },
  undo,
  redo,
  historyOf("t"),
  {
    op: "entry.add",
    input: { task: "{t}", kind: "note", text: "Bring two photos" },
    user: true,
    entry: "n",
  },
  { op: "note.remove", input: { task: "{t}", remove: "{n}" }, base: true, user: true },
  undo,
  { op: "task.update", input: { task: "{t}", set: { area: "Home" } }, base: true, user: true },
  undo,
  redo,
  historyOf("t"),
];

/**
 * A background run on a task is work on it: an Undo that would take the task out of sight keeps
 * its step, and says the run worked on it.
 */
const RUN_SINCE: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] }, as: "t" },
  { op: "task.delete", input: { tasks: ["{t}"] }, base: true, user: true },
  { op: "task.delete", input: { tasks: ["{t}"], restore: true }, base: true, user: true },
  { op: "world.run", input: { task: "{t}" } },
  undo,
  historyOf("t"),
  { op: "task.trash", input: {}, user: true },
  { op: "task.finish", input: { task: "{t}", outcome: "Renewed" }, base: true, user: true },
  { op: "task.reopen", input: { task: "{t}" }, base: true, user: true },
  { op: "world.run", input: { task: "{t}" } },
  undo,
  historyOf("t"),
];

describe("[S2.replay.changes] a restore by its change on a tree space brings back a task with the tasks below it", () => {
  test(
    "a parent and its subtask come back together and both are named, whichever of the two was made first",
    async () => {
      const machine = w.service.ops.machine.id as `m_${string}`;
      // Today's storage has no subtasks to compare with, and no entry makes one yet: the tree's
      // own commands do, before the service opens the space.
      const spaces = await newSpaces(w, "subtrees", (folder, checked) => {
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
        const tree = backend(w.service.ops, () => spaces.tree);
        const s = await tree.open();
        try {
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
          tree.close(s);
        }
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.changes] an Undo after a background run", () => {
  test(
    "a restore and a reopen a run worked on since are kept, and name the run",
    async () => {
      await replayIn("run-since", RUN_SINCE);
    },
    LONG,
  );
});

describe("[S2.replay.changes] a task's history after Undo and Redo", () => {
  test(
    "what each commit did, by its name: an edit, a finish, a reopen, a dropped task, the Trash, a restore, a note taken back and a filing, each undone and some done again",
    async () => {
      await replayIn("undone", UNDONE);
    },
    LONG,
  );
});

describe("[S2.replay.changes] today's service requests through both backends: changes", () => {
  test(
    "a restore by its change: what one move took, again, a task a later move took, one already back by its name, and the refused forms",
    async () => {
      await replayIn("restored", RESTORED);
    },
    LONG,
  );

  test(
    "tasks by who made them, by when they last changed, and in the order of their size",
    async () => {
      await replayIn("changes", CHANGES);
    },
    LONG,
  );
});

describe("[S2.replay.knowledge] today's service requests through both backends: what a space knows", () => {
  test(
    "a task's notes and questions by has:, the library searched by words, and a finish that names the pages it updated or none",
    async () => {
      await replayIn("knowledge", KNOWLEDGE);
    },
    LONG,
  );
});

/** What a reader asks of a task's learnings: its digest, its outcome, and the searches. */
const LEARNED: Sequence<Step> = [
  { op: "task.get", input: { task: "M-1" } },
  { op: "task.get", input: { task: "M-1", sections: ["outcome"] } },
  { op: "task.search", input: { q: "has:learnings", scope: "all" } },
  { op: "task.search", input: { q: "photos", scope: "learnings" } },
  { op: "task.search", input: { q: "photos", scope: "library" } },
  { op: "task.search", input: { q: "photos", scope: "all" } },
];

describe("[S2.replay.knowledge] the learnings a space holds read the same on both backends", () => {
  test(
    "a task's learnings in its digest, its outcome and the searches: today's from a finish, a tree's as it brought them along; a finish that gives learnings on a tree space is told to give library",
    async () => {
      const lessons = ["Bring two photos", "Book the slot a month ahead"];
      const machine = w.service.ops.machine.id as `m_${string}`;
      // No entry writes a learning on a tree space: it holds those it was made with.
      const spaces = await newSpaces(w, "learned", (folder, checked) => {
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
        const today = backend(w.service.ops, () => spaces.today);
        const made = await today.open();
        try {
          for (const step of [
            { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] } },
            {
              op: "task.finish",
              input: { task: "M-1", outcome: "Renewed", learnings: lessons },
              base: true as const,
            },
          ]) {
            expect((await today.step(made, step)).status).toBe("ok");
          }
        } finally {
          today.close(made);
        }
        await both(
          {
            today: backend(w.service.ops, () => spaces.today),
            tree: backend(w.service.ops, () => spaces.tree),
          },
          LEARNED,
        );
        const tree = backend(w.service.ops, () => spaces.tree);
        const s = await tree.open();
        try {
          const refused = await tree.step(s, {
            op: "task.finish",
            input: { task: "M-1", outcome: "Renewed", learnings: ["One more"] },
            base: true,
          });
          expect(refused).toMatchObject({ status: "error", code: "invalid_input" });
          const said = refused.said as { message: string; hint: string };
          expect(said.message).toBe(
            "This space keeps its lessons in pages, and a finish takes no learnings.",
          );
          expect(said.hint).toContain("write_page");
          expect(said.hint).toContain('library: "nothing reusable"');
        } finally {
          tree.close(s);
        }
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

describe("[A3.3.6.mcp.skills] a skill's text in a space of each storage", () => {
  test(
    "an agent of a tree space is told of steps, of projects by their path and of in:; one of a space on today's storage is told of none it would be refused",
    async () => {
      const spaces = await newSpaces(w, "skills");
      try {
        const read = async (space: string): Promise<string> => {
          const side = backend(w.service.ops, () => space);
          const s = await side.open();
          try {
            const got = await side.step(s, {
              op: "space.status",
              input: { skills: ["working-a-task", "writing-tasks", "organizing"] },
            });
            expect(got.status).toBe("ok");
            const asked = (got.said as { asked: { text?: string }[] }).asked;
            return asked.map((skill) => skill.text ?? "").join("\n");
          } finally {
            side.close(s);
          }
        };
        const [today, tree] = [await read(spaces.today), await read(spaces.tree)];
        const treeOnly = [
          'subtasks, "all" only when this work did them all',
          "a task's reference makes it a step of that task",
          "in:<path> keeps a search to one project",
        ];
        for (const line of treeOnly) {
          expect(tree, line).toContain(line);
          expect(today, line).not.toContain(line);
        }
        // organize gives a project its folder on both.
        expect(today).toContain("create or set_folder");
        expect(tree).toContain("create or set_folder");
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

describe("[A3.3.6.mcp.skills] what a tree space's skills tell an agent is so", () => {
  test(
    "a project made by its path with the levels above it, a task filed by under alone, found by in:, a step under a task, a finish that asks about its open step, and a project's folder through organize",
    async () => {
      const spaces = await newSpaces(w, "skills-true");
      try {
        const tree = backend(w.service.ops, () => spaces.tree);
        const s = await tree.open();
        try {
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
          expect(listed["paths"]).toEqual(["Home", "Home/Papers", "Home/Papers/Tax"]);
          await ok({ op: "task.add", input: { tasks: [{ title: "File the return" }] }, as: "t" });
          await ok({
            op: "task.update",
            input: { task: "{t}", under: "Home/Papers/Tax" },
            base: true,
          });
          await ok({
            op: "task.update",
            input: { task: "{t}", set: { status: "waiting", inbox: false } },
            base: true,
          });
          const found = await ok({ op: "task.search", input: { q: "in:Home/Papers" } });
          expect(found["total"]).toBe(1);
          // A draft filed by under, three levels deep.
          await ok({
            op: "task.add",
            input: { tasks: [{ title: "Keep the receipts", under: "Home/Papers/Tax" }] },
          });
          const filed = await ok({ op: "task.search", input: { q: "in:Home/Papers/Tax" } });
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
          tree.close(s);
        }
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );

  // Through an agent's own tools, in the text it reads: what it is told to send is what it can
  // take from an answer.
  test(
    "an agent reads each project by its path and files by one, each filing call with the as_of of its get_task; a long path; a last name made as written; a task's steps before its finish",
    async () => {
      const spaces = await newSpaces(w, "skills-agent");
      try {
        // The agent of a task the person opened: it may write in the space.
        const person = backend(w.service.ops, () => spaces.tree);
        const opened = await person.open();
        await person.step(opened, {
          op: "task.add",
          input: { tasks: [{ title: "File the return" }] },
          as: "t",
          user: true,
        });
        const ref = opened.names.get("t") ?? "";
        const launch = await w.launch(ref, { space: spaces.tree });
        const agent = await bridge(w, launchContext(spaces.tree, launch));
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

          // Without base the move is not taken; with the as_of of get_task both calls are.
          expect(await refused("task.update", { task: ref, under: "Home/Papers/Tax" })).toContain(
            "base",
          );
          const base = asOf(await agent.call("task.get", { task: ref }));
          await write("task.update", { task: ref, under: "Home/Papers/Tax", base });
          await write("task.update", {
            task: ref,
            set: { status: "waiting", inbox: false },
            base,
          });
          const filed = await agent.call("task.search", { q: 'in:"Home/Papers"' });
          expect(filed).toContain(ref);
          const moved = asOf(await agent.call("task.get", { task: ref }));
          await write("task.update", { task: ref, under: long, base: moved });
          expect(await agent.call("task.search", { q: `in:"${long}"` })).toContain(ref);

          // Its steps, each with whether it is open, stand in what the agent reads of the task.
          await write("task.add", { tasks: [{ title: "Find the form", under: ref }] });
          await write("task.add", { tasks: [{ title: "Sign it", under: ref }] });
          const read = await agent.call("task.get", { task: ref });
          expect(read).toContain("Subtasks (2 of 2)");
          expect(read).toMatch(/M-\d+ open: Find the form/u);
          expect(read).toMatch(/M-\d+ open: Sign it/u);
          const finish = { task: ref, outcome: "Filed", library: "nothing reusable" };
          expect(await refused("task.finish", { ...finish, base: asOf(read) })).toContain(
            'subtasks: "all" only if this work finished its open subtasks',
          );
          await write("task.finish", { ...finish, subtasks: "all", base: asOf(read) });
        } finally {
          await agent.close();
        }
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.prefs] today's service requests through both backends: preferences", () => {
  test(
    "the keys and their values; a number set, sent again, by an agent, from a stale read and reset; the levels added to, reordered, dropped with and without a move, previewed and renamed; Undo, which leaves a setting as it is",
    async () => {
      await replayIn("prefs", PREFS);
    },
    LONG,
  );
});

const open = (input: Record<string, unknown>, more: Partial<Step> = {}): Step => ({
  op: "launch.open",
  input,
  user: true,
  ...more,
});

/** Copy and what an agent then reads: the brief, the pack, the launch's task, history and notes. */
const OPEN: Sequence<Step> = [
  {
    op: "task.add",
    input: {
      tasks: [{ title: "Fix the gate", context: "It sticks.", area: "Garden", project: "Fence" }],
    },
    as: "gate",
    user: true,
  },
  {
    op: "entry.add",
    input: { task: "{gate}", kind: "note", text: "Use the green paint", for_agents: true },
    entry: "note",
    user: true,
  },
  { op: "entry.add", input: { task: "{gate}", kind: "progress", text: "Sanded the hinge" } },
  // Copy: the pointer brief, its lost reply, with words, and the context pack.
  open({ task: "{gate}" }, { launch: "copied" }),
  open({ task: "{gate}" }, { again: 4 }),
  open({ task: "{gate}", text: "Start with the latch" }),
  open({ task: "{gate}", pack: true }),
  open({ task: "X-999" }),
  open({ task: "{gate}", instance: "no-such-app" }),
  // What the agent reads with the brief's reference, and by the task.
  { op: "task.get", input: { launch: "{copied}" } },
  { op: "task.get", input: { launch: "{copied}", sections: ["notes", "log"] } },
  { op: "task.get", input: { launch: "LZZZZZ" } },
  { op: "task.get", input: { task: "{gate}", notes: ["{note}"] }, user: true },
  { op: "task.update", input: { task: "{gate}", set: { priority: 2 } }, base: true },
  { op: "task.finish", input: { task: "{gate}", outcome: "It swings" }, base: true },
  { op: "task.get", input: { task: "{gate}", sections: ["history"] }, user: true },
  { op: "activity.list", input: {}, user: true },
  { op: "activity.list", input: { limit: 2 }, user: true },
  { op: "receipt.get", input: { request: "replay-1-request-000004" }, user: true },
  // Open in a terminal: the session it leaves, what its agent reads, and the task found by it.
  { op: "task.add", input: { tasks: [{ title: "Oil the hinge" }] }, as: "hinge", user: true },
  { op: "world.launch", input: { task: "{hinge}" }, launch: "term" },
  { op: "task.get", input: { launch: "{term}" } },
  // The launch's agent in its app: bound to the task, it reads it, logs on it and adds a task.
  {
    op: "world.agent",
    input: {
      launch: "{term}",
      calls: [
        ["task.get", {}],
        ["entry.add", { kind: "progress", text: "Oiled the top hinge" }],
        ["task.add", { tasks: [{ title: "Buy more oil" }] }],
        ["space.status", {}],
      ],
    },
  },
  { op: "task.search", input: { q: "is:bound" }, user: true },
  { op: "space.status", input: {}, user: true },
  { op: "task.delete", input: { tasks: ["{hinge}"] }, base: true, user: true },
];

/** A background run to its end, and what it leaves on its task. */
const RUN: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Look into the export" }] }, as: "t", user: true },
  { op: "world.run", input: { task: "{t}" } },
  { op: "world.runs", input: { task: "{t}" } },
  { op: "task.get", input: { task: "{t}", sections: ["history", "log"] }, user: true },
  { op: "activity.list", input: {}, user: true },
  // `ttasks run` as a person starts one: queued with the machine's instance, and asked again.
  { op: "world.queue", input: { task: "{t}", request: "Look into it" } },
  { op: "world.queue", input: { task: "{t}", request: "Look into it" }, again: 6 },
  { op: "world.queue", input: { task: "X-999" } },
  { op: "task.finish", input: { task: "{t}", outcome: "Read" }, base: true, user: true },
  { op: "world.queue", input: { task: "{t}" } },
  { op: "world.runs", input: { task: "{t}" } },
];

/** The feed's rows of a task that was copied and one that is open in a terminal. */
const FEED_OPEN: Sequence<Step> = [
  { op: "task.add", input: { tasks: [{ title: "Fix the gate" }] }, as: "gate", user: true },
  open({ task: "{gate}" }),
  { op: "world.launch", input: { task: "{gate}" }, launch: "term" },
  { op: "task.get", input: { launch: "{term}" } },
  {
    op: "world.agent",
    input: {
      launch: "{term}",
      calls: [
        ["entry.add", { kind: "question", text: "Which paint?" }],
        ["task.add", { tasks: [{ title: "Buy the paint" }] }],
      ],
    },
  },
];

describe("[S2.replay.open] today's service requests through both backends: Open and what it leaves", () => {
  test(
    "Copy, its lost reply, with words and as a pack; the launch's task read by its reference; a task's notes by reference and its history; the activity of agents",
    async () => {
      await replayIn("open", OPEN);
    },
    LONG,
  );
});

describe("[S2.replay.feed] the feed of both backends: Open", () => {
  test(
    "a task's row once it was copied, opened in a terminal and read by its agent",
    async () => {
      const spaces = await newSpaces(w, "feed-open");
      try {
        await both(
          { today: feedBackend(() => spaces.today), tree: feedBackend(() => spaces.tree) },
          FEED_OPEN,
        );
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

describe("[S2.replay.run] a background run through both backends", () => {
  test(
    "a run queued, started and ended with its answer; a task's runs listed; what the run leaves in the task's history and the feed",
    async () => {
      const spaces = await newSpaces(w, "run");
      try {
        await both(
          { today: feedBackend(() => spaces.today), tree: feedBackend(() => spaces.tree) },
          RUN,
        );
      } finally {
        await spaces.close();
      }
    },
    LONG,
  );
});

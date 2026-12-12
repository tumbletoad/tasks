// The generated replay: random ordinary sequences of the calls of the families, each on a new tree
// space, so the sequences are not the ones a person thought of. A write is sometimes sent twice
// under one request ID, its second answer held to the first, and sometimes from a stale base; every
// task an answer names is read after each step, and every node a read hands out. After every step
// the tree's own checks run, and a refusal, a retry and a Redo are held to what they promise; once
// a sequence is done its readable files are held to a fresh render (replay-helpers.ts `play`).
//
// The vocabulary is the list of step makers below, one per call.
//
// CI runs a fixed list of seeds, 13 sequences each (`SEEDS`). A failure prints its seed; FC_SEED
// runs one seed and FC_RUNS sets how many sequences it runs. The nightly deep job runs a new seed
// with 300.
//
// The named sequences (`NAMED`) are held, every answer, refusal and read, and once each is done
// the feed's batch of the whole space, each task's history and the activity list, to a transcript
// the repository keeps (testkit's transcript.ts, `transcripts/replay/named.jsonl`): the clocks are
// pinned, so a later build that answers anything otherwise fails at the first line that differs.
// TTASKS_RECORD=1 writes it again; TTASKS_TRANSCRIPTS=<folder> writes or holds it there. A
// generated sequence is held to its invariants alone, and is read once it is done.
// Fixture text only.
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, onTestFailed, test } from "vitest";
import { AppError } from "@ttasks/contracts";
import { decodeReceipt } from "@ttasks/storage";
import { AGENT_CHANGE_TASKS, readBatch, readSnapshot } from "../src/http/feed.ts";
import { opCall, type OpsHost } from "../src/ops/index.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import {
  foldersUnder,
  newSpace,
  play,
  refsIn,
  REPLAY_INSTANCES,
  USER,
  seeded,
  worldSteps,
  type Outside,
  type Played,
  type ReplaySpace,
  type Step,
} from "./replay-helpers.ts";
import { Normaliser, Transcript } from "../../testkit/src/transcript.ts";

/** The nightly deep job's 300 sequences take minutes. */
const LONG = process.env["TTASKS_DEEP"] === "1" ? 3_600_000 : 600_000;
let w: ContractWorld & { root: string };
let outside: Outside;

/**
 * The clock the writers, launching and the calls decide by: each sequence starts on Wednesday
 * 2 December 2026 at 10:00 UTC, and each step a minute later than the one before.
 */
const clock = new SharedArrayBuffer(8);
const now = new Float64Array(clock);
const START = Date.parse("2026-12-02T10:00:00Z");
let pinned: OpsHost;

beforeAll(async () => {
  now[0] = START;
  w = await contractWorld("replay-prop", { instances: REPLAY_INSTANCES, clock });
  pinned = { ...w.service.ops, now: () => now[0] ?? START, timeZone: () => "UTC" };
  outside = worldSteps(w);
  foldersUnder(join(w.root, "work", "replay"));
}, LONG);
afterAll(async () => {
  await w.close();
}, LONG);

/**
 * The seeds CI runs, the same every run, so a pull request that changes nothing here never meets
 * a new sequence by chance: those run wide by hand, and one a run found. FC_SEED runs one seed of
 * its own; the nightly deep job (TTASKS_DEEP=1) runs a new seed with 300 sequences.
 */
const SEEDS = [271828, 99991, 424242, 1001, 55555, 1900855630];
const DEEP = process.env["TTASKS_DEEP"] === "1";

/** The names steps give what they make, and refer to: a name nothing made yet is not found. */
const TASKS = ["t0", "t1", "t2", "t3"] as const;
const ENTRIES = ["e0", "e1", "e2"] as const;
const PAGES = ["g0", "g1"] as const;

const task = fc.constantFrom(...TASKS);
const entry = fc.constantFrom(...ENTRIES);
const page = fc.constantFrom(...PAGES);
const title = fc.constantFrom(
  "Renew the passport",
  "Fix the gate",
  "Pay the invoice",
  "Call the bank",
);
const words = fc.constantFrom(
  "Bring a photo",
  "Ask the office",
  "Paint it green",
  "Done by Friday",
);
/** A size a task takes: levels a space has at first, and one only a changed list has. */
const size = fc.constantFrom("S", "M", "XL", "Huge");
/** Where a draft goes: a project by its path, at the top or one level down. */
const group = fc.constantFrom(
  {},
  { under: "Home" },
  { under: "Garden" },
  { under: "Home/Papers" },
  { under: "Garden/Fence" },
);
const who = fc.record({ user: fc.boolean() }).map((r) => (r.user ? { user: true as const } : {}));
/** How a write is sent: from the latest read or a stale one, once or twice. */
const sent = fc.record({ stale: fc.boolean(), retry: fc.boolean() }).map((r) => ({
  base: true as const,
  ...(r.stale ? { stale: true as const } : {}),
  ...(r.retry ? { retry: true as const } : {}),
}));

/** The keys captures name: few, so drafts and tasks meet each other's. */
const KEYS = ["fixture:gen-1", "fixture:gen-2", "fixture:gen-3"] as const;
const key = fc.constantFrom(...KEYS);
/** A source by its key, at times with other words than the one the space holds. */
const keyed = fc.record({ key, renamed: fc.boolean() }).map((r) => ({
  key: r.key,
  kind: "ticket",
  title: r.renamed ? "Fixture ticket, renamed" : "Fixture ticket",
}));

/** When earlier work happened, as an agent that recreates it from another tool says it. */
const earlier = fc.option(fc.constantFrom("2025-03-04", "2025-03-04T14:05:00+01:00"), {
  nil: undefined,
  freq: 4,
});

const add = fc
  .record({
    as: task,
    title,
    group,
    created: earlier,
    due: fc.option(fc.constantFrom("2026-12-01", "tomorrow"), { nil: undefined }),
    focus: fc.boolean(),
    waiting: fc.option(fc.constantFrom("The bank", "A reply"), { nil: undefined }),
    effort: fc.option(size, { nil: undefined }),
    sources: fc.array(keyed, { maxLength: 2 }),
    // What a match takes: mostly nothing more, as a draft that says nothing asks.
    existing: fc.oneof(
      { weight: 3, arbitrary: fc.constant(undefined) },
      { weight: 1, arbitrary: fc.constantFrom("return", "add_sources", "create_new") },
    ),
    log: fc.option(words, { nil: undefined }),
    who,
    retry: fc.boolean(),
  })
  .map((r): Step => ({
    op: "task.add",
    input: {
      tasks: [
        {
          title: r.title,
          ...r.group,
          ...(r.created === undefined ? {} : { created: r.created }),
          ...(r.due === undefined ? {} : { due: r.due }),
          ...(r.focus ? { focus: true } : {}),
          ...(r.waiting === undefined ? {} : { blocked_on: r.waiting }),
          ...(r.effort === undefined ? {} : { effort: r.effort }),
          ...(r.sources.length === 0 ? {} : { sources: r.sources }),
          ...(r.existing === undefined ? {} : { on_existing: r.existing }),
          ...(r.log === undefined ? {} : { log: r.log }),
        },
      ],
    },
    as: r.as,
    ...r.who,
    ...(r.retry ? { retry: true } : {}),
  }));

const update = fc
  .record({
    task,
    change: fc.oneof(
      title.map((t) => ({ set: { title: t } })),
      words.map((t) => ({ set: { brief: t } })),
      fc.integer({ min: 1, max: 4 }).map((p) => ({ set: { priority: p } })),
      fc.constantFrom("open", "blocked").map((st) => ({ set: { status: st } })),
      group.map((g) => ({ set: g })),
      fc.constantFrom("2026-12-05", "+3d").map((d) => ({ set: { due: d } })),
      fc.boolean().map((f) => ({ set: { focus: f } })),
      size.map((effort) => ({ set: { effort } })),
      fc.constant({ clear: ["due", "blocked_on"] }),
      keyed.map((source) => ({ add_sources: [source] })),
      key.map((k) => ({ remove_sources: [k] })),
      key.map((k) => ({ put_back_sources: [k] })),
    ),
    who,
    sent,
  })
  .map((r): Step => ({
    op: "task.update",
    input: { task: `{${r.task}}`, ...r.change },
    ...r.who,
    ...r.sent,
  }));

/**
 * A task's sources without a base, held to the link as it was read; its sources read; and the
 * search by a key.
 */
const sources = fc.oneof(
  fc.record({ task, key, back: fc.boolean(), who, retry: fc.boolean() }).map((r): Step => ({
    op: "task.update",
    input: {
      task: `{${r.task}}`,
      ...(r.back ? { put_back_sources: [r.key] } : { remove_sources: [r.key] }),
    },
    ...r.who,
    ...(r.retry ? { retry: true } : {}),
  })),
  fc.record({ task, who }).map((r): Step => ({
    op: "task.get",
    input: { task: `{${r.task}}`, sections: ["sources"] },
    ...r.who,
  })),
  fc
    .oneof(
      key.map((k) => `source:${k}`),
      fc.constant("has:sources"),
    )
    .map((q): Step => ({ op: "task.search", input: { q } })),
);

/** A finish, at times with a follow-up from a ticket: the finished task's own, or another's. */
const finish = fc
  .record({
    task,
    dropped: fc.boolean(),
    outcome: fc.option(words, { nil: undefined }),
    follow: fc.option(keyed, { nil: undefined, freq: 4 }),
    finished: earlier,
    who,
    sent,
  })
  .map((r): Step => ({
    op: "task.finish",
    input: {
      task: `{${r.task}}`,
      ...(r.dropped ? { status: "dropped" } : {}),
      ...(r.finished === undefined || r.dropped ? {} : { finished: r.finished }),
      ...(r.outcome === undefined ? {} : { outcome: r.outcome }),
      ...(r.follow === undefined
        ? {}
        : { follow_ups: [{ title: "Follow it up", sources: [r.follow] }] }),
    },
    ...r.who,
    ...r.sent,
  }));

const reopen = fc
  .record({ task, sent })
  .map((r): Step => ({ op: "task.reopen", input: { task: `{${r.task}}` }, user: true, ...r.sent }));

/** Tasks to the Trash, or back, in the order a person selects them. */
const trash = fc
  .record({
    tasks: fc.shuffledSubarray([...TASKS], { minLength: 1, maxLength: 3 }),
    restore: fc.boolean(),
    sent,
  })
  .map((r): Step => ({
    op: "task.delete",
    input: { tasks: r.tasks.map((t) => `{${t}}`), ...(r.restore ? { restore: true } : {}) },
    user: true,
    ...r.sent,
    // The newest move to the Trash, for a restore by its change.
    ...(r.restore ? {} : { change: "moved" }),
  }));

/**
 * The reads and the restore of changes: tasks by who made them, by when they last changed and in
 * the order of their size, and what the newest move to the Trash took, brought back together.
 */
const changes = fc.oneof(
  fc
    .constantFrom(
      "by:user",
      "by:agent",
      "-by:user photo",
      "updated:today",
      "updated<2026-01-01",
      "sort:effort",
      "sort:-effort by:agent",
    )
    .chain((q) => who.map((by): Step => ({ op: "task.search", input: { q }, ...by }))),
  sent.map((how): Step => ({
    op: "task.delete",
    input: { restore: true, change: "{moved}" },
    user: true,
    ...how,
  })),
);

const entryAdd = fc
  .record({
    task,
    as: entry,
    kind: fc.constantFrom("note", "progress", "question"),
    text: words,
    agents: fc.boolean(),
    at: earlier,
    who,
  })
  .map((r): Step => ({
    op: "entry.add",
    input: {
      task: `{${r.task}}`,
      kind: r.kind,
      text: r.text,
      ...(r.agents && r.kind === "note" ? { for_agents: true } : {}),
      ...(r.at === undefined || r.kind !== "progress" ? {} : { at: r.at }),
    },
    entry: r.as,
    ...r.who,
  }));

/** A person's edit of an entry, live or removed, and its removal and putting back. */
const entryChange = fc
  .record({ task, entry, action: fc.constantFrom("edit", "remove", "put_back"), text: words, sent })
  .map((r): Step =>
    r.action === "edit"
      ? {
          op: "entry.edit",
          input: { task: `{${r.task}}`, entry: `{${r.entry}}`, text: r.text },
          user: true,
          ...r.sent,
        }
      : {
          op: "note.remove",
          input: { task: `{${r.task}}`, [r.action]: `{${r.entry}}` },
          user: true,
          ...r.sent,
        },
  );

const history = fc.record({ redo: fc.boolean(), check: fc.boolean() }).map((r): Step => ({
  op: r.redo ? "history.redo" : "history.undo",
  input: r.check && !r.redo ? { check_script: true } : {},
  user: true,
}));

const pageCreate = fc.record({ task, as: page, title, body: words }).map((r): Step => ({
  op: "page.write",
  input: {
    action: "create",
    task: `{${r.task}}`,
    title: r.title,
    brief: "What it holds",
    body: `## Notes\n\n${r.body}.`,
    why: "kept for later",
  },
  page: r.as,
}));

const pageChange = fc
  .record({
    page,
    change: fc.oneof(
      words.map((t) => ({ action: "edit", old: "Bring a photo.", new: `${t}.` })),
      words.map((t) => ({ action: "append", text: `${t}.` })),
      fc.constantFrom("space", "Home", "Home/Papers").map((to) => ({ action: "move", to })),
      fc.constant({ action: "trash" }),
      fc.constant({ action: "restore" }),
    ),
  })
  .map((r): Step => ({
    op: "page.write",
    input: { target: `{${r.page}}`, ...r.change, why: "a change" },
  }));

/** A title, or "Restore this version" of the oldest version a history listed. */
const pageSet = fc.record({ page, title, restore: fc.boolean(), sent }).map((r): Step => ({
  op: "page.write",
  input: {
    action: "set",
    target: `{${r.page}}`,
    ...(r.restore ? { from_seq: `{#${r.page}}` } : { title: r.title }),
  },
  user: true,
  ...r.sent,
}));

const pageRead = fc.record({ page, history: fc.boolean() }).map((r): Step => ({
  op: r.history ? "page.history" : "page.read",
  input: { target: `{${r.page}}` },
  user: true,
  ...(r.history ? { version: r.page } : {}),
}));

const instruct = fc
  .record({ target: fc.constantFrom("space", "Home"), text: words, sent })
  .map((r): Step => ({
    op: "node.instruct",
    input: { target: r.target, text: r.text },
    user: true,
    ...r.sent,
  }));

const sections = task.map((t): Step => ({
  op: "task.get",
  input: { task: `{${t}}`, sections: ["description", "notes", "log", "sources", "outcome"] },
}));

/** The reads: a search by words and the filters a tree answers, the finished list, the status. */
const reads = fc.oneof(
  fc
    .constantFrom(
      "photo",
      "passport OR invoice",
      "status:blocked",
      "due<2026-12-05",
      "project:Home",
      "project:Papers",
      "is:new",
      "is:focus",
      "is:completed",
      "is:overdue",
      "bank -photo",
      "Home passport",
      "gate Garden",
      "id:{t0}",
      "id:{t1}",
    )
    .chain((q) => who.map((by): Step => ({ op: "task.search", input: { q }, ...by }))),
  fc.constant<Step>({ op: "task.finished", input: {}, user: true }),
  fc.constant<Step>({ op: "task.trash", input: {}, user: true }),
  fc.constant<Step>({ op: "space.status", input: {}, user: true }),
);

/**
 * What a space knows: its tasks by their notes, questions and learnings, its pages and learnings
 * searched by words, and a finish that names the pages it updated, or says there were none.
 */
const knowledge = fc.oneof(
  fc
    .record({
      q: fc.constantFrom("has:notes", "has:questions", "has:learnings"),
      scope: fc.constantFrom("active", "all"),
      who,
    })
    .map((r): Step => ({ op: "task.search", input: { q: r.q, scope: r.scope }, ...r.who })),
  fc
    .record({
      q: fc.constantFrom("photo", "passport OR invoice", "green", "office -photo"),
      scope: fc.constantFrom("library", "learnings"),
      who,
    })
    .map((r): Step => ({ op: "task.search", input: { q: r.q, scope: r.scope }, ...r.who })),
  fc
    .record({
      task,
      library: fc.oneof(
        fc.constant("nothing reusable"),
        page.map((p) => [`{${p}}`]),
      ),
      outcome: words,
      who,
      sent,
    })
    .map((r): Step => ({
      op: "task.finish",
      input: { task: `{${r.task}}`, outcome: r.outcome, library: r.library },
      ...r.who,
      ...r.sent,
    })),
);

/** A folder of the space's own: a project's, a task's, and one inside another. */
const where = fc.constantFrom("{dir:a}", "{dir:a/inner}", "{dir:b}", "{dir:c}");
/** A project a folder call names: by its name, which two areas may both have, or by its path. */
const holder = fc.constantFrom("Holder", "Second", "Home/Holder", "Garden/Second", "Home/Papers");

/** A draft filed by its folder, or by the caller's working folder, sometimes sent twice. */
const filed = fc
  .record({ as: task, title, folder: where, cwd: fc.boolean(), who, retry: fc.boolean() })
  .map((r): Step => ({
    op: "task.add",
    input: {
      tasks: [{ title: r.title, folder: r.cwd ? "cwd" : r.folder }],
      ...(r.cwd ? { cwd: r.folder } : {}),
    },
    as: r.as,
    ...r.who,
    ...(r.retry ? { retry: true } : {}),
  }));

/**
 * Folders: a project made for a folder, always in a project at the top as the page makes one; a project's or a
 * task's set and cleared, also after the person moved the folder on disk; a draft filed by its
 * folder; and the searches that read folders.
 */
const folders = fc.oneof(
  fc
    .record({
      project: fc.option(fc.constantFrom("Holder", "Second"), { nil: undefined }),
      under: fc.constantFrom("Home", "Garden"),
      folder: where,
      retry: fc.boolean(),
    })
    .map((r): Step => ({
      op: "folder.manage",
      input: {
        action: "add_project",
        ...(r.project === undefined ? {} : { project: r.project }),
        under: r.under,
        folder: r.folder,
      },
      user: true,
      ...(r.retry ? { retry: true } : {}),
    })),
  fc
    .record({
      owner: fc.oneof(
        holder.map((project) => ({ project })),
        task.map((t) => ({ task: `{${t}}` })),
      ),
      folder: fc.option(where, { nil: undefined }),
      moved: fc.option(fc.constantFrom(["a", "b"] as const, ["b", "c"] as const), {
        nil: undefined,
      }),
      sent,
    })
    .map((r): Step => ({
      op: "folder.manage",
      input:
        r.folder === undefined
          ? { action: "clear", ...r.owner }
          : { action: "set", ...r.owner, folder: r.folder },
      user: true,
      ...(r.folder !== undefined && r.moved !== undefined ? { moved: r.moved } : {}),
      ...r.sent,
    })),
  fc.record({ task, folder: fc.option(where, { nil: undefined }), who, sent }).map((r): Step => ({
    op: "task.update",
    input:
      r.folder === undefined
        ? { task: `{${r.task}}`, clear: ["folder"] }
        : { task: `{${r.task}}`, set: { folder: r.folder } },
    ...r.who,
    ...r.sent,
  })),
  filed,
  // organize, as an agent gives a project its folder: made with it, set, changed and cleared.
  fc
    .record({
      path: fc.constantFrom("Home/Holder", "Garden/Second", "Home/Papers"),
      action: fc.constantFrom("create", "set_folder", "clear_folder"),
      folder: fc.option(where, { nil: undefined }),
      moved: fc.option(fc.constantFrom(["a", "b"] as const, ["b", "c"] as const), {
        nil: undefined,
      }),
      who,
      sent,
    })
    .map((r): Step => {
      const folder =
        r.action === "clear_folder" || r.folder === undefined ? {} : { folder: r.folder };
      return {
        op: "group.manage",
        input: { action: r.action, path: r.path, ...folder },
        ...r.who,
        ...(r.action === "set_folder" && r.moved !== undefined ? { moved: r.moved } : {}),
        // A create takes no base.
        ...(r.action === "create" ? (r.sent.retry === true ? { retry: true } : {}) : r.sent),
      };
    }),
  // The list, by the paths it holds.
  fc.boolean().map((archived): Step => ({
    op: "group.manage",
    input: { action: "list", ...(archived ? { archived: true } : {}) },
  })),
  fc
    .record({
      q: fc.constantFrom(
        "has:folder",
        "on:this-computer",
        "on:cwd",
        "folder:cwd",
        "folder:{dir:a}",
      ),
      cwd: where,
      who,
    })
    .map((r): Step => ({ op: "task.search", input: { q: r.q, cwd: r.cwd }, ...r.who })),
);

/**
 * A change of the effort levels: other levels, the same ones in another order, or the default
 * again, with or without the moves of the tasks on a level the change drops. As a preview or for
 * real, by its caller.
 */
const levels = fc
  .record({
    change: fc.oneof(
      fc
        .constantFrom(
          "XS, S, M, L, XL, Huge",
          "S, M, L",
          "L, M, S",
          "M, S, Huge",
          "XS, S, M, L, XL",
          "XL, L, M, S, XS",
        )
        .map((value) => ({ value })),
      fc.constant({ reset: true }),
    ),
    moves: fc.option(
      fc.subarray(
        [
          { from: "XS", to: "S" },
          { from: "XL", to: "Huge" },
          { from: "XL", to: null },
          { from: "Huge", to: "M" },
          { from: "L", to: "M" },
        ],
        { minLength: 1 },
      ),
      { nil: undefined },
    ),
    sent,
  })
  .map((r) => (preview: boolean): Step => ({
    op: "prefs.manage",
    input: {
      action: "set",
      set: [
        {
          key: "tasks.effort_scale",
          ...r.change,
          ...(r.moves === undefined ? {} : { moves: r.moves }),
        },
      ],
      ...(preview ? { dry_run: true } : {}),
    },
    user: true,
    ...r.sent,
  }));

/** Preferences: the keys read, a number set and reset, and the effort levels changed. */
const preferences = fc.oneof(
  fc
    .record({ action: fc.constantFrom("get", "describe"), who })
    .map((r): Step => ({ op: "prefs.manage", input: { action: r.action }, ...r.who })),
  fc
    .record({
      change: fc.oneof(
        fc.constantFrom(7, 30, "21").map((value) => ({ value })),
        fc.constant({ reset: true }),
      ),
      who,
      sent,
    })
    .map((r): Step => ({
      op: "prefs.manage",
      input: { action: "set", set: [{ key: "tasks.dedupe_window_days", ...r.change }] },
      ...r.who,
      ...r.sent,
    })),
  fc.tuple(levels, fc.boolean()).map(([change, preview]) => change(preview)),
);

/** The names steps give the launches they make. */
const LAUNCHES = ["la0", "la1"] as const;
const launched = fc.constantFrom(...LAUNCHES);

/**
 * Open and Run: Copy with and without words and as a pack, a terminal launch as a click makes
 * one and its agent bound to the task in its app, what an agent reads by a launch's reference, a
 * task's history and the notes it names, the activity of agents, the tasks with a session, and a
 * background run to its end.
 */
const openAndRun = fc.oneof(
  fc
    .record({
      task,
      as: launched,
      text: fc.option(words, { nil: undefined }),
      pack: fc.boolean(),
      retry: fc.boolean(),
    })
    .map((r): Step => ({
      op: "launch.open",
      input: {
        task: `{${r.task}}`,
        ...(r.text === undefined ? {} : { text: r.text }),
        ...(r.pack ? { pack: true } : {}),
      },
      launch: r.as,
      user: true,
      ...(r.retry ? { retry: true } : {}),
    })),
  fc
    .record({ task, as: launched })
    .map((r): Step => ({ op: "world.launch", input: { task: `{${r.task}}` }, launch: r.as })),
  fc.record({ launch: launched, sections: fc.boolean(), who }).map((r): Step => ({
    op: "task.get",
    input: { launch: `{${r.launch}}`, ...(r.sections ? { sections: ["notes", "log"] } : {}) },
    ...r.who,
  })),
  task.map((t): Step => ({
    op: "task.get",
    input: { task: `{${t}}`, sections: ["history"] },
    user: true,
  })),
  fc.record({ task, entry }).map((r): Step => ({
    op: "task.get",
    input: { task: `{${r.task}}`, notes: [`{${r.entry}}`] },
    user: true,
  })),
  fc.option(fc.constantFrom(1, 3), { nil: undefined }).map((limit): Step => ({
    op: "activity.list",
    input: limit === undefined ? {} : { limit },
    user: true,
  })),
  fc.record({ launch: launched, text: words }).map((r): Step => ({
    op: "world.agent",
    input: {
      launch: `{${r.launch}}`,
      calls: [
        ["task.get", {}],
        ["entry.add", { kind: "progress", text: r.text }],
      ],
    },
  })),
  fc.constant<Step>({ op: "task.search", input: { q: "is:bound" }, user: true }),
  task.map((t): Step => ({ op: "world.run", input: { task: `{${t}}` } })),
  task.map((t): Step => ({ op: "world.runs", input: { task: `{${t}}` } })),
);

/** The vocabulary: one maker per call of the families on a tree space. */
const VOCABULARY: fc.Arbitrary<Step>[] = [
  add,
  update,
  finish,
  reopen,
  trash,
  entryAdd,
  entryChange,
  history,
  pageCreate,
  pageChange,
  pageSet,
  pageRead,
  instruct,
  sections,
  reads,
  folders,
  preferences,
  openAndRun,
  sources,
  knowledge,
  changes,
];

/** Steps that come together: a draft filed by its folder and sent twice, then Undo or Redo. */
const filedThenHistory: fc.Arbitrary<Step[]> = fc
  .tuple(filed, history)
  .map(([draft, after]) => [{ ...draft, retry: true }, after]);

/** A change of the levels as a preview, then the same request for real. */
const previewedThenSent: fc.Arbitrary<Step[]> = levels.map((change) => [
  change(true),
  change(false),
]);

/**
 * A task from a ticket, finished, and finished again with a follow-up of that ticket: the second
 * finish changes nothing and still says the task is done, so the follow-up is new work.
 */
const followedAfter: fc.Arbitrary<Step[]> = fc
  .record({ as: task, key, outcome: words, who })
  .map((r): Step[] => {
    const source = { key: r.key, kind: "ticket", title: "Fixture ticket" };
    const finish = { task: `{${r.as}}`, outcome: r.outcome };
    return [
      {
        op: "task.add",
        input: { tasks: [{ title: "Fix the gate", sources: [source] }] },
        as: r.as,
      },
      { op: "task.finish", input: finish, base: true, ...r.who },
      {
        op: "task.finish",
        input: { ...finish, follow_ups: [{ title: "Follow it up", sources: [source] }] },
        base: true,
      },
    ];
  });

/**
 * A task from a ticket in the Trash, the ticket captured into a new task, and the first restored:
 * the key stays with the task that took it, and the restore is a step Undo and Redo take.
 */
const restoredAfterTaken: fc.Arbitrary<Step[]> = fc
  .record({ as: task, n: fc.nat({ max: 999_999 }), again: fc.boolean() })
  .map((r): Step[] => {
    const draft = (title: string) => ({
      tasks: [
        {
          title,
          sources: [
            { key: `fixture:taken-${String(r.n)}`, kind: "ticket", title: "Fixture ticket" },
          ],
        },
      ],
    });
    const trash = (restore: boolean): Step => ({
      op: "task.delete",
      input: { tasks: [`{${r.as}}`], ...(restore ? { restore: true } : {}) },
      user: true,
      base: true,
    });
    const redo: Step = { op: "history.redo", input: {}, user: true };
    return [
      { op: "task.add", input: draft("Fix the gate"), as: r.as },
      trash(false),
      { op: "task.add", input: draft("Fix the gate, anew") },
      trash(true),
      { op: "history.undo", input: {}, user: true },
      ...(r.again ? [redo] : []),
      // The key stays with the task that took it, whether the restore stands or not.
      { op: "task.add", input: draft("Fix the gate, once more"), names: "Fix the gate, anew" },
    ];
  });

/**
 * Two edits of one task from one read: a second edit of the title is a conflict, and an edit of
 * another field from that read is taken.
 */
const competing: fc.Arbitrary<Step[]> = fc.record({ as: task, title, who }).map((r): Step[] => [
  { op: "task.add", input: { tasks: [{ title: "Sort the mail" }] }, as: r.as, mark: "read" },
  { op: "task.update", input: { task: `{${r.as}}`, set: { title: r.title } }, base: true },
  {
    op: "task.update",
    input: { task: `{${r.as}}`, set: { title: "Sort the post" } },
    baseOf: "read",
    want: "conflict",
    ...r.who,
  },
  {
    op: "task.update",
    input: { task: `{${r.as}}`, set: { priority: 1 } },
    baseOf: "read",
    want: "ok",
  },
]);

/** A title the person edits, Undo and Redo: each reads back as it should. */
const undoneAndRedone: fc.Arbitrary<Step[]> = fc.record({ as: task, title }).map((r): Step[] => [
  { op: "task.add", input: { tasks: [{ title: "Water the plants" }] }, as: r.as, user: true },
  {
    op: "task.update",
    input: { task: `{${r.as}}`, set: { title: r.title } },
    base: true,
    user: true,
  },
  { op: "history.undo", input: {}, user: true, reads: { task: r.as, title: "Water the plants" } },
  { op: "history.redo", input: {}, user: true, reads: { task: r.as, title: r.title } },
]);

/** A write whose reply was lost, sent again after another change: answered as it was decided. */
const sentAgainLater: fc.Arbitrary<Step[]> = fc.record({ as: task, title }).map((r): Step[] => {
  const add: Step = {
    op: "task.add",
    input: { tasks: [{ title: "Renew the permit" }] },
    as: r.as,
    sent: "lost",
  };
  return [
    add,
    { op: "task.update", input: { task: `{${r.as}}`, set: { title: r.title } }, base: true },
    { op: add.op, input: add.input, as: r.as, again: "lost", want: "ok" },
  ];
});

/** An agent's call of what only the person may do. */
const forbidden: fc.Arbitrary<Step[]> = fc
  .constantFrom("history.undo", "history.redo")
  .map((op): Step[] => [{ op, input: {}, want: "forbidden" }]);

/** A sequence starts by making something to act on. */
const sequence: fc.Arbitrary<Step[]> = fc
  .tuple(
    add,
    fc.array(
      fc.oneof(
        ...VOCABULARY.map((one) => one.map((step) => [step])),
        filedThenHistory,
        previewedThenSent,
        followedAfter,
        restoredAfterTaken,
        competing,
        undoneAndRedone,
        sentAgainLater,
        forbidden,
      ),
      { minLength: 3, maxLength: 16 },
    ),
  )
  .map(([first, rest]) => [first, ...rest.flat()]);

/** Where the transcripts are, and whether a comparing run must find one. */
const TRANSCRIPTS = process.env["TTASKS_TRANSCRIPTS"];
const transcriptOf = (name: string, required: boolean): Transcript =>
  new Transcript(
    join(TRANSCRIPTS ?? join(import.meta.dirname, "transcripts", "replay"), `${name}.jsonl`),
    required && TRANSCRIPTS === undefined,
  );

/** The keys of a reader's view whose content a step changed, with their content now. */
function changedIn(
  before: Record<string, unknown>,
  seen: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(seen).filter(
      ([key, value]) => JSON.stringify(before[key]) !== JSON.stringify(value),
    ),
  );
}

/**
 * Plays `steps` on a new space by the pinned clock and writes into `transcript`, when there is one,
 * what each step answered and what it changed of a reader's view; once they are done, the feed's
 * batch of every commit, each task's history as a person reads it, and the activity list.
 */
async function recorded(
  transcript: Transcript | undefined,
  name: string,
  steps: readonly Step[],
): Promise<void> {
  now[0] = START;
  // Made at the pinned start, with IDs from the sequence's name: the same space every run, and
  // another for each sequence.
  const space = await newSpace(w, name, undefined, { now: () => START, random: seeded(name) });
  // A request's record holds the print of its input as sent (`sent`), and a folder step's input
  // names the run's own temporary folder: the print is that run's. What it decides, a retry's
  // answer, is recorded whole.
  const named = new Normaliser({ root: w.root }, ["sent"]);
  let played: Played[];
  try {
    played = await play(w, space, steps, outside, {
      ops: pinned,
      beforeStep: (i) => {
        now[0] = START + (i + 1) * 60_000;
      },
      // A click hosts the space's launches, and their recovery goes on in the background.
      afterStep: (step) => (step.op === "launch.open" ? w.recovered(space.id) : Promise.resolve()),
    });
    let before: Record<string, unknown> = {};
    for (const [i, { step, answer, seen }] of played.entries()) {
      transcript?.add(
        named.value({
          sequence: name,
          step: i + 1,
          op: step.op,
          input: step.input,
          answer,
          seen: changedIn(before, seen),
        }),
      );
      before = seen;
    }
    const after = await afterwards(space, played);
    transcript?.add(named.value({ sequence: name, ...after }));
  } finally {
    await space.close();
  }
}

/** What a space shows once a sequence is done: its feed, its tasks' histories, its activity. */
async function afterwards(
  space: ReplaySpace,
  played: readonly Played[],
): Promise<Record<string, unknown>> {
  const reader = w.service.ops.spaces().find((s) => s.id === space.id)?.reader;
  if (reader === undefined) throw new Error("The space has no reader");
  const feed = await readBatch(reader, 0, { limit: 1_000_000 });
  const refs = [...new Set(played.flatMap(({ answer }) => refsIn(answer.said)))].sort();
  const histories: Record<string, unknown> = {};
  for (const ref of refs) {
    histories[ref] = await opCall(pinned, USER, {
      op: "task.get",
      input: { task: ref, sections: ["history"] },
      space: space.id,
    }).catch((error: unknown) => {
      if (error instanceof AppError) return { error: error.toBody() };
      throw error;
    });
  }
  const activity = await opCall(pinned, USER, {
    op: "activity.list",
    input: { limit: 100 },
    space: space.id,
  });
  // Every decision the writer kept, its results by their slots as stored. A new space's ID is
  // random, and with it each fingerprint: the crash test holds fingerprints.
  const receipts = (
    await reader.all("SELECT * FROM receipts ORDER BY seq IS NULL, seq, at, scope_id, request_id")
  ).map((row) => {
    const r = decodeReceipt(row);
    return {
      scope_id: r.scope_id,
      request_id: r.request_id,
      status: r.status,
      seq: r.seq,
      epoch: r.epoch,
      incarnation: r.incarnation,
      at: r.at,
      result: r.result,
    };
  });
  return { feed, histories, activity, receipts };
}

describe("[S2.replay.generated] random ordinary sequences of the tree's families, each on a new tree space", () => {
  test(
    "each sequence keeps the tree's checks after every step, its refusals, retries and Redo as they promise, and its files a render",
    async () => {
      const given = process.env["FC_SEED"];
      const seeds =
        given !== undefined
          ? [Number(given)]
          : DEEP
            ? [Math.floor(Math.random() * 2 ** 31)]
            : SEEDS;
      const runs = Number(process.env["FC_RUNS"] ?? (DEEP ? 300 : given !== undefined ? 80 : 13));
      let seed = 0;
      onTestFailed(() => {
        console.error(`Replay with FC_SEED=${String(seed)} FC_RUNS=${String(runs)}`);
      });
      for (seed of seeds) {
        let k = 0;
        await fc.assert(
          fc.asyncProperty(sequence, async (steps) => {
            k += 1;
            await recorded(undefined, `gen-${String(seed)}-${String(k)}`, steps);
          }),
          { seed, numRuns: runs, endOnFailure: true },
        );
      }
    },
    LONG,
  );
});

/** A note over 64 KiB in fewer characters than a note may have: two bytes each. */
const WIDE_NOTE = "é".repeat(33_000);
/** A log entry over 16 KiB. */
const LONG_LOG = "x".repeat(16_385);

const ticket = (key: string) => ({
  key: `fixture:${key}`,
  kind: "ticket",
  title: "Fixture ticket",
});

const DEDUPE = "tasks.dedupe_window_days";
/** A project made for a folder in a new project at the top, then found with it. */
const SHED = { action: "add_project", project: "Shed", under: "Yard", folder: "{dir:b}" };
/** A project at the top found, as one made with a project's folder. */
const BARN = { action: "create", path: "Barn" };
/** A project at the top made, then sent again after its Undo. */
const SILO = { action: "create", path: "Silo" };

/** 25 names at least three edits apart: none reads as a typo of another. */
const WIDE = ["Attic", "Basement", "Cellar", "Driveway", "Entrance", "Fireplace", "Greenhouse"]
  .concat(["Hallway", "Island", "Junkroom", "Kitchen", "Laundry", "Mudroom", "Nursery", "Office"])
  .concat(["Pantry", "Quarters", "Rooftop", "Studio", "Terrace", "Utility", "Veranda", "Workshop"])
  .concat(["Boathouse", "Courtyard"]);

/**
 * The largest call there is: 25 drafts with a log and ten sources each, each in a new project of
 * its own, 325 slots.
 */
const wideDrafts = () =>
  Array.from({ length: 25 }, (_, d) => ({
    title: `Crate ${String(d)}`,
    log: "Counted",
    sources: Array.from({ length: 10 }, (_, k) => ticket(`wide-${String(d)}-${String(k)}`)),
    under: `Wide ${WIDE[d] ?? String(d)}`,
  }));

/**
 * Sequences a change of the write path must answer as before, each named: notes on what is not a
 * task, drafts of a task with its log and sources (a match leaving parts out), a launch refused
 * and sent again, and Undo held back by a script's change.
 */
const NAMED: Readonly<Record<string, readonly Step[]>> = {
  "holder-notes": [
    { op: "group.manage", input: { action: "create", path: "Home/Papers" } },
    {
      op: "task.add",
      input: { tasks: [{ title: "Sort the mail", under: "Home/Papers" }] },
      as: "t0",
    },
    { op: "entry.add", input: { on: "Home/Papers", kind: "note", text: "Keep the receipts" } },
    { op: "entry.add", input: { on: "space", kind: "decision", text: "Paper goes in one box" } },
    { op: "entry.add", input: { on: "Home", kind: "note", text: "Ask the office" }, user: true },
    {
      op: "entry.edit",
      input: { on: "Home/Papers", entry: "n1", text: "Keep every receipt" },
      user: true,
      base: true,
      retry: true,
    },
    {
      op: "note.remove",
      input: { on: "Home/Papers", remove: "n1" },
      user: true,
      base: true,
      retry: true,
    },
    { op: "note.remove", input: { on: "Home/Papers", put_back: "n1" }, user: true, base: true },
    // An agent does not correct a log entry: it writes a new one.
    {
      op: "entry.edit",
      input: { on: "space", entry: "l1", text: "Paper goes in two boxes" },
      base: true,
    },
    { op: "task.get", input: { task: "{t0}", sections: ["notes", "log", "history"] } },
  ],
  "compound-drafts": [
    // The level above a new project is there first: an add makes only the last level.
    { op: "group.manage", input: { action: "create", path: "Garden" }, user: true },
    { op: "group.manage", input: { action: "create", path: "Yard" }, user: true },
    { op: "group.manage", input: { action: "create", path: "Barn" }, user: true },
    {
      op: "task.add",
      input: {
        tasks: [
          {
            title: "Fix the gate",
            under: "Garden/Fence",
            log: "Found it broken",
            sources: [ticket("gate-1")],
          },
        ],
      },
      as: "t0",
    },
    {
      op: "task.add",
      input: {
        tasks: [
          // Its key finds the gate: its log, sources and new groups are left out.
          {
            title: "Fix the gate again",
            under: "Yard/Shed",
            log: "It broke again",
            sources: [ticket("gate-1"), ticket("gate-2")],
          },
          {
            title: "Paint the shed",
            under: "Yard",
            log: "Green, as agreed",
            sources: [ticket("paint-1"), ticket("paint-2")],
          },
          {
            title: "Oil the hinges",
            sources: [ticket("gate-1")],
            on_existing: "add_sources",
            log: "Squeaks",
          },
        ],
      },
      retry: true,
    },
    {
      op: "task.finish",
      input: {
        task: "{t0}",
        outcome: "Fixed with a new latch",
        follow_ups: [
          {
            title: "Order wood",
            under: "Barn/Wood",
            log: "For the fence",
            sources: [ticket("wood-1")],
          },
        ],
      },
      base: true,
      retry: true,
    },
    { op: "task.get", input: { task: "{t0}", sections: ["log", "sources", "history"] } },
  ],
  "refused-launch": [
    { op: "task.add", input: { tasks: [{ title: "Call the bank" }] }, as: "t0" },
    { op: "task.add", input: { tasks: [{ title: "Pay the invoice" }] }, as: "t1" },
    { op: "launch.open", input: { task: "{t1}" }, user: true, retry: true, sent: "open" },
    { op: "task.delete", input: { tasks: ["{t0}"] }, user: true, base: true },
    { op: "launch.open", input: { task: "{t0}" }, user: true, retry: true, sent: "refused" },
    { op: "task.delete", input: { tasks: ["{t0}"], restore: true }, user: true, base: true },
    // Sent again once the task is back: a refusal is decided again.
    { op: "launch.open", input: { task: "{t0}" }, user: true, again: "refused" },
    { op: "launch.open", input: { task: "{t1}" }, user: true, again: "open" },
  ],
  routine: [
    {
      op: "routine.manage",
      input: { action: "make", title: "Water the plants", rule: "FREQ=WEEKLY;BYDAY=SA", tz: "UTC" },
      as: "r0",
      user: true,
      retry: true,
    },
    {
      op: "routine.manage",
      input: { action: "done", routine: "{r0}" },
      user: true,
      base: true,
      retry: true,
    },
    { op: "routine.manage", input: { action: "skip", routine: "{r0}" }, user: true, base: true },
    {
      op: "routine.manage",
      input: { action: "pause", routine: "{r0}" },
      user: true,
      base: true,
      retry: true,
    },
    // Routines are the person's: an agent's check-off is refused.
    { op: "routine.manage", input: { action: "done", routine: "{r0}" }, base: true },
    { op: "task.get", input: { task: "{r0}", sections: ["history"] }, user: true },
  ],
  "page-edits": [
    { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] }, as: "t0" },
    {
      op: "page.write",
      input: {
        action: "create",
        task: "{t0}",
        title: "Passport notes",
        brief: "What it holds",
        body: "## Notes\n\nBring a photo.",
        why: "kept for later",
      },
      page: "g0",
    },
    {
      op: "page.write",
      input: {
        target: "{g0}",
        action: "edit",
        old: "Bring a photo.",
        new: "Bring two photos.",
        why: "the office asks for two",
      },
      retry: true,
    },
    {
      op: "page.write",
      input: { target: "{g0}", action: "append", text: "Ask the office.", why: "a step" },
    },
    {
      op: "page.write",
      input: { target: "{g0}", action: "set", title: "Passport" },
      user: true,
      base: true,
    },
    { op: "page.read", input: { target: "{g0}" }, user: true },
    { op: "page.history", input: { target: "{g0}" }, user: true },
  ],
  "script-undo": [
    { op: "task.add", input: { tasks: [{ title: "Water the plants" }] }, as: "t0", user: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { title: "Water the garden" } },
      base: true,
      user: true,
    },
    // A script logs on the task after the person's change, then changes a field.
    { op: "entry.add", input: { task: "{t0}", kind: "progress", text: "Watered half" } },
    { op: "history.undo", input: { check_script: true }, user: true },
    { op: "task.update", input: { task: "{t0}", set: { priority: 2 } }, base: true },
    { op: "history.undo", input: { check_script: true }, user: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.get", input: { task: "{t0}", sections: ["history"] }, user: true },
  ],
  // What a person pastes or sends that a task's note refuses: a reference with a line break, a
  // blank one or none; a blank note; a note over 64 KiB; a log entry over 16 KiB.
  "note-refusals": [
    { op: "task.add", input: { tasks: [{ title: "Renew the passport" }] }, as: "t0", user: true },
    { op: "entry.add", input: { task: "{t0}", kind: "note", text: "Bring a photo" }, user: true },
    { op: "entry.add", input: { task: "{t0}\n", kind: "note", text: "Pasted" }, user: true },
    { op: "entry.add", input: { task: "  ", kind: "note", text: "Blank" }, user: true },
    { op: "entry.add", input: { task: "", kind: "note", text: "None" }, user: true },
    { op: "entry.add", input: { task: "{t0}", kind: "note", text: "   " }, user: true },
    { op: "entry.add", input: { task: "{t0}", kind: "note", text: WIDE_NOTE }, user: true },
    { op: "entry.add", input: { task: "{t0}", kind: "progress", text: LONG_LOG }, user: true },
    {
      op: "entry.edit",
      input: { task: "{t0}", entry: "n1", text: "   " },
      user: true,
      base: true,
    },
    { op: "task.get", input: { task: "{t0}", sections: ["notes", "log"] }, user: true },
  ],
  // Pages on each kind of holder, written, moved, put in the Trash and back; edits that find their
  // words twice or not at all; a page on a task in the Trash; the texts of the space, a top project and a
  // project; and a page's and a text's change from a read before another one.
  pages: [
    { op: "group.manage", input: { action: "create", path: "Home/Papers" }, user: true },
    {
      op: "task.add",
      input: { tasks: [{ title: "Renew the passport", under: "Home/Papers" }] },
      as: "t0",
      user: true,
    },
    { op: "task.add", input: { tasks: [{ title: "Call the bank" }] }, as: "t1", user: true },
    ...(
      [
        ["task", "{t0}", "g0"],
        ["space", "space", "g1"],
        ["area", "Home", "g2"],
        ["project", "Home/Papers", "g3"],
      ] as const
    ).map(([kind, on, as]): Step => ({
      op: "page.write",
      input: {
        action: "create",
        on,
        title: `Notes on the ${kind}`,
        brief: "What it holds",
        body: "## Notes\n\nBring a photo. Bring a pen.",
        why: "kept for later",
      },
      page: as,
      user: true,
    })),
    // Made by default where the task is filed: its project.
    {
      op: "page.write",
      input: {
        action: "create",
        task: "{t0}",
        title: "Filed with the task",
        brief: "Where it goes",
        body: "Bring a photo.",
        why: "kept for later",
      },
    },
    {
      op: "page.write",
      input: {
        action: "edit",
        target: "{g0}",
        old: "Bring a photo.",
        new: "Bring two photos.",
        why: "a fix",
      },
      mark: "read",
    },
    {
      op: "page.write",
      input: { action: "edit", target: "{g1}", old: "Bring", new: "Take", why: "twice" },
    },
    {
      op: "page.write",
      input: {
        action: "edit",
        target: "{g1}",
        old: "Bring a map.",
        new: "Take a map.",
        why: "gone",
      },
    },
    {
      op: "page.write",
      input: { action: "append", target: "{g2}", text: "Ask the office.", why: "a step" },
    },
    {
      op: "page.write",
      input: { action: "set", target: "{g0}", title: "Passport", brief: "The passport's page" },
      user: true,
      base: true,
    },
    // A title from the read before that edit: the page's words moved on since.
    {
      op: "page.write",
      input: { action: "set", target: "{g0}", title: "Passport, again" },
      user: true,
      baseOf: "read",
    },
    { op: "page.history", input: { target: "{g0}" }, user: true, version: "g0" },
    {
      op: "page.write",
      input: { action: "set", target: "{g0}", from_seq: "{#g0}" },
      user: true,
      base: true,
    },
    {
      op: "page.write",
      input: { action: "move", target: "{g0}", to: "space", why: "for everyone" },
    },
    { op: "page.write", input: { action: "move", target: "{g1}", to: "{t1}", why: "the bank's" } },
    {
      op: "page.write",
      input: { action: "move", target: "{g2}", to: "Home/Papers", why: "papers" },
    },
    { op: "page.write", input: { action: "trash", target: "{g3}", why: "done" }, user: true },
    { op: "page.trashed", input: {}, user: true },
    { op: "page.write", input: { action: "restore", target: "{g3}", why: "needed" }, user: true },
    { op: "task.delete", input: { tasks: ["{t1}"] }, user: true, base: true, mark: "texts" },
    {
      op: "page.write",
      input: {
        action: "create",
        on: "{t1}",
        title: "On a task in the Trash",
        brief: "Never made",
        body: "Nothing.",
        why: "a try",
      },
    },
    {
      op: "page.write",
      input: {
        action: "set",
        target: "space",
        brief: "Mira's space",
        description: "What lives here",
      },
      user: true,
      base: true,
    },
    {
      op: "page.write",
      // An agent's, so the activity list names it.
      input: { action: "set", target: "Home", brief: "The house", why: "what it is" },
      base: true,
    },
    {
      op: "page.write",
      input: {
        action: "set",
        target: "Home/Papers",
        brief: "Forms and letters",
        why: "what it is",
      },
      base: true,
    },
    {
      op: "page.write",
      input: { action: "set", target: "Home", description: "Rooms, garden, bills" },
      user: true,
      base: true,
    },
    // The space's texts from a read before they were set.
    {
      op: "page.write",
      input: { action: "set", target: "space", description: "Something else" },
      user: true,
      baseOf: "texts",
    },
    {
      op: "node.instruct",
      input: { target: "space", text: "Ask before buying" },
      user: true,
      base: true,
    },
    {
      op: "node.instruct",
      input: { target: "Home/Papers", text: "Keep originals" },
      user: true,
      base: true,
    },
    { op: "page.read", input: { target: "space" }, user: true },
    { op: "page.read", input: { target: "Home" }, user: true },
    { op: "page.history", input: { target: "space" }, user: true },
    { op: "activity.list", input: { limit: 50 }, user: true },
  ],
  // Several settings in one call: previewed and previewed again, set and sent again, one refused
  // for its second key, one from a read before another change, and an agent's, refused as the
  // person's; the label of what a setting moved, in the task's history.
  preferences: [
    {
      op: "task.add",
      input: { tasks: [{ title: "Sort the mail", effort: "XL" }] },
      as: "t0",
      user: true,
    },
    {
      op: "prefs.manage",
      input: {
        action: "set",
        set: [
          { key: "tasks.dedupe_window_days", value: 14 },
          { key: "tasks.effort_scale", value: "XS, S, M, L", moves: [{ from: "XL", to: "L" }] },
        ],
        dry_run: true,
      },
      user: true,
      base: true,
      retry: true,
    },
    {
      op: "prefs.manage",
      input: {
        action: "set",
        set: [
          { key: "tasks.dedupe_window_days", value: 14 },
          { key: "tasks.effort_scale", value: "XS, S, M, L", moves: [{ from: "XL", to: "L" }] },
        ],
      },
      user: true,
      base: true,
      retry: true,
      mark: "set",
    },
    {
      op: "prefs.manage",
      input: {
        action: "set",
        set: [
          { key: "tasks.dedupe_window_days", value: 7 },
          { key: "tasks.effort_scale", value: "S, M" },
        ],
      },
      user: true,
      base: true,
      retry: true,
    },
    {
      op: "prefs.manage",
      input: { action: "set", set: [{ key: "tasks.dedupe_window_days", value: 21 }] },
      user: true,
      base: true,
    },
    // The same key from the read before that change.
    {
      op: "prefs.manage",
      input: {
        action: "set",
        set: [
          { key: "tasks.effort_scale", reset: true },
          { key: "tasks.dedupe_window_days", value: 30 },
        ],
      },
      user: true,
      baseOf: "set",
    },
    {
      op: "prefs.manage",
      input: { action: "set", set: [{ key: "tasks.dedupe_window_days", value: 10 }] },
      base: true,
      retry: true,
    },
    { op: "prefs.manage", input: { action: "get" }, user: true },
    { op: "task.get", input: { task: "{t0}", sections: ["history"] }, user: true },
    { op: "activity.list", input: { limit: 50 }, user: true },
    // A move of the second setting with no size to move from: the refusal names that setting.
    {
      op: "prefs.manage",
      input: {
        action: "set",
        set: [
          { key: "tasks.dedupe_window_days", value: 12 },
          { key: "tasks.effort_scale", value: "S, M", moves: [{ from: "", to: "S" }] },
        ],
      },
      user: true,
      base: true,
    },
  ],
  // A change of the effort levels that moves tasks and keeps the list is a setting too: its answer
  // names no step, and Undo passes over it to the change before.
  "effort-moves": [
    {
      op: "task.add",
      input: { tasks: [{ title: "Sort the mail", effort: "XL" }] },
      as: "t0",
      user: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { title: "Sort the post" } },
      user: true,
      base: true,
    },
    {
      op: "prefs.manage",
      input: {
        action: "set",
        set: [{ key: "tasks.effort_scale", reset: true, moves: [{ from: "XL", to: "L" }] }],
      },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "task.get", input: { task: "{t0}" }, user: true },
  ],
  // Each kind of change a feed batch names, the Activity list says and a task's history shows: a
  // task's fields, its context replaced and appended, fields cleared, a log entry and a note
  // removed, a project renamed, moved to the top, archived and back, a task finished and
  // reopened; most of them an agent's.
  "change-kinds": [
    { op: "group.manage", input: { action: "create", path: "Home/Garden" }, user: true },
    {
      op: "task.add",
      input: { tasks: [{ title: "Mend the fence", under: "Home/Garden" }] },
      as: "t0",
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        set: {
          brief: "Buy two posts",
          status: "blocked",
          inbox: false,
          priority: 2,
          effort: "S",
          due: "2026-12-10",
          blocked_on: "Neighbour",
        },
      },
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", description: { mode: "replace", text: "The east side leans" } },
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", description: { mode: "append", text: "Posts: 2" } },
    },
    {
      op: "task.update",
      input: { task: "{t0}", clear: ["brief", "blocked_on", "due"] },
      base: true,
    },
    { op: "entry.add", input: { task: "{t0}", kind: "progress", text: "Measured" }, entry: "e0" },
    {
      op: "entry.add",
      input: { task: "{t0}", kind: "note", text: "Ask about paint" },
      user: true,
      entry: "e1",
    },
    {
      op: "note.remove",
      input: { task: "{t0}", remove: "{e1}" },
      user: true,
      base: true,
    },
    {
      op: "group.manage",
      input: { action: "rename", path: "Home/Garden", to: "Yard" },
      user: true,
      base: true,
    },
    {
      op: "group.manage",
      input: { action: "move", path: "Home/Yard", to: "space" },
      user: true,
      base: true,
    },
    { op: "group.manage", input: { action: "archive", path: "Yard" }, user: true, base: true },
    { op: "group.manage", input: { action: "unarchive", path: "Yard" }, user: true, base: true },
    { op: "task.finish", input: { task: "{t0}", outcome: "Two new posts" }, base: true },
    { op: "task.reopen", input: { task: "{t0}" }, user: true, base: true },
    { op: "task.get", input: { task: "{t0}", sections: ["history"] }, user: true },
    { op: "activity.list", input: { limit: 50 }, user: true },
  ],
  // What an update of a task sends: every part in one request (new groups, fields, an append,
  // a move, a source); conflicts of a set field and a cleared one, the set one first, although
  // the task's row holds them the other way; a move from a read
  // before another move; an update of a finished task that changes nothing, refused, and one
  // from a stale read, a conflict; an append refused for its size; sources detached from a
  // finished task and put back.
  "task-update": [
    // The level above a new project is there first: an add makes only the last level.
    { op: "group.manage", input: { action: "create", path: "Farm" }, user: true },
    {
      op: "task.add",
      input: { tasks: [{ title: "Paint the shed", brief: "Buy paint", effort: "M" }] },
      as: "t0",
      user: true,
    },
    {
      op: "task.add",
      // Its project the move below goes in: an add makes it, a move makes none.
      input: {
        tasks: [{ title: "Fix the gate", under: "Farm/Barn", sources: [ticket("gate-1")] }],
      },
      as: "t1",
      user: true,
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        set: { title: "Paint the barn", priority: 2, under: "Farm/Barn" },
        description: { mode: "append", text: "Two coats" },
        add_sources: [ticket("barn-1")],
      },
      base: true,
      retry: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { effort: "L" }, clear: ["brief"] },
      user: true,
      base: true,
      mark: "read",
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { blocked_on: "Bob" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { effort: "XL" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { blocked_on: "Ann" }, clear: ["effort"] },
      baseOf: "read",
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { under: "Home" } },
      user: true,
      base: true,
      mark: "moved",
    },
    { op: "task.update", input: { task: "{t0}", set: { under: "Farm" } }, user: true, base: true },
    { op: "task.update", input: { task: "{t0}", set: { under: "Garden" } }, baseOf: "moved" },
    {
      op: "task.update",
      input: { task: "{t1}", set: { priority: 3 } },
      user: true,
      base: true,
      mark: "open",
    },
    { op: "task.update", input: { task: "{t1}", set: { priority: 2 } }, user: true, base: true },
    { op: "task.finish", input: { task: "{t1}", outcome: "New hinge" }, user: true, base: true },
    { op: "task.update", input: { task: "{t1}", set: { priority: 2 } }, base: true, retry: true },
    { op: "task.update", input: { task: "{t1}", set: { priority: 1 } }, baseOf: "open" },
    {
      op: "task.update",
      input: { task: "{t1}", remove_sources: ["fixture:gate-1"] },
      base: true,
      retry: true,
    },
    {
      op: "task.update",
      input: { task: "{t1}", put_back_sources: ["fixture:gate-1"] },
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", description: { mode: "replace", text: "x".repeat(60_000) } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        set: { priority: 1 },
        description: { mode: "append", text: "y".repeat(8_000) },
      },
      user: true,
      base: true,
    },
    { op: "task.get", input: { task: "{t0}", sections: ["history", "sources"] }, user: true },
    { op: "task.get", input: { task: "{t1}", sections: ["history", "sources"] }, user: true },
  ],
  // Every refusal of an update the older parser and the handler make, each named as main names it:
  // its code, words, field and the part it is of.
  "task-update-refusals": [
    {
      op: "task.add",
      input: { tasks: [{ title: "Mend the shed", brief: "Wood", sources: [ticket("shed-1")] }] },
      as: "t0",
      user: true,
    },
    { op: "task.add", input: { tasks: [{ title: "Paint the fence" }] }, as: "t1", user: true },
    { op: "task.finish", input: { task: "{t1}", outcome: "Painted" }, user: true, base: true },
    {
      op: "task.add",
      input: { tasks: [{ title: "Old plan", sources: [ticket("gone-1")] }] },
      as: "t2",
      user: true,
    },
    { op: "task.delete", input: { tasks: ["{t2}"] }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { brief: "Buy nails" }, clear: ["brief"] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", clear: ["brief", "brief"] },
      user: true,
      base: true,
    },
    { op: "task.update", input: { task: "{t0}", clear: ["priority"] }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t0}", clear: ["folder", "folder"] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { folder: "~/a" }, clear: ["folder"] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        set: { title: "Mend it" },
        description: { mode: "append", text: "More" },
        add_sources: [{ key: "nocolon", kind: "ticket", title: "T" }],
      },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        set: { title: "Mend it" },
        description: { mode: "append", text: "   " },
      },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { title: "Mend it" }, description: { mode: "append", text: "" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { status: "In Progress!" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { status: "someday" } },
      user: true,
      base: true,
    },
    { op: "task.update", input: { task: "{t0}", set: { effort: "ZZ" } }, user: true, base: true },
    { op: "task.update", input: { task: "{t0}", set: { title: "" } }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { title: "x".repeat(5000) } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { brief: "x".repeat(500) } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { brief: "Two\nlines" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { blocked_on: "Two\nlines" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { blocked_on: "x".repeat(400) } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { due: "not a date" } },
      user: true,
      base: true,
    },
    { op: "task.update", input: { task: "{t0}", set: { priority: 7 } }, user: true, base: true },
    { op: "task.update", input: { task: "{t0}", set: { inbox: "yes" } }, user: true, base: true },
    { op: "task.update", input: { task: "{t0}", set: { under: "" } }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { folder: "relative/path" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { folder: "~/a\u0007b" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", description: { mode: "replace", text: "x".repeat(70_000) } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", add_sources: [{ key: "fixture:k1", kind: "tweet", title: "T" }] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        add_sources: [{ key: "fixture:k1", kind: "ticket", title: "x".repeat(600) }],
      },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", add_sources: [{ key: "fixture:k1", kind: "ticket" }] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        add_sources: [{ key: "fixture:k1", kind: "ticket", title: "T", url: "x".repeat(3000) }],
      },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        add_sources: Array.from({ length: 11 }, (_, i) => ({
          key: `fixture:many-${String(i)}`,
          kind: "ticket",
          title: "T",
        })),
      },
      user: true,
      base: true,
    },
    { op: "task.update", input: { task: "{t0}", add_sources: [] }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t0}", remove_sources: ["fixture:no-such"] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: {
        task: "{t0}",
        remove_sources: ["fixture:shed-1"],
        put_back_sources: ["fixture:shed-1"],
      },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", put_back_sources: ["fixture:shed-1"] },
      user: true,
      base: true,
    },
    { op: "task.update", input: { task: "{t0}", remove_sources: [""] }, user: true, base: true },
    { op: "task.update", input: { task: "", set: { title: "A" } }, user: true, base: true },
    { op: "task.update", input: { task: "Z-1", set: { title: "A" } }, user: true, base: true },
    { op: "task.update", input: { task: "M-999", set: { title: "A" } }, user: true, base: true },
    { op: "task.update", input: { task: "{t2}", set: { title: "A" } }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t2}", add_sources: [{ key: "fixture:k2", kind: "ticket", title: "T" }] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t2}", set: { folder: "{dir:b}" } },
      user: true,
      base: true,
    },
    { op: "task.update", input: { task: "{t2}", clear: ["folder"] }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t2}", remove_sources: ["fixture:gone-1"] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t1}", add_sources: [{ key: "fixture:k3", kind: "ticket", title: "T" }] },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t1}", set: { folder: "{dir:c}" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t1}", description: { mode: "append", text: "Late" } },
      user: true,
      base: true,
    },
    { op: "task.update", input: { task: "{t1}", set: { under: "Shed" } }, user: true, base: true },
    { op: "task.update", input: { task: "{t0}" }, user: true, base: true },
    { op: "task.update", input: { task: "{t0}", set: {} }, user: true, base: true },
    // A stale edit's conflicts in the older parser's order of its fields, whatever order it gave.
    {
      op: "task.update",
      input: { task: "{t0}", set: { priority: 3 } },
      user: true,
      base: true,
      mark: "read",
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { focus: true, due: "2026-12-20" } },
      user: true,
      base: true,
    },
    {
      op: "task.update",
      input: { task: "{t0}", set: { due: "2026-12-24", focus: false } },
      user: true,
      baseOf: "read",
    },
    // An append within the characters a part may have but over 64 KiB in bytes, after a title.
    {
      op: "task.update",
      input: {
        task: "{t0}",
        set: { title: "Mend it twice" },
        description: { mode: "append", text: "€".repeat(22_000) },
      },
      user: true,
      base: true,
    },
    { op: "task.update", input: { task: "{t0}", set: { effort: "S!" } }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { blocked_on: "   " } },
      user: true,
      base: true,
    },
  ],
  // Every refusal of a finish, a reopen, a move to the Trash and a restore that the older parser
  // and the handlers make, each named as main names it: code, words, field and part.
  "task-finish-refusals": [
    { op: "task.add", input: { tasks: [{ title: "Fix the gate" }] }, as: "t0", user: true },
    { op: "task.add", input: { tasks: [{ title: "Oil the hinge", under: "{t0}" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "Paint the fence" }] }, as: "t1", user: true },
    { op: "task.add", input: { tasks: [{ title: "Plant the bulbs" }] }, as: "t2", user: true },
    { op: "task.finish", input: { task: "{t2}", outcome: "Planted" }, user: true, base: true },
    { op: "task.add", input: { tasks: [{ title: "Old plan" }] }, as: "t3", user: true },
    { op: "task.delete", input: { tasks: ["{t3}"] }, user: true, base: true },
    { op: "task.add", input: { tasks: [{ title: "Sweep the yard" }] }, as: "t4", user: true },
    { op: "task.finish", input: { task: "{t0}", outcome: "Done" }, user: true, base: true },
    { op: "task.finish", input: { task: "{t2}", outcome: "Again" }, user: true, base: true },
    { op: "task.finish", input: { task: "{t3}", outcome: "Done" }, user: true, base: true },
    { op: "task.finish", input: { task: "M-999", outcome: "Done" }, user: true, base: true },
    { op: "task.finish", input: { task: "Z-1", outcome: "Done" }, user: true, base: true },
    { op: "task.finish", input: { task: "", outcome: "Done" }, user: true, base: true },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "x".repeat(70_000) },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "€".repeat(22_000) },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", finished: "2099-01-01" },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", finished: "not a date" },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", learnings: ["Measure twice"] },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", status: "later" },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", subtasks: "some" },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", follow_ups: [{ title: "" }] },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: {
        task: "{t1}",
        outcome: "Done",
        follow_ups: [{ title: "Next", sources: [{ key: "nocolon", kind: "ticket", title: "T" }] }],
      },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", follow_ups: [{ title: "Next", effort: "S!" }] },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", follow_ups: [{ title: "Next", status: "someday" }] },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: {
        task: "{t1}",
        outcome: "Done",
        follow_ups: [{ title: "Next" }, { title: "Then", log: "" }],
      },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: {
        task: "{t1}",
        outcome: "Done",
        follow_ups: Array.from({ length: 11 }, (_, i) => ({ title: `Next ${String(i)}` })),
      },
      user: true,
      base: true,
    },
    { op: "task.finish", input: { task: "{t1}" }, base: true },
    { op: "task.finish", input: { task: "{t1}", outcome: "" }, user: true, base: true },
    { op: "task.reopen", input: { task: "{t1}" }, user: true, base: true },
    { op: "task.reopen", input: { task: "{t3}" }, user: true, base: true },
    { op: "task.reopen", input: { task: "M-999" }, user: true, base: true },
    { op: "task.reopen", input: { task: "{t2}", reason: "x".repeat(300) }, user: true, base: true },
    { op: "task.reopen", input: { task: "{t2}", reason: "Two\nlines" }, user: true, base: true },
    { op: "task.delete", input: { tasks: [] }, user: true, base: true },
    { op: "task.delete", input: {}, user: true, base: true },
    { op: "task.delete", input: { tasks: ["M-999"] }, user: true, base: true },
    { op: "task.delete", input: { tasks: ["Z-1"] }, user: true, base: true },
    { op: "task.delete", input: { tasks: [""] }, user: true, base: true },
    { op: "task.delete", input: { tasks: ["{t3}"] }, user: true, base: true },
    { op: "task.delete", input: { tasks: ["{t1}", "{t1}"] }, user: true, base: true },
    {
      op: "task.delete",
      input: { tasks: ["{t1}"], reason: "x".repeat(300) },
      user: true,
      base: true,
    },
    {
      op: "task.delete",
      input: { tasks: ["{t1}"], change: "op_00000000000000000000000000" },
      user: true,
      base: true,
    },
    { op: "task.delete", input: { tasks: ["{t1}"], restore: true }, user: true, base: true },
    { op: "task.delete", input: { tasks: ["M-999"], restore: true }, user: true, base: true },
    {
      op: "task.delete",
      input: { restore: true, change: "op_00000000000000000000000000" },
      user: true,
      base: true,
    },
    { op: "task.delete", input: { restore: true, change: "not an id" }, user: true, base: true },
    {
      op: "task.delete",
      input: { tasks: Array.from({ length: 101 }, (_, i) => `M-${String(i + 1)}`) },
      user: true,
      base: true,
    },
    // From a read before another change: a finish, a reopen, a move to the Trash and a restore.
    {
      op: "task.update",
      input: { task: "{t4}", set: { priority: 3 } },
      user: true,
      base: true,
      mark: "read",
    },
    {
      op: "task.update",
      input: { task: "{t4}", set: { title: "Sweep the yard twice" } },
      user: true,
      base: true,
    },
    { op: "task.finish", input: { task: "{t4}", outcome: "Swept" }, user: true, baseOf: "read" },
    { op: "task.delete", input: { tasks: ["{t4}"] }, user: true, baseOf: "read" },
    {
      op: "task.finish",
      input: { task: "{t4}", outcome: "Swept" },
      user: true,
      base: true,
      mark: "done",
    },
    { op: "task.update", input: { task: "{t2}", set: { priority: 2 } }, user: true, base: true },
    { op: "task.reopen", input: { task: "{t4}" }, user: true, baseOf: "read" },
    { op: "task.delete", input: { tasks: ["{t1}"] }, user: true, base: true, mark: "trashed" },
    { op: "task.update", input: { task: "{t4}", set: { priority: 1 } }, user: true, base: true },
    { op: "task.delete", input: { tasks: ["{t1}"], restore: true }, user: true, baseOf: "read" },
    // An agent's finish without an outcome, and one of a task the person finished.
    { op: "task.finish", input: { task: "{t0}" }, base: true },
    { op: "task.finish", input: { task: "{t2}", outcome: "Again" }, base: true },
    // A pasted reference with a control character, or a line break at its end, names no task,
    // never the task its cleaned form would; and a finish instant before 1970.
    { op: "task.delete", input: { tasks: ["M-\u00071"] }, user: true, base: true },
    { op: "task.delete", input: { tasks: ["M-1\n"] }, user: true, base: true },
    { op: "task.reopen", input: { task: "M-\u00074" }, user: true, base: true },
    { op: "task.finish", input: { task: "M-1\n", outcome: "Done" }, user: true, base: true },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", finished: "1969-12-31T23:59:59Z" },
      user: true,
      base: true,
    },
  ],
  // What a call of drafts sends: a draft that finds its task by a source's key, its log and
  // sources left out or added; a bad size on the second draft; missing groups two drafts share,
  // made once; a folder each; a finish whose two follow-ups are in new groups.
  "task-add": [
    // The level above a new project is there first: an add makes only the last level.
    { op: "group.manage", input: { action: "create", path: "Farm" }, user: true },
    { op: "group.manage", input: { action: "create", path: "Yard" }, user: true },
    {
      op: "task.add",
      input: { tasks: [{ title: "Fix the gate", sources: [ticket("gate-1")], log: "Reported" }] },
      as: "t0",
      user: true,
    },
    {
      op: "task.add",
      input: { tasks: [{ title: "Gate again", sources: [ticket("gate-1")], log: "Seen again" }] },
      retry: true,
    },
    {
      op: "task.add",
      input: {
        tasks: [
          {
            title: "Gate once more",
            sources: [ticket("gate-1"), ticket("gate-2")],
            on_existing: "add_sources",
            log: "More",
          },
        ],
      },
    },
    {
      op: "task.add",
      input: {
        tasks: [{ title: "Gate as new", sources: [ticket("gate-1")], on_existing: "create_new" }],
      },
    },
    {
      op: "task.add",
      input: {
        tasks: [
          { title: "Sand the fence", effort: "S" },
          { title: "Stain the fence", effort: "ZZ" },
        ],
      },
      user: true,
    },
    {
      op: "task.add",
      input: {
        tasks: [
          { title: "Sand the fence", under: "Farm/Barn" },
          {
            title: "Stain the fence",
            under: "Farm/Barn",
            log: "Two coats",
            sources: [ticket("fence-1")],
          },
        ],
      },
      retry: true,
    },
    {
      op: "task.add",
      input: {
        tasks: [
          { title: "Clear the shed", folder: "{dir:a}" },
          { title: "Clear the loft", folder: "{dir:b}" },
        ],
      },
      user: true,
    },
    {
      op: "task.finish",
      input: {
        task: "{t0}",
        outcome: "Fixed",
        follow_ups: [
          { title: "Paint the gate", under: "Yard/Front" },
          { title: "Paint the post", under: "Yard/Front", sources: [ticket("post-1")] },
        ],
      },
      base: true,
      retry: true,
    },
    {
      op: "task.get",
      input: { task: "{t0}", sections: ["log", "sources", "history"] },
      user: true,
    },
    { op: "task.add", input: { tasks: [{ title: "Oil the hinge", under: "{t0}" }] }, user: true },
  ],
  // Every refusal of drafts the older parser and the handler make, each named as main names it:
  // its code, words, field and the draft and part it is of.
  "task-add-refusals": [
    { op: "task.add", input: { tasks: [{ title: "Fix the gate" }] }, as: "t1", user: true },
    { op: "task.add", input: { tasks: [{ title: "Plant the bulbs" }] }, as: "t2", user: true },
    { op: "task.finish", input: { task: "{t2}", outcome: "Planted" }, user: true, base: true },
    { op: "task.add", input: { tasks: [{ title: "Old plan" }] }, as: "t3", user: true },
    { op: "task.delete", input: { tasks: ["{t3}"] }, user: true, base: true },
    { op: "task.add", input: { tasks: [{ title: "" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "x".repeat(5000) }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "Two\nlines" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A" }, { title: "" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", brief: "x".repeat(500) }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", brief: "Two\nlines" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", status: "In!" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", status: "someday" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", priority: 7 }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", inbox: "yes" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", effort: "S!" }] }, user: true },
    {
      op: "task.add",
      input: { tasks: [{ title: "A" }, { title: "B", effort: "ZZ" }] },
      user: true,
    },
    { op: "task.add", input: { tasks: [{ title: "A", due: "not a date" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", blocked_on: "   " }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", blocked_on: "x".repeat(400) }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", created: "2099-01-01" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", created: "not a date" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", folder: "relative/path" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", folder: "~/a\u0007b" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", folder: "~/not-there" }] }, user: true },
    {
      op: "task.add",
      input: { tasks: [{ title: "A", sources: [{ key: "nocolon", kind: "ticket", title: "T" }] }] },
      user: true,
    },
    {
      op: "task.add",
      input: {
        tasks: [
          { title: "A" },
          { title: "B", sources: [{ key: "fixture:x", kind: "tweet", title: "T" }] },
        ],
      },
      user: true,
    },
    {
      op: "task.add",
      input: { tasks: [{ title: "A", sources: [{ key: "fixture:x", kind: "ticket" }] }] },
      user: true,
    },
    {
      op: "task.add",
      input: {
        tasks: [
          { title: "A", sources: [{ key: "fixture:x", kind: "ticket", title: "x".repeat(600) }] },
        ],
      },
      user: true,
    },
    {
      op: "task.add",
      input: {
        tasks: [
          {
            title: "A",
            sources: [{ key: "fixture:x", kind: "ticket", title: "T", url: "x".repeat(3000) }],
          },
        ],
      },
      user: true,
    },
    {
      op: "task.add",
      input: {
        tasks: [
          {
            title: "A",
            sources: Array.from({ length: 11 }, (_, i) => ({
              key: `fixture:m-${String(i)}`,
              kind: "ticket",
              title: "T",
            })),
          },
        ],
      },
      user: true,
    },
    {
      op: "task.add",
      input: {
        tasks: [
          {
            title: "A",
            sources: [{ ...ticket("x"), url: "https://example.com/a\nb" }],
          },
        ],
      },
      user: true,
    },
    // The largest call there is makes every draft and every project.
    { op: "task.add", input: { tasks: wideDrafts() }, user: true, created: 25 },
    {
      op: "task.add",
      input: {
        tasks: [
          { title: "A", sources: [ticket("dup-1")] },
          { title: "B", sources: [ticket("dup-1")] },
        ],
      },
      user: true,
    },
    {
      op: "task.add",
      input: { tasks: [{ title: "A", description: "\u20ac".repeat(22_000) }] },
      user: true,
    },
    {
      op: "task.add",
      input: { tasks: [{ title: "A", description: "x".repeat(70_000) }] },
      user: true,
    },
    { op: "task.add", input: { tasks: [{ title: "A", log: "" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", log: "   " }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", log: "x".repeat(20_000) }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", on_existing: "merge" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", on_existing: "add_sources" }] }, user: true },
    { op: "task.add", input: { tasks: [] }, user: true },
    {
      op: "task.add",
      input: { tasks: Array.from({ length: 26 }, (_, i) => ({ title: `Task ${String(i)}` })) },
      user: true,
    },
    { op: "task.add", input: { tasks: [{ title: "A", under: "" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", under: "Farm//Barn" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", under: "x".repeat(300) }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", under: "M-999" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", under: "Z-1" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", under: "{t2}" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", under: "{t3}" }] }, user: true },
    { op: "task.add", input: { tasks: [{ title: "A", under: "{t1}", area: "Farm" }] }, user: true },
    {
      op: "task.add",
      input: { tasks: [{ title: "A", under: "{t1}", folder: "{dir:c}" }] },
      user: true,
    },
    { op: "task.add", input: { tasks: [{ title: "A", focus: "yes" }] }, user: true },
    {
      op: "task.finish",
      input: { task: "{t1}", outcome: "Done", follow_ups: [{ title: "Next", under: "{t1}" }] },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: {
        task: "{t1}",
        outcome: "Done",
        follow_ups: [{ title: "Next" }, { title: "Then", effort: "ZZ" }],
      },
      user: true,
      base: true,
    },
    {
      op: "task.finish",
      input: {
        task: "{t1}",
        outcome: "Done",
        follow_ups: [{ title: "Next", folder: "relative/path" }],
      },
      user: true,
      base: true,
    },
    { op: "task.add", input: { tasks: [{ title: "A" }] } },
    { op: "task.add", input: { tasks: [{ title: "A", focus: true }] } },
  ],
  // Undo and Redo: each refusal, and an Undo then a Redo after each kind of change a person makes,
  // those Undo passes over among them (sources, a folder, a preference); and where the writer's
  // rule and the service's script check differ.
  "undo-redo": [
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "history.undo", input: { commit: "op_00000000000000000000000000" }, user: true },
    { op: "history.undo", input: { commit: "nope" }, user: true },
    { op: "task.add", input: { tasks: [{ title: "Fix the gate" }] }, as: "t0", user: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "task.add",
      input: { tasks: Array.from({ length: 10 }, (_, i) => ({ title: `Chore ${String(i + 1)}` })) },
      user: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    // The level above a new project is there first, by the script: the person's add makes only
    // the last level and the task, and Undo takes back both.
    { op: "group.manage", input: { action: "create", path: "Farm" } },
    {
      op: "task.add",
      input: { tasks: [{ title: "Paint the barn", under: "Farm/Barn" }] },
      as: "t1",
      user: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { title: "Mend the gate" } },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { brief: "Buy a hinge" } },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "task.update",
      input: { task: "{t0}", description: { mode: "append", text: "The east post" } },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.update", input: { task: "{t0}", set: { under: "Yard" } }, user: true, base: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.update", input: { task: "{t0}", set: { inbox: true } }, user: true, base: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.update", input: { task: "{t0}", set: { priority: 2 } }, user: true, base: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "task.update",
      input: { task: "{t0}", add_sources: [ticket("gate-1")] },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "task.update",
      input: { task: "{t0}", remove_sources: ["fixture:gate-1"] },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { folder: "{dir:a}" } },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.finish", input: { task: "{t0}", outcome: "Mended" }, user: true, base: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.reopen", input: { task: "{t0}" }, user: true, base: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.delete", input: { tasks: ["{t0}"] }, user: true, base: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.delete", input: { tasks: ["{t0}"], restore: true }, user: true, base: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "entry.add",
      input: { task: "{t1}", kind: "note", text: "Red paint" },
      user: true,
      entry: "e0",
    },
    { op: "note.remove", input: { task: "{t1}", remove: "{e0}" }, user: true, base: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    {
      op: "page.write",
      input: { action: "create", task: "{t1}", title: "Colours", body: "Barn red." },
      user: true,
      page: "g0",
    },
    {
      op: "page.write",
      input: { action: "edit", target: "{g0}", old: "Barn red.", new: "Oxide red." },
      user: true,
      base: true,
    },
    // A page's text and a preference are read after each step, as no task's view shows them.
    { op: "page.read", input: { target: "{g0}" }, user: true },
    { op: "history.undo", input: {}, user: true },
    { op: "page.read", input: { target: "{g0}" }, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "page.read", input: { target: "{g0}" }, user: true },
    {
      op: "prefs.manage",
      input: { action: "set", set: [{ key: "tasks.dedupe_window_days", value: 9 }] },
      user: true,
      base: true,
    },
    { op: "prefs.manage", input: { action: "get", keys: [DEDUPE] }, user: true },
    { op: "history.undo", input: {}, user: true },
    { op: "prefs.manage", input: { action: "get", keys: [DEDUPE] }, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "prefs.manage", input: { action: "get", keys: [DEDUPE] }, user: true },
    // A change undone already, named again.
    {
      op: "task.update",
      input: { task: "{t1}", set: { title: "Paint the red barn" } },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true, change: "c0" },
    { op: "history.undo", input: { commit: "{c0}" }, user: true },
    // An agent's change, and an agent's Undo and Redo: the person's alone.
    {
      op: "task.update",
      input: { task: "{t1}", set: { title: "Paint the barn again" } },
      base: true,
    },
    { op: "history.undo", input: {} },
    { op: "history.redo", input: {} },
    // Redo of a step an agent has changed since: kept as theirs.
    {
      op: "task.update",
      input: { task: "{t1}", set: { title: "Paint the barn white" } },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    {
      op: "task.update",
      input: { task: "{t1}", set: { title: "Paint the barn grey" } },
      base: true,
    },
    { op: "history.redo", input: {}, user: true },
    // Redo after a new step: nothing to redo.
    {
      op: "task.update",
      input: { task: "{t1}", set: { brief: "Two coats" } },
      user: true,
      base: true,
    },
    { op: "history.undo", input: {}, user: true },
    {
      op: "task.update",
      input: { task: "{t1}", set: { title: "Paint the shed" } },
      user: true,
      base: true,
    },
    { op: "history.redo", input: {}, user: true },
    // Where the writer's rule and the service's check differ: a routine's time done, and a
    // project's source moved to the Trash, each the person's own after a step of theirs.
    {
      op: "routine.manage",
      input: { action: "make", title: "Water the plants", rule: "FREQ=WEEKLY;BYDAY=SA", tz: "UTC" },
      as: "r0",
      user: true,
    },
    {
      op: "task.update",
      input: { task: "{t1}", set: { title: "Paint the shed blue" } },
      user: true,
      base: true,
    },
    { op: "routine.manage", input: { action: "done", routine: "{r0}" }, user: true, base: true },
    { op: "history.undo", input: { check_script: true }, user: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "group.manage", input: { action: "create", path: "Home" }, user: true },
    {
      op: "page.write",
      input: { action: "create", on: "Home", source: ticket("deed") },
      user: true,
      page: "s0",
    },
    {
      op: "task.update",
      input: { task: "{t1}", set: { title: "Paint the shed green" } },
      user: true,
      base: true,
    },
    {
      op: "page.write",
      input: { action: "trash", target: "{s0}", on: "Home", why: "gone" },
      user: true,
      base: true,
    },
    { op: "history.undo", input: { check_script: true }, user: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "task.get", input: { task: "{t1}", sections: ["history"] }, user: true },
  ],
  // A script writes between the person's step and its Undo: a routine's time done, then a
  // project's source moved to the Trash. The writer's rule counts both steps; the script check
  // does not, so the two tell apart here.
  "undo-after-script": [
    { op: "task.add", input: { tasks: [{ title: "Sweep the yard" }] }, as: "t0", user: true },
    {
      op: "routine.manage",
      input: { action: "make", title: "Feed the hens", rule: "FREQ=DAILY", tz: "UTC" },
      as: "r0",
      user: true,
    },
    { op: "routine.manage", input: { action: "done", routine: "{r0}" }, user: true, base: true },
    {
      op: "task.update",
      input: { task: "{t0}", set: { title: "Sweep the whole yard" } },
      base: true,
    },
    { op: "history.undo", input: { check_script: true }, user: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
    { op: "group.manage", input: { action: "create", path: "Coop" }, user: true },
    {
      op: "page.write",
      input: { action: "create", on: "Coop", source: ticket("coop") },
      user: true,
      page: "s0",
    },
    {
      op: "page.write",
      input: { action: "trash", target: "{s0}", on: "Coop", why: "gone" },
      user: true,
      base: true,
    },
    { op: "entry.add", input: { task: "{t0}", kind: "progress", text: "Swept half" } },
    { op: "history.undo", input: { check_script: true }, user: true },
    { op: "history.undo", input: {}, user: true },
    { op: "history.redo", input: {}, user: true },
  ],
  // The folder writes of folder.manage and group.manage, and each of their refusals: a project made
  // for a folder (named by it, in a new project at the top, in an existing one), one found with the folder already
  // and sent again after an Undo, a folder set and cleared on a project and a task, and what each
  // entry refuses before and in the writer.
  folders: [
    { op: "task.add", input: { tasks: [{ title: "Mend the fence" }] }, as: "t0", user: true },
    { op: "task.add", input: { tasks: [{ title: "Old shed" }] }, as: "t1", user: true },
    { op: "task.delete", input: { tasks: ["{t1}"] }, user: true, base: true },
    { op: "folder.manage", input: { action: "add_project", folder: "{dir:a}" }, user: true },
    { op: "folder.manage", input: SHED, user: true, sent: "made" },
    { op: "folder.manage", input: SHED, user: true, sent: "found" },
    {
      op: "folder.manage",
      input: { action: "add_project", project: "Loft", under: "Yard", folder: "{dir:c}" },
      user: true,
    },
    { op: "history.undo", input: {}, user: true },
    { op: "folder.manage", input: SHED, user: true, again: "found" },
    { op: "folder.manage", input: SHED, user: true, again: "made" },
    {
      op: "folder.manage",
      input: { action: "set", project: "Yard/Shed", folder: "{dir:c}" },
      user: true,
      base: true,
    },
    {
      op: "folder.manage",
      input: { action: "set", task: "{t0}", folder: "{dir:a}" },
      user: true,
      base: true,
    },
    { op: "folder.manage", input: { action: "clear", task: "{t0}" }, user: true, base: true },
    { op: "folder.manage", input: { action: "clear", task: "{t0}" }, user: true, base: true },
    {
      op: "folder.manage",
      input: { action: "clear", project: "Yard/Shed" },
      user: true,
      base: true,
    },
    // What folder.manage refuses.
    { op: "folder.manage", input: { action: "set", task: "{t1}", folder: "{dir:a}" }, user: true },
    { op: "folder.manage", input: { action: "set", task: "M-999", folder: "{dir:a}" }, user: true },
    { op: "folder.manage", input: { action: "clear", task: "M-999" }, user: true },
    {
      op: "folder.manage",
      input: { action: "set", project: "Nowhere", folder: "{dir:a}" },
      user: true,
    },
    {
      op: "folder.manage",
      input: { action: "add_project", task: "{t0}", folder: "{dir:a}" },
      user: true,
    },
    { op: "folder.manage", input: { action: "set", folder: "{dir:a}" }, user: true },
    {
      op: "folder.manage",
      input: { action: "set", task: "{t0}", under: "Yard", folder: "{dir:a}" },
      user: true,
    },
    {
      op: "folder.manage",
      input: { action: "clear", task: "{t0}", folder: "{dir:a}" },
      user: true,
    },
    { op: "folder.manage", input: { action: "set", task: "{t0}" }, user: true },
    {
      op: "folder.manage",
      input: { action: "set", task: "{t0}", folder: "relative/path" },
      user: true,
    },
    // A root has no name to give a project; a folder that is not there, a file, and the space's own
    // folder are no task's.
    { op: "folder.manage", input: { action: "add_project", folder: "{root}" }, user: true },
    ...["{gone:shed}", "{file:shed-note}", "{space}"].map((folder): Step => ({
      op: "folder.manage",
      input: { action: "set", task: "{t0}", folder },
      user: true,
      base: true,
    })),
    // group.manage's folder writes: a project made with its folder (the level above too), found with it,
    // refused another one, given another, and cleared; a project found without a folder, again
    // after an Undo.
    {
      op: "group.manage",
      input: { action: "create", path: "Barn/Stall", folder: "{dir:b}" },
      user: true,
    },
    {
      op: "group.manage",
      input: { action: "create", path: "Barn/Stall", folder: "{dir:b}" },
      user: true,
    },
    {
      op: "group.manage",
      input: { action: "create", path: "Barn/Stall", folder: "{dir:c}" },
      user: true,
    },
    {
      op: "group.manage",
      input: { action: "set_folder", path: "Barn/Stall", folder: "{dir:a}" },
      user: true,
      base: true,
    },
    {
      op: "group.manage",
      input: { action: "clear_folder", path: "Barn/Stall" },
      user: true,
      base: true,
    },
    {
      op: "group.manage",
      input: { action: "clear_folder", path: "Barn/Stall" },
      user: true,
      base: true,
    },
    { op: "group.manage", input: BARN, user: true, sent: "barn" },
    { op: "history.undo", input: {}, user: true },
    { op: "group.manage", input: BARN, user: true, again: "barn" },
    { op: "group.manage", input: SILO, user: true, sent: "silo" },
    { op: "history.undo", input: {}, user: true },
    { op: "group.manage", input: SILO, user: true, again: "silo" },
    {
      op: "group.manage",
      input: { action: "set_folder", path: "Barn/Nowhere", folder: "{dir:a}" },
      user: true,
      base: true,
    },
    {
      op: "group.manage",
      input: { action: "set_folder", path: "Barn/Stall" },
      user: true,
      base: true,
    },
    ...["{gone:stall}", "{file:stall-note}", "{space}"].map((folder): Step => ({
      op: "group.manage",
      input: { action: "set_folder", path: "Barn/Stall", folder },
      user: true,
      base: true,
    })),
    { op: "group.manage", input: { action: "clear_folder", path: "Barn/Stall" }, user: true },
    {
      op: "group.manage",
      input: { action: "archive", path: "Barn/Stall", folder: "{dir:a}" },
      user: true,
      base: true,
    },
    { op: "group.manage", input: { action: "list" }, user: true },
  ],
};

describe("[S2.replay.recorded] named sequences of the write path, held to their transcript", () => {
  test(
    "notes on a project and the space, compound drafts, a refused launch sent again, a routine made, done, skipped and paused, a page edited, a note refused for its reference or its text, and Undo held back by a script answer as recorded",
    async () => {
      const transcript = transcriptOf("named", true);
      for (const [name, steps] of Object.entries(NAMED)) await recorded(transcript, name, steps);
      transcript.close();
    },
    LONG,
  );
});

describe("[S2.replay.recorded] a refusal writes nothing", () => {
  test("a script's first call, refused, leaves the feed where it was", async () => {
    const name = "script-first-refused";
    now[0] = START;
    const space = await newSpace(w, name, undefined, { now: () => START, random: seeded(name) });
    try {
      const reader = w.service.ops.spaces().find((s) => s.id === space.id)?.reader;
      if (reader === undefined) throw new Error("The space has no reader");
      const feed = () => readBatch(reader, 0, { limit: 1_000_000 });
      const before = await feed();
      const source = { ...ticket("x"), url: "https://example.com/a\nb" };
      const step: Step = { op: "task.add", input: { tasks: [{ title: "A", sources: [source] }] } };
      const [played] = await play(w, space, [step], outside, { ops: pinned });
      expect(played?.answer.status).toBe("error");
      expect(await feed()).toEqual(before);
    } finally {
      await space.close();
    }
  });
});

describe("[S2.replay.recorded] the tasks agents changed lately, as Recent lists them", () => {
  test("newest commit first, a commit's tasks by ID, the highest first, also where the limit falls among them", async () => {
    const name = "recent-limit";
    now[0] = START;
    const space = await newSpace(w, name, undefined, { now: () => START, random: seeded(name) });
    try {
      // The oldest commit's three tasks under 98 newer ones: the limit takes two of the three.
      const sizes = [3, 25, 25, 25, 23];
      const steps = sizes.map((n, k): Step => ({
        op: "task.add",
        input: {
          tasks: Array.from({ length: n }, (_, i) => ({
            title: `Batch ${String(k)} ${String(i)}`,
          })),
        },
      }));
      const played = await play(w, space, steps, outside, {
        ops: pinned,
        beforeStep: (i) => {
          now[0] = START + (i + 1) * 60_000;
        },
      });
      const made = played.map(({ answer }) =>
        (answer.said as { tasks: { id: string }[] }).tasks.map((t) => t.id),
      );
      const reader = w.service.ops.spaces().find((s) => s.id === space.id)?.reader;
      if (reader === undefined) throw new Error("The space has no reader");
      const recent = (await readSnapshot(reader, undefined, now[0])).agent_changes;
      const highestFirst = (ids: string[]) => [...ids].sort().reverse();
      expect(recent.map((c) => c.task)).toEqual(
        made.reverse().flatMap(highestFirst).slice(0, AGENT_CHANGE_TASKS),
      );
    } finally {
      await space.close();
    }
  }, 120_000);
});

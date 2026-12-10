// `renderRow` as data: one case per view
// with the context its view gives it, then each column's rules. The model holds message IDs; the
// tests format them with the page's own catalogue, so they read the words a person sees.
import { createIntl } from "react-intl";
import { describe, expect, test } from "vitest";
import { PRODUCT_NAME, CLI_NAME } from "@ttasks/brand";
import { EFFORT_LEVELS, type EffortLevel } from "@ttasks/contracts/preferences";
import type { Instance } from "@ttasks/contracts/runs";
import en from "../i18n/en.json" with { type: "json" };
import type { MessageId, Values } from "../i18n/intl.tsx";
import { sayMsg } from "./say.ts";
import type { TaskRow } from "@ttasks/client/store";
import type { Clock, Grouping } from "@ttasks/client/today";
import { tileClick } from "./launch.ts";
import {
  contextFor,
  renderRow,
  type Msg,
  type RowInput,
  type RowModel,
  type RowView,
} from "./model.ts";

const intl = createIntl({
  locale: "en",
  messages: en,
  onError: (e) => {
    throw e;
  },
});
const t = (id: MessageId, values?: Values) =>
  intl.formatMessage({ id }, { product: PRODUCT_NAME, cli: CLI_NAME, ...values });
const say = (m: Msg | undefined): string | undefined =>
  m === undefined ? undefined : sayMsg(t, m);

// Thursday 12 November 2026, 09:00 in Amsterdam: a fixed day for the tests.
const CLOCK: Clock = {
  today: "2026-11-12",
  now: Date.UTC(2026, 10, 12, 8, 0),
  timeZone: "Europe/Amsterdam",
  locale: "en",
};
const DAY = 86_400_000;
const daysAgo = (n: number) => CLOCK.now - n * DAY;

const CX: Instance = {
  key: "cx",
  app: "Codex",
  label: "Codex · work",
  target: "codex-cli",
  route: "terminal",
};
const CC: Instance = {
  key: "cc",
  app: "Claude Code",
  label: "Claude Code · work",
  target: "claude-cli",
  route: "terminal",
};

let next = 0;
function task(fields: Partial<TaskRow> & { title: string }): TaskRow {
  next += 1;
  return {
    id: `t_${String(next)}`,
    ref: `M-${String(next)}`,
    status: "open",
    inbox: false,
    parent: "sp_0123456789abcdefghjkmnpqrs",
    lifecycle: "active",
    position: "a0",
    created_at: daysAgo(1),
    version: 1,
    ...fields,
  };
}

const BRIGHTSIDE = { area: { title: "Brightside Bikes", slot: 2 } };
const LUMEN = { area: { title: "Lumen", slot: 1 }, project: { title: "Lumen Health" } };

function row(t: TaskRow, extra: Partial<RowInput> = {}): RowInput {
  return { task: t, instances: [CX, CC], ...extra };
}

const ctx = (view: RowView, grouping: Grouping) => contextFor(view, grouping, CLOCK, EFFORT_LEVELS);

/** What a person reads off a row: its words, column by column. */
function read(model: RowModel) {
  return {
    title: model.title,
    chip: say(model.chip?.text),
    prefix: model.prefix?.text,
    dot: model.prefix?.slot,
    summary: model.summary,
    due: say(model.due?.text),
    tone: model.due?.tone,
    age: say(model.age?.text),
    priority: model.priority,
    starred: model.starred,
    tile: model.launch.state,
    target: model.launch.instance?.target,
    description: model.description.map(say),
  };
}

describe("[A5.3.6.web.render-row] renderRow, one case per view", () => {
  test("Today mixes areas: the summary line starts with the area dot and the project", () => {
    const release = task({
      title: "Release 2.4 to the app stores",
      brief: "Build, upload and fill in the release notes",
      priority: 1,
      due_date: "2026-11-17",
      created_at: daysAgo(6),
    });
    expect(read(renderRow(row(release, BRIGHTSIDE), ctx("today", "flat")))).toEqual({
      title: "Release 2.4 to the app stores",
      chip: undefined,
      prefix: "Brightside Bikes",
      dot: 2,
      summary: "Build, upload and fill in the release notes",
      due: "Tue 17",
      tone: "soon",
      age: "6d",
      priority: 1,
      starred: false,
      tile: "ready",
      target: "codex-cli",
      description: [
        "Brightside Bikes",
        "due Tuesday 17 November",
        "priority 1",
        "created Friday 6 November",
      ],
    });
    // A project's name stands for its area on the summary line.
    const sync = renderRow(
      row(task({ title: "Check the CSV columns" }), LUMEN),
      ctx("today", "flat"),
    );
    expect(sync.prefix).toEqual({ slot: 1, text: "Lumen Health" });
    // A finished subtask names the task it belongs to after its place.
    const step = renderRow(
      row(task({ title: "Map the columns", lifecycle: "completed", above: "t_parent" }), {
        ...LUMEN,
        above: { title: "Import the CSV" },
      }),
      ctx("completed", "flat"),
    );
    expect(step.prefix).toEqual({ slot: 1, text: "Lumen Health › Import the CSV" });
    // Under a task in no project: the task alone.
    const loose = renderRow(
      row(task({ title: "Map the rows", lifecycle: "completed", above: "t_parent" }), {
        above: { title: "Import the CSV" },
      }),
      ctx("completed", "flat"),
    );
    expect(loose.prefix).toEqual({ text: "Import the CSV" });
    // Indented under its task in the list: that row names the place, so this one names none.
    const under = renderRow(
      row(task({ title: "Map the columns", above: "t_parent" }), {
        ...LUMEN,
        above: { title: "Import the CSV" },
        nested: true,
      }),
      ctx("today", "flat"),
    );
    expect(under.prefix).toBeUndefined();
    expect(under.description.map(say)).not.toContain("Lumen Health › Import the CSV");
  });

  test("Today: a blocked task carries its person's chip", () => {
    const photos = task({
      title: "New product photos",
      status: "blocked",
      blocked_on: "Tom Haas",
      priority: 4,
    });
    const r = read(renderRow(row(photos, BRIGHTSIDE), ctx("today", "flat")));
    expect(r.chip).toBe("Tom Haas");
    expect(r.due).toBeUndefined();
    expect(r.priority).toBeUndefined();
    expect(r.description).toEqual([
      "Brightside Bikes",
      "blocked on Tom Haas",
      "created Wednesday 11 November",
    ]);
  });

  test("Inbox: a capture without an area has no prefix, and made today it shows no age", () => {
    const capture = task({
      title: "Call the plumber",
      inbox: true,
      created_at: CLOCK.now - 3_600_000,
    });
    const r = read(renderRow(row(capture), ctx("inbox", "flat")));
    expect(r).toMatchObject({ prefix: undefined, chip: undefined, due: undefined, age: undefined });
    expect(r.description).toEqual(["created Thursday 12 November"]);
  });

  test("Open, under area headings: no prefix and no chip; a star from an earlier day still shows", () => {
    const fix = task({ title: "Fix appointment time zones", focus_on: "2026-11-10", priority: 2 });
    const r = read(renderRow(row(fix, LUMEN), ctx("open", "area")));
    expect(r).toMatchObject({ prefix: undefined, chip: undefined, starred: true, priority: 2 });
    expect(r.description).toEqual(["priority 2", "created Wednesday 11 November", "starred"]);
    // A star for a later day is not on yet: the star shows from its day.
    const later = renderRow(
      row(task({ title: "Later", focus_on: "2026-11-13" })),
      ctx("open", "area"),
    );
    expect(later.starred).toBe(false);
  });

  test("Blocked, under person labels: no chip, the due column shows the due date", () => {
    const photos = task({
      title: "New product photos",
      status: "blocked",
      blocked_on: "Tom Haas",
      due_date: "2026-11-20",
    });
    const r = read(renderRow(row(photos, BRIGHTSIDE), ctx("blocked", "person")));
    expect(r).toMatchObject({
      chip: undefined,
      due: "20 Nov",
      prefix: "Brightside Bikes",
    });
  });

  test("Blocked: the age is the time spent blocked, from when the block began", () => {
    const photos = task({
      title: "New product photos",
      status: "blocked",
      blocked_on: "Tom Haas",
      created_at: daysAgo(100),
    });
    const model = renderRow(
      row(photos, { ...BRIGHTSIDE, blockedSince: daysAgo(3) }),
      ctx("blocked", "person"),
    );
    expect(say(model.age?.text)).toBe("3d");
    expect(say(model.age?.tip)).toBe("Blocked since Monday 9 November");
    expect(model.description.map(say)).toContain("blocked since Monday 9 November");
    // Other views keep the task's own age.
    const open = renderRow(
      row(photos, { ...BRIGHTSIDE, blockedSince: daysAgo(3) }),
      ctx("today", "flat"),
    );
    expect(say(open.age?.text)).toBe("3mo");
    // Until the page gets the wait's start, the Blocked row says plainly that it shows the creation.
    const unknown = renderRow(row(photos, BRIGHTSIDE), ctx("blocked", "person"));
    expect(say(unknown.age?.tip)).toBe("Created Tuesday 4 August");
  });

  test("Blocked without person labels: the person's chip stays", () => {
    const photos = task({ title: "New product photos", status: "blocked", blocked_on: "Tom Haas" });
    const model = renderRow(row(photos, BRIGHTSIDE), ctx("blocked", "area"));
    expect(say(model.chip?.text)).toBe("Tom Haas");
    expect(model.chip?.person).toBe(true);
    // A blocked task with nobody named: the status view already says blocked.
    const nobody = renderRow(row(task({ title: "X", status: "blocked" })), ctx("blocked", "area"));
    expect(nobody.chip).toBeUndefined();
  });

  test("Review: flat, mixed areas, no Review chip", () => {
    const docs = task({ title: "Agent finished the docs migration, check it", status: "review" });
    const r = read(renderRow(row(docs, LUMEN), ctx("review", "flat")));
    expect(r).toMatchObject({ chip: undefined, prefix: "Lumen Health", dot: 1 });
  });

  test("Backlog, under area headings: nothing the headings say", () => {
    const later = task({ title: "Release 1.9 with structured fields", status: "backlog" });
    const r = read(renderRow(row(later, LUMEN), ctx("backlog", "area")));
    expect(r).toMatchObject({ chip: undefined, prefix: undefined });
  });

  test("An area view, under project labels: status chips on rows that are not open", () => {
    const area = ctx("area", "project");
    const chips = ["open", "review", "blocked", "backlog", "someday"].map((status) =>
      say(renderRow(row(task({ title: status, status }), LUMEN), area).chip?.text),
    );
    expect(chips).toEqual([undefined, "Review", "Blocked", "Backlog", "someday"]);
    const r = renderRow(row(task({ title: "x", status: "review" }), LUMEN), area);
    expect(r.prefix).toBeUndefined();
    expect(r.chip?.kind).toBe("review");
  });

  test("an area view without project labels names the project on the summary line, without a dot", () => {
    const r = renderRow(row(task({ title: "x" }), LUMEN), ctx("area", "flat"));
    expect(r.prefix).toEqual({ text: "Lumen Health" });
  });

  test("Inbox, New and Review: a row's move out of its list is a visible button, wherever that list shows it", () => {
    const capture = task({ title: "Call the plumber", inbox: true });
    const exit = renderRow(row(capture), ctx("inbox", "flat")).move;
    expect([exit?.kind, say(exit?.text)]).toEqual(["triage", "Move to Open"]);
    // It names the status the task leaves the Inbox with: the one the person chose.
    const blocked = task({ title: "Confirm the slot", inbox: true, status: "blocked" });
    expect(say(renderRow(row(blocked), ctx("inbox", "flat")).move?.text)).toBe("Move to Blocked");
    const docs = task({ title: "Check the docs", status: "review" });
    const back = renderRow(row(docs, LUMEN), ctx("review", "flat")).move;
    expect([back?.kind, say(back?.text)]).toEqual(["reopen", "Back to Open"]);
    // The Inbox shows New and Review: each row keeps its own move there.
    expect(renderRow(row(capture), ctx("new", "flat")).move?.kind).toBe("triage");
    expect(renderRow(row(docs, LUMEN), ctx("inbox", "flat")).move?.kind).toBe("reopen");
    // A new task in Review is sorted first.
    const newDraft = task({ title: "Draft", inbox: true, status: "review" });
    expect(renderRow(row(newDraft), ctx("inbox", "flat")).move?.kind).toBe("triage");
    // Elsewhere, and on a finished task, no such button.
    expect(renderRow(row(docs, LUMEN), ctx("all", "area")).move).toBeUndefined();
    expect(renderRow(row(docs, LUMEN), ctx("area", "project")).move).toBeUndefined();
    expect(renderRow(row(capture), ctx("today", "flat")).move).toBeUndefined();
    const done = task({ title: "Done", inbox: true, lifecycle: "completed" });
    expect(renderRow(row(done), ctx("inbox", "flat")).move).toBeUndefined();
  });

  test("Completed: the completion date in the due column, no age and no priority", () => {
    const lease = task({
      title: "Sign the lease",
      lifecycle: "completed",
      status: "review",
      priority: 1,
      due_date: "2026-11-01",
      created_at: daysAgo(40),
      completed_at: Date.UTC(2026, 10, 10, 9),
    });
    const r = read(renderRow(row(lease, LUMEN), ctx("completed", "flat")));
    expect(r).toMatchObject({
      due: "10 Nov",
      tone: "done",
      chip: undefined,
      age: undefined,
      priority: undefined,
      prefix: "Lumen Health",
    });
    expect(r.description).toEqual(["Lumen Health", "completed Tuesday 10 November"]);
    // A dropped task keeps no completion time: the day it was dropped, and its box says so.
    const dropped = renderRow(
      row(task({ title: "x", lifecycle: "archived", finished_at: Date.UTC(2026, 10, 12, 9) })),
      ctx("completed", "flat"),
    );
    expect([say(dropped.due?.text), say(dropped.due?.tip), say(dropped.done)]).toEqual([
      "Today",
      "Dropped Thursday 12 November",
      "Dropped: x",
    ]);
    expect(dropped.description.map(say)).toEqual(["dropped Thursday 12 November"]);
    // A row found by a search carries the day only.
    const found = renderRow(
      row(task({ title: "x", lifecycle: "completed", completed_on: "2026-11-12" })),
      ctx("completed", "flat"),
    );
    expect([say(found.due?.text), say(found.due?.tip)]).toEqual([
      "Today",
      "Completed Thursday 12 November",
    ]);
  });

  test("a finished task is never late: outside Completed its due column shows the day it ended", () => {
    const late = task({
      title: "Book the hall",
      lifecycle: "completed",
      due_date: "2026-11-01",
      completed_at: Date.UTC(2026, 10, 10, 9),
    });
    for (const view of ["all", "agents", "today"] as const) {
      const r = read(renderRow(row(late), ctx(view, "flat")));
      expect([r.due, r.tone]).toEqual(["10 Nov", "done"]);
    }
    // An open task past its date is late, as before.
    const open = task({ title: "Book the hall", due_date: "2026-11-01" });
    expect(read(renderRow(row(open), ctx("all", "flat"))).tone).toBe("late");
  });

  test("a finished task says how it ended where the summary goes, in Completed and in search; a reopened one shows its summary", () => {
    const shipped = task({
      title: "Fix the report",
      brief: "Check the March totals",
      lifecycle: "completed",
      ending: "Shipped the fix.",
    });
    expect(renderRow(row(shipped), ctx("completed", "flat"))).toMatchObject({
      ending: "Shipped the fix.",
      summary: "Check the March totals",
    });
    // Search results draw their rows as Today does.
    expect(renderRow(row(shipped), ctx("today", "flat")).ending).toBe("Shipped the fix.");
    // A row reopened under the pointer keeps the ending it was read with; it is no longer how it ended.
    const reopened = { ...shipped, lifecycle: "active" as const };
    expect(renderRow(row(reopened), ctx("today", "flat")).ending).toBeUndefined();
    const plain = task({ title: "x", brief: "Next step", lifecycle: "completed" });
    expect(renderRow(row(plain), ctx("completed", "flat")).ending).toBeUndefined();
  });

  test("Agents: mixed areas and statuses, so the prefix and the chips show", () => {
    const docs = task({ title: "Check the docs", status: "review" });
    const r = read(renderRow(row(docs, LUMEN), ctx("agents", "flat")));
    expect(r).toMatchObject({ chip: "Review", prefix: "Lumen Health", dot: 1 });
  });
});

describe("[A5.3.6.web.row-columns] renderRow's columns", () => {
  const due = (fields: Partial<TaskRow>, view: RowView = "open") => {
    const model = renderRow(row(task({ title: "t", ...fields })), ctx(view, "area"));
    return { text: say(model.due?.text), tone: model.due?.tone, tip: say(model.due?.tip) };
  };

  test("due: late, today, tomorrow, within six days, later, months away; never colour alone", () => {
    expect(due({ due_date: "2026-11-10" })).toEqual({
      text: "2d late",
      tone: "late",
      tip: "Due Tuesday 10 November",
    });
    // Late by at most two digits, so it fits the column: days, weeks, then years.
    expect(due({ due_date: "2026-08-05" }).text).toBe("99d late");
    expect(due({ due_date: "2026-08-04" }).text).toBe("14w late");
    expect(due({ due_date: "2024-12-13" }).text).toBe("99w late");
    expect(due({ due_date: "2024-12-12" }).text).toBe("1y late");
    expect(due({ due_date: "2026-11-12" }).text).toBe("Today");
    expect(due({ due_date: "2026-11-13" }).text).toBe("Tomorrow");
    expect(due({ due_date: "2026-11-14" })).toMatchObject({ text: "Sat 14", tone: "soon" });
    expect(due({ due_date: "2026-11-18" })).toMatchObject({ text: "Wed 18", tone: "soon" });
    expect(due({ due_date: "2026-11-19" })).toMatchObject({ text: "19 Nov", tone: "later" });
    // A day and month without a year read as the coming one, into the next year too; the tip
    // names the year.
    expect(due({ due_date: "2027-01-12" })).toEqual({
      text: "12 Jan",
      tone: "later",
      tip: "Due Tuesday 12 January 2027",
    });
    expect(due({ due_date: "2027-08-30" }).text).toBe("30 Aug");
    // Further off, the month and the year: the day is in the tip.
    expect(due({ due_date: "2027-09-12" })).toEqual({
      text: "Sep 2027",
      tone: "later",
      tip: "Due Sunday 12 September 2027",
    });
    expect(due({ due_date: "2031-11-12" }).text).toBe("Nov 2031");
  });

  test("a timed due shows its time today and its day otherwise, in the viewer's zone", () => {
    // 10:30 in Amsterdam is 09:30 UTC.
    const at = Date.UTC(2026, 10, 12, 9, 30);
    expect(due({ due_at: at, due_tz: "Europe/Amsterdam" })).toEqual({
      text: "10:30",
      tone: "today",
      tip: "Due Thursday 12 November, 10:30",
    });
    expect(due({ due_date: "2026-11-12" }).tone).toBe("today");
    expect(due({ due_at: at - 3 * 3_600_000 }).tone).toBe("late");
    expect(due({ due_at: at + 2 * DAY }).text).toBe("Sat 14");
    // 23:30 UTC on the 12th is already the 13th in Amsterdam.
    expect(due({ due_at: Date.UTC(2026, 10, 12, 23, 30) }).text).toBe("Tomorrow");
  });

  test("without a due date the column is empty, on a blocked row too", () => {
    expect(due({}).text).toBeUndefined();
    expect(due({ status: "blocked" }).text).toBeUndefined();
  });

  test("a day filter that implies the due date leaves the column empty", () => {
    const dayFilter = contextFor("today", "flat", CLOCK, EFFORT_LEVELS, ["due"]);
    const model = renderRow(row(task({ title: "t", due_date: "2026-11-14" })), dayFilter);
    expect(model.due).toBeUndefined();
    expect(model.description.map(say).join(" ")).not.toContain("due");
  });

  test("age: none on the day it was made, then days, weeks up to eight, months, years", () => {
    const age = (days: number) =>
      say(
        renderRow(row(task({ title: "t", created_at: daysAgo(days) })), ctx("open", "area")).age
          ?.text,
      );
    expect([0, 1, 6, 7, 13, 62, 63, 95, 364, 365, 800].map(age)).toEqual([
      undefined,
      "1d",
      "6d",
      "1w",
      "1w",
      "8w",
      "2mo",
      "3mo",
      "11mo",
      "1y",
      "2y",
    ]);
  });

  test("priority: P1 outlined, P2 and P3 muted, nothing for P4 or none", () => {
    const level = (priority?: number) =>
      renderRow(
        row(task({ title: "t", ...(priority === undefined ? {} : { priority }) })),
        ctx("open", "area"),
      ).priority;
    expect([1, 2, 3, 4, undefined].map(level)).toEqual([1, 2, 3, undefined, undefined]);
  });

  test("effort: its key as a quiet mark with a tip, in the description after priority; nothing without one or once finished", () => {
    const model = (fields: Partial<TaskRow>, view: RowView = "open") =>
      renderRow(row(task({ title: "t", ...fields })), ctx(view, "area"));
    const m = model({ effort: "M", priority: 2 });
    expect(m.effort?.key).toBe("M");
    expect(say(m.effort?.tip)).toBe(
      "Effort M, about 4 hours. One long focused sitting: a summary of a few sources; a meeting prepared with its papers",
    );
    // A screen reader hears what the tip shows: the name, its time and what belongs on it.
    const described = m.description.map(say);
    expect(
      described.indexOf(
        "effort M, about 4 hours. One long focused sitting: a summary of a few sources; a meeting prepared with its papers",
      ),
    ).toBe(described.indexOf("priority 2") + 1);
    // The tip says what the level has: a time, a line, either or neither.
    const tip = (efforts: readonly EffortLevel[]) =>
      say(
        renderRow(
          row(task({ title: "t", effort: "Q" })),
          contextFor("open", "area", CLOCK, efforts),
        ).effort?.tip,
      );
    expect(tip([{ key: "Q", time: { amount: 1, unit: "days" } }])).toBe("Effort Q, about 1 day");
    expect(tip([{ key: "Q", time: { amount: 30, unit: "minutes" }, about: "A call" }])).toBe(
      "Effort Q, about 30 minutes. A call",
    );
    expect(tip([{ key: "Q", about: "Deep work" }])).toBe("Effort Q. Deep work");
    // A name the space no longer has, or a level with neither, is its name.
    expect(tip([{ key: "Q" }])).toBe("Effort Q");
    expect(tip(EFFORT_LEVELS)).toBe("Effort Q");
    expect(model({}).effort).toBeUndefined();
    expect(model({ effort: "" }).effort).toBeUndefined();
    expect(model({ effort: "L", lifecycle: "completed" }, "completed").effort).toBeUndefined();
  });

  test("the launch tile: the first pinned instance, what busies it here, Copy only and the blocks", () => {
    const t = task({ title: "t" });
    const tile = (extra: Partial<RowInput>) => renderRow(row(t, extra), ctx("open", "area")).launch;
    expect(tile({}).state).toBe("ready");
    expect(say(tile({}).tip)).toBe("Open in Codex · work");
    expect(tile({ busy: { cx: "running" } }).state).toBe("running");
    expect(tile({ busy: { cx: "opening" } }).state).toBe("opening");
    // Another instance's session says nothing about the effective instance's tile.
    expect(tile({ busy: { cc: "running" } }).state).toBe("ready");
    expect(tile({ instances: [] }).state).toBe("copy_only");
    expect(tile({ launchBlock: { kind: "none" } }).state).toBe("none");
    expect(
      say(tile({ launchBlock: { kind: "unavailable", reason: "Not set up on this machine" } }).tip),
    ).toBe("Codex · work · Not set up on this machine");
    expect(say(tile({ launchBlock: { kind: "elsewhere", machine: "mira-desktop" } }).tip)).toBe(
      "Opens on mira-desktop",
    );
    expect(tileClick(tile({ instances: [] }).state)).toBe("copy");
    // A launch state that is not Ready is the last part of the description.
    const runs = renderRow(row(t, { busy: { cx: "running" } }), ctx("open", "area"));
    expect(say(runs.description.at(-1))).toBe("Codex · work · running");
  });

  test("sources: up to three with their own text and domain, then +N; only safe schemes link", () => {
    const sources = [
      {
        kind: "mail",
        text: "Wrong appointment times since Sunday · Ana Reyes",
        url: "mailto:ana@clinic.example",
      },
      {
        kind: "pr",
        text: "#388 Billing export v2",
        url: "https://git.example/lumen/portal/pull/388",
      },
      { kind: "chat", text: "#lumen-dev · Jonas Berg", url: "javascript:alert(1)" },
      { kind: "ticket", text: "LUM-14" },
      { kind: "link", text: "Spec" },
    ];
    const model = renderRow(row(task({ title: "t" }), { sources }), ctx("open", "area"));
    expect(model.sources.shown.map((s) => [s.kind, s.href, say(s.tip)])).toEqual([
      ["mail", "mailto:ana@clinic.example", "Wrong appointment times since Sunday · Ana Reyes"],
      ["pr", "https://git.example/lumen/portal/pull/388", "#388 Billing export v2 · git.example"],
      ["chat", undefined, "#lumen-dev · Jonas Berg"],
    ]);
    expect(say(model.sources.more)).toBe("+2");
  });

  test("the folder slot follows the place; empty without one", () => {
    const folder = (place?: RowInput["place"]) => {
      const f = renderRow(
        row(task({ title: "t" }), place === undefined ? {} : { place }),
        ctx("open", "area"),
      ).folder;
      return [f.state, say(f.tip)];
    };
    expect(folder()).toEqual(["empty", undefined]);
    expect(folder({ kind: "here" })).toEqual(["here", "Open folder"]);
    expect(folder({ kind: "missing" })).toEqual(["missing", "Folder not found on this computer"]);
    expect(folder({ kind: "elsewhere", machine: "mira-desktop" })).toEqual([
      "elsewhere",
      "On mira-desktop",
    ]);
    expect(folder({ kind: "work_folder" })).toEqual([
      "work_folder",
      `Open the ${PRODUCT_NAME} work folder`,
    ]);
  });

  test("the marker: the needs-input ring wins over the changed dot", () => {
    const t = task({ title: "t" });
    const changed = renderRow(
      row(t, {
        marker: {
          kind: "changed",
          by: "Codex",
          what: "Codex prepared the changelog",
          at: Date.UTC(2026, 10, 12, 7, 15),
        },
      }),
      ctx("open", "area"),
    );
    expect(changed.marker?.kind).toBe("changed");
    expect(say(changed.marker?.tip)).toBe("Codex prepared the changelog · 08:15");
    expect(say(changed.description.at(-1))).toBe("changed by Codex");
    const input = renderRow(
      row(t, { marker: { kind: "needs_input", by: "Codex" } }),
      ctx("open", "area"),
    );
    expect(input.marker?.kind).toBe("needs_input");
    expect(say(input.description.at(-1))).toBe("needs your input");
    // The person's own unsent words show when no agent asks for attention.
    const draft = renderRow(row(t, { draft: true }), ctx("open", "area"));
    expect([draft.marker?.kind, say(draft.description.at(-1))]).toEqual([
      "draft",
      "unsent words in its composer",
    ]);
    expect(
      renderRow(
        row(t, { draft: true, marker: { kind: "needs_input", by: "Codex" } }),
        ctx("open", "area"),
      ).marker?.kind,
    ).toBe("needs_input");
  });

  test("the row is a pure function of its own task and the view", () => {
    const t = task({ title: "Pure", due_date: "2026-11-14", priority: 2, brief: "Next" });
    const a = renderRow(row(t, LUMEN), ctx("today", "flat"));
    const b = renderRow(row({ ...t }, LUMEN), ctx("today", "flat"));
    expect(b).toEqual(a);
    // The check's name says the priority the circle shows; none set, it says nothing of it.
    expect(say(a.done)).toBe("Done: Pure, priority 2");
    const plain = renderRow(row(task({ title: "Plain" }), LUMEN), ctx("today", "flat"));
    expect(say(plain.done)).toBe("Done: Plain");
  });
});

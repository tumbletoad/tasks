// The lists and the area view as data: each list's grouping, and the property that each list
// lists exactly its count, by its one rule.
import fc from "fast-check";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  flatGroups,
  groupTasks,
  inboxGroups,
  personGroups,
  COUNTED,
  recentOf,
  VIEW_LIST,
  viewCounts,
  viewFilter,
} from "@ttasks/client/today";
import { type Group, itemsOf } from "../list/items.ts";
import type { Change, TaskRow } from "@ttasks/client/store";
import { areaNode, projectNode, TEST_SPACE, treeOf } from "@ttasks/client/test/nodes";
import type { Changes } from "../store/store.ts";
import { ChangeLog } from "@ttasks/client/today";

let n = 0;
const task = (patch: Partial<TaskRow> & { title: string }): TaskRow => {
  n += 1;
  return {
    id: `ts_${String(n).padStart(4, "0")}`,
    ref: `M-${String(n)}`,
    status: "open",
    inbox: false,
    lifecycle: "active",
    position: `a${String(n).padStart(4, "0")}`,
    created_at: n,
    version: 1,
    parent: TEST_SPACE,
    ...patch,
  };
};

/** The clock the Recent tests read at: 12 November 2026, 09:00 UTC. */
const AT_NINE = { now: Date.UTC(2026, 10, 12, 9), timeZone: "UTC" };

const lumen = areaNode({ id: "ar_lumen", title: "Lumen Health", position: "a1" });
const home = areaNode({ id: "ar_home", title: "Home", position: "a0" });
const portal = projectNode("ar_lumen", { id: "pj_portal", title: "Portal", position: "b1" });
const sync = projectNode("ar_lumen", { id: "pj_sync", title: "Clinic sync", position: "b0" });
const NODES = treeOf(lumen, home, portal, sync);

/** Each group as [kind, title or label, [[section title, row titles]]]. */
const shape = (groups: readonly Group[]) =>
  groups.map((g) => [
    g.kind,
    g.title ?? g.label,
    g.sections.map((s) => [s.title, s.tasks.map((t) => t.title)]),
  ]);

describe("[A5.3.5.web.view-groups] each view's grouping", () => {
  test("New and Review: one flat list, newest first, with no heading item", () => {
    const tasks = [
      task({ title: "Captured first", inbox: true }),
      task({ title: "Captured second", inbox: true }),
      task({ title: "Captured third", inbox: true, parent: "ar_home" }),
    ];
    const groups = flatGroups(tasks, NODES);
    expect(shape(groups)).toEqual([
      ["flat", undefined, [[undefined, ["Captured third", "Captured second", "Captured first"]]]],
    ]);
    // A flat list has rows only: no heading names the view.
    const items = itemsOf(groups, new Map(), new Map());
    expect(items.items.map((i) => i.kind)).toEqual(["row", "row", "row"]);
    expect(VIEW_LIST.new.group).toBe(flatGroups);
    expect(VIEW_LIST.review.group).toBe(flatGroups);
    expect(flatGroups([], NODES)).toEqual([]);
  });

  test("Inbox: what is new, then what waits in Review, each newest first under its list's name", () => {
    const tasks = [
      task({ title: "Agent's draft", status: "review" }),
      task({ title: "Captured", inbox: true }),
      task({ title: "Second draft", status: "review", parent: "ar_lumen" }),
      // The flag wins: a new task in Review waits to be sorted first.
      task({ title: "New in review", inbox: true, status: "review" }),
    ];
    const groups = inboxGroups(tasks, NODES);
    expect(shape(groups)).toEqual([
      ["label", "nav.new", [[undefined, ["New in review", "Captured"]]]],
      ["label", "nav.review", [[undefined, ["Second draft", "Agent's draft"]]]],
    ]);
    expect(VIEW_LIST.inbox.group).toBe(inboxGroups);
    // Each group's rows stand under its own heading.
    expect(
      itemsOf(groups, new Map(), new Map()).items.map((i) =>
        i.kind === "row" ? `${i.section}: ${i.task.title}` : i.key,
      ),
    ).toEqual([
      "g:new",
      "s:new: New in review",
      "s:new: Captured",
      "g:review",
      "s:review: Second draft",
      "s:review: Agent's draft",
    ]);
    // Nothing in Review: only New's heading.
    expect(shape(inboxGroups(tasks.slice(1, 2), NODES))).toEqual([
      ["label", "nav.new", [[undefined, ["Captured"]]]],
    ]);
  });

  test("All: area headings, then project labels, as Open; new tasks with no area under New first", () => {
    expect(VIEW_LIST.all.grouping).toBe("area");
    expect(VIEW_LIST.all.group).toBe(groupTasks);
    const tasks = [
      task({ title: "Loose", status: "blocked" }),
      task({ title: "Captured", inbox: true }),
      task({ title: "Pages", parent: "pj_portal", status: "review" }),
    ];
    expect(shape(groupTasks(tasks, NODES))).toEqual([
      ["new", undefined, [[undefined, ["Captured"]]]],
      ["area", "Lumen Health", [["Portal", ["Pages"]]]],
      ["loose", undefined, [[undefined, ["Loose"]]]],
    ]);
  });

  test("Blocked: one group per person, by name, in the space's order; then no one named", () => {
    const tasks = [
      task({
        title: "Photos",
        status: "blocked",
        blocked_on: "Tom Haas",
      }),
      task({ title: "Contract", status: "blocked", blocked_on: "Ana Reyes" }),
      task({
        title: "Invoice",
        status: "blocked",
        blocked_on: "tom haas ",
      }),
      task({ title: "Keys", status: "blocked", blocked_on: "Tom Haas" }),
      task({ title: "Somebody", status: "blocked" }),
      task({ title: "Blank", status: "blocked", blocked_on: "  " }),
    ];
    expect(shape(personGroups(tasks, NODES))).toEqual([
      ["label", "Ana Reyes", [[undefined, ["Contract"]]]],
      // One person whatever the case and spaces; their first spelling names the group.
      ["label", "Tom Haas", [[undefined, ["Photos", "Invoice", "Keys"]]]],
      ["label", "group.nobody", [[undefined, ["Somebody", "Blank"]]]],
    ]);
    expect(VIEW_LIST.blocked.grouping).toBe("person");
  });

  test("Open and Backlog: area headings, then project labels", () => {
    expect(VIEW_LIST.open.grouping).toBe("area");
    expect(VIEW_LIST.backlog.grouping).toBe("area");
  });

  test("Agents: a task an agent finished stays in Recent with its finished row, until it is deleted", () => {
    let emit: (changes: Changes) => void = () => undefined;
    const log = new ChangeLog(
      {
        onChanges: (listener) => {
          emit = listener;
          return () => undefined;
        },
      },
      () => Date.UTC(2026, 10, 12, 9),
    );
    const change = (before: TaskRow, after: TaskRow, actor: string): Change => ({
      type: "task",
      id: after.id,
      task: after.id,
      before,
      after,
      changed: ["lifecycle", "wrap"],
      created: false,
      kind: "ops",
      actor: { kind: actor, label: actor === "agent" ? "Codex" : "You" },
      request_id: `fixture-${String(after.version)}`,
    });
    const open = task({ title: "Draft the export" });
    const done: TaskRow = {
      ...open,
      lifecycle: "completed",
      wrap_state: "wrapped",
      completed_at: Date.UTC(2026, 10, 12, 8),
      version: 2,
    };
    const other = task({ title: "Still open" });
    emit({ changes: [change(open, done, "agent"), change(other, other, "agent")], reset: false });
    // The live rows no longer hold the finished task: the log's row shows it.
    const live = new Map([[other.id, other]]);
    expect(recentOf(log.getEntries(), live, AT_NINE)).toEqual([
      { date: "2026-11-12", tasks: [other, done] },
    ]);
    // The person's later change keeps the task where it is, with its newest row.
    const deleted: TaskRow = { ...done, deleted_at: Date.UTC(2026, 10, 12, 10), version: 3 };
    emit({ changes: [change(done, deleted, "human")], reset: false });
    expect(recentOf(log.getEntries(), live, AT_NINE)).toEqual([
      { date: "2026-11-12", tasks: [other] },
    ]);
  });

  test("Agents: a run that ended puts its task in Recent on that day, also when it changed nothing", () => {
    const DAY = 86_400_000;
    const ran = (at: number, state = "succeeded") => ({ id: "ru_1", state, instance: "codex", at });
    const answered = task({ title: "Answered", ran: ran(AT_NINE.now - DAY) });
    const failed = task({ title: "Failed", ran: ran(AT_NINE.now - 3_600_000, "failed") });
    const old = task({ title: "Old", ran: ran(AT_NINE.now - 8 * DAY) });
    const changed = task({ title: "Changed", ran: ran(AT_NINE.now - 2 * DAY) });
    const live = new Map([answered, failed, old, changed].map((t) => [t.id, t]));
    // An agent's change a day after the run is the later of the two; a run older than a week is gone.
    const changes = [{ task: changed.id, actor: "agent:codex", at: AT_NINE.now - DAY - 1 }];
    expect(recentOf(changes, live, AT_NINE)).toEqual([
      { date: "2026-11-12", tasks: [failed] },
      { date: "2026-11-11", tasks: [answered, changed] },
    ]);
    // A run that ends after an agent's change dates the task by its end.
    const later = { ...changed, ran: ran(AT_NINE.now - 60_000) };
    expect(recentOf(changes, new Map([[later.id, later]]), AT_NINE)).toEqual([
      { date: "2026-11-12", tasks: [later] },
    ]);
  });
});

const arbTask = fc.record({
  inbox: fc.boolean(),
  status: fc.constantFrom("open", "review", "blocked", "backlog", "someday"),
  blocked_on: fc.option(fc.constantFrom("Tom", "tom", "Ana", " "), { nil: undefined }),
  parent: fc.constantFrom(TEST_SPACE, "ar_lumen", "ar_home", "ar_gone", "pj_portal", "pj_sync"),
  created_at: fc.nat(1000),
});

describe("[A5.while-away.web.recent] the agents' changes a snapshot brings", () => {
  test("a snapshot's list is the log, the feed's later changes go on top, and the next snapshot replaces it", () => {
    let emit: (changes: Changes) => void = () => undefined;
    const NOW = Date.UTC(2026, 10, 12, 9);
    const log = new ChangeLog(
      {
        onChanges: (listener) => {
          emit = listener;
          return () => undefined;
        },
      },
      () => NOW,
    );
    const [one, two, three] = [
      task({ title: "One" }),
      task({ title: "Two" }),
      task({ title: "Three" }),
    ];
    const done: TaskRow = { ...task({ title: "Done" }), lifecycle: "completed" };
    const live = new Map([one, two, three].map((t) => [t.id, t]));
    emit({
      changes: [],
      reset: true,
      agentChanges: [
        { task: done.id, actor: "Codex", at: NOW - 3_600_000, row: done },
        { task: one.id, actor: "Codex", at: NOW - 86_400_000 },
      ],
    });
    expect(recentOf(log.getEntries(), live, AT_NINE)).toEqual([
      { date: "2026-11-12", tasks: [done] },
      { date: "2026-11-11", tasks: [one] },
    ]);
    // An agent changes the oldest task again: it comes first, once.
    emit({
      changes: [
        {
          type: "log",
          id: "lg_0001",
          task: one.id,
          changed: [],
          created: true,
          kind: "ops",
          actor: { kind: "agent", label: "Claude Code" },
          request_id: "fixture-1",
        },
      ],
      reset: false,
    });
    expect(log.getEntries().map((e) => [e.task, e.actor])).toEqual([
      [one.id, "Claude Code"],
      [done.id, "Codex"],
    ]);
    // A fresh snapshot is the service's word on it.
    emit({ changes: [], reset: true, agentChanges: [{ task: two.id, actor: "Codex", at: NOW }] });
    expect(log.getEntries().map((e) => e.task)).toEqual([two.id]);
  });
});

describe("[A5.while-away.web.recent-dates] the recent list is what happened", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a change is dated by its commit, also one the feed replays later; a deleted task takes no place; each leaves when seven days old while the page stays open", () => {
    const DAY = 86_400_000;
    const NOW = Date.UTC(2026, 10, 12, 9);
    vi.useFakeTimers({ now: NOW });
    let emit: (changes: Changes) => void = () => undefined;
    const log = new ChangeLog({
      onChanges: (listener) => {
        emit = listener;
        return () => undefined;
      },
    });
    const [one, two, gone] = [
      task({ title: "One" }),
      task({ title: "Two" }),
      task({ title: "Gone" }),
    ];
    const change = (row: TaskRow, at: number, by = "agent"): Change => ({
      type: "task",
      id: row.id,
      task: row.id,
      after: row,
      changed: ["title"],
      created: false,
      kind: "ops",
      actor: { kind: by, label: by === "agent" ? "Codex" : "You" },
      at,
      request_id: `fixture-${row.id}`,
    });
    emit({
      changes: [],
      reset: true,
      agentChanges: [{ task: one.id, actor: "Codex", at: NOW - 6 * DAY }],
    });
    // Replayed after a reconnect an hour on, the change keeps its own time.
    vi.setSystemTime(NOW + 3_600_000);
    emit({ changes: [change(two, NOW - 2 * DAY), change(gone, NOW - DAY)], reset: false });
    expect(log.getEntries().map((e) => [e.task, e.at])).toEqual([
      [gone.id, NOW - DAY],
      [two.id, NOW - 2 * DAY],
      [one.id, NOW - 6 * DAY],
    ]);
    emit({ changes: [change({ ...gone, deleted_at: NOW }, NOW, "human")], reset: false });
    expect(log.getEntries().map((e) => e.task)).toEqual([two.id, one.id]);
    // A day later the oldest is seven days old, and leaves without another change.
    vi.advanceTimersByTime(DAY);
    expect(log.getEntries().map((e) => e.task)).toEqual([two.id]);
    vi.advanceTimersByTime(5 * DAY);
    expect(log.getEntries()).toEqual([]);
  });
});

describe("[A5.3.5.web.counts-add-up] property: each list lists its count, by its one rule", () => {
  test("New and the status lists share out the open tasks; the Inbox is New and Review; All is every task", () => {
    fc.assert(
      fc.property(fc.array(arbTask, { maxLength: 40 }), (drafts) => {
        const tasks = drafts.map((d, i) =>
          task({
            title: `Task ${String(i)}`,
            ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)),
          }),
        );
        const counts = viewCounts(tasks);
        const listed = new Map<string, readonly string[]>();
        for (const view of COUNTED) {
          const filter = viewFilter(view);
          if (filter === undefined) throw new Error(`${view} has no filter`);
          const groups = VIEW_LIST[view].group(tasks.filter(filter), NODES);
          const rows = groups.flatMap((g) => g.sections.flatMap((s) => s.tasks));
          // A list shows its count, each task once.
          expect(rows.length, view).toBe(counts[view]);
          expect(new Set(rows.map((r) => r.id)).size, view).toBe(rows.length);
          listed.set(
            view,
            rows.map((r) => r.id),
          );
        }
        const ids = (view: string) => [...(listed.get(view) ?? [])].sort();
        // Each task is New or in one status list, never both.
        const kinds = ["new", "open", "review", "blocked", "backlog"].flatMap(ids);
        expect(kinds.sort()).toEqual(tasks.map((t) => t.id).sort());
        expect(ids("inbox")).toEqual([...ids("new"), ...ids("review")].sort());
        expect(ids("all")).toEqual(tasks.map((t) => t.id).sort());
        expect(ids("new")).toEqual(
          tasks
            .filter((t) => t.inbox)
            .map((t) => t.id)
            .sort(),
        );
      }),
    );
  });
});

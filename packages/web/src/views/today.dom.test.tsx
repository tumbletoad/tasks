// @vitest-environment happy-dom
//
// Today in a DOM, with the real live store, rendered by React into happy-dom: the
// date shows once with the day's numbers, each a link to what it counts, the sections are `section`
// elements under small headings, an agent's update leaves the expanded task at its place in its
// section until it is collapsed, and Changes lists what an agent changed off Today. Fixture data
// only.
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { areaNode, nodesOf } from "@ttasks/client/test/nodes";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Unserved, type Api, type Run } from "../api.ts";
import { Session } from "../context.ts";
import { Tasks, type TasksProps } from "../task/Tasks.tsx";
import { I18n, SOURCE_LOCALE } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import type {
  BatchMessage,
  NodeRow,
  RoutineRow,
  SnapshotMessage,
  TaskRow,
} from "@ttasks/client/store";
import { TodayPage } from "./Today.tsx";
import { FakeFrames } from "../../test/fake-frames.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };
const CURSOR = { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 };
/** Thursday 12 November 2026 at noon UTC: the 12th in every zone from UTC-11 to UTC+11. */
const NOW = Date.UTC(2026, 10, 12, 12, 0);

function task(n: number, fields: Partial<TaskRow> = {}): TaskRow {
  return {
    id: `t_${String(n).padStart(5, "0")}`,
    ref: `M-${String(n)}`,
    title: `Task ${String(n)}`,
    status: "open",
    inbox: false,
    lifecycle: "active",
    parent: "a_1",
    position: `p${String(n).padStart(5, "0")}`,
    created_at: Date.UTC(2026, 10, 1),
    version: 1,
    ...fields,
  };
}

const TASKS: readonly TaskRow[] = [
  task(1, { title: "Fix appointment time zones", focus_on: "2026-11-11", priority: 1 }),
  task(2, { title: "Investigate checkout crash", focus_on: "2026-11-12", priority: 2 }),
  task(3, { title: "Sign the lease", due_date: "2026-11-14", priority: 3, parent: "a_2" }),
  task(4, { title: "Book the moving van", due_date: "2026-11-21", priority: 2 }),
  task(5, { title: "Docs migration", status: "review" }),
];

function snapshot(tasks: readonly TaskRow[]): SnapshotMessage {
  return {
    type: "snapshot",
    space: SPACE,
    cursor: CURSOR,
    tasks,
    nodes: nodesOf(
      SPACE.id,
      areaNode({ id: "a_1", title: "Lumen", position: "a" }, SPACE.id),
      areaNode({ id: "a_2", title: "Home", position: "b" }, SPACE.id),
    ),
    instances: [],
  };
}

let seq = CURSOR.seq;
function agentUpdate(
  rows: readonly TaskRow[],
  changed: readonly string[],
  label = "Codex",
): BatchMessage {
  seq += 1;
  return {
    type: "batch",
    space_id: SPACE.id,
    epoch: CURSOR.epoch,
    incarnation: CURSOR.incarnation,
    from: seq - 1,
    through: seq,
    events: [
      {
        seq,
        request_id: `r${String(seq)}`,
        actor: { kind: "agent", label },
        kind: "task.update",
        entities: rows.map((row) => ({
          type: "task",
          id: row.id,
          row: row as unknown as Record<string, unknown>,
          changed,
          created: false,
        })),
      },
    ],
  };
}

let container: HTMLDivElement;
let root: Root;
let live: Live;
let api: Api;
/** The service's finished tasks, newest first, as `task.finished` answers. */
let finished: Record<string, unknown>[];
let finishedReads: number;
/** The runs the service reads for a task, a project or `space`. */
let runsOn: (on: string) => Promise<readonly Run[]>;
/** Held: the service's answer to `task.finished` waits until it is released. */
let finishedGate: Promise<void>;
/** The service cannot be reached: `task.finished` fails. */
let finishedFails: boolean;

beforeEach(() => {
  seq = CURSOR.seq;
  runsOn = () => Promise.resolve([]);
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const height = this.hasAttribute("data-index") ? 52 : 0;
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: height,
      right: 800,
      width: 800,
      height,
    } as DOMRect;
  });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
  finished = [];
  finishedReads = 0;
  finishedGate = Promise.resolve();
  finishedFails = false;
  api = {
    client: {
      task: {
        finished: async (input: { limit: number; cursor?: string }) => {
          finishedReads += 1;
          await finishedGate;
          if (finishedFails) throw new Error("offline");
          const from = Number(input.cursor ?? 0);
          const through = from + input.limit;
          return {
            rows: finished.slice(from, through),
            ...(through < finished.length ? { cursor: String(through) } : {}),
          };
        },
        update: () => new Promise(() => undefined),
        get: (input: { sections?: readonly string[] }) =>
          input.sections === undefined
            ? new Promise(() => undefined)
            : Promise.resolve({ view: "sections", as_of: "1.10.01234567", sections: {} }),
      },
    },
    busy: () => Promise.resolve({ busy: [], last: {} }),
    receipts: () => Promise.resolve([]),
    runs: (on: string) => runsOn(on),
    unserved: new Unserved(),
  } as unknown as Api;
  live = new Live({
    api,
    route: { space: SPACE.id },
    build: "",
    onSpace: () => undefined,
    onSignedOut: () => undefined,
    frames: new FakeFrames(),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  live.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Renders `node` with the page's task window, as the shell holds it. */
function mount(node: ReactNode, window: Omit<TasksProps, "children"> = {}) {
  return mountPage(<Tasks {...window}>{node}</Tasks>);
}

/** Renders `node` in the page's frame: its messages, its session, and a router for its links. */
async function mountPage(node: ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <I18n>
          <Session.Provider value={{ api, live }}>{node}</Session.Provider>
        </I18n>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await act(async () => {
    await router.load();
    root.render(<RouterProvider router={router} />);
  });
}

function apply(message: SnapshotMessage | BatchMessage) {
  act(() => {
    live.store.push(message);
    live.store.flush();
  });
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });

/** Each section's heading and its rows' titles, in order. */
/** The page's sections, without those inside an open card (its steps). */
const sections = () =>
  [...container.querySelectorAll<HTMLElement>("section")]
    .filter((section) => section.closest("li") === null)
    .map((section) => [
      section.querySelector("h2")?.textContent ?? "",
      [...section.querySelectorAll<HTMLElement>('li [data-part="title"]')].map(
        (title) => title.textContent,
      ),
    ]);

const titleOf = (title: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-part="title"]')].find(
    (element) => element.textContent === title,
  );

const press = (target: Element | null | undefined, key: string) => {
  act(() => {
    target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
};

/** A task the service reports finished at `at`: completed, or dropped. */
const done = (n: number, at: number, lifecycle = "completed") => ({
  ...task(n, { title: `Finished ${String(n)}` }),
  lifecycle,
  completed_at: at,
  finished_at: at,
});

/** The day's numbers as their links name them, in order. */
/** The done tile as a person reads it: its one figure, then its label's line, fact by fact. */
const doneTile = () => {
  const tile = document.querySelector('[data-part="day"] a[data-kind="done"]');
  return {
    figure: tile?.children[0]?.textContent,
    line: [...(tile?.children[1]?.children ?? [])].map((fact) => fact.textContent),
  };
};

const numbers = () =>
  [...document.querySelectorAll<HTMLAnchorElement>('[data-part="day"] a')].map((a) => [
    a.dataset["kind"],
    a.getAttribute("aria-label"),
    a.getAttribute("href"),
  ]);

describe("[A5.3.4.web.today-page] Today's date, numbers and sections in a DOM", () => {
  test("the date shows once, with the day's numbers as links; the sections are sections under small headings", async () => {
    finished = [
      done(20, NOW - 3_600_000),
      done(21, NOW - 86_400_000),
      // Dropped this week: finished, but not done.
      done(22, NOW - 7_200_000, "archived"),
      // Last week's Friday: the count stops there.
      done(23, Date.UTC(2026, 10, 6, 12, 0)),
    ];
    await mount(<TodayPage />);
    apply(
      snapshot([
        ...TASKS,
        task(6, { title: "Renew the domain", due_date: "2026-11-10" }),
        task(7, { title: "Pay the deposit", due_date: "2026-11-12" }),
        task(8, { title: "Photos from Tom", status: "blocked", blocked_on: "Tom Haas" }),
      ]),
    );
    await settle();

    const date = document.querySelector('[data-part="date"]');
    expect(date?.textContent).toBe("Thursday 12 November");
    // Today's date appears once on the screen.
    const shown = container.cloneNode(true) as HTMLElement;
    for (const hidden of shown.querySelectorAll("[hidden]")) hidden.remove();
    expect(shown.textContent.split("12 November")).toHaveLength(2);
    expect(numbers()).toEqual([
      ["late", "Late: 1", `/s/${SPACE.id}/search?q=is%3Aoverdue`],
      ["due", "Due today: 1", `/s/${SPACE.id}/search?q=due%3Atoday+-is%3Acompleted+-is%3Aarchived`],
      ["blocked", "Blocked: 1", `/s/${SPACE.id}/blocked`],
      ["done", "Done this week: 2, 1 today", `/s/${SPACE.id}/completed`],
    ]);

    expect(sections()).toEqual([
      [
        "Focus",
        [
          "Renew the domain",
          "Pay the deposit",
          "Fix appointment time zones",
          "Investigate checkout crash",
        ],
      ],
      ["This week", ["Sign the lease"]],
      ["Next", ["Book the moving van"]],
    ]);
    // No heading above the sections, and no task twice.
    expect(document.querySelector("h1")).toBeNull();
    const keys = [...document.querySelectorAll<HTMLElement>("li[data-key]")].map(
      (li) => li.dataset["key"],
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("a routine that is late counts in Late, which opens the search that lists it", async () => {
    const late: RoutineRow = {
      id: "t_r0001",
      ref: "M-90",
      kind: "routine",
      title: "Check the delivery board",
      parent: SPACE.id,
      position: "r1",
      priority: 4,
      lifecycle: "active",
      rule: "FREQ=DAILY",
      start: "2026-11-01",
      tz: "UTC",
      due_date: "2026-11-11",
      paused: false,
      by: "you",
      entries: 0,
      version: 1,
    };
    await mount(<TodayPage />);
    apply({ ...snapshot(TASKS), routines: [late] });
    await settle();
    expect(numbers()[0]).toEqual(["late", "Late: 1", `/s/${SPACE.id}/search?q=is%3Aoverdue`]);

    // A late task too: the number counts both.
    apply({
      ...snapshot([...TASKS, task(6, { title: "Renew the domain", due_date: "2026-11-10" })]),
      routines: [late],
    });
    await settle();
    expect(numbers()[0]).toEqual(["late", "Late: 2", `/s/${SPACE.id}/search?q=is%3Aoverdue`]);
  });

  test("a routine due today counts in Due today, which opens the search that lists it", async () => {
    const due: RoutineRow = {
      id: "t_r0002",
      ref: "M-91",
      kind: "routine",
      title: "Inspect the stock",
      parent: SPACE.id,
      position: "r2",
      priority: 4,
      lifecycle: "active",
      rule: "FREQ=WEEKLY;BYDAY=TH",
      start: "2026-11-01",
      tz: "UTC",
      due_date: "2026-11-12",
      paused: false,
      by: "you",
      entries: 0,
      version: 1,
    };
    await mount(<TodayPage />);
    apply({ ...snapshot(TASKS), routines: [due] });
    await settle();
    expect(numbers()[0]).toEqual(["late", "Late: 0", `/s/${SPACE.id}/search?q=is%3Aoverdue`]);
    expect(numbers()[1]).toEqual([
      "due",
      "Due today: 1",
      `/s/${SPACE.id}/search?q=due%3Atoday+-is%3Acompleted+-is%3Aarchived`,
    ]);

    // A task due today too: the number counts both.
    apply({
      ...snapshot([...TASKS, task(6, { title: "Pay the deposit", due_date: "2026-11-12" })]),
      routines: [due],
    });
    await settle();
    expect(numbers()[1]?.slice(0, 2)).toEqual(["due", "Due today: 2"]);
    expect(numbers()[1]?.[2]).toContain(`/s/${SPACE.id}/search?q=`);
  });

  test("the questions agents asked that wait sit near the top, each under its task, newest first", async () => {
    const asked = (ref: string, text: string, at: number) => ({ ref, by: "agent:codex", text, at });
    const open = task(6, {
      title: "Choose the cupboard handles",
      questions: [asked("M-6.L1", "Use brass or steel for the prototype?", NOW - 60_000)],
    });
    const finishedAsking = task(7, {
      title: "Measure the corner",
      lifecycle: "completed",
      questions: [asked("M-7.L2", "Round up to the next centimetre?", NOW - 30_000)],
    });
    const update = vi.fn(() => new Promise(() => undefined));
    (api.client.task as unknown as { update: typeof update }).update = update;
    const onExpand = vi.fn();
    await mount(<TodayPage />, { onExpand });
    apply({ ...snapshot([...TASKS, open]), asking: [finishedAsking] });
    await settle();

    const needs = document.querySelector<HTMLElement>('[data-part="today-questions"]');
    expect(needs?.querySelector("h2")?.textContent).toBe("Needs you");
    expect(
      [...(needs?.querySelectorAll("li") ?? [])]
        .filter((li) => li.parentElement?.parentElement === needs)
        .map((li) => [
          li.querySelector("button")?.textContent,
          li.querySelector("p:last-child")?.textContent,
        ]),
    ).toEqual([
      ["Measure the corner", "Round up to the next centimetre?"],
      ["Choose the cupboard handles", "Use brass or steel for the prototype?"],
    ]);
    // It comes before the routines and the tasks, and the task keeps its own place below.
    expect(document.querySelector("section")).toBe(needs);
    expect(titleOf("Choose the cupboard handles")).toBeDefined();

    // The title opens the task, where a note answers; Dismiss sets the question aside.
    act(() => {
      needs?.querySelector("button")?.click();
    });
    expect(onExpand).toHaveBeenCalledWith(finishedAsking);
    act(() => {
      needs?.querySelector<HTMLButtonElement>('[data-part="dismiss-question"]')?.click();
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ task: finishedAsking.id, set: { reviewed: "M-7.L2" } }),
    );
  });

  test("Needs you and the row's marker name an agent as the person knows it, from the labels real connections record", async () => {
    const asking = task(6, {
      title: "Choose the cupboard handles",
      focus_on: "2026-11-12",
      questions: [
        // A session TTasks launched, the instance's tools connection, and an agent's shell.
        {
          ref: "M-6.L3",
          by: "agent:codex-work:se_0123456789abcdefghjkmnpq",
          text: "Brass *or* steel?",
          at: NOW - 10_000,
        },
        { ref: "M-6.L2", by: "agent:codex-work", text: "Steel?", at: NOW - 20_000 },
        { ref: "M-6.L1", by: "agent:unknown", text: "Wood?", at: NOW - 30_000 },
      ],
    });
    await mount(<TodayPage />);
    apply({
      ...snapshot([...TASKS, asking]),
      instances: [{ key: "codex-work", app: "Codex", label: "Codex · work", target: "codex-cli" }],
    });
    await settle();
    const needs = document.querySelector<HTMLElement>('[data-part="today-questions"]');
    expect(
      [...(needs?.querySelectorAll('[data-part="question"] li') ?? [])].map(
        (li) => li.querySelector("p")?.textContent,
      ),
    ).toEqual(["Codex · work asks", "Codex · work asks", "Agent asks"]);
    // Its Markdown reads as the task's window shows it, not as raw characters.
    expect(needs?.querySelector('[data-part="question"] em')?.textContent).toBe("or");
    expect(needs?.textContent).not.toContain("*");
    const marker = document.querySelector(
      `[data-key="${asking.id}"] [data-kind="needs_input"] [data-tip]`,
    );
    expect(marker?.getAttribute("data-tip")).toBe("Codex · work needs your input");
    expect(container.textContent).not.toContain("agent:");
  });

  test("a project's and the space's questions are listed without Dismiss, the fourth reached in place; an archived project's leaves, and comes back once restored", async () => {
    const asked = (ref: string, minutes: number) => ({
      ref,
      by: "codex-work",
      instance: "codex-work",
      text: `Fixture ${ref}?`,
      at: NOW - minutes * 60_000,
    });
    // The space's run asks, by the service's rule: a reply stopped before it started answers nothing.
    runsOn = (on) =>
      Promise.resolve(
        on === "space"
          ? [
              {
                id: "ru_space",
                instance: "codex-work",
                state: "failed",
                reason: "needs_input",
                queued_at: NOW - 4 * 60_000,
                started_at: NOW - 4 * 60_000,
                ended_at: NOW - 3 * 60_000,
                asked: null,
                answer: "Fixture space?",
                answer_final: true,
                answer_cut: false,
                permission: "full-access",
                version: 3,
                waits: true,
              },
              {
                id: "ru_reply",
                instance: "codex-work",
                state: "cancelled",
                reason: null,
                queued_at: NOW - 60_000,
                started_at: null,
                ended_at: NOW - 60_000,
                asked: "Fixture reply",
                answer: null,
                answer_final: false,
                answer_cut: false,
                permission: "full-access",
                version: 2,
              },
            ]
          : [],
      );
    const yard: NodeRow = {
      ...areaNode({ id: "a_3", title: "Yard", position: "c" }, SPACE.id),
      questions: [asked("ru_yard", 9)],
    };
    const rows = [
      task(30, { title: "Asks first", questions: [asked("M-30.L1", 1)] }),
      task(31, { title: "Asks second", questions: [asked("M-31.L1", 2)] }),
    ];
    await mount(<TodayPage />);
    apply({ ...snapshot(rows), nodes: [...snapshot([]).nodes, yard] });
    await settle();
    const needs = () => document.querySelector<HTMLElement>('[data-part="today-questions"]');
    const lines = () =>
      [...(needs()?.querySelectorAll(":scope > ul > li") ?? [])].map(
        (li) => li.querySelector("a, button")?.textContent,
      );
    expect(lines()).toEqual(["Asks first", "Asks second", "Mira"]);
    act(() => {
      needs()?.querySelector<HTMLButtonElement>('[data-part="all-questions"]')?.click();
    });
    expect(lines()).toEqual(["Asks first", "Asks second", "Mira", "Yard"]);
    const line = [...(needs()?.querySelectorAll(":scope > ul > li") ?? [])].at(-1);
    expect(line?.querySelector("a")?.getAttribute("href")).toBe("/?project=a_3");
    expect(line?.querySelector('[data-part="dismiss-question"]')).toBeNull();
    const archived = (state: string): BatchMessage => {
      seq += 1;
      return {
        type: "batch",
        space_id: SPACE.id,
        epoch: CURSOR.epoch,
        incarnation: CURSOR.incarnation,
        from: seq - 1,
        through: seq,
        events: [
          {
            seq,
            request_id: `r${String(seq)}`,
            actor: { kind: "user", label: "user" },
            kind: "group.manage",
            entities: [
              {
                type: "node",
                id: yard.id,
                row: { ...yard, state },
                changed: ["archived"],
                created: false,
              },
            ],
          },
        ],
      };
    };
    apply(archived("archived"));
    await settle();
    expect(lines()).toEqual(["Asks first", "Asks second", "Mira"]);
    apply(archived("active"));
    await settle();
    expect(lines()).toEqual(["Asks first", "Asks second", "Mira", "Yard"]);
  });

  test("Today shows three tasks' questions and a line to all of them; a title opens its card with the focus in its field", async () => {
    const asking = Array.from({ length: 5 }, (_, i) =>
      task(20 + i, {
        title: `Asks ${String(i)}`,
        questions: [
          {
            ref: `M-${String(20 + i)}.L1`,
            by: "agent:codex",
            text: `Q${String(i)}`,
            at: NOW - i * 60_000,
          },
        ],
      }),
    );
    function Host() {
      const [open, setOpen] = useState<string | undefined>();
      return (
        <Tasks
          task={open}
          onExpand={(row) => {
            setOpen(row?.ref);
          }}
        >
          <TodayPage />
        </Tasks>
      );
    }
    await mountPage(<Host />);
    apply(snapshot([...TASKS, ...asking]));
    await settle();
    const needs = document.querySelector<HTMLElement>('[data-part="today-questions"]');
    const titles = [...(needs?.querySelectorAll<HTMLButtonElement>("li > button") ?? [])].map(
      (b) => b.textContent,
    );
    expect(titles).toEqual(["Asks 0", "Asks 1", "Asks 2"]);
    // The rest open in place: a project's or the space's question has no other list.
    const all = needs?.querySelector<HTMLButtonElement>('[data-part="all-questions"]');
    expect(all?.textContent).toBe("All 5 questions");
    act(() => {
      all?.click();
    });
    expect(
      [...(needs?.querySelectorAll<HTMLButtonElement>("li > button") ?? [])].map(
        (b) => b.textContent,
      ),
    ).toEqual(["Asks 0", "Asks 1", "Asks 2", "Asks 3", "Asks 4"]);
    expect(needs?.querySelector('[data-part="all-questions"]')).toBeNull();

    await act(async () => {
      needs?.querySelector<HTMLButtonElement>("li > button")?.click();
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    const card = document.querySelector(
      `[data-part="window-dialog"][data-key="${asking[0]?.id ?? ""}"]`,
    );
    expect(card).not.toBeNull();
    expect(card?.contains(document.activeElement)).toBe(true);
  });

  test("Today has no Needs you while no question waits", async () => {
    await mount(<TodayPage />);
    apply(snapshot(TASKS));
    await settle();
    expect(document.querySelector('[data-part="today-questions"]')).toBeNull();
  });

  test("done this week shows a dash until the service answers, and reads again when a task is finished", async () => {
    let release: () => void = () => undefined;
    finishedGate = new Promise((resolve) => {
      release = resolve;
    });
    await mount(<TodayPage />);
    apply(snapshot(TASKS));
    expect(numbers().at(-1)?.[1]).toBe("Done this week: –");
    release();
    await settle();
    expect(numbers().at(-1)?.[1]).toBe("Done this week: 0");
    expect(doneTile()).toEqual({ figure: "0", line: ["Done this week"] });
    const reads = finishedReads;
    // An agent finishes a task: the count is read again, and its link keeps its place.
    finished = [done(2, NOW)];
    apply(
      agentUpdate(
        [{ ...(TASKS[1] as TaskRow), lifecycle: "completed", version: 2 }],
        ["lifecycle"],
      ),
    );
    await settle();
    expect(finishedReads).toBe(reads + 1);
    expect(numbers().map(([kind]) => kind)).toEqual(["late", "due", "blocked", "done"]);
    expect(numbers().at(-1)?.[1]).toBe("Done this week: 1, 1 today");
    // A change that finishes nothing reads nothing.
    apply(agentUpdate([{ ...(TASKS[0] as TaskRow), priority: 2, version: 2 }], ["priority"]));
    await settle();
    expect(finishedReads).toBe(reads + 1);
  });

  test("tasks finished in a burst cost one more read, and its answer is the one shown", async () => {
    let release: () => void = () => undefined;
    finishedGate = new Promise((resolve) => {
      release = resolve;
    });
    await mount(<TodayPage />);
    apply(snapshot(TASKS));
    finished = [done(2, NOW), done(3, NOW)];
    for (const n of [1, 2]) {
      apply(
        agentUpdate(
          [{ ...(TASKS[n] as TaskRow), lifecycle: "completed", version: 2 }],
          ["lifecycle"],
        ),
      );
    }
    expect(finishedReads).toBe(1);
    release();
    await settle();
    await settle();
    expect(finishedReads).toBe(2);
    expect(numbers().at(-1)?.[1]).toBe("Done this week: 2, 2 today");
    // One figure: today's share stands after the label, never beside the number.
    expect(doneTile()).toEqual({ figure: "2", line: ["Done this week", "2 today"] });
  });

  test("a read that fails shows a dash, and the feed being live again reads the count", async () => {
    // The tab holds its rows, and its connection dropped before Today was opened.
    apply(snapshot(TASKS));
    act(() => {
      live.store.set({ phase: "offline" });
    });
    finishedFails = true;
    await mount(<TodayPage />);
    await settle();
    expect(numbers().at(-1)?.[1]).toBe("Done this week: –");
    // Meanwhile a task was finished elsewhere. The feed resumes with nothing to send.
    finishedFails = false;
    finished = [done(2, NOW)];
    act(() => {
      live.store.set({ phase: "live" });
    });
    await settle();
    expect(numbers().at(-1)?.[1]).toBe("Done this week: 1, 1 today");
    // A refresh that fails takes the count away rather than leave one nobody vouches for.
    finishedFails = true;
    apply(
      agentUpdate(
        [{ ...(TASKS[1] as TaskRow), lifecycle: "completed", version: 2 }],
        ["lifecycle"],
      ),
    );
    await settle();
    expect(numbers().at(-1)?.[1]).toBe("Done this week: –");
  });

  test("a day busier than the reads go marks today's share as a floor too", async () => {
    finished = Array.from({ length: 1_051 }, (_, i) => done(100 + i, NOW - i));
    await mount(<TodayPage />);
    apply(snapshot(TASKS));
    await settle();
    await settle();
    expect(numbers().at(-1)?.[1]).toBe("Done this week: 1,050+, 1,050+ today");
    expect(doneTile()).toEqual({ figure: "1,050+", line: ["Done this week", "1,050+ today"] });
  });

  test("a tab that wakes on a later day moves on to it when it is shown again", async () => {
    await mount(<TodayPage />);
    apply(snapshot([...TASKS, task(6, { title: "Pay the deposit", due_date: "2026-11-19" })]));
    expect(document.querySelector('[data-part="date"]')?.textContent).toBe("Thursday 12 November");
    expect(sections()[2]).toEqual(["Next", ["Book the moving van", "Pay the deposit"]]);
    // The machine slept past midnight: the midnight timer has not fired yet.
    vi.setSystemTime(NOW + 86_400_000);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(document.querySelector('[data-part="date"]')?.textContent).toBe("Friday 13 November");
    expect(sections()[1]).toEqual(["This week", ["Sign the lease", "Pay the deposit"]]);
  });

  test("a task an agent completes says when on the page's clock, in its zone", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
    const here = new Intl.DateTimeFormat().resolvedOptions();
    const away = here.timeZone === "Asia/Tokyo" ? "America/Lima" : "Asia/Tokyo";
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...here,
      timeZone: away,
    });
    await mount(<TodayPage />);
    apply({
      ...snapshot(TASKS),
      instances: [{ key: "codex-work", app: "Codex", label: "Codex · work", target: "codex-cli" }],
    });
    const crash = TASKS[1] as TaskRow;
    apply(
      agentUpdate(
        [{ ...crash, lifecycle: "completed", version: 2 }],
        ["lifecycle"],
        "agent:codex-work:se_0123456789abcdefghjkmnpq",
      ),
    );
    await settle();
    const time = new Intl.DateTimeFormat(SOURCE_LOCALE, {
      timeStyle: "short",
      timeZone: away,
    }).format(NOW);
    // Named by its instance, as a real session records it.
    expect(
      document.querySelector(`li[data-task="${crash.ref}"] [data-tip]`)?.getAttribute("data-tip"),
    ).toBe(`Completed by Codex · work · ${time}`);
  });

  test("a screen reader hears who updated tasks as the page names the agent", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
    await mount(<TodayPage />);
    apply({
      ...snapshot(TASKS),
      instances: [{ key: "codex-work", app: "Codex", label: "Codex · work", target: "codex-cli" }],
    });
    // Two sessions of one instance, each changing a task: one name.
    apply(
      agentUpdate(
        [{ ...(TASKS[0] as TaskRow), priority: 2, version: 2 }],
        ["priority"],
        "agent:codex-work:se_0123456789abcdefghjkmnpq",
      ),
    );
    apply(
      agentUpdate(
        [{ ...(TASKS[1] as TaskRow), priority: 1, version: 2 }],
        ["priority"],
        "agent:codex-work:se_1123456789abcdefghjkmnpq",
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe(
      "2 tasks updated by Codex · work",
    );
  });

  test("a tab that wakes on a later day and was never hidden moves on to it at the next minute", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
    await mount(<TodayPage />);
    apply(snapshot([...TASKS, task(6, { title: "Pay the deposit", due_date: "2026-11-19" })]));
    expect(document.querySelector('[data-part="date"]')?.textContent).toBe("Thursday 12 November");
    // The machine slept past midnight with the tab in front: no timer saw the night go by.
    vi.setSystemTime(NOW + 86_400_000);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(document.querySelector('[data-part="date"]')?.textContent).toBe("Friday 13 November");
    expect(sections()[1]).toEqual(["This week", ["Sign the lease", "Pay the deposit"]]);
  });
  test("an agent's update moves a task's row under its window; the window keeps the task with its latest data", async () => {
    const onExpand = vi.fn<(task: Pick<TaskRow, "ref"> | undefined) => void>();
    await mount(<TodayPage />, { onExpand });
    apply(snapshot(TASKS));
    act(() => {
      titleOf("Fix appointment time zones")?.click();
    });
    await settle();
    expect(onExpand).toHaveBeenLastCalledWith(expect.objectContaining({ ref: "M-1" }));
    const card = () => document.querySelector('[data-part="window-dialog"][data-ref="M-1"]');
    expect(card()).not.toBeNull();

    // An agent unstars it and moves it to Saturday: its row goes to This week.
    const moved = task(1, {
      title: "Fix appointment time zones",
      due_date: "2026-11-14",
      priority: 1,
      version: 2,
    });
    apply(agentUpdate([moved], ["focus", "due"]));
    expect(sections()).toEqual([
      ["Focus", ["Investigate checkout crash"]],
      ["This week", ["Fix appointment time zones", "Sign the lease"]],
      ["Next", ["Book the moving van"]],
    ]);
    // An agent completes it: the window says it is checked off, though the live rows no longer
    // hold it.
    apply(agentUpdate([{ ...moved, lifecycle: "completed", version: 3 }], ["lifecycle"]));
    expect(card()?.querySelector('[data-part="lifecycle"]')?.textContent).toBe(
      "Status, Checked off",
    );
    expect(card()?.querySelector('[data-part="status"]')).toBeNull();

    // Escape closes it.
    press(card()?.querySelector('[data-part="window-heading"]'), "Escape");
    expect(onExpand).toHaveBeenLastCalledWith(undefined);
  });

  test("Changes lists what an agent changed off Today, and not what Today shows", async () => {
    await mount(<TodayPage />);
    apply(snapshot(TASKS));
    expect(sections().map(([heading]) => heading)).not.toContain("Changes");
    // The review task is on no section; the starred one is in Focus already.
    apply(
      agentUpdate(
        [{ ...task(5, { title: "Docs migration", status: "review" }), version: 2 }],
        ["status"],
      ),
    );
    apply(agentUpdate([{ ...TASKS[1], version: 2 } as TaskRow], ["summary"]));
    expect(sections().at(-1)).toEqual(["Changes", ["Docs migration"]]);
  });

  test("a task completed while Today shows it stays at its place, struck through, for the hold", async () => {
    await mount(<TodayPage />);
    apply(snapshot(TASKS));
    apply(
      agentUpdate(
        [{ ...(TASKS[1] as TaskRow), lifecycle: "completed", version: 2 }],
        ["lifecycle"],
      ),
    );
    expect(sections()[0]).toEqual([
      "Focus",
      ["Fix appointment time zones", "Investigate checkout crash"],
    ]);
    expect(document.querySelector('li[data-key="t_00002"]')?.getAttribute("data-done")).toBe(
      "true",
    );
  });
});

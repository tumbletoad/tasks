// @vitest-environment happy-dom
//
// Which agent a task's Open and Run use, with the real live store and the page's own actions,
// rendered by React into a DOM (happy-dom) against a fake service: one button names its agent (the
// task's last, else the space's last, else the first), the row's tile opens the same one, and a menu
// beside each button holds every agent, grouped by app, from the keyboard too. The fake service
// sends a task's row again after an Open or a run it took, as the service's feed does.
import { act } from "react";
import { areaNode, nodesOf } from "@ttasks/client/test/nodes";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Unserved, Refused, type Api, type Busy, type Receipt, type Run } from "../api.ts";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import { afterRun, type runAgent } from "../row/launch.ts";
import { Session } from "../context.ts";
import { MachineContext, type MachineControl } from "../app/machine.ts";
import { Tasks } from "../task/Tasks.tsx";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import type { BatchMessage, SnapshotMessage, TaskRow } from "@ttasks/client/store";
import { TaskList } from "./TaskList.tsx";
import { FakeFrames } from "../../test/fake-frames.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };
const CURSOR = { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq" };
const taskOf = (n: number): TaskRow => ({
  id: `t_0000${String(n)}`,
  ref: `M-${String(n)}`,
  title: `Task ${String(n)}`,
  status: "open",
  inbox: false,
  lifecycle: "active",
  parent: "a_1",
  position: `p0000${String(n)}`,
  created_at: Date.UTC(2026, 10, 1),
  version: 1,
});
const TASK = taskOf(1);
const OTHER = taskOf(2);

const agent = (key: string, app: string, label: string): Instance => ({
  key,
  app,
  label,
  target: app === "Codex" ? "codex-cli" : "claude-cli",
  route: "terminal",
  runs: true,
});

/** Three Claude Code accounts and two Codex homes, in Settings' order. */
const FIVE = [
  agent("claude", "Claude Code", "Claude Code · default"),
  agent("codex", "Codex", "Codex · default"),
  agent("claude-work", "Claude Code", "Claude Code · work"),
  agent("codex-personal", "Codex", "Codex · personal"),
  agent("claude-test", "Claude Code", "Claude Code · test"),
];

let container: HTMLDivElement;
let root: Root;
let live: Live;
let opened: string[];
let ran: string[];
/** Each run's agent as the service was asked for it. */
let asked: Record<string, unknown>[];
let busyNow: Busy[];
let lastNow: LastUsed;
let receiptsNow: Receipt[];
/** The tasks' rows as the fake service holds them. */
let rows: Map<string, TaskRow>;
let seq: number;
/** Why the fake service refuses an Open in an instance, by its key: T3 Code's code. */
let refusing: Map<string, string>;
/** This machine's `agents.hidden_models`, as Settings left it. */
let hidden: readonly string[];
let api: Api;

/** The page, with this machine's settings as `hidden` says. */
function draw() {
  const machine: MachineControl = {
    theme: "system",
    singleKeys: true,
    hiddenModels: hidden,
    home: undefined,
    setTheme: () => Promise.resolve(),
    setSingleKeys: () => Promise.resolve(),
    changeHiddenModels: () => Promise.resolve(),
    receive: () => undefined,
    api: undefined,
  };
  act(() => {
    root.render(
      <I18n>
        <MachineContext.Provider value={machine}>
          <Session.Provider value={{ api, live }}>
            <Tasks>
              <TaskList view="open" filter={() => true} empty="" />
            </Tasks>
          </Session.Provider>
        </MachineContext.Provider>
      </I18n>,
    );
  });
}

const receipt = (instance: string): Receipt => ({
  id: `la_${instance}`,
  reference: "L7KQ21",
  instance,
  route: "terminal",
  state: "confirmed",
  reason: null,
  at: { prepared: Date.UTC(2026, 10, 1, 9) },
});

const runOf = (instance: string): Run => ({
  id: `ru_00r5mfcw5rfzxb9enb2vg50z3${String(ran.length)}`,
  instance,
  state: "queued",
  reason: null,
  queued_at: Date.UTC(2026, 10, 1, 9),
  started_at: null,
  ended_at: null,
  asked: null,
  answer: null,
  answer_final: false,
  answer_cut: false,
  permission: "full-access",
  version: 1,
});

beforeEach(() => {
  localStorage.clear();
  opened = [];
  ran = [];
  asked = [];
  busyNow = [];
  lastNow = {};
  receiptsNow = [];
  rows = new Map([TASK, OTHER].map((task) => [task.id, task]));
  seq = 10;
  refusing = new Map();
  hidden = [];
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
  api = {
    client: {
      task: {
        get: () =>
          Promise.resolve({
            view: "digest",
            as_of: "1.10.01234567",
            task: {
              id: TASK.id,
              ref: TASK.ref,
              title: TASK.title,
              brief: "",
              status: "open",
              inbox: false,
              lifecycle: "active",
              priority: 4,
              focus: false,
              area: "Lumen",
              description: "",
              learnings: [],
              instructions: [],
              notes: [],
              log: [],
              sources: [],
              more: { instructions: 0, notes: 0, log: 0, sources: 0, learnings: 0 },
              version: 1,
            },
          }),
      },
    },
    busy: () => Promise.resolve({ busy: busyNow, last: lastNow }),
    receipts: () => Promise.resolve(receiptsNow),
    runs: () => Promise.resolve([]),
    openLaunch: (task: string, instance: string) => {
      opened.push(instance);
      const why = refusing.get(instance);
      if (why !== undefined) {
        return Promise.reject(
          new Refused(409, "invalid_input", undefined, {
            field: "instance",
            reason: "t3",
            t3: why,
          }),
        );
      }
      receiptsNow = [...receiptsNow, receipt(instance)];
      used(task, { open: instance });
      return Promise.resolve({ receipt: receipt(instance), copy: undefined, leftOut: [] });
    },
    startRun: (task: string, agent: ReturnType<typeof runAgent>) => {
      const { instance, model, effort, options, permission } = agent;
      ran.push(model === undefined ? instance : `${instance} ${model}`);
      asked.push(agent);
      used(
        task,
        afterRun(
          {},
          { instance: { key: instance } as Instance, model, effort, options, permission },
        ),
      );
      return Promise.resolve(runOf(instance));
    },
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
  draw();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  live.stop();
  vi.restoreAllMocks();
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });

/** The service took an Open or a run of `task`: the feed sends its row again with the agent. */
function used(task: string, last: LastUsed) {
  const before = rows.get(task);
  if (before === undefined) return;
  // A run replaces the model of the run before it, as the newest run is what the service reads.
  const keep = (was: LastUsed = {}): LastUsed =>
    last.run === undefined ? was : was.open === undefined ? {} : { open: was.open };
  const row = { ...before, last: { ...keep(before.last), ...last } };
  rows.set(task, row);
  lastNow = { ...keep(lastNow), ...last };
  seq += 1;
  const message: BatchMessage = {
    type: "batch",
    space_id: SPACE.id,
    ...CURSOR,
    from: seq - 1,
    through: seq,
    events: [
      {
        seq,
        request_id: `r${String(seq)}`,
        actor: { kind: "person", label: "" },
        kind: "launch.create",
        entities: [{ type: "task", id: task, row: { ...row }, changed: [], created: false }],
      },
    ],
  };
  queueMicrotask(() => {
    live.store.push(message);
    live.store.flush();
  });
}

/** The space as the service serves it, with these agents, its tasks collapsed. */
function serve(instances: readonly Instance[]) {
  act(() => {
    live.store.push({
      type: "snapshot",
      space: SPACE,
      cursor: { ...CURSOR, seq },
      tasks: [...rows.values()],
      nodes: nodesOf(SPACE.id, areaNode({ id: "a_1", title: "Lumen", position: "a" }, SPACE.id)),
      instances: [...instances],
    } satisfies SnapshotMessage);
    live.store.flush();
  });
}

const rowOf = (task: TaskRow) => document.querySelector<HTMLElement>(`[data-task="${task.ref}"]`);

/** `task` expanded, the other one collapsed. */
async function expand(task: TaskRow) {
  await settle();
  if (rowOf(task)?.querySelector('[data-part="strip"]') != null) return;
  act(() => {
    rowOf(task)?.querySelector<HTMLElement>('[data-part="title"]')?.click();
  });
  await settle();
}

/** The space as the service serves it, with these agents, and the task expanded. */
async function showWith(instances: readonly Instance[]) {
  serve(instances);
  await expand(TASK);
}

/** A control of the task's: Open and its menu in the window's header, Run and its menu in the strip. */
const part = (name: string) =>
  document.querySelector<HTMLButtonElement>(
    `[data-part="window-dialog"] header [data-part="${name}"], [data-part="strip"] [data-part="${name}"]`,
  );
const tileOf = (task: TaskRow) => rowOf(task)?.querySelector<HTMLElement>('[data-part="tile"]');
/** What the Open button says it opens in. */
const openSays = () => part("open")?.querySelector("span:not([data-mark])")?.textContent;
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
const groups = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="group"]')].map((g) =>
    g.getAttribute("aria-label"),
  );

const press = (target: Element | null, key: string) => {
  act(() => {
    target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    target?.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
  });
};
const click = (target: Element | null | undefined) => {
  act(() => {
    target?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
    target?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
    target?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
};

/** The agent chip's menu: a pick of an agent, a model or a level by its ID. */
const pickRun = async (column: "accounts" | "models" | "efforts", id: string) => {
  if (document.querySelector('[data-part="agent-menu"]') === null) {
    click(part("agent"));
    await settle();
  }
  click(document.querySelector(`[data-part="agent-${column}"] [role="option"][data-key="${id}"]`));
  await settle();
};
const options = (column: string) =>
  [...document.querySelectorAll<HTMLElement>(`[data-part="agent-${column}"] [role="option"]`)].map(
    (o) => [o.textContent, o.getAttribute("aria-selected")],
  );

describe("[M6.page.open-choice] Open and Run each name one agent, with every other one in a menu beside", () => {
  test("the button names the first in Settings' order, the space's last when there is one, the task's own last above that", async () => {
    await showWith(FIVE);
    expect(openSays()).toBe("Open in Claude Code · default");
    expect(part("run")?.getAttribute("aria-label")).toBe("Run with Claude Code · default");

    lastNow = { open: "codex-personal", run: "claude-work" };
    act(() => {
      live.store.set({ phase: "offline" });
    });
    act(() => {
      live.store.set({ phase: "live" });
    });
    await settle();
    expect(openSays()).toBe("Open in Codex · personal");
    expect(part("run")?.getAttribute("aria-label")).toBe("Run with Claude Code · work");
  });

  test("the task's own last Open is its button, whatever the space used last", async () => {
    lastNow = { open: "codex-personal" };
    rows.set(TASK.id, { ...TASK, last: { open: "claude-test" } });
    await showWith(FIVE);
    expect(openSays()).toBe("Open in Claude Code · test");
    // The row's tile opens in the same one.
    expect(tileOf(TASK)?.getAttribute("data-instance")).toBe("claude-test");
  });

  test("a collapsed row's tile opens in the agent its task last used, from the row alone", async () => {
    // Task 1 last opened in the work account, task 2 in the personal one, then a reload.
    rows.set(TASK.id, { ...TASK, last: { open: "claude-work" } });
    rows.set(OTHER.id, { ...OTHER, last: { open: "codex-personal" } });
    lastNow = { open: "codex-personal" };
    serve(FIVE);
    await settle();
    expect(rowOf(TASK)?.querySelector('[data-part="strip"]')).toBeNull();
    expect(tileOf(TASK)?.getAttribute("data-instance")).toBe("claude-work");
    click(tileOf(TASK));
    await settle();
    expect(opened).toEqual(["claude-work"]);
  });

  test("Run uses the agent its own task last ran with, after that run ended and another task ran with another", async () => {
    serve(FIVE);
    await expand(TASK);
    await pickRun("accounts", "claude-work");
    click(part("run"));
    await settle();
    expect(ran).toEqual(["claude-work"]);

    await expand(OTHER);
    await pickRun("accounts", "codex-personal");
    click(part("run"));
    await settle();
    expect(ran).toEqual(["claude-work", "codex-personal"]);

    // Both runs ended (no row shows a run): Run names the agent task 1 last ran with.
    await expand(TASK);
    expect(part("run")?.getAttribute("aria-label")).toBe("Run with Claude Code · work");
  });

  test("a pick the service refused is not the button's: its menu item says why, and picking it tries again", async () => {
    refusing.set("codex-personal", "not_running");
    await showWith(FIVE);
    click(part("open-other"));
    await settle();
    click(items()[4]);
    await settle();
    expect(opened).toEqual(["codex-personal"]);
    expect(openSays()).toBe("Open in Claude Code · default");

    click(part("open-other"));
    await settle();
    expect(items()[4]?.textContent).toContain("T3 Code is not running");
    expect(items()[4]?.getAttribute("aria-disabled")).not.toBe("true");
    refusing.clear();
    click(items()[4]);
    await settle();
    expect(opened).toEqual(["codex-personal", "codex-personal"]);
    expect(openSays()).toBe("Open in Codex · personal");
    click(part("open-other"));
    await settle();
    expect(items()[4]?.textContent).not.toContain("not running");
  });

  test("a pick in Open's menu opens with it, and it is then the button's", async () => {
    await showWith(FIVE);
    click(part("open-other"));
    await settle();
    expect(groups()).toEqual(["Claude Code", "Codex"]);
    // Each with its lab's mark.
    expect(
      items().map((i) => [
        i.querySelector("[data-mark]")?.getAttribute("data-mark"),
        i.textContent,
      ]),
    ).toEqual([
      ["claude", "Open in Claude Code · default"],
      ["claude", "Open in Claude Code · work"],
      ["claude", "Open in Claude Code · test"],
      ["openai", "Open in Codex · default"],
      ["openai", "Open in Codex · personal"],
    ]);
    expect(items().map((i) => i.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
      "false",
      "false",
      "false",
    ]);
    click(items()[4]);
    await settle();
    expect(opened).toEqual(["codex-personal"]);
    expect(openSays()).toBe("Open in Codex · personal");
    click(part("open"));
    await settle();
    expect(opened).toEqual(["codex-personal", "codex-personal"]);
  });

  test("the chip chooses the agent, its model and its level, and Run runs with them; a pick closes the menu once nothing is left to its right", async () => {
    const models = [
      { id: "model-small", name: "Model Small" },
      { id: "model-large", name: "Model Large", efforts: ["low", "xhigh"] },
    ];
    await showWith(FIVE.map((i) => (i.key === "claude-work" ? { ...i, models } : i)));
    expect(part("agent")?.textContent).toBe("Claude Code · default");
    click(part("agent"));
    await settle();
    // The agents by app, each by its account where its app has more than one.
    expect(options("accounts").map(([name]) => name)).toEqual([
      "default",
      "work",
      "test",
      "default",
      "personal",
    ]);
    await pickRun("accounts", "claude-work");
    expect(options("models")).toEqual([
      ["Default model", "true"],
      ["Model Small", "false"],
      ["Model Large", "false"],
    ]);
    await pickRun("models", "model-large");
    expect(options("efforts")).toEqual([
      ["Default", "true"],
      ["Low", "false"],
      ["Extra high", "false"],
    ]);
    await pickRun("efforts", "xhigh");
    expect(document.querySelector('[data-part="agent-menu"]')).toBeNull();
    expect(part("agent")?.textContent).toBe("work · Model LargeExtra high");
    // The row already chosen is a pick too: it keeps the choice and closes the menu.
    await pickRun("efforts", "xhigh");
    expect(document.querySelector('[data-part="agent-menu"]')).toBeNull();
    expect(part("agent")?.textContent).toBe("work · Model LargeExtra high");
    expect(ran).toEqual([]);
    expect(part("run")?.getAttribute("aria-label")).toBe(
      "Run with Claude Code · work · Model Large",
    );
    click(part("run"));
    await settle();
    expect(asked).toEqual([
      expect.objectContaining({ instance: "claude-work", model: "model-large", effort: "xhigh" }),
    ]);

    // Another model keeps the level where it lists it; the app's default model has none.
    await pickRun("models", " app-default");
    expect(document.querySelector('[data-part="agent-menu"]')).toBeNull();
    expect(part("run")?.getAttribute("aria-label")).toBe("Run with Claude Code · work");
    click(part("run"));
    await settle();
    expect(asked.at(-1)).toEqual(
      expect.objectContaining({ instance: "claude-work", model: undefined, effort: undefined }),
    );
  });

  test("the row under the columns switches what the model offers, and the run's access; a run never has more access than was chosen", async () => {
    const models = [
      { id: "model-fast", name: "Model Fast", options: { fast: false } },
      { id: "model-plain", name: "Model Plain" },
    ];
    rows.set(TASK.id, { ...TASK, last: { run: "claude-work", permission: "read-only" } });
    await showWith(FIVE.map((i) => (i.key === "claude-work" ? { ...i, models } : i)));
    await pickRun("models", "model-fast");
    // A model without levels leaves nothing to its right: the pick closed the menu.
    expect(document.querySelector('[data-part="agent-menu"]')).toBeNull();
    click(part("agent"));
    await settle();
    const foot = () => document.querySelector('[data-part="agent-options"]');
    expect(foot()?.querySelector('[data-part="option-fast"]')).not.toBeNull();
    expect(foot()?.querySelector('[data-part="option-ultracode"]')).toBeNull();
    // The access the task's last run had, not the default's full access.
    expect(foot()?.querySelector('[data-part="option-access"]')?.textContent).toBe("Read only");
    click(foot()?.querySelector('[data-part="option-fast"]'));
    await settle();
    expect(foot()?.querySelector('[data-part="option-fast"]')?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    click(foot()?.querySelector('[data-part="option-access"]'));
    await settle();
    click(document.querySelector('[role="menuitemradio"][data-key="auto-edit"]'));
    await settle();
    // A model that offers no option shows none.
    await pickRun("models", "model-plain");
    click(part("agent"));
    await settle();
    expect(foot()?.querySelector('[data-part="option-access"]')).not.toBeNull();
    expect(foot()?.querySelector('[data-part="option-fast"]')).toBeNull();
    await pickRun("models", "model-fast");
    click(part("run"));
    await settle();
    expect(asked).toEqual([
      expect.objectContaining({
        instance: "claude-work",
        model: "model-fast",
        permission: "auto-edit",
      }),
    ]);
  });

  test("a choice on the chip is the task's until a run takes it: an Open in another agent and a close keep it, and the chip and Run name an access that is not full", async () => {
    rows.set(TASK.id, { ...TASK, last: { run: "claude-work", permission: "full-access" } });
    await showWith(FIVE);
    expect(part("agent-access")).toBeNull();
    click(part("agent"));
    await settle();
    click(document.querySelector('[data-part="option-access"]'));
    await settle();
    click(document.querySelector('[role="menuitemradio"][data-key="read-only"]'));
    await settle();
    press(document.body, "Escape");
    await settle();
    expect(document.querySelector('[data-part="agent-menu"]')).toBeNull();
    const named = () => {
      expect(part("agent-access")?.textContent).toBe("Read only");
      expect(part("run")?.getAttribute("aria-label")).toBe(
        "Run with Claude Code · work, Read only",
      );
      expect(part("run")?.getAttribute("aria-description")).toMatch(/It reads and searches files/u);
    };
    named();
    // An Open changes the task's last agent: the choice stays.
    click(part("open"));
    await settle();
    expect(opened).toHaveLength(1);
    named();
    // Closed and opened again, as after a reload: the choice stays.
    act(() => {
      rowOf(TASK)?.querySelector<HTMLElement>('[data-part="title"]')?.click();
    });
    await expand(TASK);
    named();
    // A run takes it: the task's last run remembers it from then on.
    click(part("run"));
    await settle();
    expect(asked).toEqual([
      expect.objectContaining({ instance: "claude-work", permission: "read-only" }),
    ]);
    expect(Object.keys(localStorage).filter((name) => name.includes("choice."))).toEqual([]);
    named();
  });

  test("from the keyboard the chip's menu moves with Up and Down in a column and Left and Right between them", async () => {
    const models = [
      { id: "model-small", name: "Model Small" },
      { id: "model-large", name: "Model Large" },
    ];
    await showWith(FIVE.map((i) => (i.key === "claude" ? { ...i, models } : i)));
    click(part("agent"));
    await settle();
    const accounts = document.querySelector<HTMLElement>('[data-part="agent-accounts"]');
    act(() => {
      accounts?.focus();
    });
    expect(document.activeElement?.getAttribute("data-key")).toBe("claude");
    press(document.activeElement, "ArrowDown");
    expect(document.activeElement?.getAttribute("data-key")).toBe("claude-work");
    press(document.activeElement, "ArrowRight");
    expect(document.activeElement?.getAttribute("data-key")).toBe(" app-default");
    press(document.activeElement, "ArrowDown");
    expect(document.activeElement?.textContent).toBe("Model Small");
    press(document.activeElement, "ArrowLeft");
    expect(document.activeElement?.closest('[data-part="agent-accounts"]')).not.toBeNull();
    expect(ran).toEqual([]);
  });

  test("a run another tab started with the same agent and another model is Run's next choice", async () => {
    const models = [
      { id: "model-small", name: "Model Small" },
      { id: "model-large", name: "Model Large" },
    ];
    await showWith(FIVE.map((i) => (i.key === "claude-work" ? { ...i, models } : i)));
    // The service now has the space's newest run elsewhere, and its feed tells of a launch there.
    const elsewhere = async (last: LastUsed) => {
      lastNow = last;
      seq += 1;
      act(() => {
        live.store.push({
          type: "batch",
          space_id: SPACE.id,
          ...CURSOR,
          from: seq - 1,
          through: seq,
          events: [
            {
              seq,
              request_id: `r${String(seq)}`,
              actor: { kind: "person", label: "" },
              kind: "ops",
              entities: [
                {
                  type: "launch",
                  id: `la_${String(seq)}`,
                  task: OTHER.id,
                  row: null,
                  changed: [],
                  created: true,
                },
              ],
            },
          ],
        });
        live.store.flush();
      });
      await settle();
    };
    await elsewhere({ run: "claude-work", model: "model-large" });
    expect(part("run")?.getAttribute("aria-label")).toBe(
      "Run with Claude Code · work · Model Large",
    );
    await elsewhere({ run: "claude-work", model: "model-small" });
    expect(part("run")?.getAttribute("aria-label")).toBe(
      "Run with Claude Code · work · Model Small",
    );
  });

  test("from the keyboard: Down opens the menu on its first agent and the arrows move; Escape closes it and gives the focus back", async () => {
    await showWith(FIVE);
    const trigger = part("open-other");
    act(() => {
      trigger?.focus();
    });
    press(trigger, "ArrowDown");
    await settle();
    expect(document.activeElement?.textContent).toContain("Claude Code · default");
    press(document.activeElement, "ArrowDown");
    press(document.activeElement, "ArrowDown");
    expect(document.activeElement?.textContent).toContain("Claude Code · test");
    press(document.activeElement, "ArrowUp");
    expect(document.activeElement?.textContent).toContain("Claude Code · work");
    press(document.activeElement, "Escape");
    await settle();
    expect(items()).toHaveLength(0);
    expect(document.activeElement).toBe(trigger);
    expect(opened).toEqual([]);
  });

  test("a default that cannot open now says why on its button, and the menu says it on its row", async () => {
    busyNow = [{ task: TASK.id, instance: "claude", state: "opening" }];
    await showWith(FIVE);
    expect(part("open")?.getAttribute("aria-disabled")).toBe("true");
    expect(part("open")?.getAttribute("aria-description")).toBe("Claude Code · default is opening");
    click(part("open"));
    await settle();
    expect(opened).toEqual([]);
    click(part("open-other"));
    await settle();
    expect(items()[0]?.getAttribute("aria-disabled")).toBe("true");
    expect(items()[0]?.textContent).toContain("Claude Code · default is opening");
  });

  test("one agent has no menu; fifteen keep one Open button and list all fifteen in their groups", async () => {
    await showWith([agent("claude", "Claude Code", "Claude Code")]);
    expect(openSays()).toBe("Open in Claude Code");
    expect(part("open-other")).toBeNull();

    const apps = ["Claude Code", "Codex", "T3 Code"];
    const fifteen = Array.from({ length: 15 }, (_, i) => {
      const app = apps[i % 3] ?? "";
      return agent(`a${String(i)}`, app, `${app} · ${String(i)}`);
    });
    await showWith(fifteen);
    expect(
      document.querySelectorAll('[data-part="window-dialog"] header [data-part="open"]'),
    ).toHaveLength(1);
    click(part("open-other"));
    await settle();
    expect(groups()).toEqual(apps);
    expect(items()).toHaveLength(15);
    expect(items()[1]?.textContent).toContain("Claude Code · 3");
  });
});

describe("[M6.page.hidden-models] the picker leaves out the models hidden in Settings, and never a choice made before", () => {
  test("a hidden model is not offered; the one a task already runs with still shows and runs; a model the app lists anew is offered", async () => {
    const models = [
      { id: "model-small", name: "Model Small" },
      { id: "model-large", name: "Model Large" },
      { id: "model-old", name: "Model Old" },
    ];
    hidden = ["claude-work/model-small", "claude-work/model-old", "claude/model-large"];
    draw();
    const task = { ...TASK, last: { run: "claude-work", model: "model-small" } };
    rows.set(TASK.id, task);
    const withModels = (list: typeof models) =>
      FIVE.map((i) => (i.key === "claude-work" ? { ...i, models: list } : i));
    await showWith(withModels(models));

    // The task's own choice of a hidden model stays, shows, and runs.
    expect(part("agent")?.textContent).toBe("work · Model Small");
    click(part("agent"));
    await settle();
    expect(options("models")).toEqual([
      ["Default model", "false"],
      ["Model Small", "true"],
      ["Model Large", "false"],
    ]);
    await pickRun("models", "model-small");
    click(part("run"));
    await settle();
    expect(asked.at(-1)).toEqual(
      expect.objectContaining({ instance: "claude-work", model: "model-small" }),
    );

    // Once another model is chosen, the hidden one is no longer offered.
    await pickRun("models", "model-large");
    click(part("agent"));
    await settle();
    expect(options("models").map(([name]) => name)).toEqual(["Default model", "Model Large"]);
    press(document.activeElement, "Escape");
    await settle();

    // A model the app lists for the first time is offered.
    serve(withModels([...models, { id: "model-new", name: "Model New" }]));
    await settle();
    click(part("agent"));
    await settle();
    expect(options("models").map(([name]) => name)).toEqual([
      "Default model",
      "Model Large",
      "Model New",
    ]);
  });
});

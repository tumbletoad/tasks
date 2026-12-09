// @vitest-environment happy-dom
//
// A row's menu on a right click, and on Shift+F10 or the Menu key: what it offers an open task, a
// finished one, one in the Trash and a routine, and where the browser's own menu stays.
import { areaNode, nodesOf } from "@ttasks/client/test/nodes";
import type { RoutineRow, TaskRow } from "@ttasks/client/store";
import type { Clock } from "@ttasks/client/today";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { Unserved, type Api } from "../api.ts";
import { Session } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import { RoutineLists, type RoutineActions } from "../routine/Routine.tsx";
import { Tasks } from "../task/Tasks.tsx";
import { searchGroups, type FoundRow } from "../views/search.ts";
import { TaskList } from "../views/TaskList.tsx";
import { FakeFrames } from "../../test/fake-frames.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };

function task(n: number, patch: Partial<TaskRow> = {}): TaskRow {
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
    ...patch,
  };
}

let container: HTMLDivElement;
let root: Root;
let live: Live | undefined;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  live?.stop();
  live = undefined;
  window.getSelection()?.removeAllRanges();
});

/** A list of `tasks` as a view shows them. */
function showTasks(tasks: TaskRow[]): void {
  const api = {
    client: { task: {} },
    busy: () => Promise.resolve({ busy: [], last: {} }),
    receipts: () => Promise.resolve([]),
    unserved: new Unserved(),
  } as unknown as Api;
  const session = new Live({
    api,
    route: { space: SPACE.id },
    build: "",
    onSpace: () => undefined,
    onSignedOut: () => undefined,
    frames: new FakeFrames(),
  });
  live = session;
  act(() => {
    root.render(
      <I18n>
        <Session.Provider value={{ api, live: session }}>
          <Tasks>
            <TaskList
              view="today"
              grouping="flat"
              filter={() => false}
              groups={() => searchGroups(tasks as FoundRow[], [], new Map())}
              empty=""
            />
          </Tasks>
        </Session.Provider>
      </I18n>,
    );
  });
  act(() => {
    session.store.push({
      type: "snapshot",
      space: SPACE,
      cursor: { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 },
      tasks,
      nodes: nodesOf(SPACE.id, areaNode({ id: "a_1", title: "Lumen", position: "a" }, SPACE.id)),
      instances: [],
    });
    session.store.flush();
  });
}

const rowOf = (selector: string) => {
  const row = container.querySelector<HTMLElement>(selector);
  if (row === null) throw new Error(`no row ${selector}`);
  return row;
};

/** A right click on `target`: whether something on the page took it from the browser. */
function rightClick(target: Element, init: MouseEventInit = {}): boolean {
  let taken = false;
  act(() => {
    taken = !target.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, ...init }),
    );
  });
  return taken;
}

/** The open menu's entries, top to bottom, by what they do; a line between groups as `-`. */
function entries(): string[] {
  const menu = document.querySelector('[data-context-menu] [role="menu"]');
  if (menu === null) return [];
  return [...menu.querySelectorAll('[role^="menuitem"], [role="separator"]')].map(
    (entry) => entry.getAttribute("data-part") ?? "-",
  );
}

const menuName = () =>
  document.querySelector('[data-context-menu] [role="menu"]')?.getAttribute("aria-label");

const press = (target: Element, init: KeyboardEventInit) => {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
};

describe("[A5.row-menu.web.entries] a row's menu offers what applies to its kind of row", () => {
  test("an open task, a finished one and one in the Trash, each named by its title", () => {
    showTasks([
      task(1, { title: "Draft the clinic letter" }),
      task(2, { title: "Book the meeting room", lifecycle: "completed", completed_at: 1 }),
      task(3, { title: "Old notes", deleted_at: Date.UTC(2026, 10, 2) }),
    ]);
    expect(rightClick(rowOf('li[data-task="M-1"] [data-row-line]'))).toBe(true);
    expect(menuName()).toBe("Draft the clinic letter");
    expect(rowOf('li[data-task="M-1"]').hasAttribute("data-menu")).toBe(true);
    expect(entries()).toEqual([
      "menu-open",
      "-",
      "menu-status",
      "menu-priority",
      "menu-star",
      "-",
      "menu-copy",
      "-",
      "menu-link",
      "-",
      "menu-trash",
    ]);

    rightClick(rowOf('li[data-task="M-2"] [data-row-line]'));
    expect(menuName()).toBe("Book the meeting room");
    expect(rowOf('li[data-task="M-1"]').hasAttribute("data-menu")).toBe(false);
    expect(entries()).toEqual([
      "menu-open",
      "-",
      "menu-reopen",
      "-",
      "menu-copy",
      "-",
      "menu-link",
      "-",
      "menu-trash",
    ]);

    rightClick(rowOf('li[data-task="M-3"] [data-row-line]'));
    expect(entries()).toEqual(["menu-open", "-", "menu-restore", "-", "menu-link"]);
  });

  test("a routine: Open, Active or Paused, and Skip while it is due", () => {
    const clock: Clock = {
      today: "2026-12-09",
      now: Date.UTC(2026, 11, 9, 9, 0),
      timeZone: "Europe/Amsterdam",
      locale: "en-GB",
    };
    const routine = (n: number, patch: Partial<RoutineRow>): RoutineRow => ({
      id: `t_r${String(n).padStart(4, "0")}`,
      ref: `M-${String(n)}`,
      kind: "routine",
      title: `Routine ${String(n)}`,
      parent: "sp_a",
      position: "a",
      priority: 4,
      lifecycle: "active",
      rule: "FREQ=DAILY",
      start: "2026-11-01",
      tz: "Europe/Amsterdam",
      due_date: "2026-12-09",
      paused: false,
      by: "you",
      entries: 0,
      version: 1,
      ...patch,
    });
    const done: string[] = [];
    const actions: RoutineActions = {
      done: (r) => done.push(`done ${r.title}`),
      skip: (r) => done.push(`skip ${r.title}`),
      pause: (r) => done.push(`pause ${r.title}`),
      resume: (r) => done.push(`resume ${r.title}`),
    };
    act(() => {
      root.render(
        <I18n>
          <RoutineLists
            routines={[
              routine(1, { title: "Water the plants" }),
              routine(2, { title: "Weekly review", due_date: "2026-12-11" }),
            ]}
            clock={clock}
            actions={actions}
            onOpen={(r) => done.push(`open ${r.title}`)}
          />
        </I18n>,
      );
    });
    const item = (ref: string) => rowOf(`[data-part="routine"][data-ref="${ref}"]`);
    expect(rightClick(item("M-1"))).toBe(true);
    expect(menuName()).toBe("Water the plants");
    expect(entries()).toEqual(["menu-open", "-", "menu-routine-status", "menu-skip"]);
    act(() => {
      document.querySelector<HTMLElement>('[data-part="menu-skip"]')?.click();
    });
    expect(done).toEqual(["skip Water the plants"]);
    expect(entries()).toEqual([]);

    // Not due yet: nothing to skip.
    rightClick(item("M-2"));
    expect(entries()).toEqual(["menu-open", "-", "menu-routine-status"]);
  });
});

describe("[A5.row-menu.web.keys] Shift+F10 and the Menu key open a row's menu from the keys", () => {
  test("on the focused row, its first entry focused; Escape closes it and focus is on the row", () => {
    showTasks([task(1, { title: "Draft the clinic letter" }), task(2)]);
    const title = rowOf('li[data-task="M-1"] [data-part="title"]');
    act(() => {
      title.focus();
    });
    press(title, { key: "F10", shiftKey: true });
    expect(menuName()).toBe("Draft the clinic letter");
    expect(document.activeElement?.getAttribute("data-part")).toBe("menu-open");
    press(document.activeElement ?? document.body, { key: "Escape" });
    expect(entries()).toEqual([]);

    const second = rowOf('li[data-task="M-2"] [data-part="title"]');
    act(() => {
      second.focus();
    });
    press(second, { key: "ContextMenu" });
    expect(menuName()).toBe("Task 2");
  });
});

describe("[A5.row-menu.web.browser] the browser's own menu stays where a person expects it", () => {
  test("on selected text, on a link by the mouse and the keys, in a field and with Shift held", () => {
    showTasks([
      task(1, {
        title: "Draft the clinic letter",
        sources: [{ id: "s_1", kind: "link", title: "The letter", url: "https://example.org/a" }],
      }),
    ]);
    const line = rowOf('li[data-task="M-1"] [data-row-line]');
    expect(rightClick(line, { shiftKey: true })).toBe(false);
    const link = rowOf('li[data-task="M-1"] a[href]');
    expect(rightClick(link)).toBe(false);
    // The keys on a link are the browser's too.
    act(() => {
      link.focus();
    });
    press(link, { key: "F10", shiftKey: true });
    press(link, { key: "ContextMenu" });
    expect(entries()).toEqual([]);

    const text = rowOf('li[data-task="M-1"] [data-part="title"] span');
    window.getSelection()?.selectAllChildren(text);
    expect(rightClick(text)).toBe(false);
    window.getSelection()?.removeAllRanges();

    // A field in a row, as a window's rename puts one there.
    const field = document.createElement("input");
    line.append(field);
    expect(rightClick(field)).toBe(false);
    field.remove();

    expect(entries()).toEqual([]);
    expect(rightClick(line)).toBe(true);
    expect(menuName()).toBe("Draft the clinic letter");
  });

  test("a long press opens the menu, and its release's click does not also open the task", () => {
    showTasks([task(1, { title: "Draft the clinic letter" })]);
    const line = rowOf('li[data-task="M-1"] [data-row-line]');
    const title = rowOf('li[data-task="M-1"] [data-part="title"]');
    act(() => {
      line.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    });
    expect(rightClick(line)).toBe(true);
    expect(menuName()).toBe("Draft the clinic letter");
    const release = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => {
      title.dispatchEvent(release);
    });
    expect(release.defaultPrevented).toBe(true);
    expect(document.querySelector('[data-part="window-dialog"]')).toBeNull();
    // The next touch is the person's own again.
    act(() => {
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }),
      );
    });
    let reached = false;
    const listen = () => {
      reached = true;
    };
    document.body.addEventListener("click", listen);
    act(() => {
      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    document.body.removeEventListener("click", listen);
    expect(reached).toBe(true);
  });

  test("the row's own buttons, the check circle among them, open the row's menu", () => {
    showTasks([task(1, { title: "Draft the clinic letter" })]);
    for (const part of ["check", "star"]) {
      expect(rightClick(rowOf(`li[data-task="M-1"] [data-part="${part}"]`))).toBe(true);
      expect(menuName()).toBe("Draft the clinic letter");
    }
  });
});

// @vitest-environment happy-dom
//
// A task's brief and description in its card, with the real live store and edits, rendered by
// React into a DOM (happy-dom): named so, added where there is none, corrected, emptied with Undo,
// previewed as Markdown, kept as not saved when refused, and only read on a finished task; and a new
// subtask's title, kept while its window is gone; an emptied description keeps its versions. The client answers `task.update` as each test
// says. Fixture text only.
import { areaNode, nodesOf } from "@ttasks/client/test/nodes";
import type { BatchMessage, SnapshotMessage, TaskRow } from "@ttasks/client/store";
import { PRODUCT_ID } from "@ttasks/brand";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Unserved, type Api } from "../api.ts";
import { ToastContext, type ToastAction } from "../app/frame.ts";
import { Session } from "../context.ts";
import { Tasks } from "../task/Tasks.tsx";
import { keepNewTitle } from "../unsent.ts";
import type { Toast } from "../edit/edits.ts";
import { editsOf } from "../edit/useEdits.ts";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import { TaskList } from "./TaskList.tsx";
import { FakeFrames } from "../../test/fake-frames.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };
const CURSOR = { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 };
const AS_OF = "1.10.01234567";
const WROTE = "1.11.01234567";

interface Texts {
  readonly brief?: string;
  readonly description?: string;
  readonly lifecycle?: TaskRow["lifecycle"];
  /** The digest's changes, oldest first: from them the card knows of earlier versions. */
  readonly changes?: readonly Record<string, unknown>[];
  /** The space is a read-only copy. */
  readonly readOnly?: boolean;
}

let container: HTMLDivElement;
let root: Root;
let live: Live;
let api: Api;
let texts: Texts;
const updates: Record<string, unknown>[] = [];
const histories: Record<string, unknown>[] = [];
const EARLIER = { seq: 4, at: "2026-11-01T09:00:00Z", by: "user", chars: 14 };
const EMPTIED = { seq: 7, at: "2026-11-02T09:00:00Z", by: "agent:codex-work", chars: 0 };
/** Made with a description, which an agent then emptied. */
const EMPTIED_CHANGES = [
  { at: EARLIER.at, by: "user", what: "created", with_description: true },
  { at: EMPTIED.at, by: EMPTIED.by, what: "description" },
];
const undos: Record<string, unknown>[] = [];
const toasts: Toast[] = [];
/** What the page's own toast said, with its action. */
const said: { readonly text: string; readonly action?: ToastAction | undefined }[] = [];
/** How the service answers the next `task.update`. */
let reply: () => Promise<unknown>;

function row(): TaskRow {
  return {
    id: "t_00001",
    ref: "M-1",
    title: "Renew the library card",
    status: "open",
    inbox: false,
    lifecycle: texts.lifecycle ?? "active",
    parent: "a_1",
    position: "p00001",
    created_at: Date.UTC(2026, 10, 1),
    version: 1,
    ...(texts.brief === undefined ? {} : { brief: texts.brief }),
  };
}

function snapshot(): SnapshotMessage {
  return {
    type: "snapshot",
    space: texts.readOnly === true ? { ...SPACE, read_only: { reason: "read_only_copy" } } : SPACE,
    cursor: CURSOR,
    tasks: [row()],
    nodes: nodesOf(SPACE.id, areaNode({ id: "a_1", title: "Lumen", position: "a" }, SPACE.id)),
    instances: [],
  };
}

/** The feed brings the person's write of `fields`: its commit, and the row as it is after it. */
function feed(request: unknown, after: TaskRow, fields: readonly string[]) {
  const message: BatchMessage = {
    type: "batch",
    space_id: SPACE.id,
    epoch: CURSOR.epoch,
    incarnation: CURSOR.incarnation,
    from: CURSOR.seq,
    through: CURSOR.seq + 1,
    events: [
      {
        seq: CURSOR.seq + 1,
        op_id: `op_${"11".padStart(26, "0")}`,
        request_id: String(request),
        actor: { kind: "human", label: "Mira" },
        kind: "task.update",
        entities: [
          {
            type: "task",
            id: after.id,
            row: after as unknown as Record<string, unknown>,
            changed: fields,
            created: false,
          },
        ],
      },
    ],
  };
  act(() => {
    live.store.push(message);
    live.store.flush();
  });
}

function read(input: { sections?: unknown }): Promise<unknown> {
  const context = texts.description ?? "";
  if (input.sections !== undefined) {
    return Promise.resolve({
      view: "sections",
      as_of: AS_OF,
      sections: { description: context, notes: [], log: [], sources: [] },
    });
  }
  return Promise.resolve({
    view: "digest",
    as_of: AS_OF,
    task: {
      ...row(),
      brief: texts.brief ?? "",
      priority: 4,
      focus: false,
      area: "Lumen",
      description: context,
      learnings: [],
      instructions: [],
      notes: [],
      log: [],
      sources: [],
      more: { instructions: 0, notes: 0, log: 0, sources: 0, learnings: 0 },
      version: 3,
    },
    ...(texts.changes === undefined ? {} : { changes: texts.changes }),
  });
}

function mount() {
  root = createRoot(container);
  act(() => {
    root.render(
      <I18n>
        <ToastContext.Provider
          value={(text, action) => {
            said.push({ text, action });
          }}
        >
          <Session.Provider value={{ api, live }}>
            <Tasks task="M-1">
              <TaskList view="open" filter={() => true} empty="" />
            </Tasks>
          </Session.Provider>
        </ToastContext.Provider>
      </I18n>,
    );
  });
  act(() => {
    live.store.push(snapshot());
    live.store.flush();
  });
}

beforeEach(() => {
  texts = {};
  updates.length = 0;
  histories.length = 0;
  undos.length = 0;
  toasts.length = 0;
  said.length = 0;
  localStorage.clear();
  sessionStorage.clear();
  // A person's write that changed something is a step: its answer names its commit.
  reply = () =>
    Promise.resolve({ as_of: WROTE, result: "updated", step: `op_${"11".padStart(26, "0")}` });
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
        update: (input: Record<string, unknown>) => {
          updates.push(input);
          return reply();
        },
        get: read,
      },
      page: {
        history: (input: Record<string, unknown>) => {
          histories.push(input);
          return Promise.resolve(
            input["seq"] === undefined
              ? { view: "versions", as_of: AS_OF, versions: [EMPTIED, EARLIER] }
              : { view: "version", as_of: AS_OF, version: EARLIER, text: "At the branch." },
          );
        },
      },
      history: {
        undo: (input: Record<string, unknown>) => {
          undos.push(input);
          return Promise.resolve({ result: "undone", as_of: "1.12.01234567", tasks: [] });
        },
      },
    },
    busy: () => Promise.resolve({ busy: [], last: {} }),
    receipts: () => Promise.resolve([]),
    runs: () => Promise.resolve([]),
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
  editsOf(live, api).onToast((toast) => {
    if (toast !== undefined) toasts.push(toast);
  });
  container = document.createElement("div");
  document.body.append(container);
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

/** The card, opened, with its detail read. */
async function card(given: Texts): Promise<void> {
  texts = given;
  mount();
  await settle();
  await settle();
}

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
const box = () => document.querySelector<HTMLTextAreaElement>('[data-part="text-edit"]');

const press = (target: Element | null | undefined, key: string, mods: KeyboardEventInit = {}) => {
  act(() => {
    target?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods }),
    );
  });
};
const click = (target: HTMLElement | null | undefined) => {
  act(() => {
    target?.click();
  });
};
const type = (words: string) => {
  const field = box();
  act(() => {
    if (field === null) return;
    field.value = words;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const toastText = (toast: Toast | undefined) => toast?.text;

describe("[A5.text.add.web.card] a task's brief and description in its card", () => {
  test("the two texts are named Brief and Description, by their pens and their boxes", async () => {
    await card({ brief: "Bring the old card", description: "At the **Main Street** branch." });
    expect($('[data-part="summary"]')?.textContent).toContain("Bring the old card");
    expect($('[data-part="context"] strong')?.textContent).toBe("Main Street");
    expect(button("Add a brief")).toBeUndefined();
    expect(button("Add a description")).toBeUndefined();
    click(button("Edit the brief"));
    expect(box()?.getAttribute("aria-label")).toBe("Brief");
    expect(box()?.value).toBe("Bring the old card");
    press(box(), "Escape");
    click(button("Edit the description"));
    expect(box()?.getAttribute("aria-label")).toBe("Description");
    expect(box()?.value).toBe("At the **Main Street** branch.");
    press(box(), "Escape");
    expect(box()).toBeNull();
    expect(updates).toEqual([]);
  });

  test("a task with neither text has Add a brief and Add a description where each would stand; each opens an empty box and saves what is typed", async () => {
    await card({});
    const line = $('[data-part="summary"]');
    expect(line?.querySelector('[data-part="add-summary"]')?.textContent).toBe("Add a brief");
    expect($('[data-part="window-dialog"] [data-part="add-context"]')?.textContent).toBe(
      "Add a description",
    );

    click(button("Add a brief"));
    expect(document.activeElement).toBe(box());
    expect(box()?.value).toBe("");
    type("Bring the old card");
    press(box(), "Enter");
    await settle();
    expect(updates[0]).toMatchObject({ task: "M-1", set: { brief: "Bring the old card" } });
    expect(toastText(toasts.at(-1))).toEqual({
      id: "toast.taskBrief",
      values: { thing: "Renew the library card" },
    });
    expect($('[data-part="summary"]')?.textContent).toContain("Bring the old card");
    expect(button("Add a brief")).toBeUndefined();

    // In the description Enter is a new line: Ctrl+Enter saves.
    click(button("Add a description"));
    expect(box()?.getAttribute("aria-label")).toBe("Description");
    type("At the branch\n- open until 6");
    press(box(), "Enter");
    expect(updates).toHaveLength(1);
    press(box(), "Enter", { ctrlKey: true });
    await settle();
    expect(updates[1]).toMatchObject({
      task: "M-1",
      description: { mode: "replace", text: "At the branch\n- open until 6" },
    });
    expect($('[data-part="context"] li')?.textContent).toBe("open until 6");
    expect(button("Add a description")).toBeUndefined();
  });

  test("emptying a text takes it away, the brief cleared, and the toast's Undo takes that back", async () => {
    await card({ brief: "Bring the old card", description: "At the branch." });
    click(button("Edit the brief"));
    type("   ");
    press(box(), "Enter");
    await settle();
    expect(updates[0]).toMatchObject({ task: "M-1", clear: ["brief"] });
    expect(updates[0]).not.toHaveProperty("set");
    expect(button("Add a brief")).toBeDefined();
    texts = { description: "At the branch." };
    feed(updates[0]?.["request_id"], { ...row(), version: 2 }, ["brief"]);
    expect(button("Add a brief")).toBeDefined();
    const toast = toasts.at(-1);
    expect(toastText(toast)).toEqual({
      id: "toast.taskBrief",
      values: { thing: "Renew the library card" },
    });
    act(() => {
      toast?.action?.run();
    });
    await settle();
    expect(undos).toEqual([expect.objectContaining({ commit: `op_${"11".padStart(26, "0")}` })]);

    click(button("Edit the description"));
    type("");
    press(box(), "Enter", { ctrlKey: true });
    await settle();
    expect(updates[1]).toMatchObject({ description: { mode: "replace", text: "" } });
    expect($('[data-part="context"]')).toBeNull();
    expect(button("Add a description")).toBeDefined();
    expect(toasts.at(-1)?.action).toBeDefined();
  });

  test("Preview shows the typed words as Markdown in the box's place; Ctrl+Enter there saves, and back to the words keeps them", async () => {
    await card({ brief: "Bring the old card", description: "At the branch." });
    click(button("Edit the description"));
    type("At the **Main Street** branch.");
    const preview = button("Preview");
    click(preview);
    expect(preview?.getAttribute("aria-pressed")).toBe("true");
    expect($('[data-part="text-preview"] strong')?.textContent).toBe("Main Street");
    expect(box()?.hidden).toBe(true);
    // Back to the words: they are as typed, and take the focus.
    click(preview);
    expect($('[data-part="text-preview"]')).toBeNull();
    expect(box()?.hidden).toBe(false);
    expect(box()?.value).toBe("At the **Main Street** branch.");
    expect(document.activeElement).toBe(box());
    click(preview);
    press(preview, "Enter", { ctrlKey: true });
    await settle();
    expect(updates).toEqual([
      expect.objectContaining({
        description: { mode: "replace", text: "At the **Main Street** branch." },
      }),
    ]);
    expect(box()).toBeNull();
  });

  test("Escape in the Preview sends nothing", async () => {
    await card({ description: "At the branch." });
    click(button("Edit the description"));
    type("At the other branch.");
    const preview = button("Preview");
    click(preview);
    press(preview, "Escape");
    await settle();
    expect(box()).toBeNull();
    expect(updates).toEqual([]);
    expect($('[data-part="context"]')?.textContent).toContain("At the branch.");
  });

  test("a refused save keeps the words under the text as not saved, also after a reload", async () => {
    reply = () =>
      Promise.reject(
        Object.assign(new Error("Someone changed this task meanwhile"), { code: "conflict" }),
      );
    await card({});
    click(button("Add a description"));
    type("At the branch.");
    press(box(), "Enter", { ctrlKey: true });
    await settle();
    await settle();
    expect(box()).toBeNull();
    const kept = () => $('[data-part="not-saved-value"]')?.textContent;
    expect(kept()).toBe("At the branch.");
    expect(updates).toHaveLength(1);
    act(() => {
      root.unmount();
    });
    mount();
    await settle();
    await settle();
    expect(kept()).toBe("At the branch.");
    expect(button("Add a description")).toBeDefined();
    expect(updates).toHaveLength(1);
  });

  test("Escape keeps the words typed in the description as its draft, which the pen opens again; in the one-line brief it lets them go; neither writes or says anything", async () => {
    await card({ description: "At the branch." });
    click(button("Add a brief"));
    type("Bring the old card");
    press(box(), "Escape");
    expect(box()).toBeNull();
    click(button("Add a brief"));
    expect(box()?.value).toBe("");
    press(box(), "Escape");

    click(button("Edit the description"));
    type("At the other branch.");
    press(box(), "Escape");
    expect(box()).toBeNull();
    expect($('[data-part="context"]')?.textContent).toContain("At the branch.");
    // The focus is back on the pen that opened the box.
    await settle();
    expect(document.activeElement).toBe(button("Edit the description"));
    expect($('[data-part="draft-kept-value"]')?.textContent).toBe("At the other branch.");
    click(button("Edit the description"));
    expect(box()?.value).toBe("At the other branch.");
    // From the Preview alike.
    type("At the third branch.");
    click(button("Preview"));
    press(button("Preview"), "Escape");
    expect(box()).toBeNull();
    click(button("Edit the description"));
    expect(box()?.value).toBe("At the third branch.");
    expect(said).toEqual([]);
    expect(updates).toEqual([]);
    press(box(), "Enter", { ctrlKey: true });
    await settle();
    expect(updates).toEqual([
      expect.objectContaining({
        task: "M-1",
        description: { mode: "replace", text: "At the third branch." },
      }),
    ]);
  });

  test("a kept draft says so with its words under the text, and Discard lets them go: the pen opens on the text as saved", async () => {
    await card({ description: "At the branch." });
    click(button("Edit the description"));
    type("At the other branch.");
    press(box(), "Escape");
    expect($('[data-part="draft-kept-value"]')?.textContent).toBe("At the other branch.");
    click($('[data-part="discard-draft"]'));
    expect($('[data-part="draft-kept"]')).toBeNull();
    click(button("Edit the description"));
    expect(box()?.value).toBe("At the branch.");
    expect(updates).toEqual([]);
  });

  test("a draft a closed tab kept shows in this tab as Draft kept, with its words and Discard", async () => {
    localStorage.setItem(
      `${PRODUCT_ID}.text.${SPACE.id}.t_00001.description.closedtab1`,
      JSON.stringify({ typed: "At the third branch.", before: "At the branch." }),
    );
    await card({ description: "At the branch." });
    expect($('[data-part="draft-kept-value"]')?.textContent).toBe("At the third branch.");
    click($('[data-part="discard-draft"]'));
    expect($('[data-part="draft-kept"]')).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  test("a first description saved by a key gives the focus to the pen that took Add's place", async () => {
    await card({});
    click(button("Add a description"));
    type("At the branch.");
    press(box(), "Enter", { ctrlKey: true });
    await settle();
    await act(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => {
            done();
          }),
        ),
    );
    expect(document.activeElement).toBe(button("Edit the description"));
  });

  test("spaces alone typed where there is no text write nothing and leave no text", async () => {
    await card({});
    click(button("Add a brief"));
    type("   ");
    press(box(), "Enter");
    click(button("Add a description"));
    type("  \n ");
    press(box(), "Enter", { ctrlKey: true });
    await settle();
    expect(updates).toEqual([]);
    expect(box()).toBeNull();
    expect(button("Add a brief")).toBeDefined();
    expect(button("Add a description")).toBeDefined();
  });

  test("a finished task's card shows its texts with no pen and no Add: the service refuses their change", async () => {
    await card({ lifecycle: "completed", description: "At the **Main Street** branch." });
    expect($('[data-part="context"] strong')?.textContent).toBe("Main Street");
    expect(button("Edit the description")).toBeUndefined();
    expect(button("Edit the brief")).toBeUndefined();
    expect(button("Add a brief")).toBeUndefined();
    expect(button("Add a description")).toBeUndefined();
  });
});

describe("[A5.pages.web.emptied] an emptied description keeps its versions beside Add", () => {
  const toggle = () => $('[data-part="versions-toggle"]');

  test("Show puts the earlier words in its place, and Restore writes them back as the edit does", async () => {
    await card({ changes: EMPTIED_CHANGES });
    expect(button("Add a description")).toBeDefined();
    expect(toggle()).not.toBeNull();
    expect(histories).toEqual([]);
    click(toggle());
    await settle();
    expect(histories[0]).toMatchObject({ target: "M-1" });
    click(document.querySelectorAll<HTMLElement>('[data-part="version-show"]')[0]);
    await settle();
    expect($('[data-part="version-shown"]')?.textContent).toContain("At the branch.");
    expect(button("Add a description")).toBeUndefined();
    click($('[data-part="restore-shown"]'));
    await settle();
    expect(updates[0]).toMatchObject({
      task: "M-1",
      description: { mode: "replace", text: "At the branch." },
      base: AS_OF,
    });
    expect($('[data-part="context"]')?.textContent).toContain("At the branch.");
    expect(toasts.at(-1)?.action).toBeDefined();
  });

  test("a finished task shows the icon alone, with Show and no Restore", async () => {
    await card({ lifecycle: "completed", changes: EMPTIED_CHANGES });
    expect(button("Add a description")).toBeUndefined();
    click(toggle());
    await settle();
    expect(document.querySelectorAll('[data-part="version-show"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-part="version-restore"]')).toHaveLength(0);
    click(document.querySelectorAll<HTMLElement>('[data-part="version-show"]')[0]);
    await settle();
    expect($('[data-part="version-shown"]')?.textContent).toContain("At the branch.");
    expect($('[data-part="restore-shown"]')).toBeNull();
  });

  test("an active task in a read-only space shows a version and restores none", async () => {
    await card({ changes: EMPTIED_CHANGES, readOnly: true });
    click(toggle());
    await settle();
    expect(document.querySelectorAll('[data-part="version-show"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-part="version-restore"]')).toHaveLength(0);
    click(document.querySelectorAll<HTMLElement>('[data-part="version-show"]')[0]);
    await settle();
    expect($('[data-part="restore-shown"]')).toBeNull();
  });

  test("a description never written has Add alone", async () => {
    await card({ changes: [{ at: EARLIER.at, by: "user", what: "created" }] });
    expect(button("Add a description")).toBeDefined();
    expect(toggle()).toBeNull();
  });
});

describe("[A5.steps.web.kept] a new subtask's title outlives its window", () => {
  test("words typed for a new subtask are there, the field open, when the window comes back; Escape lets them go", async () => {
    await card({});
    click(button("Subtask"));
    const field = () =>
      document.querySelector<HTMLInputElement>('input[aria-label^="New subtask of"]');
    expect(document.activeElement).toBe(field());
    act(() => {
      const open = field();
      if (open === null) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        open,
        "Find the old card",
      );
      open.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      root.unmount();
    });
    expect(field()).toBeNull();

    await card({});
    expect(field()?.value).toBe("Find the old card");
    // The window's own first field has the keys, not the field that came back.
    expect(document.activeElement).not.toBe(field());
    press(field(), "Escape");
    expect(field()).toBeNull();
    act(() => {
      root.unmount();
    });
    await card({});
    expect(field()).toBeNull();
    expect(button("Subtask")).toBeDefined();
  });

  test("a title kept for a new subtask of another task does not show under this one", async () => {
    keepNewTitle(SPACE.id, "step", "t_00002", "Find the old card");
    await card({});
    expect(document.querySelector('input[aria-label^="New subtask of"]')).toBeNull();
    expect(button("Subtask")).toBeDefined();
  });
});

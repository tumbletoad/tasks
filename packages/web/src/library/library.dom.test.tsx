// @vitest-environment happy-dom
//
// The library's screens with the real live store, rendered by React into a DOM (happy-dom), against
// the contract's examples: a project's Library, a page with its versions, Show and Restore, the
// pen, the feed while a page is open, and the pages in the Trash. Fixture text only.
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { areaNode, nodesOf, projectNode } from "@ttasks/client/test/nodes";
import {
  PAGE_CONFLICT_EXAMPLE,
  PAGE_FEED_EXAMPLES,
  pageHistory,
  pageRead,
  pageTrashed,
} from "@ttasks/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Unserved, type Api } from "../api.ts";
import { Session } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import type { SnapshotMessage, TaskRow } from "@ttasks/client/store";
import type { TrailLevel } from "../task/detail.ts";
import { TrashedPages } from "./TrashedPages.tsx";
import { NodeLibrary } from "./Library.tsx";
import { PageScreen } from "./PageScreen.tsx";
import { Knowledge } from "./Knowledge.tsx";
import { FakeFrames } from "../../test/fake-frames.ts";
import { keepRefusedText, keepTextDraft } from "../unsent.ts";
import { editsOf } from "../edit/useEdits.ts";
import { ToastContext, type ToastAction } from "../app/frame.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const [pageExample, nodeExample] = pageRead.examples.map((e) => e.output) as unknown as [
  Record<string, unknown> & { id: string; ref: string; version: number; body: string },
  Record<string, unknown> & {
    id: string;
    above: { id: string }[];
    for_agents: { text: string };
  },
];
const [versionsExample, versionExample, changesExample] = pageHistory.examples.map(
  (e) => e.output,
) as unknown as [
  { versions: { seq: number }[] },
  { text: string; version: { seq: number } },
  { text: string; before: string; version: { seq: number } },
];
const PROJECT = nodeExample.id;
const AREA = nodeExample.above[0]?.id ?? "";
const SPACE_ID = nodeExample.above[1]?.id ?? "";
/** The page as the screen reads it: whole, not one section. */
const PAGE = { ...pageExample, section: undefined };
/** A project with no pages yet. */
const BILLING = "p_3w7a1e5j9n3s7w1b5f9k3p7t1x";
const CURSOR = { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 1045 };
const AS_OF = "1.1046.5n0w8k3q";

const snapshot = {
  type: "snapshot",
  space: { id: SPACE_ID, name: "Mira", ref_prefix: "M" },
  cursor: CURSOR,
  tasks: [],
  nodes: nodesOf(
    SPACE_ID,
    areaNode({ id: AREA, title: "Client work", position: "a" }, SPACE_ID),
    projectNode(AREA, { id: PROJECT, title: "Lumen Health", position: "a" }),
    projectNode(AREA, { id: BILLING, title: "Billing", position: "b" }),
  ),
  pages: PAGE_FEED_EXAMPLES.snapshotPages,
  instances: [
    { key: "codex-work", app: "Codex", label: "Codex", target: "codex-cli", route: "terminal" },
    { key: "claude-code", app: "Claude", label: "Claude", target: "claude-cli", route: "terminal" },
  ],
} as unknown as SnapshotMessage;

let container: HTMLDivElement;
let root: Root;
let live: Live;
let api: Api;
/** Every library call, by name, with its input. */
let calls: [string, Record<string, unknown>][];
/** Answers entry.add: the note for agents. */
let noted: () => Promise<unknown>;
/** Answers page.read of a node. */
let nodeRead: (input: Record<string, unknown>) => unknown;
/** Answers page.write: the next write's answer, or its refusal. */
let written: () => Promise<unknown>;
/** Answers page.history's list of versions. */
let history: () => unknown;

beforeEach(() => {
  calls = [];
  history = () => versionsExample;
  nodeRead = () => nodeExample;
  noted = () =>
    Promise.resolve({
      result: "logged",
      task: "M-231",
      entry: "n1",
      kind: "note",
      as_of: "1.1048.5n0w8k3q",
    });
  localStorage.clear();
  sessionStorage.clear();
  written = () => Promise.resolve({ result: "set", target: PAGE.ref, as_of: "1.1047.5n0w8k3q" });
  const record =
    (name: string, answer: (input: Record<string, unknown>) => Promise<unknown>) =>
    (input: Record<string, unknown>) => {
      calls.push([name, input]);
      return answer(input);
    };
  api = {
    client: {
      receipt: { get: () => new Promise(() => undefined) },
      task: {
        add: record("task.add", () =>
          Promise.resolve({
            as_of: "1.1047.5n0w8k3q",
            tasks: [{ result: "created", id: "t_8p2t6x0c4g8k2p6t0x4c8g2k6p", ref: "M-231" }],
            warnings: [],
          }),
        ),
      },
      entry: {
        add: record("entry.add", () => noted()),
      },
      page: {
        read: record("page.read", (input) =>
          Promise.resolve(input["target"] === PAGE.ref ? PAGE : nodeRead(input)),
        ),
        history: record("page.history", (input) =>
          Promise.resolve(
            input["seq"] === undefined
              ? history()
              : input["seq"] === changesExample.version.seq
                ? changesExample
                : versionExample,
          ),
        ),
        trashed: record("page.trashed", () => Promise.resolve(pageTrashed.examples[0]?.output)),
        write: record("page.write", () => written()),
      },
      history: {
        undo: record("history.undo", () => Promise.resolve({ result: "undone", as_of: AS_OF })),
      },
      node: {
        instruct: record("node.instruct", () =>
          Promise.resolve({ result: "set", target: PROJECT, as_of: "1.1047.5n0w8k3q" }),
        ),
      },
    },
    busy: () => Promise.resolve({ busy: [], last: {} }),
    receipts: () => Promise.resolve([]),
    runs: () => Promise.resolve([]),
    unserved: new Unserved(),
  } as unknown as Api;
  live = new Live({
    api,
    route: { space: SPACE_ID },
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
  vi.restoreAllMocks();
});

/** Renders `node` with its messages, its session and a router, at `at` with `state` in its entry. */
async function mount(
  node: ReactNode,
  at = "/",
  state?: Record<string, unknown>,
  first: SnapshotMessage = snapshot,
) {
  const history = createMemoryHistory({ initialEntries: [at] });
  if (state !== undefined) history.replace(at, state);
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <I18n>
          <Session.Provider value={{ api, live }}>{node}</Session.Provider>
        </I18n>
      ),
    }),
    history,
  });
  await act(async () => {
    await router.load();
    root.render(<RouterProvider router={router} />);
  });
  feed(first);
  await settle();
  return router;
}

function feed(message: unknown) {
  act(() => {
    live.store.push(message as SnapshotMessage);
    live.store.flush();
  });
}

/** A batch of the feed that carries `events`, from the cursor `from` on. */
const batchOf = (from: number, events: readonly unknown[]) => ({
  type: "batch",
  space_id: SPACE_ID,
  epoch: CURSOR.epoch,
  incarnation: CURSOR.incarnation,
  from,
  through: (events.at(-1) as { readonly seq: number } | undefined)?.seq ?? from,
  events,
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });

const part = (name: string) => document.querySelector<HTMLElement>(`[data-part="${name}"]`);
const parts = (name: string) => [
  ...document.querySelectorAll<HTMLElement>(`[data-part="${name}"]`),
];
const named = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button, a")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent) === name,
  );
const click = async (element: Element | null | undefined) => {
  act(() => {
    (element as HTMLElement | null | undefined)?.click();
  });
  await settle();
};
const reads = (target: string) =>
  calls.filter(([name, input]) => name === "page.read" && input["target"] === target).length;

function type(box: HTMLTextAreaElement, words: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const press = (target: Element | null, key: string, init: KeyboardEventInit = {}) => {
  act(() => {
    target?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
    );
  });
};

describe("[A5.pages.web.library] a project's Library against the contract's examples", () => {
  test("its texts, its pages and its tasks' pages, each row to its page; a page an agent moves to the Trash leaves, and a change to the texts reads them again", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    // A project's brief stands in its screen's head, above the tabs: its Library does not repeat it.
    expect(part("node-brief")).toBeNull();
    expect(part("for-agents")?.textContent).toContain(nodeExample.for_agents.text);
    expect(part("description")?.textContent).toContain("weekly report");
    const rows = parts("page-row");
    expect(rows.map((row) => row.getAttribute("href"))).toEqual([
      `/s/${SPACE_ID}/page/M-180`,
      `/s/${SPACE_ID}/page/M-221`,
    ]);
    expect(rows[0]?.textContent).toContain("Time zone rules");
    expect(rows[0]?.textContent).toContain("Codex");
    expect(rows[1]?.textContent).toContain("M-14");
    expect(part("from-above")?.textContent).toContain("Client work");

    feed(batchOf(CURSOR.seq, [PAGE_FEED_EXAMPLES.pageLeaves]));
    expect(parts("page-row").map((row) => row.getAttribute("href"))).toEqual([
      `/s/${SPACE_ID}/page/M-221`,
    ]);

    const before = reads(PROJECT);
    feed(batchOf(PAGE_FEED_EXAMPLES.pageLeaves.seq, [PAGE_FEED_EXAMPLES.textChanged]));
    await settle();
    expect(reads(PROJECT)).toBe(before + 1);
  });

  test("a change to the texts while the person reads them is offered, not put in their place; a long description is read whole", async () => {
    const [first, rest] = [
      "The portal of the clinic group: ",
      "booking, reminders and the weekly report.",
    ];
    // The description reads on by its own cursor, where its first part stops; the lists' cursor
    // reads their rows only.
    nodeRead = (input) =>
      input["cursor"] === undefined
        ? {
            ...nodeExample,
            description: first,
            slice: { from: 0, to: first.length, of: first.length + rest.length },
            cursor: "l1",
          }
        : input["cursor"] === `b${String(first.length)}`
          ? {
              view: "part",
              as_of: nodeExample.as_of,
              kind: "project",
              id: PROJECT,
              text: rest,
              slice: {
                from: first.length,
                to: first.length + rest.length,
                of: first.length + rest.length,
              },
            }
          : { ...nodeExample, description: "" };
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    expect(part("description")?.textContent).toContain(first + rest);
    // The whole description is read: its pen opens.
    expect(named("Edit the description")?.getAttribute("aria-disabled")).toBeNull();

    nodeRead = () => ({ ...nodeExample, description: "Rewritten by an agent." });
    feed(batchOf(CURSOR.seq, [{ ...PAGE_FEED_EXAMPLES.textChanged, seq: CURSOR.seq + 1 }]));
    await settle();
    expect(part("description")?.textContent).toContain(first + rest);
    await click(part("texts-newer")?.querySelector("button"));
    expect(part("description")?.textContent).toContain("Rewritten by an agent.");
    expect(part("texts-newer")).toBeNull();
  });

  test("the person's own change of something else, a link, leaves newer texts waiting behind their notice", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />, "/", undefined, snapshot);
    nodeRead = () => ({ ...nodeExample, description: "Rewritten by an agent." });
    feed(batchOf(CURSOR.seq, [{ ...PAGE_FEED_EXAMPLES.textChanged, seq: CURSOR.seq + 1 }]));
    await settle();
    expect(part("texts-newer")).not.toBeNull();

    let request = "";
    await act(async () => {
      await editsOf(live, api).write(
        (id) => {
          request = id;
          return Promise.resolve({ result: "unlinked", as_of: "1.1047.5n0w8k3q" });
        },
        () => undefined,
      );
    });
    feed(
      batchOf(CURSOR.seq + 1, [
        {
          seq: CURSOR.seq + 2,
          request_id: request,
          actor: { kind: "human", label: "user" },
          kind: "ops",
          entities: [{ type: "link", id: "lk_1", row: null, changed: ["removed"], created: false }],
        },
      ]),
    );
    await settle();
    expect(part("texts-newer")).not.toBeNull();
    expect(part("description")?.textContent).not.toContain("Rewritten by an agent.");
  });

  test("the person writes the text for agents with the pen, from the base the Library read", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    await click(named("Edit the text for agents"));
    const box = part("text-edit") as HTMLTextAreaElement;
    expect(box.value).toBe(nodeExample.for_agents.text);
    type(box, "Drafts come to me; never mail the clinic.");
    press(box, "Enter");
    await settle();
    expect(calls.find(([name]) => name === "node.instruct")?.[1]).toMatchObject({
      target: PROJECT,
      text: "Drafts come to me; never mail the clinic.",
      base: AS_OF,
    });
  });
});

describe("[A5.pages.web.library] where the person is, and the pages first", () => {
  test("the space's texts not written yet wait behind Details, which opens them with their pens", async () => {
    nodeRead = () => ({ ...nodeExample, brief: "", description: "", for_agents: undefined });
    await mount(<NodeLibrary node={{ kind: "space" }} />);
    for (const name of ["node-brief", "for-agents", "description"]) expect(part(name)).toBeNull();
    const details = part("details");
    expect(details?.getAttribute("aria-expanded")).toBe("false");
    for (const field of ["Brief", "For agents", "Description"])
      expect(details?.textContent).toContain(field);

    await click(details);
    for (const name of ["node-brief", "for-agents", "description"])
      expect(part(name)).not.toBeNull();
    await click(named("Edit the text for agents"));
    expect(part("text-edit")).not.toBeNull();
  });

  test("an empty text the person's words wait for shows without Details: a draft kept over a reload, and a refused save", async () => {
    nodeRead = () => ({ ...nodeExample, brief: "", description: "", for_agents: undefined });
    keepTextDraft(SPACE_ID, SPACE_ID, "for_agents", { typed: "Cite the task", before: "" });
    keepRefusedText(SPACE_ID, SPACE_ID, "description", { typed: "Refused words", before: "" });
    await mount(<NodeLibrary node={{ kind: "space" }} />);
    expect((part("text-edit") as HTMLTextAreaElement | null)?.value).toBe("Cite the task");
    expect(part("for-agents")).not.toBeNull();
    expect(part("not-saved-value")?.textContent).toBe("Refused words");
    expect(part("node-brief")).toBeNull();
    expect(part("details")?.getAttribute("aria-expanded")).toBe("false");
    expect(part("details")?.textContent).toBe("DetailsBrief");
  });

  test("a text that is written shows as it is, and Details holds only the empty ones", async () => {
    nodeRead = () => ({ ...nodeExample, description: "" });
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    // A project's name heads its screen, not its Library.
    expect(document.querySelector("h1")).toBeNull();
    expect(part("for-agents")?.textContent).toContain(nodeExample.for_agents.text);
    expect(part("description")).toBeNull();
    expect(part("details")?.textContent).toBe("DetailsDescription");
  });

  test("a Library whose texts are all written has no Details", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    expect(part("details")).toBeNull();
  });
});

describe("[A5.pages.web.new-page] the person makes a page with its title alone", () => {
  test("an empty Library offers New page first, as a button of its own, and the agent's task after it in its own words", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: BILLING }} />);
    const pages = part("own-pages");
    const newPage = parts("new-page");
    expect(newPage).toHaveLength(1);
    expect(pages?.querySelector("button")).toBe(newPage[0]);
    expect(newPage[0]?.textContent).toBe("New page");
    expect(part("build-library")?.textContent).toBe(
      "Add a task for an agent to build this library",
    );
  });

  test("a page that arrives while the person types the first title keeps the field and its words", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: BILLING }} />);
    await click(part("new-page"));
    const field = part("new-page-title") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "Billing cycle",
      );
    });
    const [row] = PAGE_FEED_EXAMPLES.snapshotPages;
    feed(
      batchOf(CURSOR.seq, [
        {
          seq: 1046,
          request_id: "r1046",
          actor: { kind: "agent", label: "codex-work" },
          kind: "ops",
          entities: [
            {
              type: "page",
              id: "pg_9x4c8g2k6p0t4x8c2g6k0p4t8x",
              row: {
                ...row,
                id: "pg_9x4c8g2k6p0t4x8c2g6k0p4t8x",
                ref: "M-240",
                title: "Invoice rules",
                owner_id: BILLING,
                under: BILLING,
                version: 1046,
              },
              changed: ["title"],
              created: true,
            },
          ],
        },
      ]),
    );
    await settle();
    expect(parts("page-row").map((a) => a.textContent)).toEqual([
      expect.stringContaining("Invoice rules"),
    ]);
    expect(part("new-page-title")).toBe(field);
    expect(field.value).toBe("Billing cycle");
  });

  test("a title typed for a new page is there, the field open, when the Library comes back; Escape lets it go", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    await click(part("new-page"));
    const field = part("new-page-title") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "Clinic contacts",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      root.render(null);
    });
    expect(part("new-page-title")).toBeNull();

    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    const back = part("new-page-title") as HTMLInputElement | null;
    expect(back?.value).toBe("Clinic contacts");
    expect(document.activeElement).not.toBe(back);
    press(back, "Escape");
    expect(part("new-page-title")).toBeNull();
    act(() => {
      root.render(null);
    });
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    expect(part("new-page-title")).toBeNull();
  });

  test("New page asks for a title, makes the page without a brief and opens it with the pen in its body; a row without a brief has no brief line", async () => {
    written = () =>
      Promise.resolve({ result: "created", target: "M-230", as_of: "1.1047.5n0w8k3q" });
    const router = await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    await click(part("new-page"));
    const field = part("new-page-title") as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "Clinic contacts",
      );
    });
    press(field, "Enter");
    await settle();
    const made = calls.find(([name]) => name === "page.write")?.[1];
    expect(made).toMatchObject({ action: "create", on: PROJECT, title: "Clinic contacts" });
    expect(made).not.toHaveProperty("brief");
    expect(router.state.location.pathname).toBe(`/s/${SPACE_ID}/page/M-230`);
    expect(router.state.location.state.pen).toBe("body");

    const [row] = PAGE_FEED_EXAMPLES.snapshotPages;
    feed(
      batchOf(CURSOR.seq, [
        {
          seq: 1046,
          request_id: "r1046",
          actor: { kind: "human", label: "user" },
          kind: "ops",
          entities: [
            {
              type: "page",
              id: "pg_7c1g5k9p3t7x1b5f9k3p7t1x5c",
              row: {
                ...row,
                id: "pg_7c1g5k9p3t7x1b5f9k3p7t1x5c",
                ref: "M-230",
                title: "Clinic contacts",
                brief: "",
                version: 1046,
              },
              changed: [],
              created: true,
            },
          ],
        },
      ]),
    );
    const made230 = parts("page-row").find((r) => r.textContent.includes("Clinic contacts"));
    expect(made230?.querySelector('[class*="brief"]')).toBeNull();
    const m180 = parts("page-row").find((r) => r.textContent.includes("Time zone rules"));
    expect(m180?.querySelector('[class*="brief"]')?.textContent).toContain("Store UTC");
  });

  test("a page the person just made opens with its body's pen", async () => {
    await mount(<PageScreen page={PAGE.ref} />, "/s/x/page/M-180", { pen: "body" });
    expect(part("text-edit")).not.toBeNull();
    expect(part("text-edit")?.tagName).toBe("TEXTAREA");
  });
});

describe("[A5.pages.web.page] a page's screen against the contract's examples", () => {
  test("who changed it, the way back to where the person came from, its versions with Changes, Show and Restore", async () => {
    await mount(<PageScreen page={PAGE.ref} />, "/s/x/page/M-180", {
      from: {
        path: `/s/${SPACE_ID}/project/${PROJECT}/library`,
        label: "Lumen Health · Library",
      },
    });
    // The page's words and its comments are read with the same call.
    const atMount = reads(PAGE.ref);
    expect(part("page-changed")?.textContent).toContain("Changed by Codex");
    expect(part("page-changed")?.textContent).toContain("store the zone ID");
    expect(part("page-back")?.textContent).toBe("Lumen Health · Library");
    expect(part("page-body")?.querySelector("h3")?.textContent).toBe("Pitfalls");

    await click(part("versions-toggle"));
    expect(parts("version")).toHaveLength(versionsExample.versions.length);
    // The newest version is the page as it is: what its change did, and nothing to show or restore.
    const newest = [...(parts("version")[0]?.querySelectorAll("button") ?? [])];
    expect(newest.map((b) => b.dataset["part"])).toEqual(["version-changes"]);
    // The last version listed has Changes too while older ones remain to be listed.
    expect(parts("version").at(-1)?.querySelector('[data-part="version-changes"]')).not.toBeNull();

    await click(newest[0]);
    expect(calls.at(-1)).toEqual([
      "page.history",
      { target: PAGE.ref, seq: changesExample.version.seq },
    ]);
    expect(part("shown-line")?.textContent).toContain("The changes of");
    expect(part("shown-line")?.textContent).toContain("to the version of");
    expect(part("shown-line")?.querySelector('[data-part="restore-shown"]')).toBeNull();
    expect(part("page-version")?.querySelector("ins")?.textContent).toContain("zone ID");
    expect(newest[0]?.getAttribute("aria-pressed")).toBe("true");

    await click(parts("version-show")[0]);
    expect(calls.at(-1)).toEqual([
      "page.history",
      { target: PAGE.ref, seq: versionsExample.versions[1]?.seq },
    ]);
    expect(part("page-version")?.textContent).toContain(
      "Store every appointment in UTC. Convert when shown.",
    );
    expect(part("page-body")).toBeNull();

    await click(part("restore-shown"));
    expect(calls.find(([name]) => name === "page.write")?.[1]).toMatchObject({
      action: "set",
      target: PAGE.ref,
      from_seq: versionsExample.versions[1]?.seq,
      base: AS_OF,
    });
    // Written back: the current words again, read anew, with the focus on them.
    expect(part("page-version")).toBeNull();
    expect(reads(PAGE.ref)).toBe(atMount + 1);
    expect(document.activeElement).toBe(part("page-words"));
  });

  test("the person's own change shows at once, read again with no line; someone else's after it is offered", async () => {
    await mount(<PageScreen page={PAGE.ref} />);
    // The page's words and its comments are read with the same call.
    const atMount = reads(PAGE.ref);
    await click(part("versions-toggle"));
    await click(parts("version-restore")[0]);
    expect(reads(PAGE.ref)).toBe(atMount + 1);
    const request = calls.find(([name]) => name === "page.write")?.[1]["request_id"];
    const [row] = PAGE_FEED_EXAMPLES.snapshotPages;
    const change = (seq: number, request_id: unknown, kind: string) => ({
      seq,
      request_id,
      actor: { kind, label: kind === "agent" ? "codex-work" : "user" },
      kind: "ops",
      entities: [
        {
          type: "page",
          id: PAGE.id,
          row: { ...row, version: seq },
          changed: ["body"],
          created: false,
        },
      ],
    });
    feed(batchOf(CURSOR.seq, [change(1046, request, "human")]));
    await settle();
    expect(part("page-newer")).toBeNull();
    expect(reads(PAGE.ref)).toBe(atMount + 2);

    feed(batchOf(1046, [change(1047, "r1047", "agent")]));
    await settle();
    expect(part("page-newer")?.textContent).toContain("Codex");
    expect(reads(PAGE.ref)).toBe(atMount + 2);
  });

  test("the feed never moves the reader's words: a newer change shows a line, and an open pen keeps what was typed", async () => {
    await mount(<PageScreen page={PAGE.ref} />);
    // The page's words and its comments are read with the same call.
    const atMount = reads(PAGE.ref);
    await click(named("Edit the page"));
    const box = part("text-edit") as HTMLTextAreaElement;
    type(box, "My own words, half typed");
    // Enter is a new line in a page's body: nothing is sent.
    press(box, "Enter");
    expect(calls.some(([name]) => name === "page.write")).toBe(false);

    const [row] = PAGE_FEED_EXAMPLES.snapshotPages;
    feed(
      batchOf(CURSOR.seq, [
        {
          seq: 1046,
          request_id: "r1046",
          actor: { kind: "agent", label: "codex-work" },
          kind: "ops",
          entities: [
            {
              type: "page",
              id: PAGE.id,
              row: { ...row, version: 1046 },
              changed: ["body"],
              created: false,
            },
          ],
        },
      ]),
    );
    await settle();
    expect((part("text-edit") as HTMLTextAreaElement).value).toBe("My own words, half typed");
    expect(part("page-newer")?.textContent).toContain("Codex");
    expect(reads(PAGE.ref)).toBe(atMount);

    press(part("text-edit"), "Enter", { ctrlKey: true });
    await settle();
    expect(calls.find(([name]) => name === "page.write")?.[1]).toMatchObject({
      action: "set",
      target: PAGE.ref,
      body: "My own words, half typed",
      base: AS_OF,
    });
  });

  test("a save refused after the page moved, the pen open again there, keeps the words typed on as well as the refused ones", async () => {
    const answer = Promise.withResolvers<unknown>();
    const refuse = () => {
      answer.reject(Object.assign(new Error(PAGE_CONFLICT_EXAMPLE.message), PAGE_CONFLICT_EXAMPLE));
    };
    written = () => answer.promise;
    await mount(<PageScreen page={PAGE.ref} />);
    await click(named("Edit the page"));
    type(part("text-edit") as HTMLTextAreaElement, "First words");
    press(part("text-edit"), "Enter", { ctrlKey: true });
    await settle();
    // The page moves while its save is on its way, and the person types on in its new place.
    await mount(<PageScreen page={PAGE.ref} />);
    if (part("text-edit") === null) await click(named("Edit the page"));
    type(part("text-edit") as HTMLTextAreaElement, "First words, and more");
    act(refuse);
    await settle();

    await mount(<PageScreen page={PAGE.ref} />);
    expect((part("text-edit") as HTMLTextAreaElement | null)?.value).toBe("First words, and more");
    expect(part("not-saved-value")?.textContent).toBe("First words");
  });
});

describe("[A5.pages.web.versions] the versions of a text, one list for a page and a description", () => {
  test("versions saved in the same minute are told apart by their seconds; the others keep the minute", async () => {
    history = () => ({
      ...versionsExample,
      versions: [
        { seq: 1033, at: "2026-11-10T15:02:48Z", by: "user", chars: 220 },
        { seq: 1032, at: "2026-11-10T15:02:12Z", by: "user", chars: 216 },
        { seq: 1031, at: "2026-11-10T14:10:00Z", by: "user", chars: 212 },
      ],
      cursor: undefined,
    });
    await mount(<PageScreen page={PAGE.ref} />, "/s/x/page/M-180");
    await click(part("versions-toggle"));
    const whens = parts("version").map((row) => row.querySelector("span")?.textContent ?? "");
    expect(whens[0]).toMatch(/\d\d:\d\d:48$/u);
    expect(whens[1]).toMatch(/\d\d:\d\d:12$/u);
    expect(whens[2]).toMatch(/\d\d:\d\d$/u);
    const shows = parts("version-show").map((button) => button.getAttribute("aria-label"));
    expect(new Set(shows).size).toBe(shows.length);
  });

  test("a Restore that meets a newer body writes nothing and goes back to the current words, read anew, before Restore can be pressed again", async () => {
    written = () =>
      Promise.reject(
        Object.assign(new Error(PAGE_CONFLICT_EXAMPLE.message), PAGE_CONFLICT_EXAMPLE),
      );
    await mount(<PageScreen page={PAGE.ref} />);
    // The page's words and its comments are read with the same call.
    const atMount = reads(PAGE.ref);
    await click(part("versions-toggle"));
    await click(parts("version-show")[0]);
    await click(part("restore-shown"));
    expect(reads(PAGE.ref)).toBe(atMount + 1);
    // The old version is no longer on screen: its Restore is not there to press over unseen words.
    expect(part("page-version")).toBeNull();
    expect(part("restore-shown")).toBeNull();
    expect(part("page-body")).not.toBeNull();
    expect(calls.filter(([name]) => name === "page.write")).toHaveLength(1);
  });

  test("where the words are only read, a version is shown and not restored", async () => {
    await mount(<PageScreen page={PAGE.ref} />, "/", undefined, {
      ...snapshot,
      space: { ...snapshot.space, read_only: { reason: "read_only_copy" } },
    });
    await click(part("versions-toggle"));
    expect(parts("version-show").length).toBeGreaterThan(0);
    expect(parts("version-restore")).toHaveLength(0);
    await click(parts("version-show")[0]);
    expect(part("back-to-current")).not.toBeNull();
    expect(part("restore-shown")).toBeNull();
  });
});

describe("[A5.pages.web.trash] the pages in the Trash", () => {
  test("each with where it was, who moved it and why, and its own Restore", async () => {
    await mount(<TrashedPages q="" />);
    const [page] = parts("trashed-page");
    expect(page?.textContent).toContain("Time zone rules");
    expect(page?.textContent).toContain("Lumen Health");
    expect(page?.textContent).toContain("merged into M-140");
    written = () =>
      Promise.resolve({ result: "restored", target: "M-180", as_of: "1.1047.5n0w8k3q" });
    await click(named("Restore M-180"));
    expect(calls.find(([name]) => name === "page.write")?.[1]).toMatchObject({
      action: "restore",
      target: "M-180",
    });
    expect(parts("trashed-page")).toHaveLength(0);
  });
});

describe("[A5.pages.web.card] a task's card shows its Knowledge", () => {
  test("its own pages, a new page on the task, and what is known above it folded; each page opens with the way back to this list", async () => {
    const [onProject, onTask] = PAGE_FEED_EXAMPLES.snapshotPages;
    const task = {
      id: onTask?.owner_id,
      ref: "M-14",
      title: "Fix appointment time zones",
      status: "open",
      inbox: false,
      lifecycle: "active",
      position: "a",
      created_at: 0,
      version: 1,
      parent: PROJECT,
    } as unknown as TaskRow;
    await mount(<Knowledge task={task} />, `/s/${SPACE_ID}/open?task=M-14`);
    const own = parts("knowledge-page");
    expect(own.map((a) => a.getAttribute("href"))).toEqual([`/s/${SPACE_ID}/page/M-221`]);
    const above = part("knowledge-above");
    expect(above?.textContent).toBe("From above (1)");
    expect(above?.getAttribute("aria-expanded")).toBe("false");
    await click(above);
    expect(parts("knowledge-page").map((a) => a.getAttribute("href"))).toContain(
      `/s/${SPACE_ID}/page/${String(onProject?.ref)}`,
    );

    written = () =>
      Promise.resolve({ result: "created", target: "M-232", as_of: "1.1047.5n0w8k3q" });
    await click(part("new-page"));
    const field = part("new-page-title") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "Clinic offsets",
      );
    });
    press(field, "Enter");
    await settle();
    expect(calls.find(([name]) => name === "page.write")?.[1]).toMatchObject({
      action: "create",
      on: "M-14",
      title: "Clinic offsets",
    });
  });
});

describe("[A5.pages.web.card-known] a task's From above holds what its levels link to and their sources", () => {
  test("each as what it is: a linked page names where it lives, a source opens its address, and the rest are in that level's Library", async () => {
    const [, onTask] = PAGE_FEED_EXAMPLES.snapshotPages;
    const task = {
      id: onTask?.owner_id,
      ref: "M-14",
      title: "Fix appointment time zones",
      status: "open",
      inbox: false,
      lifecycle: "active",
      position: "a",
      created_at: 0,
      version: 1,
      parent: PROJECT,
    } as unknown as TaskRow;
    const above = [
      {
        kind: "project",
        id: PROJECT,
        links: [{ ref: "M-300", title: "Drawer fitting checklist", on: "Billing" }],
        sources: [
          { ref: "M-301", kind: "doc", title: "Spacing sheet", url: "https://example.com/sheet" },
        ],
        sources_more: 2,
      },
      {
        kind: "space",
        id: SPACE_ID,
        links: [
          {
            ref: "M-302",
            kind: "web",
            title: "Supplier",
            on: "Billing",
            url: "https://example.com",
          },
        ],
      },
    ] as unknown as TrailLevel[];
    await mount(<Knowledge task={task} above={above} />, `/s/${SPACE_ID}/open?task=M-14`);
    // The project's own page, its link, its source and two more; the space's one link.
    expect(part("knowledge-above")?.textContent).toBe("From above (6)");
    await click(part("knowledge-above"));
    const linked = part("knowledge-link");
    expect(linked?.getAttribute("href")).toBe(`/s/${SPACE_ID}/page/M-300`);
    expect(linked?.textContent).toContain("on Billing");
    const sources = parts("knowledge-source");
    expect(sources.map((a) => [a.dataset["ref"], a.getAttribute("href")])).toEqual([
      ["M-301", "https://example.com/sheet"],
      ["M-302", "https://example.com/"],
    ]);
    expect(sources[0]?.getAttribute("target")).toBe("_blank");
    const more = [...document.querySelectorAll("a")].find((a) => a.textContent === "2 more");
    expect(more?.getAttribute("href")).toBe(`/s/${SPACE_ID}/project/${PROJECT}/library`);
  });
});

describe("[A5.pages.web.add-known] the person adds a source and links a page in a Library", () => {
  let toasts: { text: string; action?: ToastAction | undefined }[];
  const withToasts = (node: ReactNode) => (
    <ToastContext.Provider
      value={(text, action) => {
        toasts.push({ text, action });
      }}
    >
      {node}
    </ToastContext.Provider>
  );
  const fill = (name: string, value: string) => {
    const field = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    });
  };
  const submit = async () => {
    act(() => {
      part("add-source-form")?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await settle();
  };
  const writes = () => calls.filter(([name]) => name === "page.write").map(([, input]) => input);

  beforeEach(() => {
    toasts = [];
  });

  const opOf = (seq: number) => `op_${String(seq).padStart(26, "0")}`;
  /** The feed brings the person's write `request` as commit `seq`, after the commit before it. */
  const confirm = (seq: number, request: unknown) => {
    feed(
      batchOf(seq - 1, [
        {
          seq,
          op_id: opOf(seq),
          request_id: request,
          actor: { kind: "human", label: "user" },
          kind: "ops",
          entities: [
            { type: "source", id: `s_${String(seq)}`, row: null, changed: [], created: true },
          ],
        },
      ]),
    );
  };
  const undos = () => calls.filter(([name]) => name === "history.undo").map(([, input]) => input);
  const commit = (seq: number): unknown => expect.objectContaining({ commit: opOf(seq) });

  test("Add source files a title and an address on the project, a step of Undo whose toast's Undo is the tab's own", async () => {
    const said: { text: unknown; action?: { run: () => void } | undefined }[] = [];
    editsOf(live, api).onToast((toast) => {
      if (toast !== undefined) said.push(toast);
    });
    await mount(
      withToasts(<NodeLibrary node={{ kind: "project", id: BILLING }} />),
      "/",
      undefined,
      snapshot,
    );
    await click(part("add-source"));
    const field = (name: string) => document.querySelector(`input[name="${name}"]`);
    expect(document.activeElement).toBe(field("title"));
    // An update of the Library while the person types leaves the focus where they put it.
    act(() => {
      (field("url") as HTMLInputElement).focus();
    });
    feed(batchOf(CURSOR.seq, [PAGE_FEED_EXAMPLES.pageLeaves]));
    await settle();
    expect(document.activeElement).toBe(field("url"));
    fill("title", "Spacing sheet");
    fill("url", "example.com/sheet");
    written = () =>
      Promise.resolve({
        result: "created",
        target: "M-400",
        on: "Billing",
        as_of: AS_OF,
        step: opOf(1051),
      });
    await submit();
    expect(writes()[0]).toMatchObject({
      action: "create",
      on: BILLING,
      source: { kind: "web", title: "Spacing sheet", url: "https://example.com/sheet" },
    });
    expect(writes()[0]).not.toHaveProperty("base");
    expect(part("add-source-form")).toBeNull();
    confirm(1051, writes()[0]?.["request_id"]);
    await settle();
    const added = said.at(-1);
    expect(added?.text).toEqual({ id: "known.added", values: { title: "Spacing sheet" } });
    act(() => {
      added?.action?.run();
    });
    await settle();
    expect(undos()).toEqual([commit(1051)]);
  });

  test("Add source is the newest step: Ctrl+Z takes it back, and the next one the removal before it", async () => {
    nodeRead = () => ({
      ...nodeExample,
      sources: [{ ref: "M-402", kind: "doc", title: "Old sheet" }],
    });
    const edits = editsOf(live, api);
    await mount(
      withToasts(<NodeLibrary node={{ kind: "project", id: PROJECT }} />),
      "/",
      undefined,
      snapshot,
    );
    written = () =>
      Promise.resolve({ result: "trashed", target: "M-402", as_of: AS_OF, step: opOf(1046) });
    await click(named("Remove Old sheet"));
    confirm(1046, writes()[0]?.["request_id"]);
    await settle();
    await click(part("add-source"));
    fill("title", "Spacing sheet");
    fill("url", "example.com/sheet");
    written = () =>
      Promise.resolve({
        result: "created",
        target: "M-400",
        on: "Lumen",
        as_of: AS_OF,
        step: opOf(1047),
      });
    await submit();
    confirm(1047, writes()[1]?.["request_id"]);
    await settle();
    await act(() => edits.undo());
    confirm(1048, undos()[0]?.["request_id"]);
    await settle();
    await act(() => edits.undo());
    await settle();
    expect(undos()).toEqual([commit(1047), commit(1046)]);
  });

  test("a source whose key the space holds is linked here, named by its own title, and its Undo is the tab's own; a refused key keeps what was typed", async () => {
    const said: { text: unknown; action?: { run: () => void } | undefined }[] = [];
    editsOf(live, api).onToast((toast) => {
      if (toast !== undefined) said.push(toast);
    });
    await mount(
      withToasts(<NodeLibrary node={{ kind: "project", id: BILLING }} />),
      "/",
      undefined,
      snapshot,
    );
    await click(part("add-source"));
    fill("title", "Quote");
    fill("key", "not a key");
    written = () =>
      Promise.reject(
        Object.assign(new Error("A source key is <namespace>:<id> of at most 512"), {
          code: "invalid_input",
        }),
      );
    await submit();
    expect(document.querySelector<HTMLInputElement>('input[name="key"]')?.value).toBe("not a key");
    expect(toasts.map((toast) => toast.text)).toEqual([
      "Quote was not added. A source key is <namespace>:<id> of at most 512",
    ]);

    fill("key", "mail:quote-1");
    nodeRead = (input) =>
      input["target"] === "M-401"
        ? {
            view: "source",
            ref: "M-401",
            kind: "email",
            title: "Quote from the fitter",
            owner: { kind: "project", id: PROJECT, title: "Lumen Health", read: PROJECT },
          }
        : nodeExample;
    written = () =>
      Promise.resolve({
        result: "linked",
        target: "M-401",
        on: "Lumen Health",
        as_of: AS_OF,
        step: opOf(1046),
      });
    await submit();
    expect(writes()[1]).toMatchObject({
      action: "create",
      source: { kind: "doc", title: "Quote", key: "mail:quote-1" },
    });
    confirm(1046, writes()[1]?.["request_id"]);
    await settle();
    // The space's source by the title it has, not the one just typed.
    const linked = said.at(-1);
    expect(linked?.text).toEqual({
      id: "known.linkedExisting",
      values: { title: "Quote from the fitter" },
    });
    act(() => {
      linked?.action?.run();
    });
    await settle();
    expect(undos()).toEqual([commit(1046)]);
  });

  test("a keyed source whose task is in the Trash comes to this project, a step whose Undo is the tab's own", async () => {
    const said: { text: unknown; action?: { run: () => void } | undefined }[] = [];
    const edits = editsOf(live, api);
    edits.onToast((toast) => {
      if (toast !== undefined) said.push(toast);
    });
    await mount(
      withToasts(<NodeLibrary node={{ kind: "project", id: BILLING }} />),
      "/",
      undefined,
      snapshot,
    );
    await click(part("add-source"));
    fill("title", "Quote");
    fill("key", "mail:quote-1");
    nodeRead = (input) =>
      input["target"] === "M-401"
        ? {
            view: "source",
            ref: "M-401",
            kind: "email",
            title: "Quote from the fitter",
            owner: { kind: "project", id: BILLING, title: "Billing", read: BILLING },
          }
        : nodeExample;
    written = () =>
      Promise.resolve({
        result: "linked",
        target: "M-401",
        on: "Billing",
        as_of: AS_OF,
        step: opOf(1046),
      });
    await submit();
    confirm(1046, writes()[0]?.["request_id"]);
    await settle();
    expect(said.at(-1)?.text).toEqual({
      id: "known.linkedExisting",
      values: { title: "Quote from the fitter" },
    });
    act(() => {
      said.at(-1)?.action?.run();
    });
    await settle();
    expect(undos()).toEqual([commit(1046)]);
  });

  test("a source's bin removes it as a step of Undo, whose toast's Undo is the tab's own; a refusal says how many hold it", async () => {
    nodeRead = () => ({
      ...nodeExample,
      sources: [{ ref: "M-402", kind: "doc", title: "Old sheet" }],
    });
    const said: { text: unknown; action?: { run: () => void } | undefined }[] = [];
    editsOf(live, api).onToast((toast) => {
      if (toast !== undefined) said.push(toast);
    });
    await mount(
      withToasts(<NodeLibrary node={{ kind: "project", id: PROJECT }} />),
      "/",
      undefined,
      snapshot,
    );
    written = () =>
      Promise.reject(
        Object.assign(new Error("1 other place holds this source: take it off there first"), {
          code: "conflict",
        }),
      );
    await click(named("Remove Old sheet"));
    expect(toasts.map((toast) => toast.text)).toEqual([
      "Old sheet was not removed. 1 other place holds this source: take it off there first",
    ]);

    written = () =>
      Promise.resolve({ result: "trashed", target: "M-402", as_of: AS_OF, step: opOf(12) });
    await click(named("Remove Old sheet"));
    const sent = writes()[1];
    // Removed from where the person saw it: the service removes it only while it lies there.
    expect(sent).toMatchObject({ action: "trash", target: "M-402", on: PROJECT });
    expect(typeof sent?.["base"]).toBe("string");
    feed(
      batchOf(CURSOR.seq, [
        {
          seq: CURSOR.seq + 1,
          op_id: opOf(12),
          request_id: sent?.["request_id"],
          actor: { kind: "human", label: "user" },
          kind: "ops",
          entities: [
            { type: "source", id: "s_1", row: null, changed: ["deleted"], created: false },
          ],
        },
      ]),
    );
    await settle();
    const removed = said.at(-1);
    expect(removed?.text).toEqual({ id: "known.removed", values: { title: "Old sheet" } });
    act(() => {
      removed?.action?.run();
    });
    await settle();
    expect(calls.filter(([name]) => name === "history.undo").map(([, input]) => input)).toEqual([
      expect.objectContaining({ commit: opOf(12) }),
    ]);
  });
});

describe("[A5.pages.web.build] Build this project's library", () => {
  test("on a project with no pages: a task there with the person's note for agents, then the task expanded in the project's list", async () => {
    const router = await mount(<NodeLibrary node={{ kind: "project", id: BILLING }} />);
    await click(part("build-library"));
    expect(calls.find(([name]) => name === "task.add")?.[1]).toMatchObject({
      // The project by its ID: its name can be another's at another depth.
      tasks: [{ title: "Build this project's library", under: BILLING }],
    });
    const note = calls.find(([name]) => name === "entry.add")?.[1];
    expect(note).toMatchObject({ task: "M-231", kind: "note", for_agents: true });
    expect(String(note?.["text"])).toContain("keeping-the-library");
    expect(router.state.location.pathname).toBe(`/s/${SPACE_ID}/project/${BILLING}`);
    expect(router.state.location.search).toEqual({ task: "M-231" });
  });

  test("a note that fails after the task was made is tried again on that task, never with a second task", async () => {
    let first = true;
    const answer = noted;
    noted = () => {
      if (!first) return answer();
      first = false;
      return Promise.reject(Object.assign(new Error("Not now."), { code: "internal" }));
    };
    const router = await mount(<NodeLibrary node={{ kind: "project", id: BILLING }} />);
    await click(part("build-library"));
    expect(part("build-library")?.textContent).toBe("Add the note for agents to M-231");
    expect(router.state.location.pathname).not.toContain(BILLING);
    await click(part("build-library"));
    expect(calls.filter(([name]) => name === "task.add")).toHaveLength(1);
    expect(
      calls.filter(([name]) => name === "entry.add").map(([, input]) => input["task"]),
    ).toEqual(["M-231", "M-231"]);
    expect(router.state.location.search).toEqual({ task: "M-231" });
  });

  test("a project with pages has no such button", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    expect(part("build-library")).toBeNull();
  });
});

describe("[A5.pages.web.tidy] Tidy this project's library", () => {
  test("on a project with pages: one task there whose note for agents says what tidying is, then the task expanded in the project's list", async () => {
    const router = await mount(<NodeLibrary node={{ kind: "project", id: PROJECT }} />);
    await click(part("tidy-library"));
    const added = calls.filter(([name]) => name === "task.add");
    expect(added).toHaveLength(1);
    expect(added[0]?.[1]).toMatchObject({
      tasks: [{ title: "Tidy this project's library", under: PROJECT }],
    });
    const note = calls.find(([name]) => name === "entry.add")?.[1];
    expect(note).toMatchObject({ task: "M-231", kind: "note", for_agents: true });
    expect(String(note?.["text"])).toMatch(/Merge pages that cover one subject/u);
    expect(router.state.location.pathname).toBe(`/s/${SPACE_ID}/project/${PROJECT}`);
    expect(router.state.location.search).toEqual({ task: "M-231" });
  });

  test("a project without pages offers Build, not Tidy", async () => {
    await mount(<NodeLibrary node={{ kind: "project", id: BILLING }} />);
    expect(part("tidy-library")).toBeNull();
    expect(part("build-library")).not.toBeNull();
  });
});

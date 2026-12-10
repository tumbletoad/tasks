// @vitest-environment happy-dom
//
// The side menu and a project's screen on a made-up tree four levels deep, with the real live
// store, rendered by React into a DOM (happy-dom) under a router: what nests and counts, what folds
// and stays folded, the breadcrumbs, the status line and the grouped list. Fixture text only.
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useRouterState,
} from "@tanstack/react-router";
import { areaNode, nodesOf, projectNode } from "@ttasks/client/test/nodes";
import type { SnapshotMessage, TaskRow } from "@ttasks/client/store";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Unserved, type Api } from "../api.ts";
import { Session } from "../context.ts";
import { Tasks } from "../task/Tasks.tsx";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import { FakeFrames } from "../../test/fake-frames.ts";
import { ProjectScreen } from "./ProjectScreen.tsx";
import { Sidebar } from "./Sidebar.tsx";

// The space switcher reads the machine's spaces, which this test has none of.
vi.mock("./SpaceSwitcher.tsx", () => ({ SpaceSwitcher: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };
const CURSOR = { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 };

// Client work › Lumen Health › Portal › Login page, and Internal beside Client work. Billing
// under Lumen Health and Ideas with its Garden plan hold nothing open.
const WORK = "a_work";
const LUMEN = "n_lumen";
const PORTAL = "n_portal";
const LOGIN = "n_login";
const INTERNAL = "a_internal";
const IDEAS = "a_ideas";
const nodes = nodesOf(
  SPACE.id,
  areaNode({ id: WORK, title: "Client work", position: "a" }, SPACE.id),
  areaNode({ id: INTERNAL, title: "Internal", position: "b" }, SPACE.id),
  areaNode({ id: IDEAS, title: "Ideas", position: "c" }, SPACE.id),
  projectNode(WORK, { id: LUMEN, title: "Lumen Health", position: "a" }),
  projectNode(LUMEN, { id: PORTAL, title: "Portal", position: "a" }),
  projectNode(LUMEN, { id: "n_billing", title: "Billing", position: "b" }),
  projectNode(PORTAL, { id: LOGIN, title: "Login page", position: "a" }),
  projectNode(IDEAS, { id: "n_garden", title: "Garden plan", position: "a" }),
);

let n = 0;
function task(title: string, parent: string, fields: Partial<TaskRow> = {}): TaskRow {
  n += 1;
  return {
    id: `t_${String(n).padStart(5, "0")}`,
    ref: `M-${String(n)}`,
    title,
    status: "open",
    inbox: false,
    lifecycle: "active",
    parent,
    position: `p${String(n).padStart(5, "0")}`,
    created_at: Date.UTC(2026, 10, 1),
    version: 1,
    ...fields,
  };
}

// Due days far ahead, so the line reads the same on any day the test runs.
const tasks = [
  task("Fix appointment time zones", LUMEN, { effort: "M", due_date: "2099-12-03" }),
  task("Store the clinic's zone ID", LUMEN, { effort: "S", status: "blocked" }),
  task("Monthly report", LUMEN),
  task("Portal plan", PORTAL, { effort: "XS" }),
  task("Login page copy", LOGIN, { due_date: "2099-12-09" }),
  task("Team offsite", INTERNAL),
];

const snapshot: SnapshotMessage = {
  type: "snapshot",
  space: SPACE,
  cursor: CURSOR,
  tasks,
  nodes,
  instances: [],
};

let container: HTMLDivElement;
let root: Root;
let live: Live;
let api: Api;
/** What organize was asked for: the page's writes go no further. */
let manage: ReturnType<typeof vi.fn>;
/** Archived is open in the side menu. */
let shelf = false;

beforeEach(() => {
  localStorage.clear();
  const never = () => new Promise(() => undefined);
  manage = vi.fn(never);
  shelf = false;
  api = {
    client: {
      task: { trash: never, get: never },
      page: { read: never },
      group: { manage },
    },
    projectFolder: never,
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
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    live.store.push(snapshot);
    live.store.flush();
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  live.stop();
});

/** The side menu beside a project's screen, at `at`, as the page's routes lay them out. */
async function mount(at: string) {
  const rootRoute = createRootRoute({
    component: function Page() {
      const task = useRouterState({
        select: (s) => (s.location.search as { task?: string }).task,
      });
      return (
        <I18n>
          <Session.Provider value={{ api, live }}>
            <Tasks task={task}>
              <Outlet />
            </Tasks>
          </Session.Provider>
        </I18n>
      );
    },
  });
  const screen = (tab: "tasks" | "library") =>
    function Screen({ project }: { readonly project: string }) {
      return (
        <>
          <nav aria-label="menu">
            <Sidebar space={SPACE.id} shelfOpen={shelf} onShelf={() => undefined} />
          </nav>
          <main>
            <ProjectScreen key={project} project={project} tab={tab} />
          </main>
        </>
      );
    };
  const Screen = screen("tasks");
  const Library = screen("library");
  const projectRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/s/$space/project/$project",
    validateSearch: (search: Record<string, unknown>): { task?: string } =>
      typeof search["task"] === "string" ? { task: search["task"] } : {},
    component: function Route() {
      return <Screen project={projectRoute.useParams().project} />;
    },
  });
  const libraryRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/s/$space/project/$project/library",
    component: function Route() {
      return <Library project={libraryRoute.useParams().project} />;
    },
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([projectRoute, libraryRoute]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  await act(async () => {
    await router.load();
    root.render(<RouterProvider router={router} />);
  });
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
  return router;
}

const at = (project: string, tab = "") => `/s/${SPACE.id}/project/${project}${tab}`;
const menu = () => document.querySelector<HTMLElement>('nav[aria-label="menu"]');
const main = () => document.querySelector<HTMLElement>("main");
/** The side menu's projects as a person meets them: each line's name, and its depth. */
const lines = () =>
  [...(menu()?.querySelectorAll<HTMLElement>("li[data-node]") ?? [])].map((li) => [
    li.querySelector("a")?.getAttribute("aria-label"),
    Number(li.dataset["depth"]),
  ]);
const foldOf = (name: string) =>
  menu()?.querySelector<HTMLButtonElement>(`button[aria-label$=" ${name}"][data-part="fold"]`);
const click = async (element: Element | null | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => {
    (element as HTMLElement).click();
    await Promise.resolve();
  });
};
const part = (name: string) => main()?.querySelector<HTMLElement>(`[data-part="${name}"]`);

/** A right click on `target`. */
const rightClick = (target: Element | null | undefined) => {
  act(() => {
    target?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }),
    );
  });
};
/** The open menu's entries, top to bottom; a line between groups as `-`. */
const entries = () =>
  [
    ...document.querySelectorAll(
      '[data-context-menu] [role="menu"] :is([role^="menuitem"], [role="separator"])',
    ),
  ].map((entry) => entry.textContent || "-");
const linkOf = (name: string) => menu()?.querySelector<HTMLElement>(`a[aria-label^="${name}, "]`);
const header = (part: "projects-new" | "projects-fold") =>
  menu()?.querySelector<HTMLButtonElement>(`[data-part="${part}"]`);

/** Names a new project in the open window and adds it: what organize is asked to make. */
async function addNamed(name: string): Promise<unknown> {
  const field = document.querySelector<HTMLInputElement>('[data-part="new-project-name"]');
  expect(field).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, name);
    field?.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
  });
  await act(async () => {
    field?.form?.requestSubmit();
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
  return manage.mock.calls.at(-1)?.[0];
}

describe("[S2.nav.projects] the Projects header and a project's menu make projects where the person points", () => {
  test("the header folds every project away and keeps it; each opens again as it was, and folded it is the way back", async () => {
    await mount(at(LOGIN));
    await click(foldOf("Client work"));
    const fold = header("projects-fold");
    expect(fold?.getAttribute("aria-label")).toBe("Fold Projects");
    await click(fold);
    expect(lines()).toEqual([]);
    expect(header("projects-fold")?.getAttribute("aria-expanded")).toBe("false");
    // The project on screen is in there: the header is the way back to it.
    expect(
      menu()?.querySelector<HTMLElement>('[data-part="projects-header"]')?.dataset["within"],
    ).toBe("true");

    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    await mount(at(INTERNAL));
    expect(lines()).toEqual([]);
    await click(header("projects-fold"));
    expect(lines()).toEqual([
      ["Client work, 5 tasks", 1],
      ["Internal, 1 task", 1],
      ["Ideas, no tasks", 1],
      ["Garden plan, no tasks", 2],
    ]);
    // This tab's folds outlive the test.
    await click(foldOf("Client work"));
  });

  test("the header's + makes a project at the end of the top level", async () => {
    await mount(at(INTERNAL));
    await click(header("projects-new"));
    expect(await addNamed("Errands")).toMatchObject({ action: "create", path: "Errands" });
    expect(manage.mock.calls.at(-1)?.[0]).not.toHaveProperty("before");
  });

  test("a project's menu, without a side panel, adds one just above or below it, at the top and deeper", async () => {
    await mount(at(INTERNAL));
    rightClick(linkOf("Internal"));
    expect(entries()).toEqual(["Add project above", "Add project below", "-", "Open"]);
    await act(async () => {
      document.querySelector<HTMLElement>('[data-part="menu-add-above"]')?.click();
      await Promise.resolve();
    });
    expect(await addNamed("Errands")).toMatchObject({ path: "Errands", before: INTERNAL });
  });

  test("below a project deeper down, it goes just above the next one there", async () => {
    await mount(at(INTERNAL));
    rightClick(linkOf("Portal"));
    await act(async () => {
      document.querySelector<HTMLElement>('[data-part="menu-add-below"]')?.click();
      await Promise.resolve();
    });
    // Below Portal is just above Billing, in Lumen Health.
    expect(await addNamed("Intake")).toMatchObject({
      path: `${LUMEN}/Intake`,
      before: "n_billing",
    });
  });

  test("an archived project, and a project inside it, offers no place for a new one", async () => {
    act(() => {
      live.store.push({
        ...snapshot,
        nodes: [
          ...nodes,
          areaNode(
            { id: "a_old", title: "Old clients", position: "d", state: "archived" },
            SPACE.id,
          ),
          projectNode("a_old", { id: "n_dusty", title: "Dusty", position: "a" }),
        ],
      });
      live.store.flush();
    });
    shelf = true;
    await mount(at(INTERNAL));
    for (const name of ["Old clients", "Dusty"]) {
      expect(linkOf(name), name).toBeTruthy();
      rightClick(linkOf(name));
      // Without a side panel it has nothing of its own to offer: the browser's menu.
      expect(entries(), name).toEqual([]);
    }
    rightClick(linkOf("Internal"));
    expect(entries()).toContain("Add project above");
  });

  test("below the last project it goes last; the keys open the same menu", async () => {
    await mount(at(INTERNAL));
    const ideas = linkOf("Ideas");
    act(() => {
      ideas?.focus();
      ideas?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(entries()).toEqual(["Add project above", "Add project below", "-", "Open"]);
    await act(async () => {
      document.querySelector<HTMLElement>('[data-part="menu-add-below"]')?.click();
      await Promise.resolve();
    });
    const sent = await addNamed("Someday");
    expect(sent).toMatchObject({ path: "Someday" });
    expect(sent).not.toHaveProperty("before");
  });
});

describe("[S2.nav.screen] the side menu and a project's screen, four levels deep", () => {
  test("the menu nests every level with its count; the third level starts folded and the person's folds stay", async () => {
    await mount(at(INTERNAL));
    expect(lines()).toEqual([
      ["Client work, 5 tasks", 1],
      ["Lumen Health, 5 tasks", 2],
      ["Portal, 2 tasks", 3],
      ["Billing, no tasks", 3],
      ["Internal, 1 task", 1],
      ["Ideas, no tasks", 1],
      ["Garden plan, no tasks", 2],
    ]);
    expect(foldOf("Portal")?.getAttribute("aria-expanded")).toBe("false");

    await click(foldOf("Portal"));
    expect(lines()).toContainEqual(["Login page, 1 task", 4]);

    // Folded, a project keeps its count.
    await click(foldOf("Client work"));
    expect(lines()).toEqual([
      ["Client work, 5 tasks", 1],
      ["Internal, 1 task", 1],
      ["Ideas, no tasks", 1],
      ["Garden plan, no tasks", 2],
    ]);

    // Back after a reload as the person left them.
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    await mount(at(INTERNAL));
    expect(lines()).toHaveLength(4);
    await click(foldOf("Client work"));
    expect(lines()).toContainEqual(["Login page, 1 task", 4]);
  });

  test("a folded project that holds the one on screen is the way back to it", async () => {
    await mount(at(LOGIN));
    await click(foldOf("Client work"));
    const work = menu()?.querySelector<HTMLElement>(`li[data-node="${WORK}"] a`);
    expect(work?.dataset["within"]).toBe("true");
  });

  test("a project's screen: its crumbs, its status line, its tabs, its own tasks, then each project below as a group that folds", async () => {
    const router = await mount(at(LUMEN));
    const crumbs = [...(part("crumbs")?.querySelectorAll("li") ?? [])].map((li) => li.textContent);
    expect(crumbs).toEqual(["Client work", "Lumen Health"]);
    expect(part("project-status")?.textContent).toBe(
      "5 open · 1 blocked · about 5 h · 2 not sized · next due Thu 3 Dec 2099",
    );
    // The status line counts the open tasks: the Tasks tab does not say it again.
    expect(part("node-tabs")?.textContent).toBe("TasksLibraryNotes");

    const rows = () =>
      [...(main()?.querySelectorAll<HTMLElement>('[data-part="title"]') ?? [])].map(
        (title) => title.textContent,
      );
    expect(rows()).toEqual([
      "Fix appointment time zones",
      "Monthly report",
      "Store the clinic's zone ID",
      "Portal plan",
      "Login page copy",
    ]);
    const heading = main()?.querySelector<HTMLElement>('h2[data-kind="project"]');
    expect(heading?.querySelector("a")?.textContent).toBe("Portal");
    expect(heading?.querySelector('[data-part="group-status"]')?.textContent).toBe(
      "2 open · next due Wed 9 Dec 2099",
    );
    expect(main()?.querySelector("h3")?.textContent).toBe("Login page");

    await click(heading?.querySelector('[data-part="group-fold"]'));
    expect(rows()).toEqual([
      "Fix appointment time zones",
      "Monthly report",
      "Store the clinic's zone ID",
    ]);
    expect(main()?.querySelector('h2[data-kind="project"]')).not.toBeNull();

    // A crumb opens its project.
    await click(part("crumbs")?.querySelector("a"));
    expect(router.state.location.pathname).toBe(at(WORK));
    expect(part("project-status")?.textContent).toContain("5 open");
  });

  test("four levels deep: the crumbs name every level, and the narrow width keeps the last two after …", async () => {
    await mount(at(LOGIN));
    const items = [...(part("crumbs")?.querySelectorAll("li") ?? [])];
    expect(items.map((li) => li.textContent)).toEqual([
      "Client work",
      "Lumen Health",
      "…",
      "Portal",
      "Login page",
    ]);
    // What the narrow width hides: the levels above the last two; "…" shows only there.
    const far = items.filter((li) => li.className.includes("far"));
    expect(far.map((li) => li.textContent)).toEqual(["Client work", "Lumen Health"]);
    expect(items[2]?.getAttribute("aria-hidden")).toBe("true");
    expect(part("project-status")?.textContent).toBe(
      "1 open · 1 not sized · next due Wed 9 Dec 2099",
    );
  });

  test("the Library is a tab of the same screen, at the project's address", async () => {
    const router = await mount(at(PORTAL, "/library"));
    const [tasksTab, libraryTab] = [...(part("node-tabs")?.querySelectorAll("a") ?? [])];
    expect(libraryTab?.getAttribute("aria-current")).toBe("page");
    expect(tasksTab?.getAttribute("aria-current")).toBeNull();
    expect(main()?.querySelector('[data-part="library"]')).not.toBeNull();
    // A crumb opens the project above on the same tab.
    await click(part("crumbs")?.querySelectorAll("a")[1]);
    expect(router.state.location.pathname).toBe(at(LUMEN, "/library"));
  });

  test("every live project below is a heading that opens it, also one with nothing open, and also when the project above holds nothing", async () => {
    await mount(at(LUMEN));
    const headings = () => [
      ...(main()?.querySelectorAll<HTMLElement>('h2[data-kind="project"]') ?? []),
    ];
    expect(headings().map((h) => h.querySelector("a")?.textContent)).toEqual(["Portal", "Billing"]);
    const billing = headings()[1];
    expect(billing?.querySelector('[data-part="group-status"]')).toBeNull();
    expect(billing?.querySelector('[data-part="group-fold"]')).toBeNull();

    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    await mount(at(IDEAS));
    expect(headings().map((h) => h.querySelector("a")?.textContent)).toEqual(["Garden plan"]);
    expect(main()?.textContent).not.toContain("No open tasks");
  });

  test("a heading counts the live open tasks: a task finished while its window is open leaves the count, and the window stays", async () => {
    const login = tasks[4];
    expect(login?.title).toBe("Login page copy");
    await mount(`${at(LUMEN)}?task=${login?.ref ?? ""}`);
    const portal = () => main()?.querySelector<HTMLElement>('h2[data-kind="project"]');
    const card = () =>
      document.querySelector<HTMLElement>(
        `[data-part="window-dialog"][data-ref="${login?.ref ?? ""}"]`,
      );
    expect(card()).not.toBeNull();
    expect(portal()?.querySelector('[data-part="group-status"]')?.textContent).toBe(
      "2 open · next due Wed 9 Dec 2099",
    );

    // An agent finishes it.
    act(() => {
      live.store.push({
        type: "batch",
        space_id: SPACE.id,
        epoch: CURSOR.epoch,
        incarnation: CURSOR.incarnation,
        from: CURSOR.seq,
        through: CURSOR.seq + 1,
        events: [
          {
            seq: CURSOR.seq + 1,
            request_id: "r-finish",
            actor: { kind: "agent", label: "Codex" },
            kind: "task.finish",
            entities: [
              {
                type: "task",
                id: login?.id ?? "",
                row: { ...login, lifecycle: "completed", version: 2 },
                changed: ["lifecycle"],
                created: false,
              },
            ],
          },
        ],
      } as unknown as SnapshotMessage);
      live.store.flush();
    });
    expect(part("project-status")?.textContent).toContain("4 open");
    expect(portal()?.querySelector('[data-part="group-status"]')?.textContent).toBe("1 open");
    expect(card()).not.toBeNull();
  });

  test("a project's screen offers Archive beside Move to…, and under its tasks the way to what was completed in it", async () => {
    const manage = vi.fn<(input: Record<string, unknown>) => Promise<never>>(
      () => new Promise(() => undefined),
    );
    (api.client as unknown as { group: { manage: typeof manage } }).group = { manage };
    act(() => {
      live.store.push({ ...snapshot, space: SPACE });
      live.store.flush();
    });
    await mount(at(PORTAL));
    const done = main()?.querySelector<HTMLAnchorElement>('[data-part="project-completed"]');
    expect(done?.textContent).toBe("Completed in this project");
    const href = new URL(done?.getAttribute("href") ?? "", "http://page");
    expect(href.pathname).toBe(`/s/${SPACE.id}/search`);
    expect(href.searchParams.get("q")).toBe(
      'project:"Client work/Lumen Health/Portal" is:completed',
    );

    // Archive is an icon, named for a screen reader and by its hover text.
    const archive = main()?.querySelector<HTMLElement>('[data-part="archive-project"]');
    expect(archive?.getAttribute("aria-label")).toBe("Archive Portal");
    expect(archive?.getAttribute("data-tip")).toBe("Archive this project");
    await click(archive);
    expect(manage).toHaveBeenCalledWith(
      expect.objectContaining({ action: "archive", path: PORTAL }),
    );

    // Archived, the screen offers the way back in Archive's place, and still the completed ones.
    act(() => {
      live.store.push({
        ...snapshot,
        space: SPACE,
        nodes: nodes.map((node) => (node.id === PORTAL ? { ...node, state: "archived" } : node)),
      });
      live.store.flush();
    });
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(main()?.querySelector('[data-part="archive-project"]')).toBeNull();
    expect(main()?.querySelector('[data-part="archived-line"]')?.textContent).toContain(
      "Unarchive",
    );
    expect(main()?.querySelector('[data-part="project-completed"]')).not.toBeNull();
  });
});

describe("[A4.3.11.models.node] Run on a project names and starts the choice the service last took", () => {
  test("a model picked in Run's menu is what Run names and starts next", async () => {
    const asked: unknown[] = [];
    Object.assign(api, {
      startRun: (_on: string, agent: unknown) => {
        asked.push(agent);
        return Promise.resolve({ id: `ru_${String(asked.length)}`, instance: "claude" });
      },
    });
    const models = [
      { id: "model-small", name: "Model Small" },
      { id: "model-large", name: "Model Large" },
    ];
    const claude = {
      key: "claude",
      app: "Claude Code",
      label: "Claude Code",
      target: "claude-cli",
      route: "terminal",
      runs: true as const,
      models,
    };
    act(() => {
      live.store.push({ ...snapshot, cursor: { ...CURSOR, seq: 11 }, instances: [claude] });
      live.store.flush();
    });
    await mount(at(LUMEN));
    expect(part("node-run")?.getAttribute("aria-label")).toContain("Claude Code");
    const press = (target: Element | null | undefined, key: string) => {
      act(() => {
        target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        target?.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
      });
    };
    act(() => {
      part("run-other")?.focus();
    });
    press(part("run-other"), "ArrowDown");
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    const agent = document.querySelector<HTMLElement>('[role="menuitem"][aria-haspopup]');
    act(() => {
      agent?.focus();
    });
    press(agent, "ArrowRight");
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    const large = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (item) => item.textContent === "Model Large",
    );
    await click(large);
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(asked).toEqual([
      { instance: "claude", model: "model-large", permission: "full-access" },
    ]);
    expect(part("node-run")?.getAttribute("aria-label")).toContain("Claude Code · Model Large");
    await click(part("node-run"));
    await act(async () => {
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    expect(asked.at(-1)).toEqual({
      instance: "claude",
      model: "model-large",
      permission: "full-access",
    });
  });
});

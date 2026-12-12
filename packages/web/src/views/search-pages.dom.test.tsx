// @vitest-environment happy-dom
//
// A search of words finds pages too, after the tasks: a page request that fails is a failed search,
// never "Nothing matches", and Try again asks for the pages again. On a tree space it finds
// projects and routines, above the tasks, and sources, after the pages. Fixture data only.
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, type ReactElement } from "react";
import { areaNode, nodesOf } from "@ttasks/client/test/nodes";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Unserved, type Api } from "../api.ts";
import { Session } from "../context.ts";
import { Tasks } from "../task/Tasks.tsx";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import type { SnapshotMessage } from "@ttasks/client/store";
import { FakeFrames } from "../../test/fake-frames.ts";
import { SearchPage } from "./Search.tsx";
import { withWord } from "./search.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = { id: "sp_0123456789abcdefghjkmnpqrs", name: "Mira", ref_prefix: "M" };
const CURSOR = { epoch: 1, incarnation: "ai_0123456789abcdefghjkmnpq", seq: 10 };

const PAGE = {
  kind: "page",
  ref: "M-25",
  title: "Finish samples",
  brief: "The three finishes compared under the window",
  on: "Kitchen",
  by: "user",
  at: "2026-11-20T10:00:00Z",
};

let container: HTMLDivElement;
let root: Root;
const KITCHEN = "pj_0123456789abcdefghjkmnpqrs";

const ROUTINE = {
  id: "t_0123456789abcdefghjkmnpqrs",
  ref: "M-30",
  kind: "routine",
  title: "Finish the samples rota",
  parent: KITCHEN,
  position: "a",
  priority: 4,
  lifecycle: "active",
  rule: "FREQ=WEEKLY;BYDAY=FR",
  start: "2026-11-01",
  tz: "Europe/Amsterdam",
  due_date: "2099-12-04",
  paused: false,
  by: "user",
  entries: 0,
  version: 1,
};

const found = (ref: string) => ({
  ref,
  title: "Finish the samples rota",
  repeat: "Every Friday",
  state: "active",
  next: "2099-12-04",
});

const SOURCES = [
  {
    ref: "M-40",
    kind: "doc",
    title: "Finish samples sheet",
    url: "https://example.com/finish.pdf",
    on: "Kitchen",
    owner_id: KITCHEN,
  },
  { ref: "M-41", kind: "web", title: "Finish samples receipt", on: "Kitchen", owner_id: KITCHEN },
  // On a task that was made to repeat: its card is the routine's.
  {
    ref: "M-42",
    kind: "web",
    title: "Finish samples rota notes",
    on: "Finish the samples rota",
    owner_id: ROUTINE.id,
  },
];

let live: Live;
/** The search in its router, drawn by `show`. */
let app: ReactElement;
/** The library's search fails while this holds. */
let pagesFail: boolean;
/** What a tree space adds to the answers: the routines and the sources a search names. */
let tree: boolean;
/** Nothing is found, and the space holds words close to one of the search's. */
let slip: boolean;
/** The state of the router's current location: the search's query. */
let shownState: () => unknown;

beforeEach(() => {
  pagesFail = true;
  tree = false;
  slip = false;
  const api = {
    client: {
      task: {
        search: (input: { scope?: string }) => {
          if (input.scope === "library" && pagesFail) {
            return Promise.reject(Object.assign(new Error("Not now."), { code: "internal" }));
          }
          return Promise.resolve({
            as_of: "1.10.01234567",
            scope: input.scope,
            parsed: "finish samples",
            // The library holds four entries with the words; the page asked for fewer.
            total: input.scope === "library" && tree ? 4 : 0,
            first: 0,
            rows: input.scope === "library" && !slip ? [PAGE] : [],
            ...(slip && input.scope === "active"
              ? { close: [{ written: "samples", words: ["sampler", "simples"] }] }
              : {}),
            // A routine gone from the live store since is not drawn.
            ...(tree && input.scope === "active"
              ? {
                  routines: [found("M-30"), found("M-31")],
                  projects: [{ id: KITCHEN, title: "Kitchen", path: "Kitchen", notes: true }],
                }
              : {}),
            ...(tree && input.scope === "library" ? { sources: SOURCES, sources_more: 3 } : {}),
          });
        },
        get: () => new Promise(() => undefined),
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
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <I18n>
          <Session.Provider value={{ api, live }}>
            <Tasks>
              <SearchPage q="finish samples" />
            </Tasks>
          </Session.Provider>
        </I18n>
      ),
    }),
    history: createMemoryHistory({ initialEntries: [`/s/${SPACE.id}/search`] }),
  });
  shownState = () => router.state.location.state;
  app = <RouterProvider router={router} />;
});

/** Draws the search once the test has set what the service answers. */
function show(): void {
  act(() => {
    live.store.push({
      type: "snapshot",
      space: SPACE,
      cursor: CURSOR,
      tasks: [],
      nodes: nodesOf(
        SPACE.id,
        areaNode({ id: KITCHEN, title: "Kitchen", position: "a" }, SPACE.id),
      ),
      routines: [ROUTINE],
      instances: [],
    } as unknown as SnapshotMessage);
    live.store.flush();
    root.render(app);
  });
}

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
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

describe("[A5.3.13.web.search] the pages a search of words finds", () => {
  test("a page request that fails says the search could not be read, and Try again finds the page", async () => {
    show();
    await settle();
    expect(container.textContent).toContain("The search could not be read.");
    expect(container.textContent).not.toContain("Nothing matches.");

    pagesFail = false;
    const again = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Try again",
    );
    act(() => {
      again?.click();
    });
    await settle();
    const row = container.querySelector('[data-part="found-pages"] [data-part="page-row"]');
    expect(row?.textContent).toContain("Finish samples");
    expect(row?.textContent).toContain("Kitchen");
    expect(container.textContent).not.toContain("The search could not be read.");
  });

  test("on a tree space, a project whose notes hold the words opens its Notes; a routine shows above the tasks with no check-off and links to its window over the search; sources follow the pages, each opening its address or its Library, with how many more match; the status line counts them", async () => {
    pagesFail = false;
    tree = true;
    show();
    await settle();
    expect(container.querySelector('p[role="status"]')?.textContent).toBe(
      "1 project, 1 routine, 0 to do, 0 completed, 1 of 4 pages, 3 of 6 sources",
    );
    expect(container.querySelector('[data-part="found-sources"]')?.textContent).toContain(
      "3 more: add a word to narrow the search.",
    );
    const routines = container.querySelectorAll(
      '[data-part="found-routines"] [data-part="routine"]',
    );
    expect(routines).toHaveLength(1);
    const routine = routines[0];
    expect(routine?.querySelector('[data-part="routine-check"]')).toBeNull();
    expect(routine?.querySelector('[data-part="routine-skip"]')).toBeNull();
    expect(routine?.querySelector('[data-part="routine-open"]')?.getAttribute("href")).toBe(
      `/s/${SPACE.id}/search?routine=M-30`,
    );
    // Above the tasks' list and the pages, in the order a person reads them.
    const parts = [...container.querySelectorAll("[data-part^='found-']")].map((el) =>
      el.getAttribute("data-part"),
    );
    expect(parts).toEqual(["found-projects", "found-routines", "found-pages", "found-sources"]);
    const project = container.querySelector('[data-part="found-projects"] a');
    expect(project?.textContent).toContain("Kitchen");
    expect(project?.textContent).toContain("In its notes");
    expect(project?.getAttribute("href")).toBe(`/s/${SPACE.id}/project/${KITCHEN}/notes`);

    expect(container.querySelector('[data-part="found-pages"]')?.textContent).toContain(
      "3 more: add a word to narrow the search.",
    );
    const [sheet, receipt, notes] = container.querySelectorAll('[data-part="found-sources"] li');
    expect(sheet?.textContent).toContain("on Kitchen");
    const address = sheet?.querySelector("a");
    expect(address?.getAttribute("href")).toBe("https://example.com/finish.pdf");
    expect(address?.getAttribute("target")).toBe("_blank");
    expect(receipt?.querySelector('[data-part="source-holder"]')?.getAttribute("href")).toBe(
      `/s/${SPACE.id}/project/${KITCHEN}/library`,
    );
    expect(notes?.querySelector('[data-part="source-holder"]')?.getAttribute("href")).toBe(
      `/s/${SPACE.id}/routines?routine=M-30`,
    );
  });
});

describe("[A5.3.13.web.search-close] a search that finds nothing offers the close words", () => {
  test("each close word is a press that searches with it in place of the word written", async () => {
    pagesFail = false;
    slip = true;
    show();
    await settle();
    const line = container.querySelector('[data-part="close-words"]');
    expect(container.textContent).toContain("Nothing matches.");
    expect(line?.textContent).toBe("Close to “samples”:samplersimples");
    const press = [...(line?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "sampler",
    );
    act(() => {
      press?.click();
    });
    await settle();
    expect(shownState()).toMatchObject({ q: "finish sampler" });
  });

  test("the word written changes, never one inside a phrase, a filter or an excluded word", () => {
    expect(
      withWord('samples "samples" status:"samples" -samples OR samples', "samples", "sampler"),
    ).toBe('sampler "samples" status:"samples" -samples OR sampler');
  });
});

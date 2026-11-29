// @vitest-environment happy-dom
//
// A search of words finds pages too, after the tasks: a page request that fails is a failed search,
// never "Nothing matches", and Try again asks for the pages again. Fixture data only.
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { nodesOf } from "@ttasks/client/test/nodes";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Unserved, type Api } from "../api.ts";
import { Session } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import { Live } from "../live.ts";
import type { SnapshotMessage } from "@ttasks/client/store";
import { FakeFrames } from "../../test/fake-frames.ts";
import { SearchPage } from "./Search.tsx";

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
let live: Live;
/** The library's search fails while this holds. */
let pagesFail: boolean;

beforeEach(() => {
  pagesFail = true;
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
            total: 0,
            first: 0,
            rows: input.scope === "library" ? [PAGE] : [],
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
            <SearchPage q="finish samples" onExpand={() => undefined} />
          </Session.Provider>
        </I18n>
      ),
    }),
    history: createMemoryHistory({ initialEntries: [`/s/${SPACE.id}/search`] }),
  });
  act(() => {
    live.store.push({
      type: "snapshot",
      space: SPACE,
      cursor: CURSOR,
      tasks: [],
      nodes: nodesOf(SPACE.id),
      instances: [],
    } as unknown as SnapshotMessage);
    live.store.flush();
    root.render(<RouterProvider router={router} />);
  });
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
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

describe("[A5.3.13.web.search] the pages a search of words finds", () => {
  test("a page request that fails says the search could not be read, and Try again finds the page", async () => {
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
});

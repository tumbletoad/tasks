// @vitest-environment happy-dom
//
// A bare reference in a text, such as M-14, rendered by React into happy-dom with a fake service
// and a router: it links when the space holds what it names, with the title as the tip, and a
// click opens it in place; another system's key, a number the space never gave out, code, a
// link's own label and part of a longer word stay text. Only the space's own references are asked
// about, the texts drawn together in one question, and again when a text is drawn anew.
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
  type AnyRouter,
} from "@tanstack/react-router";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import type { Api } from "../api.ts";
import { Session, type SessionValue } from "../context.ts";
import { I18n } from "../i18n/intl.tsx";
import { Markdown } from "./markdown.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPACE = "sp_7c0hq2m4w9d8k1r6t3v5x0b2nf";
interface Held {
  readonly ref: string;
  readonly kind: "task" | "page" | "routine";
  readonly title: string;
}

const HELD: readonly Held[] = [
  { ref: "M-14", kind: "task", title: "Fix appointment time zones" },
  { ref: "M-9", kind: "page", title: "Glue times" },
];

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
});

/** The service: what the space holds, which a test may change, and every question it was asked. */
function fakeApi() {
  const asked: string[][] = [];
  const space = { held: HELD };
  const api = {
    client: {
      ref: {
        list: ({ refs }: { refs: string[] }) => {
          asked.push(refs);
          return Promise.resolve({ refs: space.held.filter((held) => refs.includes(held.ref)) });
        },
      },
    },
  };
  return { api: api as unknown as Api, asked, space };
}

async function draw(node: ReactNode, api: Api): Promise<{ shown: HTMLElement; router: AnyRouter }> {
  act(() => {
    root?.unmount();
  });
  host?.remove();
  const state = { nodes: new Map(), space: { ref_prefix: "M" } };
  const live = { spaceId: SPACE, subscribe: () => () => undefined, getState: () => state };
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <I18n>
          <Session.Provider value={{ api, live } as unknown as SessionValue}>
            {node}
          </Session.Provider>
        </I18n>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    await router.load();
    root?.render(<RouterProvider router={router} />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { shown: host, router };
}

describe("[A5.3.26.web.refs] a reference the space holds is a link to it", () => {
  test("it links with its title as the tip; anything else of that shape stays text", async () => {
    const { api, asked } = fakeApi();
    const { shown } = await draw(
      <>
        <Markdown
          text={
            "Same cause as M-14, see M-9 and PROJ-14, GPT-4 or ISO-8601; M-999 was never made.\n\n" +
            "Not `M-14`, not [the M-14 fix](https://example.com/M-14), not fooM-14 or M-14-2."
          }
        />
        <Markdown text="Follow-up in M-14." />
      </>,
      api,
    );
    const links = [...shown.querySelectorAll("a")].map((a) => ({
      text: a.textContent,
      href: a.getAttribute("href"),
      tip: a.dataset["tip"],
      description: a.getAttribute("aria-description"),
    }));
    expect(links).toEqual([
      {
        text: "M-14",
        href: `/s/${SPACE}/task/M-14`,
        tip: "Fix appointment time zones",
        description: "Fix appointment time zones",
      },
      { text: "M-9", href: `/s/${SPACE}/page/M-9`, tip: "Glue times", description: "Glue times" },
      {
        text: "the M-14 fix",
        href: "https://example.com/M-14",
        tip: "https://example.com/M-14",
        description: null,
      },
      {
        text: "M-14",
        href: `/s/${SPACE}/task/M-14`,
        tip: "Fix appointment time zones",
        description: "Fix appointment time zones",
      },
    ]);
    expect(shown.querySelector("code")?.textContent).toBe("M-14");
    expect(shown.textContent).toContain("PROJ-14, GPT-4 or ISO-8601; M-999 was never made.");
    // Only the space's own references, both texts' in one question, each once.
    expect(asked).toEqual([["M-14", "M-9", "M-999"]]);
  });

  test("a reference in emphasis links; a text with none of the space's references asks nothing", async () => {
    const { api, asked } = fakeApi();
    const { shown } = await draw(
      <>
        <Markdown text="See _M-14_ and **M-9**." />
        <Markdown text="Ask PROJ-14, GPT-4 or ISO-8601." />
      </>,
      api,
    );
    expect(shown.querySelector("em a")?.getAttribute("href")).toBe(`/s/${SPACE}/task/M-14`);
    expect(shown.querySelector("strong a")?.getAttribute("href")).toBe(`/s/${SPACE}/page/M-9`);
    expect(asked).toEqual([["M-14", "M-9"]]);
  });

  test("a text drawn anew asks again: a routine that stopped repeating opens as its task, a renamed task shows its new title", async () => {
    const { api, space } = fakeApi();
    space.held = [
      { ref: "M-21", kind: "routine", title: "Water the plants" },
      { ref: "M-14", kind: "task", title: "Fix appointment time zones" },
    ];
    const note = <Markdown text="Same as M-21, see M-14." />;
    const first = await draw(note, api);
    expect(first.shown.querySelector('a[data-ref="M-21"]')?.getAttribute("href")).toContain(
      "routine=M-21",
    );
    space.held = [
      { ref: "M-21", kind: "task", title: "Water the plants" },
      { ref: "M-14", kind: "task", title: "Fix the time zones of appointments" },
    ];
    const { shown, router } = await draw(note, api);
    const [routine, renamed] = [...shown.querySelectorAll("a")];
    expect(renamed?.dataset["tip"]).toBe("Fix the time zones of appointments");
    await act(async () => {
      routine?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
      );
      await Promise.resolve();
    });
    expect(router.state.location.pathname).toBe(`/s/${SPACE}/task/M-21`);
  });

  test("a click on a reference opens its task in place", async () => {
    const { api } = fakeApi();
    const { shown, router } = await draw(<Markdown text="Blocked by M-14." />, api);
    const link = shown.querySelector("a");
    await act(async () => {
      link?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      await Promise.resolve();
    });
    expect(router.state.location.pathname).toBe(`/s/${SPACE}/task/M-14`);
  });

  test("in the Preview of a text being edited, a reference opens outside, so the editor stays", async () => {
    const { api } = fakeApi();
    const { shown } = await draw(<Markdown text="Blocked by M-14." preview />, api);
    const link = shown.querySelector("a");
    expect(link?.getAttribute("href")).toBe(`/s/${SPACE}/task/M-14`);
    expect(link?.getAttribute("target")).toBe("_blank");
  });
});

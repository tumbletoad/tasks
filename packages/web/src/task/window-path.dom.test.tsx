// @vitest-environment happy-dom
//
// The end of a window's path is the button that moves the thing: a move into a project or out of
// every project changes the levels before it, and the button with the focus stays the same one.
// Rendered by React into a DOM (happy-dom).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { NodeRow } from "@ttasks/client/store";
import { I18n } from "../i18n/intl.tsx";
import { WindowPath } from "./WindowPath.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const garden = { id: "p_1", kind: "project", title: "Garden" } as unknown as NodeRow;

const path = (nodes: readonly NodeRow[]) => (
  <I18n>
    <WindowPath nodes={nodes} end={<button type="button">M-46</button>} />
  </I18n>
);

describe("[A7.keys.path-end.web] the button that ends a window's path keeps the focus through a move", () => {
  test("into a project and out of every project", () => {
    act(() => {
      root.render(path([]));
    });
    const mover = container.querySelector("button");
    mover?.focus();
    expect(document.activeElement).toBe(mover);

    act(() => {
      root.render(path([garden]));
    });
    expect(container.textContent).toContain("Garden");
    expect(document.activeElement).toBe(mover);

    act(() => {
      root.render(path([]));
    });
    expect(document.activeElement).toBe(mover);
  });
});

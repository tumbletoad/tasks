// @vitest-environment happy-dom
//
// The tooltip waits for the mouse to stay a moment, so passing over controls flashes nothing, and
// shows at once for keyboard focus, where a person has nothing to wait for.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Tips } from "./Tips.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;
let button: HTMLButtonElement;

const label = () => document.querySelector('[role="tooltip"]')?.textContent ?? null;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  button = document.createElement("button");
  button.dataset["tip"] = "Settings";
  document.body.append(button);
  root = createRoot(container);
  act(() => {
    root.render(<Tips />);
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  button.remove();
  vi.useRealTimers();
});

describe("[A7.3.12.m5-11.tips] when the tooltip shows", () => {
  test("for the mouse after it stays a moment, not as it passes", () => {
    act(() => {
      button.dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
      );
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(label()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(label()).toBe("Settings");
  });

  test("for keyboard focus at once", () => {
    act(() => {
      button.focus();
      vi.advanceTimersByTime(0);
    });
    expect(label()).toBe("Settings");
  });

  test("not for focus a press moved, as onto a menu's chosen item; again after a key", () => {
    act(() => {
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }),
      );
      button.focus();
      vi.advanceTimersByTime(0);
    });
    expect(label()).toBeNull();
    act(() => {
      button.blur();
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      button.focus();
      vi.advanceTimersByTime(0);
    });
    expect(label()).toBe("Settings");
  });

  test("not again for the element a press was on while the mouse stays on it, even as it redraws; again once the mouse left", () => {
    const icon = document.createElement("span");
    button.append(icon);
    const over = (target: Element) => {
      target.dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
      );
    };
    act(() => {
      over(button);
      vi.advanceTimersByTime(600);
    });
    expect(label()).toBe("Settings");
    act(() => {
      button.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }),
      );
    });
    expect(label()).toBeNull();
    // The button draws a new icon under the resting mouse, which the browser reports as over it.
    act(() => {
      over(icon);
      vi.advanceTimersByTime(600);
    });
    expect(label()).toBeNull();
    act(() => {
      over(document.body);
      over(button);
      vi.advanceTimersByTime(600);
    });
    expect(label()).toBe("Settings");
  });

  test("not after a key on its element, which may have moved it", () => {
    act(() => {
      button.focus();
      vi.advanceTimersByTime(0);
    });
    expect(label()).toBe("Settings");
    act(() => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(label()).toBeNull();
  });
});

// @vitest-environment happy-dom
//
// A press on a button or a link focuses it in every browser, so a window gives focus back to what
// opened it and a field that loses focus to a control knows where it went (Safari focuses neither).
import { beforeAll, expect, test } from "vitest";
import { focusOnPress } from "./focus.ts";

beforeAll(() => {
  focusOnPress();
});

function one(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) throw new Error(`no ${selector}`);
  return element;
}

function press(element: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init });
  element.dispatchEvent(event);
  return event;
}

test("[A7.keys.press-focus] a press focuses the button or link under it, or keeps it there; one the page took, a link to elsewhere and another mouse button leave the focus", () => {
  document.body.innerHTML = `
    <textarea></textarea>
    <button type="button"><svg><path /></svg>Preview</button>
    <a href="/s/x/inbox">Inbox</a>
    <a href="https://example.com/" target="_blank">Elsewhere</a>
    <button type="button" data-kept>Suggestion</button>`;
  const field = one("textarea");
  const button = one("button");
  const link = one("a[href^='/']");
  const away = one("a[target]");
  const kept = one("[data-kept]");
  kept.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });

  field.focus();
  let blurredTo: EventTarget | null = null;
  field.addEventListener("blur", (event) => {
    blurredTo = event.relatedTarget;
  });
  expect(press(one("button path")).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(button);
  expect(blurredTo).toBe(button);

  press(link);
  expect(document.activeElement).toBe(link);
  // Pressed again, it keeps the focus: the browser is not left to move it elsewhere.
  expect(press(link).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(link);

  field.focus();
  for (const [element, init] of [
    [kept, {}],
    [away, {}],
    [button, { button: 2 }],
  ] as const) {
    press(element, init);
    expect(document.activeElement).toBe(field);
  }
});

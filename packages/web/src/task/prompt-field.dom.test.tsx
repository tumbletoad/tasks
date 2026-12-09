// @vitest-environment happy-dom
//
// The prompt bar's field (PromptField.tsx), rendered by React into happy-dom: what a caller can do
// with it without touching the element that holds the words.
import { act, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { fieldText, promptField } from "../../test/prompt-field.ts";
import { I18n } from "../i18n/intl.tsx";
import { PromptField, type PromptFieldHandle } from "./PromptField.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
});

function draw(
  props: { onFiles?: (files: File[], inline: boolean) => readonly number[]; keys?: string[] } = {},
) {
  const handle = createRef<PromptFieldHandle>();
  function Field() {
    const [value, setValue] = useState("Check the draft");
    return (
      <PromptField
        ref={handle}
        value={value}
        onChange={setValue}
        onKeyDown={(event) => props.keys?.push(event.key)}
        label="Note or request"
        {...(props.onFiles === undefined ? {} : { onFiles: props.onFiles })}
      />
    );
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(
      <I18n>
        <Field />
      </I18n>,
    );
  });
  const field = promptField(host);
  if (field === null) throw new Error("no field");
  return { handle, field };
}

describe("[M6.page.prompt-field] the prompt bar's field, through its handle", () => {
  test("insert puts the words at the caret in place of the selection, and the caret after them", () => {
    const { handle, field } = draw();
    const words = field.querySelector("div")?.firstChild;
    act(() => {
      field.focus();
      const draft = document.createRange();
      draft.setStart(words as Node, 10);
      draft.setEnd(words as Node, 15);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(draft);
      document.dispatchEvent(new Event("selectionchange"));
      handle.current?.insert("request");
      handle.current?.insert("!");
    });
    expect(fieldText(field)).toBe("Check the request!");
    expect(handle.current?.focused()).toBe(true);
  });

  test("focus at the end puts the caret after the words", () => {
    const { handle, field } = draw();
    act(() => {
      handle.current?.focus({ end: true });
      handle.current?.insert(" now");
    });
    expect(document.activeElement).toBe(field);
    expect(fieldText(field)).toBe("Check the draft now");
  });

  test("a key reaches the caller, except while an input method composes", () => {
    const keys: string[] = [];
    const { field } = draw({ keys });
    act(() => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
      );
    });
    expect(keys).toEqual(["Enter"]);
  });

  test("the clip shows only once something adds files, and opens the file picker", () => {
    expect(
      draw().field.closest('[data-part="prompt-bar"]')?.querySelector('[data-part="attach"]'),
    ).toBeNull();
    act(() => {
      root?.unmount();
    });
    const { field } = draw({ onFiles: () => [] });
    const bar = field.closest('[data-part="prompt-bar"]');
    const picker = bar?.querySelector<HTMLInputElement>('[data-part="attach-picker"]');
    let opened = 0;
    picker?.addEventListener("click", (event) => {
      event.preventDefault();
      opened += 1;
    });
    act(() => {
      bar?.querySelector<HTMLButtonElement>('[data-part="attach"]')?.click();
    });
    expect(opened).toBe(1);
  });
});

// @vitest-environment happy-dom
//
// The prompt bar's field (PromptField.tsx), rendered by React into happy-dom: what a caller can do
// with it without touching the element that holds the words.
import { act, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { promptField } from "../../test/prompt-field.ts";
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

function draw(props: { onAttach?: () => void; keys?: string[] } = {}) {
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
        {...(props.onAttach === undefined ? {} : { onAttach: props.onAttach })}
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
    act(() => {
      field.focus();
      field.setSelectionRange(10, 15);
      handle.current?.insert("request");
    });
    expect(field.value).toBe("Check the request");
    expect(field.selectionStart).toBe(17);
    expect(handle.current?.focused()).toBe(true);
  });

  test("focus at the end puts the caret after the words", () => {
    const { handle, field } = draw();
    act(() => {
      handle.current?.focus({ end: true });
    });
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(field.value.length);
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

  test("the clip shows only once something adds files", () => {
    expect(
      draw().field.closest('[data-part="prompt-bar"]')?.querySelector('[data-part="attach"]'),
    ).toBeNull();
    act(() => {
      root?.unmount();
    });
    let asked = 0;
    const { field } = draw({ onAttach: () => (asked += 1) });
    const clip = field
      .closest('[data-part="prompt-bar"]')
      ?.querySelector<HTMLButtonElement>('[data-part="attach"]');
    act(() => {
      clip?.click();
    });
    expect(asked).toBe(1);
  });
});

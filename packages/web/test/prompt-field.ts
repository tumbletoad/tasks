// How a page test finds the prompt bar's field, reads its words and types in it.
import { act } from "react";

export const PROMPT_FIELD = '[data-part="composer"]';

/** The prompt bar's field in `scope`: the element the words are written in. */
export const promptField = (scope: ParentNode | null | undefined): HTMLElement | null =>
  scope?.querySelector<HTMLElement>(PROMPT_FIELD) ?? null;

/** The words the field holds, as its value says them: a file's chip as `[](attachment:<slot>)`. */
export function fieldText(field: HTMLElement | null): string {
  let text = "";
  const walk = (node: Node) => {
    if (node instanceof HTMLElement && node.dataset["slot"] !== undefined) {
      text += `[](attachment:${node.dataset["slot"]})`;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? "";
    for (const child of node.childNodes) walk(child);
  };
  if (field !== null) walk(field);
  return text;
}

/** Puts `text` in place of everything the field holds, as a person pastes it over a selection. */
export function typeIn(field: HTMLElement | null, text: string): void {
  if (field === null) return;
  act(() => {
    field.focus();
    const all = document.createRange();
    all.selectNodeContents(field);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(all);
    document.dispatchEvent(new Event("selectionchange"));
    const data = new DataTransfer();
    data.setData("text/plain", text);
    field.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
}

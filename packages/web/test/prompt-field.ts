// How a page test finds the prompt bar's field, where a note or a request is typed.

export const PROMPT_FIELD = '[data-part="composer"]';

/** The prompt bar's field in `scope`, as the element that holds its words. */
export const promptField = (scope: ParentNode | null | undefined): HTMLTextAreaElement | null =>
  scope?.querySelector<HTMLTextAreaElement>(PROMPT_FIELD) ?? null;

// The way into the list from anywhere on the page: its current row's title (the one in the tab
// order), or its first row's when no row is current yet. A key or a link outside the list lands
// there, so j, k and the arrows work at once.
import { onTheWay } from "../theme/motion.ts";

/** Whether `element` is in the side panel or in its row of tabs, wherever the row stands. */
export const inPanel = (element: Element | null | undefined): boolean =>
  element?.closest('aside[data-panel], [data-part="panel-tabs"]') != null;

/**
 * The pane `element` stands in: the side panel's shown tab, or else the main view. Keys and the
 * focus stay in the pane they start in.
 */
export function paneOf(element: Element | null): HTMLElement | null {
  return inPanel(element)
    ? document.querySelector<HTMLElement>("aside[data-panel] [data-pane]")
    : document.getElementById("main");
}

/**
 * Focuses the current row of the list in `pane` (the main view's unless said), or its first; false
 * when the pane shows no rows.
 */
export function reachList(pane = document.getElementById("main")): boolean {
  const row =
    pane?.querySelector<HTMLElement>('[data-row-line] [data-part="title"][tabindex="0"]') ??
    pane?.querySelector<HTMLElement>('[data-row-line] [data-part="title"]');
  if (row === null || row === undefined) return false;
  row.focus();
  return row === document.activeElement;
}

/**
 * Whether the focus is on `pane` itself, where a key or a check-off leaves it with no row to take:
 * the main view, or the side panel's view.
 */
function onPane(active: Element | null, pane: HTMLElement | null): boolean {
  return (
    active !== null &&
    (active === pane ||
      (active.hasAttribute("data-panel-focus") && pane?.contains(active) === true))
  );
}

/** The empty line of a list takes the focus while its pane itself holds it. */
export function takeFromPane(line: HTMLElement): void {
  if (onPane(document.activeElement, paneOf(line))) line.focus({ preventScroll: true });
}

/**
 * Where a view without a task list is entered, in this order: its first row's title, its empty
 * line, its heading, or the first line of the log it is made of where it has no heading
 * (Activity's).
 */
const WAY_IN = ["[data-row-title]", "[data-empty-line]", "h1, h2, ol[aria-label] > li"];

/** Focuses the main view's list row, or else its way in; false when it has neither yet. */
function reachView(main: HTMLElement): boolean {
  if (reachList(main)) return true;
  // A part still being read may bring rows that come before what stands now.
  if (main.querySelector('[aria-busy="true"]') !== null) return false;
  for (const way of WAY_IN) {
    const target = main.querySelector<HTMLElement>(way);
    if (target === null) continue;
    // A heading or a line takes the focus only when told it may; the Tab order keeps passing it.
    if (!target.hasAttribute("tabindex") && target.tabIndex < 0) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    return target === document.activeElement;
  }
  return false;
}

/**
 * Into a view just reached by its keys: its list's row or its way in, with the ring; or the view
 * itself while those are on their way, and the row or the way in once it comes unless the person
 * moved on. A view with neither keeps the focus itself, so Tab goes on to its first control.
 */
export function arrive(): void {
  const main = document.getElementById("main");
  if (main === null || reachView(main)) return;
  main.focus({ preventScroll: true });
  const rows = new MutationObserver(() => {
    if (document.activeElement !== main || reachView(main)) rows.disconnect();
  });
  rows.observe(main, { childList: true, subtree: true, attributeFilter: ["aria-busy"] });
  main.addEventListener(
    "blur",
    () => {
      rows.disconnect();
    },
    { once: true },
  );
}

/**
 * After a check-off or a dismissed question, focus moves to the next row, or else the previous
 * one, or else the view, whose empty line then takes it (List.tsx): never to a row that is itself
 * leaving, nor to one of `leaving`, the tasks the same action may take along (a task's open
 * subtasks). A row that holds focus stays where it is, so the row the person acted on is free to
 * move.
 */
export function focusAfter(from: HTMLElement, leaving: ReadonlySet<string> = new Set()): void {
  const list = from.closest("[data-list]");
  const own = from.closest("li")?.querySelector<HTMLElement>('[data-part="title"]');
  const titles = [...(list?.querySelectorAll<HTMLElement>('[data-part="title"]') ?? [])];
  const at = own === null || own === undefined ? -1 : titles.indexOf(own);
  const open = (e: HTMLElement) => {
    const row = e.closest<HTMLElement>("li[data-key]");
    return row?.dataset["done"] !== "true" && !leaving.has(row?.dataset["key"] ?? "");
  };
  const next =
    titles.slice(at + 1).find(open) ?? titles.slice(0, Math.max(at, 0)).reverse().find(open);
  // The list's pane: the panel's tab keeps the focus, at its view's start where it has one.
  const pane = paneOf(from);
  (next ?? pane?.querySelector<HTMLElement>("[data-panel-focus]") ?? pane)?.focus({
    preventScroll: true,
  });
}

const returning = onTheWay();

/**
 * An undo or a redo is on its way: a row it brings back into a list takes the focus there (List.tsx),
 * until the returned function is called.
 */
export const expectReturn = returning.start;

/** Whether an undo or a redo is on its way. */
export const returnExpected = returning.waiting;

/**
 * The person's own check-off of `key` ended its hold: focus in its row moves on as after the
 * check-off, so the list, which keeps a row that holds focus, lets it go.
 */
export function leaveRow(key: string): void {
  for (const row of document.querySelectorAll(`li[data-key="${CSS.escape(key)}"]`)) {
    if (row.contains(document.activeElement)) focusAfter(row as HTMLElement);
  }
}

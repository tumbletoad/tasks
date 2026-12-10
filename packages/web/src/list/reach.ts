// The way into the list from anywhere on the page: its current row's title (the one in the tab
// order), or its first row's when no row is current yet. A key or a link outside the list lands
// there, so j, k and the arrows work at once.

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
 * Into a view just reached by its keys: its list's row, or the view itself while its rows are on
 * their way, and the row once they come unless the person moved on. A view without rows keeps the
 * focus itself, so Tab goes on to its first control.
 */
export function arrive(): void {
  if (reachList()) return;
  const main = document.getElementById("main");
  if (main === null) return;
  main.focus({ preventScroll: true });
  const rows = new MutationObserver(() => {
    if (document.activeElement !== main || reachList()) rows.disconnect();
  });
  rows.observe(main, { childList: true, subtree: true });
  main.addEventListener(
    "blur",
    () => {
      rows.disconnect();
    },
    { once: true },
  );
}

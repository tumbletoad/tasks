// The way into the list from anywhere on the page: its current row's title (the one in the tab
// order), or its first row's when no row is current yet. A key or a link outside the list lands
// there, so j, k and the arrows work at once.

/** Focuses the list's current row, or its first; false when the view shows no rows. */
export function reachList(): boolean {
  const main = document.getElementById("main");
  const row =
    main?.querySelector<HTMLElement>('[data-row-line] [data-part="title"][tabindex="0"]') ??
    main?.querySelector<HTMLElement>('[data-row-line] [data-part="title"]');
  if (row === null || row === undefined) return false;
  row.focus();
  return row === document.activeElement;
}

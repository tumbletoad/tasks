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

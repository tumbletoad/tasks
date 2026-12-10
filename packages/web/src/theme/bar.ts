/**
 * The page keeps its width while a window, a menu or a popover holds its scroll. React Aria holds it
 * with `overflow: hidden` on the root and, when the page had a scroll bar, keeps the bar's room with
 * `scrollbar-gutter: stable`. WebKit drops that room on the root all the same, so the page behind
 * would widen by the bar and its rows rewrap: a list scrolled to its end moves. Where the room is
 * lost it is kept as padding, the width of the page's own bar.
 */
export function keepBarRoom(): void {
  const root = document.documentElement;
  const keep = () => {
    const lost = root.style.scrollbarGutter === "stable" && root.clientWidth === window.innerWidth;
    const padding = lost ? "var(--k-bar)" : "";
    if (root.style.paddingRight !== padding) root.style.paddingRight = padding;
  };
  new MutationObserver(keep).observe(root, { attributeFilter: ["style"] });
}

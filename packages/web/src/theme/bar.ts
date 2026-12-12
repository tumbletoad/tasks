/**
 * The page keeps its width while a window, a menu or a popover holds its scroll. React Aria holds it
 * with `overflow: hidden` on the root and, when the page had a scroll bar, keeps the bar's room with
 * `scrollbar-gutter: stable`. WebKit drops that room on the root all the same, so the page behind
 * would widen by the bar and its rows rewrap: a list scrolled to its end moves. Where the engine
 * drops it, the root is marked once, and base.css keeps the room as padding in the same style
 * change that holds the scroll, so no layout ever sees the page wider.
 */
export function keepBarRoom(): void {
  const root = document.documentElement;
  const { overflow, scrollbarGutter } = root.style;
  root.style.overflow = "scroll";
  const bar = window.innerWidth - root.clientWidth;
  root.style.overflow = "hidden";
  root.style.scrollbarGutter = "stable";
  const kept = window.innerWidth - root.clientWidth;
  root.style.overflow = overflow;
  root.style.scrollbarGutter = scrollbarGutter;
  if (kept < bar) root.dataset["barLost"] = "";
}

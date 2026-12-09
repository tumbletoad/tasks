// Where a list scrolls: the element that holds it and is marked `data-scroller` (a view in the side
// panel), or else the page. A list keeps its reader's place through either the same way.

export interface Scroller {
  /** How far it is scrolled. */
  readonly at: () => number;
  /** Scrolls down by `by` pixels (up when negative), no further than its end. */
  readonly by: (by: number) => void;
  /** The part of the screen it shows, from `top` (below what stands over the page) to `bottom`. */
  readonly seen: () => { readonly top: number; readonly bottom: number };
}

/** The scroller of `element`; `cover`: how much of the page's top stands over it (the top bar). */
export function scrollerOf(element: Element | null, cover = 0): Scroller {
  const box = element?.closest<HTMLElement>("[data-scroller]") ?? null;
  if (box !== null) {
    return {
      at: () => box.scrollTop,
      by: (by) => {
        box.scrollTop += by;
      },
      seen: () => {
        const { top, bottom } = box.getBoundingClientRect();
        return { top, bottom };
      },
    };
  }
  return {
    at: () => window.scrollY,
    by: (by) => {
      // No further than the page's end: Safari would go past it, where the other browsers stop.
      const end = document.documentElement.scrollHeight - window.innerHeight;
      const to = Math.min(window.scrollY + by, end);
      if (Math.abs(to - window.scrollY) > 0.5) window.scrollTo(0, to);
    },
    seen: () => ({ top: cover, bottom: window.innerHeight }),
  };
}

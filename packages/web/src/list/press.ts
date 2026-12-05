// A press lands where it was aimed: what a list records of its rows so that a press aimed at a task
// a change from elsewhere just moved acts on none.

/**
 * How soon after a change from elsewhere a press was still aimed at what stood there before: less
 * than a person takes to see a change and aim again.
 */
export const DISPLACED_MS = 250;

/**
 * How long after a touch's release its click may still come: a browser that waits to see whether a
 * second tap makes a double-tap zoom holds the click back about 300 ms (350 ms on iOS).
 */
export const TAP_CLICK_MS = 500;

/** Where a task's row stood on screen when a change from elsewhere came. */
export interface Stood {
  readonly key: string;
  readonly top: number;
  readonly bottom: number;
}

/**
 * A change from elsewhere: when it came, the task rows on screen just before it, and the page's
 * scroll once it was in place (what the person scrolls after it is theirs).
 */
export interface Landing {
  readonly at: number;
  readonly rows: Stood[];
  scroll: number | undefined;
}

/** The task rows on screen, where they stand now, a slide still playing included. */
export function standing(root: HTMLElement | null): Stood[] {
  const rows: Stood[] = [];
  if (root === null) return rows;
  for (const element of root.querySelectorAll<HTMLElement>("li[data-key]")) {
    const key = element.dataset["key"];
    const rect = element.getBoundingClientRect();
    if (key === undefined || rect.height <= 0) continue;
    if (rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
    rows.push({ key, top: rect.top, bottom: rect.bottom });
  }
  return rows;
}

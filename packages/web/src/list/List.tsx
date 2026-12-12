// The one list component: a grouped sequence of items (items.ts) laid out in
// the page's own scroll, or in a view's own in the side panel (scroller.ts). Lists over 200 rows in
// the page are virtualised with TanStack Virtual against the window: the visible items plus 10
// above and below are mounted, group headings are items too, and each item sits at its offset
// through a custom property set in the CSSOM (no style attribute in markup, so the CSP holds).
// Shorter lists, and every list in the side panel, are not virtualised at all. Both modes render
// the same structure with the same keys, so a list that crosses the threshold keeps its rows and
// focus.
//
// - Rows: a `ul` per project or group, its rows with `aria-posinset` and `aria-setsize`, so a
//   screen reader hears the true size; areas and projects are `role="group"` named by their title.
// - Keyboard: a roving tabindex puts the current row's title in the tab order (Row.tsx). `j`/`k`
//   and the arrows move it, Home and End go to the ends, `[` and `]` to the previous or next
//   group. The current row stays mounted whatever the scroll, so focus is never lost when a row
//   leaves the window and comes back.
// - Focus is sacred: a row that holds focus stays in the list until focus leaves
//   it, even when an update takes it out of the view, and an update keeps the focused row (or else
//   the first visible row) at its place on screen.
// - A press lands where it was aimed. While a pointer is pressed on the list, the list holds still
//   (its rows keep their places, their tasks stay current) until the press has acted, then shows
//   what came meanwhile in one change. A press that comes so soon after a change from elsewhere
//   that it was aimed before it, on a spot where another task stood, does nothing once.
import { defaultRangeExtractor, useWindowVirtualizer, type Range } from "@tanstack/react-virtual";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "@tanstack/react-router";
import { classes } from "../app/css.ts";
import { ChevronIcon } from "../app/Icons.tsx";
import { ProjectLink } from "../app/project-link.tsx";
import { useMachine } from "../app/machine.ts";
import { useT } from "../i18n/intl.tsx";
import { actionOf, type ActionId } from "../keys/keymap.ts";
import {
  arrive,
  movesExpected,
  parting,
  places,
  restingTop,
  shift,
  type Places,
} from "../theme/motion.ts";
import { InPanel } from "../panel/context.ts";
import css from "./List.module.css";
import { paneOf, returnExpected, takeFromPane } from "./reach.ts";
import { scrollerOf, type Scroller } from "./scroller.ts";
import {
  moveFrom,
  type GroupItem,
  type Item,
  type Items,
  type RowItem,
  type SectionItem,
} from "./items.ts";
import { DISPLACED_MS, standing, TAP_CLICK_MS, type Landing } from "./press.ts";

const styles = classes(css, [
  "list",
  "group",
  "head",
  "dot",
  "section",
  "label",
  "name",
  "rows",
  "act",
  "fold",
  "line",
  "empty",
]);

/** The list's moves, by the keymap's action. */
const MOVES: Partial<Record<ActionId, Parameters<typeof moveFrom>[2]>> = {
  next: "next",
  previous: "previous",
  first: "first",
  last: "last",
  "next-group": "next-group",
  "previous-group": "previous-group",
};

/** Lists over this many rows are virtualised; shorter lists are not. */
const VIRTUAL_ABOVE = 200;
/** Items mounted beyond the visible ones, each way. */
const OVERSCAN = 10;
/** The sticky top bar's height, and a little air: scrolling keeps rows clear of it. */
const TOP = 64;
const AIR = 8;

/** Where a row is drawn. */
export interface Place {
  readonly current: boolean;
  readonly index?: number;
  readonly start?: number;
  readonly measure?: (element: HTMLElement | null) => void;
}

export interface ListProps {
  readonly items: Items;
  /** The current row's key (its task ID): the one in the tab order. */
  readonly current: string | undefined;
  readonly onCurrent: (key: string) => void;
  readonly row: (item: RowItem, place: Place) => ReactNode;
  /**
   * The words of the line an empty list shows instead. A row that holds focus keeps the list, so the
   * view's last row does not vanish under focus; the empty line follows when focus leaves.
   */
  readonly empty?: ReactNode;
  /**
   * The headings are the tree, the way into each project (a project's screen): they go to its
   * screen. Elsewhere a heading only mentions a project, and opens its window.
   */
  readonly tree?: boolean;
  /**
   * Counts the changes made elsewhere (an agent, another tab or device) that reached the view:
   * the items changing while it stands still are the person's own doing.
   */
  readonly elsewhere?: number;
  /** The time in milliseconds, for how recent a change is. */
  readonly clock?: () => number;
}

/**
 * An item's height before it is measured, as the stylesheets lay it out (List.module.css,
 * Row.module.css). Never more than the real height: an estimate that is too tall would leave a
 * gap until the item is measured, one that is right leaves nothing to correct.
 */
const estimate = (item: Item | undefined): number => {
  if (item === undefined) return 52;
  if (item.kind === "group") return item.first ? 32 : 48;
  if (item.kind === "section") return 34;
  // 9 + 20 (title) + 9, at least 52; a summary line adds 1 + 18.
  return item.task.brief !== undefined && item.task.brief !== "" ? 57 : 52;
};

/** A press the list holds still for: what it was given and what it showed when the press began. */
interface Press {
  readonly given: Items;
  readonly items: Items;
}

/**
 * The held items with each row's task as it is now: a row keeps its place while a press holds the
 * list, and what it shows of its task (checked off by an agent, say) stays current.
 */
function withTasksOf(items: Items, given: Items): Items {
  const list = [...items.items];
  let changed = 0;
  list.forEach((item, i) => {
    const at = item.kind === "row" ? given.index.get(item.key) : undefined;
    const now = at === undefined ? undefined : given.items[at];
    if (item.kind !== "row" || now?.kind !== "row" || now.task === item.task) return;
    list[i] = { ...item, task: now.task };
    changed += 1;
  });
  return changed === 0 ? items : { ...items, items: list };
}

/**
 * The items to show. Nothing moves under focus: while a row holds focus it keeps
 * its place and its group, so its element (and the focus in it) survives, whatever the update did.
 * A focused row the update took out of the view stays with its last data; one the update moved to
 * another group or project stays under its old heading with its new data; one the update re-sorted
 * inside its list keeps its place there with its new data. It goes where the view puts it once
 * focus leaves. A row that comes or goes beside it is no re-sort of it: an undone check-off comes
 * back at its place above the focused row.
 */
function withHeld(items: Items, before: Items | undefined, focused: string | undefined): Items {
  if (focused === undefined || before === undefined) return items;
  const at = before.index.get(focused);
  const held = at === undefined ? undefined : before.items[at];
  if (at === undefined || held?.kind !== "row") return items;
  const now = items.index.get(focused);
  const moved = now === undefined ? undefined : items.items[now];
  if (moved?.kind === "row" && moved.group === held.group && moved.section === held.section) {
    return resorted(before, items, moved) ? inPlace(items, moved, held.posinset) : items;
  }
  const kept: RowItem =
    moved?.kind === "row"
      ? { ...held, task: moved.task, area: moved.area, slot: moved.slot, project: moved.project }
      : held;
  const rest = now === undefined ? items.items : items.items.filter((_, i) => i !== now);
  const place = Math.min(at, rest.length);
  const list = [...rest.slice(0, place), kept, ...rest.slice(place)];
  const index = new Map<string, number>();
  list.forEach((item, i) => index.set(item.key, i));
  return { items: list, index, rows: now === undefined ? items.rows + 1 : items.rows };
}

/**
 * Whether `row` stands elsewhere among the rows of its list that both `before` and `now` hold: the
 * update moved it, not a row that came or went.
 */
function resorted(before: Items, now: Items, row: RowItem): boolean {
  const keys = (items: Items) =>
    items.items
      .filter(
        (item): item is RowItem =>
          item.kind === "row" && item.group === row.group && item.section === row.section,
      )
      .map((item) => item.key);
  const was = keys(before);
  const is = keys(now);
  const kept = new Set(is);
  const both = new Set(was.filter((key) => kept.has(key)));
  const rank = (list: readonly string[]) => list.filter((key) => both.has(key)).indexOf(row.key);
  return rank(was) !== rank(is);
}

/**
 * The items with a row put back at its old place (1-based) in its own list, the rows of that list
 * numbered again in the order shown, so each still announces its place.
 */
function inPlace(items: Items, row: RowItem, posinset: number): Items {
  const same = (item: Item | undefined): item is RowItem =>
    item?.kind === "row" && item.group === row.group && item.section === row.section;
  const rest = items.items.filter((item) => item.key !== row.key);
  let place = -1;
  let seen = 0;
  for (let i = 0; i < rest.length; i += 1) {
    if (!same(rest[i])) continue;
    seen += 1;
    place = i + 1;
    if (seen === posinset - 1) break;
  }
  // The first of its list: before the list's first row.
  if (posinset <= 1) place = rest.findIndex(same);
  if (place < 0) return items;
  const list: Item[] = [...rest.slice(0, place), row, ...rest.slice(place)];
  let n = 0;
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!same(item)) continue;
    n += 1;
    if (item.posinset !== n) list[i] = { ...item, posinset: n };
  }
  const index = new Map<string, number>();
  list.forEach((item, i) => index.set(item.key, i));
  return { items: list, index, rows: items.rows };
}

interface Bucket<T> {
  readonly key: string;
  readonly item: T | undefined;
  head: number | undefined;
}

interface SectionBucket extends Bucket<SectionItem> {
  readonly rows: number[];
}

interface GroupBucket extends Bucket<GroupItem> {
  readonly sections: SectionBucket[];
}

export function List({
  items: given,
  current: chosen,
  onCurrent,
  row,
  empty,
  tree = false,
  elsewhere = 0,
  clock = defaultClock,
}: ListProps) {
  const t = useT();
  const { singleKeys } = useMachine();
  const root = useRef<HTMLDivElement>(null);
  // In the side panel the list scrolls in its view's own element, beside the page's.
  const docked = useContext(InPanel) !== undefined;
  const [focused, setFocused] = useState<string | undefined>(undefined);
  const shownBefore = useRef<Items | undefined>(undefined);
  const live = useMemo(() => withHeld(given, shownBefore.current, focused), [given, focused]);
  const press = useRef<Press | undefined>(undefined);
  const [, caughtUp] = useReducer((n: number) => n + 1, 0);
  const held = press.current;
  const shown = useMemo(
    () =>
      held === undefined
        ? live
        : held.given === given
          ? held.items
          : withTasksOf(held.items, given),
    [held, live, given],
  );
  const latest = useRef({ given, live, shown });
  latest.current = { given, live, shown };
  // Focus that went with its element (a control that went away under it) has left the list, though Firefox
  // says nothing of it: a row is held only while focus is in the list.
  useEffect(() => {
    const list = root.current;
    if (focused !== undefined && list !== null && !list.contains(document.activeElement)) {
      setFocused(undefined);
    }
  }, [given, focused]);
  const { items, index } = shown;
  // A held row (focused, out of the view) stays the current row: it keeps the tab order and the
  // keys move on from it. The view's own current row cannot be it, since the view no longer has it.
  const current =
    focused !== undefined && !given.index.has(focused) && index.has(focused) ? focused : chosen;
  // What is drawn decides, so a press that holds the list never switches its layout.
  const virtual = shown.rows > VIRTUAL_ABOVE && !docked;
  const [margin, setMargin] = useState(0);

  const currentAt = current === undefined ? undefined : index.get(current);
  const focusedAt = focused === undefined ? undefined : index.get(focused);

  const getItemKey = useCallback((i: number) => items[i]?.key ?? i, [items]);
  const virtualizer = useWindowVirtualizer<HTMLElement>({
    count: virtual ? items.length : 0,
    estimateSize: (i) => estimate(items[i]),
    getItemKey,
    overscan: OVERSCAN,
    scrollMargin: margin,
    scrollPaddingStart: TOP + AIR,
    scrollPaddingEnd: AIR,
    // The current and focused rows stay mounted wherever the window is.
    rangeExtractor: (range: Range) => {
      const set = new Set(defaultRangeExtractor(range));
      for (const pinned of [currentAt, focusedAt]) {
        if (pinned !== undefined && pinned < range.count) set.add(pinned);
      }
      return [...set].sort((a, b) => a - b);
    },
  });

  // The list's offset in the page: the virtualiser measures from the page's top.
  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    const top = element.getBoundingClientRect().top + window.scrollY;
    if (Math.abs(top - margin) > 0.5) setMargin(top);
  });

  // Scroll anchoring: before an update lands, where the anchor row is on screen. For a change the
  // person made the top of what they see stays and the rows below close in, so a pointer that
  // stays checks off the next row; the focused row is kept only through changes from elsewhere.
  // A change the person made moves the list (motion.ts): what it takes away leaves from where it
  // stands, and where everything stood is kept for the move after it lands.
  const anchor = useRef<{ readonly key: string; readonly top: number } | undefined>(undefined);
  const anchored = useRef<Items | undefined>(undefined);
  const moved = useRef<{ readonly before: Places; readonly was: Items } | undefined>(undefined);
  const returned = useRef<Items | undefined>(undefined);
  const landings = useRef<Landing[]>([]);
  const seen = useRef(elsewhere);
  // Read during render, while the old rows still stand: this holds only while the page renders
  // synchronously; a transition, Suspense or a deferred value would move it into the commit.
  if (anchored.current !== shown) {
    const was = anchored.current;
    // A change from elsewhere: where the task rows stood just before it, the screen's own.
    if (was !== undefined && held === undefined && elsewhere !== seen.current) {
      const at = clock();
      landings.current = landings.current.filter((landing) => at - landing.at < DISPLACED_MS);
      landings.current.push({ at, rows: standing(root.current), scroll: undefined });
    }
    if (was !== undefined) {
      if (returnExpected()) returned.current = was;
      const mine = movesExpected();
      anchor.current = readAnchor(
        root.current,
        scrollerOf(root.current, TOP),
        mine ? undefined : focused,
      );
      const before = mine ? places(root.current) : undefined;
      if (before !== undefined) {
        parting(root.current, (key) => shown.index.has(key));
        moved.current = { before, was };
      }
    }
    anchored.current = shown;
  }
  // What came while the list held still counts when it shows.
  if (held === undefined) seen.current = elsewhere;
  // After it lands: the same row goes back to the same place.
  useLayoutEffect(() => {
    const before = anchor.current;
    anchor.current = undefined;
    shownBefore.current = shown;
    if (before === undefined) return;
    const at = index.get(before.key);
    if (at === undefined) return;
    let top: number | undefined;
    if (virtual) {
      const measured = virtualizer.measurementsCache[at];
      if (measured !== undefined) top = measured.start - window.scrollY;
    } else {
      const element = elementOf(root.current, before.key);
      if (element !== undefined) top = restingTop(element);
    }
    if (top === undefined) return;
    if (Math.abs(top - before.top) > 0.5) scrollerOf(root.current).by(top - before.top);
  }, [shown, index, virtual, virtualizer]);
  // Once a change from elsewhere is in place, and the list kept its anchor: the scroll it stands at.
  useLayoutEffect(() => {
    const at = scrollerOf(root.current).at();
    for (const landing of landings.current) landing.scroll ??= at;
  }, [shown]);
  // The empty line that takes the place of the last row the person took away fades in as the row
  // folds away: one change, not a line under a row. It takes the focus its pane holds, so the ring
  // shows where the person is.
  const emptied = useCallback((line: HTMLParagraphElement | null) => {
    if (line === null) return;
    if (moved.current !== undefined) arrive(line, "dim");
    const words = line.firstElementChild;
    if (words instanceof HTMLElement) takeFromPane(words);
  }, []);
  // Then, where the page stands still: each item moves from where it stood.
  useLayoutEffect(() => {
    const change = moved.current;
    moved.current = undefined;
    if (change === undefined) return;
    shift(root.current, change.before, (key) => !change.was.index.has(key));
  }, [shown]);

  // A row an undo or a redo brought back takes the focus, when the person is in this list or its
  // pane, on the toast's Undo, or nowhere, and the row stands in view: focus elsewhere stays where
  // it is, and the page does not scroll.
  useLayoutEffect(() => {
    const was = returned.current;
    returned.current = undefined;
    const list = root.current;
    if (was === undefined || list === null) return;
    const active = document.activeElement;
    const pane = paneOf(list);
    const here =
      active === null ||
      active === document.body ||
      list.contains(active) ||
      active === pane ||
      (active.hasAttribute("data-panel-focus") && pane?.contains(active) === true) ||
      active.closest('[role="status"]') !== null;
    if (!here) return;
    const back = shown.items.find((item) => item.kind === "row" && !was.index.has(item.key));
    const row = back === undefined ? undefined : elementOf(list, back.key);
    if (row === undefined) return;
    const seen = scrollerOf(list, TOP).seen();
    const { top, bottom } = row.getBoundingClientRect();
    if (top < seen.top || bottom > seen.bottom) return;
    row.querySelector<HTMLElement>('[data-part="title"]')?.focus({ preventScroll: true });
  }, [shown]);

  // Focus requested by a key: the row is mounted (it is current), focus it and bring it into view.
  const pending = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const key = pending.current;
    if (key === undefined) return;
    pending.current = undefined;
    const at = index.get(key);
    const title = elementOf(root.current, key)?.querySelector<HTMLElement>('[data-part="title"]');
    if (at === undefined || title === null || title === undefined) return;
    title.focus({ preventScroll: virtual });
    if (virtual) virtualizer.scrollToIndex(at, { align: "auto" });
  });

  const moveTo = useCallback(
    (at: number | undefined) => {
      const item = at === undefined ? undefined : items[at];
      if (item?.kind !== "row") return;
      pending.current = item.key;
      onCurrent(item.key);
    },
    [items, onCurrent],
  );

  // The press the list holds still for ends once it has acted: after its click, or at once when it
  // makes none (cancelled, a context menu, a drag, the window left). A touch's click may come a while
  // after its release, so a touch that makes none ends when its click no longer can. The press itself moves
  // focus, so only the window's own blur counts: a listener on the window that is not capturing
  // hears no element's blur.
  const ending = useRef<{ readonly end: () => void } | undefined>(undefined);
  const release = useCallback(() => {
    ending.current?.end();
  }, []);
  useEffect(() => release, [release]);
  const hold = (pointer: string) => {
    release();
    press.current = { given: latest.current.given, items: latest.current.shown };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const after = () => {
      clearTimeout(timer);
      timer = setTimeout(end, 0);
    };
    const up = () => {
      if (pointer !== "touch") after();
      else {
        clearTimeout(timer);
        timer = setTimeout(end, TAP_CLICK_MS);
      }
    };
    const end = () => {
      clearTimeout(timer);
      ending.current = undefined;
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("click", after, true);
      for (const name of NO_CLICK) window.removeEventListener(name, end, true);
      window.removeEventListener("blur", end);
      const was = press.current;
      press.current = undefined;
      if (was !== undefined && was.items !== latest.current.live) caughtUp();
    };
    window.addEventListener("pointerup", up, true);
    window.addEventListener("click", after, true);
    for (const name of NO_CLICK) window.addEventListener(name, end, true);
    window.addEventListener("blur", end);
    ending.current = { end };
  };

  /** The press that did nothing, until its click and the double click it may start are past. */
  const refused = useRef<{ click: boolean } | undefined>(undefined);
  /**
   * Whether a press was aimed at a task that a change from elsewhere moved from under it so lately
   * that nobody could have aimed again: another task, or none, is there now. Each spot is guarded
   * once, so a second press there acts.
   */
  const displaced = (event: React.PointerEvent<HTMLDivElement>): boolean => {
    const now = clock();
    landings.current = landings.current.filter((landing) => now - landing.at < DISPLACED_MS);
    const there = (event.target as Element).closest<HTMLElement>("li[data-key]")?.dataset["key"];
    let moved = false;
    for (const landing of landings.current) {
      if (landing.scroll === undefined) continue;
      const y = event.clientY + scrollerOf(root.current).at() - landing.scroll;
      const at = landing.rows.findIndex((row) => row.top <= y && y < row.bottom);
      if (at < 0 || landing.rows[at]?.key === there) continue;
      moved = true;
      landing.rows.splice(at, 1);
    }
    return moved;
  };
  const onPointerDownCapture = (event: React.PointerEvent<HTMLDivElement>) => {
    if (displaced(event)) {
      event.preventDefault();
      event.stopPropagation();
      refused.current = { click: true };
      return;
    }
    // A click the refused press never made (it was let go elsewhere) is not this press's.
    if (refused.current !== undefined) refused.current.click = false;
    hold(event.pointerType);
  };
  const again = useRef<Event | undefined>(undefined);
  const onClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    const was = refused.current;
    if (was === undefined || event.nativeEvent === again.current) return;
    if (was.click || event.detail === 2) {
      event.preventDefault();
      event.stopPropagation();
    }
    if (was.click) was.click = false;
    else if (event.detail === 2) {
      // The press after a refused one: the browser counts the refused click, and a row takes this
      // one for a double click's second. It goes again as a first; its double click stays refused.
      const { clientX, clientY, screenX, screenY, button, buttons } = event;
      const { ctrlKey, shiftKey, altKey, metaKey } = event;
      again.current = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        detail: 1,
        ...{ clientX, clientY, screenX, screenY, button, buttons },
        ...{ ctrlKey, shiftKey, altKey, metaKey },
      });
      event.target.dispatchEvent(again.current);
      again.current = undefined;
    } else if (event.detail <= 1) refused.current = undefined;
  };
  const onDoubleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (refused.current === undefined) return;
    refused.current = undefined;
    event.preventDefault();
    event.stopPropagation();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // Anywhere in a row, a question's button included; a text field in it (the title being
    // edited) keeps its keys (keymap.ts).
    const row = target.closest("[data-key]");
    const action = row === null ? undefined : actionOf(event.nativeEvent, "list", singleKeys);
    const move = action === undefined ? undefined : MOVES[action];
    const from = current === undefined ? undefined : index.get(current);
    if (from === undefined) return;
    if (move === undefined) return;
    event.preventDefault();
    moveTo(moveFrom(items, from, move));
  };

  // Which row holds focus: it is held in place until focus leaves the list.
  const onFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset["key"];
    if (key !== focused) setFocused(key);
  };
  const onBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next === null || !event.currentTarget.contains(next)) setFocused(undefined);
  };

  // The items to draw: all of them, or the virtualiser's window.
  const drawn: { index: number; start?: number }[] = virtual
    ? virtualizer.getVirtualItems().map((v) => ({ index: v.index, start: v.start - margin }))
    : items.map((_, i) => ({ index: i }));

  const groups: GroupBucket[] = [];
  const groupsByKey = new Map<string, GroupBucket>();
  const sectionsByKey = new Map<string, SectionBucket>();
  const starts = new Map<number, number | undefined>();
  const groupItem = (key: string) => items[index.get(`g:${key}`) ?? -1] as GroupItem | undefined;
  const bucketOf = (key: string): GroupBucket => {
    let bucket = groupsByKey.get(key);
    if (bucket === undefined) {
      bucket = { key, item: groupItem(key), head: undefined, sections: [] };
      groupsByKey.set(key, bucket);
      groups.push(bucket);
    }
    return bucket;
  };
  const sectionOf = (group: GroupBucket, key: string): SectionBucket => {
    let section = sectionsByKey.get(key);
    if (section === undefined) {
      const at = index.get(key);
      const item = at === undefined ? undefined : items[at];
      section = {
        key,
        item: item?.kind === "section" ? item : undefined,
        head: undefined,
        rows: [],
      };
      sectionsByKey.set(key, section);
      group.sections.push(section);
    }
    return section;
  };
  for (const { index: i, start } of drawn) {
    const item = items[i];
    if (item === undefined) continue;
    starts.set(i, start);
    if (item.kind === "group") bucketOf(item.group.key).head = i;
    else if (item.kind === "section") sectionOf(bucketOf(item.group), item.key).head = i;
    else sectionOf(bucketOf(item.group), item.section).rows.push(i);
  }

  const position = (i: number): CSSProperties | undefined => {
    const start = starts.get(i);
    return start === undefined ? undefined : ({ "--k-y": `${String(start)}px` } as CSSProperties);
  };
  const measure = virtual ? virtualizer.measureElement : undefined;
  const titleOf = (item: GroupItem | undefined): string => {
    if (item === undefined) return "";
    if (item.group.kind === "new") return t("nav.new");
    // A task in no project is in no place.
    if (item.group.kind === "loose") return t("place.none");
    if (item.group.label !== undefined) return t(item.group.label, item.group.labelValues);
    return item.group.title ?? "";
  };
  const total = virtual ? virtualizer.getTotalSize() : undefined;

  if (shown.rows === 0 && empty !== undefined) {
    return (
      <p ref={emptied} className={styles.empty}>
        <span data-empty-line="" tabIndex={-1}>
          {empty}
        </span>
      </p>
    );
  }
  return (
    <div
      ref={root}
      className={styles.list}
      data-list=""
      data-virtual={virtual}
      style={total === undefined ? undefined : ({ "--k-h": `${String(total)}px` } as CSSProperties)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      onPointerDownCapture={onPointerDownCapture}
      onClickCapture={onClickCapture}
      onDoubleClickCapture={onDoubleClickCapture}
    >
      {groups.map((group) => {
        const title = titleOf(group.item);
        // Today's sections are `section` elements, named like every group by aria-label:
        // a virtualised list may have unmounted the heading. A flat group has no item, no heading
        // and no name: its rows are the view's own list.
        const kind = group.item?.group.kind;
        const isSection = kind === "section";
        const Wrapper = isSection ? "section" : "div";
        return (
          <Wrapper
            key={group.key}
            className={styles.group}
            role={isSection || group.item === undefined ? undefined : "group"}
            aria-label={group.item === undefined ? undefined : title}
            data-section={isSection ? group.key : undefined}
            data-folded={group.item?.group.fold?.open === false || undefined}
          >
            {group.head === undefined ? null : (
              <h2
                ref={measure}
                className={styles.head}
                data-index={group.head}
                data-key={`g:${group.key}`}
                data-first={group.item?.first}
                data-kind={group.item?.group.kind}
                style={position(group.head)}
              >
                {group.item?.group.fold === undefined ? null : (
                  <button
                    type="button"
                    className={styles.fold}
                    data-part="group-fold"
                    aria-expanded={group.item.group.fold.open}
                    aria-label={t(group.item.group.fold.open ? "nav.fold" : "nav.unfold", {
                      area: title,
                    })}
                    onClick={group.item.group.fold.toggle}
                  >
                    <ChevronIcon />
                  </button>
                )}
                {isSection || kind === "label" || group.item?.group.fold !== undefined ? null : (
                  <span
                    className={
                      group.item?.group.slot === undefined
                        ? styles.dot
                        : `${styles.dot} slot-${String(group.item.group.slot)}`
                    }
                    aria-hidden="true"
                  />
                )}
                {group.item?.group.node === undefined ? (
                  <span className={styles.name} dir="auto">
                    {title}
                  </span>
                ) : tree ? (
                  <Link
                    to="/s/$space/project/$project"
                    params={(prev: { space?: string }) => ({
                      space: prev.space ?? "",
                      project: group.item?.group.node ?? "",
                    })}
                    className={styles.name}
                    dir="auto"
                  >
                    {title}
                  </Link>
                ) : (
                  <ProjectLink
                    node={{ id: group.item.group.node, title }}
                    className={styles.name}
                  />
                )}
                {group.item?.group.line === undefined || group.item.group.line === "" ? null : (
                  <span className={styles.line} data-part="group-status">
                    {group.item.group.line}
                  </span>
                )}
                {group.item?.group.action === undefined ? null : (
                  <button
                    type="button"
                    className={styles.act}
                    data-part="group-action"
                    onClick={group.item.group.action.run}
                  >
                    {group.item.group.action.label}
                  </button>
                )}
              </h2>
            )}
            {group.sections.map((section) => (
              <div
                key={section.key}
                className={styles.section}
                role={section.item === undefined ? undefined : "group"}
                aria-label={section.item?.title}
              >
                {section.head === undefined || section.item === undefined ? null : (
                  <h3
                    ref={measure}
                    className={styles.label}
                    data-index={section.head}
                    data-key={section.key}
                    style={position(section.head)}
                  >
                    <span className={styles.name} dir="auto">
                      {section.item.title}
                    </span>
                  </h3>
                )}
                <ul className={styles.rows}>
                  {section.rows.map((i) => {
                    const item = items[i] as RowItem;
                    const start = starts.get(i);
                    return row(item, {
                      current: item.key === current,
                      ...(measure === undefined ? {} : { index: i, measure }),
                      ...(start === undefined ? {} : { start }),
                    });
                  })}
                </ul>
              </div>
            ))}
          </Wrapper>
        );
      })}
    </div>
  );
}

const defaultClock = () => performance.now();
/** What ends a press that makes no click. */
const NO_CLICK = ["pointercancel", "contextmenu", "dragstart"] as const;

function elementOf(root: HTMLElement | null, key: string): HTMLElement | undefined {
  return root?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? undefined;
}

/**
 * The row to keep in place across an update, and where it stands on screen: the focused row, or
 * else the first item in sight. Read at rest, as the place after the update is: a row
 * still moving into its place is kept where it is going. None while the list stands at its top:
 * what arrives there makes room and is seen, and the view's head stays.
 */
function readAnchor(
  root: HTMLElement | null,
  scroller: Scroller,
  focused: string | undefined,
): { key: string; top: number } | undefined {
  if (root === null || scroller.at() <= 0) return undefined;
  if (focused !== undefined) {
    const element = elementOf(root, focused);
    if (element !== undefined) return { key: focused, top: restingTop(element) };
  }
  let best: { key: string; top: number } | undefined;
  const seen = scroller.seen();
  for (const element of root.querySelectorAll<HTMLElement>("[data-key]")) {
    const key = element.dataset["key"];
    const top = restingTop(element);
    const bottom = top + element.offsetHeight;
    if (key === undefined || bottom <= seen.top || top >= seen.bottom) continue;
    if (best === undefined || top < best.top) best = { key, top };
  }
  return best;
}

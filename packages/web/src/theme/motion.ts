// The page's daily motion, on the quick values of base.css. Four movements, each with one meaning
// wherever it plays:
//
// - arrive: something comes into view where it stays: a window, a menu, the toast, or a row the
//   person added or brought back, which unfolds as the rows below make room;
// - leave: something goes. It is gone at once for the keyboard, the pointer and a screen reader;
//   only a picture of it fades where it stood, and a row's folds up as the rows below close in;
// - shift: the rows around a change the person made move from where they were to where they are;
// - answer: a control takes its new state, as the check circle when it is checked.
//
// Nothing waits for a movement: each plays over a page that is already in its new state and takes
// the next key at once. Only transform and opacity move, and only what is on screen. What changes
// from elsewhere (an agent, another device) does not move at all. Under reduced motion base.css
// makes every duration zero, and nothing here plays.
import { flushSync } from "react-dom";

type Tempo = "quick" | "move";

/** The duration and easing of a tempo, or undefined when nothing should move. */
function timing(tempo: Tempo): KeyframeAnimationOptions | undefined {
  if (typeof document === "undefined" || typeof Element.prototype.animate !== "function") {
    return undefined;
  }
  const style = getComputedStyle(document.documentElement);
  const duration = msOf(style.getPropertyValue(tempo === "quick" ? "--k-quick" : "--k-quick-move"));
  if (duration <= 0) return undefined;
  const easing = style.getPropertyValue("--k-quick-ease").trim();
  return { duration, easing: easing === "" ? "ease-out" : easing };
}

function msOf(value: string): number {
  const text = value.trim();
  const number = Number.parseFloat(text);
  if (!Number.isFinite(number)) return 0;
  return text.endsWith("ms") ? number : text.endsWith("s") ? number * 1000 : number;
}

/** What arrives, at its own scale: each comes from where it belongs. */
type Arrival = "row" | "surface" | "toast" | "dim";

const ARRIVALS: Readonly<Record<Arrival, { readonly tempo: Tempo; readonly from: Keyframe }>> = {
  // A row of a list, or a branch of a tree, unfolds from its top as fast as what is below it makes
  // room: the mirror of a row that leaves. Its element is drawn from its top (transform-origin).
  row: { tempo: "move", from: { opacity: 0, scale: "1 0" } },
  // A menu or a popover unfolds from its trigger.
  surface: { tempo: "quick", from: { opacity: 0, translate: "0 -4px" } },
  // The toast rises from the edge it stands on.
  toast: { tempo: "quick", from: { opacity: 0, translate: "0 6px" } },
  // A window or a dialog fades in with the dimmed page it stands in, and never moves: what is
  // read in it stays put from its first frame.
  dim: { tempo: "quick", from: { opacity: 0 } },
};

const AT_REST: Keyframe = { opacity: 1, translate: "0 0", scale: "1" };

export function arrive(element: Element | null | undefined, kind: Arrival): Animation | undefined {
  if (!(element instanceof HTMLElement)) return undefined;
  const { tempo, from } = ARRIVALS[kind];
  const time = timing(tempo);
  if (time === undefined) return undefined;
  const to = Object.fromEntries(Object.keys(from).map((key) => [key, AT_REST[key]]));
  return element.animate([from, to], time);
}

/** What names a thing, which its picture must not carry: it is no longer that thing. */
const NOT_COPIED = [
  "id",
  "name",
  "for",
  "role",
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "aria-live",
  "data-key",
  "data-task",
  "data-ref",
  "data-window",
  "data-part",
  "data-current",
];

/**
 * The thing is going: a picture of it, inert and hidden from assistive technology, fades where it
 * stood, while the thing itself is already gone. Call it while the element is still in the page.
 * A row of a list (`fold`) also folds up from its foot, as fast as the rows below close the gap,
 * so the two never cross.
 */
export function leave(element: Element | null | undefined, fold = false): HTMLElement | undefined {
  if (!(element instanceof HTMLElement) || !element.isConnected) return undefined;
  const time = timing(fold ? "move" : "quick");
  if (time === undefined) return undefined;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return undefined;
  const style = getComputedStyle(element);
  const picture = element.cloneNode(true) as HTMLElement;
  for (const node of [picture, ...picture.querySelectorAll("*")]) {
    for (const name of NOT_COPIED) node.removeAttribute(name);
  }
  // What a field holds now, which a copy of its markup does not carry.
  const fields = element.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    "input, textarea",
  );
  const copies = picture.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    "input, textarea",
  );
  fields.forEach((field, i) => {
    const copy = copies[i];
    if (copy === undefined) return;
    if (field instanceof HTMLInputElement && copy instanceof HTMLInputElement) {
      copy.checked = field.checked;
    }
    copy.value = field.value;
  });
  picture.inert = true;
  picture.setAttribute("aria-hidden", "true");
  picture.dataset["picture"] = "";
  const own = picture.style;
  // What it took from the page around it, which it leaves behind.
  own.font = style.font;
  own.color = style.color;
  own.direction = style.direction;
  own.position = "fixed";
  own.left = `${String(rect.left)}px`;
  own.top = `${String(rect.top)}px`;
  own.width = `${String(rect.width)}px`;
  own.height = `${String(rect.height)}px`;
  own.margin = "0";
  own.transform = "none";
  own.transformOrigin = "top";
  own.overflow = "hidden";
  own.zIndex = style.zIndex === "auto" ? "1" : style.zIndex;
  document.body.append(picture);
  const fade = picture.animate(
    fold
      ? [
          { opacity: style.opacity, scale: "1 1" },
          { opacity: 0, offset: 0.6 },
          { opacity: 0, scale: "1 0" },
        ]
      : [{ opacity: style.opacity }, { opacity: 0 }],
    { ...time, fill: "forwards" },
  );
  const gone = () => {
    picture.remove();
  };
  fade.finished.then(gone, gone);
  return picture;
}

/**
 * React Aria keeps an overlay that closes in the page until the animations on it end: one that is
 * still arriving ends at once, so the overlay goes with the key that closed it.
 */
function endOnExit(element: HTMLElement, animation: Animation | undefined): void {
  if (animation === undefined) return;
  const exits = new MutationObserver(() => {
    if (element.hasAttribute("data-exiting")) animation.finish();
  });
  exits.observe(element, { attributes: true, attributeFilter: ["data-exiting"] });
  const done = () => {
    exits.disconnect();
  };
  animation.finished.then(done, done);
}

/**
 * Refs for things that arrive when they mount and leave when they go. Each is one function for the
 * life of the page, so React calls it only when the element comes and goes.
 */
export const surfaceMotion = (element: HTMLElement | null): (() => void) | undefined => {
  if (element === null) return undefined;
  endOnExit(element, arrive(element, "surface"));
  return () => {
    leave(element);
  };
};

/** The picture of the window that left last, while it fades. */
let leftWindow: HTMLElement | undefined;
const stillLeaving = (): boolean => leftWindow?.isConnected === true;

/**
 * The dimmed page behind a window or a dialog, with the window in it. A window that opens while
 * another still fades (a new task's window that becomes the task's) takes its place at once.
 */
export const dimMotion = (element: HTMLElement | null): (() => void) | undefined => {
  if (element === null) return undefined;
  if (!stillLeaving()) endOnExit(element, arrive(element, "dim"));
  leftWindow?.remove();
  leftWindow = undefined;
  return () => {
    leftWindow = leave(element);
  };
};

/** Where each item of a list stands on screen, by its key. */
export type Places = ReadonlyMap<string, number>;

/** The way a list runs: down, as rows, or across, as a row of tabs. */
type Axis = "x" | "y";

const startOf = (rect: DOMRect, axis: Axis) => (axis === "x" ? rect.left : rect.top);
const sizeOf = (rect: DOMRect, axis: Axis) => (axis === "x" ? rect.width : rect.height);

/**
 * The items of a list or a tree (`[data-key]` under `root`) where they are seen now. A list not
 * in the page (an empty one shows its line instead) has none: what comes into it arrives.
 */
export function places(root: Element | null, axis: Axis = "y"): Places | undefined {
  if (timing("move") === undefined) return undefined;
  const found = new Map<string, number>();
  if (root === null) return found;
  for (const element of root.querySelectorAll<HTMLElement>("[data-key]")) {
    const key = element.dataset["key"];
    if (key !== undefined) found.set(key, startOf(element.getBoundingClientRect(), axis));
  }
  return found;
}

/** The shift each item is still playing, so a new one takes over from where it is. */
const shifts = new WeakMap<Element, Animation>();

/** Where an item stands on screen once the shift it may still be playing has ended. */
export const restingTop = (element: HTMLElement): number => restingAt(element, "y");

function restingAt(element: HTMLElement, axis: Axis): number {
  const at = startOf(element.getBoundingClientRect(), axis);
  return shifts.has(element) ? at - translated(element, axis) : at;
}

/** Whether a stretch of the page along `axis`, from `start` and `size` long, is on screen. */
const seen = (start: number, size: number, axis: Axis = "y") =>
  start + size > 0 && start < (axis === "x" ? window.innerWidth : window.innerHeight);

/**
 * Before a change the person made lands: each item under `root` that does not `stay` leaves. Call
 * it while the items still stand where they stood.
 */
export function parting(root: Element | null, stay: (key: string) => boolean): void {
  if (root === null || timing("quick") === undefined) return;
  for (const element of root.querySelectorAll<HTMLElement>("[data-key]")) {
    const key = element.dataset["key"];
    if (key === undefined || stay(key)) continue;
    const rect = element.getBoundingClientRect();
    if (seen(rect.top, rect.height)) leave(element, true);
  }
}

/**
 * After a change the person made: each item under `root` moves from where it stood (`before`) to
 * where it stands, and an item the change brought (`brought`) arrives. Only what is on screen
 * moves; an item that only came into the page as the list scrolled appears where it is.
 */
export function shift(
  root: Element | null,
  before: Places,
  brought: (key: string) => boolean,
  axis: Axis = "y",
): void {
  const time = timing("move");
  if (root === null || time === undefined) return;
  const moves: [HTMLElement, number][] = [];
  const arrivals: HTMLElement[] = [];
  // Every read first, then every write: one layout, whatever the length.
  for (const element of root.querySelectorAll<HTMLElement>("[data-key]")) {
    const key = element.dataset["key"];
    if (key === undefined) continue;
    const size = sizeOf(element.getBoundingClientRect(), axis);
    const at = restingAt(element, axis);
    const was = before.get(key);
    if (was === undefined) {
      if (brought(key) && seen(at, size, axis)) arrivals.push(element);
      continue;
    }
    const by = was - at;
    if (Math.abs(by) < 1 || (!seen(was, size, axis) && !seen(at, size, axis))) continue;
    moves.push([element, by]);
  }
  for (const [element, by] of moves) {
    shifts.get(element)?.cancel();
    const from = axis === "x" ? `${String(by)}px 0` : `0 ${String(by)}px`;
    const animation = element.animate([{ translate: from }, { translate: "0 0" }], time);
    shifts.set(element, animation);
    const done = () => {
      if (shifts.get(element) === animation) shifts.delete(element);
    };
    animation.finished.then(done, done);
  }
  for (const element of arrivals) arrive(element, "row");
}

function translated(element: HTMLElement, axis: Axis): number {
  const parts = getComputedStyle(element).translate.split(" ");
  const by = Number.parseFloat((axis === "x" ? parts[0] : parts[1]) ?? "0");
  return Number.isFinite(by) ? by : 0;
}

/**
 * A change the person makes in place, such as a branch of a tree that opens or closes: the items
 * under `root` move from where they stood to where the change puts them. It is made at once.
 */
export function moveWith(root: Element | null, change: () => void, axis: Axis = "y"): void {
  const before = places(root, axis);
  flushSync(change);
  if (before !== undefined) shift(root, before, () => false, axis);
}

/**
 * The check circle takes its check: the mark comes in. By its opacity alone: a scale makes
 * Chromium lift the rows below into a layer of their own, which it paints again from nothing, and
 * over a long list they show blank for a few frames.
 */
export function answer(box: Element | null | undefined): void {
  if (!(box instanceof HTMLElement)) return;
  const time = timing("quick");
  if (time === undefined) return;
  box.animate([{ opacity: 0 }, { opacity: 1 }], { ...time, pseudoElement: "::after" });
}

/**
 * Changes on their way to the page: `start` counts one until the function it returns is called and
 * a frame has passed, `waiting` says whether any is counted. A change whose request is `answered`
 * is on its way for as long as the service takes to answer.
 */
export function onTheWay(): {
  readonly start: (answered?: Promise<unknown>) => () => void;
  readonly waiting: () => boolean;
} {
  let expected = 0;
  const start = (answered?: Promise<unknown>) => {
    expected += 1;
    let over = false;
    let late: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      if (over) return;
      over = true;
      expected -= 1;
    };
    // A change that never lands stops being expected all the same, once its request is answered.
    const wait = () => {
      if (!over) late = setTimeout(end, EXPECT_MS);
    };
    if (answered === undefined) wait();
    else answered.then(wait, wait);
    return () => {
      const later = () => {
        clearTimeout(late);
        end();
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(later);
      else setTimeout(later, 0);
    };
  };
  return { start, waiting: () => expected > 0 };
}

/** The longest a change is expected to take to reach the page after its request is answered. */
const EXPECT_MS = 3_000;

const moving = onTheWay();

/**
 * A change the person made is on its way, while its request is `answered` and a moment after: until
 * the returned function is called, a list that changes moves its rows.
 */
export const expectMoves = moving.start;

/** Whether a change the person made is on its way: a list that changes now shifts its rows. */
export const movesExpected = moving.waiting;

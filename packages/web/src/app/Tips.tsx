// The page's one tooltip: the small label an element carries in `data-tip`, shown beside it once
// the mouse has stayed on it a moment, and at once when the keyboard brings focus to it. It is
// never the only way to learn what a control does: the element's accessible name, or its
// `aria-description` when the label says more than the name, carries the same words, so the label
// itself is hidden from assistive technology. Escape closes it (WCAG 1.4.13), and also what Escape
// closes where the focus is: a label is never what a person sees as open, so one press closes the
// window or the editor. The pointer may move onto a label, and it stays while the pointer is on
// either; a label is never what the pointer presses, so a click on it reaches what is under it, and
// the press takes the label away until the mouse leaves the element. Focus shows a label only where
// the browser shows the focus (`:focus-visible`) and no press came after the last key: focus the
// page moves after a click (back to a control, or onto a menu's chosen item) shows none, whatever
// an engine's `:focus-visible` says of it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import css from "./Tips.module.css";
import { classes } from "./css.ts";

const styles = classes(css, ["tip"]);

/** How long the mouse stays on an element, moving or not, before its label shows. */
const REST_MS = 500;
/** How long the label waits for the pointer to come onto it before it goes. */
const GRACE_MS = 150;
const GAP = 6;
/** Beside a tall element, clear of the resize cursor's arrows. */
const BESIDE = 14;
const MARGIN = 8;

interface Shown {
  readonly text: string;
  readonly anchor: DOMRect;
  /** Where the mouse rested, from the window's top. */
  readonly at?: number | undefined;
  /** The menu or list the element is a choice in, whose other choices the label leaves clear. */
  readonly list?: DOMRect | undefined;
}

const tipOf = (target: EventTarget | null): HTMLElement | undefined => {
  if (!(target instanceof Element)) return undefined;
  const element = target.closest<HTMLElement>("[data-tip]");
  return element === null || element.dataset["tip"] === "" ? undefined : element;
};

export function Tips() {
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  const [place, setPlace] = useState<{ left: number; top: number } | undefined>(undefined);
  const label = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** The element whose label shows, or is about to. */
    let current: HTMLElement | undefined;
    let visible = false;
    /** The label shows for keyboard focus, not for the mouse. */
    let focused = false;
    /** A press came after the last key: focus now is the pointer's. */
    let pressed = false;
    /**
     * The element the last press was on. Its label stays away while the mouse stays on it, also
     * when the element redraws its content under the resting mouse (the top field's mode button),
     * so the label never covers what the press opened.
     */
    let answered: HTMLElement | undefined;
    /** Where the mouse is: the label takes no pointer events, so its place tells. */
    let x = -1;
    let y = -1;
    /** The wait before a label the mouse left goes. */
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const onLabel = () => {
      const box = label.current?.getBoundingClientRect();
      return (
        box !== undefined && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
      );
    };
    const show = (element: HTMLElement, delay: number, byFocus = false, at?: number) => {
      clearTimeout(timer);
      current = element;
      focused = byFocus;
      timer = setTimeout(() => {
        const text = element.dataset["tip"];
        if (!element.isConnected || text === undefined || text === "") return;
        visible = true;
        const list = element.closest('[role="menu"], [role="listbox"]');
        setShown({
          text,
          anchor: element.getBoundingClientRect(),
          at,
          list: list === null || list === element ? undefined : list.getBoundingClientRect(),
        });
      }, delay);
    };
    const hide = () => {
      clearTimeout(timer);
      clearTimeout(leaving);
      leaving = undefined;
      current = undefined;
      focused = false;
      if (!visible) return;
      visible = false;
      setShown(undefined);
    };
    const onOver = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const element = tipOf(event.target);
      if (element !== answered) answered = undefined;
      else if (element !== undefined) return;
      if (element === current) return;
      // Off the element before its label came: it does not come. A label that shows goes as the
      // mouse leaves it and its element (onMove). A label focus brings is not the mouse's: the page
      // moving under a resting mouse (a menu opening) reports the mouse over something else.
      if (element === undefined) {
        if (!visible && !focused) hide();
        return;
      }
      // From one labelled element to the next, the label follows at once.
      show(element, visible ? 0 : REST_MS, false, event.clientY);
    };
    // The mouse may cross from the element to its label: the label waits a moment for it, and
    // stays while the mouse is on either.
    const onMove = (event: PointerEvent) => {
      x = event.clientX;
      y = event.clientY;
      if (event.pointerType !== "mouse" || !visible || focused || current === undefined) return;
      if (current.contains(event.target as Node) || onLabel()) {
        clearTimeout(leaving);
        leaving = undefined;
      } else {
        leaving ??= setTimeout(() => {
          leaving = undefined;
          if (!onLabel() && current?.matches(":hover") !== true) hide();
        }, GRACE_MS);
      }
    };
    const onFocus = (event: FocusEvent) => {
      const element = tipOf(event.target);
      if (
        element !== undefined &&
        element === event.target &&
        !pressed &&
        element.matches(":focus-visible")
      ) {
        show(element, 0, true);
      } else if (element === undefined || element !== current) hide();
      // Else the focus follows the mouse onto what it rests on, as in a menu: its label still comes.
    };
    const onBlur = (event: FocusEvent) => {
      if (tipOf(event.target) === current) hide();
    };
    // A press is an answer: the label of what was pressed goes.
    const onPress = (event: PointerEvent) => {
      answered = tipOf(event.target);
      pressed = true;
      hide();
    };
    // A key on the element is an answer too, and may move it (the arrows on an edge): its label
    // goes, and comes back where the element is on the next hover or focus.
    const onKey = (event: KeyboardEvent) => {
      pressed = false;
      if (!visible) return;
      if (event.key === "Escape" || current?.contains(event.target as Node) === true) hide();
    };
    const onScroll = () => {
      const element = current;
      const byFocus = focused;
      hide();
      // The page moved, and the mouse may rest on the same element still: no pointer event tells
      // of that, so its label comes after the rest, as if the mouse had just arrived. A label of
      // the focused control comes back at once where the control is now (a window's column
      // scrolls a control the keyboard reaches into view).
      if (element === undefined) return;
      if (byFocus && element === document.activeElement) show(element, 0, true);
      else if (!byFocus && element.matches(":hover")) show(element, REST_MS);
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("focusout", onBlur);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      clearTimeout(timer);
      clearTimeout(leaving);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("focusout", onBlur);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  // Below its element, or above when there is no room; beside an element as tall as an edge that
  // drags a width, toward the window's middle, where the mouse rests on it. A choice's label stands
  // clear of its menu, so the person reads the next choice while it shows: beside the menu at the
  // choice's height, or below or above the whole menu where neither side has room. Never past the
  // window's edges.
  useLayoutEffect(() => {
    const element = label.current;
    if (shown === undefined || element === null) {
      setPlace(undefined);
      return;
    }
    const { width, height } = element.getBoundingClientRect();
    const { anchor, at, list } = shown;
    let left: number;
    let top: number;
    const fits = (room: number) => room >= width + BESIDE + MARGIN;
    if (list !== undefined && (fits(window.innerWidth - list.right) || fits(list.left))) {
      left = fits(window.innerWidth - list.right)
        ? list.right + BESIDE
        : list.left - BESIDE - width;
      top = anchor.top + anchor.height / 2 - height / 2;
    } else if (list !== undefined) {
      const below = list.bottom + GAP;
      left = anchor.left + anchor.width / 2 - width / 2;
      top = below + height > window.innerHeight - MARGIN ? list.top - GAP - height : below;
    } else if (anchor.height > window.innerHeight / 2) {
      const toLeft = anchor.left > window.innerWidth - anchor.right;
      left = toLeft ? anchor.left - BESIDE - width : anchor.right + BESIDE;
      top = (at ?? anchor.top + anchor.height / 2) - height / 2;
    } else {
      const below = anchor.bottom + GAP;
      left = anchor.left + anchor.width / 2 - width / 2;
      top = below + height > window.innerHeight - MARGIN ? anchor.top - GAP - height : below;
    }
    setPlace({
      left: Math.min(Math.max(MARGIN, left), window.innerWidth - MARGIN - width),
      top: Math.min(Math.max(MARGIN, top), window.innerHeight - MARGIN - height),
    });
  }, [shown]);

  if (shown === undefined) return null;
  return (
    <div
      ref={label}
      className={styles.tip}
      role="tooltip"
      aria-hidden="true"
      data-placed={place !== undefined}
      style={place === undefined ? undefined : { left: place.left, top: place.top }}
    >
      {shown.text}
    </div>
  );
}

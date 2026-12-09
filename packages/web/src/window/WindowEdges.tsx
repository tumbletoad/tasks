// The width of the floating windows (a task, a project, a routine, a new one), which the person drags
// at either side edge: kept for this browser on this computer, like the side menu's, so every such
// window opens at it. The window stays centred, so its width changes by twice the pointer's travel.
// What shows is the kept width within the room the browser window has now; the kept width stays the
// person's when the browser window narrows and widens again.
import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { classes } from "../app/css.ts";
import { useViewportWidth } from "../app/viewport.ts";
import { useT } from "../i18n/intl.tsx";
import { browserKept } from "../kept.ts";
import css from "./Window.module.css";

const styles = classes(css, ["edge"]);

/**
 * In CSS pixels: the narrowest where the header's path, the chips and the prompt bar still stand on
 * their lines, the usual, and the widest that still reads as one window over the page.
 */
const LEAST = 560;
export const WINDOW_USUAL = 1040;
const MOST = 1400;
/** The room the overlay keeps on each side of a window. */
const MARGIN = 24;
/** An arrow key's step, on whose grid the three widths above lie, so the keys reach each of them. */
const STEP = 40;

const NAME = "window.width";

/** The custom property the window's width is drawn from (Window.module.css, Toast.module.css). */
export const WIDTH_PROPERTY = "--k-window-width";

const within = (width: number, most: number): number =>
  Math.round(Math.min(most, Math.max(LEAST, width)));

/** The kept width, or the usual one: anything read back that is not a width in bounds is dropped. */
function readWindowWidth(): number {
  const value = Number(browserKept.read(NAME));
  return Number.isFinite(value) ? within(value, MOST) : WINDOW_USUAL;
}

export interface WindowWidth {
  /** The person's width, whatever room the browser window has now. */
  readonly kept: number;
  /** Keeps `width`, within bounds, for every window from now on. */
  readonly set: (width: number) => void;
  /** Back to the usual width, and nothing kept. */
  readonly reset: () => void;
}

export function useWindowWidth(): WindowWidth {
  const [kept, setKept] = useState(readWindowWidth);
  const set = useCallback((width: number) => {
    const next = within(width, MOST);
    setKept(next);
    browserKept.keep(NAME, String(next));
  }, []);
  const reset = useCallback(() => {
    setKept(WINDOW_USUAL);
    browserKept.keep(NAME, undefined);
  }, []);
  return { kept, set, reset };
}

/**
 * The window's two side edges. Dragged, the width follows the pointer; a double click brings back
 * the usual width. The end edge is the separator the keyboard and a screen reader find: the arrow
 * keys move it in steps, Home and End go to the bounds. The start edge is its twin for the pointer.
 * While a drag runs only the modal's own custom property changes, once per pointer event, so nothing
 * else on the page is laid out again until the width is let go.
 */
export function WindowEdges({
  width,
  modal,
}: {
  readonly width: WindowWidth;
  readonly modal: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const most = Math.min(MOST, useViewportWidth() - 2 * MARGIN);
  const shown = within(width.kept, most);
  const separator = useRef<HTMLDivElement>(null);
  // Where the drag started and which edge moves, and where the pointer took it.
  const drag = useRef<
    { readonly x: number; readonly from: number; readonly side: 1 | -1; to?: number } | undefined
  >(undefined);

  const end = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (held === undefined) return;
    drag.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    // Only a drag that ended at another width, on an edge still shown, is the person's new width: a
    // press, or a pull the app's window had no room for, keeps the width kept before.
    if (held.to !== undefined && held.to !== held.from && event.currentTarget.checkVisibility()) {
      width.set(held.to);
    }
    modal.current?.style.removeProperty(WIDTH_PROPERTY);
    modal.current?.removeAttribute("data-resizing");
  };

  const pointer = (side: 1 | -1) => ({
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      // No text is selected while the pointer is held; the separator takes the focus the browser
      // then does not give, so the arrow keys move it next.
      event.preventDefault();
      separator.current?.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, from: shown, side };
      modal.current?.setAttribute("data-resizing", "");
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      const held = drag.current;
      if (held === undefined) return;
      // A button let go where the page heard no release (outside the window), or the app's window
      // narrowed until the window is the whole screen and its edge is gone: the drag is over.
      if (event.buttons === 0 || !event.currentTarget.checkVisibility()) {
        end(event);
        return;
      }
      held.to = within(held.from + 2 * held.side * (event.clientX - held.x), most);
      modal.current?.style.setProperty(WIDTH_PROPERTY, `${String(held.to)}px`);
      separator.current?.setAttribute("aria-valuenow", String(held.to));
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onDoubleClick: width.reset,
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const to =
      event.key === "ArrowRight"
        ? (Math.floor(shown / STEP) + 1) * STEP
        : event.key === "ArrowLeft"
          ? (Math.ceil(shown / STEP) - 1) * STEP
          : event.key === "Home"
            ? LEAST
            : event.key === "End"
              ? most
              : undefined;
    if (to === undefined) return;
    event.preventDefault();
    width.set(within(to, most));
  };

  const tip = t("window.widthTip");
  return (
    <>
      <div className={styles.edge} data-side="start" data-tip={tip} aria-hidden {...pointer(-1)} />
      <div
        ref={separator}
        className={styles.edge}
        data-side="end"
        data-tip={tip}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("window.width")}
        aria-description={tip}
        aria-valuemin={LEAST}
        aria-valuemax={most}
        aria-valuenow={shown}
        tabIndex={0}
        onKeyDown={onKeyDown}
        {...pointer(1)}
      />
    </>
  );
}

// The side menu's width, which the person drags at its right edge: kept for this browser on this
// computer, like the folds, so a reload and a restart show it as it was left. The bounds keep the
// menu readable and leave the list its own readable width, also when the window narrows after: the
// kept width stays the person's, and what shows is that width within today's bounds.
import {
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useT } from "../i18n/intl.tsx";
import { browserKept, type Kept } from "../kept.ts";
import { classes } from "./css.ts";
import css from "./Shell.module.css";

const styles = classes(css, ["edge"]);

/** In CSS pixels: the narrowest that still reads, the usual, and the widest at any window size. */
export const SIDEBAR_LEAST = 208;
export const SIDEBAR_USUAL = 260;
export const SIDEBAR_MOST = 440;
/** The room the list keeps beside the menu, its gutters included. */
const LIST_LEAST = 640;
/** An arrow key's step. */
const STEP = 16;

const NAME = "sidebar.width";

/** The widest the menu may be in a window `viewport` wide. */
export const widestIn = (viewport: number): number =>
  Math.max(SIDEBAR_LEAST, Math.min(SIDEBAR_MOST, Math.floor(viewport) - LIST_LEAST));

const within = (width: number, most: number): number =>
  Math.round(Math.min(most, Math.max(SIDEBAR_LEAST, width)));

/** The kept width, or the usual one: anything read back that is not a width in bounds is dropped. */
export function readSidebarWidth(kept: Kept = browserKept): number {
  const value = Number(kept.read(NAME));
  return Number.isFinite(value) ? within(value, SIDEBAR_MOST) : SIDEBAR_USUAL;
}

function subscribeToViewport(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
  };
}

const viewportWidth = () => window.innerWidth;

export interface SidebarWidth {
  /** What shows: the person's width within the window's bounds. */
  readonly width: number;
  readonly most: number;
  /** Shows `width`, within bounds; `keep` also keeps it for the next visit. */
  readonly set: (width: number, keep: boolean) => void;
  /** Back to the usual width, and nothing kept. */
  readonly reset: () => void;
}

export function useSidebarWidth(): SidebarWidth {
  const [chosen, setChosen] = useState(readSidebarWidth);
  const most = widestIn(useSyncExternalStore(subscribeToViewport, viewportWidth));
  const set = useCallback(
    (width: number, keep: boolean) => {
      const next = within(width, most);
      setChosen(next);
      if (keep) browserKept.keep(NAME, String(next));
    },
    [most],
  );
  const reset = useCallback(() => {
    setChosen(SIDEBAR_USUAL);
    browserKept.keep(NAME, undefined);
  }, []);
  return { width: within(chosen, most), most, set, reset };
}

/**
 * The handle on the menu's right edge: dragged, the width follows the pointer; a double click
 * brings back the usual width; focused, the arrow keys move it and Home and End go to the bounds.
 */
export function SidebarEdge({
  sidebar,
  onDragging,
}: {
  readonly sidebar: SidebarWidth;
  readonly onDragging: (dragging: boolean) => void;
}) {
  const t = useT();
  const { width, most, set, reset } = sidebar;
  // Where the drag started: the width moves by what the pointer moved, so it never jumps to it.
  // `to` is there once the pointer moved: a press that did not move keeps nothing, so the person's
  // width outlives a click while the window holds the menu narrower.
  const drag = useRef<{ readonly x: number; readonly from: number; to?: number } | undefined>(
    undefined,
  );

  const end = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (held === undefined) return;
    drag.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (held.to !== undefined) set(held.to, true);
    onDragging(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const to =
      event.key === "ArrowLeft"
        ? width - STEP
        : event.key === "ArrowRight"
          ? width + STEP
          : event.key === "Home"
            ? SIDEBAR_LEAST
            : event.key === "End"
              ? most
              : undefined;
    if (to === undefined) return;
    event.preventDefault();
    set(to, true);
  };

  return (
    <div
      className={styles.edge}
      role="separator"
      aria-orientation="vertical"
      aria-label={t("nav.width")}
      aria-valuemin={SIDEBAR_LEAST}
      aria-valuemax={most}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // No text is selected while the pointer is held; the handle takes the focus the browser
        // then does not give it, so the arrow keys move it next.
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, from: width };
        onDragging(true);
      }}
      onPointerMove={(event) => {
        const held = drag.current;
        if (held === undefined) return;
        // A button let go where the page heard no release (outside the window): the drag is over.
        if (event.buttons === 0) {
          end(event);
          return;
        }
        held.to = held.from + event.clientX - held.x;
        set(held.to, false);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={reset}
      onKeyDown={onKeyDown}
    />
  );
}

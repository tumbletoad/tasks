// The width of the floating windows (a task, a project, a routine, a new one), which the person drags
// at either side edge (app/Edge.tsx): kept for this browser on this computer, like the side menu's,
// so every such window opens at it. The window stays centred, so its width changes by twice the
// pointer's travel.
// What shows is the kept width within the room the browser window has now; the kept width stays the
// person's when the browser window narrows and widens again.
import { useCallback, useRef, useState, type RefObject } from "react";
import { classes } from "../app/css.ts";
import { edgeClass, Separator, useEdgeDrag } from "../app/Edge.tsx";
import { useViewportWidth } from "../app/viewport.ts";
import { useT } from "../i18n/intl.tsx";
import { usePanel } from "../panel/context.ts";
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
 * The window's two side edges. The end edge is the separator the keyboard and a screen reader find;
 * the start edge is its twin for the pointer. While a drag runs only the modal's own custom property
 * changes, once per pointer event, so nothing else on the page is laid out again until the width is
 * let go.
 */
export function WindowEdges({
  width,
  modal,
}: {
  readonly width: WindowWidth;
  readonly modal: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  // The room is the page's less the side panel beside the main view.
  const panel = usePanel();
  const aside = panel?.mode === "beside" ? panel.width : 0;
  const most = Math.min(MOST, useViewportWidth() - aside - 2 * MARGIN);
  const shown = within(width.kept, most);
  const separator = useRef<HTMLDivElement>(null);
  const drag = (side: 1 | -1) => ({
    width: shown,
    focus: separator,
    onMove: (from: number, dx: number) => {
      const to = within(from + 2 * side * dx, most);
      modal.current?.style.setProperty(WIDTH_PROPERTY, `${String(to)}px`);
      separator.current?.setAttribute("aria-valuenow", String(to));
      return to;
    },
    onEnd: (to: number | undefined) => {
      modal.current?.style.removeProperty(WIDTH_PROPERTY);
      // React writes the value only when the width it draws changes, and a drag that keeps
      // nothing leaves that width as it was.
      if (to === undefined) separator.current?.setAttribute("aria-valuenow", String(shown));
      else width.set(to);
    },
    onReset: width.reset,
  });
  const start = useEdgeDrag(drag(-1));
  const end = useEdgeDrag(drag(1));

  const tip = t("window.widthTip");
  return (
    <>
      <div
        className={`${edgeClass} ${styles.edge}`}
        data-side="start"
        data-tip={tip}
        aria-hidden
        {...start}
      />
      <Separator
        ref={separator}
        className={styles.edge}
        data-side="end"
        label={t("window.width")}
        tip={tip}
        least={LEAST}
        most={most}
        now={shown}
        less={(Math.ceil(shown / STEP) - 1) * STEP}
        more={(Math.floor(shown / STEP) + 1) * STEP}
        onKey={(to) => {
          width.set(within(to, most));
        }}
        {...end}
      />
    </>
  );
}

// The side menu's width, which the person drags at its right edge (Edge.tsx): kept for this browser on this
// computer, like the folds, so a reload and a restart show it as it was left. The bounds keep the
// menu readable and leave the list its own readable width, also when the window narrows after: the
// kept width stays the person's, and what shows is that width within today's bounds.
import { useCallback, useState } from "react";
import { useT } from "../i18n/intl.tsx";
import { browserKept, type Kept } from "../kept.ts";
import { classes } from "./css.ts";
import { Separator, useEdgeDrag } from "./Edge.tsx";
import css from "./Shell.module.css";
import { useViewportWidth } from "./viewport.ts";

const styles = classes(css, ["edge"]);

/** In CSS pixels: the narrowest that still reads, the usual, and the widest at any window size. */
const SIDEBAR_LEAST = 208;
const SIDEBAR_USUAL = 260;
const SIDEBAR_MOST = 440;
/** The room the list keeps beside the menu, its gutters included. */
const LIST_LEAST = 640;
/** An arrow key's step. */
const STEP = 16;

const NAME = "sidebar.width";

/** The widest the menu may be in a window `viewport` wide. */
const widestIn = (viewport: number): number =>
  Math.max(SIDEBAR_LEAST, Math.min(SIDEBAR_MOST, Math.floor(viewport) - LIST_LEAST));

const within = (width: number, most: number): number =>
  Math.round(Math.min(most, Math.max(SIDEBAR_LEAST, width)));

/** The kept width, or the usual one: anything read back that is not a width in bounds is dropped. */
function readSidebarWidth(kept: Kept = browserKept): number {
  const value = Number(kept.read(NAME));
  return Number.isFinite(value) ? within(value, SIDEBAR_MOST) : SIDEBAR_USUAL;
}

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
  const most = widestIn(useViewportWidth());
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

/** The handle on the menu's right edge. */
export function SidebarEdge({
  sidebar,
  onDragging,
}: {
  readonly sidebar: SidebarWidth;
  readonly onDragging: (dragging: boolean) => void;
}) {
  const t = useT();
  const { width, most, set, reset } = sidebar;
  const drag = useEdgeDrag({
    width,
    onStart: () => {
      onDragging(true);
    },
    onMove: (from, dx) => {
      set(from + dx, false);
      return from + dx;
    },
    onEnd: (to) => {
      if (to !== undefined) set(to, true);
      onDragging(false);
    },
    onReset: reset,
  });
  return (
    <Separator
      className={styles.edge}
      label={t("nav.width")}
      tip={t("nav.widthTip")}
      least={SIDEBAR_LEAST}
      most={most}
      now={width}
      less={width - STEP}
      more={width + STEP}
      onKey={(to) => {
        set(to, true);
      }}
      {...drag}
    />
  );
}

// The side menu's width, which the person drags at its right edge (Edge.tsx): kept for this browser on this
// computer, like the folds, so a reload and a restart show it as it was left. The bounds keep the
// menu readable and leave the list its own readable width, also when the window narrows after: the
// kept width stays the person's, and what shows is that width within today's bounds.
import { useState, type Dispatch, type SetStateAction } from "react";
import { useT } from "../i18n/intl.tsx";
import { browserKept, type Kept } from "../kept.ts";
import { classes } from "./css.ts";
import { Separator, useEdgeDrag } from "./Edge.tsx";
import css from "./Shell.module.css";

const styles = classes(css, ["edge"]);

/** In CSS pixels: the narrowest that still reads, the usual, and the widest at any window size. */
export const SIDEBAR_LEAST = 208;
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
  /** What shows: the person's width within the window's bounds, and beside the panel within its. */
  readonly width: number;
  /** The person's width within the window's bounds alone: what a drag or a key starts from. */
  readonly own: number;
  readonly most: number;
  /**
   * Makes `width` the person's, within the window's bounds; `keep` also keeps it for the next
   * visit. The panel beside it bounds only what shows.
   */
  readonly set: (width: number, keep: boolean) => void;
  /** Back to the usual width, and nothing kept. */
  readonly reset: () => void;
}

type Choice = readonly [number, Dispatch<SetStateAction<number>>];

/** The person's width for the side menu, as kept, before any bounds. */
export const useSidebarChoice = (): Choice => useState(readSidebarWidth);

/** The side menu's width in a page `page` wide, beside a panel `beside` wide at its end, or none. */
export function sidebarWidth([chosen, setChosen]: Choice, page: number, beside = 0): SidebarWidth {
  const most = widestIn(page - beside);
  const widest = widestIn(page);
  return {
    width: within(chosen, most),
    own: within(chosen, widest),
    most,
    set: (width, keep) => {
      const next = within(width, widest);
      setChosen(next);
      if (keep) browserKept.keep(NAME, String(next));
    },
    reset: () => {
      setChosen(SIDEBAR_USUAL);
      browserKept.keep(NAME, undefined);
    },
  };
}

/** The handle on the menu's right edge. */
export function SidebarEdge({ sidebar }: { readonly sidebar: SidebarWidth }) {
  const t = useT();
  const { width, own, most, set, reset } = sidebar;
  const drag = useEdgeDrag({
    width: own,
    onMove: (from, dx) => {
      set(from + dx, false);
      return from + dx;
    },
    onEnd: (to) => {
      if (to !== undefined) set(to, true);
    },
    onReset: reset,
  });
  return (
    <Separator
      className={styles.edge}
      data-side="end"
      label={t("nav.width")}
      tip={t("nav.widthTip")}
      least={SIDEBAR_LEAST}
      most={most}
      now={width}
      less={own - STEP}
      more={own + STEP}
      onKey={(to) => {
        set(to, true);
      }}
      {...drag}
    />
  );
}

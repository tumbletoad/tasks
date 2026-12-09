// An edge the person drags to set a width: the side menu's, a window's. The drag follows the pointer
// from where it pressed, so the width never jumps to it; a double click brings back the usual width.
// The separator is what the keyboard and a screen reader find: the arrow keys move it a step, Home
// and End go to the bounds.
import {
  useRef,
  type ComponentProps,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import css from "./Edge.module.css";

/** The handle's look, for an edge that is not the separator: a twin for the pointer. */
export const edgeClass = css.edge ?? "";

interface Drag {
  /** The width the drag starts from. */
  readonly width: number;
  /** The pointer went down on the edge. */
  readonly onStart?: () => void;
  /** The pointer is `dx` from where it pressed: shows the width that follows from `from`, and returns it. */
  readonly onMove: (from: number, dx: number) => number;
  /**
   * The drag is over. `to` is the person's new width; undefined for a press, a drag back to where
   * it began, or an edge that is no longer shown (the app's window narrowed until it went), which
   * all keep the width kept before.
   */
  readonly onEnd: (to: number | undefined) => void;
  readonly onReset: () => void;
  /** What takes the focus on a press, when not the edge itself: the separator, for its twin. */
  readonly focus?: RefObject<HTMLElement | null>;
}

type Handlers = Pick<
  ComponentProps<"div">,
  | "onPointerDown"
  | "onPointerMove"
  | "onPointerUp"
  | "onPointerCancel"
  | "onLostPointerCapture"
  | "onDoubleClick"
>;

/** The pointer's handlers for an edge. */
export function useEdgeDrag({ width, onStart, onMove, onEnd, onReset, focus }: Drag): Handlers {
  const drag = useRef<{ readonly x: number; readonly from: number; to?: number } | undefined>(
    undefined,
  );

  const end = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (held === undefined) return;
    drag.current = undefined;
    event.currentTarget.removeAttribute("data-held");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const moved = held.to !== undefined && held.to !== held.from;
    onEnd(moved && event.currentTarget.checkVisibility() ? held.to : undefined);
  };

  return {
    onPointerDown: (event) => {
      if (event.button !== 0) return;
      // No text is selected while the pointer is held; the separator takes the focus the browser
      // then does not give, so the arrow keys move it next.
      event.preventDefault();
      (focus?.current ?? event.currentTarget).focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.setAttribute("data-held", "");
      drag.current = { x: event.clientX, from: width };
      onStart?.();
    },
    onPointerMove: (event) => {
      const held = drag.current;
      if (held === undefined) return;
      // A button let go where the page heard no release (outside the window), or the edge is gone:
      // the drag is over.
      if (event.buttons === 0 || !event.currentTarget.checkVisibility()) {
        end(event);
        return;
      }
      held.to = onMove(held.from, event.clientX - held.x);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onDoubleClick: onReset,
  };
}

/** A vertical separator that sets a width: `less` and `more` are where the arrow keys take it. */
export function Separator({
  label,
  tip,
  least,
  most,
  now,
  less,
  more,
  onKey,
  className,
  ...div
}: Omit<ComponentProps<"div">, "onKeyDown"> & {
  readonly label: string;
  readonly tip: string;
  readonly least: number;
  readonly most: number;
  readonly now: number;
  readonly less: number;
  readonly more: number;
  /** A key asked for the width `to`, which may lie out of bounds. */
  readonly onKey: (to: number) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const to =
      event.key === "ArrowLeft"
        ? less
        : event.key === "ArrowRight"
          ? more
          : event.key === "Home"
            ? least
            : event.key === "End"
              ? most
              : undefined;
    if (to === undefined) return;
    event.preventDefault();
    onKey(to);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-description={tip}
      data-tip={tip}
      aria-valuemin={least}
      aria-valuemax={most}
      aria-valuenow={now}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={className === undefined ? edgeClass : `${edgeClass} ${className}`}
      {...div}
    />
  );
}

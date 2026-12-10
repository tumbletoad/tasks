// The one fold of a long text in a task's window: the description, what was asked of an agent, and
// what it answered or asked. The text folds at ten lines (`--fold` on `.fold`) until More.
import { useCallback, useState, type ReactNode, type RefCallback } from "react";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import css from "./Task.module.css";

const styles = classes(css, ["fold", "more"]);

export interface Fold {
  /** Spread on the box that holds the words as its one child. */
  readonly box: {
    readonly ref: RefCallback<HTMLDivElement>;
    readonly className: string;
    readonly "data-clamped": boolean;
  };
  /** More or Less, where the text is long enough to fold. */
  readonly more: ReactNode;
}

export function useFold(): Fold {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const ref = useCallback((element: HTMLDivElement | null) => {
    const words = element?.firstElementChild ?? null;
    if (element === null || words === null) return;
    const measure = () => {
      // Folded only when half a line or more would be hidden: a line drawn a little taller than
      // the rest (inline code, a list's bullet in Firefox) is no reason for More.
      const style = getComputedStyle(element);
      const lines = Number(style.getPropertyValue("--fold")) + 0.5;
      setLong(words.getBoundingClientRect().height > lines * parseFloat(style.lineHeight));
    };
    measure();
    // The words' own size, which the fold does not cap: it changes with the text, a picture that
    // loads or fails and a window of another width.
    const observer = new ResizeObserver(measure);
    observer.observe(words);
    return () => {
      observer.disconnect();
    };
  }, []);
  return {
    box: { ref, className: styles.fold, "data-clamped": long && !open },
    more:
      long || open ? (
        <button
          type="button"
          className={styles.more}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {t(open ? "task.less" : "task.more")}
        </button>
      ) : null,
  };
}

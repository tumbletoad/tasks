// The one fold of a long text in a task's window: the description, what was asked of an agent, and
// what it answered or asked. The text folds at ten lines (`--fold` on `.fold`) until More, and the
// fold ends on a whole line.
import { useCallback, useState, type CSSProperties, type ReactNode, type RefCallback } from "react";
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
    readonly style: CSSProperties | undefined;
  };
  /** More or Less, where the text is long enough to fold. */
  readonly more: ReactNode;
}

/**
 * Where a fold of `room` pixels ends so that it cuts no line of `words`: at the bottom of the last
 * line or picture that ends within the room, or, when a line crosses the room's end, above that
 * line. The room counts ten plain lines; a paragraph's break, a list's marker in Firefox, inline
 * code and a heading make lines taller or further apart. A picture is no line: one that crosses
 * the room's end is cut there (undefined: the room itself).
 */
function wholeLines(words: Element, room: number, line: number): number | undefined {
  const top = words.getBoundingClientRect().top;
  // A line's box ends below its letters by half the room the line height leaves them.
  const from = (box: DOMRect, below = 0) => ({
    top: box.top - top,
    bottom: box.bottom - top,
    end: box.bottom - top + below,
  });
  const range = document.createRange();
  const lines: { readonly top: number; readonly bottom: number; readonly end: number }[] = [];
  const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) {
      if (box.height > 0) lines.push(from(box, Math.max(0, (line - box.height) / 2)));
    }
  }
  const pictures = [...words.querySelectorAll("img, [data-part='placed']")].map((picture) =>
    from(picture.getBoundingClientRect()),
  );
  const crosses = (box: { readonly top: number; readonly bottom: number }) =>
    box.top < room - 0.5 && box.bottom > room + 0.5;
  const cut = lines.find(crosses);
  if (cut === undefined && pictures.some(crosses)) return undefined;
  const limit = (cut?.top ?? room) + 0.5;
  const above = [...lines, ...pictures].filter((box) => box.bottom <= limit);
  return above.length === 0 ? undefined : Math.min(limit, Math.max(...above.map((box) => box.end)));
}

export function useFold(): Fold {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const [end, setEnd] = useState<number | undefined>(undefined);
  const ref = useCallback((element: HTMLDivElement | null) => {
    const words = element?.firstElementChild ?? null;
    if (element === null || words === null) return;
    const measure = () => {
      // Folded only when half a line or more would be hidden: a line drawn a little taller than
      // the rest (inline code, a list's bullet in Firefox) is no reason for More.
      const style = getComputedStyle(element);
      const line = parseFloat(style.lineHeight);
      const lines = Number(style.getPropertyValue("--fold"));
      const folds = words.getBoundingClientRect().height > (lines + 0.5) * line;
      setLong(folds);
      setEnd(folds ? wholeLines(words, lines * line, line) : undefined);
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
    box: {
      ref,
      className: styles.fold,
      "data-clamped": long && !open,
      style: end === undefined ? undefined : ({ "--folded": `${String(end)}px` } as CSSProperties),
    },
    more: long ? (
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

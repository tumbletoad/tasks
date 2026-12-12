// The toast: one at a time, at the foot of the side menu's column (of the screen when narrow), a
// short past-tense sentence and its action; after an Undo or a Redo, Undo and Redo side by side. A
// toast that names a task or a routine says what happened on one line and the name under it. A new one replaces the old;
// the replaced step stays undoable with Ctrl+Z. Undo toasts last 6 s and plain ones 2.5 s, or as long as their sentence takes to read,
// and errors stay until they are dismissed. A timer pauses while the pointer or focus is on the
// toast. F6 moves focus to its action, and focus goes back where it was once the action ran or
// Escape left the toast.
//
// The region is always in the page (a polite live region must exist before what it announces), and
// the toast's words are formatted here from message IDs: the edits controller holds no text.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../i18n/intl.tsx";
import { is } from "../keys/keymap.ts";
import { paneOf } from "../list/reach.ts";
import type { Msg } from "../row/model.ts";
import { namesMachine, sayMsg } from "../row/say.ts";
import type { ToastAction, ToastKind } from "../edit/edits.ts";
import { arrive, leave } from "../theme/motion.ts";
import { classes } from "./css.ts";
import css from "./Toast.module.css";

const styles = classes(css, ["toast", "words", "text", "thing", "action", "dismiss"]);

/** The least each kind stays: errors until dismissed. */
const LASTS: Readonly<Record<ToastKind, number | undefined>> = {
  undo: 6_000,
  info: 2_500,
  error: undefined,
};
/** Time to read one character of a toast: a little slower than an adult reads, since it comes unasked. */
const READ_MS = 60;
/** The longest a toast stays by itself. */
const MOST_MS = 12_000;

/** How long a toast of `kind` saying `text` stays, in ms; undefined: until it is dismissed. */
export function lastsFor(kind: ToastKind, text: string): number | undefined {
  const least = LASTS[kind];
  return least === undefined
    ? undefined
    : Math.max(least, Math.min(text.length * READ_MS, MOST_MS));
}

export interface Shown {
  readonly key: number;
  readonly kind: ToastKind;
  readonly text: string | Msg;
  readonly action?: ToastAction;
  readonly second?: ToastAction;
  /** Kept until it is closed, in the plain look: its action is the only way back to something. */
  readonly stays?: boolean;
  /** It outlives the next change of view (Shell.tsx). */
  readonly outlives?: boolean;
}

export interface ToastHandle {
  /** Focus the action (F6). Returns whether there was one. */
  readonly focusAction: () => boolean;
}

export function Toast({
  toast,
  onDone,
  handle,
}: {
  readonly toast: Shown | undefined;
  readonly onDone: (key: number) => void;
  readonly handle: { current: ToastHandle | undefined };
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  /** Where focus was before F6 or a press took it to the toast, and the pane it stood in. */
  const back = useRef<{ readonly element: Element | null; readonly pane: HTMLElement | null }>(
    undefined,
  );
  /** Where the focus is now, for it to go back to after the toast's action: F6 or a press there. */
  const remember = () => {
    const now = document.activeElement;
    if (box.current?.contains(now) === true) return;
    back.current = { element: now, pane: paneOf(now) };
  };
  const [held, setHeld] = useState(false);

  handle.current = {
    focusAction: () => {
      const action = box.current?.querySelector<HTMLButtonElement>(
        '[data-part="toast-action"]:enabled',
      );
      if (action === null || action === undefined) return false;
      remember();
      action.focus();
      return true;
    },
  };

  const text =
    toast === undefined ? "" : typeof toast.text === "string" ? toast.text : sayMsg(t, toast.text);
  // What the toast names (a task's or a routine's title), under what happened: a message carries it
  // in its `thing`, which its own words leave out.
  const named = typeof toast?.text === "string" ? undefined : toast?.text.values?.["thing"];
  const thing =
    named === undefined || typeof named === "number"
      ? undefined
      : typeof named === "string"
        ? named
        : sayMsg(t, named);

  // The tip says the toast's words whole, so only once they are cut: a sentence past its three lines,
  // or a name past its one. Words that fit are said once.
  const words = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = words.current;
    if (element === null) {
      setCut(false);
      return;
    }
    const measure = () => {
      setCut(
        [...element.children].some(
          (part) =>
            part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1,
        ),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [text, thing]);

  // The toast's own timer: restarted for each toast, paused while held.
  const lasts =
    toast === undefined || toast.stays === true ? undefined : lastsFor(toast.kind, text);
  const key = toast?.key;
  useEffect(() => {
    if (key === undefined || lasts === undefined || held) return;
    const timer = setTimeout(() => {
      onDone(key);
    }, lasts);
    return () => {
      clearTimeout(timer);
    };
  }, [key, lasts, held, onDone]);

  // It arrives when there was none, and leaves from where it stood while the page still shows it.
  // One that replaces another changes in place.
  const shown = toast !== undefined;
  const wasShown = useRef(false);
  // Read during render, while the toast still stands: this holds only while the page renders
  // synchronously; a transition, Suspense or a deferred value would move it into the commit.
  if (wasShown.current && !shown) leave(box.current);
  wasShown.current = shown;
  useLayoutEffect(() => {
    if (shown) arrive(box.current, "toast");
  }, [shown]);

  const returnFocus = useCallback(() => {
    const was = back.current;
    back.current = undefined;
    if (!(box.current?.contains(document.activeElement) ?? false)) return;
    if (was?.element instanceof HTMLElement && was.element.isConnected) was.element.focus();
    else if (was?.pane?.isConnected === true) was.pane.focus();
    else document.getElementById("main")?.focus();
  }, []);
  // Above a window over the page (window/Window.tsx): its Undo is pressed, and F6 reaches it,
  // while the window is open.
  return (
    <div
      ref={box}
      className={styles.toast}
      data-react-aria-top-layer=""
      role="status"
      aria-live="polite"
      aria-label={t("toast.label")}
      data-kind={toast?.kind}
      data-shown={toast !== undefined}
      onMouseEnter={() => {
        setHeld(true);
      }}
      onPointerDownCapture={remember}
      onMouseLeave={() => {
        setHeld(false);
      }}
      onFocus={() => {
        setHeld(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHeld(false);
      }}
      onKeyDown={(event) => {
        if (is(event.nativeEvent, "close") && toast !== undefined) {
          event.preventDefault();
          returnFocus();
        }
      }}
    >
      {toast === undefined ? null : (
        <>
          <span
            ref={words}
            className={styles.words}
            data-tip={cut ? (thing === undefined ? text : `${text}: ${thing}`) : undefined}
            data-machine={
              typeof toast.text !== "string" && namesMachine(toast.text) ? "" : undefined
            }
          >
            <span className={styles.text} data-part="toast-text">
              {text}
            </span>
            {thing === undefined ? null : (
              <span className={styles.thing} data-part="toast-thing" dir="auto">
                {thing}
              </span>
            )}
          </span>
          {[toast.action, toast.second].map((action, n) =>
            action === undefined ? null : (
              <button
                key={n}
                type="button"
                className={styles.action}
                data-part="toast-action"
                disabled={action.disabled}
                onClick={() => {
                  returnFocus();
                  onDone(toast.key);
                  action.run();
                }}
              >
                {sayMsg(t, action.label)}
              </button>
            ),
          )}
          {toast.kind === "error" || toast.stays === true ? (
            <button
              type="button"
              className={styles.dismiss}
              data-part="toast-dismiss"
              aria-label={t("toast.dismiss")}
              onClick={() => {
                returnFocus();
                onDone(toast.key);
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true" width="14" height="14">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" fill="none" />
              </svg>
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

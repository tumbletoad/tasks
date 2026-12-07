import { useEffect, useRef, type RefObject } from "react";

/**
 * A ref whose element takes focus once it is on screen, when `on`. In place of `autoFocus`: a dialog
 * opened from the narrow drawer mounts inside the drawer's focus trap, which takes back a focus made
 * before the dialog's own trap is set up, and the letters typed next go nowhere.
 */
export function useFocusOnOpen<T extends HTMLElement>(on = true): RefObject<T | null> {
  const ref = useRef<T>(null);
  const wanted = useRef(on);
  useEffect(() => {
    if (wanted.current) ref.current?.focus();
  }, []);
  return ref;
}

/** What a press focuses: a button, or a link that stays in the page (one to elsewhere may be dragged out). */
const PRESSED = "button:not(:disabled), a[href]:not([target='_blank'])";

/**
 * A press on a button or a link focuses it, as Chromium does and Safari and Firefox on macOS do not.
 * The page relies on it: a window gives focus back to what opened it, and a field that loses focus
 * to a control stays open where it loses it to nothing. Without its default the press leaves the
 * focus where it is put, also on a control that had it already: Safari would hand it to the
 * nearest focusable element around it. The ring stays off as for any click. A press the page took
 * first keeps focus where it is.
 */
export function focusOnPress(): void {
  window.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || event.defaultPrevented || !(event.target instanceof Element)) return;
    const pressed = event.target.closest<HTMLElement>(PRESSED);
    if (pressed === null) return;
    event.preventDefault();
    pressed.focus({ preventScroll: true, focusVisible: false });
  });
}

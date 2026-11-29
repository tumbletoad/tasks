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

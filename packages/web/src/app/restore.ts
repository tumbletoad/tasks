// Restore defaults for the page of Settings on screen: a page whose settings have a default offers
// it while one of them differs, and Settings shows the button in its header. Restoring puts the
// page's settings back and hands back what undoes it, for the toast's Undo.
import { createContext, useContext, useEffect, useRef } from "react";

/** Puts what a page shows back to its defaults; resolves to what puts it back as it was. */
export type Restore = () => Promise<() => Promise<void>>;

/** Where a page offers its Restore, or takes it away. */
export const RestoreContext = createContext<(restore: Restore | undefined) => void>(
  () => undefined,
);

/** Offers `restore` while `changed`: one of the page's settings differs from its default. */
export function useRestore(changed: boolean, restore: Restore): void {
  const offer = useContext(RestoreContext);
  const latest = useRef(restore);
  latest.current = restore;
  useEffect(() => {
    if (!changed) return;
    offer(() => latest.current());
    return () => {
      offer(undefined);
    };
  }, [changed, offer]);
}

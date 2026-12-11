import type { KeyboardEvent } from "react";

/**
 * In a list of links, ↑ and ↓ move to the link before and after, round at the ends, and Home and
 * End to the first and the last. Other keys, and keys from elsewhere in the list, are left alone.
 */
export function moveAmongLinks(event: KeyboardEvent<HTMLElement>): void {
  const links = [...event.currentTarget.querySelectorAll("a")];
  const at = links.findIndex((link) => link === document.activeElement);
  const to =
    event.key === "ArrowDown"
      ? at + 1
      : event.key === "ArrowUp"
        ? at - 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? links.length - 1
            : undefined;
  if (to === undefined || at < 0) return;
  event.preventDefault();
  links[(to + links.length) % links.length]?.focus();
}

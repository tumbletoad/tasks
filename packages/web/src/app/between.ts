// What the page between spaces leads with, when no space is in front of the person: a space closed
// on this computer by its name, a space that did not open with its way out, a tab that loaded
// nothing of its space, a link to a space this computer does not have, or the choice of a space.
import type { ClosedSpace } from "../api.ts";
import type { Gone } from "../store/store.ts";
import {
  isServed,
  noteOf,
  notOpen,
  usableHere,
  type NotOpen,
  type SpaceItem,
  type SpaceList,
} from "./spaces.ts";

export type Lead =
  | { readonly kind: "closed"; readonly closed: ClosedSpace }
  | { readonly kind: "waiting"; readonly space: NotOpen }
  /** Loading the tab again shows what the space is now: why it showed nothing. */
  | { readonly kind: "reload"; readonly why: "unread" | "closed" | "other" | "open" }
  | { readonly kind: "unknown" }
  | { readonly kind: "choose" };

/** A tab of a space that shows nothing of it: the copy it was opened for, and what happened to it. */
export interface Unshown {
  readonly space: string;
  readonly copy: string | undefined;
  readonly gone: Gone | undefined;
}

/** The space a lead is about, which the list under it leaves out. */
export const leadSpace = (lead: Lead): string | undefined =>
  lead.kind === "closed" ? lead.closed.id : lead.kind === "waiting" ? lead.space.id : undefined;

/** What a tab that shows nothing of its space leads with, as the list says the space is now. */
export function unshownLead(list: SpaceList | "unread", here: Unshown): Lead {
  if (list === "unread") return { kind: "reload", why: "unread" };
  const listed = list.spaces.find((s) => s.id === here.space);
  if (listed?.copy !== undefined && usableHere(listed, here.copy)) {
    return {
      kind: "waiting",
      space: { id: listed.id, name: listed.name, usable: listed.copy, why: "not_authority" },
    };
  }
  // A served copy is the tab's unless it was opened for another; one not served has no copy.
  const same =
    listed !== undefined &&
    (here.copy === undefined || listed.copy === undefined || listed.copy === here.copy);
  if (same) {
    // Served, and still not loaded, with a way out: a damaged space whose file the tab's read
    // met. It leads with what happened and its button, not with a load that fails again.
    const waiting =
      notOpen(list).find((s) => s.id === here.space) ??
      (listed.action === undefined ? undefined : { ...noteOf(listed), name: listed.name });
    return waiting === undefined
      ? { kind: "reload", why: "open" }
      : { kind: "waiting", space: waiting };
  }
  if (listed === undefined) {
    const away = notOpen(list).find((s) => s.id === here.space);
    if (away !== undefined) return { kind: "waiting", space: away };
    const closed = list.closed.find((s) => s.id === here.space);
    if (closed !== undefined) return { kind: "closed", closed };
    if (here.gone === undefined) return { kind: "unknown" };
  }
  return { kind: "reload", why: here.gone?.why === "closed" ? "closed" : "other" };
}

/**
 * What a new tab leads with where it lands on no space: the space this tab just closed, the
 * default when it is closed or not open, else the choice.
 */
export function landingLead(list: SpaceList, justClosed: ClosedSpace | undefined): Lead {
  if (justClosed !== undefined) return { kind: "closed", closed: justClosed };
  const closed = list.closed.find((s) => s.id === list.default);
  if (closed !== undefined) return { kind: "closed", closed };
  const waiting = notOpen(list).find((s) => s.id !== undefined && s.id === list.default);
  return waiting === undefined ? { kind: "choose" } : { kind: "waiting", space: waiting };
}

/** The spaces to go to: those served, without the tab's own space and the one the lead is about. */
export const goTo = (list: SpaceList, without: readonly (string | undefined)[]): SpaceItem[] =>
  list.spaces.filter((s) => isServed(s) && !without.includes(s.id));

/** Whether a new tab has a default to open: when not, Make default is offered on the person's own. */
export const hasServedDefault = (list: SpaceList, chosen: string | null): boolean =>
  list.spaces.some((s) => s.id === chosen && isServed(s));

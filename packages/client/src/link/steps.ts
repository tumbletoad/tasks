// A task's steps as its card on the phone shows them: the open ones from the feed's rows (with the
// ones checked off here, in their moment for Undo), the ones the computer added that the feed does
// not show yet, and the finished ones from the task's read. Each step shows in one place.
import type { TaskRow } from "../store/rows.ts";
import type { StepsRead } from "./card.ts";
import type { Entry, Landing } from "./outbox.ts";

export interface CardSteps {
  readonly open: readonly TaskRow[];
  /** Added by the computer, not in the feed yet: shown as open, without a check. */
  readonly landing: readonly Landing[];
  readonly finished: readonly {
    readonly ref: string;
    readonly title: string;
    readonly dropped: boolean;
  }[];
  /** Steps on the computer the card does not show. */
  readonly more: number;
}

/**
 * `rows` are the task's steps from the feed, in their order, with the ones checked off here;
 * `checked` names those; `landing` is every step the computer added that the feed does not show.
 */
export function cardSteps(
  task: string,
  rows: readonly TaskRow[],
  checked: ReadonlySet<string>,
  landing: readonly Landing[],
  listed: StepsRead | undefined,
): CardSteps {
  const open = rows.filter((r) => r.lifecycle === "active" || checked.has(r.id));
  // A step open now is not finished, whatever an older read said.
  const openRefs = new Set(open.map((r) => r.ref));
  const finished = (listed?.steps ?? [])
    .filter((s) => s.lifecycle !== "active" && !openRefs.has(s.ref))
    .map((s) => ({ ref: s.ref, title: s.title, dropped: s.lifecycle === "archived" }));
  const mine = landing.filter((l) => l.task === task);
  // What the read did not list, less what the card shows from elsewhere: the feed's rows and the
  // steps landing.
  const listedRefs = new Set((listed?.steps ?? []).map((s) => s.ref));
  const shownElsewhere = open.filter((r) => !listedRefs.has(r.ref)).length + mine.length;
  return {
    open,
    landing: mine,
    finished,
    more: Math.max(0, (listed?.more ?? 0) - shownElsewhere),
  };
}

/**
 * When the card reads its steps again: when the open ones change, and when a check-off or a
 * reopening of the space leaves what waits, since a step checked off here has already left the
 * open ones by then.
 */
export function stepsKey(
  task: string,
  open: readonly TaskRow[],
  waiting: readonly Entry[],
  live: boolean,
): string {
  const writes = waiting.filter((e) => e.kind === "finish" || e.kind === "reopen");
  return [
    task,
    String(live),
    open.map((r) => r.id).join(","),
    writes.map((e) => e.request).join(","),
  ].join(" ");
}

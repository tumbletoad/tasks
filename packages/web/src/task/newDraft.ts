// A new task while it is written in its window: kept per space for the tab (kept.ts) as soon as
// anything in it differs from an empty one, so closing the window, Back and a reload lose nothing
// the person typed or chose. It is added in one write.
//
// Its title is kept as typed: the quick add's shortcuts in it set the fields as the person types
// (readTitle), and the task's title is what they leave. A field the person sets by hand is theirs:
// words of its kind, before or after, stay in the title as text, as a second `p2` does in the quick
// add. The window makes one task, so a schedule ("every friday") stays words.
import {
  parseCapture,
  type Capture,
  type CaptureContext,
  type ChipKind,
} from "@ttasks/client/capture";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import { tabKept, type Kept } from "../kept.ts";

/** A field the title's words can set. */
export type Hand = Exclude<ChipKind, "repeat">;
const HANDS: readonly Hand[] = ["due", "priority", "effort", "area", "blocked", "star"];

export interface NewDraft {
  /** As typed, its shortcuts included. */
  readonly title: string;
  readonly brief: string;
  readonly description: string;
  /** The project it goes in, by ID; none: the Inbox. */
  readonly place?: string | undefined;
  readonly status?: string | undefined;
  /** YYYY-MM-DD. */
  readonly due?: string | undefined;
  readonly priority?: number | undefined;
  readonly effort?: string | undefined;
  readonly blocked_on?: string | undefined;
  /** Starred: on Today until it is cleared. */
  readonly focus?: boolean | undefined;
  /** The request ID of an add whose answer never came: sent again, it adds the task once. */
  readonly request?: string | undefined;
  /** The fields the person set by hand: their words stay text. */
  readonly hand?: readonly Hand[] | undefined;
  /** The keys of the shortcuts the quick add it came from kept as text. */
  readonly kept?: readonly string[] | undefined;
}

type AddDraft = Parameters<Client["task"]["add"]>[0]["tasks"][number];

const nameOf = (space: string) => `new.${space}`;
const LINES = ["place", "status", "due", "effort", "blocked_on", "request"] as const;

export const emptyDraft = (place: string | undefined): NewDraft => ({
  title: "",
  brief: "",
  description: "",
  place,
});

/** The draft as written down: what it holds, without what holds nothing, in one order. */
const written = (draft: NewDraft): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(draft)
        .filter(([, value]) => value !== "" && value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );

/** Nothing typed or chosen: the draft the window would open with from `place`. */
export const empty = (draft: NewDraft, place: string | undefined): boolean =>
  written(draft) === written(emptyDraft(place));

/** The same words and choices. */
export const same = (a: NewDraft, b: NewDraft | undefined): boolean =>
  b !== undefined && written(a) === written(b);

export function readDraft(space: string, kept: Kept = tabKept): NewDraft | undefined {
  const value = kept.json(nameOf(space));
  if (typeof value !== "object" || value === null) return undefined;
  const o = value as Record<string, unknown>;
  const text = (key: string) => (typeof o[key] === "string" ? o[key] : "");
  const draft: Record<string, unknown> = {
    title: text("title"),
    brief: text("brief"),
    description: text("description"),
  };
  for (const key of LINES) if (typeof o[key] === "string") draft[key] = o[key];
  if (typeof o["priority"] === "number") draft["priority"] = o["priority"];
  if (o["focus"] === true) draft["focus"] = true;
  const list = (key: string) => (Array.isArray(o[key]) ? (o[key] as unknown[]) : []);
  const hand = list("hand").filter((kind) => HANDS.some((known) => known === kind));
  if (hand.length > 0) draft["hand"] = hand;
  const keys = list("kept").filter((key) => typeof key === "string");
  if (keys.length > 0) draft["kept"] = keys;
  return draft as unknown as NewDraft;
}

/** Keeps the draft, or lets it go when it holds nothing a person typed or chose. */
export function keepDraft(
  space: string,
  draft: NewDraft | undefined,
  place: string | undefined,
  kept: Kept = tabKept,
): void {
  const value = draft === undefined || empty(draft, place) ? undefined : written(draft);
  if (kept.read(nameOf(space)) !== value) kept.keep(nameOf(space), value);
}

/** The field set by hand, which its kind's words no longer set. */
export const byHand = (draft: NewDraft, kind: Hand, part: Partial<NewDraft>): NewDraft => ({
  ...draft,
  ...part,
  hand: draft.hand?.includes(kind) === true ? draft.hand : [...(draft.hand ?? []), kind],
});

/** What the title is read with: the day and the space's groups and effort levels. */
export type Reading = Pick<CaptureContext, "today" | "areas" | "projects" | "archived" | "efforts">;

/**
 * The draft as its title's words set it: the title they leave, and each field they set that the
 * person did not set by hand. What the fields show and what is added.
 */
export function readTitle(
  draft: NewDraft,
  reading: Reading,
): { readonly capture: Capture; readonly task: NewDraft } {
  const capture = parseCapture(draft.title, {
    ...reading,
    kept: new Set(draft.kept),
    unread: new Set<ChipKind>([...(draft.hand ?? []), "repeat"]),
  });
  let task: NewDraft = { ...draft, title: capture.title };
  for (const chip of capture.chips) {
    if (chip.kind === "area") task = { ...task, place: chip.project?.id ?? chip.area.id };
    else if (chip.kind === "due") task = { ...task, due: chip.date };
    else if (chip.kind === "priority") task = { ...task, priority: chip.level };
    else if (chip.kind === "effort") task = { ...task, effort: chip.effort };
    else if (chip.kind === "blocked") task = { ...task, status: "blocked", blocked_on: chip.who };
    else if (chip.kind === "star") task = { ...task, focus: true };
  }
  return { capture, task };
}

/**
 * What `task.add` gets for a draft as `readTitle` read it: a task without a project or a chosen
 * status is New.
 */
export function addOf(draft: NewDraft): AddDraft {
  const blocked = draft.status === "blocked";
  const who = draft.blocked_on?.trim() ?? "";
  return {
    title: draft.title.trim(),
    ...(draft.brief.trim() === "" ? {} : { brief: draft.brief.trim() }),
    ...(draft.description.trim() === "" ? {} : { description: draft.description }),
    ...(draft.place !== undefined
      ? { under: draft.place }
      : draft.status === undefined
        ? { inbox: true }
        : {}),
    ...(draft.status === undefined ? {} : { status: draft.status }),
    ...(draft.due === undefined ? {} : { due: draft.due }),
    ...(draft.priority === undefined ? {} : { priority: draft.priority }),
    ...(draft.effort === undefined ? {} : { effort: draft.effort }),
    ...(blocked && who !== "" ? { blocked_on: who } : {}),
    ...(draft.focus === true ? { focus: true } : {}),
  };
}

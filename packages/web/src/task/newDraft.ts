// A new task while it is written in its window: kept per space for the tab (kept.ts) as soon as
// anything in it differs from an empty one, so closing the window, Back and a reload lose nothing
// the person typed or chose. It is added in one write.
import type { Capture } from "@ttasks/client/capture";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import { tabKept, type Kept } from "../kept.ts";

export interface NewDraft {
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
  readonly waiting_on?: string | undefined;
  /** Starred: on Today until it is cleared. */
  readonly focus?: boolean | undefined;
  /** The request ID of an add whose answer never came: sent again, it adds the task once. */
  readonly request?: string | undefined;
}

type AddDraft = Parameters<Client["task"]["add"]>[0]["tasks"][number];

const nameOf = (space: string) => `new.${space}`;
const LINES = ["place", "status", "due", "effort", "waiting_on", "request"] as const;

export const emptyDraft = (place: string | undefined): NewDraft => ({
  title: "",
  brief: "",
  description: "",
  place,
});

/**
 * The draft as written down: what it holds, without what holds nothing. Its brief and description
 * are kept as `summary` and `context`, the names drafts had before they were renamed, so a new
 * task typed before an update is still there after it.
 */
const written = ({ brief, description, ...rest }: NewDraft): string =>
  JSON.stringify({ ...rest, summary: brief, context: description }, (_, value: unknown) =>
    value === "" ? undefined : value,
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
    brief: text("summary"),
    description: text("context"),
  };
  for (const key of LINES) if (typeof o[key] === "string") draft[key] = o[key];
  if (typeof o["priority"] === "number") draft["priority"] = o["priority"];
  if (o["focus"] === true) draft["focus"] = true;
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

/**
 * What the top field understood, carried into the window, also when no title is left: its
 * shortcuts become properties (the screen's own project is one of them), the rest the title.
 */
export function carried(capture: Capture, rest: string): NewDraft {
  let draft: NewDraft = { title: capture.title, brief: "", description: rest };
  for (const chip of capture.chips) {
    if (chip.kind === "area") draft = { ...draft, place: chip.project?.id ?? chip.area.id };
    else if (chip.kind === "due") draft = { ...draft, due: chip.date };
    else if (chip.kind === "priority") draft = { ...draft, priority: chip.level };
    else if (chip.kind === "effort") draft = { ...draft, effort: chip.effort };
    else if (chip.kind === "waiting") draft = { ...draft, status: "waiting", waiting_on: chip.who };
    else if (chip.kind === "star") draft = { ...draft, focus: true };
  }
  return draft;
}

/** What `task.add` gets: a task without a project, or one that waits on someone, goes as typed. */
export function addOf(draft: NewDraft): AddDraft {
  const waiting = draft.status === "waiting";
  const who = draft.waiting_on?.trim() ?? "";
  return {
    title: draft.title.trim(),
    ...(draft.brief.trim() === "" ? {} : { brief: draft.brief.trim() }),
    ...(draft.description.trim() === "" ? {} : { description: draft.description }),
    ...(draft.place !== undefined ? { under: draft.place } : waiting ? {} : { inbox: true }),
    ...(draft.status === undefined ? {} : { status: draft.status }),
    ...(draft.due === undefined ? {} : { due: draft.due }),
    ...(draft.priority === undefined ? {} : { priority: draft.priority }),
    ...(draft.effort === undefined ? {} : { effort: draft.effort }),
    ...(waiting && who !== "" ? { waiting_on: who } : {}),
    ...(draft.focus === true ? { focus: true } : {}),
  };
}

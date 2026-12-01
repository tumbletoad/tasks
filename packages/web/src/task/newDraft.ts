// A new task while it is written in its window: kept per space for the tab (kept.ts), so closing
// the window, Back and a reload bring its words back. It is added in one write.
import type { Capture } from "@ttasks/client/capture";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import { tabKept, type Kept } from "../kept.ts";

export interface NewDraft {
  readonly title: string;
  readonly summary: string;
  readonly context: string;
  /** The project it goes in, by ID; none: the Inbox. */
  readonly place?: string;
  readonly status?: string;
  /** YYYY-MM-DD. */
  readonly due?: string;
  readonly priority?: number;
  readonly effort?: string;
  readonly waiting_on?: string;
  /** The request ID of an add whose answer never came: sent again, it adds the task once. */
  readonly request?: string;
}

type AddDraft = Parameters<Client["task"]["add"]>[0]["tasks"][number];

const nameOf = (space: string) => `new.${space}`;
const LINES = ["place", "status", "due", "effort", "waiting_on", "request"] as const;

export const emptyDraft = (place: string | undefined): NewDraft =>
  place === undefined
    ? { title: "", summary: "", context: "" }
    : { title: "", summary: "", context: "", place };

/** Nothing typed: what the properties hold alone is not worth keeping. */
export const blank = (draft: NewDraft): boolean =>
  draft.title.trim() === "" && draft.summary.trim() === "" && draft.context.trim() === "";

export function readDraft(space: string, kept: Kept = tabKept): NewDraft | undefined {
  const value = kept.json(nameOf(space));
  if (typeof value !== "object" || value === null) return undefined;
  const o = value as Record<string, unknown>;
  const text = (key: string) => (typeof o[key] === "string" ? o[key] : "");
  const draft: Record<string, unknown> = {
    title: text("title"),
    summary: text("summary"),
    context: text("context"),
  };
  for (const key of LINES) if (typeof o[key] === "string") draft[key] = o[key];
  if (typeof o["priority"] === "number") draft["priority"] = o["priority"];
  return blank(draft as unknown as NewDraft) ? undefined : (draft as unknown as NewDraft);
}

export function keepDraft(space: string, draft: NewDraft | undefined, kept: Kept = tabKept): void {
  const value = draft === undefined || blank(draft) ? undefined : JSON.stringify(draft);
  if (kept.read(nameOf(space)) !== value) kept.keep(nameOf(space), value);
}

/** The words of the top field carried into the window: its shortcuts become properties. */
export function carried(capture: Capture, rest: string, place: string | undefined): NewDraft {
  const area = capture.chips.find((chip) => chip.kind === "area");
  const draft = capture.draft;
  const to =
    area === undefined
      ? draft?.inbox === true
        ? undefined
        : place
      : (area.project?.id ?? area.area.id);
  return {
    ...emptyDraft(to),
    title: capture.title,
    context: rest,
    ...(draft?.status === undefined ? {} : { status: draft.status }),
    ...(draft?.due === undefined ? {} : { due: draft.due }),
    ...(draft?.priority === undefined ? {} : { priority: draft.priority }),
    ...(draft?.effort === undefined ? {} : { effort: draft.effort }),
    ...(draft?.waiting_on === undefined ? {} : { waiting_on: draft.waiting_on }),
  };
}

/** What `task.add` gets: a task without a project, or one that waits on someone, goes as typed. */
export function addOf(draft: NewDraft): AddDraft {
  const waiting = draft.status === "waiting";
  const who = draft.waiting_on?.trim() ?? "";
  return {
    title: draft.title.trim(),
    ...(draft.summary.trim() === "" ? {} : { summary: draft.summary.trim() }),
    ...(draft.context.trim() === "" ? {} : { context: draft.context }),
    ...(draft.place !== undefined ? { under: draft.place } : waiting ? {} : { inbox: true }),
    ...(draft.status === undefined ? {} : { status: draft.status }),
    ...(draft.due === undefined ? {} : { due: draft.due }),
    ...(draft.priority === undefined ? {} : { priority: draft.priority }),
    ...(draft.effort === undefined ? {} : { effort: draft.effort }),
    ...(waiting && who !== "" ? { waiting_on: who } : {}),
  };
}

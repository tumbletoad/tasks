// What a task's card reads from the computer beyond its row in the feed: its Description, its
// notes and log entries, newest first with who wrote each, and its Knowledge (its own pages and
// those known above it); and a page opened from there. Each read is kept under the computer's pin
// and the space with the time it was current, so a card opened while the computer is away shows
// what the phone last read, and how old it is.
import type { Keep } from "./outbox.ts";

/** A note or a log entry: its words, who wrote it, when. */
export interface CardEntry {
  readonly kind: "note" | "log";
  readonly ref: string;
  readonly text: string;
  /** `user`, `import`, or an agent app's name. */
  readonly by: string;
  /** ISO date and time. */
  readonly at: string;
  /** A note from the person to the agents. */
  readonly forAgents?: true;
}

/** A page a card lists, to open and read. */
export interface PageLink {
  readonly ref: string;
  readonly title: string;
  readonly brief: string;
}

/** A level above the task (its project, its area, the space) and its pages. */
export interface Level {
  readonly kind: string;
  readonly title: string;
  readonly pages: readonly PageLink[];
}

export interface CardDetail {
  /** The Description: Markdown, as the person or an agent wrote it. */
  readonly description: string;
  /** Notes and log entries, newest first. */
  readonly entries: readonly CardEntry[];
  readonly pages: readonly PageLink[];
  readonly above: readonly Level[];
  /** More of it is on the computer than the phone read: what it shows is a part. */
  readonly partial: boolean;
}

export interface PageText {
  readonly ref: string;
  readonly title: string;
  readonly brief: string;
  /** Markdown. */
  readonly body: string;
  /** More of it is on the computer than the phone read: what it shows is a part. */
  readonly partial: boolean;
}

/** One answer of a read that may go on: its part, and how to ask for the next. */
export interface Part<T> {
  readonly value: T;
  /** `before` of task.get, `cursor` of page.read: undefined when this was the last part. */
  readonly next: string | undefined;
}

/** A read as the card shows it: the computer's now, or the phone's last with its age. */
export type Read<T> =
  | { readonly kind: "read"; readonly value: T; readonly at: number; readonly live: boolean }
  /** Never read on this phone, and the computer cannot be asked now. */
  | { readonly kind: "none" }
  /** The computer says it is not there any more. */
  | { readonly kind: "gone" };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function pageLinks(value: unknown): PageLink[] {
  return list(value)
    .filter(isRecord)
    .filter((p) => typeof p["ref"] === "string")
    .map((p) => ({ ref: text(p["ref"]), title: text(p["title"]), brief: text(p["brief"]) }));
}

function entries(kind: CardEntry["kind"], value: unknown): CardEntry[] {
  return list(value)
    .filter(isRecord)
    .filter((e) => typeof e["text"] === "string" && typeof e["at"] === "string")
    .map((e) => ({
      kind,
      ref: text(e["ref"]),
      text: text(e["text"]),
      by: text(e["author"]),
      at: text(e["at"]),
      ...(e["for_agents"] === true ? { forAgents: true as const } : {}),
    }));
}

const newestFirst = (a: CardEntry, b: CardEntry) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

/** One part of a card from `task.get`'s answer with its sections, or undefined. */
export function cardOf(body: unknown): Part<CardDetail> | undefined {
  const result = isRecord(body) ? body["result"] : undefined;
  if (!isRecord(result) || result["view"] !== "sections") return undefined;
  const sections = isRecord(result["sections"]) ? result["sections"] : {};
  const merged = [...entries("note", sections["notes"]), ...entries("log", sections["log"])];
  merged.sort(newestFirst);
  const next = typeof result["before"] === "string" ? result["before"] : undefined;
  const value: CardDetail = {
    description: text(sections["description"]),
    entries: merged,
    pages: pageLinks(result["pages"]),
    above: list(result["trail"])
      .filter(isRecord)
      .map((level) => ({
        kind: text(level["kind"]),
        title: text(level["title"]),
        pages: pageLinks(level["pages"]),
      }))
      .filter((level) => level.pages.length > 0),
    partial: next !== undefined,
  };
  return { value, next };
}

/** A card read in parts, as one: the Description goes on, entries join, newest first. */
export function joinCards(first: CardDetail, later: CardDetail): CardDetail {
  return {
    ...first,
    description: first.description + later.description,
    entries: [...first.entries, ...later.entries].sort(newestFirst),
    partial: later.partial,
  };
}

/** A page read in parts, as one. */
export function joinPages(first: PageText, later: PageText): PageText {
  return { ...first, body: first.body + later.body, partial: later.partial };
}

/** One part of a page from `page.read`'s answer, or undefined. */
export function pageOf(body: unknown): Part<PageText> | undefined {
  const result = isRecord(body) ? body["result"] : undefined;
  if (!isRecord(result) || result["view"] !== "page") return undefined;
  const next = typeof result["cursor"] === "string" ? result["cursor"] : undefined;
  return {
    value: {
      ref: text(result["ref"]),
      title: text(result["title"]),
      brief: text(result["brief"]),
      body: text(result["body"]),
      partial: next !== undefined,
    },
    next,
  };
}

/** What the card asks the computer for. */
export const CARD_READ = {
  path: "/api/v1/op/task.get",
  body: (task: string, before?: string) => ({
    task,
    sections: ["description", "notes", "log"],
    log_limit: 50,
    ...(before === undefined ? {} : { before }),
  }),
} as const;
export const PAGE_READ = {
  path: "/api/v1/op/page.read",
  body: (ref: string, cursor?: string) => ({
    target: ref,
    ...(cursor === undefined ? {} : { cursor }),
  }),
} as const;
/**
 * A read goes on for at most this many parts: an answer holds about 4,000 characters, so this
 * reaches the end of a Description of 64 KiB with its notes and log, and of a long page.
 */
export const PARTS = 40;

const FILE = "reads";
/** The most cards and pages kept of one space: the newest reads. */
const KEPT = 40;

interface Kept<T> {
  readonly at: number;
  readonly value: T;
}

interface Box {
  readonly cards: Readonly<Record<string, Kept<CardDetail>>>;
  readonly pages: Readonly<Record<string, Kept<PageText>>>;
  readonly runs: Readonly<Record<string, Kept<readonly PhoneRun[]>>>;
  readonly steps: Readonly<Record<string, Kept<StepsRead>>>;
}

/** The newest `KEPT` of `all`. */
function newest<T>(all: Record<string, Kept<T>>): Record<string, Kept<T>> {
  return Object.fromEntries(
    Object.entries(all)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, KEPT),
  );
}

/** The phone's last reads of cards and pages, under the computer's pin and the space. */
export class Reads {
  readonly #keep: Keep;
  readonly #key: string;

  constructor(keep: Keep, pin: string, space: string) {
    this.#keep = keep;
    this.#key = `${pin} ${space}`;
  }

  #all(): Record<string, unknown> {
    const raw = this.#keep.read(FILE);
    if (raw === null || raw === "") return {};
    try {
      const value = JSON.parse(raw) as unknown;
      return isRecord(value) ? value : {};
    } catch {
      return {};
    }
  }

  #box(): Box {
    const box = this.#all()[this.#key];
    return {
      cards: isRecord(box) && isRecord(box["cards"]) ? (box["cards"] as Box["cards"]) : {},
      pages: isRecord(box) && isRecord(box["pages"]) ? (box["pages"] as Box["pages"]) : {},
      runs: isRecord(box) && isRecord(box["runs"]) ? (box["runs"] as Box["runs"]) : {},
      steps: isRecord(box) && isRecord(box["steps"]) ? (box["steps"] as Box["steps"]) : {},
    };
  }

  #save(box: Box): void {
    const all = this.#all();
    all[this.#key] = box;
    this.#keep.write(FILE, JSON.stringify(all));
  }

  card(task: string): Kept<CardDetail> | undefined {
    return this.#box().cards[task];
  }

  page(ref: string): Kept<PageText> | undefined {
    return this.#box().pages[ref];
  }

  runs(task: string): Kept<readonly PhoneRun[]> | undefined {
    return this.#box().runs[task];
  }

  keepRuns(task: string, value: readonly PhoneRun[], at: number): void {
    const box = this.#box();
    this.#save({ ...box, runs: newest({ ...box.runs, [task]: { at, value } }) });
  }

  steps(task: string): Kept<StepsRead> | undefined {
    return this.#box().steps[task];
  }

  keepSteps(task: string, value: StepsRead, at: number): void {
    const box = this.#box();
    this.#save({ ...box, steps: newest({ ...box.steps, [task]: { at, value } }) });
  }

  keepCard(task: string, value: CardDetail, at: number): void {
    const box = this.#box();
    this.#save({ ...box, cards: newest({ ...box.cards, [task]: { at, value } }) });
  }

  keepPage(ref: string, value: PageText, at: number): void {
    const box = this.#box();
    this.#save({ ...box, pages: newest({ ...box.pages, [ref]: { at, value } }) });
  }

  /** The computer says the page is gone: the phone's copy goes too. */
  dropPage(ref: string): void {
    const box = this.#box();
    const pages = { ...box.pages };
    Reflect.deleteProperty(pages, ref);
    this.#save({ ...box, pages });
  }

  /** The phone was removed, or paired with another computer or space: what it read goes. */
  forget(): void {
    const all = this.#all();
    Reflect.deleteProperty(all, this.#key);
    this.#keep.write(FILE, JSON.stringify(all));
  }
}

/** A run of a task as a phone reads it (the listener's RUN fields). */
export interface PhoneRun {
  readonly id: string;
  readonly state: string;
  readonly reason: string | null;
  readonly queued_at: number;
  /** The agent's answer, or its question when it needs the person. Untrusted text. */
  readonly answer: string | null;
  readonly answer_final: boolean;
  readonly answer_cut: boolean;
}

/** How a run stands, in one of a few words the app says, as the page's run view sorts them. */
export type RunTone =
  "waiting" | "working" | "stopping" | "done" | "needs_you" | "failed" | "stopped" | "unknown";

/** A run's one line and what its agent said: the answer, the question it stopped on, or its last words. */
export interface RunLine {
  readonly tone: RunTone;
  readonly said?: {
    readonly kind: "answer" | "question" | "last";
    readonly text: string;
    readonly cut: boolean;
  };
}

const TONES: Readonly<Record<string, RunTone>> = {
  queued: "waiting",
  starting: "working",
  running: "working",
  waiting_for_input: "working",
  reconciling: "working",
  cancelling: "stopping",
  succeeded: "done",
  cancelled: "stopped",
  timed_out: "failed",
  failed: "failed",
};

/** The run still goes on: it waits to start, works, or is stopping. */
export const runGoes = (tone: RunTone): boolean =>
  tone === "waiting" || tone === "working" || tone === "stopping";

export function runLine(run: PhoneRun): RunLine {
  const tone: RunTone =
    run.state === "failed" && run.reason === "needs_input"
      ? "needs_you"
      : (TONES[run.state] ?? "unknown");
  const text = run.answer ?? "";
  if (text.trim() === "" || tone === "waiting" || tone === "stopping" || tone === "unknown")
    return { tone };
  const kind =
    tone === "needs_you" ? "question" : tone === "done" && run.answer_final ? "answer" : "last";
  return { tone, said: { kind, text, cut: run.answer_cut } };
}

/** The task's runs from `launch/runs`' answer, newest first, or undefined. */
export function runsOf(body: unknown): Part<readonly PhoneRun[]> | undefined {
  const result = isRecord(body) ? body["result"] : undefined;
  if (!isRecord(result) || !Array.isArray(result["runs"])) return undefined;
  const runs = result["runs"]
    .filter(isRecord)
    .filter((r) => typeof r["id"] === "string" && typeof r["state"] === "string")
    .map((r) => ({
      id: text(r["id"]),
      state: text(r["state"]),
      reason: typeof r["reason"] === "string" ? r["reason"] : null,
      queued_at: typeof r["queued_at"] === "number" ? r["queued_at"] : 0,
      answer: typeof r["answer"] === "string" ? r["answer"] : null,
      answer_final: r["answer_final"] === true,
      answer_cut: r["answer_cut"] === true,
    }))
    .sort((a, b) => b.queued_at - a.queued_at);
  return { value: runs, next: undefined };
}

export const RUNS_READ = {
  path: "/api/v1/launch/runs",
  body: (task: string) => ({ task }),
} as const;

/** A task's step as the task's read names it. */
export interface StepRow {
  readonly ref: string;
  readonly title: string;
  readonly lifecycle: string;
}

/** A task's steps as its read lists them, the open ones first, and how many it did not list. */
export interface StepsRead {
  readonly steps: readonly StepRow[];
  readonly more: number;
}

/** A task's steps from `task.get`'s digest, or undefined. */
export function stepsRead(body: unknown): Part<StepsRead> | undefined {
  const result = isRecord(body) ? body["result"] : undefined;
  if (!isRecord(result) || result["view"] !== "digest" || !isRecord(result["task"]))
    return undefined;
  const task = result["task"];
  const steps = list(task["subtasks"])
    .filter(isRecord)
    .map((s) => ({
      ref: text(s["ref"]),
      title: text(s["title"]),
      lifecycle: text(s["lifecycle"]),
    }));
  const more = typeof task["subtasks_more"] === "number" ? task["subtasks_more"] : 0;
  return { value: { steps, more }, next: undefined };
}

/** The digest names a task's steps; the card's sections do not. */
export const STEPS_READ = {
  path: "/api/v1/op/task.get",
  body: (task: string) => ({ task }),
} as const;

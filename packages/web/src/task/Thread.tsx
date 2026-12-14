// The task's thread, in its window: notes, log entries, sessions and background
// runs, oldest first, as a conversation reads. Notes and log
// entries come from the detail (detail.ts); sessions are the task's launch receipts and runs are
// its run records, which the feed's launch and run events refresh. The last six entries show,
// "Earlier" reveals the rest the page holds, and "Older entries" reads further back for as long as
// there is more; the entry that was the oldest shown stays where it was on the screen. Each entry: the actor's mark (the person's initial, an agent's
// initials, an instance's app mark), the actor, the mode, the time, then the text, as Markdown
// that is never HTML (markdown.tsx). A run shows what was asked, its state in plain words with
// Stop while it may still work, and the agent's answer or question (RunBody). A session shows what
// was asked the same way (the note its launch names) above its state, and a launch that did not
// open offers to open again with it, or says that the person took the request back. Copy on a log
// entry shows on hover and on focus, and always without hover. Remove, a bin on a note or a
// session's request, is always in sight: it takes the note back, and the card's removed line puts
// it back. A pen on every note and log entry, whoever wrote it, opens its words to correct
// (TextEditor.tsx), once the card holds all of them; a corrected one says so after its time. A session's and a run's entries are
// records of what happened: no pen. Who made the task, and who changed its words, sources, pages
// or place, are small lines with no message (the digest's changes); one actor's changes that follow
// each other with nothing between them share a line.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { localDate } from "@ttasks/contracts/day";
import type { Instance } from "@ttasks/contracts/runs";
import {
  actorShown,
  actorStarting,
  initials,
  instanceName,
  whoValues,
  type ActorMark,
} from "../actor.ts";
import type { Receipt, Run } from "../api.ts";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { AppMark } from "../app/AppMark.tsx";
import { ViewIcon } from "../app/Icons.tsx";
import { FileStrip } from "../files/Files.tsx";
import type { EntryFile } from "../files/files.ts";
import { useList, useT, type MessageId, type Translate } from "../i18n/intl.tsx";
import { formatInstant, type Clock } from "@ttasks/client/today";
import { modelName, wordsFor } from "../row/launch.ts";
import { sayMsg } from "../row/say.ts";
import { useClock } from "../row/useClock.ts";
import { TEXT_MAX, type TextPart } from "../unsent.ts";
import type { DetailLog, DetailNote, Edited, TaskChange } from "./detail.ts";
import css from "./Task.module.css";
import { Markdown } from "./markdown.tsx";
import { Asked, RunBody } from "./RunBody.tsx";
import { runGiven, runLabel } from "./runs.ts";
import { KeptWords, LOG_MAX, Pen, TextEditor, useEditing, useSaved } from "./TextEditor.tsx";

const styles = classes(css, [
  "line",
  "label",
  "thread",
  "earlier",
  "entry",
  "mark",
  "meta",
  "who",
  "when",
  "text",
  "state",
  "acts",
  "act",
  "again",
  "change",
  "changeDot",
]);

/** The entries shown before "Earlier". */
const SHOWN_ENTRIES = 6;

/**
 * How a launch's entry looks: the receipt's state, except that a session that opened is shown as
 * what the service knows of it now. Only `running` carries the live mark.
 */
export function entryState(receipt: Receipt): string {
  if (receipt.state === "confirmed") return receipt.session ?? "opened";
  return receipt.state;
}

/** How long a session ran, in the thread's short words: "40 s", "2 min", "1 h 5 min". */
export function ranFor(ms: number, t: Translate): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return t("receipt.seconds", { count: Math.max(1, Math.round(ms / 1000)) });
  if (minutes < 60) return t("receipt.minutes", { count: minutes });
  return t("receipt.hours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/**
 * A launch's entry in the thread: a record of what happened. Prepared shows nothing yet.
 * A terminal launch names the terminal and why it was chosen once one was Dispatched. A session
 * that opened says so, and then whether it runs or ended as far as the service knows; where it
 * cannot know, it says only that it opened.
 */
export function receiptText(receipt: Receipt, label: string, t: Translate): string | undefined {
  // ICU select keys cannot hold `-`: the adapter's name goes in with `_`.
  const where =
    receipt.terminal === undefined
      ? undefined
      : t("receipt.terminal", {
          terminal: receipt.terminal.app.replaceAll("-", "_"),
          source: receipt.terminal.source,
        });
  const opened = t("receipt.opened", { where: where ?? label });
  switch (receipt.state) {
    case "prepared":
      return undefined;
    case "dispatching":
      return t("receipt.dispatching", { label });
    case "dispatched":
      if (receipt.route === "terminal" && where !== undefined) {
        return t("receipt.dispatchedIn", { where });
      }
      if (receipt.route === "terminal") return t("receipt.dispatchedTerminal");
      // A link or T3 only asked the app: it says so until the agent connects.
      return t(receipt.route === "clipboard" ? "receipt.copied" : "receipt.asked", { label });
    case "confirmed":
      if (receipt.session === "running" && receipt.activity !== undefined) {
        return t("receipt.thread", { opened, status: receipt.activity });
      }
      if (receipt.session === "running") return t("receipt.running", { opened });
      if (receipt.session === "restored") return t("receipt.restored", { opened });
      if (receipt.session === "ended") {
        return receipt.ran_ms === undefined
          ? t("receipt.ended", { opened })
          : t("receipt.endedAfter", { opened, ran: ranFor(receipt.ran_ms, t) });
      }
      return opened;
    case "failed":
      if (receipt.reason === "restored") return t("receipt.restoredOpening");
      return t("receipt.failed", {
        reason: receipt.reason ?? "failed",
        words: (receipt.reason ?? "failed").replaceAll("_", " "),
      });
    case "unknown":
      return t("receipt.unknown");
    case "recorded":
      return receipt.at.confirmed === undefined
        ? t("receipt.recordedOpening", { label })
        : t("receipt.recorded", { opened });
  }
}

/** The word a log entry's kind adds after its actor; progress, the usual kind, adds none. */
const LOG_MODE: Readonly<Record<string, MessageId>> = {
  evidence: "log.evidence",
  blocker: "log.blocker",
  decision: "log.decision",
  question: "log.question",
  handoff: "log.handoff",
};

interface Item {
  readonly key: string;
  readonly at: number;
  readonly mark: ActorMark;
  readonly who: string;
  readonly mode?: string;
  /** What the options and access the mode names did, shown on hovering it. */
  readonly modeTip?: string;
  readonly text: string;
  /** The files a note or a log entry carries. */
  readonly files?: readonly EntryFile[] | undefined;
  /** Plain text (a receipt's words), or the Markdown of a note or a log entry. */
  readonly markdown: boolean;
  readonly kind: "note" | "log" | "session" | "run" | "change";
  readonly state?: string;
  /** What the person asked the session's agent: the note its launch names. */
  readonly asked?: DetailNote;
  /** The session's request was taken back: no agent reads it from now on. */
  readonly askedRemoved?: boolean;
  /** The note a note's entry shows: the one Remove takes back. */
  readonly note?: DetailNote;
  /** Open the session's instance again with what was asked. */
  readonly again?: () => void;
  /** Bring the session's T3 Code thread up. */
  readonly inT3?: () => void;
  /** A run's entry: its record, drawn by RunBody in place of the text. */
  readonly run?: Run;
  /** A small line's changes, oldest first: one actor's, with nothing else between them. */
  readonly changes?: readonly TaskChange[];
  /** What a small line's changes did, in words. */
  readonly said?: string;
  /** A note's or a log entry's words, for the person to correct. */
  readonly words?: {
    readonly ref: TextPart;
    readonly pen: string;
    readonly box: string;
    /** "edited by …", when its words were corrected. */
    readonly edited?: string | undefined;
    /** The card holds only part of the words: they are not corrected from here. */
    readonly partial?: true | undefined;
  };
}

/** "14:02" today, "12 Nov" another day. */
export function when(ms: number, clock: Clock): string {
  return localDate(ms, clock.timeZone) === clock.today
    ? formatInstant(ms, clock, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    : formatInstant(ms, clock, { day: "numeric", month: "short" });
}

export interface ThreadProps {
  readonly notes: readonly DetailNote[];
  /** Who made the task and changed its words, sources, pages or place: small lines. */
  readonly changes?: readonly TaskChange[];
  /** From when on the thread holds every note and log entry: 0 when it holds them all. */
  readonly readSince?: number;
  readonly log: readonly DetailLog[];
  readonly receipts: readonly Receipt[];
  /** The task's background runs, oldest first. */
  readonly runs?: readonly Run[];
  readonly instances: readonly Instance[];
  /** The pages ran out before the oldest entries. */
  readonly partial: boolean;
  /** Reads the entries before the oldest the thread holds. */
  readonly onOlder?: (() => void) | undefined;
  /** Older entries were asked for and have not come yet. */
  readonly loadingOlder?: boolean;
  /** The last read of older entries failed. */
  readonly olderFailed?: boolean;
  /** Open an instance again with a request already on the task (its note). */
  readonly onOpenAgain?: (note: DetailNote, instance: Instance) => void;
  /** Bring a T3 Code launch's thread up in T3 Code. */
  readonly onOpenInT3?: (launch: string) => void;
  /** The notes taken back: a session whose request is one of them says so. */
  readonly removed?: readonly DetailNote[];
  /** The person's Remove of a note: none in a card that only reads. */
  readonly onRemove?: ((note: DetailNote) => void) | undefined;
  /** The last read of the runs failed: what shows of them may be out of date. */
  readonly runsFailed?: boolean;
  /** The person's Stop of a run. */
  readonly onStop?: (run: Run) => void;
  /** The person's Continue of a run, in its instance: offered while this machine has it. */
  readonly onContinue?: (run: Run, instance: Instance) => void;
  /** The person's Ask again of a run that ended with an error: its request back in the prompt bar. */
  readonly onAskAgain?: (run: Run) => void;
  /** The answer's field under the run whose question waits, given its agent and Continue. */
  readonly reply?: (run: Run, label: string, more: ReactNode) => ReactNode;
  /** How the person corrects an entry's words: none in a card that only reads. */
  readonly edit?: EntryEdit | undefined;
}

/** The task's entries' corrections: their task, and the save of an entry's words from a base. */
export interface EntryEdit {
  readonly space: string;
  readonly task: string;
  /** Where the feed was when the entries were read: a correction is made from it. */
  readonly base: string;
  readonly save: (entry: string, words: string, base: string | undefined) => Promise<unknown>;
}

/** What scrolls the thread: the window's column it stands in, or else the page. */
function scrollerOf(element: HTMLElement): Pick<Window, "scrollBy"> {
  for (let at = element.parentElement; at !== null; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && at.scrollHeight > at.clientHeight) {
      return at;
    }
  }
  return window;
}

export function Thread({
  notes,
  changes = [],
  readSince = 0,
  log,
  receipts,
  runs = [],
  instances,
  partial,
  onOlder,
  loadingOlder = false,
  olderFailed = false,
  onOpenAgain,
  onOpenInT3,
  removed = [],
  onRemove,
  runsFailed = false,
  onStop,
  onContinue,
  onAskAgain,
  reply,
  edit,
}: ThreadProps) {
  const t = useT();
  const say = useToast();
  const joined = useList();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  /** The entry that was the oldest shown when the person asked for earlier ones, and where it was. */
  const anchor = useRef<{ key: string; top: number } | undefined>(undefined);
  /** The entry shown first since the thread was drawn, and how many stood hidden above it. */
  const top = useRef<{ key: string | undefined; hidden: number } | undefined>(undefined);
  /** A run's Continue, in its instance while this machine has it. */
  const continueIn = (run: Run | undefined): ((run: Run) => void) | undefined => {
    const instance = run === undefined ? undefined : instances.find((i) => i.key === run.instance);
    if (instance === undefined || onContinue === undefined) return undefined;
    return (chosen) => {
      onContinue(chosen, instance);
    };
  };

  const items: Item[] = [];
  // A request shows in its sessions' entries; one whose sessions are not listed shows on its own.
  // A receipt names its note from the click on; a note names its launches once it is read again.
  const byRef = new Map(notes.map((note) => [note.ref, note]));
  const byLaunch = new Map<string, DetailNote>();
  for (const note of notes) {
    for (const launch of note.requestFor ?? []) byLaunch.set(launch.launch, note);
  }
  const askedOf = (receipt: Receipt): DetailNote | undefined =>
    (receipt.request === undefined ? undefined : byRef.get(receipt.request)) ??
    byLaunch.get(receipt.reference);
  const inSessions = new Set(receipts.flatMap((receipt) => askedOf(receipt)?.ref ?? []));
  const labelOf = (key: string) => instanceName(key, instances);
  const editedBy = (edited: Edited | undefined) =>
    edited === undefined
      ? undefined
      : sayMsg(t, { id: "thread.edited", values: whoValues(edited.by, instances) });
  for (const note of notes) {
    const launches = note.requestFor ?? [];
    if (inSessions.has(note.ref)) continue;
    const { who, mark } = actorShown(note.author, instances, t);
    const last = launches.at(-1);
    items.push({
      key: `n:${note.ref}`,
      at: Date.parse(note.at),
      who,
      mark,
      ...(last !== undefined
        ? { mode: t("thread.askedTo", { label: labelOf(last.instance) }) }
        : note.forAgents
          ? { mode: t("thread.toAgents") }
          : {}),
      text: note.text,
      files: note.files,
      markdown: true,
      kind: "note",
      note,
      words: {
        ref: note.ref as TextPart,
        pen: note.author === "user" ? t("thread.editMine") : t("thread.editNote", { who }),
        box: t("thread.entryWords", { who }),
        edited: editedBy(note.edited),
        partial: note.partial,
      },
    });
  }
  const taken = new Set(removed.map((note) => note.ref));
  // Open again is offered on the newest launch of a request, when it did not open.
  const newest = new Map<string, Receipt>();
  for (const receipt of receipts) {
    const note = askedOf(receipt);
    const known = note === undefined ? undefined : newest.get(note.ref);
    if (
      note !== undefined &&
      (known === undefined || (receipt.at.prepared ?? 0) >= (known.at.prepared ?? 0))
    ) {
      newest.set(note.ref, receipt);
    }
  }
  for (const entry of log) {
    const { who, mark } = actorShown(entry.author, instances, t);
    const mode = LOG_MODE[entry.logKind];
    items.push({
      key: `l:${entry.ref}`,
      at: Date.parse(entry.at),
      who,
      mark,
      ...(mode === undefined ? {} : { mode: t(mode) }),
      text: entry.text,
      files: entry.files,
      markdown: true,
      kind: "log",
      words: {
        ref: entry.ref as TextPart,
        pen: t("thread.editEntry", { who }),
        box: t("thread.entryWords", { who }),
        edited: editedBy(entry.edited),
        partial: entry.partial,
      },
    });
  }
  for (const receipt of receipts) {
    const instance = instances.find((i) => i.key === receipt.instance);
    const label =
      instance?.label ?? (receipt.route === "clipboard" ? t("row.copy") : receipt.instance);
    const text = receiptText(receipt, label, t);
    const asked = askedOf(receipt);
    const askedRemoved =
      asked === undefined && receipt.request !== undefined && taken.has(receipt.request);
    if (text === undefined && asked === undefined && !askedRemoved) continue;
    const again =
      asked !== undefined &&
      instance !== undefined &&
      onOpenAgain !== undefined &&
      receipt.state === "failed" &&
      newest.get(asked.ref) === receipt
        ? () => {
            onOpenAgain(asked, instance);
          }
        : undefined;
    // A T3 thread T3 Code made stays there and can be brought up again, until T3 Code no longer has
    // it.
    const inT3 =
      receipt.route === "t3-mcp" &&
      (receipt.state === "confirmed" || receipt.state === "dispatched") &&
      receipt.session !== "ended" &&
      onOpenInT3 !== undefined
        ? () => {
            onOpenInT3(receipt.id);
          }
        : undefined;
    items.push({
      key: `r:${receipt.id}`,
      at: receipt.at.prepared ?? 0,
      who: label,
      mark: instance ?? { letters: initials(label) },
      mode: t("thread.session"),
      text: text ?? "",
      markdown: false,
      kind: "session",
      state: entryState(receipt),
      ...(asked === undefined ? {} : { asked, note: asked }),
      ...(askedRemoved ? { askedRemoved } : {}),
      ...(again === undefined ? {} : { again }),
      ...(inT3 === undefined ? {} : { inT3 }),
    });
  }
  for (const run of runs) {
    const instance = instances.find((i) => i.key === run.instance);
    const label = runLabel(run, instances);
    const given = runGiven(run);
    items.push({
      key: `u:${run.id}`,
      at: run.queued_at,
      who: label,
      mark: instance ?? { letters: initials(label) },
      ...(given.length === 0
        ? {}
        : { modeTip: given.map(({ tip }) => t(tip, wordsFor(instance))).join(" ") }),
      mode: given.reduce(
        (mode, { given: one }) =>
          t("thread.runGiven", { mode, given: t("thread.given", { given: one }) }),
        run.model === undefined
          ? t("thread.run")
          : run.effort === undefined
            ? t("thread.runOn", { model: modelName(instance, run.model) })
            : t("thread.runOnEffort", {
                model: modelName(instance, run.model),
                effort: run.effort,
              }),
      ),
      text: "",
      markdown: false,
      kind: "run",
      state: run.state,
      run,
    });
  }
  // A change's key holds while more arrive: its instant and what it did, counted among its like.
  const seen = new Map<string, number>();
  for (const change of changes) {
    // While older notes and log entries are still to be read, the changes among them wait with
    // them: a line once shown never takes in more.
    if (readSince > 0 && Date.parse(change.at) <= readSince) continue;
    const like = `${change.at}:${change.what}`;
    const count = seen.get(like) ?? 0;
    seen.set(like, count + 1);
    items.push({
      key: `c:${like}:${String(count)}`,
      at: Date.parse(change.at),
      // The line is a sentence: "An agent created this task".
      who: actorStarting(change.by, instances, t),
      mark: { letters: "" },
      text: "",
      markdown: false,
      kind: "change",
      changes: [change],
    });
  }
  // An instant the page cannot read sorts first rather than vanish.
  items.sort(
    (a, b) =>
      (Number.isFinite(a.at) ? a.at : 0) - (Number.isFinite(b.at) ? b.at : 0) ||
      (a.key < b.key ? -1 : 1),
  );
  // Agents keep a task's words current: one actor's changes with nothing between them are one line,
  // at the last one's time. The creation keeps its own line.
  for (let k = items.length - 1; k > 0; k -= 1) {
    const later = items[k];
    const earlier = items[k - 1];
    if (
      later?.changes !== undefined &&
      earlier?.changes !== undefined &&
      later.who === earlier.who &&
      earlier.changes[0]?.what !== "created" &&
      later.changes[0]?.what !== "created"
    ) {
      items.splice(k - 1, 2, {
        ...earlier,
        at: later.at,
        changes: [...earlier.changes, ...later.changes],
      });
    }
  }
  // A line says what its changes did; one whose moves end where they began says nothing, and goes.
  const lines = items.flatMap((item) => {
    if (item.changes === undefined) return [item];
    const said = changeWords(item.changes, t, joined);
    return said === "" ? [] : [{ ...item, said }];
  });

  // The thread draws its last six; after that the entry shown first stays first, so an entry that
  // arrives makes the thread longer and nothing the person reads above it moves. One that goes
  // takes nothing else with it: the count of hidden entries stays.
  const at =
    top.current?.key === undefined ? -1 : lines.findIndex((i) => i.key === top.current?.key);
  const hidden = all
    ? 0
    : top.current === undefined
      ? Math.max(0, lines.length - SHOWN_ENTRIES)
      : at >= 0
        ? at
        : Math.min(top.current.hidden, lines.length);
  top.current = { key: lines[hidden]?.key, hidden };
  const shown = lines.slice(hidden);
  const clock = useClock(false);
  const first = shown[0]?.key;
  /** Earlier entries go above the one shown first: it is kept where the person sees it. */
  const keepPlace = () => {
    const entry = first === undefined ? null : entryOf(list.current, first);
    if (first !== undefined && entry !== null) {
      anchor.current = { key: first, top: entry.getBoundingClientRect().top };
    }
  };
  useLayoutEffect(() => {
    const kept = anchor.current;
    if (kept === undefined || kept.key === first) return;
    anchor.current = undefined;
    const entry = entryOf(list.current, kept.key);
    if (entry === null) return;
    scrollerOf(entry).scrollBy(0, entry.getBoundingClientRect().top - kept.top);
    // The button went with the last of them: the place stays with the entry.
    if (document.activeElement === document.body) entry.focus({ preventScroll: true });
  });
  const older = hidden === 0 && partial && onOlder !== undefined;
  // A thread whose first pages held no entry has older ones: it is not empty. Nor is one whose runs
  // could not be read: it may have some.
  const failedRuns = (
    <p className={styles.line} role="status" data-part="runs-failed">
      {t("thread.runsFailed")}
    </p>
  );
  // The name the tutorial and the docs give this part of a window, in sight as its other parts' are.
  // A reader hears it once: from the label alone, or from the list's own name where the list
  // stands. The list is not named through the label: aria-labelledby crashes Firefox before 163
  // when two scripts' worlds read the name (Mozilla bug 2090055).
  const label = (spoken: boolean) => (
    <p className={styles.label} aria-hidden={spoken ? undefined : true}>
      {t("thread.label")}
    </p>
  );
  if (lines.length === 0 && !older) {
    return (
      <>
        {label(true)}
        {runsFailed ? failedRuns : <p className={styles.line}>{t("thread.empty")}</p>}
      </>
    );
  }
  return (
    <>
      {label(false)}
      {runsFailed ? failedRuns : null}
      {older && olderFailed ? (
        <p className={styles.line} role="status">
          {t("thread.olderFailed")}
        </p>
      ) : null}
      {hidden > 0 || older ? (
        <button
          type="button"
          className={styles.earlier}
          data-part="earlier"
          aria-busy={older && loadingOlder}
          onClick={() => {
            keepPlace();
            // Either way the person asked for what stands before: what the read brings shows too.
            setAll(true);
            if (hidden === 0 && !loadingOlder) onOlder?.();
          }}
        >
          {hidden > 0
            ? t("thread.earlier", { count: hidden })
            : loadingOlder
              ? t("thread.loadingOlder")
              : t("thread.older")}
        </button>
      ) : null}
      {/* New entries are announced politely; the ones there when it opens are not. */}
      <ol
        ref={list}
        className={styles.thread}
        aria-label={t("thread.label")}
        aria-live="polite"
        aria-relevant="additions"
      >
        {shown.map((item) =>
          item.changes !== undefined ? (
            <ChangeLine
              key={item.key}
              item={item}
              time={Number.isFinite(item.at) && item.at > 0 ? when(item.at, clock) : undefined}
            />
          ) : (
            <EntryLine
              key={item.key}
              item={item}
              time={Number.isFinite(item.at) && item.at > 0 ? when(item.at, clock) : undefined}
              edit={edit}
              onStop={onStop}
              onContinue={continueIn(item.run)}
              onAskAgain={onAskAgain}
              reply={
                reply === undefined || item.run === undefined
                  ? undefined
                  : (more) => (item.run === undefined ? more : reply(item.run, item.who, more))
              }
              acts={
                <>
                  {item.kind === "log" ? (
                    <button
                      type="button"
                      className={styles.act}
                      data-quiet=""
                      aria-label={t("thread.copyEntry", { who: item.who })}
                      data-tip={t("thread.copy")}
                      onClick={() => {
                        navigator.clipboard.writeText(item.text).then(
                          () => {
                            say(t("row.copied"));
                          },
                          () => {
                            say(t("row.copyFailed"));
                          },
                        );
                      }}
                    >
                      {t("thread.copy")}
                    </button>
                  ) : null}
                  {item.note === undefined || onRemove === undefined ? null : (
                    <button
                      type="button"
                      className={styles.act}
                      data-part="remove-note"
                      aria-label={t(
                        item.kind === "session"
                          ? "thread.removeRequest"
                          : item.note.author === "user"
                            ? "thread.removeMine"
                            : "thread.removeNote",
                        { who: item.who },
                      )}
                      data-tip={t("thread.remove")}
                      onClick={() => {
                        if (item.note !== undefined) onRemove(item.note);
                      }}
                    >
                      <ViewIcon view="trash" />
                    </button>
                  )}
                </>
              }
            />
          ),
        )}
      </ol>
    </>
  );
}

/** The words a change names, in the order a line says them. */
const WORDS: readonly (readonly [TaskChange["what"], MessageId])[] = [
  ["title", "change.title"],
  ["brief", "change.brief"],
  ["description", "change.description"],
];

/**
 * A run of one actor's changes in words: "changed the brief and the description and added a
 * source", or nothing when all it did was move the task and back.
 */
function changeWords(
  changes: readonly TaskChange[],
  t: Translate,
  list: (items: readonly string[]) => string,
): string {
  if (changes[0]?.what === "created") return t("change.created");
  const of = (what: TaskChange["what"]) => changes.filter((change) => change.what === what);
  const words = WORDS.filter(([what]) => of(what).length > 0).map(([, id]) => t(id));
  const pages = of("page");
  const [page] = pages;
  const sources = of("source").length;
  const added = [
    ...(pages.length === 1 && page?.name !== undefined
      ? [t("change.page", { name: page.name })]
      : pages.length > 0
        ? [t("change.pages", { count: pages.length })]
        : []),
    ...(sources > 0 ? [t("change.sources", { count: sources })] : []),
  ];
  // Moved more than once: from where the first move began to where the last ended.
  const moves = of("moved");
  const from = moves[0]?.name ?? "";
  const to = moves.at(-1)?.to ?? "";
  return list([
    ...(words.length > 0 ? [t("change.changed", { what: list(words) })] : []),
    ...(added.length > 0 ? [t("change.added", { what: list(added) })] : []),
    ...(moves.length === 0 || from === to ? [] : [t("change.moved", { from, to })]),
  ]);
}

/** A small line: who made the task, or changed it, and when; no mark, no message. */
function ChangeLine({ item, time }: { readonly item: Item; readonly time: string | undefined }) {
  return (
    <li data-entry-key={item.key} tabIndex={-1} className={styles.entry} data-entry="change">
      <span className={styles.changeDot} aria-hidden="true" />
      <p className={styles.change}>
        <span className={styles.who} dir="auto">
          {item.who}
        </span>
        <span>{item.said}</span>
        {time === undefined ? null : (
          <time className={styles.when} dateTime={new Date(item.at).toISOString()}>
            {time}
          </time>
        )}
      </p>
    </li>
  );
}

function entryOf(list: HTMLOListElement | null, key: string): HTMLElement | null {
  return list?.querySelector<HTMLElement>(`[data-entry-key="${CSS.escape(key)}"]`) ?? null;
}

/**
 * One entry of the thread: its mark, who and when, then its words, or the box that corrects them
 * once its pen is pressed; its actions at its end, the pen last, so every pen keeps one place.
 */
function EntryLine({
  item,
  time,
  edit,
  onStop,
  onContinue,
  onAskAgain,
  reply,
  acts,
}: {
  readonly item: Item;
  /** When it was written, in the thread's short words. */
  readonly time: string | undefined;
  readonly edit: EntryEdit | undefined;
  readonly onStop: ((run: Run) => void) | undefined;
  readonly onContinue: ((run: Run) => void) | undefined;
  readonly onAskAgain: ((run: Run) => void) | undefined;
  readonly reply: ((more: ReactNode) => ReactNode) | undefined;
  /** Its other actions, before the pen. */
  readonly acts: ReactNode;
}) {
  const t = useT();
  const words = edit === undefined ? undefined : item.words;
  // The pen that opens the box: a box closed by a key gives the focus back to it.
  const opens = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useEditing(
    edit?.space ?? "",
    edit?.task ?? "",
    words?.ref ?? "brief",
    item.text,
    words !== undefined && words.partial === undefined,
  );
  // Saved words show at once, until the next read brings them.
  const [text, saved] = useSaved(item.text, edit?.base);
  return (
    <li
      data-entry-key={item.key}
      tabIndex={-1}
      className={styles.entry}
      data-entry={item.kind}
      data-state={item.state}
    >
      <span className={styles.mark} aria-hidden="true">
        <Mark mark={item.mark} />
      </span>
      <div>
        <div className={`${styles.meta} facts`}>
          <span className={styles.who} dir="auto">
            {item.who}
          </span>
          {item.mode === undefined ? null : <span title={item.modeTip}>{item.mode}</span>}
          {time === undefined ? null : (
            <time className={styles.when} dateTime={new Date(item.at).toISOString()}>
              {time}
            </time>
          )}
          {item.words?.edited === undefined ? null : (
            <span data-part="edited">{item.words.edited}</span>
          )}
        </div>
        {item.asked === undefined ? null : (
          <Asked words={item.asked.text} files={item.asked.files} part="asked" />
        )}
        {item.askedRemoved === true ? (
          <p className={`${styles.text} ${styles.state}`} data-part="asked-removed">
            {t("thread.requestRemoved")}
          </p>
        ) : null}
        {item.run !== undefined ? (
          <RunBody
            run={item.run}
            label={item.who}
            {...(onStop === undefined ? {} : { onStop })}
            {...(onContinue === undefined ? {} : { onContinue })}
            {...(onAskAgain === undefined ? {} : { onAskAgain })}
            reply={reply}
          />
        ) : editing && edit !== undefined && words !== undefined ? (
          <div className={styles.text}>
            <TextEditor
              space={edit.space}
              owner={edit.task}
              part={words.ref}
              label={words.box}
              text={text}
              max={item.kind === "log" ? LOG_MAX : TEXT_MAX}
              base={edit.base}
              save={(next, base) => edit.save(words.ref, next, base)}
              onDone={(next) => {
                saved(next);
                setEditing(false);
              }}
              opener={opens}
            />
          </div>
        ) : item.markdown ? (
          <div data-part="entry-text">
            <Markdown text={text} className={styles.text} files={item.files} />
          </div>
        ) : item.text === "" ? null : (
          <p className={`${styles.text} ${styles.state}`} data-part="entry-text" dir="auto">
            {item.text}
          </p>
        )}
        <FileStrip
          files={item.files}
          // The text names its files only while it is drawn: the editor in its place shows each.
          text={
            item.markdown && item.run === undefined && !(editing && edit !== undefined)
              ? text
              : undefined
          }
        />
        {edit === undefined || words === undefined ? null : (
          <KeptWords space={edit.space} owner={edit.task} part={words.ref} open={editing} />
        )}
        {item.again === undefined ? null : (
          <button
            type="button"
            className={styles.again}
            data-part="open-again"
            aria-label={t("thread.openAgainLabel", { label: item.who })}
            onClick={item.again}
          >
            {t("thread.openAgain")}
          </button>
        )}
        {item.inT3 === undefined ? null : (
          <button type="button" className={styles.again} data-part="open-in-t3" onClick={item.inT3}>
            {t("row.openInT3")}
          </button>
        )}
      </div>
      <span className={styles.acts}>
        {acts}
        {words === undefined || editing ? null : (
          <Pen
            label={words.pen}
            why={words.partial === undefined ? undefined : t("text.partial")}
            opens={opens}
            onPress={() => {
              setEditing(true);
            }}
          />
        )}
      </span>
    </li>
  );
}

/** An actor's mark: its instance's app mark, or its initials. */
export function Mark({ mark }: { readonly mark: ActorMark }) {
  return "letters" in mark ? mark.letters : <AppMark target={mark.target} app={mark.app} />;
}

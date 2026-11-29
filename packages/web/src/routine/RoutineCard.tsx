// A routine's card: what a person needs each time it comes back, in a task card's two columns and
// with its parts. Beside: its title, its brief and its schedule, each corrected in place (the
// schedule in words, read back as the person types), the area it is in (a task's picker, which moves
// it as it moves a task), its times done newest
// first, and Pause or Resume, "Finish routine…" and Move to Trash. In the content: the field for a
// note, the description (where its steps are), and its notes. Finishing for good is the one action
// behind a dialog: it is the only one that ends a routine, and the box never does it. A finished
// routine's card reads its words and notes, and changes nothing but where it is: the Trash.
import { useContext, useId, useRef, useState } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import type { OutputOf } from "@ttasks/contracts";
import { localDate } from "@ttasks/contracts/day";
import { parseRepeat } from "@ttasks/contracts/repeat";
import { formatRule, parseRule } from "@ttasks/contracts/schedule";
import { trail, type RoutineRow, type TaskRow } from "@ttasks/client/store";
import { areaSlots, formatDay, type Clock } from "@ttasks/client/today";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { ViewIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { Unsaved } from "../edit/Unsaved.tsx";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useList, useT } from "../i18n/intl.tsx";
import { scheduleWords } from "../row/schedule.ts";
import { Penned } from "../library/parts.tsx";
import { useLive } from "../store/hooks.ts";
import type { RoutineCardActions, RoutineChange } from "./actions.ts";
import { PlacePath } from "../task/PlacePath.tsx";
import { runners } from "../task/runs.ts";
import { whoOf } from "./model.ts";
import { AreaPicker } from "../task/AreaPicker.tsx";
import { NoteComposer } from "../task/Composer.tsx";
import type { DetailNote } from "../task/detail.ts";
import { Context } from "../task/Expanded.tsx";
import { useNoteWrites } from "../task/noteWrites.ts";
import { useTextWrites } from "../task/textWrites.ts";
import { Thread } from "../task/Thread.tsx";
import { SUMMARY_MAX } from "../unsent.ts";
/** An agent's words: as many as a run's request holds. */
const WORDS_MAX = 16_000;

import setupCss from "../app/Setup.module.css";
import cardCss from "../task/Expanded.module.css";
import css from "./Routine.module.css";

const styles = classes(css, [
  "card",
  "words",
  "fields",
  "label",
  "field",
  "brief",
  "quiet",
  "preview",
  "late",
  "part",
  "entries",
  "entry",
  "head",
  "menu",
  "where",
  "onRequest",
  "finishActions",
]);
const card = classes(cardCss, ["body", "side", "content", "composer", "hairline", "dot", "line"]);
const sheet = classes(setupCss, [
  "overlay",
  "modal",
  "dialog",
  "title",
  "lead",
  "primary",
  "secondary",
]);

/** A time done or skipped, as get_task's routine view gives it. */
export type RoutineEntryView = Extract<
  OutputOf<"task.get">,
  { view: "routine" }
>["history"][number];

/** What the card reads of a routine: its description, its notes and its times done. */
export interface RoutineRead {
  readonly context: string;
  /** Its notes, those to agents too. */
  readonly notes: readonly DetailNote[];
  /** Its newest times done or skipped, newest first. */
  readonly entries: readonly RoutineEntryView[];
  /** Where the feed was when it was read: a correction of what it shows is made from it. */
  readonly base: string | undefined;
}

export function RoutineCard({
  routine,
  read,
  failed,
  clock,
  actions,
}: {
  readonly routine: RoutineRow;
  /** None until the card's read is in: what it brings is drawn once, with it. */
  readonly read: RoutineRead | undefined;
  /** The last read failed: what shows, if anything, is the read before it. */
  readonly failed: boolean;
  readonly clock: Clock;
  readonly actions: RoutineCardActions;
}) {
  const t = useT();
  const { live } = useContext(Session);
  const say = useToast();
  const { instances } = useLive();
  const notes = useNoteWrites();
  const texts = useTextWrites();
  const [finishing, setFinishing] = useState(false);
  const day = (date: string) =>
    formatDay(date, clock.locale, { weekday: "short", day: "numeric", month: "short" });
  const active = routine.lifecycle === "active";
  const base = read?.base;
  return (
    <div className={`${card.body} ${styles.card}`} data-part="routine-card">
      {/* First in the document: below 1,024 px what it is and when come before its words. */}
      <div className={card.side}>
        {active ? (
          <Fields routine={routine} clock={clock} actions={actions} />
        ) : (
          <Brief routine={routine} actions={actions} />
        )}
        <Where routine={routine} />
        {/* Its actions come before its times done: those arrive with the read, and nothing they bring
            moves what is drawn under a click. */}
        <div className={styles.menu}>
          {active ? (
            <>
              <Button
                data-part="routine-pause"
                onPress={() => {
                  (routine.paused ? actions.resume : actions.pause)(routine);
                }}
              >
                {t(routine.paused ? "routine.resume" : "routine.pause")}
              </Button>
              {routine.by === "you" ? null : (
                <Button
                  data-part="routine-run-now"
                  onPress={() => {
                    actions.run(routine);
                  }}
                >
                  {t("routine.run")}
                </Button>
              )}
              <Button
                data-part="routine-finish"
                onPress={() => {
                  setFinishing(true);
                }}
              >
                {t("routine.finish")}
              </Button>
            </>
          ) : null}
          <Button
            data-part="move-to-trash"
            aria-label={t("fact.trash")}
            data-tip={t("fact.trash")}
            onPress={() => {
              actions.trash(routine);
            }}
          >
            <ViewIcon view="trash" />
          </Button>
        </div>
        {read === undefined ? null : (
          <>
            <h3 className={`${styles.label} ${styles.head}`}>{t("routine.entries")}</h3>
            {read.entries.length === 0 ? (
              <p className={styles.entry}>{t("routine.entriesNone")}</p>
            ) : (
              <ul className={styles.entries}>
                {read.entries.map((entry) => {
                  // The day it was done; the day it was for, when that is another.
                  const done = localDate(Date.parse(entry.at), clock.timeZone);
                  const due = entry.due?.date;
                  return (
                    <li
                      key={`${entry.at}-${due ?? ""}`}
                      className={styles.entry}
                      data-part="routine-entry"
                    >
                      <span className={styles.part}>{day(done)}</span>
                      {due === undefined ? (
                        <span className={styles.part}>{t("routine.entryExtra")}</span>
                      ) : due === done ? null : (
                        <span className={styles.part}>
                          {t("routine.entryFor", { date: day(due) })}
                        </span>
                      )}
                      {entry.state === "skipped" ? (
                        <span className={styles.part}>
                          {t(
                            entry.why === "run_failed"
                              ? "routine.entryRunFailed"
                              : "routine.entrySkipped",
                          )}
                        </span>
                      ) : null}
                      {entry.note === undefined ? null : (
                        <span className={styles.part}>{entry.note}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
      <div className={card.content}>
        {/* First in the content, from the card's first frame: nothing its read brings moves it. */}
        {active ? (
          <div className={card.composer}>
            <NoteComposer owner={routine.id} />
          </div>
        ) : null}
        {read === undefined ? null : (
          <>
            <Context
              task={routine}
              text={read.context}
              base={base}
              onAsk={undefined}
              write={
                active
                  ? (_, words, from) => actions.text(routine, "context", words, from)
                  : undefined
              }
              partial={false}
            />
            {read.notes.length === 0 ? null : (
              <>
                <hr className={card.hairline} />
                <Thread
                  notes={read.notes}
                  log={[]}
                  receipts={[]}
                  instances={instances}
                  partial={false}
                  onRemove={
                    !active || base === undefined
                      ? undefined
                      : (note) => {
                          notes.remove(routine, note, base).catch((error: unknown) => {
                            say(refusalText(error, t("note.notRemoved")));
                          });
                        }
                  }
                  edit={
                    !active || base === undefined
                      ? undefined
                      : {
                          space: live.spaceId ?? "",
                          task: routine.id,
                          base,
                          save: (entry, words, from) =>
                            texts.entry(routine, entry, words, from ?? base),
                        }
                  }
                />
              </>
            )}
          </>
        )}
        {failed ? (
          <p className={card.line} role="status" data-part="routine-read-failed">
            {t(read === undefined ? "routine.readFailed" : "routine.stale")}
          </p>
        ) : null}
      </div>
      {finishing ? (
        <ModalOverlay
          className={sheet.overlay}
          isOpen
          isDismissable
          onOpenChange={(open) => {
            if (!open) setFinishing(false);
          }}
        >
          <Modal className={sheet.modal}>
            <Dialog
              className={sheet.dialog}
              role="alertdialog"
              aria-label={t("routine.finishTitle", { title: routine.title })}
            >
              <Heading slot="title" level={2} className={sheet.title}>
                {t("routine.finishTitle", { title: routine.title })}
              </Heading>
              <p className={sheet.lead}>{t("routine.finishLead", { count: routine.entries })}</p>
              <div className={styles.finishActions}>
                <Button className={sheet.secondary} slot="close">
                  {t("routine.finishCancel")}
                </Button>
                <Button
                  className={sheet.primary}
                  data-part="routine-finish-confirm"
                  onPress={() => {
                    setFinishing(false);
                    actions.finish(routine);
                  }}
                >
                  {t("routine.finishConfirm")}
                </Button>
              </div>
            </Dialog>
          </Modal>
        </ModalOverlay>
      ) : null}
    </div>
  );
}

/**
 * A field's words: the row's until the person types, then theirs until the row changes, so an
 * untouched field follows a change made elsewhere and a saved one shows what was saved. True once
 * the person typed.
 */
function useTyped(shown: string): readonly [string, (typed: string) => void, boolean] {
  const [typed, setTyped] = useState<{ readonly over: string; readonly words: string }>();
  if (typed !== undefined && typed.over !== shown) setTyped(undefined);
  const touched = typed !== undefined && typed.over === shown;
  return [
    touched ? typed.words : shown,
    (words) => {
      setTyped({ over: shown, words });
    },
    touched,
  ];
}

/**
 * The routine's title, brief and schedule, each with its word above it. The title and the
 * schedule are corrected in place and saved with Enter or on leaving the field, and only once the
 * person changed them; the schedule is in the words the row shows, read back as the person types,
 * and words that are no schedule say so and save nothing. A refused save keeps what was typed.
 */
function Fields({
  routine,
  clock,
  actions,
}: {
  readonly routine: RoutineRow;
  readonly clock: Clock;
  readonly actions: RoutineCardActions;
}) {
  const t = useT();
  const list = useList();
  const id = useId();
  const wording = { t, list, locale: clock.locale };
  const rule = parseRule(routine.rule);
  const shown = rule === undefined ? routine.rule : scheduleWords(rule, wording);
  const [title, setTitle, titled] = useTyped(routine.title);
  const [words, setWords, worded] = useTyped(shown);
  // Each change goes through the edit queue in turn; only the same value of a field while it is on
  // its way (Enter, then leaving the field) is not sent twice.
  const sending = useRef(new Map<string, string>());
  const read = parseRepeat(words, clock.today);
  const save = (change: RoutineChange) => {
    const [[field, value] = ["", ""]] = Object.entries(change);
    if (sending.current.get(field) === value) return;
    sending.current.set(field, value);
    void actions.change(routine, change).finally(() => {
      if (sending.current.get(field) === value) sending.current.delete(field);
    });
  };
  const saveTitle = () => {
    const next = title.trim();
    if (titled && next !== "" && next !== routine.title) save({ title: next });
  };
  const saveRule = () => {
    if (!worded || read === undefined) return;
    const next = formatRule(read);
    if (next !== routine.rule) save({ rule: next });
  };
  // A paused Refresh runs when it is pressed: its schedule is what Resume would put on.
  const onRequest = routine.role === "refresh" && routine.paused;
  return (
    <div className={styles.fields}>
      <label className={styles.label} htmlFor={`${id}-title`}>
        {t("routine.title")}
      </label>
      <input
        id={`${id}-title`}
        className={styles.field}
        data-part="routine-title"
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
        onBlur={saveTitle}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) saveTitle();
        }}
      />
      {onRequest ? <OnRequest routine={routine} clock={clock} /> : null}
      <Brief routine={routine} actions={actions} />
      <label className={styles.label} htmlFor={`${id}-schedule`}>
        {t(onRequest ? "refresh.scheduleOnResume" : "routine.schedule")}
      </label>
      <input
        id={`${id}-schedule`}
        className={styles.field}
        data-part="routine-schedule"
        aria-describedby={`${id}-read`}
        aria-invalid={read === undefined}
        value={words}
        onChange={(event) => {
          setWords(event.target.value);
        }}
        onBlur={saveRule}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) saveRule();
        }}
      />
      <p
        id={`${id}-read`}
        className={read === undefined ? `${styles.preview} ${styles.late}` : styles.preview}
        data-part="routine-schedule-preview"
        aria-live="polite"
      >
        {read === undefined ? t("routine.notASchedule") : scheduleWords(read, wording)}
      </p>
      {routine.by === "you" ? null : <Agent routine={routine} save={save} actions={actions} />}
    </div>
  );
}

/** The brief, one line under the title, written and corrected behind its pen as a task's is. */
function Brief({
  routine,
  actions,
}: {
  readonly routine: RoutineRow;
  readonly actions: RoutineCardActions;
}) {
  const t = useT();
  const { live } = useContext(Session);
  const summary = routine.summary ?? "";
  return (
    <Penned
      owner={routine.id}
      part="summary"
      label={t("task.summary")}
      pen={t(summary === "" ? "text.addSummary" : "text.editSummary")}
      text={summary}
      base={live.store.asOf}
      max={SUMMARY_MAX}
      line
      clears
      save={
        routine.lifecycle === "active"
          ? (words, base) => actions.text(routine, "summary", words, base)
          : undefined
      }
      view={(text, pen) =>
        text === "" && pen === null ? null : (
          <div className={styles.brief} data-part="routine-brief">
            <span className={text === "" ? styles.quiet : undefined} dir="auto">
              {text === "" ? t("text.addSummary") : text}
            </span>
            {pen}
          </div>
        )
      }
    />
  );
}

/**
 * The routine as the task's picker reads a row: its place, reference and version. What it says of a
 * task's list does not apply to a routine, which is in no list but Routines.
 */
const pickedAs = (routine: RoutineRow): TaskRow => ({
  ...routine,
  status: "",
  inbox: false,
  created_at: 0,
});

/**
 * Where the routine is: a routine is a tree's, so its place is a project. One that comes back is
 * moved by the task's picker; a finished one names the projects it is in, as a task's card does,
 * and none in the space itself.
 */
function Where({ routine }: { readonly routine: RoutineRow }) {
  const t = useT();
  const state = useLive();
  if (routine.lifecycle === "active") {
    return (
      <div className={styles.where} data-part="routine-where">
        <span className={styles.label}>{t("fact.project")}</span>
        <AreaPicker task={pickedAs(routine)} />
        <Unsaved task={routine.id} field="grouping" />
      </div>
    );
  }
  const path = trail(state.nodes, routine.parent);
  const [area] = path;
  if (area === undefined) return null;
  const slot = areaSlots(state.nodes).get(area.id) ?? 1;
  return (
    <p className={styles.where} data-part="routine-where">
      <span className={styles.label}>{t("fact.project")}</span>
      <span className={`${card.dot} slot-${String(slot)}`} aria-hidden="true" data-slot={slot} />
      <PlacePath titles={path.map((node) => node.title)} />
    </p>
  );
}

/** The routine's notes as get_task's sections give them, as a task's thread holds them. */
export function notesOf(sections: {
  readonly notes?: readonly NoteView[] | undefined;
  readonly instructions?: readonly NoteView[] | undefined;
}): DetailNote[] {
  return [...(sections.instructions ?? []), ...(sections.notes ?? [])].map((note) => ({
    kind: "note",
    ref: note.ref,
    author: note.author,
    at: note.at,
    text: note.text,
    forAgents: note.for_agents,
    ...(note.edited === undefined ? {} : { edited: note.edited }),
  }));
}

type NoteView = NonNullable<
  NonNullable<Extract<OutputOf<"task.get">, { view: "routine" }>["sections"]>["notes"]
>[number];

/** A paused Refresh runs when the person presses it: its schedule waits for Resume. */
function OnRequest({ routine, clock }: { readonly routine: RoutineRow; readonly clock: Clock }) {
  const t = useT();
  const list = useList();
  const rule = parseRule(routine.rule);
  const words =
    rule === undefined ? routine.rule : scheduleWords(rule, { t, list, locale: clock.locale });
  return (
    <p className={styles.onRequest} data-part="routine-on-request">
      {t("refresh.onRequest", {
        // The schedule's words begin a sentence of their own; here they go on one.
        schedule: words.charAt(0).toLocaleLowerCase(clock.locale) + words.slice(1),
      })}
    </p>
  );
}

/**
 * An agent's routine's agent and its words. The agent is picked among this computer's that run in
 * the background, with the one it has even when it is not set up here, and saved at once. The words
 * are written and corrected behind their pen as the description is, so a reload or a refusal keeps
 * what was typed.
 */
function Agent({
  routine,
  save,
  actions,
}: {
  readonly routine: RoutineRow;
  readonly save: (change: RoutineChange) => void;
  readonly actions: RoutineCardActions;
}) {
  const t = useT();
  const id = useId();
  const { live } = useContext(Session);
  const { instances } = useLive();
  const agents = runners(instances);
  const here = agents.some((i) => i.key === routine.by);
  const words = routine.words ?? "";
  return (
    <>
      <label className={styles.label} htmlFor={`${id}-who`}>
        {t("routine.who")}
      </label>
      <select
        id={`${id}-who`}
        className={styles.field}
        data-part="routine-who"
        value={routine.by}
        onChange={(event) => {
          if (event.target.value !== routine.by) save({ agent: event.target.value });
        }}
      >
        {here ? null : <option value={routine.by}>{whoOf(routine, instances, t)}</option>}
        {agents.map((agent) => (
          <option key={agent.key} value={agent.key}>
            {agent.label}
          </option>
        ))}
      </select>
      <Penned
        owner={routine.id}
        part="words"
        label={t("routine.words")}
        pen={t("routine.editWords")}
        text={words}
        base={live.store.asOf}
        max={WORDS_MAX}
        paragraphs
        save={(typed, base) => actions.text(routine, "words", typed, base)}
        view={(text, pen) => (
          <div className={styles.words} data-part="routine-words">
            <span className={styles.label}>{t("routine.words")}</span>
            <span dir="auto">{text}</span>
            {pen}
          </div>
        )}
      />
    </>
  );
}

// A routine's window: what a person needs each time it comes back, in a task's frame and with its
// parts (see RoutineWindow). Finishing for good is the one action behind a dialog: it is the only one
// that ends a routine, and the box never does it. A finished routine's window reads its words and
// notes, and changes nothing but where it is: the Trash.
import { useContext, useEffect, useId, useRef, useState } from "react";
import {
  Button,
  Dialog,
  Heading,
  Menu,
  MenuItem,
  MenuTrigger,
  Modal,
  ModalOverlay,
  Popover,
} from "react-aria-components";
import type { OutputOf } from "@ttasks/contracts";
import { localDate } from "@ttasks/contracts/day";
import { parseRepeat } from "@ttasks/contracts/repeat";
import { formatRule, parseRule } from "@ttasks/contracts/schedule";
import { trail, type RoutineRow, type TaskRow } from "@ttasks/client/store";
import { areaSlots, formatDay, type Clock } from "@ttasks/client/today";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { MoreIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { Unsaved } from "../edit/Unsaved.tsx";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useList, useT } from "../i18n/intl.tsx";
import { scheduleWords } from "../row/schedule.ts";
import { useClock } from "../row/useClock.ts";
import { Penned } from "../library/parts.tsx";
import { useLive } from "../store/hooks.ts";
import { useRoutineActions, type RoutineCardActions, type RoutineChange } from "./actions.ts";
import { useRoutineWindow } from "./address.ts";
import { LoopIcon, type RoutineActions } from "./Routine.tsx";
import { pathText, PlacePath } from "../task/PlacePath.tsx";
import { runners } from "../task/runs.ts";
import { whenOf, whoOf } from "./model.ts";
import { AreaPicker } from "../task/AreaPicker.tsx";
import { NoteComposer } from "../task/Composer.tsx";
import type { DetailNote } from "../task/detail.ts";
import { Fact } from "../task/Facts.tsx";
import { Context } from "../task/TaskWindow.tsx";
import { useNoteWrites } from "../task/noteWrites.ts";
import { useTextWrites } from "../task/textWrites.ts";
import { Thread } from "../task/Thread.tsx";
import { SUMMARY_MAX, TITLE_MAX } from "../unsent.ts";
import { toolClass, WindowFrame, WindowOverlay } from "../window/Window.tsx";
/** An agent's words: as many as a run's request holds. */
const WORDS_MAX = 16_000;

import setupCss from "../app/Setup.module.css";
import cardCss from "../task/Task.module.css";
import css from "./Routine.module.css";

const styles = classes(css, [
  "words",
  "label",
  "brief",
  "quiet",
  "preview",
  "late",
  "part",
  "entries",
  "entry",
  "head",
  "onRequest",
  "finishActions",
]);
const loop = classes(css, ["box", "still"]);
// The task window's own rows, fields and menu: the windows are one thing to the person.
const card = classes(cardCss, [
  "hairline",
  "dot",
  "line",
  "facts",
  "move",
  "menu",
  "menuItem",
  "titleEdit",
  "waitingField",
]);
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

/**
 * A routine in its window, over the page the person is in (routine/address.ts): the routine's
 * frame is a task's. The loop box logs this time and never finishes it; the title is corrected in
 * place, the brief under it as a task's. The main column holds what it is (an agent's words, the
 * description), its times done newest first and its notes; the properties when it comes back (the
 * schedule in words, read back as the person types), who does it, where it is, and Pause or
 * Resume. "Finish routine…" and Move to Trash are in the menu, the note's field at the foot.
 */
export function RoutineWindow({ routine }: { readonly routine: RoutineRow }) {
  const windows = useRoutineWindow();
  const actions = useRoutineActions();
  return (
    <WindowOverlay label={routine.title} id={routine.id} name={routine.ref} onClose={windows.close}>
      <ReadRoutine routine={routine} actions={actions} onClose={windows.close} />
    </WindowOverlay>
  );
}

/** The routine's card with what it reads (useRoutineRead). */
export function ReadRoutine({
  routine,
  actions,
  onClose,
}: {
  readonly routine: RoutineRow;
  readonly actions: RoutineCardActions & Pick<RoutineActions, "done">;
  readonly onClose: () => void;
}) {
  const clock = useClock(false);
  const { read, failed } = useRoutineRead(routine);
  return (
    <RoutineCard
      routine={routine}
      read={read}
      failed={failed}
      clock={clock}
      actions={actions}
      onClose={onClose}
    />
  );
}

/** The frame's parts for a routine: see RoutineWindow. */
export function RoutineCard({
  routine,
  read,
  failed,
  clock,
  actions,
  onClose,
}: {
  readonly routine: RoutineRow;
  /** None until the read is in: what it brings is drawn once, with it. */
  readonly read: RoutineRead | undefined;
  /** The last read failed: what shows, if anything, is the read before it. */
  readonly failed: boolean;
  readonly clock: Clock;
  readonly actions: RoutineCardActions & Pick<RoutineActions, "done">;
  readonly onClose: () => void;
}) {
  const t = useT();
  const { live } = useContext(Session);
  const say = useToast();
  const state = useLive();
  const notes = useNoteWrites();
  const texts = useTextWrites();
  const [finishing, setFinishing] = useState(false);
  const day = (date: string) =>
    formatDay(date, clock.locale, { weekday: "short", day: "numeric", month: "short" });
  const active = routine.lifecycle === "active";
  const base = read?.base;
  const path = trail(state.nodes, routine.parent).map((node) => node.title);
  const when = whenOf(routine, clock);
  return (
    <>
      <WindowFrame
        id={routine.id}
        path={
          <span dir="auto">{path.length === 0 ? t("nav.routines") : pathText(path, 0, t)}</span>
        }
        menu={
          <RoutineMenu
            routine={routine}
            onFinish={() => {
              setFinishing(true);
            }}
            onTrash={() => {
              actions.trash(routine);
              onClose();
            }}
          />
        }
        onClose={onClose}
        lead={
          active ? (
            <button
              type="button"
              className={loop.box}
              data-part="routine-check"
              aria-label={t("routine.done", { title: routine.title })}
              onClick={() => {
                actions.done(routine);
              }}
            >
              <LoopIcon />
            </button>
          ) : (
            <span className={`${loop.box} ${loop.still}`} aria-hidden="true">
              <LoopIcon />
            </span>
          )
        }
        heading={active ? <Title routine={routine} actions={actions} /> : routine.title}
        title={<Brief routine={routine} actions={actions} />}
        main={
          <div data-part="routine-card">
            {routine.by === "you" ? null : <Words routine={routine} actions={actions} />}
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
                {read.notes.length === 0 ? null : (
                  <>
                    <hr className={card.hairline} />
                    <Thread
                      notes={read.notes}
                      log={[]}
                      receipts={[]}
                      instances={state.instances}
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
        }
        side={
          <dl className={card.facts} aria-label={t("fact.label")} data-editable="">
            {active ? <Schedule routine={routine} clock={clock} actions={actions} /> : null}
            <Fact label={t("routine.when")}>
              <span data-part="routine-when">{t(when.id, when.values)}</span>
            </Fact>
            {active && routine.by !== "you" ? <Who routine={routine} actions={actions} /> : null}
            <Fact label={t("fact.project")}>
              <Where routine={routine} />
            </Fact>
            {active ? (
              <Fact label={t("fact.status")}>
                <div>
                  <button
                    type="button"
                    className={card.move}
                    data-part="routine-pause"
                    onClick={() => {
                      (routine.paused ? actions.resume : actions.pause)(routine);
                    }}
                  >
                    {t(routine.paused ? "routine.resume" : "routine.pause")}
                  </button>
                </div>
                {routine.by === "you" ? null : (
                  <div>
                    <button
                      type="button"
                      className={card.move}
                      data-part="routine-run-now"
                      onClick={() => {
                        actions.run(routine);
                      }}
                    >
                      {t("routine.run")}
                    </button>
                  </div>
                )}
              </Fact>
            ) : null}
          </dl>
        }
        foot={active ? <NoteComposer owner={routine.id} /> : undefined}
      />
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
    </>
  );
}

/** The routine's window from its address: nothing for a routine the space does not have. */
export function RoutineAt({ routineRef }: { readonly routineRef: string }) {
  const state = useLive();
  const routine = [...state.routines.values()].find(
    (r) => (r.ref === routineRef || r.id === routineRef) && r.deleted_at === undefined,
  );
  return routine === undefined ? null : <RoutineWindow key={routine.id} routine={routine} />;
}

/** The rare actions, in the header's menu as a task's are: Finish routine… and Move to Trash. */
function RoutineMenu({
  routine,
  onFinish,
  onTrash,
}: {
  readonly routine: RoutineRow;
  readonly onFinish: () => void;
  readonly onTrash: () => void;
}) {
  const t = useT();
  const label = t("window.menu");
  return (
    <MenuTrigger>
      <Button className={toolClass} data-part="window-menu" aria-label={label}>
        <MoreIcon />
      </Button>
      <Popover className={card.menu} placement="bottom end" offset={4}>
        <Menu
          aria-label={label}
          onAction={(key) => {
            if (key === "finish") onFinish();
            else if (key === "trash") onTrash();
          }}
        >
          {routine.lifecycle === "active" ? (
            <MenuItem id="finish" className={card.menuItem} data-part="routine-finish">
              {t("routine.finish")}
            </MenuItem>
          ) : null}
          <MenuItem id="trash" className={card.menuItem} data-part="move-to-trash">
            {t("fact.trash")}
          </MenuItem>
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

/**
 * What the window reads of a routine: its description, notes and times done, read again when the
 * feed brings a change of the routine and when the feed is back after a break. Only the newest read
 * applies; a failed one keeps what shows, and says so.
 */
function useRoutineRead(routine: RoutineRow): {
  readonly read: RoutineRead | undefined;
  readonly failed: boolean;
} {
  const { api, live } = useContext(Session);
  const [read, setRead] = useState<RoutineRead | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    let newest = 0;
    const load = () => {
      newest += 1;
      const mine = newest;
      const base = live.store.asOf;
      api.client.task
        .get({ task: routine.ref, sections: ["context", "notes", "instructions"] })
        .then(
          (got) => {
            if (!current || mine !== newest || got.view !== "routine") return;
            setRead({
              context: got.routine.context ?? "",
              notes: notesOf(got.sections ?? {}),
              entries: got.history,
              base,
            });
            setFailed(false);
          },
          (error: unknown) => {
            if (!current || mine !== newest || live.failed(error)) return;
            setFailed(true);
          },
        );
    };
    load();
    const changed = live.onChanges(({ changes }) => {
      if (changes.some((c) => c.type === "routine" && c.id === routine.id)) load();
    });
    const back = live.onBack(load);
    return () => {
      current = false;
      changed();
      back();
    };
  }, [api, live, routine.ref, routine.id]);
  return { read, failed };
}

/** Saves one change of the routine at a time; the same value while it is on its way goes once. */
function useSave(
  routine: RoutineRow,
  actions: RoutineCardActions,
): (change: RoutineChange) => void {
  const sending = useRef(new Map<string, string>());
  return (change) => {
    const [[field, value] = ["", ""]] = Object.entries(change);
    if (sending.current.get(field) === value) return;
    sending.current.set(field, value);
    void actions.change(routine, change).finally(() => {
      if (sending.current.get(field) === value) sending.current.delete(field);
    });
  };
}

/** The title as the heading, corrected in place: saved on Enter or when the field is left. */
function Title({
  routine,
  actions,
}: {
  readonly routine: RoutineRow;
  readonly actions: RoutineCardActions;
}) {
  const t = useT();
  const save = useSave(routine, actions);
  const [title, setTitle, titled] = useTyped(routine.title);
  const saveTitle = () => {
    const next = title.trim();
    if (titled && next !== "" && next !== routine.title) save({ title: next });
  };
  return (
    <span className={card.titleEdit}>
      <input
        data-part="routine-title"
        data-rest=""
        aria-label={t("routine.title")}
        value={title}
        maxLength={TITLE_MAX}
        dir="auto"
        onChange={(event) => {
          setTitle(event.target.value);
        }}
        onBlur={saveTitle}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) saveTitle();
        }}
      />
    </span>
  );
}

/** When it comes back, in words, read back as the person types; saved on Enter or when left. */
function Schedule({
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
  const save = useSave(routine, actions);
  const wording = { t, list, locale: clock.locale };
  const rule = parseRule(routine.rule);
  const [words, setWords, worded] = useTyped(
    rule === undefined ? routine.rule : scheduleWords(rule, wording),
  );
  const read = parseRepeat(words, clock.today);
  const saveRule = () => {
    if (!worded || read === undefined) return;
    const next = formatRule(read);
    if (next !== routine.rule) save({ rule: next });
  };
  // A paused Refresh runs when it is pressed: its schedule is what Resume would put on.
  const onRequest = routine.role === "refresh" && routine.paused;
  const label = t(onRequest ? "refresh.scheduleOnResume" : "routine.schedule");
  return (
    <Fact label={label}>
      {onRequest ? <OnRequest routine={routine} clock={clock} /> : null}
      <input
        className={card.waitingField}
        data-part="routine-schedule"
        aria-label={label}
        aria-describedby={`${id}-read`}
        aria-invalid={read === undefined}
        value={words}
        dir="auto"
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
    </Fact>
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
  const state = useLive();
  if (routine.lifecycle === "active") {
    return (
      <span data-part="routine-where">
        <AreaPicker task={pickedAs(routine)} />
        <Unsaved task={routine.id} field="grouping" />
      </span>
    );
  }
  const path = trail(state.nodes, routine.parent);
  const [area] = path;
  if (area === undefined) return null;
  const slot = areaSlots(state.nodes).get(area.id) ?? 1;
  return (
    <span data-part="routine-where">
      <span className={`${card.dot} slot-${String(slot)}`} aria-hidden="true" data-slot={slot} />
      <PlacePath titles={path.map((node) => node.title)} />
    </span>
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

/** Who does an agent's routine: one of this computer's agents that run in the background, or the one it has. */
function Who({
  routine,
  actions,
}: {
  readonly routine: RoutineRow;
  readonly actions: RoutineCardActions;
}) {
  const t = useT();
  const { instances } = useLive();
  const save = useSave(routine, actions);
  const agents = runners(instances);
  const here = agents.some((i) => i.key === routine.by);
  return (
    <Fact label={t("routine.who")}>
      <select
        className={card.waitingField}
        data-part="routine-who"
        aria-label={t("routine.who")}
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
    </Fact>
  );
}

/**
 * The words an agent's routine works from each time, written and corrected behind their pen as the
 * description is, so a reload or a refusal keeps what was typed.
 */
function Words({
  routine,
  actions,
}: {
  readonly routine: RoutineRow;
  readonly actions: RoutineCardActions;
}) {
  const t = useT();
  const { live } = useContext(Session);
  return (
    <Penned
      owner={routine.id}
      part="words"
      label={t("routine.words")}
      pen={t("routine.editWords")}
      text={routine.words ?? ""}
      base={live.store.asOf}
      max={WORDS_MAX}
      paragraphs
      save={
        routine.lifecycle === "active"
          ? (typed, base) => actions.text(routine, "words", typed, base)
          : undefined
      }
      view={(text, pen) => (
        <div className={styles.words} data-part="routine-words">
          <span className={styles.label}>{t("routine.words")}</span>
          <span dir="auto">{text}</span>
          {pen}
        </div>
      )}
    />
  );
}

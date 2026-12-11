// A routine's window: what a person needs each time it comes back, in a task's shape and with its
// parts (see RoutineWindow). Finishing for good is the one action behind a dialog: it is the only one
// that ends a routine, and the box never does it. A finished routine's window reads its words and
// notes, and changes nothing but where it is: the Trash.
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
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
import type { Instance } from "@ttasks/contracts/runs";
import type { Clock } from "@ttasks/client/today";
import { AppMark } from "../app/AppMark.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { MoreIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { Unsaved } from "../edit/Unsaved.tsx";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useList, useT } from "../i18n/intl.tsx";
import { CalendarIcon, PersonIcon, RunIcon, StatusIcon } from "../row/icons.tsx";
import { dayTone, priorityOf, priorityTip, routineCheckName } from "../row/model.ts";
import priorityCss from "../row/priority.module.css";
import { sayMsg } from "../row/say.ts";
import { scheduleWords } from "../row/schedule.ts";
import { useClock } from "../row/useClock.ts";
import { Penned } from "../library/parts.tsx";
import { useLive } from "../store/hooks.ts";
import { useRoutineActions, type RoutineCardActions, type RoutineChange } from "./actions.ts";
import { useRoutineWindow } from "./address.ts";
import { LoopIcon, type RoutineActions } from "./Routine.tsx";
import { ChipMenu, Chips, chipClass, Still } from "../task/Chip.tsx";
import chipCss from "../task/Chips.module.css";
import { runners } from "../task/runs.ts";
import { AgentPicker } from "../task/AgentPicker.tsx";
import {
  goneModel,
  keptChoice,
  modelName,
  routineRunChoice,
  type RunChoice,
} from "../row/launch.ts";
import { routineDay, runOf, whenOf, whoOf } from "./model.ts";
import { AreaPicker } from "../task/AreaPicker.tsx";
import { NoteComposer } from "../task/Composer.tsx";
import type { EntryFile } from "../files/files.ts";
import type { DetailNote } from "../task/detail.ts";
import { Description } from "../task/TaskWindow.tsx";
import { moverOf, PathEnd, WindowPath } from "../task/WindowPath.tsx";
import { useNoteWrites } from "../task/noteWrites.ts";
import { useTextWrites } from "../task/textWrites.ts";
import { Thread } from "../task/Thread.tsx";
import { keepTextDraft, pageLeaving, readTextDraft, BRIEF_MAX, TITLE_MAX } from "../unsent.ts";
import { toolClass, WindowFrame, WindowOverlay, type FrameMove } from "../window/Window.tsx";
import { FilesOf, usePanel } from "../panel/context.ts";

import setupCss from "../app/Setup.module.css";
import cardCss from "../task/Task.module.css";
import css from "./Routine.module.css";
import { dimMotion, surfaceMotion } from "../theme/motion.ts";

/** An agent's words: as many as a run's request holds. */
export const WORDS_MAX = 16_000;

const styles = classes(css, [
  "words",
  "said",
  "label",
  "quiet",
  "lines",
  "preview",
  "late",
  "part",
  "entries",
  "entry",
  "head",
  "onRequest",
  "finishActions",
]);
const chip = classes(chipCss, ["facts", "openSplit", "open", "label"]);
const loop = classes(css, ["box", "still"]);
const { cue } = classes(priorityCss, ["cue"]);
// The task window's own rows, fields and menu: the windows are one thing to the person.
const card = classes(cardCss, ["brief", "hairline", "line", "menu", "menuItem", "titleEdit"]);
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
  readonly description: string;
  /** The files its description places. */
  readonly descriptionFiles: readonly EntryFile[];
  /** Its notes, those to agents too. */
  readonly notes: readonly DetailNote[];
  /** Its newest times done or skipped, newest first. */
  readonly entries: readonly RoutineEntryView[];
  /** Where the feed was when it was read: a correction of what it shows is made from it. */
  readonly base: string | undefined;
}

/**
 * A routine in its window, over the page the person is in (routine/address.ts), in a task's shape.
 * The loop box logs this time and never finishes it; the title is corrected in place, the brief
 * under it as a task's, and its reference ends the header's path and moves it. Its facts are chips
 * under the brief: whether it comes back or is paused, its schedule in words (read back as the
 * person types), when it comes next with Skip once it is due, who does it, and how an agent's run
 * stands. An agent's Run now is in the header, as a task's Open is; "Finish routine…", Stop
 * repeating and Move to Trash are in its menu. The main column holds what it is (an agent's words,
 * the description), its times done newest first and its notes, the note's field at the foot.
 */
function RoutineWindow({ routine }: { readonly routine: RoutineRow }) {
  const windows = useRoutineWindow();
  const actions = useRoutineActions();
  const panel = usePanel();
  return (
    <WindowOverlay
      label={routine.title}
      id={routine.id}
      name={routine.ref}
      onClose={windows.close}
      fit
    >
      <ReadRoutine
        routine={routine}
        actions={actions}
        onClose={windows.close}
        move={
          panel === undefined
            ? undefined
            : {
                to: "panel",
                go: () => {
                  panel.open({ kind: "routine", ref: routine.ref, title: routine.title }, true);
                  windows.close();
                },
              }
        }
      />
    </WindowOverlay>
  );
}

/** The routine's card with what it reads (useRoutineRead). */
export function ReadRoutine({
  routine,
  actions,
  onClose,
  move,
}: {
  readonly routine: RoutineRow;
  readonly actions: RoutineCardActions & Pick<RoutineActions, "done" | "skip" | "pause" | "resume">;
  /** None in the side panel, whose tabs close what they show. */
  readonly onClose?: (() => void) | undefined;
  readonly move?: FrameMove | undefined;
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
      move={move}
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
  move,
}: {
  readonly routine: RoutineRow;
  /** None until the read is in: what it brings is drawn once, with it. */
  readonly read: RoutineRead | undefined;
  /** The last read failed: what shows, if anything, is the read before it. */
  readonly failed: boolean;
  readonly clock: Clock;
  readonly actions: RoutineCardActions & Pick<RoutineActions, "done" | "skip" | "pause" | "resume">;
  readonly onClose?: (() => void) | undefined;
  readonly move?: FrameMove | undefined;
}) {
  const t = useT();
  const { live } = useContext(Session);
  const say = useToast();
  const state = useLive();
  const notes = useNoteWrites();
  const texts = useTextWrites();
  const [finishing, setFinishing] = useState(false);
  const active = routine.lifecycle === "active";
  const base = read?.base;
  const path = trail(state.nodes, routine.parent);
  const when = whenOf(routine, clock);
  const run = runOf(routine, clock);
  const list = useList();
  const priority = priorityOf(routine.priority);
  const tip = priorityTip(priority);
  const schedule = useSchedule(routine, clock, actions);
  const agent =
    routine.by === "you" ? undefined : state.instances.find((i) => i.key === routine.by);
  const due = active && !routine.paused && routine.due_date <= clock.today;
  return (
    <FilesOf value={{ kind: "routine", ref: routine.ref }}>
      <WindowFrame
        id={routine.id}
        path={
          <WindowPath
            nodes={path}
            end={
              active ? (
                <AreaPicker
                  task={pickedAs(routine)}
                  trigger={moverOf(t("window.move", { ref: routine.ref }), routine.ref)}
                />
              ) : (
                <PathEnd>{routine.ref}</PathEnd>
              )
            }
          />
        }
        menu={
          <>
            {active && routine.by !== "you" ? (
              <span className={chip.openSplit}>
                <button
                  type="button"
                  className={chip.open}
                  data-part="routine-run-now"
                  aria-label={t("routine.run")}
                  onClick={() => {
                    actions.run(routine);
                  }}
                >
                  {agent === undefined ? (
                    <RunIcon />
                  ) : (
                    <AppMark target={agent.target} app={agent.app} />
                  )}
                  <span className={chip.label} aria-hidden="true">
                    <span>{t("routine.run")}</span>
                  </span>
                </button>
              </span>
            ) : null}
            <RoutineMenu
              routine={routine}
              onFinish={() => {
                setFinishing(true);
              }}
              onToTask={() => {
                actions.toTask(routine);
              }}
              onTrash={() => {
                actions.trash(routine);
              }}
            />
          </>
        }
        onClose={onClose}
        move={move}
        lead={
          active ? (
            <button
              type="button"
              className={`${loop.box} ${cue}`}
              data-part="routine-check"
              data-priority={priority}
              data-tip={tip === undefined ? undefined : sayMsg(t, tip)}
              aria-label={sayMsg(t, routineCheckName(routine.title, priority))}
              onClick={() => {
                actions.done(routine);
              }}
            >
              <LoopIcon />
            </button>
          ) : (
            <span
              className={`${loop.box} ${loop.still} ${cue}`}
              data-priority={priority}
              aria-hidden="true"
            >
              <LoopIcon />
            </span>
          )
        }
        heading={active ? <Title routine={routine} actions={actions} /> : routine.title}
        title={
          <>
            <Brief routine={routine} actions={actions} />
            <div className={chip.facts}>
              <Chips>
                {active ? (
                  <ChipMenu
                    part="routine-status"
                    label={t("fact.status")}
                    value={routine.paused ? "paused" : "active"}
                    shown={t(routine.paused ? "routine.paused" : "routine.active")}
                    icon={<StatusIcon />}
                    choices={[
                      { key: "active", text: t("routine.active") },
                      { key: "paused", text: t("routine.paused") },
                    ]}
                    onChoose={(key) => {
                      (key === "paused" ? actions.pause : actions.resume)(routine);
                    }}
                  />
                ) : (
                  <Still part="routine-when" label={t("fact.status")} icon={<StatusIcon />}>
                    {capital(t(when.id, when.values), clock)}
                  </Still>
                )}
                {active ? (
                  schedule.chip
                ) : (
                  <Still
                    part="routine-schedule-words"
                    label={t("routine.schedule")}
                    icon={<LoopIcon />}
                  >
                    {scheduleOf(routine, clock, t, list)}
                  </Still>
                )}
                {/* A paused routine comes back only once resumed: it has no day. */}
                {active && !routine.paused ? (
                  <Still
                    part="routine-when"
                    label={t("routine.when")}
                    icon={<CalendarIcon />}
                    tone={dayTone(routine.due_date, clock.today)}
                  >
                    {capital(t(when.id, when.values), clock)}
                  </Still>
                ) : null}
                {/* Its open time due, it can be skipped here as on its row. */}
                {due ? (
                  <button
                    type="button"
                    className={chipClass.back}
                    data-part="routine-skip"
                    aria-label={t("routine.skipThis", { title: routine.title })}
                    onClick={() => {
                      actions.skip(routine);
                    }}
                  >
                    {t("routine.skip")}
                  </button>
                ) : null}
                {active && routine.by !== "you" ? (
                  <Who routine={routine} actions={actions} />
                ) : (
                  <Still
                    part="routine-who-words"
                    label={t("routine.who")}
                    icon={
                      agent === undefined ? (
                        <PersonIcon />
                      ) : (
                        <AppMark target={agent.target} app={agent.app} />
                      )
                    }
                  >
                    {routine.by === "you"
                      ? t("routine.whoYou")
                      : whoOf(routine, state.instances, t)}
                  </Still>
                )}
                {active && run !== undefined ? (
                  <Still part="routine-run" label={t("routine.run")} icon={<RunIcon />}>
                    {capital(t(run.id, run.values), clock)}
                  </Still>
                ) : null}
              </Chips>
              <div className={styles.lines}>
                {active ? schedule.lines : null}
                {active && agent !== undefined ? <Gone routine={routine} agent={agent} /> : null}
                <Unsaved task={routine.id} field="under" />
              </div>
            </div>
          </>
        }
        main={
          <div data-part="routine-card">
            {routine.by === "you" ? null : <Words routine={routine} actions={actions} />}
            {read === undefined ? null : (
              <>
                <Description
                  task={routine}
                  text={read.description}
                  files={read.descriptionFiles}
                  base={base}
                  onAsk={undefined}
                  write={
                    active
                      ? (_, words, from) => actions.text(routine, "description", words, from)
                      : undefined
                  }
                  restore={
                    active
                      ? (_, words, _when, from) => actions.text(routine, "description", words, from)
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
                          <span className={styles.part}>{routineDay(done, clock)}</span>
                          {due === undefined ? (
                            <span className={styles.part}>{t("routine.entryExtra")}</span>
                          ) : due === done ? null : (
                            <span className={styles.part}>
                              {t("routine.entryFor", { date: routineDay(due, clock) })}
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
        foot={active ? <NoteComposer owner={routine.id} /> : undefined}
      />
      {finishing ? (
        <ModalOverlay
          ref={dimMotion}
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
                  className={sheet.secondary}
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
    </FilesOf>
  );
}

/**
 * The routine's window from its address: nothing for a routine the space does not have. One that
 * leaves the space while it shows (its Move to Trash was taken) takes its window with it.
 */
export function RoutineAt({ routineRef }: { readonly routineRef: string }) {
  const state = useLive();
  const windows = useRoutineWindow();
  const routine = [...state.routines.values()].find(
    (r) => (r.ref === routineRef || r.id === routineRef) && r.deleted_at === undefined,
  );
  const shown = useRef(false);
  useEffect(() => {
    if (routine !== undefined) shown.current = true;
    else if (shown.current) {
      shown.current = false;
      windows.close();
    }
  }, [routine, windows]);
  return routine === undefined ? null : <RoutineWindow key={routine.id} routine={routine} />;
}

/**
 * The rare actions, in the header's menu as a task's are: Finish routine…, Stop repeating (the
 * space's Refresh stays a routine) and Move to Trash.
 */
function RoutineMenu({
  routine,
  onFinish,
  onToTask,
  onTrash,
}: {
  readonly routine: RoutineRow;
  readonly onFinish: () => void;
  readonly onToTask: () => void;
  readonly onTrash: () => void;
}) {
  const t = useT();
  const label = t("window.menu");
  return (
    <MenuTrigger>
      <Button className={toolClass} data-part="window-menu" aria-label={label}>
        <MoreIcon />
      </Button>
      <Popover ref={surfaceMotion} className={card.menu} placement="bottom end" offset={4}>
        <Menu
          aria-label={label}
          onAction={(key) => {
            if (key === "finish") onFinish();
            else if (key === "task") onToTask();
            else if (key === "trash") onTrash();
          }}
        >
          {routine.lifecycle === "active" ? (
            <MenuItem id="finish" className={card.menuItem} data-part="routine-finish">
              {t("routine.finish")}
            </MenuItem>
          ) : null}
          {routine.role === undefined ? (
            <MenuItem id="task" className={card.menuItem} data-part="routine-to-task">
              {t("routine.toTask")}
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
        .get({ task: routine.ref, sections: ["description", "notes", "instructions"] })
        .then(
          (got) => {
            if (!current || mine !== newest || got.view !== "routine") return;
            setRead({
              description: got.routine.description ?? "",
              descriptionFiles: got.sections?.description_files ?? [],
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
    const [[field, given] = ["", ""]] = Object.entries(change);
    const value = JSON.stringify(given);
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
  const [title, setTitle, titled] = useKept(
    routine,
    "title",
    routine.title,
    (typed) => typed.trim() === routine.title,
  );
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
        onBlur={() => {
          // Focus a reload takes is no leaving: the words stay kept for the next page.
          if (!pageLeaving()) saveTitle();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) saveTitle();
        }}
      />
    </span>
  );
}

/** Words that begin a chip: their first letter a capital, as a chip's value is. */
const capital = (words: string, clock: Clock): string =>
  words.charAt(0).toLocaleUpperCase(clock.locale) + words.slice(1);

/** The routine's schedule in words, or its stored rule where no words say it. */
function scheduleOf(
  routine: RoutineRow,
  clock: Clock,
  t: ReturnType<typeof useT>,
  list: ReturnType<typeof useList>,
): string {
  const rule = parseRule(routine.rule);
  return rule === undefined ? routine.rule : scheduleWords(rule, { t, list, locale: clock.locale });
}

/**
 * When it comes back, in words, as a field in a chip: saved on Enter or when left. What the person
 * types is read back under the chips until it is saved, and a paused Refresh says there that it
 * runs when pressed.
 */
function useSchedule(
  routine: RoutineRow,
  clock: Clock,
  actions: RoutineCardActions,
): { readonly chip: ReactNode; readonly lines: ReactNode } {
  const t = useT();
  const list = useList();
  const id = useId();
  const save = useSave(routine, actions);
  const [words, setWords, worded] = useKept(
    routine,
    "schedule",
    scheduleOf(routine, clock, t, list),
    (typed) => {
      const read = parseRepeat(typed, clock.today);
      return read !== undefined && formatRule(read) === routine.rule;
    },
  );
  const read = parseRepeat(words, clock.today);
  const saveRule = () => {
    if (!worded || read === undefined) return;
    const next = formatRule(read);
    if (next !== routine.rule) save({ rule: next });
  };
  // A paused Refresh runs when it is pressed: its schedule is what Resume would put on.
  const onRequest = routine.role === "refresh" && routine.paused;
  const label = t(onRequest ? "refresh.scheduleWhenActive" : "routine.schedule");
  return {
    chip: (
      <span className={chipClass.field}>
        <LoopIcon />
        <input
          data-part="routine-schedule"
          aria-label={label}
          aria-describedby={`${id}-read`}
          aria-invalid={read === undefined}
          data-tip={words.trim() === "" ? label : t("fact.tip", { label, value: words })}
          size={Math.max(6, words.length)}
          value={words}
          dir="auto"
          onChange={(event) => {
            setWords(event.target.value);
          }}
          onBlur={() => {
            if (!pageLeaving()) saveRule();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) saveRule();
          }}
        />
      </span>
    ),
    lines: (
      <>
        {onRequest ? <OnRequest routine={routine} clock={clock} /> : null}
        <p
          id={`${id}-read`}
          className={read === undefined ? `${styles.preview} ${styles.late}` : styles.preview}
          data-part="routine-schedule-preview"
          aria-live="polite"
        >
          {!worded
            ? null
            : read === undefined
              ? t("routine.notASchedule")
              : scheduleWords(read, { t, list, locale: clock.locale })}
        </p>
      </>
    ),
  };
}

/**
 * A field's words, kept for the tab from the first key until the routine has them (unsent.ts), so a
 * reload, a refused save or a closed window loses nothing typed. Untouched, the field follows the
 * routine; words the routine already has (`there`) are done. True once the person typed.
 */
function useKept(
  routine: RoutineRow,
  part: "title" | "schedule",
  shown: string,
  there: (typed: string) => boolean,
): readonly [string, (typed: string) => void, boolean] {
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const [typed, setTyped] = useState(() => readTextDraft(space, routine.id, part)?.typed);
  const done = typed !== undefined && there(typed);
  // Done is done: an Undo that takes the words away again must not bring them back as a draft.
  useEffect(() => {
    if (!done) return;
    keepTextDraft(space, routine.id, part, undefined);
    setTyped(undefined);
  }, [done, space, routine.id, part]);
  const touched = typed !== undefined && !done;
  return [
    touched ? typed : shown,
    (words) => {
      setTyped(words);
      keepTextDraft(space, routine.id, part, { typed: words, before: shown });
    },
    touched,
  ];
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
  const ownBrief = routine.brief ?? "";
  return (
    <Penned
      owner={routine.id}
      part="brief"
      label={t("task.brief")}
      pen={t(ownBrief === "" ? "text.addBrief" : "text.editBrief")}
      text={ownBrief}
      base={live.store.asOf}
      max={BRIEF_MAX}
      line
      clears
      save={
        routine.lifecycle === "active"
          ? (words, base) => actions.text(routine, "brief", words, base)
          : undefined
      }
      view={(text, pen) =>
        text === "" && pen === null ? null : (
          <div className={card.brief} data-part="routine-brief">
            <span className={text === "" ? styles.quiet : undefined} dir="auto">
              {text === "" ? t("text.addBrief") : text}
            </span>
            {pen}
          </div>
        )
      }
    />
  );
}

/**
 * The routine as the task's picker reads a row, from the end of its window's path: its place,
 * reference and version. What it says of a task's list does not apply to a routine, which is in no
 * list but Routines.
 */
const pickedAs = (routine: RoutineRow): TaskRow => ({
  ...routine,
  status: "",
  inbox: false,
  created_at: 0,
});

/** The routine's notes as get_task's sections give them, as a task's thread holds them. */
function notesOf(sections: {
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
    ...(note.files === undefined ? {} : { files: note.files }),
  }));
}

type NoteView = NonNullable<
  NonNullable<Extract<OutputOf<"task.get">, { view: "routine" }>["sections"]>["notes"]
>[number];

/** A paused Refresh runs when the person presses it: its schedule waits for Resume. */
function OnRequest({ routine, clock }: { readonly routine: RoutineRow; readonly clock: Clock }) {
  const t = useT();
  const words = scheduleOf(routine, clock, t, useList());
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
 * Who does an agent's routine and what each run starts with: the prompt bar's picker over this
 * computer's agents that run in the background. A pick is saved at once, and the picker shows it
 * until the routine has it or the save is refused. An agent that is not set up here can only be swapped for one that is.
 */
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
  const [held, setHeld] = useState<RunChoice>();
  useEffect(() => {
    setHeld(undefined);
  }, [routine.id, routine.version]);
  const agents = runners(instances);
  const agent = instances.find((i) => i.key === routine.by);
  const named = whoOf(routine, instances, t);
  if (agent !== undefined && agents.includes(agent)) {
    return (
      <AgentPicker
        list={agents}
        className={chipClass.ring}
        below
        choice={held ?? routineRunChoice(agent, routine.choice)}
        onChoose={(next) => {
          setHeld(next);
          void actions
            .change(routine, { agent: next.instance.key, choice: keptChoice(next) })
            .then((saved) => {
              if (!saved) setHeld(undefined);
            });
        }}
      />
    );
  }
  return (
    <ChipMenu
      part="routine-who"
      label={t("routine.who")}
      value={routine.by}
      shown={named}
      icon={
        agent === undefined ? <PersonIcon /> : <AppMark target={agent.target} app={agent.app} />
      }
      choices={[
        ...(agents.some((i) => i.key === routine.by) ? [] : [{ key: routine.by, text: named }]),
        ...agents.map((i) => ({ key: i.key, text: i.label })),
      ]}
      onChoose={(key) => {
        save({ agent: key });
      }}
    />
  );
}

/** The model a routine chose that its agent no longer offers: its runs take the app's default. */
function Gone({ routine, agent }: { readonly routine: RoutineRow; readonly agent: Instance }) {
  const t = useT();
  const model = goneModel(agent, routine.choice);
  if (model === undefined) return null;
  return (
    <p className={styles.preview} data-part="routine-model-gone">
      {t("routine.modelGone", { model: modelName(agent, model), agent: agent.label })}
    </p>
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
          <span className={styles.said} dir="auto">
            {text}
          </span>
          {pen}
        </div>
      )}
    />
  );
}

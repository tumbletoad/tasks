// The task's facts, in its window: one row of chips, without labels, each showing its value. An
// open task's facts are edited in place, and every one goes through the one path for a person's
// edit (edit/edits.ts): it shows at once, carries a base, and on a refusal keeps the person's value
// under the chips (edit/Unsaved.tsx). A fact without a value is a muted chip a person can fill. A
// finished task's facts only read.
import { USER_LIMITS } from "@ttasks/contracts/limits";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { classes } from "../app/css.ts";
import {
  effortChange,
  levelsKey,
  priorityChange,
  statusChange,
  triageChange,
  blockedChange,
  type Field,
} from "../edit/change.ts";
import { whoWords } from "../actor.ts";
import { Unsaved, useUnsaved } from "../edit/Unsaved.tsx";
import { useEdits } from "../edit/useEdits.ts";
import { Session } from "../context.ts";
import { keepTextDraft, letGo, pageLeaving, readTextDraft } from "../unsent.ts";
import { formatDay, formatInstant, type Clock } from "@ttasks/client/today";
import { useT, type MessageId, type Translate } from "../i18n/intl.tsx";
import { localDate } from "@ttasks/contracts/day";
import { CalendarIcon, EffortIcon, FlagIcon, PersonIcon, StatusIcon } from "../row/icons.tsx";
import { contextFor, effortLevelOf, levelMsg, renderRow, statusWords } from "../row/model.ts";
import { sayMsg } from "../row/say.ts";
import { useLive } from "../store/hooks.ts";
import { effortOptions, type TaskRow } from "@ttasks/client/store";
import { DuePicker, longDate } from "./DuePicker.tsx";
import { useMakeRoutine } from "../routine/actions.ts";
import chipCss from "./Chips.module.css";
import type { Choice, MenuEntry } from "../app/ContextMenu.tsx";
import { useSettings } from "../app/settings-address.tsx";
import { ChipMenu, Chips, Still, chipClass } from "./Chip.tsx";
import css from "./Task.module.css";

const styles = classes(css, ["plain"]);
const chip = classes(chipCss, ["unsaved"]);

const STATUS_LABEL: Readonly<Record<string, MessageId>> = {
  open: "status.open",
  blocked: "status.blocked",
  review: "status.review",
  backlog: "status.backlog",
};

/** The facts whose edits the chips' line of unsaved values shows. */
const UNSAVED_FACTS: readonly Field[] = [
  "status",
  "inbox",
  "blocked_on",
  "priority",
  "effort",
  "due",
  "under",
];

/** A chip's choice of no value: no priority, or no effort. No level's name starts with `-`. */
export const NONE = "-";

/** A status by its name: the four the page knows in the person's words, another as it is. */
export function statusName(key: string, t: Translate): string {
  const id = STATUS_LABEL[key];
  return id === undefined ? key : t(id);
}

/** The status fact's choices: the space's statuses, and the task's own when it is not one. */
export function statusChoices(
  statuses: readonly string[],
  status: string,
  t: Translate,
): readonly Choice[] {
  const keys = statuses.includes(status) ? statuses : [...statuses, status];
  return keys.map((key) => ({ key, text: statusName(key, t) }));
}

/** The priority fact: P1 to P3 and none (P4), as a choice's key and as words. */
export function priorityFact(
  level: number | undefined,
  t: Translate,
): { readonly value: string; readonly shown: string; readonly choices: readonly Choice[] } {
  const priority = level === 1 || level === 2 || level === 3 ? level : undefined;
  return {
    value: priority === undefined ? NONE : String(priority),
    shown: priority === undefined ? t("fact.noPriority") : t("row.priority", { level: priority }),
    choices: [
      ...[1, 2, 3].map((n) => ({ key: String(n), text: t("row.priority", { level: n }) })),
      { key: NONE, text: t("edit.none") },
    ],
  };
}

/** The status fact: the lifecycle for a finished task, Inbox, else the status's name. */
function statusOf(task: TaskRow, t: Translate): string {
  if (task.lifecycle === "completed") return t("status.completed");
  if (task.lifecycle === "archived") return t("status.archived");
  if (task.inbox) return t("status.inbox");
  const label = STATUS_LABEL[task.status];
  return label === undefined ? task.status : t(label);
}

/** "Fri 13 Nov", with the year when it is not this year; the catalogue orders the parts. */
export function shortDate(date: string, clock: Clock, t: Translate): string {
  const options = (o: Intl.DateTimeFormatOptions) => formatDay(date, clock.locale, o);
  const values = {
    weekday: options({ weekday: "short" }),
    day: Number(date.slice(8, 10)),
    month: options({ month: "short" }),
    year: date.slice(0, 4),
  };
  return date.slice(0, 4) === clock.today.slice(0, 4)
    ? t("row.fullDate", values)
    : t("row.fullDateYear", values);
}

/**
 * The due fact: its date (and time), and in words for the hover text, with how late it is. A
 * finished task is never late or soon: its date stands quietly.
 */
function dueOf(
  task: TaskRow,
  clock: Clock,
  t: Translate,
): { text: string; words: string; tone: string | undefined } | undefined {
  const model =
    task.lifecycle === "active"
      ? renderRow({ task, instances: [] }, contextFor("open", "flat", clock, []))
      : undefined;
  const tone = model?.due?.tone;
  const day = task.due_at !== undefined ? localDate(task.due_at, clock.timeZone) : task.due_date;
  if (day === undefined) return undefined;
  const time =
    task.due_at === undefined
      ? undefined
      : formatInstant(task.due_at, clock, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const date =
    time === undefined
      ? shortDate(day, clock, t)
      : t("fact.dueAt", { date: shortDate(day, clock, t), time });
  const long =
    time === undefined
      ? longDate(day, clock, t)
      : t("fact.dueAt", { date: longDate(day, clock, t), time });
  const words =
    tone === "late" && model?.due !== undefined
      ? t("fact.dueLate", { date: long, late: sayMsg(t, model.due.text) })
      : long;
  return { text: date, words, tone };
}

/**
 * Who the task waits on: a text field that saves on Enter or when focus leaves it, with the people
 * the space's tasks wait on as suggestions. Escape puts the saved value back. Only what the person
 * typed is sent: its base, what the field showed, is taken when they start to type (again, after
 * an Enter). Until then the field shows the saved value as it changes; after that a change by
 * someone else shows under it while the typed text stays, and leaving or Enter sends the text
 * against what the person saw, so the change is a conflict they choose on. A field that goes away
 * while the person edits it (the window closes, the task leaves the view) saves what was typed,
 * as leaving it does. What is typed is kept in this tab until it is sent or put back with Escape,
 * so a reload brings it back into the field, sent only once the person types in it or leaves it.
 */
function BlockedOn({
  task,
  onEditing,
}: {
  readonly task: TaskRow;
  /** The person is in the field: the fact stays shown while they are, whatever the status. */
  readonly onEditing: (editing: boolean) => void;
}) {
  const t = useT();
  const edits = useEdits();
  const state = useLive();
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const field = useRef<HTMLInputElement>(null);
  const saved = task.blocked_on ?? "";
  // What this tab typed before a reload, unless the field already holds it: its save got there.
  const [brought] = useState(() => {
    const kept = readTextDraft(space, task.id, "blocked_on");
    return kept === undefined || kept.typed.trim() === saved ? undefined : kept;
  });
  /** Set once the person types: the base, the mark and the value they started from. */
  const opened = useRef<{ base: string | undefined; mark: number; value: string } | undefined>(
    brought === undefined
      ? undefined
      : { base: brought.base, mark: edits.mark(), value: brought.before },
  );
  /**
   * What the person typed, for a save when the field goes away under them. Words a reload brought
   * back are not in it: they wait in the field, unsent, until the person types or leaves the field.
   */
  const typed = useRef<string | undefined>(undefined);
  const latest = useRef(task);
  latest.current = task;
  useEffect(() => {
    const kept = readTextDraft(space, task.id, "blocked_on");
    if (brought === undefined && kept !== undefined && !edits.sending(task.id)) {
      letGo(space, { kind: "text", task: task.id, part: "blocked_on", text: kept.typed });
    }
  }, [brought, space, task.id, edits]);
  // A new saved value shows in the field until the person types in it.
  useEffect(() => {
    if (opened.current === undefined && field.current !== null) field.current.value = saved;
  }, [saved]);
  const people = [...new Set([...state.tasks.values()].map((r) => r.blocked_on ?? ""))]
    .filter((p) => p !== "")
    .sort((a, b) => a.localeCompare(b));
  const begin = () => {
    opened.current ??= {
      base: edits.seen(task, ["blocked_on"]),
      mark: edits.mark(),
      value: saved,
    };
  };
  /**
   * Sends what was typed. Leaving the field sends nothing when the text is what the person began
   * from; an Enter (`chosen`) sends it all the same when someone changed the field since.
   */
  const send = (value: string | undefined, chosen = false) => {
    const was = opened.current;
    opened.current = undefined;
    typed.current = undefined;
    const text = (value ?? "").trim();
    const unchanged = chosen ? text === (latest.current.blocked_on ?? "") : text === was?.value;
    if (was === undefined || value === undefined || unchanged) {
      // Nothing to send: the field shows what is saved, also a change made while it was open.
      if (field.current !== null) field.current.value = latest.current.blocked_on ?? "";
      // Left as it was begun: nothing waits. Gone without a word typed: what was kept stays.
      if (was !== undefined && value !== undefined) {
        keepTextDraft(space, task.id, "blocked_on", undefined);
      }
      return;
    }
    edits.edit(latest.current, blockedChange(text === "" ? undefined : text), {
      ...(was.base === undefined ? {} : { base: was.base }),
      settled: () => {
        letGo(space, { kind: "text", task: task.id, part: "blocked_on", text: value });
      },
    });
  };
  const save = (chosen = false) => {
    send(field.current?.value, chosen);
  };
  // Gone under the person: what they typed is saved, never dropped. `send` reads only refs.
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(
    () => () => {
      sendRef.current(typed.current);
    },
    [],
  );
  const list = `blocked-people-${task.id}`;
  // Someone else changed it while the person edits: the typed text stays.
  const changed =
    opened.current !== undefined && saved !== opened.current.value
      ? { by: edits.changedSince(task.id, "blocked_on", opened.current.mark)?.by }
      : undefined;
  return (
    <>
      <input
        ref={field}
        data-part="blocked-on"
        aria-label={t("fact.blockedOn")}
        placeholder={t("fact.blockedPlaceholder")}
        defaultValue={brought?.typed ?? saved}
        list={list}
        maxLength={USER_LIMITS.blockedOn}
        dir="auto"
        onFocus={() => {
          onEditing(true);
        }}
        onInput={(event) => {
          // Typing again after an Enter is a new edit, with its own base.
          begin();
          const value = event.currentTarget.value;
          typed.current = value;
          const from = opened.current;
          keepTextDraft(
            space,
            task.id,
            "blocked_on",
            from === undefined || value === from.value
              ? undefined
              : {
                  typed: value,
                  before: from.value,
                  ...(from.base === undefined ? {} : { base: from.base }),
                },
          );
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            save(true);
          } else if (event.key === "Escape" && opened.current !== undefined) {
            // Escape puts the saved value back; a second one leaves for the list.
            if (field.current !== null && field.current.value !== saved) {
              event.preventDefault();
              event.stopPropagation();
              field.current.value = saved;
            }
            opened.current = undefined;
            typed.current = undefined;
            keepTextDraft(space, task.id, "blocked_on", undefined);
          }
        }}
        onBlur={() => {
          // Leaving the window, or the page going away, is not leaving the field: what was typed
          // stays for the return.
          if (!document.hasFocus() || pageLeaving()) return;
          save();
          onEditing(false);
        }}
      />
      <datalist id={list}>
        {people.map((person) => (
          <option key={person} value={person} />
        ))}
      </datalist>
      {changed === undefined ? null : (
        <span className={styles.plain} role="status" data-part="remote">
          {t("edit.changedBy", whoWords(changed.by, state.instances, t))}
        </span>
      )}
    </>
  );
}
/** Whether "Repeat…" is offered on a task: an open task with no task above it and none below. */
function repeatable(
  task: TaskRow,
  state: { readonly tasks: ReadonlyMap<string, TaskRow> },
): boolean {
  if (task.lifecycle !== "active") return false;
  if (task.above !== undefined) return false;
  for (const other of state.tasks.values()) if (other.above === task.id) return false;
  return true;
}

/** The facts' edits the service did not take, each with what the person can do: no label, as the chips. */
function UnsavedLines({ task, still }: { readonly task: TaskRow; readonly still: boolean }) {
  const trashed = task.deleted_at !== undefined;
  return (
    <div className={chip.unsaved}>
      {UNSAVED_FACTS.map((field) => (
        <Unsaved key={field} task={task.id} field={field} finished={still} trashed={trashed} />
      ))}
    </div>
  );
}

/** A chip's right-click entry that clears its value: No priority, No effort, No date. */
export function clearEntry(part: string, text: string, run: () => void): MenuEntry {
  return { kind: "action", id: "none", text, part: `clear-${part}`, run };
}

/** The effort chip's right click: No effort where it has one, and Settings' effort levels. */
export function effortMenu(
  t: Translate,
  settings: ReturnType<typeof useSettings>,
  clear: (() => void) | undefined,
): readonly MenuEntry[] {
  return [
    ...(clear === undefined ? [] : [clearEntry("effort", t("fact.noEffort"), clear)]),
    {
      kind: "action",
      id: "levels",
      text: t("fact.effortLevels"),
      part: "effort-levels",
      run: () => {
        settings.open("levels");
      },
    },
  ];
}

/**
 * The task's facts, one row of chips under its title: status, priority, effort, the due date and
 * the folder. Each shows its value and opens its choices; a finished task's only read, apart from
 * Reopen, and so do those of one in the Trash, whose way back is Restore.
 */
export function Facts({
  task,
  clock,
  folder,
}: {
  readonly task: TaskRow;
  readonly clock: Clock;
  /** The folder's chip, last. */
  readonly folder?: ReactNode;
}) {
  const t = useT();
  const state = useLive();
  const edits = useEdits();
  const makeRoutine = useMakeRoutine();
  const settings = useSettings();
  const { live } = useContext(Session);
  const blockedKept =
    useUnsaved(task.id, "blocked_on").length > 0 ||
    readTextDraft(live.spaceId ?? "", task.id, "blocked_on") !== undefined;
  // Who it waits on stays shown while the person is in it, even when the status moves on.
  const [blockedOpen, setBlockedOpen] = useState(false);
  const due = dueOf(task, clock, t);
  const level = task.priority;
  const priority = level === 1 || level === 2 || level === 3 ? level : undefined;
  const sized = effortLevelOf(task.effort, state.scales.efforts);
  const say = (m: Parameters<typeof sayMsg>[1]) => sayMsg(t, m);
  const trashed = task.deleted_at !== undefined;

  if (task.lifecycle !== "active" || trashed) {
    return (
      <>
        <Chips>
          <Still
            part={trashed ? "in-trash" : "lifecycle"}
            label={t("fact.status")}
            icon={<StatusIcon />}
          >
            {trashed ? t("fact.inTrash") : statusOf(task, t)}
          </Still>
          {/* The way back for a task finished by mistake or too soon, or moved to the Trash. */}
          <button
            type="button"
            className={chipClass.back}
            data-part={trashed ? "restore" : "reopen"}
            onClick={() => {
              if (trashed) edits.restore(task);
              else edits.reopen(task);
            }}
          >
            {t(trashed ? "fact.restore" : "fact.reopen")}
          </button>
          {priority === undefined ? null : (
            <Still
              part="priority"
              label={t("fact.priority")}
              icon={<FlagIcon />}
              priority={priority}
            >
              {t("row.priority", { level: priority })}
            </Still>
          )}
          {sized === undefined ? null : (
            <Still
              part="effort"
              label={t("fact.effort")}
              icon={<EffortIcon />}
              words={say(levelMsg(sized))}
            >
              {sized.key}
            </Still>
          )}
          {due === undefined ? null : (
            <Still part="due" label={t("fact.due")} icon={<CalendarIcon />} words={due.words}>
              {due.text}
            </Still>
          )}
          {folder}
        </Chips>
        <UnsavedLines task={task} still />
      </>
    );
  }

  const efforts = effortOptions(state.scales, task.effort);
  const effort = task.effort === "" ? undefined : task.effort;
  const chosen = efforts.find((option) => option.key === effort);
  const blocked = task.status === "blocked" || blockedOpen || blockedKept;
  const priorities = priorityFact(level, t);
  return (
    <>
      <Chips>
        <ChipMenu
          part="status"
          label={t("fact.status")}
          value={task.inbox ? undefined : task.status}
          shown={task.inbox ? t("status.inbox") : statusName(task.status, t)}
          icon={<StatusIcon />}
          choices={statusChoices(state.scales.statuses, task.status, t)}
          onChoose={(status) => {
            edits.edit(task, statusChange(status));
          }}
        />
        {task.inbox ? (
          <button
            type="button"
            className={chipClass.back}
            data-part="triage"
            onClick={(event) => {
              // The button leaves with the Inbox: the focus goes to the status it set.
              event.currentTarget.parentElement
                ?.querySelector<HTMLElement>('[data-part="status"]')
                ?.focus();
              edits.edit(task, triageChange(task.status));
            }}
          >
            {sayMsg(t, { id: "fact.moveTo", values: { status: statusWords(task.status) } })}
          </button>
        ) : null}
        {blocked ? (
          <span className={chipClass.field}>
            <PersonIcon />
            <BlockedOn task={task} onEditing={setBlockedOpen} />
          </span>
        ) : null}
        <ChipMenu
          part="priority"
          label={t("fact.priority")}
          value={priorities.value}
          shown={priorities.shown}
          icon={<FlagIcon />}
          empty={priority === undefined}
          priority={priority}
          choices={priorities.choices}
          onChoose={(key) => {
            edits.edit(task, priorityChange(key === NONE ? 4 : Number(key)));
          }}
          menu={
            priority === undefined
              ? undefined
              : [
                  clearEntry("priority", t("fact.noPriority"), () => {
                    edits.edit(task, priorityChange(4));
                  }),
                ]
          }
        />
        <ChipMenu
          part="effort"
          label={t("fact.effort")}
          value={effort ?? NONE}
          shown={effort ?? t("fact.noEffort")}
          icon={<EffortIcon />}
          empty={effort === undefined}
          choices={[
            ...efforts.map((option) => ({
              key: option.key,
              text: option.key,
              aside:
                option.time === undefined
                  ? undefined
                  : t("effort.time", { amount: option.time.amount, unit: option.time.unit }),
              tip: say(levelMsg(option)),
            })),
            { key: NONE, text: t("edit.none") },
          ]}
          onChoose={(key) => {
            edits.edit(
              task,
              effortChange(key === NONE ? undefined : key, levelsKey(state.scales.efforts)),
            );
          }}
          words={chosen === undefined ? undefined : say(levelMsg(chosen))}
          menu={effortMenu(
            t,
            settings,
            effort === undefined
              ? undefined
              : () => {
                  edits.edit(task, effortChange(undefined, levelsKey(state.scales.efforts)));
                },
          )}
        />
        <DuePicker
          task={task}
          clock={clock}
          shown={due?.text}
          words={due?.words}
          tone={due?.tone}
          shortOf={(date) => shortDate(date, clock, t)}
          onRepeat={
            repeatable(task, state)
              ? (rule, base) =>
                  makeRoutine({ task: task.ref }, rule, clock.timeZone, base).then(
                    (made) => made !== undefined,
                  )
              : undefined
          }
        />
        {folder}
      </Chips>
      <UnsavedLines task={task} still={false} />
    </>
  );
}

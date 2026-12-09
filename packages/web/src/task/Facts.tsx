// The task's facts, in its window: one row of chips, without labels, each showing its value. An
// open task's facts are edited in place, and every one goes through the one path for a person's
// edit (edit/edits.ts): it shows at once, carries a base, and on a refusal keeps the person's value
// under the chips (edit/Unsaved.tsx). A fact without a value is a muted chip a person can fill. A
// finished task's facts only read. The windows that still list their facts by label beside the
// text (a project's, a routine's, a new task's) take `Fact` and `Segmented` from here.
import { USER_LIMITS } from "@ttasks/contracts/limits";
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  Button,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
  Text,
  ToggleButton,
  ToggleButtonGroup,
  type Key,
} from "react-aria-components";
import { classes } from "../app/css.ts";
import { CheckIcon } from "../app/Icons.tsx";
import {
  effortChange,
  levelsKey,
  priorityChange,
  statusChange,
  triageChange,
  waitingChange,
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
import priorityCss from "../row/priority.module.css";
import { sayMsg } from "../row/say.ts";
import { useLive } from "../store/hooks.ts";
import { effortOptions, type TaskRow } from "@ttasks/client/store";
import { DuePicker } from "./DuePicker.tsx";
import { useMakeRoutine } from "../routine/actions.ts";
import { surfaceMotion } from "../theme/motion.ts";
import chipCss from "./Chips.module.css";
import pickerCss from "./Picker.module.css";
import css from "./Task.module.css";

const styles = classes(css, ["seg", "segButton", "waitingField", "plain"]);
const chip = classes(chipCss, [
  "chips",
  "menu",
  "item",
  "aside",
  "check",
  "still",
  "tinted",
  "back",
  "field",
  "unsaved",
  "value",
]);
const pick = classes(pickerCss, ["pill", "empty"]);
const { cue } = classes(priorityCss, ["cue"]);

export const STATUS_LABEL: Readonly<Record<string, MessageId>> = {
  open: "status.open",
  waiting: "status.waiting",
  review: "status.review",
  backlog: "status.backlog",
};

/** The facts whose edits the chips' line of unsaved values shows. */
const UNSAVED_FACTS: readonly Field[] = [
  "status",
  "inbox",
  "waiting_on",
  "priority",
  "effort",
  "due",
  "under",
];

/** A chip's choice of no value: no priority, or no effort. No level's name starts with `-`. */
const NONE = "-";

/** The priorities a person sets here: P1 to P3, and none (P4) by choosing the chosen one again. */
export const PRIORITIES = [1, 2, 3] as const;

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

/** The due fact: its date (and time), with the row's relative words as the tooltip. */
function dueOf(
  task: TaskRow,
  clock: Clock,
  t: Translate,
): { text: string; tip: string; tone: string | undefined } | undefined {
  const model = renderRow({ task, instances: [] }, contextFor("open", "flat", clock, []));
  const tone = model.due?.tone;
  const relative = model.due === undefined ? "" : sayMsg(t, model.due.text);
  if (task.due_at !== undefined) {
    const date = shortDate(localDate(task.due_at, clock.timeZone), clock, t);
    const time = formatInstant(task.due_at, clock, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    return { text: t("fact.dueAt", { date, time }), tip: relative, tone };
  }
  if (task.due_date !== undefined) {
    return { text: shortDate(task.due_date, clock, t), tip: relative, tone };
  }
  return undefined;
}

export function Fact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd data-fact="">{children}</dd>
    </>
  );
}

/**
 * A segmented control: one tab stop, the arrows move along it, Space or a click chooses.
 * A clearable one clears when its chosen option is chosen again.
 */
export function Segmented({
  label,
  part,
  options,
  value,
  clearable,
  onChange,
}: {
  readonly label: string;
  readonly part: string;
  /** `tip`: said on resting on the option and to assistive technology, as its description. */
  readonly options: readonly {
    readonly key: string;
    readonly text: string;
    readonly tip?: string;
    /** A hue the option takes when chosen: a priority's. */
    readonly tone?: string;
  }[];
  readonly value: string | undefined;
  readonly clearable: boolean;
  readonly onChange: (value: string | undefined) => void;
}) {
  const ids = useId();
  return (
    <ToggleButtonGroup
      className={styles.seg}
      data-part={part}
      aria-label={label}
      selectionMode="single"
      disallowEmptySelection={!clearable}
      selectedKeys={value === undefined ? [] : [value]}
      onSelectionChange={(keys: Set<Key>) => {
        const [key] = [...keys];
        const next = key === undefined ? undefined : String(key);
        if (next !== value) onChange(next);
      }}
    >
      {options.map((option, i) => (
        <ToggleButton
          key={option.key}
          id={option.key}
          className={styles.segButton}
          data-tone={option.tone}
          {...(option.tip === undefined
            ? {}
            : { "data-tip": option.tip, "aria-describedby": `${ids}-${String(i)}` })}
        >
          <span dir="auto">{option.text}</span>
        </ToggleButton>
      ))}
      {options.map((option, i) =>
        option.tip === undefined ? null : (
          <span key={option.key} id={`${ids}-${String(i)}`} hidden>
            {option.tip}
          </span>
        ),
      )}
    </ToggleButtonGroup>
  );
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
function WaitingOn({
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
  const saved = task.waiting_on ?? "";
  // What this tab typed before a reload, unless the field already holds it: its save got there.
  const [brought] = useState(() => {
    const kept = readTextDraft(space, task.id, "waiting_on");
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
    const kept = readTextDraft(space, task.id, "waiting_on");
    if (brought === undefined && kept !== undefined && !edits.sending(task.id)) {
      letGo(space, { kind: "text", task: task.id, part: "waiting_on", text: kept.typed });
    }
  }, [brought, space, task.id, edits]);
  // A new saved value shows in the field until the person types in it.
  useEffect(() => {
    if (opened.current === undefined && field.current !== null) field.current.value = saved;
  }, [saved]);
  const people = [...new Set([...state.tasks.values()].map((r) => r.waiting_on ?? ""))]
    .filter((p) => p !== "")
    .sort((a, b) => a.localeCompare(b));
  const begin = () => {
    opened.current ??= {
      base: edits.seen(task, ["waiting_on"]),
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
    const unchanged = chosen ? text === (latest.current.waiting_on ?? "") : text === was?.value;
    if (was === undefined || value === undefined || unchanged) {
      // Nothing to send: the field shows what is saved, also a change made while it was open.
      if (field.current !== null) field.current.value = latest.current.waiting_on ?? "";
      // Left as it was begun: nothing waits. Gone without a word typed: what was kept stays.
      if (was !== undefined && value !== undefined) {
        keepTextDraft(space, task.id, "waiting_on", undefined);
      }
      return;
    }
    edits.edit(latest.current, waitingChange(text === "" ? undefined : text), {
      ...(was.base === undefined ? {} : { base: was.base }),
      settled: () => {
        letGo(space, { kind: "text", task: task.id, part: "waiting_on", text: value });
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
  const list = `waiting-people-${task.id}`;
  // Someone else changed it while the person edits: the typed text stays.
  const changed =
    opened.current !== undefined && saved !== opened.current.value
      ? { by: edits.changedSince(task.id, "waiting_on", opened.current.mark)?.by }
      : undefined;
  return (
    <>
      <input
        ref={field}
        className={styles.waitingField}
        data-part="waiting-on"
        aria-label={t("fact.waitingOn")}
        placeholder={t("fact.waitingPlaceholder")}
        defaultValue={brought?.typed ?? saved}
        list={list}
        maxLength={USER_LIMITS.waitingOn}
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
            "waiting_on",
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
            keepTextDraft(space, task.id, "waiting_on", undefined);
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

/** One choice in a chip's menu: its words, a short word beside them, and what they mean. */
interface Choice {
  readonly key: string;
  readonly text: string;
  readonly aside?: string | undefined;
  readonly tip?: string;
}

/**
 * A fact as a chip that shows its value and opens its choices, the chosen one checked. Choosing it
 * again changes nothing.
 */
function ChipMenu({
  part,
  label,
  value,
  shown,
  icon,
  empty = false,
  priority,
  choices,
  onChoose,
}: {
  readonly part: string;
  readonly label: string;
  /** The chosen choice's key; none when the fact has no value. */
  readonly value: string | undefined;
  /** What the chip says: the value, or the words for none. */
  readonly shown: string;
  readonly icon: ReactNode;
  readonly empty?: boolean;
  /** A priority's hue, as the rows' circles show it. */
  readonly priority?: number | undefined;
  readonly choices: readonly Choice[];
  readonly onChoose: (key: string) => void;
}) {
  const t = useT();
  return (
    <MenuTrigger>
      <Button
        className={`${pick.pill} ${chip.value} ${empty ? pick.empty : ""} ${priority === undefined ? "" : `${cue} ${chip.tinted}`}`}
        data-part={part}
        data-priority={priority}
        aria-label={t("fact.control", { label, value: shown })}
      >
        {icon}
        <span dir="auto">{shown}</span>
      </Button>
      <Popover ref={surfaceMotion} className={chip.menu} placement="bottom start" offset={4}>
        <Menu
          aria-label={label}
          selectionMode="single"
          selectedKeys={value === undefined ? [] : [value]}
          onAction={(key) => {
            if (String(key) !== value) onChoose(String(key));
          }}
        >
          {choices.map((choice) => (
            <MenuItem
              key={choice.key}
              id={choice.key}
              className={chip.item}
              textValue={choice.text}
              data-part={`${part}-choice`}
              {...(choice.tip === undefined ? {} : { "data-tip": choice.tip })}
            >
              {({ isSelected }) => (
                <>
                  <Text slot="label" dir="auto">
                    {choice.text}
                  </Text>
                  {choice.aside === undefined ? null : (
                    <span className={chip.aside}>{choice.aside}</span>
                  )}
                  {/* A menu item takes its description from this slot: the tip, for a reader. */}
                  {choice.tip === undefined ? null : (
                    <Text slot="description" className="visually-hidden">
                      {choice.tip}
                    </Text>
                  )}
                  <span className={chip.check}>{isSelected ? <CheckIcon /> : null}</span>
                </>
              )}
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

/** A fact that only reads: a finished task's, or one in the Trash. */
function Still({
  part,
  label,
  icon,
  priority,
  tip,
  children,
}: {
  readonly part: string;
  /** The field's name, as assistive technology says it before the value, as on an open task. */
  readonly label: string;
  readonly icon: ReactNode;
  readonly priority?: number;
  /** What the value means; the chip takes focus so the keyboard brings it up as the mouse does. */
  readonly tip?: string;
  readonly children: ReactNode;
}) {
  const t = useT();
  return (
    <span
      className={`${pick.pill} ${chip.value} ${chip.still} ${priority === undefined ? "" : `${cue} ${chip.tinted}`}`}
      data-part={part}
      data-priority={priority}
      {...(tip === undefined ? {} : { "data-tip": tip, "aria-description": tip, tabIndex: 0 })}
    >
      {icon}
      <span className="visually-hidden">{t("fact.named", { label })}</span>
      <span dir="auto">{children}</span>
    </span>
  );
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
  const { live } = useContext(Session);
  const waitingKept =
    useUnsaved(task.id, "waiting_on").length > 0 ||
    readTextDraft(live.spaceId ?? "", task.id, "waiting_on") !== undefined;
  // Who it waits on stays shown while the person is in it, even when the status moves on.
  const [waitingOpen, setWaitingOpen] = useState(false);
  const due = dueOf(task, clock, t);
  const level = task.priority;
  const priority = level === 1 || level === 2 || level === 3 ? level : undefined;
  const sized = effortLevelOf(task.effort, state.scales.efforts);
  const say = (m: Parameters<typeof sayMsg>[1]) => sayMsg(t, m);
  const trashed = task.deleted_at !== undefined;

  if (task.lifecycle !== "active" || trashed) {
    return (
      <>
        <div className={chip.chips} role="group" aria-label={t("fact.label")}>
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
            className={`${pick.pill} ${chip.value} ${chip.back}`}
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
              tip={say(levelMsg(sized))}
            >
              {sized.key}
            </Still>
          )}
          {due === undefined ? null : (
            <Still part="due" label={t("fact.due")} icon={<CalendarIcon />} tip={due.tip}>
              {due.text}
            </Still>
          )}
          {folder}
        </div>
        <UnsavedLines task={task} still />
      </>
    );
  }

  const statuses: string[] = [...state.scales.statuses];
  if (!statuses.includes(task.status)) statuses.push(task.status);
  const efforts = effortOptions(state.scales, task.effort);
  const effort = task.effort === "" ? undefined : task.effort;
  const waiting = task.status === "waiting" || waitingOpen || waitingKept;
  const statusName = (key: string) => {
    const id = STATUS_LABEL[key];
    return id === undefined ? key : t(id);
  };
  return (
    <>
      <div className={chip.chips} role="group" aria-label={t("fact.label")}>
        <ChipMenu
          part="status"
          label={t("fact.status")}
          value={task.status}
          shown={statusName(task.status)}
          icon={<StatusIcon />}
          choices={statuses.map((key) => ({ key, text: statusName(key) }))}
          onChoose={(status) => {
            edits.edit(task, statusChange(status));
          }}
        />
        {task.inbox ? (
          <button
            type="button"
            className={`${pick.pill} ${chip.value} ${chip.back}`}
            data-part="triage"
            onClick={() => {
              edits.edit(task, triageChange(task.status));
            }}
          >
            {sayMsg(t, { id: "fact.moveTo", values: { status: statusWords(task.status) } })}
          </button>
        ) : null}
        {waiting ? (
          <span className={`${pick.pill} ${chip.value} ${chip.field}`}>
            <PersonIcon />
            <WaitingOn task={task} onEditing={setWaitingOpen} />
          </span>
        ) : null}
        <ChipMenu
          part="priority"
          label={t("fact.priority")}
          value={priority === undefined ? NONE : String(priority)}
          shown={
            priority === undefined ? t("fact.noPriority") : t("row.priority", { level: priority })
          }
          icon={<FlagIcon />}
          empty={priority === undefined}
          priority={priority}
          choices={[
            ...PRIORITIES.map((n) => ({ key: String(n), text: t("row.priority", { level: n }) })),
            { key: NONE, text: t("edit.none") },
          ]}
          onChoose={(key) => {
            edits.edit(task, priorityChange(key === NONE ? 4 : Number(key)));
          }}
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
        />
        <DuePicker
          task={task}
          clock={clock}
          shown={due?.text}
          tip={due?.tip}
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
      </div>
      <UnsavedLines task={task} still={false} />
    </>
  );
}

// The new task's window: a task's frame before the task exists. Its title, brief and description,
// and the facts one add takes, as the task's chips with the values a new task starts with; where it
// goes ends the header's path, as a task's reference does. Add task makes it in one write, and the same window then shows
// the task (window/history.ts). What is typed is kept for the tab (newDraft.ts), so closing the
// window, Back and a reload lose none of it; Discard lets it go. The title reads the quick add's
// shortcuts as they are typed: the words read are marked in it, what they set shows in the fields,
// and a `#word` offers the projects it can name, as in the quick add. Pictures go in the
// description as in a task's (files/textPictures.tsx), and are added with the task.
import { captureGroups, type Chip } from "@ttasks/client/capture";
import { effortOptions, trail } from "@ttasks/client/store";
import { USER_LIMITS } from "@ttasks/contracts/limits";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { requestId } from "../api.ts";
import { classes } from "../app/css.ts";
import { below, useGroupSuggestions } from "../capture/GroupSuggestions.tsx";
import { BarFiles } from "../files/BarFiles.tsx";
import { PickPictures, usePictureField } from "../files/textPictures.tsx";
import { useToast } from "../app/frame.ts";
import { useSettings } from "../app/settings-address.tsx";
import { Session } from "../context.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { commandHeld } from "../keys/keymap.ts";
import { useKeyLabel } from "../keys/labels.ts";
import { EffortIcon, FlagIcon, PersonIcon, StarIcon, StatusIcon } from "../row/icons.tsx";
import { dayTone, levelMsg } from "../row/model.ts";
import { sayMsg } from "../row/say.ts";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { BRIEF_MAX, TEXT_MAX, TYPED_MAX } from "../unsent.ts";
import { useNewTaskWindow } from "../window/history.ts";
import { WindowFrame, WindowOverlay } from "../window/Window.tsx";
import { ChipMenu, Chips, chipClass } from "./Chip.tsx";
import { DuePill, longDate } from "./DuePicker.tsx";
import { NONE, clearEntry, effortMenu, priorityFact, shortDate, statusName } from "./Facts.tsx";
import {
  addOf,
  byHand,
  empty,
  emptyDraft,
  keepDraft,
  readDraft,
  readTitle,
  same,
  type Hand,
  type NewDraft,
} from "./newDraft.ts";
import { pathText } from "./PlacePath.tsx";
import { PlacePicker } from "./PlacePicker.tsx";
import chipCss from "./Chips.module.css";
import taskCss from "./Task.module.css";
import { moverOf } from "./WindowPath.tsx";
import editorCss from "./TextEditor.module.css";

// The task window's own fields, rows and buttons: the two windows are one thing to the person.
const task = classes(taskCss, [
  "titleEdit",
  "typed",
  "marks",
  "suggest",
  "brief",
  "strip",
  "button",
  "hint",
]);
const chip = classes(chipCss, ["facts"]);
const editor = classes(editorCss, ["box", "row", "field", "pen"]);

/**
 * Enter adds from a one-line field; Ctrl or Cmd with Enter from the description. A key held down
 * adds nothing: its repeats are not a press (Ctrl+Enter held in the top field opens this window).
 */
const adds = (event: KeyboardEvent, line: boolean): boolean =>
  event.key === "Enter" &&
  !event.nativeEvent.isComposing &&
  !event.nativeEvent.repeat &&
  !event.shiftKey &&
  (line || commandHeld(event));

/** The title's words with the shortcuts read in them marked, to lie behind the field. */
function marked(text: string, chips: readonly Chip[]): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const chip of chips) {
    if (chip.start === undefined || chip.end === undefined) continue;
    out.push(text.slice(at, chip.start), <mark key={chip.key}>{chip.text}</mark>);
    at = chip.end;
  }
  out.push(text.slice(at));
  return out;
}

/** Shown while the space is live: its projects and scales are known. */
export function NewTaskWindow({
  space,
  place,
}: {
  readonly space: string;
  /** Where a task goes from here: the project the page shows, else none (the Inbox). */
  readonly place: string | undefined;
}) {
  const t = useT();
  const say = useToast();
  const { api, live: feed } = useContext(Session);
  const state = useLive();
  const clock = useClock(false);
  const windows = useNewTaskWindow();
  const [draft, setDraft] = useState<NewDraft>(() => readDraft(space) ?? emptyDraft(place));
  const [sending, setSending] = useState(false);
  const [dueOpen, setDueOpen] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const marks = useRef<HTMLSpanElement>(null);
  const description = useRef<HTMLTextAreaElement>(null);
  const pictures = usePictureField(space, "new", description, draft.description);
  /** The add waits for the pictures the description names to be uploaded. */
  const [waiting, setWaiting] = useState(false);
  const keyLabel = useKeyLabel();
  // The description grows with its words, as the task window's does.
  useLayoutEffect(() => {
    const area = description.current;
    if (area === null) return;
    area.style.height = "auto";
    area.style.height = `${String(area.scrollHeight + 2)}px`;
  }, [draft.description]);
  useEffect(() => {
    keepDraft(space, draft, place);
  }, [space, draft, place]);
  const set = (part: Partial<NewDraft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  const choose = (kind: Hand, part: Partial<NewDraft>) => {
    setDraft((before) => byHand(before, kind, part));
  };
  const { areas, projects, archived } = useMemo(() => captureGroups(state.nodes), [state.nodes]);
  const reading = useMemo(
    () => ({
      today: clock.today,
      areas,
      projects,
      archived,
      efforts: state.scales.efforts.map((level) => level.key),
    }),
    [clock.today, areas, projects, archived, state.scales],
  );
  const { capture, task: shown } = useMemo(() => readTitle(draft, reading), [draft, reading]);
  // A project chosen by hand leaves `#words` text: none is offered.
  const suggest = useGroupSuggestions({
    id: "new-suggestions",
    field: title,
    text: draft.title,
    setText: (next) => {
      set({ title: next });
    },
    on: !sending && draft.hand?.includes("area") !== true,
    chips: capture.chips,
    areas,
    projects,
  });
  // The marks scroll with the title's words.
  const follow = () => {
    if (marks.current !== null && title.current !== null) {
      marks.current.scrollLeft = title.current.scrollLeft;
    }
  };
  useLayoutEffect(follow, [draft.title]);

  const where =
    shown.place === undefined
      ? shown.status === undefined
        ? t("capture.inbox")
        : statusName(shown.status, t)
      : pathText(
          trail(state.nodes, shown.place).map((node) => node.title),
          0,
          t,
        );
  const canAdd = !sending && shown.title.trim() !== "";
  // While an add is on its way its fields are held as sent: the answer lets go of that draft only.
  const add = () => {
    if (!canAdd) {
      setWaiting(false);
      return;
    }
    const placed = pictures.save(draft.description);
    setWaiting(placed.state === "uploading");
    if (placed.state !== "ready") return;
    // The same request ID until an answer comes: an add sent again after a lost answer adds once.
    const sent = { ...draft, request: draft.request ?? requestId() };
    setDraft(sent);
    keepDraft(space, sent, place);
    setSending(true);
    const one = addOf({ ...readTitle(sent, reading).task, description: placed.words });
    const write = feed.write(
      (request_id) =>
        api.client.task.add({
          tasks: [placed.uploads.length === 0 ? one : { ...one, uploads: [...placed.uploads] }],
          request_id,
        }),
      undefined,
      sent.request,
    );
    write.answer.then(
      (answer) => {
        if (same(sent, readDraft(space))) {
          keepDraft(space, undefined, place);
          pictures.clear();
        } else placed.went();
        const ref = answer.tasks[0]?.ref;
        if (!windows.shown()) say(t("top.added", { where }));
        else if (ref === undefined) windows.close();
        else windows.made(ref);
      },
      (error: unknown) => {
        setSending(false);
        if (placed.lost(error)) {
          // The store lost a picture: it goes again from this tab's bytes, and the add after it.
          set({ request: undefined });
          setWaiting(true);
          return;
        }
        // A refusal did nothing: the next Add task is a new add.
        const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;
        const refused = typeof code === "string" && code !== "internal";
        if (refused) set({ request: undefined });
        if (feed.failed(error)) return;
        const readOnly = readOnlyReason(error);
        say(
          readOnly !== undefined
            ? t("new.addReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) })
            : refused
              ? refusalText(error, t("top.addFailed"))
              : t("top.addFailed"),
        );
      },
    );
  };
  // An add that waited goes once no picture the description names is on its way.
  const uploading = pictures.files.some((file) => file.state === "uploading");
  useEffect(() => {
    if (waiting && !uploading) add();
  });
  const discard = () => {
    const before = draft;
    setDraft(emptyDraft(place));
    title.current?.focus();
    // Its Undo is the only way back to the words: kept until closed, in the plain look.
    say(
      t("new.discarded"),
      {
        label: { id: "toast.undo" },
        run: () => {
          keepDraft(space, before, place);
          setDraft(before);
        },
      },
      { plain: true },
    );
  };

  const statuses = state.scales.statuses;
  // Without a project or a chosen status the task is New: every status, Open too, is a choice.
  const status = shown.status ?? (shown.place === undefined ? undefined : "open");
  const level = shown.priority;
  const priority = level === 1 || level === 2 || level === 3 ? level : undefined;
  const priorities = priorityFact(level, t);
  const efforts = effortOptions(state.scales, shown.effort ?? "");
  const chosenEffort = efforts.find((option) => option.key === shown.effort);
  const settings = useSettings();
  const mover = moverOf(t("fact.control", { label: t("fact.project"), value: where }), where);
  return (
    <WindowOverlay label={t("new.label")} id="new-task" name="new" onClose={windows.close} fit>
      <WindowFrame
        id="new-task"
        start={title}
        path={
          <PlacePicker
            label={t("fact.project")}
            value={shown.place}
            onChange={(next) => {
              choose("area", { place: next });
            }}
            isDisabled={sending}
            className={mover.className}
            name={mover.label}
          >
            {mover.children}
          </PlacePicker>
        }
        onClose={windows.close}
        headingLabel={t("new.label")}
        heading={
          <span className={`${task.titleEdit} ${task.typed}`}>
            <span
              ref={marks}
              className={task.marks}
              data-part="new-read"
              aria-hidden="true"
              dir="auto"
            >
              {marked(draft.title, capture.chips)}
            </span>
            <input
              ref={title}
              data-part="new-title"
              data-rest=""
              aria-label={t("new.title")}
              aria-describedby={capture.chips.length === 0 ? undefined : "new-task-read"}
              {...suggest.aria}
              placeholder={t("new.titlePlaceholder")}
              value={draft.title}
              maxLength={TYPED_MAX}
              readOnly={sending}
              dir="auto"
              onChange={(event) => {
                suggest.track(event.target);
                set({ title: event.target.value });
              }}
              onScroll={follow}
              onSelect={(event) => {
                suggest.track(event.currentTarget);
                follow();
              }}
              onKeyDown={(event) => {
                if (suggest.key(event) || !adds(event, true)) return;
                event.preventDefault();
                add();
              }}
            />
            {suggest.list === null ? null : (
              <div className={`${below} ${task.suggest}`}>{suggest.list}</div>
            )}
          </span>
        }
        title={
          <>
            {/* What the title will be once its shortcuts are read, for a screen reader. */}
            {capture.chips.length === 0 ? null : (
              <span id="new-task-read" className="visually-hidden">
                {t("top.title", { title: capture.title })}
              </span>
            )}
            <div className={`${task.brief} ${editor.box}`}>
              <input
                className={editor.field}
                data-part="new-brief"
                data-rest=""
                aria-label={t("new.brief")}
                placeholder={t("new.briefPlaceholder")}
                value={draft.brief}
                maxLength={BRIEF_MAX}
                readOnly={sending}
                dir="auto"
                onChange={(event) => {
                  set({ brief: event.target.value });
                }}
                onKeyDown={(event) => {
                  if (!adds(event, true)) return;
                  event.preventDefault();
                  add();
                }}
              />
            </div>
            <div className={chip.facts} inert={sending}>
              <Chips>
                <ChipMenu
                  part="status"
                  everyChoice
                  label={t("fact.status")}
                  value={status}
                  shown={status === undefined ? t("status.inbox") : statusName(status, t)}
                  icon={<StatusIcon />}
                  choices={statuses.map((key) => ({ key, text: statusName(key, t) }))}
                  onChoose={(next) => {
                    choose("blocked", { status: next });
                  }}
                />
                <ChipMenu
                  part="priority"
                  everyChoice
                  label={t("fact.priority")}
                  value={priorities.value}
                  shown={priorities.shown}
                  icon={<FlagIcon />}
                  empty={priority === undefined}
                  priority={priority}
                  choices={priorities.choices}
                  onChoose={(key) => {
                    choose("priority", { priority: key === NONE ? undefined : Number(key) });
                  }}
                  menu={
                    priority === undefined
                      ? undefined
                      : [
                          clearEntry("priority", t("fact.noPriority"), () => {
                            choose("priority", { priority: undefined });
                          }),
                        ]
                  }
                />
                <ChipMenu
                  part="effort"
                  everyChoice
                  label={t("fact.effort")}
                  value={shown.effort ?? NONE}
                  shown={shown.effort ?? t("fact.noEffort")}
                  icon={<EffortIcon />}
                  empty={shown.effort === undefined}
                  choices={[
                    ...efforts.map((option) => ({
                      key: option.key,
                      text: option.key,
                      aside:
                        option.time === undefined
                          ? undefined
                          : t("effort.time", {
                              amount: option.time.amount,
                              unit: option.time.unit,
                            }),
                      tip: sayMsg(t, levelMsg(option)),
                    })),
                    { key: NONE, text: t("edit.none") },
                  ]}
                  onChoose={(key) => {
                    choose("effort", { effort: key === NONE ? undefined : key });
                  }}
                  words={chosenEffort === undefined ? undefined : sayMsg(t, levelMsg(chosenEffort))}
                  menu={effortMenu(
                    t,
                    settings,
                    shown.effort === undefined
                      ? undefined
                      : () => {
                          choose("effort", { effort: undefined });
                        },
                  )}
                />
                <DuePill
                  open={dueOpen}
                  onOpenChange={setDueOpen}
                  shown={shown.due === undefined ? undefined : shortDate(shown.due, clock, t)}
                  words={shown.due === undefined ? undefined : longDate(shown.due, clock, t)}
                  tone={shown.due === undefined ? undefined : dayTone(shown.due, clock.today)}
                  current={shown.due}
                  clock={clock}
                  onPick={(date) => {
                    choose("due", { due: date });
                    setDueOpen(false);
                  }}
                  menu={
                    shown.due === undefined
                      ? undefined
                      : [
                          clearEntry("due", t("fact.noDate"), () => {
                            choose("due", { due: undefined });
                          }),
                        ]
                  }
                />
                <button
                  type="button"
                  className={`${chipClass.value} ${shown.focus === true ? "" : chipClass.empty}`}
                  data-part="new-star"
                  aria-label={t("row.star")}
                  aria-pressed={shown.focus === true}
                  data-tip={t("fact.tip", {
                    label: t("row.star"),
                    value: t(shown.focus === true ? "capture.star" : "new.notStarred"),
                  })}
                  onClick={() => {
                    choose("star", { focus: shown.focus === true ? undefined : true });
                  }}
                >
                  <StarIcon />
                  <span>{t(shown.focus === true ? "capture.star" : "new.notStarred")}</span>
                </button>
                {/* Last, so the fields before it stay where they are when a name in the title adds it. */}
                {status === "blocked" ? (
                  <span className={chipClass.field}>
                    <PersonIcon />
                    <input
                      data-part="new-blocked"
                      aria-label={t("fact.blockedOn")}
                      placeholder={t("fact.blockedPlaceholder")}
                      value={shown.blocked_on ?? ""}
                      maxLength={USER_LIMITS.blockedOn}
                      dir="auto"
                      onChange={(event) => {
                        choose("blocked", { status: "blocked", blocked_on: event.target.value });
                      }}
                    />
                  </span>
                ) : null}
              </Chips>
            </div>
          </>
        }
        main={
          <div className={editor.box}>
            <div className={editor.row}>
              <textarea
                ref={description}
                className={editor.field}
                rows={2}
                data-part="new-description"
                data-rest=""
                aria-label={t("new.description")}
                placeholder={t("new.descriptionPlaceholder")}
                value={draft.description}
                maxLength={TEXT_MAX}
                readOnly={sending}
                dir="auto"
                onChange={(event) => {
                  set({ description: event.target.value });
                }}
                onKeyDown={(event) => {
                  if (!adds(event, false)) return;
                  event.preventDefault();
                  add();
                }}
                {...pictures.props}
              />
              <PickPictures field={pictures} className={editor.pen} />
            </div>
            <BarFiles
              files={pictures.files.filter((file) => file.state !== "kept")}
              actions={pictures.actions}
            />
          </div>
        }
        foot={
          <div className={task.strip}>
            <button
              type="button"
              className={task.button}
              data-part="new-add"
              data-default=""
              aria-disabled={!canAdd}
              onClick={add}
            >
              {t("new.add")}
              <kbd className={task.hint} aria-hidden="true">
                {keyLabel({ key: "Enter" })}
              </kbd>
            </button>
            {sending || empty(draft, place) ? null : (
              <button
                type="button"
                className={task.button}
                data-part="new-discard"
                onClick={discard}
              >
                {t("new.discard")}
              </button>
            )}
          </div>
        }
      />
    </WindowOverlay>
  );
}

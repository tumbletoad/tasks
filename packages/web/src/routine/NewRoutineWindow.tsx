// The new routine's window: a routine's frame before the routine exists, laid out as the new task's.
// Where it goes ends the header's path, and starts as the project the page shows; its title, brief and chips: its schedule in words, read back
// under them as the person types ("Every Saturday"), and who does it: you, or an agent of this
// computer that runs in the background, with the prompt bar's picker for what its runs start with.
// An agent's words lead the main column, as in the routine's window, and its description follows.
// The days count in the page's own time zone. Add routine makes it in one write, and the same entry
// then shows the routine's window (window/history.ts). What is typed is kept for the tab
// (window/draft.ts), so closing the window, Back and a reload lose none of it; Discard lets it go.
// Pictures go in the description as in a new task's (files/textPictures.tsx), and are added with the
// routine.
import { useEffect, useId, useRef, useState } from "react";
import { lastUsed, type Instance, type RoutineChoice } from "@ttasks/contracts/runs";
import { parseRepeat } from "@ttasks/contracts/repeat";
import { formatRule } from "@ttasks/contracts/schedule";
import { trail } from "@ttasks/client/store";
import type { Clock } from "@ttasks/client/today";
import { classes } from "../app/css.ts";
import { BarFiles } from "../files/BarFiles.tsx";
import { PickPictures, usePictureField } from "../files/textPictures.tsx";
import { useList, useT } from "../i18n/intl.tsx";
import { keptChoice, routineRunChoice } from "../row/launch.ts";
import { PersonIcon } from "../row/icons.tsx";
import { scheduleWords } from "../row/schedule.ts";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { AgentPicker } from "../task/AgentPicker.tsx";
import { ChipMenu, Chips, chipClass } from "../task/Chip.tsx";
import chipCss from "../task/Chips.module.css";
import { pathText } from "../task/PlacePath.tsx";
import { PlacePicker } from "../task/PlacePicker.tsx";
import { runners } from "../task/runs.ts";
import taskCss from "../task/Task.module.css";
import editorCss from "../task/TextEditor.module.css";
import { moverOf } from "../task/WindowPath.tsx";
import { BRIEF_MAX, newHolder, TEXT_MAX, TITLE_MAX } from "../unsent.ts";
import { useWindowDraft } from "../window/draft.ts";
import { useNewWindow } from "../window/history.ts";
import { adds, NewFoot, useGrow } from "../window/NewFoot.tsx";
import { WindowFrame, WindowOverlay } from "../window/Window.tsx";
import { useMakeRoutine, type NewRoutine } from "./actions.ts";
import { LoopIcon } from "./Routine.tsx";
import { WORDS_MAX } from "./RoutineCard.tsx";
import css from "./Routine.module.css";

// The new task's fields and rows: the windows are one thing to the person.
const task = classes(taskCss, ["titleEdit", "brief"]);
const chip = classes(chipCss, ["facts"]);
const editor = classes(editorCss, ["box", "row", "field", "pen"]);
const styles = classes(css, ["label", "lines", "preview", "late", "ask"]);

/** What the window holds while it is written. */
export interface RoutineDraft {
  readonly title: string;
  readonly brief: string;
  readonly description: string;
  /** The project it goes in, by ID; none: the top level. */
  readonly place?: string | undefined;
  /** When it comes back, as typed: "every saturday". */
  readonly schedule: string;
  /** The agent that does it, by its key; none: you. */
  readonly agent?: string | undefined;
  /** What the agent does each time. */
  readonly words: string;
  /** What the agent's runs start with, once chosen. */
  readonly choice?: RoutineChoice | undefined;
}

const BLANK: RoutineDraft = { title: "", brief: "", description: "", schedule: "", words: "" };

/** A kept draft read by its shape. */
function draftOf(o: Record<string, unknown>): RoutineDraft {
  const text = (key: string) => (typeof o[key] === "string" ? o[key] : "");
  const choice = o["choice"];
  return {
    title: text("title"),
    brief: text("brief"),
    description: text("description"),
    schedule: text("schedule"),
    words: text("words"),
    ...(text("place") === "" ? {} : { place: text("place") }),
    ...(text("agent") === "" ? {} : { agent: text("agent") }),
    ...(typeof choice === "object" && choice !== null
      ? { choice: lastUsed({ ...choice, open: undefined, run: undefined }) }
      : {}),
  };
}

/** What a routine is made with: its words and place, its rule, and an agent's part. */
export interface RoutineMade {
  readonly routine: NewRoutine;
  readonly rule: string;
  readonly agent?: { readonly key: string; readonly words: string; readonly choice: RoutineChoice };
}

/** Shown while the space is live: its projects and agents are known. */
export function NewRoutineWindow({
  space,
  place,
}: {
  readonly space: string;
  /** Where a routine goes from here: the project the page shows, else none (the top level). */
  readonly place: string | undefined;
}) {
  const t = useT();
  const windows = useNewWindow("routine");
  const make = useMakeRoutine();
  const { instances } = useLive();
  const clock = useClock(false);
  return (
    <WindowOverlay
      label={t("routine.new")}
      id="new-routine"
      name="new-routine"
      onClose={windows.close}
      fit
    >
      <NewRoutineFrame
        space={space}
        place={place}
        clock={clock}
        instances={instances}
        onClose={windows.close}
        onMake={({ routine, rule, agent }) =>
          make(routine, rule, clock.timeZone, undefined, agent).then((made) => {
            if (made !== undefined && windows.shown()) {
              if (made.ref === undefined) windows.close();
              else windows.made(made.ref);
            }
            return made !== undefined;
          })
        }
      />
    </WindowOverlay>
  );
}

/** The window's frame: see NewRoutineWindow. */
export function NewRoutineFrame({
  space,
  place,
  clock,
  instances,
  onClose,
  onMake,
}: {
  readonly space: string;
  /** Where it goes until the person picks another place; none: the top level. */
  readonly place?: string | undefined;
  readonly clock: Clock;
  /** This computer's agents: those that run in the background can do a routine. */
  readonly instances: readonly Instance[];
  readonly onClose: () => void;
  /** Makes it; true once it is saved. Rejects when the store lost one of its pictures. */
  readonly onMake: (made: RoutineMade) => Promise<boolean>;
}) {
  const t = useT();
  const list = useList();
  const { nodes } = useLive();
  const id = useId();
  const title = useRef<HTMLInputElement>(null);
  const schedule = useRef<HTMLInputElement>(null);
  const wordsField = useRef<HTMLTextAreaElement>(null);
  const description = useRef<HTMLTextAreaElement>(null);
  const kept = useWindowDraft({
    name: `new.routine.${space}`,
    read: draftOf,
    blank: place === undefined ? BLANK : { ...BLANK, place },
    start: title,
  });
  const { draft, setDraft } = kept;
  const set = (part: Partial<RoutineDraft>) => {
    setDraft((before) => ({ ...before, ...part }));
  };
  // One save at a time: a press while it is on its way does nothing, and the fields wait.
  const [saving, setSaving] = useState(false);
  const pictures = usePictureField(space, newHolder("routine"), description, draft.description);
  /** The make waits for the pictures the description names to be uploaded. */
  const [waiting, setWaiting] = useState(false);
  useGrow(wordsField, draft.words);
  useGrow(description, draft.description);

  const rule = parseRepeat(draft.schedule, clock.today);
  const agents = runners(instances);
  const agent = agents.find((a) => a.key === draft.agent);
  // A kept draft's agent that is not here any more: the person picks another, or You.
  const missing = draft.agent !== undefined && agent === undefined;
  const shown = agent ?? (missing ? agents[0] : undefined);
  const run = shown === undefined ? undefined : routineRunChoice(shown, draft.choice);
  const byAgent = draft.agent !== undefined;
  /** The first field that still needs words; none when it can be made. */
  const lacking =
    draft.title.trim() === ""
      ? title
      : rule === undefined
        ? schedule
        : byAgent && draft.words.trim() === ""
          ? wordsField
          : undefined;
  const ready = lacking === undefined && !missing && !saving;

  const add = () => {
    if (saving) return;
    if (lacking !== undefined) {
      setWaiting(false);
      lacking.current?.focus();
      return;
    }
    if (rule === undefined || missing) {
      setWaiting(false);
      return;
    }
    const placed = pictures.save(draft.description);
    setWaiting(placed.state === "uploading");
    if (placed.state !== "ready") return;
    const sent = draft;
    kept.keep(sent);
    setSaving(true);
    const brief = sent.brief.trim();
    const text = placed.words.trim();
    void onMake({
      routine: {
        title: sent.title.trim(),
        ...(brief === "" ? {} : { brief }),
        ...(text === "" ? {} : { description: placed.words }),
        ...(placed.uploads.length === 0 ? {} : { uploads: placed.uploads }),
        ...(sent.place === undefined ? {} : { under: sent.place }),
      },
      rule: formatRule(rule),
      // The choice as kept: a list of models not known yet strips nothing of it.
      ...(agent === undefined
        ? {}
        : { agent: { key: agent.key, words: sent.words.trim(), choice: sent.choice ?? {} } }),
    }).then(
      (made) => {
        setSaving(false);
        if (!made) return;
        if (kept.letGo(sent)) pictures.clear();
        else placed.went();
      },
      (error: unknown) => {
        setSaving(false);
        // The store lost a picture: it goes again from this tab's bytes, and the make after it.
        if (placed.lost(error)) setWaiting(true);
      },
    );
  };
  // A make that waited goes once no picture the description names is on its way.
  const uploading = pictures.files.some((file) => file.state === "uploading");
  useEffect(() => {
    if (waiting && !uploading) add();
  });

  const where =
    draft.place === undefined
      ? t("place.top")
      : pathText(
          trail(nodes, draft.place).map((node) => node.title),
          0,
          t,
        );
  const mover = moverOf(t("fact.control", { label: t("fact.project"), value: where }), where);
  const previewId = `${id}-read`;
  const wordsId = `${id}-words`;
  const placeholder = t("routine.newSchedulePlaceholder");
  return (
    <WindowFrame
      id="new-routine"
      start={title}
      path={
        <PlacePicker
          label={t("fact.project")}
          value={draft.place}
          onChange={(next) => {
            set({ place: next });
          }}
          isDisabled={saving}
          className={mover.className}
          name={mover.label}
        >
          {mover.children}
        </PlacePicker>
      }
      onClose={onClose}
      headingLabel={t("routine.new")}
      heading={
        <span className={task.titleEdit}>
          <input
            ref={title}
            data-part="new-routine-title"
            data-rest=""
            aria-label={t("routine.title")}
            placeholder={t("routine.titlePlaceholder")}
            value={draft.title}
            maxLength={TITLE_MAX}
            readOnly={saving}
            dir="auto"
            onChange={(event) => {
              set({ title: event.target.value });
            }}
            onKeyDown={(event) => {
              if (!adds(event, true)) return;
              event.preventDefault();
              add();
            }}
          />
        </span>
      }
      title={
        <>
          <div className={`${task.brief} ${editor.box}`}>
            <input
              className={editor.field}
              data-part="new-routine-brief"
              data-rest=""
              aria-label={t("task.brief")}
              placeholder={t("routine.briefPlaceholder")}
              value={draft.brief}
              maxLength={BRIEF_MAX}
              readOnly={saving}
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
          <div className={chip.facts} inert={saving}>
            <Chips>
              {/* No hover label: it would stand over the words read back while they are typed. */}
              <span className={chipClass.field}>
                <LoopIcon />
                <input
                  ref={schedule}
                  data-part="new-routine-schedule"
                  aria-label={t("routine.schedule")}
                  aria-describedby={previewId}
                  aria-invalid={draft.schedule !== "" && rule === undefined}
                  placeholder={placeholder}
                  size={Math.max(placeholder.length, draft.schedule.length)}
                  value={draft.schedule}
                  dir="auto"
                  onChange={(event) => {
                    set({ schedule: event.target.value });
                  }}
                  onKeyDown={(event) => {
                    if (!adds(event, true)) return;
                    event.preventDefault();
                    add();
                  }}
                />
              </span>
              {agents.length === 0 && !missing ? null : (
                <ChipMenu
                  part="new-routine-who"
                  label={t("routine.who")}
                  value={byAgent ? "agent" : "you"}
                  shown={t(byAgent ? "routine.whoAgent" : "routine.whoYou")}
                  icon={<PersonIcon />}
                  choices={[
                    { key: "you", text: t("routine.whoYou") },
                    { key: "agent", text: t("routine.whoAgent") },
                  ]}
                  onChoose={(key) => {
                    set({
                      agent: key === "you" ? undefined : agents[0]?.key,
                      choice: undefined,
                    });
                  }}
                />
              )}
              {!byAgent || run === undefined ? null : (
                <AgentPicker
                  list={agents}
                  className={chipClass.ring}
                  below
                  choice={run}
                  onChoose={(next) => {
                    set({ agent: next.instance.key, choice: keptChoice(next) });
                  }}
                />
              )}
            </Chips>
            <div className={styles.lines}>
              <p
                id={previewId}
                className={
                  draft.schedule !== "" && rule === undefined
                    ? `${styles.preview} ${styles.late}`
                    : styles.preview
                }
                data-part="new-routine-preview"
                aria-live="polite"
              >
                {draft.schedule === ""
                  ? null
                  : rule === undefined
                    ? t("routine.notASchedule")
                    : scheduleWords(rule, { t, list, locale: clock.locale })}
              </p>
              {missing ? (
                <p className={`${styles.preview} ${styles.late}`} data-part="new-routine-missing">
                  {t("routine.newAgentMissing")}
                </p>
              ) : null}
            </div>
          </div>
        </>
      }
      main={
        <>
          {byAgent ? (
            <div className={styles.ask}>
              <label className={styles.label} htmlFor={wordsId}>
                {t("routine.words")}
              </label>
              <div className={editor.box}>
                <div className={editor.row}>
                  <textarea
                    ref={wordsField}
                    id={wordsId}
                    className={editor.field}
                    rows={2}
                    data-part="new-routine-words"
                    placeholder={t("routine.wordsPlaceholder")}
                    value={draft.words}
                    maxLength={WORDS_MAX}
                    readOnly={saving}
                    dir="auto"
                    onChange={(event) => {
                      set({ words: event.target.value });
                    }}
                    onKeyDown={(event) => {
                      if (!adds(event, false)) return;
                      event.preventDefault();
                      add();
                    }}
                  />
                </div>
              </div>
            </div>
          ) : null}
          <div className={editor.box}>
            <div className={editor.row}>
              <textarea
                ref={description}
                className={editor.field}
                rows={2}
                data-part="new-routine-description"
                data-rest=""
                aria-label={t("new.description")}
                placeholder={t("new.descriptionPlaceholder")}
                value={draft.description}
                maxLength={TEXT_MAX}
                readOnly={saving}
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
        </>
      }
      foot={
        <NewFoot
          part="new-routine"
          label={t("routine.add")}
          ready={ready}
          onAdd={add}
          onDiscard={
            saving || kept.blank
              ? undefined
              : () => {
                  kept.discard(t("routine.discarded"));
                }
          }
        />
      }
    />
  );
}

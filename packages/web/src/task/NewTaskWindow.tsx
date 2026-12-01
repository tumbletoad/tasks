// The new task's window: a task's frame before the task exists. Its title, brief and description,
// and the properties one add takes. Add task makes it in one write, and the same window then shows
// the task (window/history.ts). What is typed is kept for the tab (newDraft.ts), so closing the
// window, Back and a reload lose none of it; Discard lets it go. The top field stays the quick way.
import { effortOptions, trail } from "@ttasks/client/store";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { requestId } from "../api.ts";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { useT } from "../i18n/intl.tsx";
import { useKeyLabel } from "../keys/labels.ts";
import { levelMsg } from "../row/model.ts";
import { sayMsg } from "../row/say.ts";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { useNewTaskWindow } from "../window/history.ts";
import { WindowFrame, WindowOverlay } from "../window/Window.tsx";
import { DuePill } from "./DuePicker.tsx";
import { Fact, PRIORITIES, Segmented, shortDate, STATUS_LABEL } from "./Facts.tsx";
import { addOf, blank, emptyDraft, keepDraft, readDraft, type NewDraft } from "./newDraft.ts";
import { pathText } from "./PlacePath.tsx";
import { PlacePicker } from "./PlacePicker.tsx";
import pickerCss from "./Picker.module.css";
import taskCss from "./Task.module.css";
import editorCss from "./TextEditor.module.css";

// The task window's own fields, rows and buttons: the two windows are one thing to the person.
const task = classes(taskCss, [
  "titleEdit",
  "brief",
  "facts",
  "waitingField",
  "strip",
  "button",
  "hint",
]);
const editor = classes(editorCss, ["box", "field"]);
const picker = classes(pickerCss, ["pill"]);

/** Enter adds from a one-line field; Ctrl or Cmd with Enter from the description. */
const adds = (event: KeyboardEvent, line: boolean): boolean =>
  event.key === "Enter" &&
  !event.nativeEvent.isComposing &&
  !event.shiftKey &&
  (line || event.ctrlKey || event.metaKey);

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
  const description = useRef<HTMLTextAreaElement>(null);
  const keyLabel = useKeyLabel();
  // The description grows with its words, as the task window's does.
  useLayoutEffect(() => {
    const area = description.current;
    if (area === null) return;
    area.style.height = "auto";
    area.style.height = `${String(area.scrollHeight + 2)}px`;
  }, [draft.context]);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  useEffect(() => {
    keepDraft(space, draft);
  }, [space, draft]);
  /** Sets what `part` names; a property set to undefined is taken off. */
  const set = (part: { readonly [K in keyof NewDraft]?: NewDraft[K] | undefined }) => {
    setDraft(
      (before) =>
        Object.fromEntries(
          Object.entries({ ...before, ...part }).filter(([, value]) => value !== undefined),
        ) as unknown as NewDraft,
    );
  };

  const where =
    draft.place === undefined
      ? t("capture.inbox")
      : pathText(
          trail(state.nodes, draft.place).map((node) => node.title),
          0,
          t,
        );
  const canAdd = !sending && draft.title.trim() !== "";
  const add = () => {
    if (!canAdd) return;
    // The same request ID until an answer comes: an add sent again after a lost answer adds once.
    const sending = { ...draft, request: draft.request ?? requestId() };
    setDraft(sending);
    keepDraft(space, sending);
    setSending(true);
    const sent = feed.write(
      (request_id) => api.client.task.add({ tasks: [addOf(sending)], request_id }),
      undefined,
      sending.request,
    );
    sent.answer.then(
      (answer) => {
        keepDraft(space, undefined);
        const ref = answer.tasks[0]?.ref;
        if (!mounted.current) say(t("top.added", { where }));
        else if (ref === undefined) windows.close();
        else windows.made(ref);
      },
      (error: unknown) => {
        if (!mounted.current) return;
        setSending(false);
        // A refusal did nothing: the next Add task is a new add.
        const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;
        if (typeof code === "string" && code !== "internal") set({ request: undefined });
        if (feed.failed(error)) return;
        const readOnly = readOnlyReason(error);
        say(
          readOnly === undefined
            ? t("top.addFailed")
            : t("new.addReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }),
        );
      },
    );
  };

  const statuses = state.scales.statuses;
  const level = draft.priority;
  const efforts = effortOptions(state.scales, draft.effort ?? "");
  return (
    <WindowOverlay label={t("new.label")} id="new-task" name="new" onClose={windows.close} fit>
      <WindowFrame
        id="new-task"
        start={title}
        path={<span dir="auto">{where}</span>}
        onClose={windows.close}
        headingLabel={t("new.label")}
        heading={
          <span className={task.titleEdit}>
            <input
              ref={title}
              data-part="new-title"
              data-rest=""
              aria-label={t("new.title")}
              placeholder={t("new.titlePlaceholder")}
              value={draft.title}
              maxLength={300}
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
          <div className={`${task.brief} ${editor.box}`}>
            <input
              className={editor.field}
              data-part="new-brief"
              data-rest=""
              aria-label={t("new.brief")}
              placeholder={t("new.briefPlaceholder")}
              value={draft.summary}
              maxLength={200}
              dir="auto"
              onChange={(event) => {
                set({ summary: event.target.value });
              }}
              onKeyDown={(event) => {
                if (!adds(event, true)) return;
                event.preventDefault();
                add();
              }}
            />
          </div>
        }
        main={
          <div className={editor.box}>
            <textarea
              ref={description}
              className={editor.field}
              rows={2}
              data-part="new-description"
              data-rest=""
              aria-label={t("new.description")}
              placeholder={t("new.descriptionPlaceholder")}
              value={draft.context}
              dir="auto"
              onChange={(event) => {
                set({ context: event.target.value });
              }}
              onKeyDown={(event) => {
                if (!adds(event, false)) return;
                event.preventDefault();
                add();
              }}
            />
          </div>
        }
        side={
          <dl className={task.facts} aria-label={t("fact.label")} data-editable="">
            <Fact label={t("fact.project")}>
              <PlacePicker
                label={t("fact.project")}
                value={draft.place}
                onChange={(next) => {
                  set({ place: next });
                }}
                className={picker.pill}
                name={t("fact.control", { label: t("fact.project"), value: where })}
              >
                <span dir="auto">{where}</span>
              </PlacePicker>
            </Fact>
            <Fact label={t("fact.status")}>
              <Segmented
                label={t("fact.status")}
                part="status"
                options={statuses.map((key) => {
                  const id = STATUS_LABEL[key];
                  return { key, text: id === undefined ? key : t(id) };
                })}
                value={draft.status ?? "open"}
                clearable={false}
                onChange={(next) => {
                  set({ status: next });
                }}
              />
            </Fact>
            {draft.status === "waiting" ? (
              <Fact label={t("fact.waitingOn")}>
                <input
                  className={task.waitingField}
                  data-part="new-waiting"
                  aria-label={t("fact.waitingOn")}
                  value={draft.waiting_on ?? ""}
                  maxLength={80}
                  dir="auto"
                  onChange={(event) => {
                    set({ waiting_on: event.target.value });
                  }}
                />
              </Fact>
            ) : null}
            <Fact label={t("fact.priority")}>
              <Segmented
                label={t("fact.priority")}
                part="priority"
                options={PRIORITIES.map((n) => ({
                  key: String(n),
                  text: t("row.priority", { level: n }),
                }))}
                value={level === 1 || level === 2 || level === 3 ? String(level) : undefined}
                clearable
                onChange={(next) => {
                  set({ priority: next === undefined ? undefined : Number(next) });
                }}
              />
            </Fact>
            <Fact label={t("fact.effort")}>
              <Segmented
                label={t("fact.effort")}
                part="effort"
                options={efforts.map((option) => ({
                  key: option.key,
                  text: option.key,
                  tip: sayMsg(t, levelMsg(option)),
                }))}
                value={draft.effort}
                clearable
                onChange={(next) => {
                  set({ effort: next });
                }}
              />
            </Fact>
            <Fact label={t("fact.due")}>
              <DuePill
                open={dueOpen}
                onOpenChange={setDueOpen}
                shown={draft.due === undefined ? undefined : shortDate(draft.due, clock, t)}
                tip={undefined}
                current={draft.due}
                clock={clock}
                onPick={(date) => {
                  set({ due: date });
                  setDueOpen(false);
                }}
              />
            </Fact>
          </dl>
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
            {blank(draft) ? null : (
              <button
                type="button"
                className={task.button}
                data-part="new-discard"
                onClick={() => {
                  setDraft(emptyDraft(place));
                  title.current?.focus();
                }}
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

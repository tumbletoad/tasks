// A task's subtasks on a tree space, in its window: each open one with its box, which checks it off
// as its row's box does, then the finished ones, quiet: checked when done, and named "Dropped: …"
// with an empty box when dropped, as Completed names it, and "+ Subtask", which adds one under the
// task. A subtask's title opens it in the window. A task in the Trash or finished takes no new one.
// The live rows hold open tasks and the ones just finished; the window's read of the task names the
// others.
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { stepsOf, type TaskRow } from "@ttasks/client/store";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { PlusIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT } from "../i18n/intl.tsx";
import type { RowActions } from "../row/actions.ts";
import { checkName, priorityOf, priorityTip } from "../row/model.ts";
import priorityCss from "../row/priority.module.css";
import rowCss from "../row/Row.module.css";
import { sayMsg } from "../row/say.ts";
import { useLive } from "../store/hooks.ts";
import { keepNewTitle, readNewTitle } from "../unsent.ts";
import css from "./Steps.module.css";

/** A step's circle is a task row's, with its priority. */
const circle = classes(rowCss, ["box"]);
const { cue } = classes(priorityCss, ["cue"]);

const styles = classes(css, ["steps", "label", "list", "step", "done", "add", "input", "open"]);

export function Steps({
  task,
  actions,
  canAdd,
  finished,
}: {
  readonly task: TaskRow;
  readonly actions: Pick<RowActions, "check" | "show">;
  readonly canAdd: boolean;
  /** Its finished subtasks as the card's read of it names them. */
  readonly finished?:
    | readonly { readonly ref: string; readonly title: string; readonly lifecycle: string }[]
    | undefined;
}) {
  const t = useT();
  const say = useToast();
  const state = useLive();
  const edits = useEdits();
  const { api, live } = useContext(Session);
  const heading = useId();
  const space = live.spaceId ?? "";
  // A title typed before the frame went comes back, its field open but not taking focus.
  const [title, setTitle] = useState(() => readNewTitle(space, "step", task.id) ?? "");
  const [adding, setAdding] = useState<"asked" | "kept" | false>(() =>
    title === "" ? false : "kept",
  );
  // Escape gives the focus back to "+ Subtask", which takes the field's place.
  const addButton = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (adding !== false || !back.current) return;
    back.current = false;
    addButton.current?.focus();
  }, [adding]);
  const typing = (words: string) => {
    setTitle(words);
    keepNewTitle(space, "step", task.id, words);
  };
  const all = useMemo(() => stepsOf(state.tasks.values(), task.id), [state.tasks, task.id]);
  const steps = all.filter((s) => s.lifecycle === "active");
  // A step open now is not done, whatever an older read said.
  const open = new Set(steps.map((s) => s.ref));
  const done = new Map<string, { readonly title: string; readonly dropped: boolean }>();
  for (const s of [...(finished ?? []), ...all.filter((s) => s.lifecycle !== "active")]) {
    if (!open.has(s.ref)) done.set(s.ref, { title: s.title, dropped: s.lifecycle === "archived" });
  }
  if (steps.length === 0 && done.size === 0 && !canAdd) return null;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const words = title.trim();
    if (words === "") return;
    typing("");
    edits
      .write(
        (request) =>
          api.client.task.add({ tasks: [{ title: words, under: task.ref }], request_id: request }),
        () => undefined,
        { undo: true, undone: { id: "toast.undid", values: { act: "add", thing: words } } },
      )
      .catch(() => {
        say(t("steps.notAdded"));
      });
  };

  return (
    <section className={styles.steps} aria-labelledby={heading} data-part="steps">
      <h3 id={heading} className={styles.label}>
        {t("steps.label")}
      </h3>
      {steps.length === 0 && done.size === 0 ? null : (
        <ul className={styles.list}>
          {steps.map((step) => {
            const priority = priorityOf(step.priority);
            const tip = priorityTip(priority);
            return (
              <li key={step.id} className={styles.step} data-step={step.ref}>
                <input
                  type="checkbox"
                  className={`${circle.box} ${cue}`}
                  data-priority={priority}
                  data-tip={tip === undefined ? undefined : sayMsg(t, tip)}
                  aria-label={sayMsg(t, checkName(step.title, priority, false))}
                  checked={false}
                  onChange={() => {
                    actions.check(step);
                  }}
                />
                <button
                  type="button"
                  className={styles.open}
                  data-part="step-open"
                  dir="auto"
                  onClick={() => {
                    actions.show(step);
                  }}
                >
                  {step.title}
                </button>
              </li>
            );
          })}
          {[...done].map(([ref, { title, dropped }]) => (
            <li key={ref} className={`${styles.step} ${styles.done}`} data-step={ref}>
              <input
                type="checkbox"
                className={circle.box}
                aria-label={sayMsg(t, checkName(title, undefined, dropped))}
                checked={!dropped}
                data-dropped={dropped || undefined}
                disabled
              />
              <button
                type="button"
                className={styles.open}
                data-part="step-open"
                dir="auto"
                onClick={() => {
                  actions.show({ ref });
                }}
              >
                {dropped ? sayMsg(t, checkName(title, undefined, true)) : title}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!canAdd ? null : adding ? (
        <form onSubmit={submit}>
          <input
            type="text"
            className={styles.input}
            aria-label={t("steps.addLabel", { title: task.title })}
            value={title}
            maxLength={300}
            dir="auto"
            autoFocus={adding === "asked"}
            onChange={(event) => {
              typing(event.target.value);
            }}
            onBlur={() => {
              if (title.trim() === "") setAdding(false);
            }}
            onKeyDown={(event) => {
              // Escape leaves the field; the window stays open.
              if (event.key === "Escape") {
                event.stopPropagation();
                typing("");
                back.current = true;
                setAdding(false);
              }
            }}
          />
        </form>
      ) : (
        <button
          ref={addButton}
          type="button"
          className={styles.add}
          data-part="step-add"
          onClick={() => {
            setAdding("asked");
          }}
        >
          <PlusIcon />
          {t("steps.add")}
        </button>
      )}
    </section>
  );
}

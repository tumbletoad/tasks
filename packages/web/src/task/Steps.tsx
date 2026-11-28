// A task's subtasks on a tree space, in its card: each open one with its box, which checks it off as
// its row's box does, and "+ Subtask", which adds one under the task. A task in the Trash or finished
// takes no new one.
import { useContext, useId, useMemo, useState, type SyntheticEvent } from "react";
import { stepsOf, type TaskRow } from "@ttasks/client/store";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { PlusIcon } from "../app/Icons.tsx";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT } from "../i18n/intl.tsx";
import type { RowActions } from "../row/actions.ts";
import { useLive } from "../store/hooks.ts";
import css from "./Steps.module.css";

const styles = classes(css, ["steps", "label", "list", "step", "box", "add", "input"]);

export function Steps({
  task,
  actions,
  canAdd,
}: {
  readonly task: TaskRow;
  readonly actions: Pick<RowActions, "check">;
  readonly canAdd: boolean;
}) {
  const t = useT();
  const say = useToast();
  const state = useLive();
  const edits = useEdits();
  const { api } = useContext(Session);
  const heading = useId();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const steps = useMemo(
    () => stepsOf(state.tasks.values(), task.id).filter((s) => s.lifecycle === "active"),
    [state.tasks, task.id],
  );
  if (steps.length === 0 && !canAdd) return null;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const words = title.trim();
    if (words === "") return;
    setTitle("");
    edits
      .write(
        (request) =>
          api.client.task.add({ tasks: [{ title: words, under: task.ref }], request_id: request }),
        () => undefined,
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
      {steps.length === 0 ? null : (
        <ul className={styles.list}>
          {steps.map((step) => (
            <li key={step.id} className={styles.step} data-step={step.ref}>
              <label>
                <input
                  type="checkbox"
                  className={styles.box}
                  checked={false}
                  onChange={() => {
                    actions.check(step);
                  }}
                />
                <span dir="auto">{step.title}</span>
              </label>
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
            autoFocus
            onChange={(event) => {
              setTitle(event.target.value);
            }}
            onBlur={() => {
              if (title.trim() === "") setAdding(false);
            }}
            onKeyDown={(event) => {
              // Escape leaves the field; the card stays open.
              if (event.key === "Escape") {
                event.stopPropagation();
                setTitle("");
                setAdding(false);
              }
            }}
          />
        </form>
      ) : (
        <button
          type="button"
          className={styles.add}
          data-part="step-add"
          onClick={() => {
            setAdding(true);
          }}
        >
          <PlusIcon />
          {t("steps.add")}
        </button>
      )}
    </section>
  );
}

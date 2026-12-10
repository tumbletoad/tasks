// The questions agents asked on a task that wait for the person, as Agents' Needs you and Today
// show them beneath the task: each in its Markdown, as the task's window reads it, kept to the
// box's lines.
import type { Instance } from "@ttasks/contracts/runs";
import type { TaskRow } from "@ttasks/client/store";
import { useCallback, useState } from "react";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import { focusAfter } from "../list/reach.ts";
import { sayMsg } from "../row/say.ts";
import { Markdown } from "../task/markdown.tsx";
import { questionBy } from "../task/runs.ts";
import taskCss from "../task/Task.module.css";
import css from "./Computer.module.css";

const styles = classes(css, ["question", "asked", "count", "asks", "words", "more", "dismiss"]);
const { md } = classes(taskCss, ["md"]);

/**
 * The questions agents asked that wait for the person, newest first, each in its own words:
 * answered by a note on the task or a run after it, or set aside with Dismiss, which names the
 * newest one shown so that a question asked after it still waits. Without `onDismiss` (a task in
 * the Trash) there is no Dismiss.
 */
export function Questions({
  row,
  instances,
  onDismiss,
}: {
  /** A task's row, or a project's or the space's questions, which nothing dismisses. */
  readonly row: Pick<TaskRow, "questions" | "questions_more"> & { readonly ref?: string };
  readonly instances: readonly Instance[];
  readonly onDismiss: ((newest: string) => void) | undefined;
}) {
  const t = useT();
  const questions = row.questions ?? [];
  const count = questions.length + (row.questions_more ?? 0);
  const more = count - questions.length;
  const newest = questions[0];
  if (newest === undefined) return null;
  return (
    <div className={styles.question} data-part="question">
      <div className={styles.asked}>
        {count > 1 ? <p className={styles.count}>{t("agents.questions", { count })}</p> : null}
        <ul>
          {questions.map((question) => (
            <li key={question.ref}>
              <p className={styles.asks}>
                {sayMsg(t, { id: "agents.asks", values: { by: questionBy(question, instances) } })}
              </p>
              <Words text={question.text} />
            </li>
          ))}
        </ul>
        {more > 0 ? (
          <p className={styles.more}>{t("agents.questionsMore", { count: more })}</p>
        ) : null}
      </div>
      {onDismiss === undefined ? null : (
        <button
          type="button"
          className={styles.dismiss}
          data-part="dismiss-question"
          aria-label={t("agents.dismissLabel", { count, ref: row.ref ?? "" })}
          onClick={(event) => {
            focusAfter(event.currentTarget);
            onDismiss(newest.ref);
          }}
        >
          {t("agents.dismiss")}
        </button>
      )}
    </div>
  );
}

/**
 * A question's words in its Markdown, kept to the box's three lines whatever it holds (a picture, a
 * list, a code block), the cut faded. The words' own size is watched: a picture that loads grows it.
 */
function Words({ text }: { readonly text: string }) {
  const [cut, setCut] = useState(false);
  const ref = useCallback((box: HTMLDivElement | null) => {
    const words = box?.firstElementChild ?? null;
    if (box === null || words === null) return;
    const measure = () => {
      setCut(words.getBoundingClientRect().height > box.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(words);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div ref={ref} className={styles.words} data-cut={cut || undefined}>
      <Markdown text={text} className={md} />
    </div>
  );
}

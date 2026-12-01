// The answer to an agent's question, under the question wherever it shows: a task's window, a
// project's screen, its small window and the space's page. The field says whose question it
// answers; Reply sends the words as a new background run of that agent, which carries the question
// it answers, and its answer comes back under it. Continue, beside Reply, opens the conversation in
// the agent's app instead. What is typed is kept for the tab until the service took the run, so a
// reload loses none of it; words typed meanwhile stay.
import { useState, type ReactNode } from "react";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import { keepTextDraft, readTextDraft, wordsOf } from "../unsent.ts";
import css from "./Task.module.css";

const styles = classes(css, ["reply", "input", "replyActs", "again"]);

const typedOf = (space: string, owner: string): string =>
  readTextDraft(space, owner, "reply")?.typed ?? "";

function keep(space: string, owner: string, typed: string): void {
  keepTextDraft(space, owner, "reply", typed === "" ? undefined : { typed, before: "" });
}

export function Reply({
  space,
  owner,
  label,
  onSend,
  children,
}: {
  readonly space: string;
  /** The task, project or space whose question it answers: its words are kept under it. */
  readonly owner: string;
  /** The agent that asked. */
  readonly label: string;
  /** Starts the reply's run: true once the service took it. */
  readonly onSend: (words: string) => Promise<boolean>;
  /** Beside Reply: the run's Continue. */
  readonly children?: ReactNode;
}) {
  const t = useT();
  const [typed, setTyped] = useState(() => typedOf(space, owner));
  const [sending, setSending] = useState(false);
  const words = wordsOf(typed);
  const send = () => {
    if (sending || words === "") return;
    const sent = typed;
    setSending(true);
    void onSend(words).then((taken) => {
      setSending(false);
      if (!taken) return;
      if (typedOf(space, owner) === sent) keep(space, owner, "");
      setTyped((now) => (now === sent ? "" : now));
    });
  };
  return (
    <form
      className={styles.reply}
      data-part="reply"
      aria-busy={sending}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        className={styles.input}
        data-part="reply-words"
        rows={2}
        dir="auto"
        aria-label={t("reply.label", { label })}
        placeholder={t("reply.label", { label })}
        value={typed}
        readOnly={sending}
        onChange={(event) => {
          setTyped(event.target.value);
          keep(space, owner, event.target.value);
        }}
        onKeyDown={(event) => {
          // Ctrl or Cmd with Enter sends, as a request does; Enter alone starts a new line.
          if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
          if (event.nativeEvent.isComposing || event.repeat) return;
          event.preventDefault();
          send();
        }}
      />
      <div className={styles.replyActs}>
        <button
          type="submit"
          className={styles.again}
          data-part="reply-send"
          aria-label={t("reply.sendLabel", { label })}
          aria-description={t("reply.tip", { label })}
          data-tip={t("reply.tip", { label })}
          aria-disabled={sending || words === ""}
        >
          {t("reply.send")}
        </button>
        {children}
      </div>
    </form>
  );
}

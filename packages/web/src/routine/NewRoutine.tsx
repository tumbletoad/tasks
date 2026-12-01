// "+ New routine": its title, its schedule in words, read as the person types ("Every Saturday"),
// and who does it: you, or an agent of this computer that runs in the background, with the words it
// works from each time. Made where the schedule reads. The days count in the page's own time zone.
// What is typed is kept per space for the tab, as the top field's draft is (kept.ts), so leaving
// the page or a reload loses none of it; making the routine or Cancel lets it go.
import { useState } from "react";
import { parseRepeat } from "@ttasks/contracts/repeat";
import { formatRule } from "@ttasks/contracts/schedule";
import type { Clock } from "@ttasks/client/today";
import type { Instance } from "@ttasks/contracts/runs";
import { runners } from "../task/runs.ts";
import { classes } from "../app/css.ts";
import { PlusIcon } from "../app/Icons.tsx";
import { tabKept } from "../kept.ts";
import { useList, useT } from "../i18n/intl.tsx";
import { scheduleWords } from "../row/schedule.ts";
import taskCss from "../task/Task.module.css";
import css from "./Routine.module.css";

const styles = classes(css, ["new", "form", "field", "preview", "late", "actions", "add"]);
// The page's own quiet buttons, as a task's window has them. Not the filled one: the top bar's "+"
// is the screen's one filled button.
const quiet = classes(taskCss, ["button"]);

/** What the form holds: the title, the schedule's words, who does it and an agent's words. */
interface Draft {
  readonly title: string;
  readonly words: string;
  readonly who: string;
  readonly task: string;
}

const EMPTY: Draft = { title: "", words: "", who: "", task: "" };
/** The most characters of a field read back: an agent's words are the longest. */
const FIELD_MAX = 16_000;
const draftName = (space: string) => `routine.${space}`;

/** The space's kept draft, read by its shape; none when nothing was kept. */
function keptDraft(space: string): Draft | undefined {
  const value = tabKept.json(draftName(space));
  if (typeof value !== "object" || value === null) return undefined;
  const field = (key: keyof Draft): string => {
    const v = (value as Record<string, unknown>)[key];
    return typeof v === "string" && v.length <= FIELD_MAX ? v : "";
  };
  return { title: field("title"), words: field("words"), who: field("who"), task: field("task") };
}

function keepDraft(space: string, draft: Draft): void {
  const empty = Object.values(draft).every((v) => v === "");
  tabKept.keep(draftName(space), empty ? undefined : JSON.stringify(draft));
}

export function NewRoutine({
  space,
  clock,
  instances = [],
  onMake,
}: {
  /** The space it is made in: its draft is kept under it. */
  readonly space: string;
  readonly clock: Clock;
  /** This computer's agents: those that run in the background can do a routine. */
  readonly instances?: readonly Instance[];
  /** Makes it, an agent's with its words; true once it is saved, so the form closes. */
  readonly onMake: (
    title: string,
    rule: string,
    agent?: { readonly key: string; readonly words: string },
  ) => Promise<boolean>;
}) {
  const t = useT();
  const list = useList();
  const [kept] = useState(() => keptDraft(space));
  const [open, setOpen] = useState(kept !== undefined);
  const [draft, setDraft] = useState<Draft>(kept ?? EMPTY);
  const { title, words, who, task } = draft;
  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    keepDraft(space, next);
  };
  const agents = runners(instances);
  // One save at a time: a second press while it is on its way does nothing.
  const [saving, setSaving] = useState(false);
  const rule = parseRepeat(words, clock.today);
  if (!open) {
    return (
      <button
        type="button"
        className={styles.add}
        data-part="routine-new"
        onClick={() => {
          setOpen(true);
        }}
      >
        <PlusIcon />
        {t("routine.new")}
      </button>
    );
  }
  const ready = title.trim() !== "" && rule !== undefined && (who === "" || task.trim() !== "");
  return (
    <form
      className={styles.form}
      data-part="routine-new-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || saving) return;
        setSaving(true);
        const agent = who === "" ? undefined : { key: who, words: task.trim() };
        void onMake(title.trim(), formatRule(rule), agent).then((made) => {
          setSaving(false);
          if (!made) return;
          setOpen(false);
          change(EMPTY);
        });
      }}
    >
      <input
        className={styles.field}
        data-part="routine-new-title"
        aria-label={t("routine.newTitle")}
        placeholder={t("routine.newTitle")}
        autoFocus
        value={title}
        onChange={(event) => {
          change({ title: event.target.value });
        }}
      />
      <input
        className={styles.field}
        data-part="routine-new-schedule"
        aria-label={t("routine.newSchedule")}
        aria-describedby="routine-new-preview"
        placeholder={t("routine.newSchedulePlaceholder")}
        value={words}
        onChange={(event) => {
          change({ words: event.target.value });
        }}
      />
      <p
        id="routine-new-preview"
        className={
          rule === undefined && words !== "" ? `${styles.preview} ${styles.late}` : styles.preview
        }
        data-part="routine-new-preview"
        aria-live="polite"
      >
        {words === ""
          ? ""
          : rule === undefined
            ? t("routine.notASchedule")
            : scheduleWords(rule, { t, list, locale: clock.locale })}
      </p>
      {agents.length === 0 ? null : (
        <select
          className={styles.field}
          data-part="routine-new-who"
          aria-label={t("routine.who")}
          value={who}
          onChange={(event) => {
            change({ who: event.target.value });
          }}
        >
          <option value="">{t("routine.whoYou")}</option>
          {agents.map((agent) => (
            <option key={agent.key} value={agent.key}>
              {agent.label}
            </option>
          ))}
        </select>
      )}
      {who === "" ? null : (
        <textarea
          className={styles.field}
          data-part="routine-new-words"
          aria-label={t("routine.words")}
          placeholder={t("routine.wordsPlaceholder")}
          rows={3}
          value={task}
          onChange={(event) => {
            change({ task: event.target.value });
          }}
        />
      )}
      <div className={styles.actions}>
        <button
          type="button"
          className={quiet.button}
          onClick={() => {
            setOpen(false);
            change(EMPTY);
          }}
        >
          {t("routine.newCancel")}
        </button>
        <button
          type="submit"
          className={quiet.button}
          data-part="routine-new-save"
          disabled={!ready || saving}
        >
          {t("routine.newSave")}
        </button>
      </div>
    </form>
  );
}

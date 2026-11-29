// The notes on a project or the space, and the comments under a page, of a space on the new
// storage: one field that writes one, then the notes newest first, each with who wrote it and
// when, its words as Markdown, the pen that corrects it and, on a note, the bin that takes it back;
// the bin's toast offers Undo. The field keeps what was typed over a reload and a failed save. The
// list is read from the service, and read again when the feed says a note changed.
import { useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { requestId } from "../api.ts";
import { ViewIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { Markdown } from "../task/markdown.tsx";
import { actorOf, when } from "../task/Thread.tsx";
import thread from "../task/Expanded.module.css";
import { keepDraft, readDraft, TEXT_MAX, wordsOf } from "../unsent.ts";
import type { NodeNote, NodeView } from "./calls.ts";
import css from "./Library.module.css";
import { Penned } from "./parts.tsx";

const styles = classes(css, [
  "library",
  "noteText",
  "noteActs",
  "section",
  "heading",
  "quiet",
  "more",
  "noteField",
  "noteBox",
  "noteAdd",
]);
const entry = classes(thread, [
  "thread",
  "entry",
  "mark",
  "meta",
  "who",
  "when",
  "text",
  "acts",
  "act",
]);

/** The word a log entry's kind adds after its writer; a note and progress add none. */
const MODE: Readonly<Record<string, MessageId>> = {
  evidence: "log.evidence",
  blocker: "log.blocker",
  decision: "log.decision",
  question: "log.question",
  handoff: "log.handoff",
};

/** The words a list of notes speaks in: a project's and the space's, or a page's comments. */
const WORDS = {
  notes: { heading: "notes.heading", field: "notes.field", none: "notes.none", add: "notes.add" },
  comments: {
    heading: "comments.heading",
    field: "comments.field",
    none: "comments.none",
    add: "comments.add",
  },
} as const satisfies Record<string, Record<string, MessageId>>;

/** The cursor that reads older notes on: a list's, not a long description's. */
const listCursor = (answer: NodeView): { cursor?: string } =>
  answer.more.notes !== undefined && answer.cursor?.startsWith("l") === true
    ? { cursor: answer.cursor }
    : {};

export interface NotesRead {
  readonly notes: readonly NodeNote[];
  /** The as_of of the read: the base of a correction. */
  readonly base: string;
  /** Pass it to `read` for older ones; none when these are all. */
  readonly cursor?: string | undefined;
}

/**
 * The notes of `target` (a project's ID, "space", or a page's reference), read once and again when
 * the feed says a note that is on no task changed, or after the person's own write.
 */
export function useNotesRead(target: string): {
  readonly read: NotesRead | "failed" | undefined;
  readonly again: () => void;
  readonly older: (() => void) | undefined;
} {
  const { api, live } = useContext(Session);
  const [read, setRead] = useState<NotesRead | "failed" | undefined>(undefined);
  const [round, setRound] = useState(0);
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        const noted = changes.some(
          (c) => (c.type === "note" || c.type === "log") && c.task === undefined,
        );
        if (reset || noted) setRound((n) => n + 1);
      }),
    [live],
  );
  useEffect(() => {
    let current = true;
    api.client.page.read({ target }).then(
      (answer) => {
        if (!current) return;
        setRead(
          answer.view === "node"
            ? {
                notes: answer.notes ?? [],
                base: answer.as_of,
                ...listCursor(answer),
              }
            : { notes: answer.comments ?? [], base: answer.as_of },
        );
      },
      (error: unknown) => {
        if (current && !live.failed(error)) setRead("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [api, live, target, round]);
  const shown = typeof read === "object" ? read : undefined;
  const older =
    shown?.cursor === undefined
      ? undefined
      : () => {
          api.client.page.read({ target, cursor: shown.cursor }).then(
            (answer) => {
              if (answer.view !== "node") return;
              setRead({
                notes: [...shown.notes, ...(answer.notes ?? [])],
                base: shown.base,
                ...listCursor(answer),
              });
            },
            (error: unknown) => {
              if (!live.failed(error)) setRead("failed");
            },
          );
        };
  return {
    read,
    again: () => {
      setRound((n) => n + 1);
    },
    older,
  };
}

/** The notes of a project or the space, or a page's comments, with the field that writes one. */
export function Notes({
  target,
  owner,
  kind,
  tab = false,
}: {
  /** What `on` names: a project's ID, "space", or a page's reference. */
  readonly target: string;
  /** The node's or the page's ID: what the field's draft and the pens' words are kept under. */
  readonly owner: string;
  readonly kind: keyof typeof WORDS;
  /** Under a tab of that name: no heading of its own. */
  readonly tab?: boolean;
}) {
  const t = useT();
  const words = WORDS[kind];
  const { read, again, older } = useNotesRead(target);
  const { space } = useLive();
  const editable = space?.read_only === undefined;
  return (
    <section className={styles.section} data-part={kind}>
      {tab ? null : <h2 className={styles.heading}>{t(words.heading)}</h2>}
      {editable ? <NoteField target={target} owner={owner} kind={kind} onAdded={again} /> : null}
      {read === undefined ? null : read === "failed" ? (
        <p className={styles.quiet} role="status">
          {t("notes.readFailed")}
          <button type="button" className={styles.more} onClick={again}>
            {t("edit.tryAgain")}
          </button>
        </p>
      ) : read.notes.length === 0 ? (
        <p className={styles.quiet}>{t(words.none)}</p>
      ) : (
        <>
          <ol className={entry.thread} data-part="note-list">
            {read.notes.map((note) => (
              <NoteItem
                key={note.ref}
                target={target}
                owner={owner}
                note={note}
                base={read.base}
                editable={editable}
                onDone={again}
              />
            ))}
          </ol>
          {older === undefined ? null : (
            <button type="button" className={styles.more} data-part="notes-older" onClick={older}>
              {t("notes.older")}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** One field and its button: Enter adds the note, Shift+Enter a new line. */
function NoteField({
  target,
  owner,
  kind,
  onAdded,
}: {
  readonly target: string;
  readonly owner: string;
  readonly kind: keyof typeof WORDS;
  readonly onAdded: () => void;
}) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const space = live.spaceId ?? "";
  const [text, setText] = useState(() => readDraft(space, owner));
  const [sending, setSending] = useState(false);
  /** The words on their way and their request: the same words sent again are one note. */
  const asked = useRef<{ readonly words: string; readonly id: string } | undefined>(undefined);
  useEffect(() => {
    keepDraft(space, owner, text);
  }, [space, owner, text]);
  const add = () => {
    const words = wordsOf(text);
    if (words === "" || sending) return;
    const id = asked.current?.words === words ? asked.current.id : requestId();
    asked.current = { words, id };
    setSending(true);
    api.client.entry.add({ on: target, kind: "note", text: words, request_id: id }).then(
      () => {
        setSending(false);
        asked.current = undefined;
        setText((now) => (wordsOf(now) === words ? "" : now));
        onAdded();
      },
      (error: unknown) => {
        setSending(false);
        if (!live.failed(error)) say(t("notes.failed"));
      },
    );
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    add();
  };
  return (
    <div className={styles.noteField} data-part="note-field">
      <textarea
        className={styles.noteBox}
        aria-label={t(WORDS[kind].field)}
        placeholder={t(WORDS[kind].field)}
        value={text}
        maxLength={TEXT_MAX}
        rows={2}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={onKey}
      />
      <button
        type="button"
        className={styles.noteAdd}
        data-part="note-add"
        aria-busy={sending}
        disabled={wordsOf(text) === ""}
        onClick={add}
      >
        {t(WORDS[kind].add)}
      </button>
    </div>
  );
}

function NoteItem({
  target,
  owner,
  note,
  base,
  editable,
  onDone,
}: {
  readonly target: string;
  readonly owner: string;
  readonly note: NodeNote;
  readonly base: string;
  readonly editable: boolean;
  readonly onDone: () => void;
}) {
  const t = useT();
  const { api } = useContext(Session);
  const edits = useEdits();
  const clock = useClock(false);
  const { who, mark } = actorOf(note.by, t);
  const mode = MODE[note.kind];
  const part = note.ref as `n${number}` | `l${number}`;
  const correct = (words: string, from: string | undefined) =>
    edits.write(
      (request, sent) =>
        api.client.entry.edit({
          on: target,
          entry: note.ref,
          text: words,
          base: sent ?? from ?? base,
          request_id: request,
        }),
      () => undefined,
      { base: from ?? base, undo: true },
    );
  const remove = () => {
    edits
      .write(
        (request, sent) =>
          api.client.note.remove({
            on: target,
            remove: note.ref,
            base: sent ?? base,
            request_id: request,
          }),
        (result) =>
          "result" in result && result.result === "no_change"
            ? undefined
            : { id: "toast.noteTakenBack" },
        { base, undo: true },
      )
      .then(onDone, () => undefined);
  };
  return (
    <li
      className={entry.entry}
      data-entry={note.kind === "note" ? "note" : "log"}
      data-ref={note.ref}
    >
      <span className={entry.mark} aria-hidden="true">
        {mark}
      </span>
      <div>
        <div className={entry.meta}>
          <span className={entry.who} dir="auto">
            {who}
          </span>
          {mode === undefined ? null : <span>{t(mode)}</span>}
          <time className={entry.when} dateTime={note.at}>
            {when(Date.parse(note.at), clock)}
          </time>
          {note.edited === undefined ? null : (
            <span data-part="edited">{t("thread.edited", { by: note.edited.by })}</span>
          )}
        </div>
        <Penned
          owner={owner}
          part={part}
          label={t("notes.box", { ref: note.ref })}
          pen={t("notes.pen")}
          text={note.text}
          base={base}
          max={TEXT_MAX}
          save={editable ? correct : undefined}
          onDone={onDone}
          view={(words, pen) => (
            <div className={styles.noteText} data-part="entry-text">
              <Markdown text={words} className={entry.text} />
              {pen}
            </div>
          )}
        />
      </div>
      <span className={`${entry.acts} ${styles.noteActs}`}>
        {editable && note.kind === "note" ? (
          <button
            type="button"
            className={entry.act}
            data-part="remove-note"
            aria-label={t(note.by === "user" ? "thread.removeMine" : "thread.removeNote", { who })}
            data-tip={t("thread.remove")}
            onClick={remove}
          >
            <ViewIcon view="trash" />
          </button>
        ) : null}
      </span>
    </li>
  );
}

/** A project's Notes tab: its notes in the Library's column. */
export function ProjectNotes({ project }: { readonly project: string }) {
  return (
    <div className={styles.library} data-part="project-notes">
      <Notes target={project} owner={project} kind="notes" tab />
    </div>
  );
}

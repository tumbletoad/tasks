// The notes on a project or the space, and the comments under a page, of a space on the new
// storage: one field that writes one, then the notes newest first, each with who wrote it and
// when, its words as Markdown, the pen that corrects it and, on a note, the bin that takes it back;
// the bin's toast offers Undo. The field keeps what was typed over a reload, and a note on its way
// is kept with its request ID until its answer, as the task's composer keeps one: an answer that
// comes after the person left clears the field's draft, and the same words sent again are the
// same note. The list is read from the service, and read again when the feed says a note changed;
// the older notes already shown stay, below the newest.
import { useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { requestId } from "../api.ts";
import { ViewIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { FileStrip } from "../files/Files.tsx";
import { FilesOf } from "../panel/context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { actorShown, whoWords } from "../actor.ts";
import { Markdown } from "../task/markdown.tsx";
import { Mark, when } from "../task/Thread.tsx";
import thread from "../task/Task.module.css";
import {
  DRAFT_MAX,
  keepDraft,
  keepNote,
  letGo,
  readDraft,
  readNotes,
  TEXT_MAX,
  wordsOf,
} from "../unsent.ts";
import type { NodeNote, NodeView } from "./calls.ts";
import css from "./Library.module.css";
import { Penned } from "./parts.tsx";

const styles = classes(css, [
  "place",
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
  "noteLeft",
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

/**
 * The cursor that reads older notes on, from the notes shown: a node read's cursor goes on with a
 * long description first.
 */
const older = (answer: NodeView, shown: number): { cursor?: string } =>
  answer.more.notes === undefined ? {} : { cursor: `l${String(shown)}` };

/**
 * A new read of the newest notes, with the older ones the person had loaded kept below them, so a
 * note being read or corrected there stays.
 */
function merged(was: NotesRead | "failed" | undefined, answer: NodeView): NotesRead {
  const newest = answer.notes ?? [];
  const last = newest.at(-1);
  const ordinal = (note: NodeNote) => Number(note.ref.slice(1));
  const kept =
    typeof was !== "object" || last === undefined || answer.more.notes === undefined
      ? []
      : was.notes.filter((note) => ordinal(note) < ordinal(last));
  const left = (answer.more.notes ?? 0) - kept.length;
  const notes = [...newest, ...kept];
  return {
    notes,
    base: answer.as_of,
    ...(left > 0 ? { cursor: `l${String(notes.length)}` } : {}),
  };
}

export interface NotesRead {
  readonly notes: readonly NodeNote[];
  /** The as_of of the read: the base of a correction. */
  readonly base: string;
  /** Pass it to `read` for older ones; none when these are all. */
  readonly cursor?: string | undefined;
}

/**
 * The notes of `target` (a project's ID, "space", or a page's reference), read once and again when
 * the feed says a note that is on no task changed, or one on `task` (a page's that a task holds),
 * or after the person's own write.
 */
function useNotesRead(
  target: string,
  task?: string,
): {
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
          (c) =>
            (c.type === "note" || c.type === "log") && (c.task === undefined || c.task === task),
        );
        if (reset || noted) setRound((n) => n + 1);
      }),
    [live, task],
  );
  useEffect(() => {
    let current = true;
    api.client.page.read({ target }).then(
      (answer) => {
        if (!current) return;
        setRead((was) =>
          answer.view === "node"
            ? merged(was, answer)
            : { notes: answer.view === "page" ? (answer.comments ?? []) : [], base: answer.as_of },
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
  const readOlder =
    shown?.cursor === undefined
      ? undefined
      : () => {
          api.client.page.read({ target, cursor: shown.cursor }).then(
            (answer) => {
              if (answer.view !== "node") return;
              const notes = [...shown.notes, ...(answer.notes ?? [])];
              setRead({ notes, base: shown.base, ...older(answer, notes.length) });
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
    older: readOlder,
  };
}

/** The notes of a project or the space, or a page's comments, with the field that writes one. */
export function Notes({
  target,
  owner,
  kind,
  tab = false,
  task,
}: {
  /** What `on` names: a project's ID, "space", or a page's reference. */
  readonly target: string;
  /** The node's or the page's ID: what the field's draft and the pens' words are kept under. */
  readonly owner: string;
  readonly kind: keyof typeof WORDS;
  /** Under a tab of that name: no heading of its own. */
  readonly tab?: boolean;
  /** The task that holds the page, whose changes its comments are. */
  readonly task?: string | undefined;
}) {
  const t = useT();
  const words = WORDS[kind];
  const { read, again, older } = useNotesRead(target, task);
  const { space } = useLive();
  const editable = space?.read_only === undefined;
  const files =
    target === "space"
      ? undefined
      : ({ kind: kind === "comments" ? "page" : "project", ref: target } as const);
  return (
    <FilesOf value={files}>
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
    </FilesOf>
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
  const edits = useEdits();
  const space = live.spaceId ?? "";
  const [text, setText] = useState(() => readDraft(space, owner));
  const [sending, setSending] = useState(false);
  /** Whether the field is on screen: an answer after the person left changes only what is kept. */
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  useEffect(() => {
    keepDraft(space, owner, text);
  }, [space, owner, text]);
  const add = () => {
    const words = wordsOf(text);
    if (words === "" || sending) return;
    // The same words again (after a failure, or an answer lost on the way) are the same request:
    // the service saves them once.
    const id = readNotes(space, owner).find((kept) => kept.words === words)?.id ?? requestId();
    keepNote(space, owner, { words, id });
    setSending(true);
    // Through the store, so its Undo takes it back as the newest step.
    const sent = live.write(
      (request) =>
        api.client.entry.add({ on: target, kind: "note", text: words, request_id: request }),
      undefined,
      id,
    );
    edits.added(sent, "note", () => undefined);
    sent.answer.then(
      () => {
        letGo(space, { kind: "note", task: owner, id });
        if (wordsOf(readDraft(space, owner)) === words) keepDraft(space, owner, "");
        if (!shown.current) return;
        setSending(false);
        setText((now) => (wordsOf(now) === words ? "" : now));
        onAdded();
      },
      (error: unknown) => {
        // The words sent stay in the field, above what was typed since.
        const now = readDraft(space, owner);
        if (!wordsOf(now).includes(words)) {
          keepDraft(space, owner, wordsOf(now) === "" ? words : `${words}\n\n${now}`);
        }
        if (shown.current) {
          setSending(false);
          setText(readDraft(space, owner));
        }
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
        maxLength={DRAFT_MAX}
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
      {text.length >= DRAFT_MAX - 2_000 ? (
        <span className={styles.noteLeft} data-part="limit" aria-live="polite">
          {t("composer.left", { left: Math.max(0, DRAFT_MAX - text.length), max: DRAFT_MAX })}
        </span>
      ) : null}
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
  const { instances } = useLive();
  const { who, mark } = actorShown(note.by, instances, t);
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
        <Mark mark={mark} />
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
            <span data-part="edited">
              {t("thread.edited", whoWords(note.edited.by, instances, t))}
            </span>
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
              <Markdown text={words} className={entry.text} files={note.files} />
              {pen}
            </div>
          )}
          under={(drawn) => <FileStrip files={note.files} text={drawn} />}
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
    <div className={styles.place}>
      <div className={styles.library} data-part="project-notes">
        <Notes target={project} owner={project} kind="notes" tab />
      </div>
    </div>
  );
}

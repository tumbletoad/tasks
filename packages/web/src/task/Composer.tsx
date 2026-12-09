// The composer: the prompt bar at the foot of a task's window, where the person writes about the
// task and sends it. Note saves the words as a note on the task; Run gives them to an agent that
// works on the task in the background, without a window. Each clears the field once its words have
// gone somewhere: the note is on the task, the run holds the request. Text typed meanwhile stays.
// Until then the draft is kept (unsent.ts), so a reload brings it back. A note is kept from the
// moment it is sent until the service holds it: one that is not on its way from here and is not
// what the field shows waits above the bar, with Send again, Copy and Discard. Near its limit the
// bar says how much more fits.
//
// Run works with the agent on the chip beside it: the one the person chose there, kept beside the
// draft until a run takes it, else the one the task last ran with, else the one the space last ran
// with here, else the first in Settings' order, with the model, effort, options and access of that
// run. Pressed without words, the agent works on the task. A refusal keeps the words. A finished
// task runs nothing: Reopen is on its status, and Run says so.
//
// Files go with the words (files/barFiles.ts): a note or a run waits while one is still uploading,
// and says which one did not upload.
//
// Enter saves a note, Ctrl+Enter (Command on a Mac) runs what is typed, Ctrl+Shift+Enter opens the
// task as the window's Open does, and Shift+Enter is a new line (keymap.ts). A run starts only on
// a deliberate press: Ctrl+Enter with nothing typed says so and starts nothing.
//
// A routine's composer (NoteComposer) is the same bar with Note alone: no agent works on a routine
// from its card.
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Toolbar } from "react-aria-components";
import { requestId } from "../api.ts";
import { DEFAULT_RUN_PERMISSION, type Instance, type LastUsed } from "@ttasks/contracts/runs";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { useMachine } from "../app/machine.ts";
import { Session } from "../context.ts";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { actionOf, ariaKeys, isMac, keysOf, type ActionId } from "../keys/keymap.ts";
import { useKeyLabel } from "../keys/labels.ts";
import type { AskField, RowActions } from "../row/actions.ts";
import { ReturnIcon, RunIcon } from "../row/icons.tsx";
import { sayMsg } from "../row/say.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { runners } from "./runs.ts";
import {
  ACCESS_WORDS,
  afterRun,
  chosenRun,
  modelName,
  sameLast,
  wordsFor,
  type RunChoice,
} from "../row/launch.ts";
import { questionsWaiting, type TaskRow } from "@ttasks/client/store";
import {
  DRAFT_MAX,
  keepChoice,
  keepDraft,
  keepNote,
  letGo,
  letGoChoice,
  onDraft,
  readDraft,
  readDraftFiles,
  readNotes,
  sameNote,
  useChoice,
  useNotes,
  wordsOf,
  type NoteRequest,
} from "../unsent.ts";
import {
  lostUpload,
  readableSent,
  sending as outgoingOf,
  shownFiles,
  type DraftFile,
} from "../files/attach.ts";
import { useBar, type Bar, type BarFile } from "../files/barFiles.ts";
import { BarFiles } from "../files/BarFiles.tsx";
import type { UploadedFile } from "../api.ts";
import { replaceReferences } from "@ttasks/contracts/file-references";
import { AgentPicker } from "./AgentPicker.tsx";
import { onAsk } from "./composer.ts";
import { PromptField, type ChipFile, type PromptFieldHandle } from "./PromptField.tsx";
import keptCss from "../edit/Unsaved.module.css";
import css from "./Composer.module.css";

const styles = classes(css, ["tools", "round", "run", "limit", "trash"]);
const noteLine = classes(keptCss, ["line", "why", "act", "value"]);

/** The strip says how much more fits once the field holds this much of DRAFT_MAX. */
const LIMIT_SHOWN = DRAFT_MAX - 2_000;

const STUBS: Readonly<Record<AskField, MessageId>> = {
  brief: "ask.brief",
  description: "ask.description",
  sources: "ask.sources",
  outcome: "ask.outcome",
  learnings: "ask.learnings",
};

/** The run a task's chip names, and the person's pick of another. */
export interface RunChooser {
  /** The agents that can run, in Settings' order. */
  readonly runs: readonly Instance[];
  /** What Run starts; none while no agent here runs. */
  readonly choice: RunChoice | undefined;
  readonly choose: (choice: RunChoice) => void;
}

/**
 * The run `task`'s chip names (`chosenRun`): the person's pick is kept beside the task's draft and
 * goes once the task's last run is that pick, when the service's record remembers it.
 */
export function useRunChooser(
  task: TaskRow,
  instances: readonly Instance[],
  /** The instances the space last opened a task in and ran one with here. */
  last: LastUsed,
): RunChooser {
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const { choice: kept, kept: text } = useChoice(space, task.id);
  const ran = task.last;
  useEffect(() => {
    if (kept === undefined || text === undefined || ran === undefined) return;
    // The task's last Open is no part of the choice.
    const asOpened = ran.open === undefined ? kept : { ...kept, open: ran.open };
    if (sameLast(asOpened, ran)) letGoChoice(space, task.id, text);
  }, [kept, text, ran, space, task.id]);
  const runs = runners(instances);
  return {
    runs,
    choice: chosenRun(runs, kept, task, last),
    choose: (next) => {
      keepChoice(space, task.id, afterRun({}, next));
    },
  };
}

export interface ComposerProps {
  readonly task: TaskRow;
  readonly chooser: RunChooser;
  readonly actions: RowActions;
  /** The window's Open, on Open's key. */
  readonly onOpen: () => void;
}

/**
 * The task's kept notes but the one the field shows: each with its words and Copy, and on a live
 * card Send again and Discard. A note waits here until the service
 * holds it or the person lets it go.
 */
function KeptNotes({
  task,
  shown,
  flying,
  send,
}: {
  readonly task: string;
  /** What the field holds, as it would go. */
  readonly shown: Outgoing;
  /** The notes this card sent and has no answer for yet, by request ID. */
  readonly flying?: ReadonlySet<string>;
  /** Sends the note again, with its request ID; none on a card that writes nothing. */
  readonly send?: (note: NoteRequest) => void;
}) {
  const t = useT();
  const say = useToast();
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const notes = useNotes(space, task).filter((note) => !sameNote(note, shown));
  return notes.map((note) => (
    <p key={note.id} className={noteLine.line} data-part="kept-note" role="status">
      <span className={noteLine.value} dir="auto">
        {readableSent(note.words, note.uploads)}
      </span>
      <span className={noteLine.why}>
        {t(flying?.has(note.id) === true ? "composer.noteOnItsWay" : "composer.noteKept")}
      </span>
      {send === undefined || flying?.has(note.id) === true ? null : (
        <button
          type="button"
          className={noteLine.act}
          data-part="send-kept-note"
          onClick={() => {
            send(note);
          }}
        >
          {t("composer.noteAgain")}
        </button>
      )}
      <button
        type="button"
        className={noteLine.act}
        data-part="copy-kept-note"
        aria-label={t("edit.copyValue", { value: readableSent(note.words, note.uploads) })}
        onClick={() => {
          navigator.clipboard.writeText(readableSent(note.words, note.uploads)).then(
            () => {
              say(t("row.copied"));
            },
            () => {
              say(t("row.copyFailed"));
            },
          );
        }}
      >
        {t("row.copy")}
      </button>
      {send === undefined || flying?.has(note.id) === true ? null : (
        <button
          type="button"
          className={noteLine.act}
          data-part="discard-kept-note"
          onClick={() => {
            letGo(space, { kind: "note", task, id: note.id });
          }}
        >
          {t("edit.discard")}
        </button>
      )}
    </p>
  ));
}

/**
 * The composer of a task in the Trash: its kept draft and notes as they are, to read and copy,
 * following another tab's changes. It writes nothing, and nothing a click elsewhere asks reaches
 * it: Restore first. The foot of the Trash discards them.
 */
export function KeptDraft({ task }: { readonly task: TaskRow }) {
  const t = useT();
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const [text, setText] = useState(() => readDraft(space, task.id));
  useEffect(() => onDraft(space, task.id, setText), [space, task.id]);
  const files = readDraftFiles(space, task.id);
  const shown = shownFiles(
    text,
    files.map((file): BarFile => ({
      ...file,
      state: file.upload === undefined ? "missing" : "kept",
    })),
  );
  return (
    <>
      <KeptNotes task={task.id} shown={outgoingOf(wordsOf(text), files)} />
      {text === "" ? null : (
        <PromptField
          value={text}
          label={t("composer.label")}
          files={chipFiles(files)}
          above={shown.length === 0 ? undefined : <BarFiles files={shown} />}
        />
      )}
      <p className={styles.trash} data-part="strip-trash">
        {t("composer.inTrash")}
      </p>
    </>
  );
}

/** The words and files a submission sends: each chip names its file's place among `uploads`. */
interface Outgoing {
  readonly words: string;
  readonly uploads: readonly UploadedFile[];
}

/**
 * What one press of Note or Run sends, fixed at the press: the field's text then and its files by
 * ID, in their order. Files added after the press belong to the next one.
 */
interface Submission {
  /** The field's text at the press: the draft that goes once the submission went. */
  readonly draft: string;
  readonly files: readonly string[];
  /** Sends it, once its files are uploaded; it calls `release` or `sent` when answered. */
  readonly go: (out: Outgoing, submission: Submission) => void;
}

/** The submission the field holds still for: while its files upload, then while it is sent. */
interface Holding {
  readonly submission: Submission;
  /** The file it waits for; none once it is sent. */
  readonly waitsFor: string | undefined;
}

/** A composer's field: its words, kept in the browser until they went somewhere, and its note. */
interface Field {
  readonly space: string;
  /** The task or routine its notes go on. */
  readonly owner: string;
  readonly field: RefObject<PromptFieldHandle | null>;
  /** The words the field holds now, also for an answer that comes later. */
  readonly latest: () => string;
  readonly text: string;
  readonly setText: (text: string) => void;
  /** The words the person typed: shown, and kept as the draft. */
  readonly write: (next: string) => void;
  /** The words and files the field holds, as they would go. */
  readonly out: Outgoing;
  /** Nothing to send: no words and no file. */
  readonly empty: boolean;
  readonly bar: Bar;
  /** The files that go with the words: each dropped or picked, and each pasted one whose chip stands. */
  readonly shown: readonly BarFile[];
  /** What the field's chips show of their files. */
  readonly chips: ReadonlyMap<number, ChipFile>;
  /** Adds files: pasted ones (`inline`) give the slots whose chips go at the caret. */
  readonly addFiles: (files: File[], inline: boolean) => readonly number[];
  /** Takes a file out, and its chips from the text. */
  readonly removeFile: (file: BarFile) => void;
  /**
   * Takes what the field holds as one submission and sends it with `go` once its files are
   * uploaded. The field holds still until it is answered; a file that did not upload stops it, and
   * the person hears which.
   */
  readonly submit: (go: Submission["go"]) => void;
  readonly holding: Holding | undefined;
  /** The submission was not taken: the field is the person's again, as it is. */
  readonly release: () => void;
  /** The store no longer held the `index`th file `submission` sent: it goes again, or is asked for. */
  readonly lost: (submission: Submission, index: number) => void;
  /**
   * `from` went somewhere: its text leaves the field while it is still that text, and its files go.
   * A kept note of the same words and files goes only when a note of them was `saved`: a Run posts
   * no note, so a kept note stays until its own answer or the person's Discard.
   */
  readonly sent: (from: Pick<Submission, "draft" | "files">, saved?: Outgoing) => void;
  /** Note: saves the field's words as a note, or brings the empty field into focus. */
  readonly addNote: () => void;
  /** Sends a kept note again, with the request ID it shows. */
  readonly again: (note: NoteRequest) => void;
  /** Every note this composer sent and has no answer for yet, by request ID. */
  readonly flying: ReadonlySet<string>;
}

/**
 * The field of `owner`'s composer and the note it sends. `answers` is how many questions of an
 * agent a note answers now: the person hears it when that is more than one.
 */
function useField(owner: string, answers: () => number): Field {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const space = live.spaceId ?? "";
  const field = useRef<PromptFieldHandle>(null);
  const [text, setText] = useState(() => readDraft(space, owner));
  /** The text on screen, for answers that arrive later. */
  const now = useRef(text);
  now.current = text;
  const [flying, setFlying] = useState<ReadonlySet<string>>(new Set());
  const bar = useBar(api, space, owner, (name) => {
    say(t("attached.tooLarge", { name }));
  });
  // A ref beside the state: a second press within one drawing finds the field held.
  const held = useRef<Holding | undefined>(undefined);
  const [holding, setHolding] = useState<Holding | undefined>(undefined);
  const hold = (next: Holding | undefined) => {
    held.current = next;
    setHolding(next);
  };
  const release = () => {
    hold(undefined);
  };

  const write = (next: string) => {
    setText(next);
    keepDraft(space, owner, next);
  };

  const sent = (from: Pick<Submission, "draft" | "files">, saved?: Outgoing) => {
    letGo(space, { kind: "draft", task: owner, text: from.draft, files: from.files });
    bar.sent(from.files);
    if (now.current === from.draft) setText("");
    if (saved === undefined) return;
    for (const note of readNotes(space, owner)) {
      if (sameNote(note, saved)) letGo(space, { kind: "note", task: owner, id: note.id });
    }
  };

  // Another tab of this composer changed the draft: this one follows unless the person types here.
  useEffect(
    () =>
      onDraft(space, owner, (next) => {
        if (field.current?.focused() !== true) setText(next);
      }),
    [space, owner],
  );

  /** Sends `submission` once its files are uploaded: it waits, goes, or says which file stops it. */
  const proceed = (submission: Submission) => {
    const files = bar.now();
    const mine = submission.files.map((id) => files.find((file) => file.id === id));
    const uploading = mine.find((file) => file?.state === "uploading");
    if (uploading !== undefined) {
      hold({ submission, waitsFor: uploading.name });
      return;
    }
    const ready = mine.filter((file): file is BarFile => file?.state === "kept");
    if (ready.length < mine.length) {
      release();
      const stops = mine.find((file) => file !== undefined && file.state !== "kept");
      if (stops !== undefined) say(t("attached.waits", { name: stops.name }));
      return;
    }
    hold({ submission, waitsFor: undefined });
    submission.go(outgoingOf(wordsOf(submission.draft), ready), submission);
  };
  // A submission that waits goes once none of its files uploads.
  useEffect(() => {
    const waiting = holding?.waitsFor === undefined ? undefined : holding.submission;
    if (waiting === undefined) return;
    const uploads = (id: string) =>
      bar.files.some((file) => file.id === id && file.state === "uploading");
    if (!waiting.files.some(uploads)) proceed(waiting);
  });

  const submit = (go: Submission["go"]) => {
    if (held.current !== undefined) return;
    const draft = now.current;
    const files = shownFiles(draft, bar.now()).map((file) => file.id);
    proceed({ draft, files, go });
  };

  const lost = (submission: Submission, index: number) => {
    const id = submission.files[index];
    if (id !== undefined) bar.lost(id);
    proceed(submission);
  };

  /**
   * Sends `words` and `uploads` as a note: kept until the service holds them, which then lets them
   * go, and the submission they came `from`.
   */
  const note = (
    words: string,
    uploads: readonly UploadedFile[] = [],
    known?: string,
    from?: Submission,
  ) => {
    const request: Outgoing = { words, uploads };
    // The same words with the same files again (after a failure, a reload, or from another tab)
    // are the same request: the service saves them once. Other files make it another request. A
    // kept note sent again goes with the ID it shows, also when another tab let it go meanwhile.
    const id =
      known ?? readNotes(space, owner).find((kept) => sameNote(kept, request))?.id ?? requestId();
    if (flying.has(id)) {
      if (from !== undefined) release();
      return;
    }
    keepNote(space, owner, { words, id, ...(uploads.length === 0 ? {} : { uploads }) });
    setFlying((before) => new Set(before).add(id));
    const done = () => {
      setFlying((before) => {
        const next = new Set(before);
        next.delete(id);
        return next;
      });
    };
    // The note answers every question that waits: the person hears it when it was more than one.
    const answered = answers();
    // Sent through the store, so its echo in the feed reads as this tab's own.
    const posted = live.write(
      (requestOf) =>
        api.client.entry.add({
          task: owner,
          kind: "note",
          text: words,
          ...(uploads.length === 0 ? {} : { uploads: [...uploads] }),
          request_id: requestOf,
        }),
      undefined,
      id,
    );
    posted.answer.then(
      () => {
        done();
        letGo(space, { kind: "note", task: owner, id });
        sent(from ?? { draft: words, files: [] }, request);
        if (from !== undefined) release();
        if (answered > 1) say(t("composer.noteAnswers"));
      },
      (error: unknown) => {
        done();
        const index = lostUpload(error);
        if (index !== undefined && from !== undefined) {
          // The note waits for the file again, and goes once it is back: the person sees why.
          letGo(space, { kind: "note", task: owner, id });
          lost(from, index);
          return;
        }
        if (from !== undefined) release();
        if (live.failed(error)) return;
        const readOnly = readOnlyReason(error);
        say(
          readOnly === undefined
            ? t("composer.noteFailed")
            : t("composer.noteReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }),
        );
      },
    );
  };

  const shown = shownFiles(text, bar.files);
  const out = outgoingOf(wordsOf(text), bar.files);
  const empty = out.words === "" && shown.length === 0;

  const addNote = () => {
    if (wordsOf(now.current) === "" && shownFiles(now.current, bar.now()).length === 0) {
      field.current?.focus();
      return;
    }
    submit((going, from) => {
      note(going.words, going.uploads, undefined, from);
    });
  };

  return {
    space,
    owner,
    field,
    latest: () => now.current,
    text,
    setText,
    write,
    out,
    empty,
    bar,
    shown,
    chips: useMemo(() => chipFiles(bar.files), [bar.files]),
    addFiles: (files, inline) => bar.add(files, inline),
    removeFile: (file) => {
      if (file.inline) {
        write(
          replaceReferences(now.current, ({ target }) =>
            target === String(file.slot) ? "" : undefined,
          ),
        );
      }
      bar.remove(file.id);
      // The cross is gone with its file: the person goes on in the text.
      field.current?.focus();
    },
    submit,
    holding,
    release,
    lost,
    sent,
    addNote,
    again: (kept) => {
      note(kept.words, kept.uploads, kept.id);
    },
    flying,
  };
}

/** What each file's chip shows of it, by its slot. */
function chipFiles(files: readonly DraftFile[]): ReadonlyMap<number, ChipFile> {
  return new Map(
    files.map((file) => [
      file.slot,
      {
        id: file.id,
        name: file.name,
        size: file.size,
        ...(file.thumb === undefined ? {} : { thumb: file.thumb }),
      },
    ]),
  );
}

/**
 * The bar: the notes kept above it that it does not show, the field and `tools`. Enter saves a
 * note; `onKey` has the composer's other keys.
 */
function Bar({
  f,
  placeholder,
  onKey,
  tools,
}: {
  readonly f: Field;
  readonly placeholder: MessageId;
  readonly onKey?: (action: ActionId, event: KeyboardEvent) => void;
  readonly tools: ReactNode;
}) {
  const t = useT();
  const { singleKeys } = useMachine();
  return (
    <>
      <KeptNotes
        task={f.owner}
        shown={f.out}
        flying={f.flying}
        send={f.again}
      />
      <PromptField
        ref={f.field}
        value={f.text}
        onChange={f.write}
        still={f.holding !== undefined}
        onKeyDown={(event) => {
          const action = actionOf(event, "composer", singleKeys);
          if (action === "note") {
            event.preventDefault();
            f.addNote();
          } else if (action !== undefined) onKey?.(action, event);
        }}
        label={t("composer.label")}
        placeholder={t(placeholder)}
        maxLength={DRAFT_MAX}
        files={f.chips}
        onFiles={f.addFiles}
        above={
          f.shown.length === 0 ? undefined : (
            <BarFiles
              bar={f.bar}
              files={f.shown}
              {...(f.holding === undefined ? { onRemove: f.removeFile } : {})}
            />
          )
        }
        tools={
          <Toolbar className={styles.tools} aria-label={t("strip.label")} data-part="strip">
            {f.holding?.waitsFor === undefined ? null : (
              <span className={styles.limit} data-part="waits-for" role="status">
                {t("composer.waitsFor", { name: f.holding.waitsFor })}
              </span>
            )}
            {tools}
          </Toolbar>
        }
      />
    </>
  );
}

/** A tip with the first key that does the same: "Run … · Ctrl+Enter". */
function useKeyed(action: ActionId): { keys: string | undefined; tip: (tip: string) => string } {
  const t = useT();
  const { singleKeys } = useMachine();
  const mac = useMemo(isMac, []);
  const keyLabel = useKeyLabel();
  const keys = keysOf(action, singleKeys);
  const first = keys[0];
  return {
    keys: ariaKeys(keys, mac),
    tip: (tip) => (first === undefined ? tip : t("composer.keyed", { tip, key: keyLabel(first) })),
  };
}

/** Note: keeps what is typed as a note, on Enter. */
function NoteButton({ f, tip }: { readonly f: Field; readonly tip: MessageId }) {
  const t = useT();
  const keyed = useKeyed("note");
  const says = t(f.empty ? "composer.noteEmpty" : tip);
  const still = f.holding !== undefined;
  return (
    <button
      type="button"
      className={styles.round}
      data-part="note"
      aria-label={t("composer.note")}
      aria-disabled={f.empty || still}
      aria-keyshortcuts={keyed.keys}
      aria-description={says}
      data-tip={keyed.tip(says)}
      onClick={f.addNote}
    >
      <ReturnIcon />
    </button>
  );
}

/** How much more fits, once the field holds nearly its limit. */
function Left({ text }: { readonly text: string }) {
  const t = useT();
  return text.length >= LIMIT_SHOWN ? (
    <span className={styles.limit} data-part="limit" aria-live="polite">
      {t("composer.left", { left: Math.max(0, DRAFT_MAX - text.length), max: DRAFT_MAX })}
    </span>
  ) : null;
}

/**
 * A routine's composer: its field and Note, for what a person keeps with it each time it comes
 * back. No agent works on a routine from here, so no question waits for its note.
 */
export function NoteComposer({ owner }: { readonly owner: string }) {
  const f = useField(owner, () => 0);
  return (
    <Bar
      f={f}
      placeholder="routine.notePlaceholder"
      tools={
        <>
          <Left text={f.text} />
          <NoteButton f={f} tip="routine.noteTip" />
        </>
      }
    />
  );
}

export function Composer({ task, chooser, actions, onOpen }: ComposerProps) {
  const t = useT();
  const say = useToast();
  const keyed = useKeyed("run-first");
  const f = useField(task.id, () => questionsWaiting(task));
  const { space, field, setText } = f;
  const { runs, choice, choose } = chooser;

  // A request starts here: its stub follows what the person had written, which stays.
  useEffect(
    () =>
      onAsk((ask) => {
        if (ask.space !== space || ask.task !== task.id) return;
        const stub = t(STUBS[ask.field]);
        const before = f.latest();
        const joined = before.trim() === "" ? stub : `${before.trimEnd()}\n${stub}`;
        // A field already full keeps what the person wrote: the stub is only a start.
        const next = joined.length > DRAFT_MAX ? before : joined;
        // The stub is drawn before focus goes to its end, within the click: a key pressed right
        // after lands in the field, and nothing moves focus later.
        flushSync(() => {
          setText(next);
        });
        keepDraft(space, task.id, next);
        field.current?.focus({ end: true });
      }),
    [space, task.id, t],
  );

  /** Run with the chosen agent and model, once its files are uploaded: one at a time from here. */
  const run = (choice: RunChoice) => {
    f.submit((going, submission) => {
      let lost = false;
      void actions
        .run(task, choice, going.words === "" ? undefined : going.words, {
          uploads: going.uploads,
          // The run waits for the file again, and starts once it is back.
          lost: (index) => {
            lost = true;
            f.lost(submission, index);
          },
        })
        .then((queued) => {
          if (lost) return;
          // The service holds the words and the files in the run: they went somewhere.
          if (queued !== undefined) f.sent(submission);
          f.release();
        });
    });
  };

  const finished = task.lifecycle !== "active";
  /** The chosen agent, with its model when the choice names one: "Codex · Large". */
  const choiceLabel = ({ instance, model }: RunChoice) =>
    model === undefined
      ? instance.label
      : t("composer.withModel", { label: instance.label, model: modelName(instance, model) });
  /** What the run may do: in the access menu's own words, unless it has full access. */
  const may = ({ instance, permission }: RunChoice) =>
    permission === DEFAULT_RUN_PERMISSION
      ? t("composer.runMayAll", { label: instance.label })
      : t(ACCESS_WORDS[permission].tip, wordsFor(instance));
  const runName = (chosen: RunChoice) =>
    chosen.permission === DEFAULT_RUN_PERMISSION
      ? t("composer.run", { label: choiceLabel(chosen) })
      : t("composer.runAccess", {
          label: choiceLabel(chosen),
          access: t(ACCESS_WORDS[chosen.permission].name),
        });
  // A task without a folder of its own runs in the space's work folder, as Open does.
  const runTip = (chosen: RunChoice) =>
    finished
      ? t("composer.reopenTip")
      : t(task.place === undefined ? "composer.runTipWorkFolder" : "composer.runTip", {
          agent: choiceLabel(chosen),
          words: f.empty ? "task" : "words",
          may: may(chosen),
        });

  return (
    <Bar
      f={f}
      placeholder="composer.placeholder"
      onKey={(action, event) => {
        if (action === "open-first") {
          event.preventDefault();
          // A held key repeats: one press is one Open.
          if (!event.repeat) onOpen();
        } else if (action === "run-first") {
          event.preventDefault();
          // A held key repeats: one press is one run.
          if (event.repeat) return;
          if (choice === undefined) say(t("composer.noRunner"));
          else if (finished) say(t("composer.reopenTip"));
          // The whole task is Run's, pressed: a key with nothing typed is no request.
          else if (f.empty) say(t("composer.runNeedsWords"));
          else run(choice);
        }
      }}
      tools={
        <>
          <Left text={f.text} />
          {choice === undefined ? null : (
            <AgentPicker list={runs} choice={choice} onChoose={choose} />
          )}
          <NoteButton f={f} tip="composer.noteTip" />
          {choice === undefined ? null : (
            <button
              type="button"
              className={`${styles.round} ${styles.run}`}
              data-part="run"
              aria-label={runName(choice)}
              aria-disabled={f.holding !== undefined || finished}
              aria-keyshortcuts={keyed.keys}
              aria-description={runTip(choice)}
              data-tip={keyed.tip(runTip(choice))}
              onClick={(event) => {
                // A double click is one Run, even when the first one's answer came in between.
                if (event.detail > 1 || finished) return;
                run(choice);
              }}
              onKeyDown={(event) => {
                // A held Enter repeats the button's click: one press is one Run.
                if (event.key === "Enter" && event.repeat) event.preventDefault();
              }}
            >
              <RunIcon />
            </button>
          )}
        </>
      }
    />
  );
}

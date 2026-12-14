// The composer: the prompt bar at the foot of a task's window, where the person writes about the
// task and sends it. Note saves the words as a note on the task; Run gives them to an agent that
// works on the task in the background, without a window. The draft is kept (unsent.ts), so a
// reload brings it back. Near its limit the bar says how much more fits.
//
// A note leaves the field at its press, words and files, so the next words are the person's at
// once. It waits above the bar with its files until they are uploaded and the service holds it,
// whatever window shows (sends.ts), and a reload keeps it. One that does not go stays there with
// what the person can do: try a file again, attach it again, Send again, Copy, Discard.
//
// Run works with the agent on the chip beside it: the one the person chose there, kept beside the
// draft until a run takes it, else the one the task last ran with, else the one the space last ran
// with here, else the first in Settings' order, with the model, effort, options and access of that
// run. Pressed without words, the agent works on the task. A refusal keeps the words. A finished
// task runs nothing: Reopen is on its status, and Run says so.
//
// A run takes the words and files of its press, once they are uploaded; they stay in the field
// until it is queued, and what the person typed or attached meanwhile stays after it.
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
import { useEdits } from "../edit/useEdits.ts";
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
  noteUploads,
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
import {
  barFile,
  dropBytes,
  loseUpload,
  replaceFile,
  uploadAgain,
  useBar,
  useUploads,
  type Bar,
  type BarFile,
} from "../files/barFiles.ts";
import { BarFiles } from "../files/BarFiles.tsx";
import { RUN, send, useGoing } from "./sends.ts";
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
  const { hiddenModels } = useMachine();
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
    choice: chosenRun(runs, kept, task, last, hiddenModels),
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
 * The task's notes on their way: each with its files and how their uploads stand, its words and
 * Copy, and on a live card, once it no longer goes, Send again and Discard. A note waits here from
 * its press until the service holds it or the person lets it go.
 */
function KeptNotes({
  task,
  send,
}: {
  readonly task: string;
  /** Sends the note `id` again, once its files are uploaded; none on a card that writes nothing. */
  readonly send?: (id: string) => void;
}) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const space = live.spaceId ?? "";
  useUploads();
  const going = useGoing(space, task);
  return useNotes(space, task).map((note) => {
    const files = (note.files ?? []).map(barFile);
    const onItsWay = going.some((entry) => entry.key === note.id);
    const waits = files.some((file) => file.state !== "kept");
    const free = send !== undefined && !onItsWay;
    const words = readableSent(note.words, note.files);
    return (
      <div key={note.id} data-part="unsent-note">
        {files.length === 0 ? null : (
          <BarFiles
            files={files}
            {...(send === undefined
              ? {}
              : {
                  actions: {
                    again: (id) => {
                      uploadAgain(api, space, task, id);
                      send(note.id);
                    },
                    replace: (id, bytes) => {
                      replaceFile(api, space, task, id, bytes, (name) => {
                        say(t("attached.tooLarge", { name }));
                      });
                      send(note.id);
                    },
                  },
                })}
          />
        )}
        <p className={noteLine.line} data-part="kept-note" role="status">
          <span className={noteLine.value} dir="auto">
            {words}
          </span>
          <span className={noteLine.why}>
            {t(
              onItsWay
                ? "composer.noteOnItsWay"
                : waits
                  ? "composer.noteWaits"
                  : "composer.noteKept",
            )}
          </span>
          {!free || waits ? null : (
            <button
              type="button"
              className={noteLine.act}
              data-part="send-kept-note"
              onClick={() => {
                send(note.id);
              }}
            >
              {t("composer.noteAgain")}
            </button>
          )}
          <button
            type="button"
            className={noteLine.act}
            data-part="copy-kept-note"
            aria-label={t("edit.copyValue", { value: words })}
            onClick={() => {
              navigator.clipboard.writeText(words).then(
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
          {send === undefined ? null : (
            <button
              type="button"
              className={noteLine.act}
              data-part="discard-kept-note"
              onClick={() => {
                letGo(space, { kind: "note", task, id: note.id });
                dropBytes(files.map((file) => file.id));
              }}
            >
              {t("edit.discard")}
            </button>
          )}
        </p>
      </div>
    );
  });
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
  const shown = shownFiles(text, files.map(barFile));
  return (
    <>
      <KeptNotes task={task.id} />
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

/**
 * Sends `owner`'s kept note `id` once its files are uploaded, from this tab, whatever window shows
 * (sends.ts). Its answer lets it go; a refusal keeps it, with what the person can do.
 * `answers` is how many questions of an agent a note answers now: the person hears it when that is
 * more than one.
 */
function useSendNote(owner: string, answers: () => number): (id: string) => void {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  const space = live.spaceId ?? "";
  const post = (id: string, answered: number): Promise<"again" | undefined> => {
    const notes = readNotes(space, owner);
    const note = notes.find((kept) => kept.id === id);
    if (note === undefined) return Promise.resolve(undefined);
    // The same words with the same uploads as a note that went once (its answer lost, or sent from
    // another tab) are that note: it goes again under its ID, so the service saves them once.
    const twin = notes.find((kept) => kept.id !== id && kept.went === true && sameNote(kept, note));
    if (twin !== undefined) {
      letGo(space, { kind: "note", task: owner, id });
      dropBytes((note.files ?? []).map((file) => file.id));
      return Promise.resolve().then(() => {
        sendKept(twin.id, answered);
        return undefined;
      });
    }
    if (note.went !== true) keepNote(space, owner, { ...note, went: true });
    const uploads = noteUploads(note) ?? [];
    // Sent through the store, so its echo in the feed reads as this tab's own.
    const posted = live.write(
      (requestOf) =>
        api.client.entry.add({
          task: owner,
          kind: "note",
          text: note.words,
          ...(uploads.length === 0 ? {} : { uploads }),
          request_id: requestOf,
        }),
      undefined,
      id,
    );
    edits.added(posted, "note", () => live.getState().tasks.get(owner));
    return posted.answer.then(
      () => {
        letGo(space, { kind: "note", task: owner, id });
        dropBytes((note.files ?? []).map((file) => file.id));
        if (answered > 1) say(t("composer.noteAnswers"));
        return undefined;
      },
      (error: unknown) => {
        const index = lostUpload(error);
        const lost = index === undefined ? undefined : note.files?.[index];
        if (lost !== undefined) {
          // The note waits for the file again, and goes once it is back: the person sees why.
          loseUpload(api, space, owner, lost.id);
          return "again";
        }
        if (live.failed(error)) return undefined;
        const readOnly = readOnlyReason(error);
        say(
          readOnly === undefined
            ? t("composer.noteFailed")
            : t("composer.noteReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }),
        );
        return undefined;
      },
    );
  };
  const sendKept = (id: string, answered: number) => {
    const note = readNotes(space, owner).find((kept) => kept.id === id);
    if (note === undefined) return;
    send(
      { space, owner, key: id, files: (note.files ?? []).map((file) => file.id) },
      () => post(id, answered),
      // The note's own line says which file waits, and what to do.
      () => undefined,
    );
  };
  // The note answers every question that waits: the person hears it when it was more than one.
  return (id) => {
    sendKept(id, answers());
  };
}

/** What a press of Run took from the field: its text then, and its files by ID, in their order. */
interface Press {
  readonly draft: string;
  readonly files: readonly string[];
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
  /** What a press takes from the field now. */
  readonly press: () => Press;
  /**
   * A run took `press`: its text leaves the field while it is still that text with the same files
   * in its chips, and its files go; whatever came since stays.
   */
  readonly sent: (press: Press) => void;
  /**
   * Note: the words and files leave the field at once as a note on its way, or the empty field
   * comes into focus.
   */
  readonly addNote: () => void;
  /** Sends a kept note again, once its files are uploaded. */
  readonly sendNote: (id: string) => void;
}

/** The field of `owner`'s composer and the notes it sends. */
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
  const bar = useBar(api, space, owner, (name) => {
    say(t("attached.tooLarge", { name }));
  });
  const sendNote = useSendNote(owner, answers);

  const write = (next: string) => {
    now.current = next;
    setText(next);
    keepDraft(space, owner, next);
  };

  // Another tab of this composer changed the draft: this one follows unless the person types here.
  useEffect(
    () =>
      onDraft(space, owner, (next) => {
        if (field.current?.focused() !== true) setText(next);
      }),
    [space, owner],
  );

  const press = (): Press => {
    const draft = now.current;
    return { draft, files: shownFiles(draft, readDraftFiles(space, owner)).map((file) => file.id) };
  };

  const addNote = () => {
    const draft = now.current;
    const files = shownFiles(draft, readDraftFiles(space, owner));
    const words = wordsOf(draft);
    if (words === "" && files.length === 0) {
      field.current?.focus();
      return;
    }
    const note: NoteRequest = {
      words: outgoingOf(words, files).words,
      id: requestId(),
      ...(files.length === 0 ? {} : { files }),
    };
    // The note leaves the field only once it is kept where a reload finds it: what the person
    // types next is the next draft.
    if (!keepNote(space, owner, note)) {
      say(t("composer.noteTooLong"));
      return;
    }
    write("");
    bar.moved(files.map((file) => file.id));
    sendNote(note.id);
  };

  const shown = shownFiles(text, bar.files);
  const empty = wordsOf(text) === "" && shown.length === 0;

  return {
    space,
    owner,
    field,
    latest: () => now.current,
    text,
    setText,
    write,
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
    press,
    sent: (went) => {
      letGo(space, { kind: "draft", task: owner, text: went.draft, files: went.files });
      dropBytes(went.files);
      if (now.current === went.draft && readDraft(space, owner) === "") setText("");
    },
    addNote,
    sendNote,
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
      <KeptNotes task={f.owner} send={f.sendNote} />
      <PromptField
        ref={f.field}
        value={f.text}
        onChange={f.write}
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
            <BarFiles actions={f.bar} files={f.shown} onRemove={f.removeFile} />
          )
        }
        tools={
          <Toolbar className={styles.tools} aria-label={t("strip.label")} data-part="strip">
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
  return (
    <button
      type="button"
      className={styles.round}
      data-part="note"
      aria-label={t("composer.note")}
      aria-disabled={f.empty}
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
  const { api } = useContext(Session);
  const { runs, choice, choose } = chooser;

  // A request starts here, or a run's comes back: it follows what the person had written, which
  // stays.
  useEffect(
    () =>
      onAsk((ask) => {
        if (ask.space !== space || ask.task !== task.id) return;
        const stub = "field" in ask ? t(STUBS[ask.field]) : ask.words;
        const before = f.latest();
        // A second press puts nothing more: the words already end the field.
        const joined =
          before.trim() === ""
            ? stub
            : before.trimEnd().endsWith(stub.trimEnd())
              ? before
              : `${before.trimEnd()}\n${stub}`;
        // A field already full keeps what the person wrote.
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

  const going = useGoing(space, task.id).find((entry) => entry.key === RUN);
  /** The file a run waits for, while one uploads. */
  const waitsFor =
    going === undefined || going.sent
      ? undefined
      : going.files
          .map((id) => f.bar.files.find((file) => file.id === id))
          .find((file) => file?.state === "uploading");

  /**
   * Run with the chosen agent and model, with the words and files of the press, once its files
   * are uploaded: one at a time from here. They stay in the field until the run is queued.
   */
  const run = (choice: RunChoice) => {
    if (going !== undefined) return;
    const press = f.press();
    const go = (ready: readonly BarFile[]): Promise<"again" | undefined> => {
      const { words, uploads } = outgoingOf(wordsOf(press.draft), ready);
      let again = false;
      return actions
        .run(task, choice, words === "" ? undefined : words, {
          uploads,
          // The run waits for the file again, and starts once it is back.
          lost: (index) => {
            const id = press.files[index];
            if (id === undefined) return;
            loseUpload(api, space, task.id, id);
            again = true;
          },
        })
        .then((queued) => {
          if (again) return "again";
          // The service holds the words and the files in the run: they went somewhere.
          if (queued !== undefined) f.sent(press);
          return undefined;
        });
    };
    send({ space, owner: task.id, key: RUN, files: press.files }, go, (file) => {
      if (file !== undefined) say(t("attached.waits", { name: file.name }));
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
          {waitsFor === undefined ? null : (
            <span className={styles.limit} data-part="waits-for" role="status">
              {t("composer.runWaitsFor", { name: waitsFor.name })}
            </span>
          )}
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
              aria-disabled={going !== undefined || finished}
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

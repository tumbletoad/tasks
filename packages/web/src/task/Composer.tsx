// The composer: what the person types about a task, and the one strip under it where that text
// goes. Note saves it as a note on the task. Open saves it on the task as the request of the agent
// it starts, which never goes on a command line or in a link (without text it opens as the tile
// does). Copy puts the brief on the clipboard with the text, Shift+Copy the context pack. Each
// clears the field once its text has gone somewhere: the note or the request is on the task, the
// brief is on the clipboard. Text typed meanwhile stays. Until then the draft is kept
// (unsent.ts), so a reload brings it back. A note is kept from the moment it is sent until the
// service holds it: one that is not on its way from here and is not what the field shows waits
// above the field, with Send again, Copy and Discard. Near its limit the strip says how much more
// fits.
//
// Open and Run each are one button with a menu beside it of every agent that can do it, grouped by
// app. Open names its agent on its face; Run says "Run" and names its agent in its name and tip, so
// it reads at every width. Each is the agent the task last used for it, else the one the space last
// used here, else the first in Settings' order. One picked in the menu does it, and once the
// service took it, it is the button's.
// Run starts an agent that works on the task in the background, without a window, with the text
// as its request (without text it works on the task). Its words clear once the service queued the
// run, which holds them; a refusal keeps them. A finished task runs nothing: Reopen stands where
// Run would, on Run's key, until the task is open again.
//
// Enter saves a note, Ctrl+Enter opens with Open's agent and Ctrl+Shift+Enter runs with Run's
// (keymap.ts): never while an input method composes.
//
// A routine's composer (NoteComposer) is the same field with Note alone: no agent works on a
// routine from its card.
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import {
  Button,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  SubmenuTrigger,
  Toolbar,
} from "react-aria-components";
import { requestId } from "../api.ts";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { useMachine } from "../app/machine.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { actionOf, ariaKeys, isMac, keysOf, type ActionId } from "../keys/keymap.ts";
import { useKeyLabel } from "../keys/labels.ts";
import type { AskField, RowActions } from "../row/actions.ts";
import { ChevronIcon as ChevronDownIcon } from "../app/Icons.tsx";
import { CopyIcon, RunIcon } from "../row/icons.tsx";
import { sayMsg } from "../row/say.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { runners } from "./runs.ts";
import {
  agentFor,
  byApp,
  modelName,
  openers,
  runFor,
  tileState,
  type BusyOf,
  type Cannot,
  type RunChoice,
} from "../row/launch.ts";
import { questionsWaiting, type TaskRow } from "@ttasks/client/store";
import { typingIn } from "../kept.ts";
import {
  DRAFT_MAX,
  keepDraft,
  keepNote,
  letGo,
  onDraft,
  readDraft,
  readNotes,
  useNotes,
  wordsOf,
  type NoteRequest,
} from "../unsent.ts";
import { onAsk, onSaved } from "./composer.ts";
import { useServes } from "../store/hooks.ts";
import { openAsked, useUnansweredOpens } from "../views/unanswered.ts";
import keptCss from "../edit/Unsaved.module.css";
import css from "./Task.module.css";
import { surfaceMotion } from "../theme/motion.ts";

const styles = classes(css, [
  "input",
  "strip",
  "button",
  "glyph",
  "hint",
  "label",
  "short",
  "gap",
  "split",
  "others",
  "agents",
  "agent",
  "why",
  "more",
  "wide",
  "limit",
]);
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

export interface ComposerProps {
  readonly task: TaskRow;
  /** What busies each agent app with the task on this machine. */
  readonly busy: BusyOf | undefined;
  readonly instances: readonly Instance[];
  /** The instances the space last opened a task in and ran one with here. */
  readonly last: LastUsed;
  /** Why an instance refused its last Open here, by key. */
  readonly cannot: Cannot;
  readonly actions: RowActions;
}

/** The submenu item that runs on the app's own model: no model ID holds white space. */
const APP_DEFAULT = " app-default";

/**
 * The menu beside Open or Run: every agent that can do it, grouped by app in Settings' order, the
 * button's own checked. A pick does it with that agent; one that is held says why and is off, and
 * one that refused its last try says why and tries again, where the answer offers Start or Pair.
 * Run's (`models`) lists under an agent whose app listed its models the app's default and each of
 * them, the button's own checked: a pick runs that agent on it.
 */
/** The width the models' menu takes beside the agents' (`.agents`' least), with a gutter. */
const SUBMENU_ROOM_PX = 236;

export function AgentMenu({
  part,
  main = false,
  label,
  list,
  current,
  models,
  name,
  held,
  refused,
  pick,
}: {
  readonly part: "open-other" | "run-other";
  /** It is the strip's main action's, drawn as that action is. */
  readonly main?: boolean;
  readonly label: string;
  readonly list: readonly Instance[];
  readonly current: Instance;
  /** Run's: the models are offered, and `current` runs on `model`, or the app's default. */
  readonly models?: { readonly model?: string | undefined };
  /** What the item says it does: "Open in Codex · work". */
  readonly name: (instance: Instance) => string;
  /** Why an agent cannot do it now; none: every one can. */
  readonly held?: (instance: Instance) => string | undefined;
  /** Why an agent refused its last try here; it can be picked again. */
  readonly refused?: (instance: Instance) => string | undefined;
  readonly pick: (instance: Instance, model?: string) => void;
}) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  const offered = (instance: Instance) => (models === undefined ? [] : (instance.models ?? []));
  // The agents' menu ends where its button does: the models open beside it where the window has
  // room to its right, else above their agent (a phone).
  const beside = () =>
    window.innerWidth - (button.current?.getBoundingClientRect().right ?? 0) >= SUBMENU_ROOM_PX;
  if (list.length < 2 && !list.some((i) => offered(i).length > 0)) return null;
  return (
    <MenuTrigger>
      <Button
        ref={button}
        className={`${styles.button} ${styles.others}`}
        data-part={part}
        data-default={main ? "" : undefined}
        aria-label={label}
      >
        <ChevronDownIcon />
      </Button>
      <Popover ref={surfaceMotion} className={styles.agents} placement="bottom end" offset={4}>
        <Menu
          aria-label={label}
          selectionMode="single"
          selectedKeys={[current.key]}
          disabledKeys={list.filter((i) => held?.(i) !== undefined).map((i) => i.key)}
          onAction={(key) => {
            const instance = list.find((i) => i.key === key);
            if (instance !== undefined) pick(instance);
          }}
        >
          {byApp(list).map((group) => (
            <MenuSection key={group.app} id={group.app} aria-label={group.app}>
              {group.instances.map((instance) => {
                const why = held?.(instance) ?? refused?.(instance);
                const choices = offered(instance);
                const item = (
                  <MenuItem
                    key={instance.key}
                    id={instance.key}
                    className={styles.agent}
                    data-ring={instance.ring}
                    data-current={
                      choices.length > 0 && instance.key === current.key ? "" : undefined
                    }
                    textValue={name(instance)}
                  >
                    <span className={styles.glyph} aria-hidden="true">
                      {instance.glyph}
                    </span>
                    <span>{name(instance)}</span>
                    {why === undefined ? null : <span className={styles.why}>{why}</span>}
                    {choices.length === 0 ? null : (
                      <span className={styles.more} aria-hidden="true">
                        <ChevronDownIcon />
                      </span>
                    )}
                  </MenuItem>
                );
                if (choices.length === 0) return item;
                const chosen =
                  instance.key === current.key ? (models?.model ?? APP_DEFAULT) : undefined;
                const side = beside();
                return (
                  <SubmenuTrigger key={instance.key}>
                    {item}
                    <Popover
                      className={styles.agents}
                      placement={side ? "end top" : "top end"}
                      offset={side ? -4 : 4}
                    >
                      <Menu
                        aria-label={name(instance)}
                        selectionMode="single"
                        selectedKeys={chosen === undefined ? [] : [chosen]}
                        onAction={(key) => {
                          pick(instance, key === APP_DEFAULT ? undefined : String(key));
                        }}
                      >
                        <MenuItem id={APP_DEFAULT} className={styles.agent}>
                          {t("composer.appDefault")}
                        </MenuItem>
                        {choices.map((model) => (
                          <MenuItem
                            key={model.id}
                            id={model.id}
                            className={styles.agent}
                            textValue={model.name}
                          >
                            {model.name}
                          </MenuItem>
                        ))}
                      </Menu>
                    </Popover>
                  </SubmenuTrigger>
                );
              })}
            </MenuSection>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

/**
 * The task's notes not on their way from here whose words the field does not show: each with its
 * words and Copy, and on a live card Send again and Discard. A note waits here until the service
 * holds it or the person lets it go.
 */
function KeptNotes({
  task,
  shown,
  flying,
  send,
}: {
  readonly task: string;
  /** The words the field shows, and those of the note on its way from here. */
  readonly shown: readonly string[];
  /** The notes this card sent and has no answer for yet, by request ID. */
  readonly flying?: ReadonlySet<string>;
  /** Sends the note again, with its request ID; none on a card that writes nothing. */
  readonly send?: (note: NoteRequest) => void;
}) {
  const t = useT();
  const say = useToast();
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const notes = useNotes(space, task).filter((note) => !shown.includes(note.words));
  return notes.map((note) => (
    <p key={note.id} className={noteLine.line} data-part="kept-note" role="status">
      <span className={noteLine.value} dir="auto">
        {note.words}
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
        aria-label={t("edit.copyValue", { value: note.words })}
        onClick={() => {
          navigator.clipboard.writeText(note.words).then(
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
  return (
    <>
      <KeptNotes task={task.id} shown={[wordsOf(text)]} />
      {text === "" ? null : (
        <textarea
          className={styles.input}
          data-part="composer"
          aria-label={t("composer.label")}
          readOnly
          rows={1}
          dir="auto"
          value={text}
        />
      )}
      <p className={styles.strip} data-part="strip-trash">
        {t("composer.inTrash")}
      </p>
    </>
  );
}

/** A composer's field: its words, kept in the browser until they went somewhere, and its note. */
interface Field {
  readonly space: string;
  /** The task or routine its notes go on. */
  readonly owner: string;
  readonly field: RefObject<HTMLTextAreaElement | null>;
  readonly text: string;
  readonly setText: (text: string) => void;
  /** The words the person typed: shown, and kept as the draft. */
  readonly write: (next: string) => void;
  /** The words the field holds, as they would go. */
  readonly words: string;
  /**
   * The words of `draft` went somewhere: the kept draft and the field clear, each only while it
   * is still that very draft, so whatever the person typed since stays, a space included (here, in
   * another tab, or in this composer opened again). A kept note of the same words goes only when a
   * note of them was `saved`: a Copy or an Open posts no note, so a note that was not saved stays
   * until its own answer or the person's Discard.
   */
  readonly sent: (draft: string, saved?: boolean) => void;
  /** Note: saves the field's words as a note, or brings the empty field into focus. */
  readonly addNote: () => void;
  /** Sends a kept note again, with the request ID it shows. */
  readonly again: (note: NoteRequest) => void;
  /** The words of the note on their way from this tab. */
  readonly onItsWay: string | undefined;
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
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => readDraft(space, owner));
  /** The text on screen, for answers that arrive later. */
  const now = useRef(text);
  now.current = text;
  /** The words of the note on their way from this tab, at once and for drawing. */
  const sending = useRef<string | undefined>(undefined);
  const [onItsWay, setOnItsWay] = useState<string | undefined>(undefined);
  const [flying, setFlying] = useState<ReadonlySet<string>>(new Set());

  const write = (next: string) => {
    setText(next);
    keepDraft(space, owner, next);
  };

  const sent = (draft: string, saved = false) => {
    letGo(space, { kind: "draft", task: owner, text: draft });
    if (now.current === draft) setText("");
    const words = wordsOf(draft);
    if (!saved || sending.current === words) return;
    for (const note of readNotes(space, owner)) {
      if (note.words === words) letGo(space, { kind: "note", task: owner, id: note.id });
    }
  };

  // An Open saved the words on the task, also one the person confirmed from a toast.
  useEffect(
    () =>
      onSaved((saved) => {
        if (saved.space === space && saved.task === owner) sent(saved.draft);
      }),
    // `sent` reads the field through a ref and the draft as it is kept: it never goes stale.
    [space, owner],
  );

  // Another tab of this composer changed the draft: this one follows unless the person types here.
  useEffect(
    () =>
      onDraft(space, owner, (next) => {
        if (!typingIn(field.current)) setText(next);
      }),
    [space, owner],
  );

  /**
   * Sends `words` as a note: kept until the service holds them, which then lets them go, and the
   * `draft` they came from.
   */
  const note = (words: string, known?: string, draft = words) => {
    if (sending.current === words) return;
    // The same words again (after a failure, a reload, or from another tab) are the same request:
    // the service saves them once. A kept note sent again goes with the ID it shows, also when
    // another tab has let its record go meanwhile.
    const id =
      known ?? readNotes(space, owner).find((kept) => kept.words === words)?.id ?? requestId();
    if (flying.has(id)) return;
    keepNote(space, owner, { words, id });
    sending.current = words;
    setOnItsWay(words);
    setFlying((before) => new Set(before).add(id));
    const done = () => {
      setFlying((before) => {
        const next = new Set(before);
        next.delete(id);
        return next;
      });
      if (sending.current !== words) return;
      sending.current = undefined;
      setOnItsWay(undefined);
    };
    // The note answers every question that waits: the person hears it when it was more than one.
    const answered = answers();
    // Sent through the store, so its echo in the feed reads as this tab's own.
    const posted = live.write(
      (request) =>
        api.client.entry.add({ task: owner, kind: "note", text: words, request_id: request }),
      undefined,
      id,
    );
    posted.answer.then(
      () => {
        done();
        letGo(space, { kind: "note", task: owner, id });
        sent(draft, true);
        if (answered > 1) say(t("composer.noteAnswers"));
      },
      (error: unknown) => {
        done();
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

  const words = wordsOf(text);
  return {
    space,
    owner,
    field,
    text,
    setText,
    write,
    words,
    sent,
    addNote: () => {
      if (words === "") field.current?.focus();
      else note(words, undefined, text);
    },
    again: (kept) => {
      note(kept.words, kept.id);
    },
    onItsWay,
    flying,
  };
}

/**
 * The field, with the notes kept above it that it does not show. Enter saves a note; `onKey` has
 * the composer's other keys.
 */
function FieldBox({
  f,
  placeholder,
  onKey,
}: {
  readonly f: Field;
  readonly placeholder: MessageId;
  readonly onKey?: (action: ActionId, event: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const t = useT();
  const { singleKeys } = useMachine();
  return (
    <>
      <KeptNotes
        task={f.owner}
        shown={f.onItsWay === undefined ? [f.words] : [f.words, f.onItsWay]}
        flying={f.flying}
        send={f.again}
      />
      <textarea
        ref={f.field}
        className={styles.input}
        data-part="composer"
        aria-label={t("composer.label")}
        placeholder={t(placeholder)}
        rows={1}
        maxLength={DRAFT_MAX}
        dir="auto"
        value={f.text}
        onChange={(event) => {
          f.write(event.target.value);
        }}
        onKeyDown={(event) => {
          const action = actionOf(event.nativeEvent, "composer", singleKeys);
          if (action === "note") {
            event.preventDefault();
            f.addNote();
          } else if (action !== undefined) onKey?.(action, event);
        }}
      />
    </>
  );
}

/** Note, with its key, and how much more fits once the field is near its limit. */
function NoteButton({ f, tip }: { readonly f: Field; readonly tip: MessageId }) {
  const t = useT();
  const { singleKeys } = useMachine();
  const mac = useMemo(isMac, []);
  const keyLabel = useKeyLabel();
  const noteKeys = keysOf("note", singleKeys);
  return (
    <button
      type="button"
      className={styles.button}
      data-part="note"
      aria-disabled={f.words === ""}
      aria-keyshortcuts={ariaKeys(noteKeys, mac)}
      aria-description={t(f.words === "" ? "composer.noteEmpty" : tip)}
      data-tip={t(f.words === "" ? "composer.noteEmpty" : tip)}
      onClick={f.addNote}
    >
      {t("composer.note")}
      {noteKeys[0] === undefined ? null : (
        <kbd className={styles.hint} aria-hidden="true">
          {keyLabel(noteKeys[0])}
        </kbd>
      )}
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
  const t = useT();
  const f = useField(owner, () => 0);
  return (
    <>
      <FieldBox f={f} placeholder="routine.notePlaceholder" />
      <Toolbar className={styles.strip} aria-label={t("strip.label")} data-part="strip">
        <NoteButton f={f} tip="routine.noteTip" />
        <Left text={f.text} />
      </Toolbar>
    </>
  );
}

export function Composer({ task, busy, instances, last, cannot, actions }: ComposerProps) {
  const t = useT();
  const say = useToast();
  const edits = useEdits();
  const { singleKeys } = useMachine();
  const mac = useMemo(isMac, []);
  const keyLabel = useKeyLabel();
  const f = useField(task.id, () => questionsWaiting(task));
  const { space, field, text, setText, words, sent } = f;
  /** The instances whose Open is on its way from here. */
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());
  /** A Run on its way from here: the words it carries, until the service answered. */
  const starting = useRef<string | undefined>(undefined);
  const [runningFrom, setRunningFrom] = useState(false);

  // A request starts here: its stub follows what the person had written, which stays.
  useEffect(
    () =>
      onAsk((ask) => {
        if (ask.space !== space || ask.task !== task.id) return;
        const stub = t(STUBS[ask.field]);
        const before = field.current?.value ?? "";
        const joined = before.trim() === "" ? stub : `${before.trimEnd()}\n${stub}`;
        // A field already full keeps what the person wrote: the stub is only a start.
        const next = joined.length > DRAFT_MAX ? before : joined;
        // The stub is drawn before focus goes to its end, within the click: a key pressed right
        // after lands in the field, and nothing moves focus later.
        flushSync(() => {
          setText(next);
        });
        keepDraft(space, task.id, next);
        const element = field.current;
        if (element === null) return;
        element.focus();
        element.setSelectionRange(element.value.length, element.value.length);
        // Focus alone leaves a field behind the sticky top bar where it is: the field's scroll
        // margin brings it out from under the bar.
        element.scrollIntoView({ block: "nearest" });
      }),
    [space, task.id, t],
  );

  const unanswered = useUnansweredOpens(space, task.id);
  /**
   * An Open of these words in `instance` that got no answer, here, before a reload or in another
   * tab: whether it asked for a second session. Undefined when there is none.
   */
  const retried = (instance: Instance): boolean | undefined => {
    const asked = unanswered(instance.key);
    const text = words === "" ? undefined : words;
    if (asked === openAsked(false, text)) return false;
    if (asked === openAsked(true, text)) return true;
    return undefined;
  };

  /**
   * Whether `instance`'s Open asks for a second session: as the unanswered Open of these words did,
   * which pressing again repeats, else when the button says "Open another".
   */
  const another = (instance: Instance): boolean =>
    retried(instance) ?? tileState(busy, instance.key) === "running";

  const open = (instance: Instance) => {
    if (opening.has(instance.key)) return;
    setOpening((known) => new Set(known).add(instance.key));
    const request = words;
    // The open action says when the words are on the task (savedWords): the field clears then.
    const carried = {
      ...(request === "" ? {} : { text: request, draft: text }),
      another: another(instance),
    };
    void actions.open(task, instance, carried).then(() => {
      setOpening((known) => {
        const next = new Set(known);
        next.delete(instance.key);
        return next;
      });
    });
  };

  /** Run with the chosen agent and model: one at a time from here. */
  const run = (choice: RunChoice) => {
    if (starting.current !== undefined) return;
    const request = words;
    const draft = text;
    starting.current = request;
    setRunningFrom(true);
    void actions.run(task, choice, request === "" ? undefined : request).then((queued) => {
      starting.current = undefined;
      setRunningFrom(false);
      // The service holds the words in the run: they went somewhere.
      if (queued !== undefined && request !== "") sent(draft);
    });
  };

  const copy = (event: MouseEvent<HTMLButtonElement>) => {
    const request = words;
    const draft = text;
    void actions.copy(task, event.shiftKey, request === "" ? undefined : request).then((ok) => {
      if (ok && request !== "") sent(draft);
    });
  };

  /**
   * Why an instance does not open now, as its tip says it; undefined when it opens. Only an Open on
   * its way holds it: a click then would return that very launch. A running session does not: the
   * button says it opens another. Nor does a launch on its way when an Open of these words got no
   * answer: pressing again is that Open, which the page asked the person to do.
   */
  const held = (instance: Instance): string | undefined =>
    opening.has(instance.key) ||
    (retried(instance) === undefined && tileState(busy, instance.key) === "opening")
      ? t("composer.opening", { label: instance.label })
      : undefined;

  const openKeys = keysOf("open-first", singleKeys);
  const runKeys = keysOf("run-first", singleKeys);
  // Copy is Open's too: a space that cannot open tasks yet offers neither.
  const launches = useServes("launch/busy");
  const opens = openers(instances);
  const first = agentFor(opens, "open", task, last);
  const runs = runners(instances);
  const choice = runFor(runs, task, last);
  const finished = task.lifecycle !== "active";
  /** Run's key on a finished task: Reopen, the step before any run. */
  const runOrReopen = (chosen: RunChoice) => {
    if (finished) edits.reopen(task);
    else run(chosen);
  };
  /** Why `instance` refused its last Open here, as its button and its menu item say it. */
  const refusedWhy = (instance: Instance): string | undefined => {
    const why = cannot.get(instance.key);
    return why === undefined ? undefined : t("composer.refused", { why });
  };
  /** What Open does with `instance`, as its button and its menu item say it. */
  const openName = (instance: Instance) =>
    t(another(instance) ? "composer.openAnother" : "row.openIn", { label: instance.label });
  const openTip = (instance: Instance) =>
    held(instance) ??
    refusedWhy(instance) ??
    t(
      another(instance)
        ? "composer.anotherTip"
        : words === ""
          ? "composer.openTip"
          : "composer.openWithTip",
      { label: instance.label },
    );
  /** The chosen agent, with its model when the choice names one: "Codex · Large". */
  const choiceLabel = ({ instance, model }: RunChoice) =>
    model === undefined
      ? instance.label
      : t("composer.withModel", { label: instance.label, model: modelName(instance, model) });
  // A task without a folder of its own runs in the space's work folder, as Open does.
  const runTip = (chosen: RunChoice) =>
    t(task.place === undefined ? "composer.runTipWorkFolder" : "composer.runTip", {
      agent: choiceLabel(chosen),
      label: chosen.instance.label,
      words: words === "" ? "task" : "words",
    });

  return (
    <>
      <FieldBox
        f={f}
        placeholder="composer.placeholder"
        onKey={(action, event) => {
          if (action === "open-first") {
            event.preventDefault();
            // A held key repeats: one press is one Open.
            if (event.repeat) return;
            if (first === undefined) say(t("composer.noAgent"));
            else {
              const why = held(first);
              if (why === undefined) open(first);
              else say(why);
            }
          } else if (action === "run-first") {
            event.preventDefault();
            // A held key repeats: one press is one run.
            if (event.repeat) return;
            if (choice === undefined) say(t("composer.noRunner"));
            else runOrReopen(choice);
          }
        }}
      />
      <Toolbar className={styles.strip} aria-label={t("strip.label")} data-part="strip">
        <NoteButton f={f} tip="composer.noteTip" />

        {first === undefined ? null : (
          <span className={styles.split}>
            <button
              type="button"
              className={styles.button}
              data-part="open"
              data-default=""
              data-state={tileState(busy, first.key)}
              data-ring={first.ring}
              data-instance={first.key}
              aria-disabled={held(first) !== undefined}
              aria-label={openName(first)}
              aria-keyshortcuts={ariaKeys(openKeys, mac)}
              aria-description={openTip(first)}
              data-tip={openTip(first)}
              onClick={(event) => {
                // A double click is one Open, even when the first one's answer came in between.
                if (event.detail > 1) return;
                if (held(first) === undefined) open(first);
              }}
              onKeyDown={(event) => {
                // A held Enter repeats the button's click: one press is one Open.
                if (event.key === "Enter" && event.repeat) event.preventDefault();
              }}
            >
              <span className={styles.glyph} aria-hidden="true">
                {first.glyph}
              </span>
              {/* Both labels hold the button's width: reading that a session runs never moves
                  the buttons after it under a press. */}
              <span className={styles.label}>
                <span data-off={another(first) || undefined}>
                  {t("row.openIn", { label: first.label })}
                </span>
                <span data-off={!another(first) || undefined}>
                  {t("composer.openAnother", { label: first.label })}
                </span>
                {/* Narrow, the agent's name alone: which one gets the request. */}
                <span className={styles.short}>{first.label}</span>
              </span>
              {openKeys[0] === undefined ? null : (
                <kbd className={styles.hint} aria-hidden="true">
                  {keyLabel(openKeys[0])}
                </kbd>
              )}
            </button>
            <AgentMenu
              part="open-other"
              main
              label={t("composer.openOther")}
              list={opens}
              current={first}
              name={openName}
              held={held}
              refused={refusedWhy}
              pick={open}
            />
          </span>
        )}
        {choice === undefined ? null : finished ? (
          <button
            type="button"
            className={styles.button}
            data-part="reopen-run"
            aria-keyshortcuts={ariaKeys(runKeys, mac)}
            aria-description={t("composer.reopenTip")}
            data-tip={t("composer.reopenTip")}
            onClick={(event) => {
              // A double click is one Reopen.
              if (event.detail > 1) return;
              edits.reopen(task);
            }}
          >
            {t("fact.reopen")}
            {runKeys[0] === undefined ? null : (
              <kbd className={styles.hint} aria-hidden="true">
                {keyLabel(runKeys[0])}
              </kbd>
            )}
          </button>
        ) : (
          <span className={styles.split}>
            <button
              type="button"
              className={styles.button}
              data-part="run"
              data-ring={choice.instance.ring}
              aria-label={t("composer.run", { label: choiceLabel(choice) })}
              aria-disabled={runningFrom}
              aria-keyshortcuts={ariaKeys(runKeys, mac)}
              aria-description={runTip(choice)}
              data-tip={runTip(choice)}
              onClick={(event) => {
                // A double click is one Run, even when the first one's answer came in between.
                if (event.detail > 1) return;
                run(choice);
              }}
              onKeyDown={(event) => {
                // A held Enter repeats the button's click: one press is one Run.
                if (event.key === "Enter" && event.repeat) event.preventDefault();
              }}
            >
              <RunIcon />
              {/* "Run" alone, readable at every width: its agent is in its name, its tip and the
                  menu beside it, as Open's is on Open. */}
              <span className={styles.wide} aria-hidden="true">
                {t("composer.runShort")}
              </span>
            </button>
            <AgentMenu
              part="run-other"
              label={t("composer.runOther")}
              list={runs}
              current={choice.instance}
              models={{ model: choice.model }}
              name={(instance) => t("composer.run", { label: instance.label })}
              pick={(instance, model) => {
                run({ instance, ...(model === undefined ? {} : { model }) });
              }}
            />
          </span>
        )}
        <Left text={text} />
        <span className={styles.gap} aria-hidden="true" />
        {launches ? (
          <button
            type="button"
            className={styles.button}
            data-part="copy"
            aria-label={t("row.copyFor", { title: task.title })}
            aria-description={t(words === "" ? "row.copyTip" : "composer.copyTip")}
            data-tip={t(words === "" ? "row.copyTip" : "composer.copyTip")}
            onClick={copy}
          >
            <CopyIcon />
            <span className={styles.wide}>{t("row.copy")}</span>
          </button>
        ) : null}
      </Toolbar>
    </>
  );
}

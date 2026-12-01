// The person's correction of a text in place: a task's summary, its context, the words of any
// note or log entry, whoever wrote them, and the library's pages and texts. A pen opens the whole text as an editable box where it
// stands; a text the card holds only in part has no box to save from. Enter saves the words as
// typed (Shift+Enter is a new line), Escape lets go of a one-line text and keeps a longer one's
// words as its draft for the pen to open again, and leaving the box saves, as the title's editor
// does; in a page's body, which is written in paragraphs, Enter is a new line and
// Ctrl+Enter saves. A box of Markdown has a Preview beside it, where the pen stood, that shows the
// words as they will read. A box whose words the person did not change writes nothing. What is
// typed is kept in this browser (unsent.ts) until the service holds it: after a reload the box
// opens again with it. A save that gets no answer leaves the box open on the words, kept, with "Not
// saved · Try again" under it. The save is made from where the page was when the box opened, so a
// change someone made meanwhile is a refusal, never overwritten: the box closes on the text as it is
// now, and the person's words wait under it as not saved, with Copy and Discard.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { NotSent, Unanswered } from "../edit/calls.ts";
import unsaved from "../edit/Unsaved.module.css";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { EyeIcon, PencilIcon } from "../row/icons.tsx";
import {
  keepRefusedText,
  keepTextDraft,
  letGo,
  onUnsent,
  pageLeaving,
  readTextDraft,
  useRefusedTexts,
  type TextDraft,
  type TextPart,
} from "../unsent.ts";
import css from "./TextEditor.module.css";

const styles = classes(css, ["pen", "add", "kept", "box", "row", "field", "preview"]);
const line = classes(unsaved, ["line", "why", "act", "value"]);

/**
 * The pen or Add that opened the box last, by what tells it from the others: a box closed by a key
 * gives the focus back to it, drawn again where the box stood, and not to the window's first link.
 * One box is open at a time, so the one press that opened it is all there is to hold.
 */
let opener: { readonly label: string } | { readonly part: string } | undefined;

/** A log entry's own limit, the writer's: shorter than a note's or a context's. */
export const LOG_MAX = 16_384;

/** The text whose closed box may hold words the person typed and kept, for its pen to say so. */
export interface KeptOf {
  readonly space: string;
  readonly owner: string;
  readonly part: TextPart;
}

/** Whether words typed for the text wait as its draft while its box is closed. */
function useDraftKept(of: KeptOf | undefined): boolean {
  return useSyncExternalStore(
    onUnsent,
    () => of !== undefined && readTextDraft(of.space, of.owner, of.part) !== undefined,
  );
}

/**
 * The pen that opens a text for the person to correct: always in sight, named for what it edits.
 * With `why`, it opens nothing and its tip says why. With `kept`, it says when typed words wait.
 */
export function Pen({
  label,
  onPress,
  why,
  kept,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly why?: string | undefined;
  readonly kept?: KeptOf;
}) {
  const t = useT();
  const waits = useDraftKept(kept);
  return (
    <>
      <button
        type="button"
        className={styles.pen}
        data-part="pen"
        aria-label={label}
        aria-disabled={why === undefined ? undefined : true}
        {...(why === undefined ? {} : { "aria-description": why })}
        data-tip={why ?? t("text.edit")}
        onClick={(event) => {
          // The text around it asks an agent on a click: the pen only edits.
          event.stopPropagation();
          if (why !== undefined) return;
          opener = { label };
          onPress();
        }}
      >
        <PencilIcon />
      </button>
      {waits ? (
        <span className={styles.kept} data-part="draft-kept">
          {t("text.draftKept")}
        </span>
      ) : null}
    </>
  );
}

/** The pen with its words, quiet where the text would stand, for a text the task has none of. */
export function Add({
  label,
  part,
  onPress,
  kept,
}: {
  readonly label: string;
  readonly part: string;
  readonly onPress: () => void;
  readonly kept?: KeptOf;
}) {
  const t = useT();
  const waits = useDraftKept(kept);
  return (
    <button
      type="button"
      className={styles.add}
      data-part={part}
      {...(waits ? { "aria-description": t("text.draftKept") } : {})}
      onClick={(event) => {
        event.stopPropagation();
        opener = { part };
        onPress();
      }}
    >
      <PencilIcon />
      {label}
      {waits ? (
        <span className={styles.kept} data-part="draft-kept" aria-hidden="true">
          {t("text.draftKept")}
        </span>
      ) : null}
    </button>
  );
}

/**
 * Whether the person's editor of `part` is open. Once the text can be edited (its card is open),
 * words kept for it from before a reload open the editor with them, unless the text already shows
 * them: their save went through before the page went.
 */
export function useEditing(
  space: string,
  owner: string,
  part: TextPart,
  text: string,
  editable: boolean,
): readonly [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  const latest = useRef(text);
  latest.current = text;
  useLayoutEffect(() => {
    if (!editable) return;
    const kept = readTextDraft(space, owner, part);
    if (kept === undefined) return;
    if (kept.typed !== latest.current) setOpen(true);
    else letGo(space, { kind: "text", task: owner, part, text: kept.typed });
  }, [editable, space, owner, part]);
  return [open && editable, setOpen];
}

/**
 * The words to show of a text the person just saved: the saved ones until the text read next
 * differs from the one they were saved over, then the text as read.
 */
export function useSaved(text: string): readonly [string, (words: string | undefined) => void] {
  const [saved, setSaved] = useState<{ readonly over: string; readonly words: string }>();
  if (saved !== undefined && saved.over !== text) setSaved(undefined);
  const shown = saved !== undefined && saved.over === text ? saved.words : text;
  return [
    shown,
    (words) => {
      setSaved(words === undefined ? undefined : { over: text, words });
    },
  ];
}

/**
 * The person's words for `part` that the service refused, each on a line under the text: not
 * saved, with Copy and Discard. They are put in by opening the pen again on the text as it is now.
 */
export function NotSaved({
  space,
  owner,
  part,
}: {
  readonly space: string;
  readonly owner: string;
  readonly part: TextPart;
}) {
  const t = useT();
  const say = useToast();
  return useRefusedTexts(space, owner, part).map(({ tab, typed }) => (
    <span key={tab} className={line.line} data-part="not-saved" role="status">
      <span className={line.why}>{t("edit.notSaved")}</span>
      <span className={line.value} dir="auto" data-part="not-saved-value">
        {typed}
      </span>
      <button
        type="button"
        className={line.act}
        aria-label={t("edit.copyValue", { value: typed })}
        onClick={() => {
          navigator.clipboard.writeText(typed).then(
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
      <button
        type="button"
        className={line.act}
        data-part="discard-not-saved"
        onClick={() => {
          letGo(space, { kind: "text", task: owner, part, text: typed, tab, refused: true });
        }}
      >
        {t("edit.discard")}
      </button>
    </span>
  ));
}

export interface TextEditorProps {
  readonly space: string;
  readonly owner: string;
  readonly part: TextPart;
  /** The box's name for a screen reader. */
  readonly label: string;
  /** The whole text as the card shows it now. */
  readonly text: string;
  /** One line, as the summary is: Enter saves and no new line is typed. */
  readonly line?: boolean;
  /** Written in paragraphs, as a page's body: Enter is a new line, Ctrl+Enter saves. */
  readonly paragraphs?: boolean;
  /** An emptied box is sent: it takes the text away (the text for agents, a description). */
  readonly clears?: boolean;
  /** The words as the text shows them: the box offers a Preview of what is typed. */
  readonly preview?: ((typed: string) => ReactNode) | undefined;
  readonly max: number;
  /** Where the page is now: the base of a save made from here. */
  readonly base: string | undefined;
  /** Saves the words from `base`: resolves once the service holds them, rejects with its refusal. */
  readonly save: (words: string, base: string | undefined) => Promise<unknown>;
  /** The box closes: with the words saved, or with none. */
  readonly onDone: (saved: string | undefined) => void;
}

export function TextEditor({
  space,
  owner,
  part,
  label,
  text,
  line: single = false,
  paragraphs = false,
  clears = false,
  preview,
  max,
  base,
  save,
  onDone,
}: TextEditorProps) {
  const t = useT();
  const say = useToast();
  const field = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** The Preview in sight: what was typed, in the height the box had. */
  const [shown, setShown] = useState<{ readonly typed: string; readonly height: number }>();
  /** Back from the Preview: the words take the focus again once they are in sight. */
  const back = useRef(false);
  useLayoutEffect(() => {
    if (shown !== undefined || !back.current) return;
    back.current = false;
    field.current?.focus({ preventScroll: true });
  }, [shown]);
  // Taken once, as the box opens: the words it began from and the base of their save, also when a
  // reload brought back what was typed.
  const [opened] = useState(
    (): TextDraft =>
      readTextDraft(space, owner, part) ?? {
        typed: text,
        before: text,
        ...(base === undefined ? {} : { base }),
      },
  );
  const [from] = useState(() => opener);
  /**
   * Closes the box. When the focus was in it, as after a key, it goes back to the pen or Add that
   * opened it once that is drawn again; a click elsewhere keeps the focus where it went.
   */
  const close = (saved: string | undefined) => {
    const inBox = box.current?.contains(document.activeElement) ?? false;
    const scope: ParentNode = box.current?.closest('[role="dialog"]') ?? document;
    onDone(saved);
    if (!inBox || from === undefined) return;
    requestAnimationFrame(() => {
      const target =
        "label" in from
          ? scope.querySelector(`[aria-label="${CSS.escape(from.label)}"]`)
          : scope.querySelector(`[data-part="${CSS.escape(from.part)}"]`);
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    });
  };
  /** A save on its way: the box takes no other. */
  const sending = useRef(false);
  const [saving, setSaving] = useState(false);
  /** The last save got no answer: the words wait in the box for Try again. */
  const [unanswered, setUnanswered] = useState(false);
  const fit = () => {
    const area = field.current;
    if (single || area === null || shown !== undefined) return;
    area.style.height = "auto";
    area.style.height = `${String(area.scrollHeight + 2)}px`;
  };
  useLayoutEffect(fit);
  useEffect(() => {
    const area = field.current;
    area?.focus({ preventScroll: true });
    area?.setSelectionRange(area.value.length, area.value.length);
  }, []);
  const draft = (typed: string): TextDraft => ({
    typed,
    before: opened.before,
    ...(opened.base === undefined ? {} : { base: opened.base }),
  });
  const keep = (typed: string) => {
    keepTextDraft(space, owner, part, typed === opened.before ? undefined : draft(typed));
  };
  const release = () => {
    const kept = readTextDraft(space, owner, part);
    if (kept !== undefined) letGo(space, { kind: "text", task: owner, part, text: kept.typed });
  };
  const finish = (send: boolean) => {
    if (sending.current) return;
    const typed = field.current?.value ?? "";
    // Spaces alone are no text: an emptied box takes the text away, or writes nothing on none.
    const words = typed.trim() === "" ? "" : typed;
    // Nothing the person changed, or nothing at all, is never sent: an emptied text is taken back
    // with its own control, and a box opened over words that changed since writes nothing.
    if (!send || words === opened.before || (words === "" && !clears)) {
      // Escape in a text of more lines than one keeps what was typed as its draft, as Back does:
      // the pen opens the box on it again. In a one-line text Escape lets go, as in the title.
      if (send || single) release();
      close(undefined);
      return;
    }
    sending.current = true;
    setSaving(true);
    setUnanswered(false);
    save(words, opened.base).then(
      () => {
        letGo(space, { kind: "text", task: owner, part, text: typed });
        close(words);
      },
      (error: unknown) => {
        if (error instanceof Unanswered || error instanceof NotSent) {
          sending.current = false;
          setSaving(false);
          setUnanswered(true);
          return;
        }
        // Refused: never sent again from here. The words wait under the text as not saved.
        keepRefusedText(space, owner, part, draft(typed));
        release();
        say(refusalText(error, t("text.notSaved")));
        close(undefined);
      },
    );
  };
  const props = {
    ref: field,
    className: styles.field,
    "data-part": "text-edit",
    "aria-label": label,
    "aria-busy": saving,
    readOnly: saving,
    defaultValue: opened.typed,
    maxLength: max,
    dir: "auto",
    onInput: (event: { currentTarget: { value: string } }) => {
      keep(event.currentTarget.value);
      fit();
    },
  };
  // The keys and the leaving are the box's, so they hold while the Preview has the focus.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const saves = paragraphs
      ? event.ctrlKey || event.metaKey
      : !event.shiftKey && event.target === field.current;
    if (event.key === "Enter" && saves) {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      // Escape leaves the box only: the list must not collapse the card.
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  };
  const onBlur = (event: { relatedTarget: EventTarget | null }) => {
    // Focus moving to the Preview, into its words or back stays in the box.
    if (event.relatedTarget instanceof Node && box.current?.contains(event.relatedTarget)) return;
    // The window lost focus or the page goes away: the box keeps what was typed for its return.
    if (!document.hasFocus() || pageLeaving()) return;
    finish(true);
  };
  const input = single ? (
    <input {...props} />
  ) : (
    <textarea {...props} rows={1} hidden={shown !== undefined} />
  );
  return (
    <div
      ref={box}
      className={styles.box}
      data-part="text-editor"
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      {preview === undefined ? (
        input
      ) : (
        <div className={styles.row}>
          {input}
          {shown === undefined ? null : (
            <div
              className={styles.preview}
              data-part="text-preview"
              // A click in the words, to select or copy them, keeps the focus in the box.
              tabIndex={-1}
              style={{ "--k-h": `${String(shown.height)}px` } as CSSProperties}
            >
              {preview(shown.typed)}
            </div>
          )}
          <button
            type="button"
            className={styles.pen}
            data-part="text-preview-toggle"
            aria-label={t("text.preview")}
            aria-pressed={shown !== undefined}
            data-tip={t("text.preview")}
            onClick={(event) => {
              const area = field.current;
              if (area === null) return;
              if (shown === undefined) {
                // The focus stays in the box, on the Preview, where Escape and Ctrl+Enter hold.
                event.currentTarget.focus();
                setShown({ typed: area.value, height: area.offsetHeight });
              } else {
                back.current = true;
                setShown(undefined);
              }
            }}
          >
            <EyeIcon />
          </button>
        </div>
      )}
      {unanswered ? (
        <span className={line.line} data-part="text-unanswered" role="status">
          <span className={line.why}>{t("edit.notSaved")}</span>
          <button
            type="button"
            className={line.act}
            onClick={() => {
              // The line goes while the save is on its way: the focus waits in the box.
              field.current?.focus({ preventScroll: true });
              finish(true);
            }}
          >
            {t("edit.tryAgain")}
          </button>
        </span>
      ) : null}
    </div>
  );
}

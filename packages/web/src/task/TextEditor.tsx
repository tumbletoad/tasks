// The person's correction of a text in place: a task's brief, its description, the words of any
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
// now, and the person's words wait under it as not saved, with Copy and Discard. A box that takes
// pictures (files/textPictures.tsx) saves once the pictures its words name are uploaded.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
  type RefObject,
  type ReactNode,
} from "react";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { NotSent, Unanswered } from "../edit/calls.ts";
import unsaved from "../edit/Unsaved.module.css";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { commandHeld } from "../keys/keymap.ts";
import { BarFiles } from "../files/BarFiles.tsx";
import { DraftPictures } from "../files/Files.tsx";
import { PickPictures, usePictureField, type PictureField } from "../files/textPictures.tsx";
import { EyeIcon, PencilIcon } from "../row/icons.tsx";
import {
  keepRefusedText,
  keepTextDraft,
  letGo,
  pageLeaving,
  readTextDraft,
  textHolder,
  useKeptTexts,
  type TextDraft,
  type TextPart,
} from "../unsent.ts";
import type { UploadedFile } from "../api.ts";
import css from "./TextEditor.module.css";

const styles = classes(css, ["pen", "add", "box", "row", "field", "preview"]);
const line = classes(unsaved, ["line", "why", "act", "value"]);
const NO_PICTURES = new Map<number, never>();

/** A log entry's own limit, the writer's: shorter than a note's or a description's. */
export const LOG_MAX = 16_384;

/** The frame in which the last box closed gives the focus back to its pen: one at a time. */
let returning = 0;

/**
 * The pen that opens a text for the person to correct: always in sight, named for what it edits.
 * With `why`, it opens nothing and its tip says why. `opens` is the field's own hold on it, which a
 * box closed by a key gives the focus back to.
 */
export function Pen({
  label,
  onPress,
  why,
  opens,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly why?: string | undefined;
  readonly opens?: Ref<HTMLButtonElement>;
}) {
  const t = useT();
  return (
    <button
      ref={opens}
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
        if (why === undefined) onPress();
      }}
    >
      <PencilIcon />
    </button>
  );
}

/** The pen with its words, quiet where the text would stand, for a text the task has none of. */
export function Add({
  label,
  part,
  onPress,
  opens,
}: {
  readonly label: string;
  readonly part: string;
  readonly onPress: () => void;
  readonly opens?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={opens}
      type="button"
      className={styles.add}
      data-part={part}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
    >
      <PencilIcon />
      {label}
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
 * The words to show of a text the person just saved: the saved ones until the text is read again,
 * then the text as read. `at` is where the feed was when the text was read: a read at another point
 * replaces the saved words even when it brings back the ones they were saved over, as after a save
 * and its Undo that both came before the next read.
 */
export function useSaved(
  text: string,
  at: string | undefined,
): readonly [string, (words: string | undefined) => void] {
  const [saved, setSaved] = useState<{
    readonly over: string;
    readonly at: string | undefined;
    readonly words: string;
  }>();
  const holds = saved !== undefined && saved.over === text && saved.at === at;
  if (saved !== undefined && !holds) setSaved(undefined);
  return [
    holds ? saved.words : text,
    (words) => {
      setSaved(words === undefined ? undefined : { over: text, at, words });
    },
  ];
}

/**
 * The person's words for `part` that wait outside an open box, each on a line under the text with
 * Copy and Discard: words the service refused ("Not saved"), and drafts ("Draft kept") that Escape
 * kept or that a tab closed since left. This tab's own draft shows only while its box is closed:
 * the pen opens the box on it. Refused words are put in by opening the pen on the text as it is now.
 */
export function KeptWords({
  space,
  owner,
  part,
  open,
}: {
  readonly space: string;
  readonly owner: string;
  readonly part: TextPart;
  /** The box of this text is open in this tab: it holds the tab's own draft. */
  readonly open: boolean;
}) {
  const t = useT();
  const say = useToast();
  return useKeptTexts(space, owner, part)
    .filter((kept) => !(open && kept.mine))
    .map(({ tab, typed, refused }) => (
      <span
        key={`${tab}.${String(refused)}`}
        className={line.line}
        data-part={refused ? "not-saved" : "draft-kept"}
        role="status"
      >
        <span className={line.why} data-kept={refused ? undefined : ""}>
          {t(refused ? "edit.notSaved" : "text.draftKept")}
        </span>
        <span
          className={line.value}
          dir="auto"
          data-part={refused ? "not-saved-value" : "draft-kept-value"}
        >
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
          data-part={refused ? "discard-not-saved" : "discard-draft"}
          onClick={() => {
            letGo(space, { kind: "text", task: owner, part, text: typed, tab, refused });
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
  /** One line, as the brief is: Enter saves and no new line is typed. */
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
  /** Pictures are pasted, dropped or picked into the words, which are Markdown (`preview`). */
  readonly pictures?: boolean;
  /**
   * Saves the words from `base`, with the pictures they name as `attachment:N`: resolves once the
   * service holds them, with its answer, and rejects with its refusal.
   */
  readonly save: (
    words: string,
    base: string | undefined,
    uploads: readonly UploadedFile[] | undefined,
  ) => Promise<unknown>;
  /** The box closes: with the words saved, or with none. */
  readonly onDone: (saved: string | undefined) => void;
  /** The field's pen or Add, drawn again once the box closes: a key that closed it focuses that. */
  readonly opener?: RefObject<HTMLButtonElement | null>;
}

export function TextEditor(props: TextEditorProps) {
  return props.pictures === true ? <PictureEditor {...props} /> : <Editor {...props} />;
}

type Field = HTMLTextAreaElement & HTMLInputElement;

/** A box that takes pictures: only such a box reaches for the uploads. */
function PictureEditor(props: TextEditorProps) {
  const field = useRef<Field>(null);
  const [typed, setTyped] = useState("");
  const pics = usePictureField(props.space, textHolder(props.owner, props.part), field, typed);
  return <Editor {...props} field={field} pics={pics} onTyped={setTyped} />;
}

function Editor({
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
  opener,
  field: given,
  pics,
  onTyped,
}: TextEditorProps & {
  readonly field?: RefObject<Field | null>;
  readonly pics?: PictureField;
  /** Hears the words as they are typed, from the words the box opens with. */
  readonly onTyped?: (typed: string) => void;
}) {
  const t = useT();
  const say = useToast();
  const own = useRef<Field>(null);
  const field = given ?? own;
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
  useLayoutEffect(() => {
    onTyped?.(opened.typed);
  }, [onTyped, opened]);
  /** A save waits for the pictures its words name to be uploaded. */
  const [waiting, setWaiting] = useState(false);
  /**
   * Closes the box. When the focus was in it, as after a key, it goes to the field's pen or Add once
   * that is drawn again, unless the person went somewhere meanwhile: only while the focus is still
   * where the closed box left it, on the page or the window it stood in, which both hold the pen,
   * and only for the box that closed last. A click elsewhere keeps the focus where it went.
   */
  const close = (saved: string | undefined) => {
    const inBox = box.current?.contains(document.activeElement) ?? false;
    onDone(saved);
    if (!inBox || opener === undefined) return;
    cancelAnimationFrame(returning);
    returning = requestAnimationFrame(() => {
      const pen = opener.current;
      const now = document.activeElement;
      if (pen !== null && (now === null || !now.isConnected || now.contains(pen))) {
        pen.focus({ preventScroll: true });
      }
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
    const sent = pics?.save(words);
    if (sent !== undefined && sent.state !== "ready") {
      // The box stays open on the words: a picture on its way saves them once it is there, and
      // one that is not uploaded says so above the words.
      setWaiting(sent.state === "uploading");
      return;
    }
    setWaiting(false);
    sending.current = true;
    setSaving(true);
    setUnanswered(false);
    save(sent?.words ?? words, opened.base, sent?.uploads.length ? sent.uploads : undefined).then(
      (answer) => {
        sent?.went();
        letGo(space, { kind: "text", task: owner, part, text: typed });
        close(sent === undefined ? words : sent.saved(answer));
      },
      (error: unknown) => {
        if (sent?.lost(error) === true) {
          // The store lost a picture: it goes again from this tab's bytes, and the save after it.
          sending.current = false;
          setSaving(false);
          setWaiting(true);
          return;
        }
        if (error instanceof Unanswered || error instanceof NotSent) {
          sending.current = false;
          setSaving(false);
          setUnanswered(true);
          return;
        }
        // Refused: never sent again from here. The words wait under the text as not saved.
        // Only these words go: what was typed on meanwhile, also elsewhere, stays a draft.
        keepRefusedText(space, owner, part, draft(typed));
        letGo(space, { kind: "text", task: owner, part, text: typed });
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
      onTyped?.(event.currentTarget.value);
      fit();
    },
  };
  // A save that waited goes once no picture its words name is on its way.
  const uploading = pics?.files.some((file) => file.state === "uploading") === true;
  useEffect(() => {
    if (waiting && !uploading) finish(true);
  });
  // The keys and the leaving are the box's, so they hold while the Preview has the focus.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const saves = paragraphs
      ? commandHeld(event)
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
    <textarea {...props} {...pics?.props} rows={1} hidden={shown !== undefined} />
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
              <DraftPictures.Provider value={pics?.pictures ?? NO_PICTURES}>
                {preview(shown.typed)}
              </DraftPictures.Provider>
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
          {pics === undefined ? null : (
            <PickPictures
              field={pics}
              className={styles.pen}
              onPick={() => {
                // The picture goes in where the words are: they come back in sight.
                if (shown === undefined) return;
                back.current = true;
                setShown(undefined);
              }}
            />
          )}
        </div>
      )}
      {pics === undefined ? null : (
        // Only a picture that is not uploaded yet: the words already name the others.
        <BarFiles
          files={pics.files.filter((file) => file.state !== "kept")}
          actions={pics.actions}
        />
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

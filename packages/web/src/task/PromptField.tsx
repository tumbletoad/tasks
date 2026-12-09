// The prompt bar's field: the text a person writes, the files above it, and the bar's tools. It is
// the one place that knows how the text is held (prompt-editor.ts): what is outside it reads the
// text through `value` and acts on it through the handle.
//
// One line at rest, the tools beside the text. A text that does not fit beside them, or that holds
// a new line, takes the bar's whole width and the tools go under it. It grows with the text up to
// half the window's height, then scrolls.
//
// Files come in three ways once `onFiles` is given: pasted, they stand where the caret was as
// chips; dropped anywhere on the bar or picked with the clip, they stand above the text alone. The
// clip leads the tools, after the text.
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import { ClipIcon } from "../row/icons.tsx";
import { shortName } from "../files/attach.ts";
import { ChipFace, chipClass, sizeWords } from "../files/Files.tsx";
import { PromptEditor, type ChipPlace, type EditorOptions } from "./prompt-editor.ts";
import css from "./PromptField.module.css";

const styles = classes(css, ["bar", "text", "above", "tools", "attach", "pick"]);

/** What a chip in the text shows of its file. */
export interface ChipFile {
  /** Its file's own ID: a chip copied into another box finds its file only there. */
  readonly id: string;
  readonly name: string;
  readonly size: number;
  /** A picture's small copy. */
  readonly thumb?: string | undefined;
}

export interface PromptFieldHandle {
  /** Brings the field into focus; with `end`, the caret goes after the text and it scrolls into view. */
  focus(options?: { readonly end?: boolean }): void;
  /** Puts `text` where the caret is, in place of what is selected, as if it were typed. */
  insert(text: string): void;
  /** Whether the person is in the field now. */
  focused(): boolean;
}

export interface PromptFieldProps {
  readonly value: string;
  /** What the person typed; none on a field that only shows. */
  readonly onChange?: (value: string) => void;
  /** The text holds still: what was sent from it waits for its answer. Files may still come. */
  readonly still?: boolean;
  /** A key pressed in the field, never while an input method composes. */
  readonly onKeyDown?: (event: KeyboardEvent) => void;
  readonly label: string;
  readonly placeholder?: string;
  readonly maxLength?: number;
  /** What stands above the text: the files that go with it. */
  readonly above?: ReactNode;
  /** The files the text's chips name, by their slots (files/attach.ts). */
  readonly files?: ReadonlyMap<number, ChipFile>;
  /**
   * Adds files, which shows the clip and takes a drop. Pasted ones are `inline`: the slots it gives
   * back get their chips at the caret.
   */
  readonly onFiles?: (files: File[], inline: boolean) => readonly number[];
  /** The bar's tools, at its end. */
  readonly tools?: ReactNode;
}

const NO_FILES: ReadonlyMap<number, ChipFile> = new Map();

export const PromptField = forwardRef<PromptFieldHandle, PromptFieldProps>(function PromptField(
  {
    value,
    onChange,
    still = false,
    onKeyDown,
    label,
    placeholder,
    maxLength,
    above,
    files,
    onFiles,
    tools,
  },
  handle,
) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const editor = useRef<PromptEditor | null>(null);
  const [dropping, setDropping] = useState(false);
  const [chips, setChips] = useState<readonly ChipPlace[]>([]);
  const known = files ?? NO_FILES;
  const chipFiles = useMemo(
    () => new Map([...known].map(([slot, { id, name }]) => [slot, { id, name }])),
    [known],
  );
  const options: EditorOptions = {
    value,
    files: chipFiles,
    editable: onChange !== undefined,
    still,
    label,
    placeholder,
    maxLength,
    styles: { field: styles.text, chip: chipClass },
    onChange: (text) => {
      onChange?.(text);
    },
    onChips: setChips,
    onKeyDown: (event) => {
      onKeyDown?.(event);
    },
    onPaste: (pasted, room) => onFiles?.(pasted, room) ?? [],
  };
  const latest = useRef(options);
  latest.current = options;

  useLayoutEffect(() => {
    if (host.current === null) return undefined;
    const made = new PromptEditor(host.current, latest.current);
    editor.current = made;
    return () => {
      made.destroy();
      editor.current = null;
    };
  }, []);
  // Every render: the editor calls back with what this render knows.
  useEffect(() => {
    editor.current?.setOptions(latest.current);
  });
  // Before the browser draws, so a value set and focused within one click is there to focus.
  useLayoutEffect(() => {
    editor.current?.setFiles(chipFiles);
  }, [chipFiles]);
  useLayoutEffect(() => {
    editor.current?.setValue(value);
  }, [value]);

  useImperativeHandle(
    handle,
    () => ({
      focus: ({ end = false } = {}) => {
        editor.current?.focus(end);
      },
      insert: (text) => {
        editor.current?.insert(text);
      },
      focused: () => editor.current?.focused() ?? false,
    }),
    [],
  );

  const add = (list: FileList | null | undefined) => {
    const picked = [...(list ?? [])];
    if (picked.length > 0) onFiles?.(picked, false);
  };
  const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  const drops =
    onFiles === undefined
      ? {}
      : {
          onDragOver: (event: DragEvent) => {
            if (!carriesFiles(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setDropping(true);
          },
          onDragLeave: (event: DragEvent) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setDropping(false);
            }
          },
          onDrop: (event: DragEvent) => {
            setDropping(false);
            if (!carriesFiles(event)) return;
            event.preventDefault();
            add(event.dataTransfer.files);
          },
        };

  return (
    <div
      className={styles.bar}
      data-part="prompt-bar"
      data-lines={value.includes("\n") ? "many" : undefined}
      data-dropping={dropping ? "" : undefined}
      {...drops}
    >
      {above === undefined ? null : <div className={styles.above}>{above}</div>}
      <div ref={host} />
      {chips.map((chip) => {
        const file = known.get(chip.slot);
        if (file === undefined) return null;
        const name = shortName(file.name);
        if (name === file.name) delete chip.dom.dataset["tip"];
        else chip.dom.dataset["tip"] = file.name;
        return createPortal(
          <ChipFace name={name} size={sizeWords(file.size, t)} thumb={file.thumb} />,
          chip.dom,
          chip.id,
        );
      })}
      {onFiles === undefined && tools === undefined ? null : (
        <div className={styles.tools}>
          {onFiles === undefined ? null : (
            <>
              <button
                type="button"
                className={styles.attach}
                data-part="attach"
                aria-label={t("composer.attach")}
                data-tip={t("composer.attach")}
                onClick={() => picker.current?.click()}
              >
                <ClipIcon />
              </button>
              <input
                ref={picker}
                className={styles.pick}
                type="file"
                multiple
                tabIndex={-1}
                aria-hidden="true"
                data-part="attach-picker"
                onChange={(event) => {
                  add(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
            </>
          )}
          {tools}
        </div>
      )}
    </div>
  );
});

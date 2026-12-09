// The prompt bar's field: the text a person writes, the files above it, and the bar's tools. It is
// the one place that knows how the text is held (a textarea for now): what is outside it reads the
// text through `value` and acts on it through the handle.
//
// One line at rest, the tools beside the text. A text that does not fit beside them, or that holds
// a new line, takes the bar's whole width and the tools go under it. It grows with the text up to
// half the window's height, then scrolls: the height comes from a hidden copy of the text that
// the container sizes to, so it follows the words in every browser.
import {
  forwardRef,
  useImperativeHandle,
  useRef,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import { ClipIcon } from "../row/icons.tsx";
import css from "./PromptField.module.css";

const styles = classes(css, ["bar", "text", "above", "tools", "attach"]);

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
  /** A key pressed in the field, never while an input method composes. */
  readonly onKeyDown?: (event: KeyboardEvent) => void;
  readonly label: string;
  readonly placeholder?: string;
  readonly maxLength?: number;
  /** What stands above the text: the files that go with it. */
  readonly above?: ReactNode;
  /** Adds a file; the clip that does it shows only once this is given. */
  readonly onAttach?: () => void;
  /** The bar's tools, at its end. */
  readonly tools?: ReactNode;
}

export const PromptField = forwardRef<PromptFieldHandle, PromptFieldProps>(function PromptField(
  { value, onChange, onKeyDown, label, placeholder, maxLength, above, onAttach, tools },
  handle,
) {
  const t = useT();
  const area = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(
    handle,
    () => ({
      focus: ({ end = false } = {}) => {
        const element = area.current;
        if (element === null) return;
        element.focus({ preventScroll: end });
        if (!end) return;
        element.setSelectionRange(element.value.length, element.value.length);
        element.scrollTop = element.scrollHeight;
        // Focus alone leaves a field under the window's sticky parts: its scroll margin clears them.
        element.scrollIntoView({ block: "nearest" });
      },
      insert: (text) => {
        const element = area.current;
        if (element === null || onChange === undefined) return;
        const { selectionStart, selectionEnd, value: before } = element;
        const next = before.slice(0, selectionStart) + text + before.slice(selectionEnd);
        if (maxLength !== undefined && next.length > maxLength) return;
        flushSync(() => {
          onChange(next);
        });
        const caret = selectionStart + text.length;
        element.focus();
        element.setSelectionRange(caret, caret);
      },
      focused: () => document.hasFocus() && document.activeElement === area.current,
    }),
    [onChange, maxLength],
  );
  const readOnly = onChange === undefined;
  return (
    <div
      className={styles.bar}
      data-part="prompt-bar"
      data-lines={value.includes("\n") ? "many" : undefined}
    >
      {above === undefined ? null : <div className={styles.above}>{above}</div>}
      {onAttach === undefined ? null : (
        <button
          type="button"
          className={styles.attach}
          data-part="attach"
          aria-label={t("composer.attach")}
          data-tip={t("composer.attach")}
          onClick={onAttach}
        >
          <ClipIcon />
        </button>
      )}
      <div className={styles.text} data-copy={value === "" ? (placeholder ?? " ") : value}>
        <textarea
          ref={area}
          data-part="composer"
          aria-label={label}
          placeholder={placeholder}
          rows={1}
          maxLength={maxLength}
          readOnly={readOnly}
          dir="auto"
          value={value}
          onChange={(event) => {
            onChange?.(event.target.value);
          }}
          onKeyDown={(event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
            if (event.nativeEvent.isComposing) return;
            onKeyDown?.(event.nativeEvent);
          }}
        />
      </div>
      {tools === undefined ? null : <div className={styles.tools}>{tools}</div>}
    </div>
  );
});

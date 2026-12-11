// The keys and the foot of a window that writes a new thing (a task, a routine, a project): Enter
// adds from a one-line field, Ctrl or Cmd with Enter from a text of many lines; the foot holds the
// Add with its key, and Discard once anything is typed or chosen in a window that keeps a draft.
import { useLayoutEffect, type KeyboardEvent, type RefObject } from "react";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import { commandHeld } from "../keys/keymap.ts";
import { useKeyLabel } from "../keys/labels.ts";
import taskCss from "../task/Task.module.css";

const task = classes(taskCss, ["strip", "button", "hint"]);

/**
 * Whether the key adds: Enter from a one-line field, Ctrl or Cmd with Enter from many lines. A key
 * held down adds nothing: its repeats are not a press (Ctrl+Enter held in the top field opens the
 * new task's window).
 */
export const adds = (event: KeyboardEvent, line: boolean): boolean =>
  event.key === "Enter" &&
  !event.nativeEvent.isComposing &&
  !event.nativeEvent.repeat &&
  !event.shiftKey &&
  (line || commandHeld(event));

/** A text of many lines as tall as its words, as the task window's description is. */
export function useGrow(field: RefObject<HTMLTextAreaElement | null>, words: string): void {
  useLayoutEffect(() => {
    const area = field.current;
    if (area === null) return;
    area.style.height = "auto";
    area.style.height = `${String(area.scrollHeight + 2)}px`;
  }, [field, words]);
}

export function NewFoot({
  part,
  label,
  ready,
  onAdd,
  onDiscard,
}: {
  /** Its parts' names begin with it: `<part>-add`, `<part>-discard`. */
  readonly part: string;
  readonly label: string;
  /** All it needs is there; else a press shows what is missing. */
  readonly ready: boolean;
  /** None: the Add submits the form the foot stands in. */
  readonly onAdd?: (() => void) | undefined;
  /** None while it is on its way, or while nothing is typed or chosen. */
  readonly onDiscard: (() => void) | undefined;
}) {
  const t = useT();
  const keyLabel = useKeyLabel();
  return (
    <div className={task.strip}>
      <button
        type={onAdd === undefined ? "submit" : "button"}
        className={task.button}
        data-part={`${part}-add`}
        data-default=""
        aria-disabled={!ready}
        onClick={onAdd}
      >
        {label}
        <kbd className={task.hint} aria-hidden="true">
          {keyLabel({ key: "Enter" })}
        </kbd>
      </button>
      {onDiscard === undefined ? null : (
        <button
          type="button"
          className={task.button}
          data-part={`${part}-discard`}
          onClick={onDiscard}
        >
          {t("new.discard")}
        </button>
      )}
    </div>
  );
}

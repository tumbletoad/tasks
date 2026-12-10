// The projects a `#word` in a task's title can name, offered under the field while the word is
// typed: in the quick add and in the new task's window. The marked one is what Enter takes, the
// arrows move the mark, Tab takes the marked one or else the first, and Escape closes the list until
// the word changes. Taking one puts its `#name` in place of the typed word, as typing it would.
// Only the first `#word` that names a project sets it, so a later one is offered nothing.
import {
  groupSuggestions,
  groupTyped,
  type CaptureArea,
  type CaptureProject,
  type Chip,
} from "@ttasks/client/capture";
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useT } from "../i18n/intl.tsx";
import { is } from "../keys/keymap.ts";
import { classes } from "../app/css.ts";
import css from "./GroupSuggestions.module.css";

/** A surface that stands just under its field, over what follows it. */
export const below = classes(css, ["below"]).below;
const styles = classes(css, ["list", "suggestion"]);

export interface GroupSuggest {
  /** The list, or null while nothing is offered. */
  readonly list: ReactNode;
  /** For the field: the list it controls and the suggestion marked in it. */
  readonly aria: { readonly "aria-controls"?: string; readonly "aria-activedescendant"?: string };
  /** Reads the caret from the field, on each change and selection. */
  readonly track: (input: HTMLInputElement) => void;
  /** Puts the caret at `at` once the text set with it is on screen. */
  readonly place: (at: number) => void;
  /** Takes a key the list answers; true when it did. */
  readonly key: (event: KeyboardEvent<HTMLInputElement>) => boolean;
}

export function useGroupSuggestions({
  id,
  field,
  text,
  setText,
  on,
  chips,
  areas,
  projects,
}: {
  /** The list's element ID, unique on the page. */
  readonly id: string;
  readonly field: RefObject<HTMLInputElement | null>;
  readonly text: string;
  readonly setText: (text: string) => void;
  /** Whether `#words` are read in the field now. */
  readonly on: boolean;
  /** What the text's shortcuts became. */
  readonly chips: readonly Chip[];
  readonly areas: readonly CaptureArea[];
  readonly projects: readonly CaptureProject[];
}): GroupSuggest {
  const t = useT();
  const [caret, setCaret] = useState(0);
  const placing = useRef<number | undefined>(undefined);
  /** Where the arrows moved the mark, and whether Escape closed the list: both for one word. */
  const [moved, setMoved] = useState<number>();
  const [closed, setClosed] = useState(false);

  useLayoutEffect(() => {
    const at = placing.current;
    if (at === undefined) return;
    placing.current = undefined;
    field.current?.setSelectionRange(at, at);
    setCaret(at);
  });

  const typed = on ? groupTyped(text, caret) : undefined;
  const word = typed === undefined ? undefined : `${String(typed.start)}:${typed.typed}`;
  const [shownFor, setShownFor] = useState(word);
  if (shownFor !== word) {
    setShownFor(word);
    setMoved(undefined);
    setClosed(false);
  }
  // The first `#word` that names a project sets it: a later one stays text, so it offers nothing.
  const named = chips.find((chip) => chip.kind === "area" && chip.start !== undefined)?.start;
  const offered =
    typed === undefined || closed || (named !== undefined && named < typed.start)
      ? []
      : groupSuggestions(typed.typed, areas, projects, 5);
  // A `#word` that already names a project as it stands marks nothing: Enter adds the task.
  const at =
    offered.length === 0
      ? undefined
      : moved !== undefined
        ? Math.min(moved, offered.length - 1)
        : named === undefined
          ? 0
          : undefined;

  const take = (insert: string) => {
    if (typed === undefined) return;
    const rest = text.slice(typed.start + typed.typed.length).replace(/^\s*/u, "");
    placing.current = typed.start + insert.length + 1;
    setText(`${text.slice(0, typed.start)}${insert} ${rest}`);
    field.current?.focus();
  };

  const key = (event: KeyboardEvent<HTMLInputElement>): boolean => {
    if (offered.length === 0) return false;
    const press = event.nativeEvent;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    let taken: string | undefined;
    if (step !== 0 && plain && !press.isComposing) {
      const n = offered.length;
      const next = at === undefined ? (step === 1 ? 0 : n - 1) : (at + step + n) % n;
      setMoved(next);
    } else if (is(press, "close")) {
      setClosed(true);
    } else if (is(press, "suggestion")) {
      taken = offered[at ?? 0]?.insert;
    } else if (is(press, "add") && at !== undefined && !press.repeat) {
      taken = offered[at]?.insert;
    } else {
      return false;
    }
    // The list's key goes no further: a window's focus trap would move on with Tab, and Escape
    // would close the window.
    event.preventDefault();
    event.stopPropagation();
    if (taken !== undefined) take(taken);
    return true;
  };

  const optionId = (index: number) => `${id}-${String(index)}`;
  const list =
    offered.length === 0 ? null : (
      <div id={id} className={styles.list} role="listbox" aria-label={t("place.suggestions")}>
        {offered.map((s, index) => (
          <div
            key={s.insert}
            id={optionId(index)}
            role="option"
            aria-selected={index === at}
            className={styles.suggestion}
            data-marked={index === at || undefined}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => {
              take(s.insert);
            }}
          >
            <span dir="auto">{s.insert}</span>
          </div>
        ))}
      </div>
    );

  return {
    list,
    aria:
      list === null
        ? {}
        : {
            "aria-controls": id,
            ...(at === undefined ? {} : { "aria-activedescendant": optionId(at) }),
          },
    track: (input) => {
      setCaret(input.selectionStart ?? input.value.length);
    },
    place: (at) => {
      placing.current = at;
    },
    key,
  };
}

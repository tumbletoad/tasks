// The search at the top of Settings' list of sections: a combobox whose matches, from every page,
// take the list's place while there is a query, each with the page it is on. The arrows move among
// them and Enter or a click goes to one; Escape clears the query, and a second Escape closes
// Settings. A live region says how many match.
import {
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useT } from "../i18n/intl.tsx";
import { keysOf } from "../keys/keymap.ts";
import { useKeyLabel } from "../keys/labels.ts";
import { classes } from "./css.ts";
import { CrossIcon, SearchIcon } from "./Icons.tsx";
import { useMachine } from "./machine.ts";
import { useScale } from "./scale.ts";
import { SECTION_NAMES } from "./settings-address.tsx";
import { findable, findSettings, keyOf, type Findable } from "./settings-find.ts";
import { useUpdates } from "./updates.ts";
import css from "./Settings.module.css";

const styles = classes(css, [
  "find",
  "findInput",
  "findHint",
  "findClear",
  "found",
  "foundPage",
  "none",
]);

export function SettingsFind({
  field,
  onChoose,
  children,
}: {
  readonly field: RefObject<HTMLInputElement | null>;
  readonly onChoose: (item: Findable) => void;
  /** What shows without a query: the sections. */
  readonly children: ReactNode;
}) {
  const t = useT();
  const label = useKeyLabel();
  const { singleKeys, api } = useMachine();
  const inWindow = useScale() !== undefined;
  const updates = useUpdates(api).view?.eligible === true;
  const items = useMemo(() => findable({ window: inWindow, updates }), [inWindow, updates]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useId();
  const found = useMemo(() => findSettings(query, t, items), [query, t, items]);
  const searching = query.trim() !== "";
  const shown = searching && found.length > 0;
  /** The key that comes here, shown in the field: `/`, or Ctrl K while single keys are off. */
  const hint = keysOf("search", singleKeys)[0];
  const optionId = (item: Findable) => `${list}-${keyOf(item)}`;
  const at = found[Math.min(active, found.length - 1)];

  const type = (text: string) => {
    setQuery(text);
    setActive(0);
  };
  const choose = (item: Findable) => {
    type("");
    onChoose(item);
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && query !== "") {
      // Settings closes on Escape: this one only clears the query.
      event.preventDefault();
      event.stopPropagation();
      type("");
      return;
    }
    if (!shown) return;
    const move =
      event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowUp"
          ? -1
          : event.key === "Enter"
            ? 0
            : null;
    if (move === null) return;
    event.preventDefault();
    if (move === 0) {
      if (at !== undefined) choose(at);
      return;
    }
    setActive((Math.min(active, found.length - 1) + move + found.length) % found.length);
  };

  return (
    <>
      <div className={styles.find}>
        <SearchIcon />
        <input
          ref={field}
          className={styles.findInput}
          type="text"
          role="combobox"
          value={query}
          placeholder={t("find.placeholder")}
          aria-label={t("find.label")}
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls={shown ? list : undefined}
          aria-activedescendant={shown && at !== undefined ? optionId(at) : undefined}
          autoComplete="off"
          spellCheck={false}
          data-part="find-setting"
          onChange={(event) => {
            type(event.target.value);
          }}
          onKeyDown={keys}
        />
        {query !== "" ? (
          <button
            type="button"
            className={styles.findClear}
            aria-label={t("find.clear")}
            onClick={() => {
              type("");
              field.current?.focus();
            }}
          >
            <CrossIcon />
          </button>
        ) : hint === undefined ? null : (
          <kbd className={styles.findHint} aria-hidden="true">
            {label(hint)}
          </kbd>
        )}
      </div>
      <p className="visually-hidden" role="status">
        {searching ? t("find.count", { count: found.length }) : ""}
      </p>
      {!searching ? (
        children
      ) : found.length === 0 ? (
        <p className={styles.none}>{t("find.none", { query: query.trim() })}</p>
      ) : (
        <ul id={list} className={styles.found} role="listbox" aria-label={t("find.results")}>
          {found.map((item) => {
            const name = t(item.label);
            const page = t(SECTION_NAMES[item.section]);
            return (
              <li
                key={keyOf(item)}
                id={optionId(item)}
                role="option"
                aria-selected={item === at}
                data-section={item.section}
                // The field keeps focus until one is chosen.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  choose(item);
                }}
              >
                <span>{name}</span>
                {page === name ? null : <span className={styles.foundPage}>{page}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

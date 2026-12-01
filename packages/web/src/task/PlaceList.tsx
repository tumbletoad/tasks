// The list a place picker opens: a field that filters as you type and the places below it, each
// named with the projects above it, so a name at two depths reads as two places. The arrows move in
// the list while focus stays in the field, the first Down after typing staying on the match marked;
// Enter or a click takes one. On a tree a path typed with
// slashes ("renovation/kitchen") finds the place it names too.
import { useRef, type KeyboardEvent } from "react";
import {
  Autocomplete,
  Dialog,
  Input,
  ListBox,
  ListBoxItem,
  SearchField,
  Text,
  useFilter,
} from "react-aria-components";
import { classes } from "../app/css.ts";
import { PlusIcon } from "../app/Icons.tsx";
import { useT, type Translate } from "../i18n/intl.tsx";
import { childrenOf, topLevel, type NodeRow, type Nodes } from "@ttasks/client/store";
import css from "./Picker.module.css";

export const pickerStyles = classes(css, [
  "pill",
  "empty",
  "popover",
  "dialog",
  "field",
  "list",
  "option",
  "dot",
  "mark",
]);

/** A choice of the list. */
export interface Place {
  readonly id: string;
  readonly text: string;
  /** Its top-level project's colour slot; 0 for none. */
  readonly slot: number;
  /** Archived, or under an archived project. */
  readonly archived?: boolean;
  /** Makes something new: a plus in place of the dot. */
  readonly adds?: boolean;
}

/** A project of the tree as a place: the top-level one it lies in, and itself when deeper. */
export interface TreePlace extends Place {
  readonly area: { readonly id: string; readonly title: string };
  readonly project?: { readonly id: string; readonly title: string };
}

/** Every project of the tree in its order, each named with the projects above it. */
export function treePlaces(
  nodes: Nodes,
  slots: ReadonlyMap<string, number>,
  t: Translate,
): TreePlace[] {
  const out: TreePlace[] = [];
  for (const top of topLevel(nodes)) {
    const slot = slots.get(top.id) ?? 1;
    const area = { id: top.id, title: top.title };
    const shelved = top.state === "archived";
    out.push({ id: top.id, text: top.title, area, slot, archived: shelved });
    const below = (parent: NodeRow, above: string, off: boolean): void => {
      for (const project of childrenOf(nodes, parent.id)) {
        const text = t("fact.areaProject", { area: above, project: project.title });
        const archived = off || project.state === "archived";
        out.push({ id: project.id, text, area, project, slot, archived });
        below(project, text, archived);
      }
    };
    below(top, top.title, shelved);
  }
  return out;
}

/** What a typed path reads as in the list's names: "a/b" as "a › b". */
export function asPath(input: string, t: Translate): string {
  const parts = input
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return parts.length < 2
    ? input
    : parts.reduce((above, part) => t("fact.areaProject", { area: above, project: part }));
}

/**
 * A filter that finds a place by part of its name as written, and also by a path typed with
 * slashes: a name may hold a slash itself ("CI/CD").
 */
export function usePlaceFilter(t: Translate): (text: string, input: string) => boolean {
  const { contains } = useFilter({ sensitivity: "base" });
  return (text, input) => contains(text, input) || contains(text, asPath(input, t));
}

/**
 * Enter in a picker's field takes the option drawn as highlighted. React Aria forwards it to an
 * option it tracks apart from the highlight, which a quick Down after typing leaves behind.
 */
export const enterTakes =
  (onTake: (key: unknown) => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    const dialog = e.currentTarget.closest('[role="dialog"]');
    const option = dialog?.querySelector('[role="option"][data-focused="true"]');
    if (option instanceof HTMLElement) onTake(option.dataset["key"]);
  };

/**
 * After typing, the first match is already marked: the first Down stays on it, so a hand that
 * presses Down to reach the match by habit does not land on "New project" below it.
 */
function downStays(
  e: KeyboardEvent<HTMLInputElement>,
  typed: string,
  arrowed: { current: boolean },
): void {
  if (e.nativeEvent.isComposing || e.key !== "ArrowDown" || typed === "" || arrowed.current) return;
  arrowed.current = true;
  const first = e.currentTarget.closest('[role="dialog"]')?.querySelector('[role="option"]');
  if (first?.getAttribute("data-focused") !== "true") return;
  e.preventDefault();
  e.stopPropagation();
}

export function PlaceList({
  label,
  search,
  empty,
  items,
  current,
  typed,
  onTyped,
  filter,
  maxLength,
  onTake,
}: {
  readonly label: string;
  readonly search: string;
  readonly empty: string;
  readonly items: readonly Place[];
  /** The place it is in now, marked. */
  readonly current: string | undefined;
  readonly typed: string;
  readonly onTyped: (typed: string) => void;
  readonly filter: (text: string, input: string, node: { readonly key: unknown }) => boolean;
  readonly maxLength?: number;
  readonly onTake: (key: unknown) => void;
}) {
  const t = useT();
  /** An arrow was pressed since the last thing typed. */
  const arrowed = useRef(false);
  const takes = enterTakes(onTake);
  return (
    <Dialog className={pickerStyles.dialog} aria-label={label}>
      <Autocomplete
        filter={filter}
        inputValue={typed}
        onInputChange={(input) => {
          arrowed.current = false;
          onTyped(input);
        }}
      >
        <SearchField aria-label={search} autoFocus>
          <Input
            className={pickerStyles.field}
            placeholder={search}
            {...(maxLength === undefined ? {} : { maxLength })}
            onKeyDownCapture={(e) => {
              downStays(e, typed, arrowed);
              takes(e);
            }}
          />
        </SearchField>
        <ListBox
          className={pickerStyles.list}
          aria-label={label}
          items={items}
          renderEmptyState={() => empty}
          onAction={onTake}
        >
          {(choice) => (
            <ListBoxItem
              id={choice.id}
              textValue={choice.text}
              className={pickerStyles.option}
              data-current={choice.id === current || undefined}
              data-part={choice.adds === true ? "new-area" : undefined}
            >
              {choice.adds === true ? (
                <PlusIcon />
              ) : (
                <span
                  className={`${pickerStyles.dot} slot-${String(choice.slot)}`}
                  aria-hidden="true"
                />
              )}
              <Text slot="label" dir="auto">
                {choice.text}
              </Text>
              {/* Always there, so a place archived while the list is open is described too. */}
              <Text slot="description" className={pickerStyles.mark}>
                {choice.archived === true ? t("area.archived") : ""}
              </Text>
            </ListBoxItem>
          )}
        </ListBox>
      </Autocomplete>
    </Dialog>
  );
}

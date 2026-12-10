// The chips that stand under a window's title, one look for a task, a project and a routine and for
// the things still being written: a row without labels, each chip showing its value. A chip with
// choices opens them; one that only reads names its field to a screen reader. Resting the pointer
// on any chip, or bringing the focus to it, says its field and its value in words. A right click or
// the menu key opens the rows' menu on a chip that has one: the way to clear its value, and what
// belongs to it.
import { useCallback, useRef, type ReactNode } from "react";
import { Button, Menu, MenuItem, MenuTrigger, Popover, Text } from "react-aria-components";
import { ContextMenu, useRowMenu, type Choice, type MenuEntry } from "../app/ContextMenu.tsx";
import { classes } from "../app/css.ts";
import { CheckIcon } from "../app/Icons.tsx";
import { useT, type Translate } from "../i18n/intl.tsx";
import priorityCss from "../row/priority.module.css";
import { surfaceMotion } from "../theme/motion.ts";
import chipCss from "./Chips.module.css";
import pickerCss from "./Picker.module.css";

const chip = classes(chipCss, [
  "chips",
  "menu",
  "item",
  "aside",
  "check",
  "still",
  "tinted",
  "back",
  "field",
  "value",
]);
const pick = classes(pickerCss, ["pill", "empty"]);
const { cue } = classes(priorityCss, ["cue"]);

/** A chip's classes: the round value, the way back in the accent, a field in a chip. */
export const chipClass = {
  value: `${pick.pill} ${chip.value}`,
  back: `${pick.pill} ${chip.value} ${chip.back}`,
  field: `${pick.pill} ${chip.value} ${chip.field}`,
  /** The row's hairline round a control that brings its own shape, such as the agent's chip. */
  ring: chip.value,
  empty: pick.empty,
  menu: chip.menu,
  item: chip.item,
} as const;

/** The row of chips, one group a screen reader names. */
export function Chips({ children }: { readonly children: ReactNode }) {
  const t = useT();
  return (
    <div className={chip.chips} role="group" aria-label={t("fact.label")}>
      {children}
    </div>
  );
}

/**
 * A chip's hover text: its field and its value in words (`words`, where they say more than the chip
 * shows). An empty chip's own words ("No date") name both.
 */
export function chipTip(
  t: Translate,
  label: string,
  shown: string,
  empty: boolean,
  words?: string,
): string {
  return empty && words === undefined ? shown : t("fact.tip", { label, value: words ?? shown });
}

/**
 * A chip's right click and menu key, where it has `entries`: what its element takes, and the menu
 * while it is open. Without entries the browser keeps its own menu.
 */
export function useChipMenu(
  label: string,
  entries: readonly MenuEntry[] | undefined,
): {
  readonly ref: (element: HTMLElement | null) => void;
  readonly props: Partial<ReturnType<typeof useRowMenu>["rowProps"]>;
  readonly menu: ReactNode;
} {
  const home = useRef<HTMLElement>(null);
  const ref = useCallback((element: HTMLElement | null) => {
    home.current = element;
  }, []);
  const { at, close, rowProps } = useRowMenu(home);
  const has = entries !== undefined && entries.length > 0;
  return {
    ref,
    props: has
      ? {
          ...rowProps,
          // React Aria stops every key a control's own onKeyDown hears: all but the menu key go on,
          // so Escape still closes the window and the editor's keys still reach it.
          onKeyDown: (event) => {
            rowProps.onKeyDown(event);
            if (!event.defaultPrevented && "continuePropagation" in event) {
              (event as { continuePropagation: () => void }).continuePropagation();
            }
          },
        }
      : {},
    menu:
      has && at !== undefined ? (
        <ContextMenu at={at} home={home} label={label} entries={entries} onClose={close} />
      ) : null,
  };
}

/**
 * A fact as a chip that shows its value and opens its choices, the chosen one checked. Choosing it
 * again changes nothing, unless `everyChoice`.
 */
export function ChipMenu({
  part,
  label,
  value,
  shown,
  icon,
  empty = false,
  priority,
  choices,
  onChoose,
  everyChoice = false,
  words,
  menu,
}: {
  readonly part: string;
  readonly label: string;
  /** The chosen choice's key; none when the fact has no value. */
  readonly value: string | undefined;
  /** What the chip says: the value, or the words for none. */
  readonly shown: string;
  readonly icon: ReactNode;
  readonly empty?: boolean;
  /** A priority's hue, as the rows' circles show it. */
  readonly priority?: number | undefined;
  readonly choices: readonly Choice[];
  readonly onChoose: (key: string) => void;
  /** The shown choice reaches `onChoose` too: choosing is what makes the field the person's. */
  readonly everyChoice?: boolean;
  /** The value in words for the hover text, where they say more than `shown`. */
  readonly words?: string | undefined;
  /** What a right click offers. */
  readonly menu?: readonly MenuEntry[] | undefined;
}) {
  const t = useT();
  const context = useChipMenu(label, menu);
  return (
    <MenuTrigger>
      <Button
        ref={context.ref}
        className={`${chipClass.value} ${empty ? pick.empty : ""} ${priority === undefined ? "" : `${cue} ${chip.tinted}`}`}
        data-part={part}
        data-priority={priority}
        aria-label={t("fact.control", { label, value: shown })}
        data-tip={chipTip(t, label, shown, empty, words)}
        {...(words === undefined ? {} : { "aria-description": words })}
        {...context.props}
      >
        {icon}
        <span dir="auto">{shown}</span>
      </Button>
      {context.menu}
      <Popover ref={surfaceMotion} className={chip.menu} placement="bottom start" offset={4}>
        <Menu
          aria-label={label}
          selectionMode="single"
          selectedKeys={value === undefined ? [] : [value]}
          onAction={(key) => {
            if (everyChoice || String(key) !== value) onChoose(String(key));
          }}
        >
          {choices.map((choice) => (
            <MenuItem
              key={choice.key}
              id={choice.key}
              className={chip.item}
              textValue={choice.text}
              data-part={`${part}-choice`}
              {...(choice.tip === undefined ? {} : { "data-tip": choice.tip })}
            >
              {({ isSelected }) => (
                <>
                  <Text slot="label" dir="auto">
                    {choice.text}
                  </Text>
                  {choice.aside === undefined ? null : (
                    <span className={chip.aside}>{choice.aside}</span>
                  )}
                  {/* A menu item takes its description from this slot: the tip, for a reader. */}
                  {choice.tip === undefined ? null : (
                    <Text slot="description" className="visually-hidden">
                      {choice.tip}
                    </Text>
                  )}
                  <span className={chip.check}>{isSelected ? <CheckIcon /> : null}</span>
                </>
              )}
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

/**
 * A fact that only reads: a finished task's, one in the Trash, a project's or a routine's. It takes
 * focus, so the keyboard brings up its hover text as the pointer does.
 */
export function Still({
  part,
  label,
  icon,
  priority,
  tone,
  empty = false,
  words,
  menu,
  children,
}: {
  readonly part: string;
  /** The field's name, as assistive technology says it before the value, as on a chip that changes. */
  readonly label: string;
  readonly icon: ReactNode;
  readonly priority?: number | undefined;
  /** Late or today, as a row's day says it. */
  readonly tone?: string | undefined;
  readonly empty?: boolean;
  /** The value in words for the hover text, where they say more than the chip shows. */
  readonly words?: string | undefined;
  /** What a right click offers. */
  readonly menu?: readonly MenuEntry[] | undefined;
  readonly children: string;
}) {
  const t = useT();
  const context = useChipMenu(label, menu);
  return (
    <>
      <span
        ref={context.ref}
        className={`${chipClass.value} ${chip.still} ${empty ? pick.empty : ""} ${priority === undefined ? "" : `${cue} ${chip.tinted}`}`}
        data-part={part}
        data-priority={priority}
        data-tone={tone}
        data-tip={chipTip(t, label, children, empty, words)}
        tabIndex={0}
        {...(words === undefined ? {} : { "aria-description": words })}
        {...context.props}
      >
        {icon}
        <span className="visually-hidden">{t("fact.named", { label })}</span>
        <span dir="auto">{children}</span>
      </span>
      {context.menu}
    </>
  );
}

// The menu a right click opens on a row of a list or on a fact's pill, as Shift+F10 and the Menu
// key do on a focused one: the page's menu in the chips' look, opened under the row where the pointer is (at the row's
// start from the keys), above it when there is no room below. One is open at a time. It closes on
// Escape, a choice, a click or a right click elsewhere (which opens the next row's) and a scroll of
// the list. Focus goes back to the row, and a choice runs from there, so what moves focus on (a
// move to the Trash) moves it from the row.
//
// The browser's own menu stays on a text selection, in a field, on a link in a row and with Shift
// held, and the keys leave those to the browser too. A row that is a link (a view in the side menu)
// has its own menu. A long press on a touch screen opens it.
import {
  useCallback,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  type SyntheticEvent,
} from "react";
import {
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  Pressable,
  Separator,
  SubmenuTrigger,
  Text,
} from "react-aria-components";
import { is } from "../keys/keymap.ts";
import chipCss from "../task/Chips.module.css";
import { surfaceMotion } from "../theme/motion.ts";
import { CheckIcon, ChevronIcon } from "./Icons.tsx";
import { classes } from "./css.ts";
import css from "./ContextMenu.module.css";

const styles = classes(css, ["anchor", "line", "value", "more", "check"]);
const chipClass = classes(chipCss, ["menu", "item"]);

/** One choice in a chip's menu: its words, a short word beside them, and what they mean. */
export interface Choice {
  readonly key: string;
  readonly text: string;
  readonly aside?: string | undefined;
  readonly tip?: string;
}

/** One entry of the menu: an action, a fact with its choices, a switch, or a line between groups. */
export type MenuEntry =
  | {
      readonly kind: "action";
      readonly id: string;
      readonly text: string;
      readonly part: string;
      readonly tip?: string | undefined;
      /** `shift`: the entry was chosen with Shift held, as a Shift-click on its button. */
      readonly run: (shift: boolean) => void;
    }
  | {
      readonly kind: "choices";
      readonly id: string;
      readonly text: string;
      readonly part: string;
      /** The chosen choice's key; none when the fact has no value. */
      readonly value: string | undefined;
      /** What the fact holds now, beside its name. */
      readonly shown: string;
      readonly choices: readonly Choice[];
      readonly choose: (key: string) => void;
    }
  | {
      readonly kind: "switch";
      readonly id: string;
      readonly text: string;
      readonly part: string;
      readonly on: boolean;
      readonly run: () => void;
    }
  | { readonly kind: "line" };

/** Where the menu opens: its row, and the pointer's distance from the window's left. */
interface MenuAt {
  readonly row: HTMLElement;
  /** None: opened from the keys, at the row's start. */
  readonly x: number | undefined;
}

/**
 * Whether a right click is the browser's: with Shift, in a field, on a link in the row, or on
 * selected text.
 */
function browserMenu(event: MouseEvent<HTMLElement>): boolean {
  if (event.shiftKey || browserPlace(event)) return true;
  return selected(event.target as Element);
}

/**
 * In a field a person types in, or on a link in the row: the browser's menu, by the mouse or the
 * keys. A row that is a link itself has its own menu.
 */
function browserPlace({ target, currentTarget }: SyntheticEvent<HTMLElement>): boolean {
  if (!(target instanceof Element)) return true;
  const field = 'input:not([type="checkbox"], [type="radio"]), textarea, select, [contenteditable]';
  const place = target.closest(`${field}, a[href]`);
  return place !== null && place !== currentTarget;
}

/**
 * Swallows the click a touch's release sends after a long press opened the menu, which would
 * otherwise open the task under it. The next touch ends the wait.
 */
function swallowRelease(): void {
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    done();
  };
  const done = () => {
    document.removeEventListener("click", stop, true);
    document.removeEventListener("pointerdown", done, true);
  };
  document.addEventListener("click", stop, true);
  document.addEventListener("pointerdown", done, true);
}

function selected(target: Element): boolean {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed) return false;
  for (let i = 0; i < selection.rangeCount; i += 1) {
    if (selection.getRangeAt(i).intersectsNode(target)) return true;
  }
  return false;
}

/** Closes the menu that is open, so the next one is the only one. */
let closeShown: (() => void) | undefined;

/**
 * A row's menu: what the row's element takes (the right click, the keys, the mark while its menu is
 * open) and where the menu is while it is open. `home` is the row's control that focus returns to.
 */
export function useRowMenu(home: RefObject<HTMLElement | null>) {
  const [at, setAt] = useState<MenuAt | undefined>(undefined);
  // Whether the browser's menu applies, judged as the button went down: Safari selects the word
  // under a right click before the menu's event, and that selection is not the person's.
  const pressed = useRef<boolean | undefined>(undefined);
  const touched = useRef(false);
  const close = useCallback(() => {
    setAt(undefined);
  }, []);
  const open = (row: HTMLElement, x: number | undefined) => {
    // The row is marked while its menu is open: a ring on it shows only for the keys.
    home.current?.focus({ preventScroll: true, focusVisible: x === undefined });
    setAt({ row, x });
  };
  return {
    at,
    close,
    rowProps: {
      "data-menu": at === undefined ? undefined : "",
      // A right button held on text selects a word in some browsers: not when the menu is ours.
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        touched.current = event.pointerType === "touch";
      },
      onMouseDown: (event: MouseEvent<HTMLElement>) => {
        // A Control-click is a right click on a Mac.
        if (event.button !== 2 && !event.ctrlKey) return;
        pressed.current = browserMenu(event);
        if (event.button === 2 && !pressed.current) event.preventDefault();
      },
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        const browser = pressed.current ?? browserMenu(event);
        pressed.current = undefined;
        if (browser) return;
        event.preventDefault();
        if (event.target instanceof Element && selected(event.target)) {
          window.getSelection()?.removeAllRanges();
        }
        if (touched.current) swallowRelease();
        open(event.currentTarget, event.clientX);
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (!is(event.nativeEvent, "menu") || browserPlace(event)) return;
        event.preventDefault();
        open(event.currentTarget, undefined);
      },
    },
  };
}

/** The menu of one row, while it is open: see the top of this file. */
export function ContextMenu({
  at,
  home,
  label,
  entries,
  onClose,
}: {
  readonly at: MenuAt;
  readonly home: RefObject<HTMLElement | null>;
  /** The row's name, as a screen reader says the menu. */
  readonly label: string;
  readonly entries: readonly MenuEntry[];
  readonly onClose: () => void;
}) {
  const own = useRef<HTMLSpanElement>(null);
  // One menu at a time: a right click on another row closes this one.
  useLayoutEffect(() => {
    closeShown?.();
    closeShown = onClose;
    return () => {
      if (closeShown === onClose) closeShown = undefined;
    };
  }, [onClose]);
  // Whether Shift is held as an entry is chosen, by the pointer or the keys: a Shift-click on the
  // button the entry stands for.
  const shift = useRef(false);
  // A press elsewhere closes it and does what it does there: focus is on the row until the press
  // moves it, never lost with the menu. The menu's own right click is nothing.
  useEffect(() => {
    const inMenu = (target: EventTarget | null) =>
      target instanceof Element && target.closest("[data-context-menu]") !== null;
    const press = (event: globalThis.PointerEvent) => {
      if (inMenu(event.target)) return;
      home.current?.focus({ preventScroll: true, focusVisible: false });
      onClose();
    };
    const held = (event: globalThis.KeyboardEvent | globalThis.PointerEvent) => {
      shift.current = event.shiftKey;
    };
    const menu = (event: globalThis.MouseEvent) => {
      if (inMenu(event.target)) event.preventDefault();
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", held, true);
    document.addEventListener("keydown", held, true);
    document.addEventListener("contextmenu", menu, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", held, true);
      document.removeEventListener("keydown", held, true);
      document.removeEventListener("contextmenu", menu, true);
    };
  }, [home, onClose]);
  // Under the row, where the pointer is or at its start; the popover keeps it on the screen.
  const target = () => {
    const row = at.row.getBoundingClientRect();
    const x = at.x ?? home.current?.getBoundingClientRect().left ?? row.left;
    return new DOMRect(x, row.top, 0, row.height);
  };
  // A choice runs from the row: focus is back on it first, so the row is where the action starts.
  const choose = (run: () => void) => {
    onClose();
    home.current?.focus({ preventScroll: true, focusVisible: at.x === undefined });
    run();
  };
  const item = (entry: Exclude<MenuEntry, { kind: "line" }>) => (
    <MenuItem
      key={entry.id}
      id={entry.id}
      className={chipClass.item}
      textValue={entry.text}
      data-part={entry.part}
      {...(entry.kind === "action" && entry.tip !== undefined ? { "data-tip": entry.tip } : {})}
      onAction={() => {
        if (entry.kind === "choices") return;
        const shifted = shift.current;
        choose(() => {
          entry.run(shifted);
        });
      }}
    >
      <Text slot="label" dir="auto">
        {entry.text}
      </Text>
      {entry.kind === "action" && entry.tip !== undefined ? (
        <Text slot="description" className="visually-hidden">
          {entry.tip}
        </Text>
      ) : null}
      {entry.kind === "choices" ? (
        <>
          <span className={styles.value} dir="auto">
            {entry.shown}
          </span>
          <span className={styles.more} aria-hidden="true">
            <ChevronIcon />
          </span>
        </>
      ) : null}
      {entry.kind === "switch" ? (
        <span className={styles.check}>{entry.on ? <CheckIcon /> : null}</span>
      ) : null}
    </MenuItem>
  );
  return (
    <MenuTrigger
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      {/* The trigger the menu needs: no button, as a right click has none. It names the menu. */}
      <Pressable>
        <span ref={own} className={styles.anchor} role="button" tabIndex={-1} aria-label={label} />
      </Pressable>
      <Popover
        ref={surfaceMotion}
        className={chipClass.menu}
        data-context-menu=""
        triggerRef={home}
        getTargetRect={target}
        placement="bottom start"
        offset={2}
        isNonModal
      >
        <Menu aria-label={label} autoFocus={at.x === undefined ? "first" : true}>
          {entries.map((entry, i) => {
            if (entry.kind === "line")
              return <Separator key={`line-${String(i)}`} className={styles.line} />;
            if (entry.kind === "switch") {
              return (
                <MenuSection
                  key={entry.id}
                  aria-label={entry.text}
                  selectionMode="multiple"
                  selectedKeys={entry.on ? [entry.id] : []}
                >
                  {item(entry)}
                </MenuSection>
              );
            }
            if (entry.kind === "action") return item(entry);
            return (
              <SubmenuTrigger key={entry.id}>
                {item(entry)}
                <Popover className={chipClass.menu} data-context-menu="" offset={-4}>
                  <Menu
                    aria-label={entry.text}
                    selectionMode="single"
                    selectedKeys={entry.value === undefined ? [] : [entry.value]}
                    onAction={(key) => {
                      // Choosing the chosen one again changes nothing, as on the chip.
                      choose(() => {
                        if (String(key) !== entry.value) entry.choose(String(key));
                      });
                    }}
                  >
                    {entry.choices.map((choice) => (
                      <MenuItem
                        key={choice.key}
                        id={choice.key}
                        className={chipClass.item}
                        textValue={choice.text}
                        data-part={`${entry.part}-choice`}
                      >
                        {({ isSelected }) => (
                          <>
                            <Text slot="label" dir="auto">
                              {choice.text}
                            </Text>
                            <span className={styles.check}>
                              {isSelected ? <CheckIcon /> : null}
                            </span>
                          </>
                        )}
                      </MenuItem>
                    ))}
                  </Menu>
                </Popover>
              </SubmenuTrigger>
            );
          })}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

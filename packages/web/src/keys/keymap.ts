// Every key the page answers, in one map: the handlers ask it which action a key press is, and the
// shortcut sheet lists it, so the two cannot drift. A test over the map proves that no two actions
// that can be reached at the same time share a key.
//
// A single key (a character without Ctrl, Cmd or Alt: `n`, `/`, `?`, `j`) never fires while a
// person types in a field, while an input method composes, inside a widget that takes typed
// characters itself (a menu, a list box, a calendar) or in a dialog, and not at all when the person
// turned single-letter keys off (for a screen reader or voice control). A character matches the
// character typed (`event.key`), however the layout produces it: with Shift, or with AltGr.
//
// A view is two single keys away: `g`, then the view's letter; `g` then `p` goes to the side menu's
// projects. The second key only counts while the first waits (`after`); any other key ends the wait
// and is what it always is.
import { VIEW_LABEL, VIEWS, type View } from "@ttasks/client/today";
import type { MessageId } from "../i18n/intl.tsx";

/**
 * Where an action is reached: `page` anywhere in the page, `go` (a view) anywhere in the page too,
 * `list` on a task's row, `window` in a task's window, `field` in the top field, `composer` in a
 * task's composer. Focus is in one of the last four at a time; `page` and `go` are reached
 * alongside each.
 */
export type KeyScope = "page" | "go" | "list" | "window" | "field" | "composer";

export interface Binding {
  /** `event.key`: one character, or a named key such as `ArrowDown`, `Escape` or `F2`. */
  readonly key: string;
  /** With Ctrl, or Cmd on macOS. */
  readonly mod?: true;
  /** With Shift. A character never says so: the character typed is what counts. */
  readonly shift?: true;
  /** With Alt (Option on macOS). */
  readonly alt?: true;
  /** Pressed while this key waits: `t` after `g`. */
  readonly after?: string;
}

export interface KeyAction {
  readonly id: string;
  readonly scope: KeyScope;
  readonly keys: readonly Binding[];
  /** None for a key that only starts a sequence: the sheet lists the sequences. */
  readonly label?: MessageId;
  /**
   * Also while focus is in a text field: a chord with Ctrl, or the field's own keys. `empty`: only
   * in a field with no text, which has nothing of its own the key could act on.
   */
  readonly inFields?: true | "empty";
}

/** The key that waits for a view's letter, or `p`. */
const GO = "g";

/** Each view's letter after `g`: one a person can guess from its name. */
const VIEW_KEYS = {
  today: "t",
  inbox: "i",
  open: "o",
  // Every letter of "All" and "New" but e is taken: All is everything from a to z.
  all: "z",
  new: "e",
  blocked: "w",
  review: "r",
  backlog: "b",
  routines: "u",
  completed: "c",
  agents: "a",
  activity: "v",
  library: "l",
  trash: "x",
} as const satisfies Readonly<Record<View, string>>;

const GO_TO = VIEWS.map((view) => ({
  id: `go-${view}` as const,
  scope: "go" as const,
  keys: [{ key: VIEW_KEYS[view], after: GO }],
  label: VIEW_LABEL[view],
}));

/**
 * Back and Forward as this system's browsers have them: Cmd+[ and Cmd+] on macOS, Alt and an arrow
 * elsewhere.
 */
const MAC = isMac();
const BACK: Binding = MAC ? { key: "[", mod: true } : { key: "ArrowLeft", alt: true };
const FORWARD: Binding = MAC ? { key: "]", mod: true } : { key: "ArrowRight", alt: true };

export const KEYMAP = [
  { id: "new", scope: "page", keys: [{ key: "n" }], label: "keys.new" },
  {
    id: "search",
    scope: "page",
    keys: [{ key: "/" }, { key: "k", mod: true }],
    label: "keys.search",
    inFields: true,
  },
  { id: "sheet", scope: "page", keys: [{ key: "?" }], label: "keys.sheet" },
  // A field that has just sent what it held, such as quick add after Enter, is empty: Ctrl+Z there
  // takes back what it sent. Once the person types in it, Ctrl+Z is its own again.
  {
    id: "undo",
    scope: "page",
    keys: [{ key: "z", mod: true }],
    label: "keys.undo",
    inFields: "empty",
  },
  {
    id: "redo",
    scope: "page",
    keys: [
      { key: "z", mod: true, shift: true },
      { key: "y", mod: true },
    ],
    label: "keys.redo",
    inFields: "empty",
  },
  { id: "message", scope: "page", keys: [{ key: "F6" }], label: "keys.message", inFields: true },
  { id: "close", scope: "page", keys: [{ key: "Escape" }], label: "keys.close", inFields: true },
  {
    id: "side-menu",
    scope: "page",
    keys: [{ key: "b", mod: true }],
    label: "keys.sideMenu",
    inFields: true,
  },
  // T3 Code's keys for its right panel: Ctrl+Alt (Cmd+Option on macOS) and a letter.
  {
    id: "panel",
    scope: "page",
    keys: [{ key: "b", mod: true, alt: true }],
    label: "keys.panel",
    inFields: true,
  },
  {
    id: "panel-wide",
    scope: "page",
    keys: [{ key: "e", mod: true, alt: true }],
    label: "keys.panelWide",
    inFields: true,
  },
  // From a text field too, as a browser's keys go back from one.
  { id: "back", scope: "page", keys: [BACK], label: "keys.back", inFields: true },
  { id: "forward", scope: "page", keys: [FORWARD], label: "keys.forward", inFields: true },

  { id: "next", scope: "list", keys: [{ key: "j" }, { key: "ArrowDown" }], label: "keys.next" },
  {
    id: "previous",
    scope: "list",
    keys: [{ key: "k" }, { key: "ArrowUp" }],
    label: "keys.previous",
  },
  { id: "first", scope: "list", keys: [{ key: "Home" }], label: "keys.first" },
  { id: "last", scope: "list", keys: [{ key: "End" }], label: "keys.last" },
  { id: "next-group", scope: "list", keys: [{ key: "]" }], label: "keys.nextGroup" },
  { id: "previous-group", scope: "list", keys: [{ key: "[" }], label: "keys.previousGroup" },
  // The title is a button: the browser opens and closes the task on Enter and Space.
  { id: "expand", scope: "list", keys: [{ key: "Enter" }, { key: " " }], label: "keys.expand" },
  { id: "rename", scope: "list", keys: [{ key: "F2" }], label: "keys.rename" },
  {
    id: "open-in-panel",
    scope: "list",
    keys: [{ key: "Enter", mod: true }],
    label: "keys.openInPanel",
  },
  // The row's menu, as a right click opens it: Windows' and Linux's keys for a context menu.
  {
    id: "menu",
    scope: "list",
    keys: [{ key: "F10", shift: true }, { key: "ContextMenu" }],
    label: "keys.menu",
  },
  // A Mac's keyboard has no Delete key: Cmd+Backspace is its Finder's.
  {
    id: "trash",
    scope: "list",
    keys: [{ key: "Delete" }, { key: "Backspace", mod: true }],
    label: "keys.trash",
  },

  // The list's own keys for its next and previous row: the window walks the list beneath it.
  { id: "next-task", scope: "window", keys: [{ key: "j" }], label: "keys.nextTask" },
  { id: "previous-task", scope: "window", keys: [{ key: "k" }], label: "keys.previousTask" },
  // c for comment, as in Todoist's task view: a note is what is written most in a window.
  { id: "compose", scope: "window", keys: [{ key: "c" }], label: "keys.compose" },

  { id: "add", scope: "field", keys: [{ key: "Enter" }], label: "keys.add", inFields: true },
  {
    id: "add-in-window",
    scope: "field",
    keys: [{ key: "Enter", mod: true }],
    label: "keys.addInWindow",
    inFields: true,
  },
  {
    id: "results",
    scope: "field",
    keys: [{ key: "ArrowDown" }],
    label: "keys.results",
    inFields: true,
  },
  {
    id: "suggestion",
    scope: "field",
    keys: [{ key: "Tab" }],
    label: "keys.suggestion",
    inFields: true,
  },

  // Shift+Enter is the field's own new line.
  { id: "note", scope: "composer", keys: [{ key: "Enter" }], label: "keys.note", inFields: true },
  {
    id: "run-first",
    scope: "composer",
    keys: [{ key: "Enter", mod: true }],
    label: "keys.runFirst",
    inFields: true,
  },
  {
    id: "open-first",
    scope: "composer",
    keys: [{ key: "Enter", mod: true, shift: true }],
    label: "keys.openFirst",
    inFields: true,
  },

  { id: "go", scope: "go", keys: [{ key: GO }] },
  ...GO_TO,
  { id: "go-projects", scope: "go", keys: [{ key: "p", after: GO }], label: "keys.projects" },
] as const satisfies readonly KeyAction[];

export type ActionId = (typeof KEYMAP)[number]["id"];

/** The action that goes to `view`. */
export const goTo = (view: View): ActionId => `go-${view}`;

/** The view an action goes to, if it is one of `g`'s. */
export const viewOf = (id: ActionId | undefined): View | undefined =>
  VIEWS.find((view) => goTo(view) === id);

/** A single key: one character typed without Ctrl, Cmd or Alt. */
export const isSingle = (binding: Binding): boolean =>
  binding.mod !== true && binding.alt !== true && binding.key.length === 1 && binding.key !== " ";

/** What a key press is, as the map reads it (a DOM KeyboardEvent, or a test's object). */
export interface KeyPress {
  readonly key: string;
  /** The physical key: `KeyB` whatever the layout types there. */
  readonly code?: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly isComposing?: boolean;
  readonly keyCode?: number;
  readonly target?: EventTarget | null;
  getModifierState?(key: string): boolean;
}

/** Whether `press` is a key of an input method's composition (229: Chromium's "Process"). */
export const composing = (press: KeyPress): boolean =>
  press.isComposing === true || press.keyCode === 229;

/**
 * Whether `press` holds the command key: Ctrl, or Cmd alone on macOS, where Control and a letter
 * edit text (Control+B moves the caret back a character). AltGr reports Ctrl and Alt on Windows: it
 * types characters, it is not a command. Every key with Ctrl in it asks this.
 */
export function commandHeld(
  press: Pick<KeyPress, "ctrlKey" | "metaKey" | "getModifierState">,
): boolean {
  if (press.getModifierState?.("AltGraph") === true) return false;
  return MAC ? press.metaKey : press.ctrlKey || press.metaKey;
}

/**
 * Whether `press` is `binding`, a letter with Ctrl and Alt (Cmd and Option on macOS). A layout that
 * types a character on the letter's key with them (Option+B is ∫) still gives the key, except in a
 * field outside macOS, where Ctrl+Alt is how such a layout types it (é on Ctrl+Alt+E).
 */
function matchesModAlt(press: KeyPress, binding: Binding, field: boolean): boolean {
  if (!commandHeld(press) || !press.altKey || (MAC && press.ctrlKey)) return false;
  if ((binding.shift === true) !== press.shiftKey) return false;
  const key = press.key.toLowerCase();
  if (key === binding.key) return true;
  const typed = press.key.length === 1 && !/^[a-z]$/u.test(key);
  return typed && press.code === `Key${binding.key.toUpperCase()}` && (MAC || !field);
}

/** Whether `press` is `binding`. */
function matches(press: KeyPress, binding: Binding, field: boolean): boolean {
  if (binding.mod === true && binding.alt === true) return matchesModAlt(press, binding, field);
  const altGr = press.getModifierState?.("AltGraph") === true;
  const mod = commandHeld(press);
  // On macOS a press with Control is no command.
  const alt = !altGr && press.altKey;
  const control = MAC && press.ctrlKey;
  if (isSingle(binding)) return !mod && !alt && !control && press.key === binding.key;
  if (control || (binding.mod === true) !== mod || (binding.alt === true) !== alt) return false;
  if ((binding.shift === true) !== press.shiftKey) return false;
  return binding.mod === true
    ? press.key.toLowerCase() === binding.key.toLowerCase()
    : press.key === binding.key;
}

const TYPED_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color"]);

/** Widgets that take typed characters and arrows themselves: type-ahead, a calendar's grid. */
const OWN_KEYS =
  '[role="menu"], [role="menubar"], [role="listbox"], [role="grid"], [role="tree"], ' +
  '[role="combobox"], [role="spinbutton"], [role="slider"], [role="textbox"]';

/** Whether focus is where a person types: a text field, or a widget that takes characters. */
function inField(target: EventTarget | null | undefined): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement && !TYPED_INPUTS.has(target.type)) return true;
  return target.closest(OWN_KEYS) !== null;
}

const isBox = (target: unknown): target is HTMLInputElement | HTMLTextAreaElement =>
  (typeof HTMLInputElement !== "undefined" && target instanceof HTMLInputElement) ||
  (typeof HTMLTextAreaElement !== "undefined" && target instanceof HTMLTextAreaElement);

/** What each text box held after the person's last input in it. */
const typed = new WeakMap<HTMLInputElement | HTMLTextAreaElement, string>();

/** Keeps what a text box holds after the person's input: the page hears every `input` with it. */
export function noteInput(event: Event): void {
  if (isBox(event.target)) noteTyped(event.target, event.target.value);
}

/** The person's input that the page puts in a box itself, such as a paste it splits. */
export function noteTyped(box: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  typed.set(box, value);
}

/**
 * Whether `press` is in a text box with nothing of the person's to undo: no text, and not emptied
 * by their own hand. A box the page emptied as it sent what it held qualifies; one the person
 * emptied keeps Ctrl+Z for their words.
 */
function empty(press: KeyPress): boolean {
  const target = press.target;
  return isBox(target) && target.value === "" && typed.get(target) !== "";
}

/**
 * Whether focus is in a modal dialog (the sheet, the narrow layout's menu): the page waits. A
 * window that shows a task (`data-window`) is where the person works: the page's keys stay theirs.
 */
function inModal(target: EventTarget | null | undefined): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  const dialog = target.closest('[aria-modal="true"], [role="dialog"], [role="alertdialog"]');
  return dialog !== null && !dialog.hasAttribute("data-window");
}

/**
 * Whether a window is over the page (window/Window.tsx): the page under it waits, wherever the focus
 * is, also in the moment a text box that closed in the window leaves the focus nowhere.
 */
export function windowOver(): boolean {
  return typeof document !== "undefined" && document.querySelector("[data-window]") !== null;
}

/**
 * The action `press` is in `scope`, or undefined. `singleKeys` is the person's setting: off, no
 * single key is anything. `after` is the key that waits for a second one, if one does.
 */
export function actionOf(
  press: KeyPress,
  scope: KeyScope,
  singleKeys: boolean,
  after?: string,
): ActionId | undefined {
  if (composing(press)) return undefined;
  const modal = inModal(press.target);
  if ((scope === "page" || scope === "go") && modal) return undefined;
  const field = modal || inField(press.target);
  for (const action of KEYMAP as readonly KeyAction[]) {
    if (action.scope !== scope) continue;
    for (const binding of action.keys) {
      if (binding.after !== undefined && binding.after !== after) continue;
      if (!matches(press, binding, field)) continue;
      if (isSingle(binding) && (!singleKeys || field)) continue;
      if (field && action.inFields !== true && !(action.inFields === "empty" && empty(press))) {
        continue;
      }
      return action.id as ActionId;
    }
  }
  return undefined;
}

/**
 * Whether `press` is one of the keys of `id`, wherever focus is: for a key a part of the page
 * answers inside itself, such as Escape closing what is open.
 */
export function is(press: KeyPress, id: ActionId): boolean {
  if (composing(press)) return false;
  const action = (KEYMAP as readonly KeyAction[]).find((a) => a.id === id);
  return action?.keys.some((binding) => matches(press, binding, inField(press.target))) ?? false;
}

/** The actions a view offers: the page's, and those of the parts it shows. */
export function actionsIn(
  scopes: readonly KeyScope[],
  singleKeys: boolean,
): (KeyAction & { readonly label: MessageId })[] {
  return (KEYMAP as readonly KeyAction[]).flatMap((action) => {
    if (!scopes.includes(action.scope) || action.label === undefined) return [];
    const keys = action.keys.filter((binding) => singleKeys || !isSingle(binding));
    return keys.length === 0 ? [] : [{ ...action, label: action.label, keys }];
  });
}

/** The bindings of one action, as the sheet and a tooltip name them. */
export function keysOf(id: ActionId, singleKeys: boolean): readonly Binding[] {
  const action = (KEYMAP as readonly KeyAction[]).find((a) => a.id === id);
  return (action?.keys ?? []).filter((binding) => singleKeys || !isSingle(binding));
}

/** `aria-keyshortcuts`' form of a binding: `Control+K`, `Shift+?` is just `?`. */
export function ariaKeys(bindings: readonly Binding[], mac: boolean): string | undefined {
  const named: Readonly<Record<string, string>> = { " ": "Space" };
  const parts = bindings.map((binding) =>
    [
      ...(binding.mod === true ? [mac ? "Meta" : "Control"] : []),
      ...(binding.alt === true ? ["Alt"] : []),
      ...(binding.shift === true ? ["Shift"] : []),
      named[binding.key] ??
        (binding.mod === true && binding.key.length === 1
          ? binding.key.toUpperCase()
          : binding.key),
    ].join("+"),
  );
  return parts.length === 0 ? undefined : parts.join(" ");
}

/** Whether this machine is a Mac: Cmd stands where Ctrl does. */
export function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform;
  return /mac|iphone|ipad/i.test(platform);
}

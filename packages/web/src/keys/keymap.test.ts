// @vitest-environment happy-dom
//
// The keymap the page's handlers ask and the shortcut sheet lists: no two actions that can be
// reached at once share a key, no chord a browser keeps for itself is taken, a single key fires
// only where a person is not typing, and only while single-letter keys are on, and a view is `g`
// and its letter.
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  actionOf,
  noteInput,
  noteTyped,
  actionsIn,
  ariaKeys,
  isSingle,
  KEYMAP,
  type Binding,
  type KeyAction,
  type KeyPress,
  type KeyScope,
  goTo,
  viewOf,
  windowOver,
} from "./keymap.ts";
import { VIEWS } from "@ttasks/client/today";

const SCOPES: readonly KeyScope[] = ["page", "go", "list", "window", "field", "composer"];
const ACTIONS = KEYMAP as readonly KeyAction[];

/**
 * Focus is in one of list, window, field and composer at a time, but for a composer, which stands
 * in a window; the page's keys with each, and the views' with each but a window's, as `g` does
 * not wait while a window is over the page.
 */
const pair = (a: KeyScope, b: KeyScope, x: KeyScope, y: KeyScope) =>
  (a === x && b === y) || (a === y && b === x);
const inWindow = (scope: KeyScope) => scope === "window" || scope === "composer";
const reaches = (scope: KeyScope, other: KeyScope) =>
  scope === "page" || (scope === "go" && !inWindow(other));
const together = (a: KeyScope, b: KeyScope): boolean =>
  a === b || reaches(a, b) || reaches(b, a) || pair(a, b, "window", "composer");

/** The key press that types `binding`, on `target`. */
function press(binding: Binding, target: EventTarget | null = document.body, extra = {}): KeyPress {
  return {
    key: binding.mod === true && binding.shift === true ? binding.key.toUpperCase() : binding.key,
    ctrlKey: binding.mod === true,
    metaKey: false,
    altKey: binding.alt === true,
    // `?` takes Shift on most layouts; the character is what counts.
    shiftKey: binding.shift === true || binding.key === "?",
    target,
    ...extra,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("[A7.3.12.m5-11.keymap] one keymap: no key does two things, and single keys never fire while a person types", () => {
  test("no two actions reached at the same time share a key, under the handlers' own matcher", () => {
    for (const action of ACTIONS) {
      for (const binding of action.keys) {
        for (const scope of SCOPES) {
          if (!together(scope, action.scope)) continue;
          // On a row, the row's keys are asked; in the field, the field's; the page's everywhere.
          const target = document.body;
          const found = actionOf(press(binding, target), scope, true, binding.after);
          const expected = scope === action.scope ? action.id : undefined;
          // Keys of `expand` are the title button's own: the list's handler only names them.
          expect(found, `${action.id} ${JSON.stringify(binding)} in ${scope}`).toBe(expected);
        }
      }
    }
    // The same rule read off the map itself: every pair of actions reachable together.
    const same = (a: Binding, b: Binding) =>
      a.after === b.after &&
      (isSingle(a) && isSingle(b)
        ? a.key === b.key
        : a.key.toLowerCase() === b.key.toLowerCase() &&
          (a.mod === true) === (b.mod === true) &&
          (a.alt === true) === (b.alt === true) &&
          (a.shift === true) === (b.shift === true));
    const clashes: string[] = [];
    ACTIONS.forEach((a, i) => {
      ACTIONS.slice(i + 1).forEach((b) => {
        if (!together(a.scope, b.scope)) return;
        for (const x of a.keys)
          for (const y of b.keys) if (same(x, y)) clashes.push(`${a.id}/${b.id}: ${x.key}`);
      });
    });
    expect(clashes).toEqual([]);
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(ACTIONS.length);
  });

  test("no chord a browser keeps for itself, and none that leaves the page", () => {
    const reserved = ["t", "w", "n", "Tab", "l", "r", "f", "p", "s", "q"];
    const chords = ACTIONS.flatMap((a) => a.keys.filter((b) => b.mod === true));
    expect(chords.filter((b) => reserved.includes(b.key))).toEqual([]);
  });

  test("a single key fires outside fields, with the character typed however it is made", () => {
    const n = { key: "n" };
    expect(actionOf(press(n), "page", true)).toBe("new");
    expect(actionOf(press({ key: "/" }), "page", true)).toBe("search");
    expect(actionOf(press({ key: "?" }), "page", true)).toBe("sheet");
    // AltGr types `[` on many layouts: Windows reports it as Ctrl and Alt.
    const altGr = {
      ctrlKey: true,
      altKey: true,
      getModifierState: (k: string) => k === "AltGraph",
    };
    expect(actionOf(press({ key: "[" }, document.body, altGr), "list", true)).toBe(
      "previous-group",
    );
    // A focused button, a checkbox and a radio button are not fields.
    for (const html of [
      "<button>Star</button>",
      '<input type="checkbox">',
      '<div role="radiogroup"><input type="radio"></div>',
    ]) {
      document.body.innerHTML = html;
      const target = document.body.querySelector("button, input");
      expect(actionOf(press(n, target), "page", true), html).toBe("new");
    }
  });

  test("a single key never fires in a field, a composition, a typing widget, a dialog, with a modifier, or when turned off", () => {
    const fields = [
      '<input type="text">',
      '<input type="search">',
      "<textarea></textarea>",
      '<div contenteditable="true"></div>',
      "<select><option>a</option></select>",
      '<div role="menu"><div role="menuitem" tabindex="0">a</div></div>',
      '<div role="listbox"><div role="option" tabindex="0">a</div></div>',
      '<div role="grid"><div role="gridcell" tabindex="0">1</div></div>',
      '<div role="dialog"><button>Close</button></div>',
    ];
    for (const html of fields) {
      document.body.innerHTML = html;
      const target = document.body.querySelector(
        "input, textarea, [contenteditable], select, [tabindex], button",
      );
      for (const key of ["n", "/", "?"]) {
        expect(actionOf(press({ key }, target), "page", true), `${key} in ${html}`).toBeUndefined();
      }
      expect(actionOf(press({ key: "j" }, target), "list", true), html).toBeUndefined();
    }
    const n = { key: "n" };
    expect(actionOf(press(n, document.body, { isComposing: true }), "page", true)).toBeUndefined();
    expect(actionOf(press(n, document.body, { keyCode: 229 }), "page", true)).toBeUndefined();
    for (const held of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(actionOf(press(n, document.body, held), "page", true), JSON.stringify(held)).toBe(
        undefined,
      );
    }
    // Turned off: no single key anywhere; arrows and chords still work.
    for (const action of ACTIONS) {
      for (const binding of action.keys) {
        const found = actionOf(press(binding), action.scope, false, binding.after);
        if (isSingle(binding)) expect(found, `${action.id} ${binding.key}`).toBeUndefined();
        else if (action.inFields === true || action.scope !== "field")
          expect(found).toBe(action.id);
      }
    }
  });

  test("g, then a view's letter, goes to that view; a letter alone, or after any other key, is what it always is", () => {
    const g = { key: "g" };
    expect(actionOf(press(g), "go", true)).toBe("go");
    for (const view of VIEWS) {
      const letter = ACTIONS.find((a) => a.id === goTo(view))?.keys[0]?.key;
      expect(letter, view).toMatch(/^[a-z]$/u);
      const key = { key: letter ?? "" };
      expect(viewOf(actionOf(press(key), "go", true, "g")), view).toBe(view);
      // Without the g, or after another key, the letter goes nowhere.
      expect(actionOf(press(key), "go", true), view).toBeUndefined();
      expect(actionOf(press(key), "go", true, "x"), view).toBeUndefined();
    }
    // After g, a key of the page's is still the page's.
    expect(actionOf(press({ key: "n" }), "go", true, "g")).toBeUndefined();
    expect(actionOf(press({ key: "n" }), "page", true)).toBe("new");
    // Where a person types, in a dialog, or with single keys off: neither g nor its letter.
    for (const html of ['<input type="text">', '<div role="menu" tabindex="0"></div>']) {
      document.body.innerHTML = html;
      const target = document.body.firstElementChild;
      expect(actionOf(press(g, target), "go", true), html).toBeUndefined();
      expect(actionOf(press({ key: "t" }, target), "go", true, "g"), html).toBeUndefined();
    }
    document.body.innerHTML = '<div role="dialog" aria-modal="true"><button>x</button></div>';
    expect(actionOf(press(g, document.body.querySelector("button")), "go", true)).toBeUndefined();
    expect(actionOf(press(g), "go", false)).toBeUndefined();
    expect(actionOf(press({ key: "t" }), "go", false, "g")).toBeUndefined();
    // g p: the side menu's projects.
    expect(actionOf(press({ key: "p" }), "go", true, "g")).toBe("go-projects");
    expect(viewOf("go-projects")).toBeUndefined();
    // The sheet lists the views and the projects, not the g alone.
    const listed = actionsIn(["go"], true).map((a) => a.id);
    expect(listed).toEqual([...VIEWS.map(goTo), "go-projects"]);
    expect(actionsIn(["go"], false)).toEqual([]);
  });

  test("chords work in fields only where the field has no use for them, and Undo in an empty one", () => {
    document.body.innerHTML = '<input type="text">';
    const field = document.body.querySelector("input");
    // Ctrl+K searches from anywhere; Ctrl+Z is the field's own undo of the person's words. Empty
    // and never typed in, or emptied by the page as it sent them (quick add after Enter), it has
    // none: Undo and Redo are the page's. Emptied by the person's hand, Ctrl+Z brings back theirs.
    if (field === null) throw new Error("no field");
    const type = (value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    document.addEventListener("input", noteInput);
    const z = () => actionOf(press({ key: "z", mod: true }, field), "page", true);
    const y = () => actionOf(press({ key: "y", mod: true }, field), "page", true);
    expect(actionOf(press({ key: "k", mod: true }, field), "page", true)).toBe("search");
    expect([z(), y()]).toEqual(["undo", "redo"]);
    type("Buy");
    expect([z(), y()]).toEqual([undefined, undefined]);
    field.value = "";
    expect([z(), y()]).toEqual(["undo", "redo"]);
    type("Buy milk");
    type("");
    expect([z(), y()]).toEqual([undefined, undefined]);
    // A paste the page splits itself is the person's input too: sent and emptied, Undo is the page's.
    noteTyped(field, "Buy milk");
    expect([z(), y()]).toEqual(["undo", "redo"]);
    document.removeEventListener("input", noteInput);
    expect(actionOf(press({ key: "z", mod: true }), "page", true)).toBe("undo");
    expect(actionOf(press({ key: "z", mod: true, shift: true }), "page", true)).toBe("redo");
    // Cmd on macOS.
    const cmd = { key: "k", ctrlKey: false, metaKey: true };
    expect(actionOf(press({ key: "k", mod: true }, document.body, cmd), "page", true)).toBe(
      "search",
    );
    // In the narrow layout's menu or the sheet, the page waits.
    document.body.innerHTML = '<div role="dialog" aria-modal="true"><button>x</button></div>';
    const inside = document.body.querySelector("button");
    expect(actionOf(press({ key: "k", mod: true }, inside), "page", true)).toBeUndefined();
    // In a task's window, where the person works, Undo and Redo are the page's.
    document.body.innerHTML =
      '<div role="dialog" aria-modal="true" data-window=""><button>x</button></div>';
    const working = document.body.querySelector("button");
    expect(actionOf(press({ key: "z", mod: true }, working), "page", true)).toBe("undo");
    expect(windowOver()).toBe(true);
  });

  test("in a task's composer: Enter saves a note, Shift+Enter is a new line, Ctrl+Enter runs, Ctrl+Shift+Enter opens, and a composition keeps its Enter", () => {
    document.body.innerHTML = "<textarea></textarea>";
    const field = document.body.querySelector("textarea");
    const enter = { key: "Enter" };
    expect(actionOf(press(enter, field), "composer", true)).toBe("note");
    expect(actionOf(press(enter, field), "composer", false)).toBe("note");
    expect(actionOf(press(enter, field, { shiftKey: true }), "composer", true)).toBeUndefined();
    expect(actionOf(press(enter, field, { altKey: true }), "composer", true)).toBeUndefined();
    expect(actionOf(press({ key: "Enter", mod: true }, field), "composer", true)).toBe("run-first");
    expect(actionOf(press(enter, field, { metaKey: true, ctrlKey: false }), "composer", true)).toBe(
      "run-first",
    );
    expect(actionOf(press({ key: "Enter", mod: true, shift: true }, field), "composer", true)).toBe(
      "open-first",
    );
    expect(
      actionOf(
        press({ key: "Enter", mod: true, shift: true }, field, { isComposing: true }),
        "composer",
        true,
      ),
    ).toBeUndefined();
    // The Enter that ends an input method's composition is the composition's.
    expect(actionOf(press(enter, field, { isComposing: true }), "composer", true)).toBeUndefined();
    expect(actionOf(press(enter, field, { keyCode: 229 }), "composer", true)).toBeUndefined();
    expect(
      actionOf(press({ key: "Enter", mod: true }, field, { isComposing: true }), "composer", true),
    ).toBeUndefined();
  });

  test("on macOS Cmd is the command key: Control and Option keep editing a text field", async () => {
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
    vi.resetModules();
    const mac = await import("./keymap.ts");
    Reflect.deleteProperty(navigator, "platform");
    document.body.innerHTML = '<input type="text">';
    const field = document.body.querySelector("input");
    const on = (key: string, held: Partial<KeyPress>) =>
      mac.actionOf(
        {
          key,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          target: field,
          ...held,
        },
        "page",
        true,
      );
    expect(on("b", { metaKey: true })).toBe("side-menu");
    expect(on("[", { metaKey: true })).toBe("back");
    // Control+B moves the caret back a character, Option+Left a word.
    expect(on("b", { ctrlKey: true })).toBeUndefined();
    expect(on("ArrowLeft", { altKey: true })).toBeUndefined();
    expect(on("ArrowRight", { altKey: true })).toBeUndefined();
    // Ctrl+Enter where a field decides it itself (a reply, the new task's description) too.
    expect(mac.commandHeld({ ctrlKey: false, metaKey: true })).toBe(true);
    expect(mac.commandHeld({ ctrlKey: true, metaKey: false })).toBe(false);
  });

  test("[A7.3.12.panel.keys] the panel's Ctrl+Alt keys match as T3 Code matches them", async () => {
    document.body.innerHTML = '<input type="text">';
    const field = document.body.querySelector("input");
    const at = (keymap: Pick<typeof import("./keymap.ts"), "actionOf">, held: Partial<KeyPress>) =>
      keymap.actionOf(
        {
          key: "b",
          code: "KeyB",
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          target: field,
          ...held,
        },
        "page",
        true,
      );
    const here = { actionOf };
    expect(at(here, { ctrlKey: true, altKey: true })).toBe("panel");
    expect(at(here, { key: "e", code: "KeyE", ctrlKey: true, altKey: true })).toBe("panel-wide");
    // Shift or a missing Alt is another key.
    expect(at(here, { ctrlKey: true, altKey: true, shiftKey: true })).toBeUndefined();
    expect(at(here, { ctrlKey: true })).toBe("side-menu");
    // A press with AltGr is never a command.
    const altGr = (k: string) => k === "AltGraph";
    expect(at(here, { ctrlKey: true, altKey: true, getModifierState: altGr })).toBeUndefined();
    // Ctrl+Alt+E types "é" on some layouts, with or without AltGr's flag: in a field it types;
    // elsewhere the physical key decides.
    const e = { key: "é", code: "KeyE", ctrlKey: true, altKey: true };
    expect(at(here, e)).toBeUndefined();
    expect(at(here, { ...e, target: document.body })).toBe("panel-wide");

    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
    vi.resetModules();
    const mac = await import("./keymap.ts");
    Reflect.deleteProperty(navigator, "platform");
    // Option+B types "∫" on a Mac: the key is still the B.
    expect(at(mac, { key: "∫", metaKey: true, altKey: true })).toBe("panel");
    expect(at(mac, { key: "∫", metaKey: true, altKey: true, target: document.body })).toBe("panel");
    expect(at(mac, { metaKey: true, altKey: true })).toBe("panel");
    // Control and Option is not Cmd and Option.
    expect(at(mac, { key: "∫", ctrlKey: true, altKey: true })).toBeUndefined();
  });

  test("the sheet lists what works: without single keys, an action keeps only its other keys", () => {
    const on = actionsIn(["page", "list"], true).map((a) => a.id);
    expect(on).toEqual(expect.arrayContaining(["new", "search", "sheet", "next", "rename"]));
    const off = actionsIn(["page", "list"], false);
    expect(off.map((a) => a.id)).not.toContain("new");
    expect(off.map((a) => a.id)).not.toContain("next-group");
    expect(off.find((a) => a.id === "search")?.keys).toEqual([{ key: "k", mod: true }]);
    expect(off.find((a) => a.id === "next")?.keys).toEqual([{ key: "ArrowDown" }]);
    expect(ariaKeys([{ key: "/" }, { key: "k", mod: true }], false)).toBe("/ Control+K");
    expect(ariaKeys([{ key: "k", mod: true }], true)).toBe("Meta+K");
    expect(ariaKeys([{ key: "Enter", mod: true }], false)).toBe("Control+Enter");
  });
});

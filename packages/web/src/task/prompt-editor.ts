// The prompt bar's editor: plain text in one block, new lines and all, with one kind of inline
// node, a file's chip. ProseMirror keeps the caret, the selection, undo and input methods; this
// module says what the text is. The text it gives out is the draft's: a chip is
// `[](attachment:<slot>)` (files/attach.ts), and a text read in turns each such reference to a file
// the bar holds back into its chip. A chip copied goes as its file's ID to another box, which makes
// a chip of it only when it holds that file, and as its file's name to any other program.
import { DOMSerializer, Fragment, Schema, Slice, type Node } from "prosemirror-model";
import { AllSelection, EditorState, Plugin, Selection, type Transaction } from "prosemirror-state";
import { EditorView, type NodeView } from "prosemirror-view";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { fileReferences } from "@ttasks/contracts/file-references";
import { chipText, pastedFiles } from "../files/attach.ts";
import { composing } from "../keys/keymap.ts";

/** A chip in the text: the element its face is drawn in (PromptField), and its file's slot. */
export interface ChipPlace {
  /** Its own, among every chip: a file's chip can stand twice. */
  readonly id: number;
  readonly dom: HTMLElement;
  readonly slot: number;
}

let chipsMade = 0;

/** A file a chip names: its own ID, and its name. */
export interface ChipName {
  readonly id: string;
  readonly name: string;
}

/** The files the bar holds, by their slots: a reference to one of them is its chip. */
type Files = ReadonlyMap<number, ChipName>;

export interface EditorOptions {
  readonly value: string;
  readonly files: Files;
  readonly editable: boolean;
  /** The text holds still: what the person does changes nothing in it. */
  readonly still: boolean;
  readonly label: string;
  readonly placeholder: string | undefined;
  readonly maxLength: number | undefined;
  /** The class names of the field and its chips. */
  readonly styles: { readonly field: string; readonly chip: string };
  readonly onChange: (text: string) => void;
  /** The chips the text holds now, in no order. */
  readonly onChips: (chips: readonly ChipPlace[]) => void;
  /** A key pressed, never while an input method composes: one it prevents is the caller's. */
  readonly onKeyDown: (event: KeyboardEvent) => void;
  /**
   * Files pasted: the slots of those whose chips go at the caret. `room` says whether their chips
   * fit in the text's length; without it they stand above the text alone.
   */
  readonly onPaste: (files: File[], room: boolean) => readonly number[];
}

const schema = new Schema({
  nodes: {
    doc: { content: "line" },
    // New lines kept. What is pasted or dropped in is read as plain text (#paste, #drop), but for
    // chips copied from a box, which ProseMirror reads.
    line: {
      content: "inline*",
      whitespace: "pre",
      toDOM: () => ["div", 0],
      parseDOM: [{ tag: "div" }],
    },
    text: { group: "inline" },
    file: {
      group: "inline",
      inline: true,
      atom: true,
      selectable: true,
      draggable: false,
      // `id` and `name` only on a chip pasted in, until it is read as one of this box's own.
      attrs: {
        slot: { validate: "number" },
        id: { default: "", validate: "string" },
        name: { default: "", validate: "string" },
      },
      leafText: (node) => chipText(node.attrs["slot"] as number),
      parseDOM: [
        {
          tag: "span[data-ttasks-file]",
          getAttrs: (dom) => ({
            slot: 0,
            id: dom.dataset["ttasksFile"] ?? "",
            name: dom.textContent,
          }),
        },
      ],
    },
  },
});

const fileOf = (node: Node | null | undefined): number | undefined =>
  node?.type === schema.nodes.file ? (node.attrs["slot"] as number) : undefined;

/** The text a document holds, each chip as its reference, or as what `chip` makes of its slot. */
function textOf(doc: Node, chip: (slot: number) => string = chipText): string {
  let text = "";
  doc.descendants((node) => {
    if (node.isText) text += node.text ?? "";
    const slot = fileOf(node);
    if (slot !== undefined) text += chip(slot);
    return true;
  });
  return text;
}

/** `text` as the line's content: each reference to a file in `known` is its chip. */
function contentOf(text: string, known: Files): Fragment {
  const nodes: Node[] = [];
  let at = 0;
  const words = (to: number) => {
    if (to > at) nodes.push(schema.text(text.slice(at, to)));
  };
  for (const { at: start, end, target } of fileReferences(text)) {
    const slot = /^\d+$/u.test(target) ? Number(target) : undefined;
    if (slot === undefined || !known.has(slot)) continue;
    words(start);
    nodes.push(schema.nodes.file.create({ slot }));
    at = end;
  }
  words(text.length);
  return Fragment.from(nodes);
}

const chipsIn = (doc: Node): number => {
  let chips = 0;
  doc.descendants((node) => {
    if (fileOf(node) !== undefined) chips += 1;
  });
  return chips;
};

const docOf = (text: string, known: Files): Node =>
  schema.nodes.doc.create(null, schema.nodes.line.create(null, contentOf(text, known)));

/** `content` with each node `to` maps, at any depth; a node it maps to none goes. */
function mapNodes(content: Fragment, to: (node: Node) => Node | undefined): Fragment {
  const nodes: Node[] = [];
  content.forEach((node) => {
    const mapped = node.isLeaf ? to(node) : node.copy(mapNodes(node.content, to));
    if (mapped !== undefined) nodes.push(mapped);
  });
  return Fragment.from(nodes);
}

/** Puts `content` in place of the selection, the caret after it, as typing does. */
const put = (state: EditorState, content: Fragment): Transaction =>
  state.tr.replaceSelection(new Slice(content, 0, 0)).scrollIntoView();

/** Backspace or Delete: a selection goes whole, a chip beside the caret as a letter would. */
const erase =
  (forward: boolean) =>
  (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const { $from, empty } = state.selection;
    if (!empty) {
      dispatch?.(state.tr.deleteSelection().scrollIntoView());
      return true;
    }
    const node = forward ? $from.nodeAfter : $from.nodeBefore;
    if (fileOf(node) === undefined || node === null) return false;
    const from = forward ? $from.pos : $from.pos - node.nodeSize;
    dispatch?.(state.tr.delete(from, from + node.nodeSize).scrollIntoView());
    return true;
  };

/**
 * The page's keys that ProseMirror would take: it prevents Escape's default, and Ctrl+B's (Cmd+B
 * on macOS) against the browser's bold. The window closes on Escape, and the side menu toggles on
 * Ctrl+B, each only when the key is left alone.
 */
const pagesKey = (event: KeyboardEvent): boolean =>
  event.key === "Escape" ||
  ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "b");

const newLine = (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
  dispatch?.(state.tr.insertText("\n").scrollIntoView());
  return true;
};

/** A chip: an element of its own, which PromptField draws the file's face in. */
class Chip implements NodeView, ChipPlace {
  readonly id = (chipsMade += 1);
  readonly dom: HTMLElement;
  readonly slot: number;
  readonly #editor: PromptEditor;

  constructor(node: Node, editor: PromptEditor) {
    this.#editor = editor;
    this.slot = node.attrs["slot"] as number;
    this.dom = document.createElement("span");
    this.dom.contentEditable = "false";
    this.dom.dataset["part"] = "prompt-file";
    this.dom.dataset["slot"] = String(this.slot);
    this.dom.className = editor.options.styles.chip;
    editor.placed(this, true);
  }

  update(node: Node): boolean {
    return fileOf(node) === this.slot;
  }

  selectNode(): void {
    this.dom.dataset["selected"] = "";
  }

  deselectNode(): void {
    delete this.dom.dataset["selected"];
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.#editor.placed(this, false);
  }
}

/** A change the editor makes from outside, which neither holding still nor the length refuses. */
const OUTSIDE = "outside";

/** The editor in `host`, which it takes for its own: nothing else draws in it. */
export class PromptEditor {
  readonly view: EditorView;
  readonly #chips = new Set<ChipPlace>();
  #told = false;
  files: Files;
  /** The text last given out or taken in: a value equal to it is this editor's own. */
  #text: string;

  options: EditorOptions;

  constructor(host: HTMLElement, options: EditorOptions) {
    this.options = options;
    this.files = options.files;
    this.#text = options.value;
    const fits = (tr: Transaction): boolean => {
      if (!tr.docChanged || tr.getMeta(OUTSIDE) === true) return true;
      if (this.options.still) return false;
      const most = this.options.maxLength;
      if (most === undefined) return true;
      const after = textOf(tr.doc).length;
      return after <= most || after <= textOf(tr.before).length;
    };
    const nameOf = (slot: number): string => this.options.files.get(slot)?.name ?? "";
    const clipboard = new DOMSerializer(
      {
        ...DOMSerializer.nodesFromSchema(schema),
        file: (node) => [
          "span",
          { "data-ttasks-file": this.options.files.get(node.attrs["slot"] as number)?.id ?? "" },
          nameOf(node.attrs["slot"] as number),
        ],
      },
      DOMSerializer.marksFromSchema(schema),
    );
    this.view = new EditorView(
      { mount: host },
      {
        state: EditorState.create({
          doc: docOf(options.value, options.files),
          plugins: [
            new Plugin({ filterTransaction: fits }),
            history(),
            keymap({
              "Mod-z": undo,
              "Shift-Mod-z": redo,
              "Mod-y": redo,
              "Mod-a": (state, dispatch) => {
                dispatch?.(state.tr.setSelection(new AllSelection(state.doc)));
                return true;
              },
              Backspace: erase(false),
              Delete: erase(true),
              Enter: newLine,
              "Shift-Enter": newLine,
            }),
          ],
        }),
        editable: () => this.options.editable,
        attributes: (state) => this.#attributes(state),
        nodeViews: { file: (node) => new Chip(node, this) },
        dispatchTransaction: (tr) => {
          this.view.updateState(this.view.state.apply(tr));
          if (!tr.docChanged) return;
          const text = textOf(this.view.state.doc);
          if (text === this.#text) return;
          this.#text = text;
          this.options.onChange(text);
        },
        handleDOMEvents: { keydown: (_view, event) => pagesKey(event) },
        handleKeyDown: (_view, event) => {
          if (composing(event)) return false;
          this.options.onKeyDown(event);
          return event.defaultPrevented;
        },
        handlePaste: (view, event) => this.#paste(view, event),
        handleDrop: (view, event, _slice, moved) => this.#drop(view, event, moved),
        clipboardSerializer: clipboard,
        clipboardTextSerializer: (slice) =>
          textOf(schema.nodes.doc.create(null, slice.content), nameOf),
        // A chip from a box: this box's own file again, or its name as text.
        transformPasted: (slice) => {
          const content = mapNodes(slice.content, (node) => {
            if (node.type !== schema.nodes.file) return node;
            const id = node.attrs["id"] as string;
            const name = node.attrs["name"] as string;
            const slot = [...this.files].find(([, file]) => file.id === id)?.[0];
            if (slot !== undefined) return schema.nodes.file.create({ slot });
            return name === "" ? undefined : schema.text(name);
          });
          return new Slice(content, slice.openStart, slice.openEnd);
        },
      },
    );
  }

  /** A chip came or went: the caller hears of the chips once the change is drawn. */
  placed(chip: ChipPlace, here: boolean): void {
    if (here) this.#chips.add(chip);
    else this.#chips.delete(chip);
    if (this.#told) return;
    this.#told = true;
    queueMicrotask(() => {
      this.#told = false;
      this.options.onChips([...this.#chips]);
    });
  }

  #attributes(state: EditorState): Record<string, string> {
    const { label, placeholder, editable, styles } = this.options;
    return {
      class: styles.field,
      role: "textbox",
      "aria-multiline": "true",
      "aria-label": label,
      "data-part": "composer",
      dir: "auto",
      ...(editable ? {} : { "aria-readonly": "true" }),
      ...(placeholder === undefined ? {} : { "aria-placeholder": placeholder }),
      ...(placeholder !== undefined && state.doc.firstChild?.childCount === 0
        ? { "data-placeholder": placeholder }
        : {}),
    };
  }

  #paste(view: EditorView, event: ClipboardEvent): boolean {
    const data = event.clipboardData;
    if (data === null || !this.options.editable) return false;
    if (this.options.still) return true;
    const files = pastedFiles(data);
    if (files.length > 0) {
      const most = this.options.maxLength;
      const needs = files.length * (chipText(9999).length + 1);
      const room = most === undefined || textOf(view.state.doc).length + needs <= most;
      // The files are the bar's now: their chips show them once it has drawn them (setFiles).
      const slots = this.options.onPaste(files, room);
      // No file was taken (each too large) or none has a chip: the text stays as it is.
      if (slots.length === 0) return true;
      const chips = slots.flatMap((slot) => [schema.nodes.file.create({ slot }), schema.text(" ")]);
      view.dispatch(put(view.state, Fragment.from(chips)));
      return true;
    }
    // Chips copied from a box: ProseMirror reads them (transformPasted).
    if (data.getData("text/html").includes("data-ttasks-file")) return false;
    const text = data.getData("text/plain");
    if (text === "") return false;
    view.dispatch(put(view.state, contentOf(this.#room(view.state, text), this.files)));
    return true;
  }

  /**
   * A drop: a file is the bar's, and the editor puts nothing in the text for it; words from
   * elsewhere go in as plain text where they fall. Text moved within the box, and chips from a
   * box, ProseMirror puts in.
   */
  #drop(view: EditorView, event: DragEvent, moved: boolean): boolean {
    const data = event.dataTransfer;
    if (data === null || data.files.length > 0) return true;
    if (moved || view.dragging !== null || this.options.still) return this.options.still;
    if (data.getData("text/html").includes("data-ttasks-file")) return false;
    const text = data.getData("text/plain");
    const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (text === "" || at === null) return true;
    const { state } = view;
    const place = state.tr.setSelection(Selection.near(state.doc.resolve(at.pos)));
    const fitting = this.#room(state.apply(place), text);
    view.focus();
    view.dispatch(place.insert(place.selection.from, contentOf(fitting, this.files)));
    return true;
  }

  /** As much of `text` as fits in place of the selection: its start, as a field's limit cuts it. */
  #room(state: EditorState, text: string): string {
    const most = this.options.maxLength;
    if (most === undefined) return text;
    const { from, to } = state.selection;
    const left = most - textOf(state.doc).length + textOf(state.doc.cut(from, to)).length;
    if (text.length <= left) return text;
    let end = Math.max(0, left);
    // Not half a character.
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    return text.slice(0, end);
  }

  /** Takes in `value`, unless it is the text this editor gave out last. */
  setValue(value: string): void {
    if (value === this.#text) return;
    this.#text = value;
    const { state } = this.view;
    const content = contentOf(value, this.files);
    const tr = state.tr.replaceWith(1, state.doc.content.size - 1, content);
    this.view.updateState(state.apply(tr.setMeta("addToHistory", false).setMeta(OUTSIDE, true)));
  }

  /**
   * Makes a chip of a reference in the text to a file new to it, as when another tab added the
   * file after its text came.
   */
  setFiles(files: Files): void {
    this.files = files;
    const { state } = this.view;
    const read = docOf(this.#text, files);
    // Only a reference that becomes a chip: a chip whose file the bar does not know yet stays.
    if (chipsIn(read) <= chipsIn(state.doc)) return;
    const tr = state.tr.replaceWith(1, state.doc.content.size - 1, read.content.child(0).content);
    this.view.updateState(state.apply(tr.setMeta("addToHistory", false).setMeta(OUTSIDE, true)));
  }

  setOptions(options: EditorOptions): void {
    this.options = options;
    this.view.setProps({});
  }

  focus(end: boolean): void {
    const { view } = this;
    view.focus();
    if (!end) return;
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)).scrollIntoView());
    // Focus alone leaves a field under the window's sticky parts: its scroll margin clears them.
    view.dom.scrollIntoView({ block: "nearest" });
  }

  /** Puts `text` where the caret is, in place of what is selected, as if it were typed. */
  insert(text: string): void {
    const { view } = this;
    view.focus();
    view.dispatch(put(view.state, contentOf(text, this.files)));
  }

  focused(): boolean {
    return document.hasFocus() && this.view.hasFocus();
  }

  destroy(): void {
    this.view.destroy();
  }
}

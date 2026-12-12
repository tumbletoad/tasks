// @vitest-environment happy-dom
//
// The unsent words of a space (unsent.ts): a title being typed belongs to the tab that types it,
// and every kind is listed, let go and heard of in one way. Discard takes only the value it was
// shown, and a change made in another tab is heard as one made here.
import { PRODUCT_ID } from "@ttasks/brand";
import { USER_LIMITS } from "@ttasks/contracts/limits";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { priorityChange, titleChange } from "./edit/change.ts";
import type { Unsaved } from "./edit/edits.ts";
import { browserKept } from "./kept.ts";
import {
  forgetTask,
  keepDraft,
  keepDraftFiles,
  keepNote,
  keepRefusedText,
  keepTextDraft,
  keepTitleDraft,
  keptTitles,
  letGo,
  newHolder,
  onUnsent,
  readDraftFiles,
  readTextDraft,
  readTitleDraft,
  textHolder,
  unsavedKeeper,
  unsentOf,
  unsentTasks,
} from "./unsent.ts";

const SPACE = "sp_0123456789abcdefghjkmnpqrs";
const TASK = "t_0123456789abcdefghjkmnpqrs";
const NOTE = "0b6f7f3e-6a1c-4c55-9d3e-2f7f5f1d9a10";

/** What another tab of this browser keeps, as it writes it. */
const otherTab = (tab: string, typed: string, task = TASK) => {
  browserKept.keep(`title.${SPACE}.${task}.${tab}`, JSON.stringify({ typed, title: "Book" }));
};

/** A refused edit of the task, as the edits hand it to the keeper. */
const refused = (change: ReturnType<typeof titleChange>, task = TASK): Unsaved => ({
  id: crypto.randomUUID(),
  task,
  ref: "M-1",
  field: change.fields[0] ?? "title",
  change,
  reason: "failed",
});

const keyed = (unsaved: Unsaved) => new Map([[`${unsaved.task}\u0000${unsaved.field}`, unsaved]]);

/** The listed words as kind and text, in a fixed order. */
const listed = () =>
  unsentOf(SPACE)
    .map((word) => `${word.kind}: ${word.kind === "edit" ? JSON.stringify(word.shown) : word.text}`)
    .sort();

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("[A5.while-away.web.title-tabs] each tab keeps the title it types", () => {
  test("a duplicated tab is a tab of its own: the original's reload finds its title and its refused edit, and a copy of the tab takes neither for its own", async () => {
    const typed = { typed: "Book the hall", title: "Book" };
    keepTitleDraft(SPACE, TASK, typed);
    const line = refused(priorityChange(1));
    unsavedKeeper(SPACE).save(keyed(line));

    // The tab's own reload: the page leaves, and the next one is the same tab.
    window.dispatchEvent(new Event("pagehide"));
    vi.resetModules();
    const reloaded = await import("./unsent.ts");
    expect(reloaded.readTitleDraft(SPACE, TASK)).toEqual(typed);
    expect(
      reloaded
        .unsavedKeeper(SPACE)
        .load()
        .map((u) => u.id),
    ).toEqual([line.id]);

    // Duplicated: the browser hands the copy the tab's own storage as it is while the page lives.
    vi.resetModules();
    const copy = await import("./unsent.ts");
    expect(copy.readTitleDraft(SPACE, TASK)).toBeUndefined();
    expect(copy.keptTitles(SPACE, TASK).map((kept) => kept.mine)).toEqual([false]);
    expect(copy.unsavedKeeper(SPACE).load()).toEqual([]);
    // What the copy keeps takes nothing of the original's away.
    copy.unsavedKeeper(SPACE).save(new Map());
    expect(
      reloaded
        .unsavedKeeper(SPACE)
        .load()
        .map((u) => u.id),
    ).toEqual([line.id]);
  });

  test("this tab reads and lets go of its own words only; another tab's are listed as theirs until the person discards them", () => {
    otherTab("othertab", "Book the hall in April");
    expect(readTitleDraft(SPACE, TASK)).toBeUndefined();
    keepTitleDraft(SPACE, TASK, { typed: "Book the hall", title: "Book" });
    expect(readTitleDraft(SPACE, TASK)?.typed).toBe("Book the hall");
    expect(keptTitles(SPACE, TASK).map((k) => [k.draft.typed, k.mine])).toEqual([
      ["Book the hall", true],
      ["Book the hall in April", false],
    ]);
    // Escape or a save here lets go of this tab's words, never the other tab's.
    keepTitleDraft(SPACE, TASK, undefined);
    expect(keptTitles(SPACE, TASK).map((k) => k.draft.typed)).toEqual(["Book the hall in April"]);
    expect(unsentTasks(SPACE)).toEqual([TASK]);
    letGo(SPACE, { kind: "title", task: TASK, tab: "othertab", text: "Book the hall in April" });
    expect(keptTitles(SPACE, TASK)).toEqual([]);
    // A name that is no task's at all takes every tab's words with it.
    otherTab("one", "x");
    otherTab("two", "y");
    forgetTask(SPACE, TASK);
    expect(unsentTasks(SPACE)).toEqual([]);
  });
});

describe("[A5.trash.web.unsent] every unsent word goes through one module", () => {
  test("it lists every kind with its task and exact value, and Discard of an older value leaves the newer one another tab kept, of every kind", () => {
    keepDraft(SPACE, TASK, "Ask about the deposit");
    keepNote(SPACE, TASK, { words: "Call the landlord", id: NOTE });
    otherTab("othertab", "Book the hall in April");
    unsavedKeeper(SPACE).save(keyed(refused(titleChange("Book the hall"))));
    const shown = unsentOf(SPACE);
    expect(listed()).toEqual([
      "draft: Ask about the deposit",
      'edit: "Book the hall"',
      "note: Call the landlord",
      "title: Book the hall in April",
    ]);
    expect(new Set(shown.map((word) => word.task))).toEqual(new Set([TASK]));

    // Another tab typed on before the person's Discard here.
    keepDraft(SPACE, TASK, "Ask about the deposit and the keys");
    otherTab("othertab", "Book the hall in May");
    unsavedKeeper(SPACE).save(keyed(refused(titleChange("Book the big hall"))));
    for (const word of shown) letGo(SPACE, word);
    expect(listed()).toEqual([
      "draft: Ask about the deposit and the keys",
      'edit: "Book the big hall"',
      "title: Book the hall in May",
    ]);
    // Discard of what is shown now takes it.
    for (const word of unsentOf(SPACE)) letGo(SPACE, word);
    expect(unsentOf(SPACE)).toEqual([]);
  });

  test("a note is kept only as it reads back: as long as the service takes a note, and a longer one leaves nothing", () => {
    expect(keepNote(SPACE, TASK, { words: "x".repeat(USER_LIMITS.note), id: NOTE })).toBe(true);
    letGo(SPACE, { kind: "note", task: TASK, id: NOTE });
    const longer = { words: "x".repeat(USER_LIMITS.note + 1), id: NOTE };
    expect(keepNote(SPACE, TASK, longer)).toBe(false);
    expect(unsentOf(SPACE)).toEqual([]);
  });

  test("words typed in place of a brief, a description or an entry are listed with their part, let go only as shown, and forgotten with their task", () => {
    keepTextDraft(SPACE, TASK, "n3", { typed: "Call the landlord on Monday", before: "Call him" });
    keepTextDraft(SPACE, TASK, "description", { typed: "The flat has two rooms", before: "" });
    expect(readTextDraft(SPACE, TASK, "n3")?.typed).toBe("Call the landlord on Monday");
    const shown = unsentOf(SPACE).flatMap((word) => (word.kind === "text" ? [word] : []));
    expect(shown.map((word) => [word.part, word.task])).toEqual([
      ["description", TASK],
      ["n3", TASK],
    ]);
    expect(listed()).toEqual(["text: Call the landlord on Monday", "text: The flat has two rooms"]);
    expect(unsentTasks(SPACE)).toEqual([TASK]);
    // Typed on before the Discard: the newer words stay.
    keepTextDraft(SPACE, TASK, "n3", { typed: "Call the landlord on Tuesday", before: "Call him" });
    for (const word of shown) letGo(SPACE, word);
    expect(listed()).toEqual(["text: Call the landlord on Tuesday"]);
    // Refused words wait apart: a new draft of the same text never takes their place.
    keepRefusedText(SPACE, TASK, "n3", { typed: "Call the landlord first", before: "Call him" });
    keepTextDraft(SPACE, TASK, "n3", { typed: "Call him today", before: "Call him" });
    expect(listed()).toEqual(["text: Call him today", "text: Call the landlord first"]);
    forgetTask(SPACE, TASK);
    expect(unsentOf(SPACE)).toEqual([]);
  });

  test("a text's pictures stay while a draft of it names them, of any tab, and go with the last one or with the task", () => {
    const holder = textHolder(TASK, "description");
    const file = (slot: number) => ({
      id: `0b6f7f3e-6a1c-4c55-9d3e-2f7f5f1d9a1${String(slot)}`,
      slot,
      name: `shot ${String(slot)}.png`,
      type: "image/png",
      size: 1000,
      inline: true,
    });
    keepDraftFiles(SPACE, holder, [file(1), file(2)]);
    keepTextDraft(SPACE, TASK, "description", {
      typed: "Before ![](attachment:1) and ![](attachment:2)",
      before: "Before",
    });
    keepRefusedText(SPACE, TASK, "description", {
      typed: "Refused ![](attachment:2)",
      before: "Before",
    });
    // The draft went with its save: the refused words still name the second picture.
    letGo(SPACE, {
      kind: "text",
      task: TASK,
      part: "description",
      text: "Before ![](attachment:1) and ![](attachment:2)",
    });
    expect(readDraftFiles(SPACE, holder).map((one) => one.slot)).toEqual([2]);
    letGo(SPACE, {
      kind: "text",
      task: TASK,
      part: "description",
      text: "Refused ![](attachment:2)",
      refused: true,
    });
    expect(readDraftFiles(SPACE, holder)).toEqual([]);
    keepDraftFiles(SPACE, holder, [file(3)]);
    forgetTask(SPACE, TASK);
    expect(readDraftFiles(SPACE, holder)).toEqual([]);
  });

  test("a change of any kind, made here or in another tab, is heard; a kept edit let go anywhere is told to the tab that kept it", () => {
    let heard = 0;
    const stop = onUnsent(() => {
      heard += 1;
    });
    keepDraft(SPACE, TASK, "Ask about the deposit");
    expect(heard).toBe(1);
    // Another tab keeps each kind: the storage event is all this tab gets.
    for (const kind of ["draft", "note", "title", "text", "edit"]) {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: `${PRODUCT_ID}.${kind}.${SPACE}.${TASK}`,
          newValue: "x",
          storageArea: localStorage,
        }),
      );
    }
    expect(heard).toBe(6);
    stop();

    // This tab kept an edit; the foot of the Trash, or another tab, lets it go.
    const keeper = unsavedKeeper(SPACE);
    const gone: Unsaved[] = [];
    const quiet = keeper.onGone((line) => gone.push(line));
    const line = refused(priorityChange(1));
    keeper.save(keyed(line));
    for (const word of unsentOf(SPACE).filter((each) => each.kind === "edit")) letGo(SPACE, word);
    expect(gone).toEqual([line]);
    quiet();
  });
});

describe("[A1.5.attachments.tab] a new window's pictures belong to its tab, as its words do", () => {
  const picture = (id: string) => ({
    id,
    slot: 1,
    name: "shot.png",
    type: "image/png",
    size: 1000,
    inline: true,
  });
  /** Switches to another tab of this browser: its own tab storage, the browser's shared. */
  const switchTab = (to: ReadonlyMap<string, string>): Map<string, string> => {
    const from = new Map<string, string>();
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key !== null) from.set(key, sessionStorage.getItem(key) ?? "");
    }
    sessionStorage.clear();
    for (const [key, value] of to) sessionStorage.setItem(key, value);
    return from;
  };

  test("another tab's new window neither sees nor clears them; a task's draft files stay the browser's", () => {
    const one = "0b6f7f3e-6a1c-4c55-9d3e-2f7f5f1d9a21";
    const two = "0b6f7f3e-6a1c-4c55-9d3e-2f7f5f1d9a22";
    for (const kind of ["routine", "task"] as const) {
      keepDraftFiles(SPACE, newHolder(kind), [picture(one)]);
    }
    keepDraftFiles(SPACE, TASK, [picture(two)]);

    const first = switchTab(new Map());
    for (const kind of ["routine", "task"] as const) {
      expect(readDraftFiles(SPACE, newHolder(kind))).toEqual([]);
      keepDraftFiles(SPACE, newHolder(kind), [picture(two)]);
      keepDraftFiles(SPACE, newHolder(kind), []);
    }
    expect(readDraftFiles(SPACE, TASK).map((file) => file.id)).toEqual([two]);

    switchTab(first);
    for (const kind of ["routine", "task"] as const) {
      expect(readDraftFiles(SPACE, newHolder(kind)).map((file) => file.id)).toEqual([one]);
    }
    expect(Object.keys(localStorage).filter((key) => key.includes(".new."))).toEqual([]);
  });
});

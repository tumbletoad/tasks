// @vitest-environment happy-dom
//
// What a task's composer sends and when its words count as gone (composer.ts, unsent.ts): the words
// as typed, and one request ID for one note across a reload.
import { beforeEach, describe, expect, test } from "vitest";
import { keepDraft, keepNote, letGo, readDraft, readNotes, wordsOf } from "../unsent.ts";

const SPACE = "sp_0123456789abcdefghjkmnpqrs";
const ID = "0b6f7f3e-6a1c-4c55-9d3e-2f7f5f1d9a10";
const SECOND = "0b6f7f3e-6a1c-4c55-9d3e-2f7f5f1d9a11";

beforeEach(() => {
  localStorage.clear();
});

describe("[A5.3.8.web.composer-sends] a composer sends what was typed once, and keeps it until it arrived", () => {
  test("the words are sent as typed: indents and inner lines stay, only blank lines around go", () => {
    expect(wordsOf("   ")).toBe("");
    expect(wordsOf("\n\n    indented()\n  more()\n\n")).toBe("    indented()\n  more()");
    expect(wordsOf("Ask Ana about the van  ")).toBe("Ask Ana about the van");
    expect(wordsOf("\r\n  x")).toBe("  x");
  });

  test("a note on its way keeps its request ID across a reload, and only its answer or the person lets it go: not an emptied field, nor a second note", () => {
    keepDraft(SPACE, "tk_1", "Call the landlord");
    keepNote(SPACE, "tk_1", { words: "Call the landlord", id: ID });
    // A reload reads the same request back, so the same words are saved once.
    expect(readNotes(SPACE, "tk_1")).toEqual([{ words: "Call the landlord", id: ID }]);
    expect(readNotes(SPACE, "tk_2")).toEqual([]);
    keepDraft(SPACE, "tk_1", "");
    expect(readDraft(SPACE, "tk_1")).toBe("");
    expect(readNotes(SPACE, "tk_1")).toHaveLength(1);
    // A second note sent before the first one's answer is kept beside it.
    keepNote(SPACE, "tk_1", { words: "And the plumber", id: SECOND });
    expect(
      readNotes(SPACE, "tk_1")
        .map((note) => note.words)
        .sort(),
    ).toEqual(["And the plumber", "Call the landlord"]);
    letGo(SPACE, { kind: "note", task: "tk_1", id: ID });
    expect(readNotes(SPACE, "tk_1")).toEqual([{ words: "And the plumber", id: SECOND }]);
    // What is read back is checked by its shape.
    keepNote(SPACE, "tk_4", { words: "x", id: "not an id" });
    expect(readNotes(SPACE, "tk_4")).toEqual([]);
  });
});

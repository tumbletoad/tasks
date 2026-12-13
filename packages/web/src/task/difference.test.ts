// What one change did to a text: blocks compared as the page draws them, a changed block word by
// word, a rewrite whole, long unchanged runs folded; and for any two texts, the parts that stayed
// and went rebuild the words before, the parts that stayed and came the words after.
import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { blocks, tokens, type Block } from "./blocks.ts";
import { CELLS, compare, difference, folded, type Entry } from "./difference.ts";

const kind = (b: Block): string =>
  b.kind === "heading"
    ? `h${String(b.level)}`
    : b.kind === "item"
      ? String(b.number !== undefined)
      : b.kind;

/** Each entry as a mark and its words, what went struck as `-word`, what came as `+word`. */
const read = (entries: readonly Entry[]) =>
  entries.map((e) => {
    if (e.mark === "kept")
      return `= ${tokens(e.block)
        .map((t) => t.text)
        .join(" ")}`;
    if (e.mark === "added") return `+ ${e.tokens.map((t) => t.text).join(" ")}`;
    if (e.mark === "removed") return `- ${e.tokens.map((t) => t.text).join(" ")}`;
    const parts = e.parts.map((p) =>
      p.mark === "kept" ? p.token.text : `${p.mark === "added" ? "+" : "-"}${p.token.text}`,
    );
    return `~ ${parts.join(" ")}`;
  });

const TALK = [
  "## 3. Handing a task over (6 min)",
  "",
  "Live: hand a task to an agent and let it work while I talk.",
  "",
  "## 4. What the agents leave behind (4 min)",
  "",
  "Pages on the project, so that the next task starts from what is known.",
  "",
  "## 5. Questions (3 min)",
  "",
  "Part 3: show the run's answer coming back, not the waiting.",
].join("\n");

const TALK_CUT = [
  "## 3. Handing a task over (8 min)",
  "",
  "Live: hand a task to an agent, and show its answer coming back rather than the wait.",
  "",
  "## 4. What the agents leave behind (2 min)",
  "",
  "Pages on the project, so that the next task starts from what is known.",
  "",
  "## 5. Questions (3 min)",
].join("\n");

describe("[A5.pages.web.difference] what one change did, block by block and word by word", () => {
  test("a rewrite of the talk's outline: numbers in headings, a sentence reworded, a note gone", () => {
    expect(read(difference({ text: TALK }, { text: TALK_CUT }))).toEqual([
      "~ 3 . Handing a task over ( -6 +8 min )",
      "~ Live : hand a task to an agent +, and -let -it -work -while -I -talk +show +its +answer +coming +back +rather +than +the +wait .",
      "~ 4 . What the agents leave behind ( -4 +2 min )",
      "= Pages on the project , so that the next task starts from what is known .",
      "= 5 . Questions ( 3 min )",
      "- Part 3 : show the run's answer coming back , not the waiting .",
    ]);
  });

  test("a section an agent appended comes whole, and the long unchanged start folds but its last block", () => {
    const till = [
      "The till writes `stock.csv` at 02:00 to the shared folder.",
      "",
      "| Field | What it holds |",
      "| `isbn` | The ISBN-13 |",
      "",
      "The sync reads it at 02:30.",
      "",
      "## Timing",
      "",
      "The sync waits 90 minutes for a late export.",
    ].join("\n");
    const entries = difference(
      { text: till },
      { text: `${till}\n\n## Preorders\n\nA title on order has an \`on_hand\` of -1.\n` },
    );
    expect(read(entries).slice(-2)).toEqual([
      "+ Preorders",
      "+ A title on order has an `on_hand` of - 1 .",
    ]);
    const shown = folded(entries);
    expect(shown.map((e) => e.mark)).toEqual(["folded", "kept", "added", "added"]);
    expect(shown[0]?.mark === "folded" ? shown[0].entries.length : 0).toBe(4);
  });

  test("an item added to a numbered list is that item alone, whatever the numbers written", () => {
    const list = "1. Run the tests.\n2. Release in the morning.\n3. Place a test order.";
    expect(read(difference({ text: list }, { text: `${list}\n4. Pay with a test card.` }))).toEqual(
      [
        "= Run the tests .",
        "= Release in the morning .",
        "= Place a test order .",
        "+ Pay with a test card .",
      ],
    );
    expect(
      read(difference({ text: list }, { text: "1. Run the tests.\n2. Place a test order." })),
    ).toEqual(["= Run the tests .", "- Release in the morning .", "= Place a test order ."]);
  });

  test("a word kept between two changes stays kept: not is never removed and added again", () => {
    expect(
      read(
        difference({ text: "The sync does not wait." }, { text: "The till does not wait long." }),
      ),
    ).toEqual(["~ The -sync +till does not wait +long ."]);
  });

  test("a block that keeps less than half its words is replaced whole, the old before the new", () => {
    expect(
      read(
        difference(
          { text: "Calls only after lunch." },
          { text: "Mail is read once, in the morning." },
        ),
      ),
    ).toEqual(["- Calls only after lunch .", "+ Mail is read once , in the morning ."]);
  });

  test("a picture is compared by its file and label, not by its place's number", () => {
    const text = "The shed: 0";
    expect(
      read(difference({ text, places: ["at_a\u0000shed"] }, { text, places: ["at_b\u0000shed"] })),
    ).toEqual(["~ The shed : -0 +0"]);
    expect(
      difference({ text, places: ["at_a\u0000shed"] }, { text, places: ["at_a\u0000shed"] }).map(
        (e) => e.mark,
      ),
    ).toEqual(["kept"]);
  });

  test("a picture inside emphasis is compared by its file too", () => {
    const text = "**\uE0000\uE001**";
    expect(
      read(difference({ text, places: ["at_a\u0000plan"] }, { text, places: ["at_b\u0000plan"] })),
    ).toEqual(["- **\uE0000\uE001**", "+ **\uE0000\uE001**"]);
  });

  test("a re-wrapped paragraph is the same; a line joined or split, or code spaced anew, is the old block and the new", () => {
    const long =
      "The sync reads the till's export each night at half past two and updates the stock of the web shop for both shops at once.";
    const wrapped = `${long.slice(0, 64)}\n${long.slice(65)}`;
    expect(difference({ text: long }, { text: wrapped }).map((e) => e.mark)).toEqual(["kept"]);
    expect(
      difference({ text: "Ada Wren\nStation" }, { text: "Ada Wren Station" }).map((e) => e.mark),
    ).toEqual(["removed", "added"]);
    expect(
      difference({ text: "```\na  b\n```" }, { text: "```\na b\n```" }).map((e) => e.mark),
    ).toEqual(["removed", "added"]);
    expect(read(difference({ text: "Ada Wren\nStation" }, { text: "Ada Brook\nStation" }))).toEqual(
      ["~ Ada -Wren +Brook \n Station"],
    );
  });

  test("beyond the ceiling of cells, the middle is removed whole, then added", () => {
    const side = Math.ceil(Math.sqrt(CELLS)) + 1;
    const a = Array.from({ length: side }, (_, i) => `a${String(i)}`);
    const b = Array.from({ length: side }, (_, i) => `b${String(i)}`);
    const steps = compare(["same", ...a], ["same", ...b]);
    expect(steps.map(([mark]) => mark)).toEqual([
      "kept",
      ...a.map(() => "removed"),
      ...b.map(() => "added"),
    ]);
  });
});

const WORDS = [
  "the",
  "sync",
  "waits",
  "not",
  "Pay",
  "**Pay**",
  "[docs](https://a.example/x)",
  "[docs](https://b.example/y)",
  "`on_hand`",
  "M-14",
  "04:00,",
  "0",
];
const line = fc
  .array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 7 })
  .map((words) => words.join(" "));
const block = fc.oneof(
  line,
  line.map((l) => `## ${l}`),
  line.map((l) => `- ${l}`),
  line.map((l) => `1. ${l}`),
  line.map((l) => `> ${l}`),
  fc.array(line, { maxLength: 3 }).map((ls) => `\`\`\`\n${ls.join("\n")}\n\`\`\``),
  fc.array(line, { minLength: 2, maxLength: 3 }).map((ls) => ls.join("\n")),
);
/** Two texts from one pool of blocks, so that much of them is the same. */
const texts = fc
  .array(block, { minLength: 1, maxLength: 6 })
  .chain((pool) =>
    fc.tuple(
      fc.array(fc.constantFrom(...pool), { maxLength: 8 }),
      fc.array(fc.constantFrom(...pool), { maxLength: 8 }),
      fc.constantFrom(["at_a\u0000x"], ["at_b\u0000x"]),
      fc.constantFrom(["at_a\u0000x"], ["at_b\u0000x"]),
    ),
  );

describe("[A5.pages.web.difference.rebuild] the marked parts rebuild both texts", () => {
  test("what stayed and went is the text before; what stayed and came is the text after", () => {
    fc.assert(
      fc.property(texts, ([a, b, placesA, placesB]) => {
        const before = { text: a.join("\n\n"), places: placesA };
        const after = { text: b.join("\n\n"), places: placesB };
        const entries = difference(before, after);
        const parsed = (side: typeof before) =>
          blocks(side.text).map((x) => [kind(x), tokens(x, side.places).map((t) => t.key)]);
        const rebuilt = (from: "before" | "after") =>
          entries.flatMap((e) => {
            if (e.mark === "kept")
              return [[kind(e.block), tokens(e.block, after.places).map((t) => t.key)]];
            if (e.mark === (from === "before" ? "added" : "removed")) return [];
            if (e.mark === "added" || e.mark === "removed")
              return [[kind(e.block), e.tokens.map((t) => t.key)]];
            const skip = from === "before" ? "added" : "removed";
            return [
              [
                kind(from === "before" ? e.was : e.block),
                e.parts.filter((p) => p.mark !== skip).map((p) => p.token.key),
              ],
            ];
          });
        expect(rebuilt("before")).toEqual(parsed(before));
        expect(rebuilt("after")).toEqual(parsed(after));
        expect(folded(entries).flatMap((e) => (e.mark === "folded" ? e.entries : [e]))).toEqual(
          entries,
        );
      }),
    );
  });
});

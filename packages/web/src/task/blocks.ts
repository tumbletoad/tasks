// The blocks of a Markdown text from a task or a page, as the page draws them (markdown.tsx), and
// the words of each, as two versions are compared (difference.ts). Pure: no React and no DOM.

/** A reference such as M-14 on its own, not part of a longer word. */
const REFERENCE = /(?<![\w-])[A-Z]{1,6}-[1-9][0-9]{0,9}(?![\w-])/u;

/**
 * Inline tokens are looked for in this order at each place; the earliest match wins. Its groups: a
 * file's place, code, a link's label and address, bold, bold, emphasis, emphasis, a bare address,
 * a reference.
 */
export const INLINE = new RegExp(
  /\uE000(\d{1,3})\uE001|`([^`\n]+)`|\[([^\]\n]{1,500})\]\(([^()\s]{1,2000})\)|\*\*([^*\n]+)\*\*|(?<![\w_])__([^_\n]+)__(?![\w_])|(?<![\w*])\*([^*\n]+)\*(?!\w)|(?<![\w_])_([^_\n]+)_(?!\w)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/u
    .source + `|(${REFERENCE.source})`,
  "gu",
);

/** A block as the page draws it. Lines are a block's source lines, without their marks. */
export type Block =
  | { readonly kind: "code"; readonly text: string }
  /** `level` is the count of `#`, 1 to 6. */
  | { readonly kind: "heading"; readonly level: number; readonly text: string }
  | { readonly kind: "quote"; readonly lines: readonly string[] }
  /** An item of the `list`th list of the text; a bullet has no `number`. */
  | {
      readonly kind: "item";
      readonly list: number;
      readonly number: number | undefined;
      readonly lines: readonly string[];
    }
  | { readonly kind: "paragraph"; readonly lines: readonly string[] };

/** Shorter lines are broken by their writer: an address, a list of things, a poem. */
const WRAP_WIDTH = 60;
/** A line that ends a sentence, or leads into the next line. */
const SENTENCE_END = /[.!?:]["'”’)\]*_]*$/u;
/** A break the writer asked for, as Markdown has it: two spaces or a backslash at the line's end. */
export const ASKED = /(?: {2,}|\\)$/u;

/**
 * Whether a block's lines were wrapped at a fixed width, as an agent often writes, rather than
 * broken by the writer: every break not asked for follows a long line, and one falls mid-sentence.
 */
export function wrapped(list: readonly string[]): boolean {
  const broken = list.slice(0, -1).filter((line) => !ASKED.test(line));
  return (
    broken.length > 0 &&
    broken.every((line) => Array.from(line.trimEnd()).length >= WRAP_WIDTH) &&
    broken.some((line) => !SENTENCE_END.test(line.trimEnd()))
  );
}

// Every block pattern has at most one unbounded quantifier that can meet another over the same
// characters, so a long run of spaces or marks parses in linear time: the text is untrusted.
const FENCE = /^\s{0,3}(```|~~~)/u;
const HEADING_START = /^\s{0,3}#{1,6}(?:\s|$)/u;
const QUOTE = /^\s{0,3}>\s?(.*)$/u;
const BULLET = /^\s{0,3}[-*+]\s+(?<text>.*)$/u;
const NUMBERED = /^\s{0,3}(?<number>\d{1,9})[.)]\s+(?<text>.*)$/u;
const BLANK = /^\s*$/u;

/** A `#` line's level, 1 to 6. */
const levelOf = (line: string): number => /#+/u.exec(line)?.[0].length ?? 1;

/**
 * A `#` line's text, without its marks and an optional closing run of `#` (CommonMark: the closing
 * run follows a space, so "C#" keeps its mark), or undefined when the line is no heading. Plain
 * scans, not one pattern: a lazy body between two runs of spaces backtracks without bound.
 */
function headingOf(line: string): string | undefined {
  const start = HEADING_START.exec(line);
  if (start === null) return undefined;
  const body = line.slice(start[0].length).trim();
  let end = body.length;
  while (end > 0 && body[end - 1] === "#") end -= 1;
  if (end === 0) return "";
  return end < body.length && /\s/u.test(body[end - 1] ?? "") ? body.slice(0, end).trimEnd() : body;
}

/**
 * The blocks of a Markdown text: paragraphs, `#` lines, quotes, list items and fenced code. A
 * numbered list counts from its first item's number, and a blank line between two items does not
 * end their list (CommonMark): an agent's append always follows one.
 */
export function blocks(text: string): Block[] {
  const all = text.replace(/\r\n?/gu, "\n").split("\n");
  const out: Block[] = [];
  let lists = 0;
  let i = 0;
  while (i < all.length) {
    const line = all[i] ?? "";
    if (BLANK.test(line)) {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence !== null) {
      const body: string[] = [];
      i += 1;
      while (i < all.length && !(all[i] ?? "").trimStart().startsWith(fence[1] ?? "```")) {
        body.push(all[i] ?? "");
        i += 1;
      }
      i += 1;
      out.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    const heading = headingOf(line);
    if (heading !== undefined) {
      out.push({ kind: "heading", level: levelOf(line), text: heading });
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < all.length && QUOTE.test(all[i] ?? "")) {
        body.push(QUOTE.exec(all[i] ?? "")?.[1] ?? "");
        i += 1;
      }
      out.push({ kind: "quote", lines: body });
      continue;
    }
    const numbered = NUMBERED.exec(line);
    if (numbered !== null || BULLET.test(line)) {
      const marker = numbered === null ? BULLET : NUMBERED;
      const items: string[][] = [];
      while (i < all.length) {
        const current = all[i] ?? "";
        const item = marker.exec(current);
        if (item !== null) items.push([item.groups?.["text"] ?? ""]);
        else if (BLANK.test(current)) {
          let next = i + 1;
          while (next < all.length && BLANK.test(all[next] ?? "")) next += 1;
          if (!marker.test(all[next] ?? "")) break;
          i = next;
          continue;
        } else if (/^\s+\S/u.test(current)) items[items.length - 1]?.push(current.trimStart());
        else break;
        i += 1;
      }
      const list = lists;
      lists += 1;
      const first = numbered === null ? undefined : Number(numbered.groups?.["number"]);
      items.forEach((lines, n) => {
        const number = first === undefined ? undefined : first + n;
        out.push({ kind: "item", list, number, lines });
      });
      continue;
    }
    const body: string[] = [];
    while (i < all.length) {
      const current = all[i] ?? "";
      if (
        BLANK.test(current) ||
        FENCE.test(current) ||
        headingOf(current) !== undefined ||
        QUOTE.test(current) ||
        BULLET.test(current) ||
        NUMBERED.test(current)
      ) {
        break;
      }
      body.push(current);
      i += 1;
    }
    out.push({ kind: "paragraph", lines: body });
  }
  return out;
}

/**
 * One unit two versions are compared by: a word, a mark of punctuation, a link, a picture, a line
 * break, or in code a run of spaces. `text` is its source, `key` what makes two of them the same,
 * and `gap` whether a space stands before it.
 */
export interface Token {
  readonly key: string;
  readonly text: string;
  readonly gap: boolean;
}

/** A line break the writer made, which the page draws. */
export const BREAK: Token = { key: "\n", text: "\n", gap: false };

/** Where a file is placed in a line. */
const PLACED = /\uE000(\d{1,3})\uE001/gu;

/** A word with its inner apostrophes, hyphens and dots, or any other single mark. */
const WORD = /[\p{L}\p{N}\p{M}_]+(?:['’.-][\p{L}\p{N}\p{M}_]+)*|\S/gu;

/**
 * The tokens of one line: each inline token whole, the rest by word. `places` names each placed
 * file by what it is, so that a version that places another file differs where it does.
 */
function lineTokens(line: string, places: readonly string[]): Token[] {
  const out: Token[] = [];
  const words = (from: number, to: number) => {
    for (const word of line.slice(from, to).matchAll(WORD)) {
      const at = from + word.index;
      out.push({ key: word[0], text: word[0], gap: at > 0 && /\s/u.test(line[at - 1] ?? "") });
    }
  };
  let at = 0;
  for (const match of line.matchAll(INLINE)) {
    words(at, match.index);
    const [whole] = match;
    out.push({
      // A file is the same where it is the same file, also inside emphasis or a link's label.
      key: whole.replace(PLACED, (_, n: string) => `\uE000${places[Number(n)] ?? n}\uE001`),
      text: whole,
      gap: match.index > 0 && /\s/u.test(line[match.index - 1] ?? ""),
    });
    at = match.index + whole.length;
  }
  words(at, line.length);
  return out;
}

/**
 * A block's tokens as the page shows them: the lines of a wrapped block flow as one, the breaks of
 * any other stay, and code keeps every space.
 */
export function tokens(block: Block, places: readonly string[] = []): Token[] {
  if (block.kind === "code") {
    return block.text
      .split(/(\s+)/u)
      .filter((part) => part !== "")
      .map((part) => ({ key: part, text: part, gap: false }));
  }
  if (block.kind === "heading") return lineTokens(block.text, places);
  const { lines } = block;
  const flows = wrapped(lines);
  const out: Token[] = [];
  lines.forEach((line, i) => {
    const asked = i < lines.length - 1 && line.endsWith("\\");
    const own = lineTokens(asked ? line.slice(0, -1) : line, places);
    if (i > 0) {
      if (flows && !ASKED.test(lines[i - 1] ?? "")) {
        const first = own[0];
        if (first !== undefined) own[0] = { ...first, gap: true };
      } else out.push(BREAK);
    }
    out.push(...own);
  });
  return out;
}

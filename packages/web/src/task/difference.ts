// What one change did to a text: the blocks of the words before and after it, compared block by
// block, and the blocks that changed word by word. Pure, for the drawer in markdown.tsx.
import { blocks, tokens, type Block, type Token } from "./blocks.ts";

/** One side of a comparison: the text, and what each of its placed files is. */
export interface Side {
  readonly text: string;
  readonly places?: readonly string[];
}

type Mark = "kept" | "added" | "removed";

export interface Part {
  readonly mark: Mark;
  readonly token: Token;
}

/**
 * A block of the comparison. A kept block is drawn as the words after have it; a changed one is a
 * block before (`was`) and after (`block`) of one kind that share at least half their words.
 */
export type Entry =
  | { readonly mark: "kept"; readonly block: Block }
  | { readonly mark: "added"; readonly block: Block; readonly tokens: readonly Token[] }
  | { readonly mark: "removed"; readonly block: Block; readonly tokens: readonly Token[] }
  | {
      readonly mark: "changed";
      readonly block: Block;
      readonly was: Block;
      readonly parts: readonly Part[];
    };

/** Beyond this many cells, the middle of a comparison is drawn as removed whole, then added. */
export const CELLS = 4_000_000;

type Step = readonly [Mark, number, number];

/**
 * The steps from `a` to `b` that keep the most: a longest common subsequence over what differs
 * between their equal ends. Removed steps come before added ones where both may.
 */
export function compare(a: readonly string[], b: readonly string[]): Step[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const steps: Step[] = [];
  for (let i = 0; i < start; i += 1) steps.push(["kept", i, i]);
  const n = endA - start;
  const m = endB - start;
  if (n * m > CELLS) {
    for (let i = start; i < endA; i += 1) steps.push(["removed", i, -1]);
    for (let j = start; j < endB; j += 1) steps.push(["added", -1, j]);
  } else {
    // longest[i][j]: what a[start+i..] and b[start+j..] keep in common.
    const width = m + 1;
    const longest = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        longest[i * width + j] =
          a[start + i] === b[start + j]
            ? (longest[(i + 1) * width + j + 1] ?? 0) + 1
            : Math.max(longest[(i + 1) * width + j] ?? 0, longest[i * width + j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) {
        steps.push(["kept", start + i, start + j]);
        i += 1;
        j += 1;
      } else if (
        i < n &&
        (j >= m || (longest[(i + 1) * width + j] ?? 0) >= (longest[i * width + j + 1] ?? 0))
      ) {
        steps.push(["removed", start + i, -1]);
        i += 1;
      } else {
        steps.push(["added", -1, start + j]);
        j += 1;
      }
    }
  }
  for (let k = 0; endA + k < a.length; k += 1) steps.push(["kept", endA + k, endB + k]);
  return steps;
}

/** What makes two blocks of one kind: a heading's level, a list's numbers or bullets. */
function kindOf(block: Block): string {
  if (block.kind === "heading") return `h${String(block.level)}`;
  if (block.kind === "item") return block.number === undefined ? "ul" : "ol";
  return block.kind;
}

/** A block as the comparison reads it: its kind, then its tokens. */
interface Read {
  readonly block: Block;
  readonly tokens: readonly Token[];
  readonly id: string;
}

function read(side: Side): Read[] {
  return blocks(side.text).map((block) => {
    const own = tokens(block, side.places);
    return {
      block,
      tokens: own,
      id: `${kindOf(block)}\u0001${own.map((t) => t.key).join("\u0002")}`,
    };
  });
}

/** Tokens that count as words: not a line break, nor a run of spaces in code. */
const words = (list: readonly Token[]): number => list.filter((t) => t.key.trim() !== "").length;

/**
 * The parts of `was` changed into `now`, when they share at least half the longer one's words and a
 * word changed: a line joined or split, or code spaced anew, reads only as the two blocks whole.
 */
function paired(was: Read, now: Read): Part[] | undefined {
  if (kindOf(was.block) !== kindOf(now.block)) return undefined;
  const steps = compare(
    was.tokens.map((t) => t.key),
    now.tokens.map((t) => t.key),
  );
  const parts = steps.map(([mark, i, j]): Part => {
    const token = mark === "removed" ? was.tokens[i] : now.tokens[j];
    if (token === undefined) throw new Error("a step outside its tokens");
    return { mark, token };
  });
  const kept = words(parts.filter((p) => p.mark === "kept").map((p) => p.token));
  const changed = words(parts.filter((p) => p.mark !== "kept").map((p) => p.token));
  return kept * 2 >= Math.max(words(was.tokens), words(now.tokens)) && kept > 0 && changed > 0
    ? parts
    : undefined;
}

/**
 * The blocks that went and came between two kept ones, in order: a block that came pairs with the
 * one that went at its place, or one further on either side.
 */
function between(gone: readonly Read[], come: readonly Read[]): Entry[] {
  const out: Entry[] = [];
  const removed = (r: Read) => out.push({ mark: "removed", block: r.block, tokens: r.tokens });
  const added = (r: Read) => out.push({ mark: "added", block: r.block, tokens: r.tokens });
  const changed = (was: Read, now: Read, parts: Part[]) =>
    out.push({ mark: "changed", block: now.block, was: was.block, parts });
  let i = 0;
  let j = 0;
  while (i < gone.length && j < come.length) {
    const was = gone[i] as Read;
    const now = come[j] as Read;
    const here = paired(was, now);
    if (here !== undefined) {
      changed(was, now, here);
      i += 1;
      j += 1;
      continue;
    }
    const next = come[j + 1];
    const ahead = next === undefined ? undefined : paired(was, next);
    if (next !== undefined && ahead !== undefined) {
      added(now);
      changed(was, next, ahead);
      i += 1;
      j += 2;
      continue;
    }
    const after = gone[i + 1];
    const behind = after === undefined ? undefined : paired(after, now);
    if (after !== undefined && behind !== undefined) {
      removed(was);
      changed(after, now, behind);
      i += 2;
      j += 1;
      continue;
    }
    removed(was);
    i += 1;
  }
  gone.slice(i).forEach(removed);
  come.slice(j).forEach(added);
  return out;
}

/** What the change from `before` to `after` did, block by block. */
export function difference(before: Side, after: Side): Entry[] {
  const a = read(before);
  const b = read(after);
  const out: Entry[] = [];
  let gone: Read[] = [];
  let come: Read[] = [];
  for (const [mark, i, j] of compare(
    a.map((r) => r.id),
    b.map((r) => r.id),
  )) {
    if (mark === "removed") gone.push(a[i] as Read);
    else if (mark === "added") come.push(b[j] as Read);
    else {
      out.push(...between(gone, come), { mark: "kept", block: (b[j] as Read).block });
      gone = [];
      come = [];
    }
  }
  out.push(...between(gone, come));
  return out;
}

/** Unchanged blocks folded away, with how many. */
export interface Fold {
  readonly mark: "folded";
  readonly entries: readonly Entry[];
}

/** The fewest unchanged blocks a fold hides: fewer stay in sight. */
const FOLDS_FROM = 4;

/**
 * The comparison with each long run of unchanged blocks folded, one block kept in sight beside
 * each change. A comparison with no change folds nothing.
 */
export function folded(entries: readonly Entry[]): (Entry | Fold)[] {
  if (entries.every((e) => e.mark === "kept")) return [...entries];
  const out: (Entry | Fold)[] = [];
  let i = 0;
  while (i < entries.length) {
    if (entries[i]?.mark !== "kept") {
      out.push(entries[i] as Entry);
      i += 1;
      continue;
    }
    let end = i;
    while (end < entries.length && entries[end]?.mark === "kept") end += 1;
    const from = i === 0 ? i : i + 1;
    const to = end === entries.length ? end : end - 1;
    if (to - from >= FOLDS_FROM) {
      out.push(...entries.slice(i, from), { mark: "folded", entries: entries.slice(from, to) });
      out.push(...entries.slice(to, end));
    } else out.push(...entries.slice(i, end));
    i = end;
  }
  return out;
}

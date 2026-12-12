// The words a space holds close to those a search typed, for a search that found nothing: a slip
// of the keys ("chekout") says which word was likely meant. The index's own list of words
// (storage's search_words) is read by a word's first letter and length, and a word is close by the
// rule that reads a misspelt filter key (contracts' query-terms.ts).
import { editDistance, misspelt } from "@ttasks/contracts/query-terms";
import { SEARCH_WORDS, type Query as SqlQuery, type QueryResult, type Row } from "@ttasks/storage";
import { termsOf, type Query } from "./query.ts";

/** A word the query typed that no search finds, and the words the space holds close to it. */
export interface CloseWords {
  readonly written: string;
  readonly words: readonly string[];
}

/** At most this many words of a query are looked up, and this many close words named for each. */
const LOOKED_UP = 5;
const NAMED = 3;
/** The most words of the index one first letter of a lookup reads. */
const READ = 5000;
/** How many of the closest words are checked for a document a search finds. */
const CHECKED = 3 * NAMED;

/**
 * A word without case and accents. The index keeps some accents (Greek's) and drops others
 * (Latin's), so a typed word and the index's word are both compared in this form.
 */
const bare = (word: string): string => word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** A word of letters alone, long enough that a slip in it can be told from another word. */
const WORD = /^\p{L}{4,}$/u;

/**
 * Whether a document a search finds holds a word that matches `$match`: any but the notes on the
 * space itself and on its pages, which no search lists.
 */
const FINDS =
  "SELECT 1 AS held FROM search_fts JOIN main.search_docs d ON d.doc = search_fts.rowid " +
  "JOIN main.nodes h ON h.id = d.node_id WHERE search_fts MATCH $match " +
  "AND (d.kind = 'page' OR h.kind <> 'space') LIMIT 1";

/** Whether a search finds `word`, or with `prefix` a word that starts with it. */
const finds = (word: string, prefix: boolean): SqlQuery => ({
  sql: FINDS,
  params: { match: `"${word.replaceAll('"', '""')}"${prefix ? "*" : ""}` },
  mode: "get",
});

const firstOf = (word: string): string => String.fromCodePoint(word.codePointAt(0) ?? 0);

/** The index's words that start with `first`, read up to READ, of a length near `length`. */
const startingWith = (first: string, length: number): SqlQuery => ({
  sql:
    `SELECT term, doc FROM (SELECT term, doc FROM ${SEARCH_WORDS} ` +
    "WHERE term >= $first AND term < $next LIMIT $read) WHERE length(term) BETWEEN $short AND $long",
  params: {
    first,
    next: String.fromCodePoint((first.codePointAt(0) ?? 0) + 1),
    read: READ,
    short: length - 2,
    long: length + 2,
  },
  mode: "all",
});

const isRow = (result: QueryResult | undefined): boolean => result !== null && result !== undefined;

/**
 * For each word the query typed (no phrase, none it excludes) that starts no word a search finds,
 * the words close to it that a search finds, the nearest and most used first. Nothing when the
 * index cannot be read: the search's own answer stands.
 */
export async function closeWords(
  read: (queries: SqlQuery[]) => Promise<QueryResult[]>,
  query: Query,
): Promise<CloseWords[]> {
  const typed = termsOf(query).flatMap((t) =>
    t.type === "text" && !t.negated && !t.phrase ? [t.text] : [],
  );
  const written = [...new Set(typed)].filter((word) => WORD.test(bare(word))).slice(0, LOOKED_UP);
  if (written.length === 0) return [];
  try {
    // The index reads a typed word as it reads its texts.
    const held = await read(written.map((word) => finds(word, true)));
    const missing = written
      .filter((_, i) => !isRow(held[i]))
      .map((word) => {
        const own = word.normalize("NFC").toLowerCase();
        // Its first letter as the index may keep it: with its accent, or without.
        return { word, own, firsts: [...new Set([firstOf(own), firstOf(bare(own))])] };
      });
    if (missing.length === 0) return [];
    const near = await read(
      missing.flatMap(({ own, firsts }) =>
        firsts.map((first) => startingWith(first, Array.from(own).length)),
      ),
    );
    let at = 0;
    const closest = missing.map(({ own, firsts }) => {
      const rows = near.slice(at, (at += firsts.length)).flatMap((r) => r as Row[]);
      const plain = bare(own);
      return rows
        .map((row) => ({ term: String(row["term"]), docs: Number(row["doc"]) }))
        .map((close) => ({ ...close, plain: bare(close.term) }))
        .filter((close) => misspelt(plain, close.plain))
        .map((close) => ({ ...close, slips: editDistance(plain, close.plain) }))
        .sort((a, b) => a.slips - b.slips || b.docs - a.docs || (a.term < b.term ? -1 : 1))
        .slice(0, CHECKED)
        .map(({ term }) => term);
    });
    if (closest.every((terms) => terms.length === 0)) return [];
    const shown = await read(closest.flat().map((term) => finds(term, false)));
    at = 0;
    return missing.flatMap(({ word }, i): CloseWords[] => {
      const terms = closest[i] ?? [];
      const found = terms.filter((_, j) => isRow(shown[at + j]));
      at += terms.length;
      return found.length === 0 ? [] : [{ written: word, words: found.slice(0, NAMED) }];
    });
  } catch {
    return [];
  }
}

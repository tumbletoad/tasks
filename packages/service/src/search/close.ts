// The words a space holds close to those a search typed, for a search that found nothing: a slip
// of the keys ("chekout") says which word was likely meant. The index's own list of words
// (storage's search_words) is read by a word's first letter and length, and a word is close by the
// rule that reads a misspelt filter key (contracts' query-terms.ts).
import { editDistance, misspelt } from "@ttasks/contracts/query-terms";
import { SEARCH_WORDS, type Query as SqlQuery, type QueryResult, type Row } from "@ttasks/storage";
import { termsOf, type Query } from "./query.ts";

/** A word the query typed that the space does not hold, and the words it holds close to it. */
export interface CloseWords {
  readonly written: string;
  readonly words: readonly string[];
}

/** At most this many words of a query are looked up, and this many close words named for each. */
const LOOKED_UP = 5;
const NAMED = 3;

/** A word as the index keeps it (unicode61, remove_diacritics 2): lower case, without accents. */
const folded = (word: string): string => word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** A word of letters alone, long enough that a slip in it can be told from another word. */
const WORD = /^\p{L}{4,}$/u;

/** The end of the range of words that start with `start`. */
const after = (start: string): string => `${start}\u{10FFFF}`;

/**
 * For each word the query typed (no phrase, none it excludes) that no word of the index starts
 * with, the index's words close to it, the most used first. Nothing when the index cannot be read:
 * the search's own answer stands.
 */
export async function closeWords(
  read: (queries: SqlQuery[]) => Promise<QueryResult[]>,
  query: Query,
): Promise<CloseWords[]> {
  const typed = termsOf(query).flatMap((t) =>
    t.type === "text" && !t.negated && !t.phrase ? [t.text] : [],
  );
  const written = [...new Set(typed)].filter((word) => WORD.test(folded(word))).slice(0, LOOKED_UP);
  if (written.length === 0) return [];
  const queries = written.flatMap((word): SqlQuery[] => {
    const own = folded(word);
    const first = own.codePointAt(0) ?? 0;
    const length = Array.from(own).length;
    return [
      {
        sql: `SELECT 1 AS held FROM ${SEARCH_WORDS} WHERE term >= $own AND term < $end LIMIT 1`,
        params: { own, end: after(own) },
        mode: "get",
      },
      {
        sql:
          `SELECT term, doc FROM ${SEARCH_WORDS} WHERE term >= $first AND term < $next ` +
          "AND length(term) BETWEEN $short AND $long",
        params: {
          first: String.fromCodePoint(first),
          next: String.fromCodePoint(first + 1),
          short: length - 2,
          long: length + 2,
        },
        mode: "all",
      },
    ];
  });
  let found: QueryResult[];
  try {
    found = await read(queries);
  } catch {
    return [];
  }
  return written.flatMap((word, i): CloseWords[] => {
    if (found[i * 2] !== null && found[i * 2] !== undefined) return [];
    const own = folded(word);
    const words = (found[i * 2 + 1] as Row[])
      .map((row) => ({ term: String(row["term"]), docs: Number(row["doc"]) }))
      .filter(({ term }) => misspelt(own, term))
      .map((close) => ({ ...close, slips: editDistance(own, close.term) }))
      .sort((a, b) => a.slips - b.slips || b.docs - a.docs || (a.term < b.term ? -1 : 1))
      .slice(0, NAMED)
      .map(({ term }) => term);
    return words.length === 0 ? [] : [{ written: word, words }];
  });
}

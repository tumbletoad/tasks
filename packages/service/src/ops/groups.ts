// Names as people type them: a fold for comparing, an edit distance, and when an unknown name is
// a typo of a known one rather than a new one: within edit distance 2 and less than half the
// name's length from it, so "Client wrok" is a typo of "Client work", while "UX" is none of "QA".

/** A3 3.4.5: an unknown name this close to an existing one is a typo, not a new group. */
export const TYPO_DISTANCE = 2;

/** Whether `wanted` is a typo of `name`: within TYPO_DISTANCE, and under half of `name`'s length. */
export function typoOf(name: string, wanted: string): boolean {
  const distance = editDistance(name, wanted, TYPO_DISTANCE);
  return distance <= TYPO_DISTANCE && distance * 2 < Array.from(name).length;
}

/** A name as it is compared: NFKC, lower case, inner spaces collapsed. */
export const fold = (name: string): string =>
  name.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

/**
 * The edit distance of two strings by code point, or `limit + 1` once it is certainly above
 * `limit`: insertions, deletions and substitutions each cost one.
 */
export function editDistance(a: string, b: string, limit: number): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (Math.abs(x.length - y.length) > limit) return limit + 1;
  let previous = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i += 1) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= y.length; j += 1) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      const value = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
      current.push(value);
      best = Math.min(best, value);
    }
    if (best > limit) return limit + 1;
    previous = current;
  }
  return Math.min(previous[y.length] ?? limit + 1, limit + 1);
}

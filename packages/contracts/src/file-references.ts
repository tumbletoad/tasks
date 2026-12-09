// Where a text names one of its files at a place in it: a link whose address is
// `attachment:<N>` (the Nth file of the write that attaches it) or `attachment:at_…` (the file's
// ID, as it is stored). Any label names it, an empty one too. Code is text: a reference inside a
// code span or a fenced block is never read. One rule for every reader: storage turns N into the
// ID, the service names a run's copies, and the page puts a file's chip where it stands.

/** A code span or a fenced block, or a reference with the opening of its link before it. */
const REFERENCE = /(`+)[^]*?\1|(!?\[[^[\]\n]{0,500})?\]\(attachment:(\d{1,4}|at_[0-9a-z]{26})\)/gu;

export interface FileReference {
  /** Where the reference starts: its link's `!` or `[`, or `]` when the text has no opening. */
  readonly at: number;
  /** Where it ends, after its `)`. */
  readonly end: number;
  /** What stands before the `](`: `![label`, `[label`, or nothing. */
  readonly opening: string;
  /** A number from 1, or a file's ID. */
  readonly target: string;
}

/** The text's references to files, in their order, none read from code. */
export function fileReferences(text: string): FileReference[] {
  const found: FileReference[] = [];
  for (const match of text.matchAll(REFERENCE)) {
    const target = match[3];
    if (target === undefined) continue;
    found.push({
      at: match.index,
      end: match.index + match[0].length,
      opening: match[2] ?? "",
      target,
    });
  }
  return found;
}

/**
 * The text with each reference `name` gives a replacement for put in its place, link and all;
 * every other part stays as it is.
 */
export function replaceReferences(
  text: string,
  name: (reference: FileReference) => string | undefined,
): string {
  let out = "";
  let at = 0;
  for (const reference of fileReferences(text)) {
    const said = name(reference);
    if (said === undefined) continue;
    out += text.slice(at, reference.at) + said;
    at = reference.end;
  }
  return out + text.slice(at);
}

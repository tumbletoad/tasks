// The texts a search document is made of (tree/search.ts): its lines, and a source's words, a
// link's among them.
/** The non-empty texts, one per line. */
export const lines = (values: readonly unknown[]): string =>
  values.filter((v): v is string => typeof v === "string" && v !== "").join("\n");

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** A link's scheme, its user and password, then its address and path up to a query or fragment. */
const LINK_PARTS = /^(?:[a-z][a-z\d+.-]*:)?(?:\/\/(?:[^/?#]*@)?)?(?<address>[^?#]*)/iu;

/**
 * What a person reads as a link's own words: its address as they typed it (a host in its own
 * script, with its port, without `www.`) and its path, decoded, for any link or text that only
 * looks like one. The scheme and `www` stand in nearly every link, so they would find every linked
 * task; a query and a fragment are mostly tracking and session values; a user and password are
 * not the page's words, and a password must never find a task.
 */
function linkWords(url: unknown): string | null {
  if (typeof url !== "string" || url === "") return null;
  const address = LINK_PARTS.exec(url)?.groups?.["address"] ?? "";
  return decoded(address.replace(/^www\./iu, ""));
}

/** A source's words in the document of a task it is linked to: its title, who, ref, key and link. */
export const sourceWords = (s: {
  title: unknown;
  who: unknown;
  ref: unknown;
  key: unknown;
  url: unknown;
}): unknown[] => [s.title, s.who, s.ref, s.key, linkWords(s.url)];

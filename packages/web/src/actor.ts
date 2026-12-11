// Who did or asked something, as the page names them, from the label the service recorded it
// under: `user` for the person, `import`, or an agent. A connection records an agent as
// `agent:<instance>`, a session TTasks started as `agent:<instance>:<session>`, and one that did not
// say which agent it is as `agent:unknown` (a shell) or `agent:manual` (a hand-made tools entry).
// It imports no code, so a test that runs without a page can read it.
import type { Instance } from "@ttasks/contracts/runs";

type MessageId = keyof typeof import("./i18n/en.json");
/** A message of the catalogue, as `Msg` (row/model.ts) holds one. */
type Msg = { readonly id: MessageId };
type Translate = (id: MessageId) => string;

/** The words for the person, an import, and an agent that did not say who it is. */
export interface ActorWords {
  readonly user: MessageId;
  readonly import: MessageId;
  readonly agent: MessageId;
}

/** As a name: "You", "Import", "Agent". */
const AS_NAME: ActorWords = {
  user: "thread.you",
  import: "thread.import",
  agent: "thread.agent",
};

/** Inside a sentence that says less of an agent that did not say who it is: "you", "the import", "an agent". */
export const IN_TEXT: ActorWords = {
  user: "library.you",
  import: "library.import",
  agent: "library.agent",
};

export interface Actor {
  /** What a message selects on: the person, an import, or `other`. */
  readonly who: "user" | "import" | "other";
  /** Its name: its instance's label, else its own name without the prefix, else `words`'. */
  readonly name: string | Msg;
  /** The instance the page knows it by. */
  readonly instance?: Instance;
}

/** The instance's label, or its key when this machine does not have it. */
export const instanceName = (key: string, instances: readonly Instance[]): string =>
  instances.find((i) => i.key === key)?.label ?? key;

export function actorOf(
  by: string,
  instances: readonly Instance[],
  words: ActorWords = AS_NAME,
): Actor {
  if (by === "user") return { who: "user", name: { id: words.user } };
  if (by === "import") return { who: "import", name: { id: words.import } };
  // The session part is not a name: the instance before it is.
  const key = by.replace(/^agent:/u, "").split(":")[0] ?? "";
  if (key === "" || key === "unknown" || key === "manual") {
    return { who: "other", name: { id: words.agent } };
  }
  const instance = instances.find((i) => i.key === key);
  return instance === undefined
    ? { who: "other", name: key }
    : { who: "other", name: instance.label, instance };
}

/** The actor's name in words. */
export function actorName(
  by: string,
  instances: readonly Instance[],
  t: Translate,
  words: ActorWords = AS_NAME,
): string {
  const { name } = actorOf(by, instances, words);
  return typeof name === "string" ? name : t(name.id);
}

/**
 * The actor's name where it starts a sentence: "An agent", "You", "The import", or an agent's own
 * label as it is.
 */
export function actorStarting(by: string, instances: readonly Instance[], t: Translate): string {
  const { name } = actorOf(by, instances, IN_TEXT);
  if (typeof name === "string") return name;
  const words = t(name.id);
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** A message's values for who did it: `who` selects the person or an import, `by` names the rest. */
export function whoValues(
  by: string,
  instances: readonly Instance[],
): { readonly who: Actor["who"]; readonly by: string | Msg } {
  const { who, name } = actorOf(by, instances);
  return { who, by: name };
}

/**
 * `whoValues` in words inside a sentence, for `t`: "Changed by an agent". A change whose author the page does not know (it came before a
 * reload) names no one: the person's words for it ("Changed elsewhere") say only where.
 */
export function whoWords(
  by: string | undefined,
  instances: readonly Instance[],
  t: Translate,
): { readonly who: Actor["who"]; readonly by: string } {
  if (by === undefined) return { who: "user", by: "" };
  return { who: actorOf(by, instances).who, by: actorName(by, instances, t, IN_TEXT) };
}

/** What stands beside an actor's name: its instance's app mark, or the name's initials. */
export type ActorMark =
  { readonly target: string; readonly app: string } | { readonly letters: string };

/**
 * The actor as a thread shows it: its name, and the mark beside it, which is its instance's app
 * mark, else the first letters of the name's first two words.
 */
export function actorShown(
  by: string,
  instances: readonly Instance[],
  t: Translate,
): { readonly who: string; readonly mark: ActorMark } {
  const { name, instance } = actorOf(by, instances);
  const who = typeof name === "string" ? name : t(name.id);
  if (instance !== undefined) return { who, mark: instance };
  return { who, mark: { letters: initials(who) } };
}

/** The first letters of a name's first two words, or `?`. */
export function initials(name: string): string {
  const letters = name
    .split(/[-_ :·]+/u)
    .filter((w) => w !== "")
    .slice(0, 2)
    .map((w) => w.slice(0, 1).toUpperCase())
    .join("");
  return letters === "" ? "?" : letters;
}

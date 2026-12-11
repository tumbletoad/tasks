// Finding a setting by the words a person would use: every setting and page of Settings that this
// copy shows, the section it is on, its label, its description, and the other words people say for
// it ("dark" finds the theme). A setting's place on its page carries `data-setting`, which a found
// one leads to; a page that is one list of things, or whose setting this copy lacks, leads to the
// page.
import type { MessageId, Translate } from "../i18n/intl.tsx";
import type { Section } from "./settings-address.tsx";

export interface Findable {
  readonly section: Section;
  /** The `data-setting` of its place on the page; none for a page found whole. */
  readonly setting?: string;
  readonly label: MessageId;
  /** Its description on the page, then the words people use for it. */
  readonly words: readonly MessageId[];
}

/** What this copy of Settings shows that another may not. */
export interface Here {
  /** In TTasks's window, with its scale; a browser's zoom is its own. */
  readonly window: boolean;
  /** This copy updates itself, so About has the switch that looks for new versions. */
  readonly updates: boolean;
}

/** What Settings shows here, in its order. */
export const findable = (here: Here): readonly Findable[] => [
  {
    section: "appearance",
    setting: "theme",
    label: "settings.theme",
    words: [
      "settings.sumi",
      "settings.sumiNote",
      "settings.washi",
      "settings.washiNote",
      "settings.systemNote",
      "find.theme",
    ],
  },
  {
    section: "appearance",
    setting: "scale",
    label: "settings.scale",
    words: [here.window ? "settings.scaleNote" : "settings.scaleBrowser", "find.scale"],
  },
  {
    section: "keyboard",
    setting: "single-keys",
    label: "settings.singleKeys",
    words: ["settings.singleKeysNote", "find.singleKeys"],
  },
  { section: "keyboard", setting: "keys", label: "settings.showKeys", words: ["find.keys"] },
  { section: "apps", label: "apps.title", words: ["apps.lead", "find.apps"] },
  {
    section: "apps",
    setting: "ask-usage",
    label: "settings.askUsage",
    words: ["settings.askUsageNote", "find.askUsage"],
  },
  {
    section: "terminal",
    setting: "terminal",
    label: "settings.open",
    words: ["settings.terminal", "find.terminal"],
  },
  { section: "phones", label: "phones.title", words: ["phones.lead", "find.phones"] },
  { section: "levels", label: "levels.heading", words: ["levels.lead", "find.levels"] },
  { section: "files", label: "files.heading", words: ["files.lead", "find.files"] },
  { section: "backups", setting: "folder", label: "backups.folder", words: ["find.backups"] },
  {
    section: "about",
    setting: "versions",
    label: "about.versions",
    words: [
      "about.title",
      "about.page",
      "about.window",
      "about.system",
      "about.copy",
      "find.versions",
      ...(here.updates ? [] : (["updates.notHere", "find.updates"] as const)),
    ],
  },
  ...(here.updates
    ? [
        {
          section: "about",
          setting: "updates-check",
          label: "updates.check",
          words: ["updates.checkNote", "find.updates"],
        } as const,
      ]
    : []),
  {
    section: "about",
    setting: "places",
    label: "about.places",
    words: ["about.program", "about.data", "find.places"],
  },
  {
    section: "about",
    setting: "terms",
    label: "about.terms",
    words: [
      "about.title",
      "about.licence",
      "about.licenceName",
      "about.privacy",
      "about.website",
      "about.notices",
      "find.terms",
    ],
  },
];

/** What tells one apart from the others: a React key, an option's ID. */
export const keyOf = (item: Findable): string => item.setting ?? item.section;

/** The values the descriptions name, empty: their words around them are what is searched. */
const BLANKS = { search: "", space: "", larger: "", smaller: "", reset: "" } as const;

/** Lower case, without accents, in words. */
const wordsOf = (text: string): string[] =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

/**
 * The settings `query` finds, best first: every word of it begins a word of the setting's label,
 * description or other words. One whose label begins with the query comes first, then one whose
 * label holds every word, then the rest, each in Settings' order.
 */
export function findSettings(
  query: string,
  t: Translate,
  items: readonly Findable[],
): readonly Findable[] {
  const asked = wordsOf(query);
  if (asked.length === 0) return [];
  const found: { readonly item: Findable; readonly rank: number }[] = [];
  for (const item of items) {
    const label = wordsOf(t(item.label));
    const all = [...label, ...item.words.flatMap((id) => wordsOf(t(id, BLANKS)))];
    const begins = (words: readonly string[]) =>
      asked.every((part) => words.some((word) => word.startsWith(part)));
    if (!begins(all)) continue;
    const whole = asked.join(" ");
    const rank = label.join(" ").startsWith(whole) ? 2 : begins(label) ? 1 : 0;
    found.push({ item, rank });
  }
  // A stable sort: the same rank keeps Settings' order.
  return found.sort((a, b) => b.rank - a.rank).map((f) => f.item);
}

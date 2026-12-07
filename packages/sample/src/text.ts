// The Mira sample's names and texts: fixture text only, for the invented Mira Okafor and her space
// "Mira" with reference prefix M. No real people, employers or customers.
import { EFFORT_LEVELS } from "@ttasks/contracts/preferences";

export const MIRA = {
  name: "Mira",
  slug: "mira",
  owner: "Mira Okafor",
  refPrefix: "M",
  machine: { name: "mira-desktop", os: "linux" },
} as const;

/** The sample's task titles: fixture text a trial seeds a space of its own with. */
export const TITLES = [
  "Fix appointment time zones",
  "Review the invoice export",
  "Draft the Q1 portal roadmap",
  "Answer the clinic about sync delays",
  "Update the onboarding checklist",
  "Prepare the sprint demo",
  "Write the release notes for 2.3",
  "Check the backup restore drill",
  "Clean up the old feature flags",
  "Migrate the reports to the new API",
  "Read the accessibility audit",
  "Plan the team offsite",
  "Book the dentist",
  "Renew the passport",
  "Plant the spring bulbs",
  "Repair the garden fence",
  "Reply to the accountant",
  "Order printer toner",
  "Call the plumber about the leak",
  "Sort the photo archive",
];

export const SUMMARIES = [
  "",
  "",
  "Next: compare the two exports",
  "Waiting for the clinic's answer",
  "Draft is half done",
  "Needs a decision on scope",
  "Blocked on access to staging",
];

export const CONTEXTS = [
  "",
  "## Context\n\nThe clinic stores local times without a zone.\n",
  "Steps:\n\n1. Export last month.\n2. Compare totals.\n",
  "See the portal ticket for the full thread.\n",
];

export const NOTES = [
  "Ask Tomas whether the old export can be retired.",
  "Remember the spare key is with the neighbours.",
  "Prefer UTC plus the clinic's zone ID, never local times.",
];

export const LOGS = [
  "Reproduced the issue with the fixture data.",
  "Compared both exports: totals match.",
  "Decided to keep the old endpoint until March.",
  "Asked the clinic for a sample file.",
];

export const OUTCOMES = [
  "Shipped in 2.3.",
  "Done, nothing left to follow up.",
  "Dropped: no longer needed.",
];

export const STATUSES = ["open", "open", "waiting", "review", "backlog"];
// S, M and L: three of the levels a space starts with.
export const EFFORTS = [null, ...EFFORT_LEVELS.slice(1, 4).map((level) => level.key)];
export const LOG_KINDS = ["progress", "evidence", "decision", "question"] as const;

/** The first number in a generated source key: `jira:LUM-1000` for the first task. */
export const SOURCE_NUMBER_BASE = 1000;

export const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The knowledge page an agent writes on the portal project, and the line Mira adds to it. */
export const PAGE = {
  title: "Release checklist",
  brief: "What every portal release goes through",
  body: [
    "## Before the release",
    "",
    "1. Run the export comparison against last month.",
    "2. Check the clinic's time zones in staging.",
    "3. Write the release notes.",
    "",
    "## After the release",
    "",
    "- Watch the sync queue for an hour.",
    "- Tell the clinic what changed.",
    "",
  ].join("\n"),
  added: "- Close the release's tickets.",
} as const;

/** The page Mira writes on her Home project and then moves to the Trash. */
export const TRASHED_PAGE = { title: "Old wifi notes", body: "The router moved to the hall." };

/** Mira's routine in the Garden project. */
export const ROUTINE = {
  title: "Water the garden",
  rule: "FREQ=WEEKLY;BYDAY=SA",
  tz: "Europe/Amsterdam",
} as const;

/** The task with a run of its own that Mira moves to the Trash. */
export const TRASHED_TASK = {
  title: "Rewrite the pricing page",
  request: "Draft a shorter pricing page.",
  answer: "A draft of the shorter pricing page is in the task's folder.",
} as const;

/** The project of awkward rows, at the top. */
export const ODD_CORNERS = "Odd corners";

const LONG_TITLE =
  "A title as long as a title may be, because someone pasted the whole first paragraph of a " +
  "message into it: the clinic asks whether the appointment export can also carry the room, the " +
  "practitioner and the reason for the visit, and whether that could be ready before the " +
  "spring holidays begin next month";

/** The awkward tasks: long, in other scripts, with emoji and marks, and one with only a title. */
export const ODD_TASKS: readonly { title: string; brief?: string; description?: string }[] = [
  {
    title: LONG_TITLE,
    brief: "A brief that keeps going ".repeat(16).trim(),
  },
  { title: "東京オフィスの鍵を返す", brief: "受付に預ける" },
  { title: "مراجعة العقد مع المورد", brief: "قبل نهاية الشهر" },
  { title: "Позвонить в банк насчёт карты" },
  { title: "ग्राहक को जवाब देना" },
  { title: "Ελέγξτε τους λογαριασμούς του Μαρτίου" },
  { title: "🎉 Plan the launch party 🚀", brief: "🍕 or 🌮? Ask the team 👩‍💻👨‍🔧" },
  { title: "Fix the 🇳🇱 keyboard layout" },
  { title: 'Escape <b>this</b> & "that" in titles', brief: "*Not* bold, `not` code" },
  { title: "Café crème, naïve résumé, Ångström" },
  { title: "Only a title" },
  {
    title: "A description with everything Markdown has",
    description: [
      "# A heading",
      "",
      "Some **bold**, some *italic*, some `code` and [a link](https://example.com).",
      "",
      "> A quote that runs on for a while to see how a long quoted line wraps in the window.",
      "",
      "- A list",
      "  - with a level below",
      "- [ ] and a box to tick",
      "",
      "| Column | Another |",
      "| --- | --- |",
      "| 1 | two |",
      "",
      "```ts",
      'const answer = "forty-two";',
      "```",
      "",
    ].join("\n"),
  },
];

/** The chain of subtasks, each under the one before, from the top task down. */
export const NESTED = [
  "Nested: the top task",
  "Nested: one level down",
  "Nested: two levels down",
  "Nested: three levels down",
  "Nested: four levels down",
  "Nested: five levels down",
];

/** The task with many notes, and how many. */
export const MANY_NOTES = { title: "A task with many notes", count: 40 } as const;

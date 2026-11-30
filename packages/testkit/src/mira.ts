// The Mira sample's names, options and texts, shared by its generator (mira-tree.ts) and the
// tests and scripts that read it. Fixture text only, for the invented Mira Okafor and her space
// "Mira" with reference prefix M.
import { EFFORT_LEVELS } from "@ttasks/contracts/preferences";
import { CheckedDriver, DEFAULT_DRIVER, loadDriver, type Id } from "@ttasks/storage";

export const MIRA = {
  name: "Mira",
  slug: "mira",
  owner: "Mira Okafor",
  refPrefix: "M",
  machine: { name: "mira-desktop", os: "linux" },
} as const;

/** The default seed and size of `pnpm seed`. */
export const DEFAULT_SEED = "mira";
export const DEFAULT_TASKS = 24;
export const MAX_TASKS = 2000;

export interface MiraOptions {
  seed?: string;
  /** Tasks to generate, 1 to 2,000. */
  tasks?: number;
  /** The app version written into space.json. */
  appVersion?: string;
  /** The space's authority machine. Default: one drawn from the seed. */
  machineId?: Id<"m">;
  /**
   * The authority machine's OS, which its folders take the form of. A service that runs as that
   * machine on another OS cannot give anything a folder. Default: Linux.
   */
  os?: "linux" | "macos" | "windows";
}

export interface SeededSpace {
  folder: string;
  /** The space's authority machine, which registered itself on the first open. */
  machine: Id<"m">;
  /** Rows per table. */
  counts: Record<string, number>;
}

let checked: Promise<CheckedDriver> | undefined;

/** The default driver, through the start-up check, once per process. */
export const checkedDriver = (): Promise<CheckedDriver> =>
  (checked ??= loadDriver(DEFAULT_DRIVER).then((driver) => CheckedDriver.check(driver)));

// ---------------------------------------------------------------------------------------------
// Fixture text. Invented: no real people, employers or customers.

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

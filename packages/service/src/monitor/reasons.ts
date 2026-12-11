// Why TTAM Core reads no usage for an account (its `status.error` and `status.unavailable`), in
// the words the page shows. TTAM writes for a person who runs it: some reasons tell them to pass it
// a flag, edit its settings file or set a reading on, none of which a person can do in TTasks.
// Those reasons are in REASONS, in TTasks's own words. A reason REASONS does not know keeps its
// sentences that name none of TTAM's own settings: the fact stays, TTAM's advice goes.
import { MONITOR_NAME, PRODUCT_NAME } from "@ttasks/brand";

const REASONS: readonly { readonly said: RegExp; readonly says: (found: string) => string }[] = [
  // macOS, Claude Code, Antigravity and the Cursor CLI: "… keeps its sign-in in the macOS
  // keychain, and reading it is turned off." TTasks starts the core without `--keychain`.
  {
    said: /^(.* the macOS keychain), and reading it is turned off\.$/su,
    says: (found) => `${found}, which ${PRODUCT_NAME} does not read.`,
  },
];

/** A sentence that names one of TTAM's own settings: a flag, a table of its file, the file. */
const TTAM_ONLY = /--[a-z]|\[[a-z]+\]|config\.toml|\bttam\b/u;

/** What the page says when nothing of a reason is left to show. */
const NOT_READ = "Its plan usage is not read.";

/** `reason` as the page shows it: TTAM named as the page names it, and no advice for TTAM. */
export function reasonOf(reason: string): string {
  for (const { said, says } of REASONS) {
    const found = said.exec(reason)?.[1];
    if (found !== undefined) return named(says(found));
  }
  const facts = reason
    .trim()
    .split(/(?<=\.)\s+(?=[A-Z])/u)
    .filter((sentence) => !TTAM_ONLY.test(sentence));
  return named(facts.length > 0 ? facts.join(" ") : NOT_READ);
}

/** TTAM as the page names it: TTAM Core. */
const named = (text: string): string => text.replace(/\bTTAM\b(?! Core)/gu, MONITOR_NAME);

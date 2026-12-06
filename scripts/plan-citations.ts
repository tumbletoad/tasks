// Finds a citation of the plan outside it: a section of a plan document ("A1 3.18"), a milestone
// ("M1.07"), a plan document named as the source ("A4's order"), or a numbered lab row or review
// round. The plan changes and its numbers go with it, so text gives the reason itself. A test ID
// keeps its plan number: it is a name, not a citation.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryFiles } from "./machine-facts.ts";

export interface Citation {
  file: string;
  line: number;
  found: string;
}

const CITATION = new RegExp(
  [
    // A section, "A1 3.18". Not an ID such as `[A1.5.x]`, nor an SVG arc's numbers.
    String.raw`(?<![[\w.-])A[1-7] \d+(?:\.\d+)*(?!\w|\.\w| -?\d)`,
    // A milestone, "M3.07". Not a coordinate pair such as an SVG move's `M12.25 8`.
    String.raw`(?<![[\w.-])M\d{1,2}\.\d{2}(?![\w.]|[ ,]-?\d)`,
    String.raw`(?<![\w.-])A[1-7]['’]s\b`,
    String.raw`\b[Ll]ab rows? [A-Z]\d|\b[Rr]eview rounds? \d`,
    String.raw`\b(?:MIL|DA)-\d+\b`,
    // A plan row in parentheses, "(R7)" or "(U3: …)"; not a call such as `may(S1)` or a key (F2).
    String.raw`(?<![\w$.])\([ADLRSUX]\d{1,2}[:)]`,
  ].join("|"),
  "gu",
);

/** The plan itself, the list of test IDs, and this check with its examples. */
function skipped(file: string): boolean {
  return (
    file === "docs/PLAN.md" ||
    file === "tests/ids.txt" ||
    file === "pnpm-lock.yaml" ||
    file === "scripts/plan-citations.ts" ||
    file === "scripts/plan-citations.test.ts"
  );
}

/** The citations in one text. */
export function findPlanCitations(file: string, text: string): Citation[] {
  return text
    .split(/\r?\n/)
    .flatMap((line, i) =>
      [...line.matchAll(CITATION)].map((m) => ({ file, line: i + 1, found: m[0] })),
    );
}

/** The citations in every file of the repository at `root`. */
export function scanPlanCitations(root: string): Citation[] {
  const citations: Citation[] = [];
  for (const file of repositoryFiles(root)) {
    if (skipped(file)) continue;
    let bytes: Buffer;
    try {
      bytes = readFileSync(join(root, file));
    } catch {
      continue; // listed in the index but deleted in the working tree
    }
    if (bytes.includes(0)) continue;
    citations.push(...findPlanCitations(file, bytes.toString("utf8")));
  }
  return citations;
}

export function explain(citation: Citation): string {
  return `${citation.file}:${String(citation.line)}: "${citation.found}". Give the reason itself: the plan's numbers change.`;
}

import { describe, expect, test } from "vitest";
import { explain, findPlanCitations, scanPlanCitations } from "./plan-citations.ts";
import { repoRoot } from "./run.ts";

const found = (text: string) => findPlanCitations("x.ts", text).map((c) => c.found);

describe("[A7.3.3.no-plan-citations] no citation of the plan outside it", () => {
  test("no file outside the plan cites it", () => {
    expect(scanPlanCitations(repoRoot).map(explain)).toEqual([]);
  });

  test.each([
    ["a section", "// The writer refuses it (A1 3.18).", "A1 3.18"],
    ["a subsection", "/** The checks of A2 3.8.4 step 6. */", "A2 3.8.4"],
    ["a section in a possessive", "# A7 3.18.4's nightly job", "A7 3.18.4"],
    ["a milestone", "// Export bundles (M3.07): the exporter.", "M3.07"],
    ["a plan document as the source", 'test("trimmed in A4\'s order", () => {});', "A4's"],
    ["a lab row", "# It read a byte order mark (lab row R09).", "lab row R0"],
    ["a review round", "// Review round 2: the cleanup reset it.", "Review round 2"],
    ["a plan row", "// The reason (DA-18), and MIL-02.", "DA-18"],
    ["a row in parentheses", "// Launching is the user's (R7).", "(R7)"],
    ["a row before its reason", "// No heading (U3: the tab names it).", "(U3:"],
  ])("finds %s", (_kind, text, citation) => {
    expect(found(text)).toContain(citation);
  });

  test("lets test IDs, other names and drawing data pass", () => {
    expect(
      found(
        [
          'describe("[A1.5.restore] a restore", () => {});',
          "a property test, `A5.3.4.web.today-disjoint`, and [A2.3.10.cli.accept]",
          "No R8 in the release build; X11 and Wayland; an A4 sheet.",
          '<path d="M1.5 2.5L3 4M12.5 8 10 9"/>',
          "Node 26.13.1, version 1.2.3, fixture M14.",
          "read.may(S1), a control character (C0, DEL), rename (F2), none (P4).",
          '<path d="M12 6.5 v13"/>',
          '<path d="M1.5,2.5L3,4"/>',
          "Mac mini (M2 16 GB).",
          "Schedule a review round before merging.",
          "Lab rows show the results side by side.",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  test("a finding says where it is and what to write instead", () => {
    expect(findPlanCitations("docs/a.md", "x\nIt goes (A1 3.2).").map(explain)).toEqual([
      'docs/a.md:2: "A1 3.2". Give the reason itself: the plan\'s numbers change.',
    ]);
  });
});

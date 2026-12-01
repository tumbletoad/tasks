// Names as people type them, and possible duplicates by title (A3 3.4.5): the pure rules.
import { describe, expect, test } from "vitest";
import { editDistance } from "./groups.ts";
import { duplicateWarning, similarTitles } from "./similar.ts";

describe("[A3.3.4.add.names] names, typos and similar titles", () => {
  test("an edit distance stops at its limit", () => {
    expect(editDistance("kitten", "sitting", 5)).toBe(3);
    expect(editDistance("a", "abcdef", 2)).toBe(3);
  });

  test("similar titles: close trigrams, but other numbers are never close", () => {
    expect(similarTitles("Fix appointment timezones", "Fix appointment time zones")).toBe(true);
    expect(similarTitles("Call Jonas about the invoice", "call jonas about invoice")).toBe(true);
    expect(similarTitles("Fix DST bug in reports", "Fix appointment time zones")).toBe(false);
    expect(similarTitles("Invoice 12", "Invoice 13")).toBe(false);
    expect(similarTitles("", "")).toBe(false);
    const siblings = ["M-2", "M-3", "M-4", "M-5"].map((ref) => ({
      ref,
      title: "Fix the export",
      destination: { project: "p_1", area: null, inbox: false },
    }));
    expect(
      duplicateWarning("tasks.1", "Fix the export", { project: "p_1", area: null, inbox: false }, [
        ...siblings,
        { ...siblings[0], ref: "M-9", destination: { project: "p_2", area: null, inbox: false } },
      ] as never),
    ).toBe("tasks.1: possible duplicate of M-2, M-3, M-4 and 1 more (same project, similar title)");
    expect(
      duplicateWarning(
        "tasks.0",
        "Fix the export",
        { project: null, area: null, inbox: true },
        siblings,
      ),
    ).toBeUndefined();
  });
});

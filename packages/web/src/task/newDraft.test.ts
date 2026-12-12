// A new task's draft keeps the day its title was typed on, and its shortcuts are read with it.
import { describe, expect, test } from "vitest";
import { emptyDraft, readTitle, titled } from "./newDraft.ts";

const reading = (today: string) => ({ today, areas: [], projects: [] });

describe("[A7.3.12.new-task.web.day] a draft is read on the day its title was typed", () => {
  test("“tomorrow” typed on Monday is Tuesday when the draft is read on Tuesday", () => {
    const monday = titled(emptyDraft(undefined), "Call the bank tomorrow", "2026-12-07");
    expect(monday.day).toBe("2026-12-07");
    expect(readTitle(monday, reading("2026-12-08")).task.due).toBe("2026-12-08");
    // More words on a later day keep the first day.
    expect(titled(monday, "Call the bank tomorrow p1", "2026-12-08").day).toBe("2026-12-07");
  });

  test("an emptied title has no day, so the draft is blank again and new words take today's", () => {
    const emptied = titled(
      titled(emptyDraft(undefined), "Call the bank", "2026-12-07"),
      "",
      "2026-12-08",
    );
    expect(emptied).toEqual(emptyDraft(undefined));
    expect(titled(emptied, "Pay the rent tomorrow", "2026-12-08").day).toBe("2026-12-08");
  });
});

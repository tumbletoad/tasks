// The comparison of the sample across an upgrade takes a status a later step renames by its new
// key, and nothing else.
import { describe, expect, test } from "vitest";
import { differences, renamedSince } from "./sample-check.ts";

const read = (statuses: string[]) => ({
  tree: { root: "sp_1", rows: statuses.map((status, i) => ({ key: `S-${String(i)}`, status })) },
  runs: [{ id: "run_1", state: "waiting" }],
});

describe("[A2.3.12.8.build.release-sample-renames] the sample reads the same across a step that renames a status", () => {
  test("a renamed status matches its new key; any other change still differs", () => {
    const before = renamedSince(read(["open", "waiting"]), { major: 1, minor: 2 });
    expect(differences(before, read(["open", "blocked"]))).toEqual([]);
    expect(differences(before, read(["open", "open"]))).toEqual([
      'tree.rows[1].status: before "blocked", after "open"',
    ]);
    expect(differences(before, read(["blocked", "blocked"]))).toEqual([
      'tree.rows[0].status: before "open", after "blocked"',
    ]);
  });

  test("a sample made at the step's format or later is read as it is", () => {
    expect(renamedSince(read(["waiting"]), { major: 1, minor: 3 })).toEqual(read(["waiting"]));
  });
});

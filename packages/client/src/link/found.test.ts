// What the computer's search found, as the phone's Search shows it under its own results: the
// live row wins, the answer goes with the link, a search that fails ends, and the page line is true.
import { describe, expect, test } from "vitest";
import type { NodeRow, TaskRow } from "../store/rows.ts";
import {
  answerFor,
  computerPageOf,
  foundShown,
  searchAnswerOf,
  type FoundAll,
  type SearchAnswer,
} from "./found.ts";

const nodes = new Map<string, NodeRow>([
  ["sp_1", { id: "sp_1", kind: "space", title: "Mira" } as unknown as NodeRow],
]);
const liveRow = (id: string, lifecycle = "active") =>
  ({
    id,
    ref: `M-${id}`,
    title: `Fixture live ${id}`,
    lifecycle,
    parent: "sp_1",
    position: "a",
    version: 7,
  }) as unknown as TaskRow;

const reply = (total: number | "10000+", rows: Record<string, unknown>[]) => ({
  status: 200,
  body: { result: { scope: "all", parsed: "lantern", total, first: 1, rows } },
});
const task = (id: string, lifecycle: string, more: Record<string, unknown> = {}) => ({
  kind: "task",
  id,
  ref: `M-${id}`,
  title: `Fixture found ${id}`,
  lifecycle,
  status: "open",
  inbox: false,
  ...more,
});
const foundOf = (answer: SearchAnswer): FoundAll => {
  if (answer.kind !== "found") throw new Error("the search failed");
  return answer.found;
};

describe("[S5.phone.search-all] what the computer found is shown under the phone's own, held to the live rows", () => {
  test("the live row wins: a task the feed holds is its row; one called open and gone since is not shown; only a finished one without a row is drawn from the answer", () => {
    const found = foundOf(
      searchAnswerOf(
        reply(4, [
          task("1", "active", { snippet: "the brass lantern" }),
          task("2", "active"),
          task("3", "completed", { completed: "2026-11-30", ending: "Fixture outcome" }),
          task("4", "completed"),
        ]),
      ),
    );
    // 1 is open and in the feed; 2 was checked off since and left it; 4 was reopened since.
    const live = new Map([
      ["1", liveRow("1")],
      ["4", liveRow("4")],
    ]);
    const shown = foundShown(found, live, new Set(), new Map(), nodes);
    expect(shown.map((f) => [f.row.id, f.row.version, f.row.lifecycle])).toEqual([
      ["1", 7, "active"],
      ["3", 0, "completed"],
      ["4", 7, "active"],
    ]);
    expect(shown[0]?.snippet).toBe("the brass lantern");
    expect(shown[1]?.row).toMatchObject({ completed_on: "2026-11-30", ending: "Fixture outcome" });
    // Unknown from a search: no creation time.
    expect(shown[1]?.row.created_at).toBe(0);
  });

  test("a task the phone's own results show is not shown again; a finished one trashed since is gone", () => {
    const found = foundOf(searchAnswerOf(reply(2, [task("1", "active"), task("3", "completed")])));
    const shown = foundShown(
      found,
      new Map([["1", liveRow("1")]]),
      new Set(["1"]),
      new Map([["3", "trash"]]),
      nodes,
    );
    expect(shown).toEqual([]);
  });

  test("a finished subtask is the subtask of its task while the phone holds that task, by the reference the answer names", () => {
    const found = foundOf(
      searchAnswerOf(
        reply(2, [
          task("5", "completed", { under: "M-1" }),
          task("6", "completed", { under: "M-9" }),
        ]),
      ),
    );
    const shown = foundShown(found, new Map([["1", liveRow("1")]]), new Set(), new Map(), nodes);
    expect(shown.map((f) => [f.row.id, f.row.above, f.row.parent])).toEqual([
      ["5", "1", "sp_1"],
      ["6", undefined, "sp_1"],
    ]);
  });

  test("the answer goes with the link and with the words it was asked for", () => {
    const asked = { q: "lantern", answer: searchAnswerOf(reply(0, [])) };
    expect(answerFor(asked, " lantern ", true)).toBe(asked.answer);
    expect(answerFor(asked, "lantern", false)).toBeUndefined();
    expect(answerFor(asked, "lanterns", true)).toBeUndefined();
    expect(answerFor(undefined, "lantern", true)).toBeUndefined();
  });

  test("a search that fails ends: with the computer's reason, or none when it did not answer", () => {
    expect(
      searchAnswerOf({
        status: 400,
        body: { error: { code: "invalid_input", message: "Fixture reason." } },
      }),
    ).toEqual({ kind: "failed", why: "Fixture reason." });
    expect(searchAnswerOf(undefined)).toEqual({ kind: "failed", why: undefined });
  });

  test("the page line says how many the computer found and how many its page holds, or nothing", () => {
    const rows = Array.from({ length: 25 }, (_, i) => task(String(i), "active"));
    expect(computerPageOf(foundOf(searchAnswerOf(reply(30, rows))))).toEqual({
      total: 30,
      page: 25,
    });
    expect(computerPageOf(foundOf(searchAnswerOf(reply(25, rows))))).toBeUndefined();
    expect(computerPageOf(foundOf(searchAnswerOf(reply("10000+", rows))))?.total).toBe(10_000);
  });
});

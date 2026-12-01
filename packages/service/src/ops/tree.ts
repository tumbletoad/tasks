// What a tree space does not take, refused by name before anything is written: a field or a form
// of a tool that has no place on a tree.
import { AppError, type AnyEntry } from "@ttasks/contracts";
import type { Operation } from "@ttasks/storage";
import { parseQuery, termsOf } from "../search/query.ts";
import { invalid } from "./errors.ts";

/** The refusal of a field or a form the tree does not take. */
export const notOnTreeYet = (what: string): AppError =>
  new AppError({ code: "op_unknown", message: `${what} does not work in this version.` });

/** A search's filter on what a tree has no form for: a proposed task or a task's place. */
function searchGap(input: Record<string, unknown>): string | undefined {
  if (typeof input["q"] !== "string") return undefined;
  let terms: ReturnType<typeof termsOf>;
  try {
    terms = termsOf(parseQuery(input["q"]));
  } catch {
    // The search refuses a query it cannot read itself, after the schema's own limits.
    return undefined;
  }
  const gap = terms.find(
    (t) =>
      t.type === "filter" &&
      ((t.key === "is" && t.value.toLowerCase() === "proposed") ||
        (t.key === "has" && t.value.toLowerCase() === "place")),
  );
  return gap?.type === "filter" ? `${gap.key}:${gap.value}` : undefined;
}

/** Refuses what of an entry's input a tree does not take. */
export function checkInput(entry: AnyEntry, input: Record<string, unknown>): void {
  // A tree space keeps its lessons in pages. A session on a skill older than the library still
  // sends them with its finish, and is told what to send.
  const lessons = entry.name === "task.finish" ? input["learnings"] : undefined;
  if (Array.isArray(lessons) && lessons.length > 0) {
    throw invalid(
      "learnings",
      "This space keeps its lessons in pages, and a finish takes no learnings",
      'Write each lesson into a page with write_page, then finish with library: the pages you updated, such as library: ["<page-ref>"], or library: "nothing reusable".',
    );
  }
  const gap = entry.name === "task.search" ? searchGap(input) : undefined;
  if (gap !== undefined) throw notOnTreeYet(`${entry.name} with ${gap}`);
}

/**
 * Refuses what of a call's operations the tree does not take: a task's priority cleared, which
 * the tree keeps as a level, none being 4.
 */
export function checkPlan(entry: AnyEntry, ops: readonly Operation[]): void {
  for (const op of ops) {
    if (op.kind === "task.patch" && op.unset?.includes("priority") === true) {
      throw notOnTreeYet(`${entry.name} with priority`);
    }
  }
}

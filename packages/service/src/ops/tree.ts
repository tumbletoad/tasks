// What a tree space does not take, refused by name before anything is written: a field or a form
// of a tool that has no place on a tree.
import { AppError, type AnyEntry } from "@ttasks/contracts";
import { parseQuery, termsOf } from "../search/query.ts";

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
  const gap = entry.name === "task.search" ? searchGap(input) : undefined;
  if (gap !== undefined) throw notOnTreeYet(`${entry.name} with ${gap}`);
}

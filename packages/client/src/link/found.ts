// What the computer's search of the whole space found, for the phone's Search: one page of tasks,
// open and finished, each with where it matched, and how many more there are. The phone shows them
// under what it found itself, less the tasks it already shows; more words find the rest.
import type { TaskRow } from "../store/rows.ts";
import { nodeAt, type Nodes } from "../store/tree.ts";

/** One page, as a phone asks for it: there is no next page to ask for. */
export const SEARCH_ALL = {
  path: "/api/v1/op/task.search",
  body: (q: string) => ({ q, scope: "all", limit: 25 }),
} as const;

export interface FoundTask {
  readonly row: TaskRow;
  /** Where it matched, else its brief. */
  readonly snippet: string | undefined;
}

export interface FoundAll {
  readonly tasks: readonly FoundTask[];
  /** Matches beyond this page. */
  readonly more: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/**
 * The answer of `SEARCH_ALL`, or undefined. A task's row is the feed's when the phone holds it, so
 * an open task opens as it does anywhere; a finished one gets a row of what the search says,
 * finished, which its card shows as it is and does not change.
 */
export function foundAllOf(
  body: unknown,
  held: ReadonlyMap<string, TaskRow>,
  nodes: Nodes,
): FoundAll | undefined {
  const result = isRecord(body) ? body["result"] : undefined;
  if (!isRecord(result) || !Array.isArray(result["rows"])) return undefined;
  const rows = result["rows"].filter(isRecord);
  const tasks = rows
    .filter((r) => r["kind"] === "task" && typeof r["id"] === "string")
    .map((r): FoundTask => {
      const id = String(r["id"]);
      const ending = text(r["ending"]);
      const completed = text(r["completed"]);
      const row: TaskRow = held.get(id) ?? {
        id,
        ref: text(r["ref"]) ?? "",
        title: text(r["title"]) ?? "",
        status: text(r["status"]) ?? "",
        inbox: r["inbox"] === true,
        lifecycle: text(r["lifecycle"]) ?? "",
        ...(typeof r["priority"] === "number" ? { priority: r["priority"] } : {}),
        ...(ending === undefined ? {} : { ending }),
        ...(completed === undefined ? {} : { completed_on: completed }),
        parent: nodeAt(nodes, text(r["under"])),
        position: "",
        created_at: 0,
        version: 0,
      };
      return { row, snippet: text(r["snippet"]) };
    });
  const total = result["total"];
  const all = typeof total === "number" ? total : total === "10000+" ? 10_000 : rows.length;
  return { tasks, more: Math.max(0, all - rows.length) };
}

/** What the computer found that the phone's own results do not show already. */
export function foundElsewhere(found: FoundAll, shown: ReadonlySet<string>): readonly FoundTask[] {
  return found.tasks.filter((f) => !shown.has(f.row.id));
}

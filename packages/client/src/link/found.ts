// What the computer's search of the whole space found, for the phone's Search: one page of tasks,
// open and finished, each with where it matched. The answer is a picture of one moment, and the
// phone's feed is live, so the live row wins: a task the feed holds is drawn from its row, wherever
// it was found; one the answer called open that the feed no longer holds is not shown; only a
// finished task the feed does not hold is drawn from the answer. A subtask's answer names its task
// by reference: while the phone holds that task, the row is its subtask, as a feed row is.
import type { TaskRow } from "../store/rows.ts";
import { nodeAt, type Nodes } from "../store/tree.ts";

/** One page, as a phone asks for it: there is no next page to ask for. */
export const SEARCH_ALL = {
  path: "/api/v1/op/task.search",
  body: (q: string) => ({ q, scope: "all", limit: 25 }),
} as const;

/** A task as the answer gives it. */
interface FoundEntry {
  readonly id: string;
  readonly ref: string;
  readonly title: string;
  readonly lifecycle: string;
  readonly status: string;
  readonly inbox: boolean;
  readonly priority: number | undefined;
  readonly completed: string | undefined;
  readonly ending: string | undefined;
  /** Its task's reference for a subtask, else its project's path. */
  readonly under: string | undefined;
  /** Where it matched, else its brief. */
  readonly snippet: string | undefined;
}

export interface FoundAll {
  readonly tasks: readonly FoundEntry[];
  /** How many the computer found in all. */
  readonly total: number;
  /** How many rows its page held. */
  readonly page: number;
}

/** What came of asking: the page, or the computer's reason (none when it did not answer). */
export type SearchAnswer =
  | { readonly kind: "found"; readonly found: FoundAll }
  | { readonly kind: "failed"; readonly why: string | undefined };

export interface FoundTask {
  readonly row: TaskRow;
  readonly snippet: string | undefined;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** The answer of `SEARCH_ALL`: its page, or why it failed; `reply` is none when none came. */
export function searchAnswerOf(
  reply: { readonly status: number; readonly body: unknown } | undefined,
): SearchAnswer {
  if (reply === undefined) return { kind: "failed", why: undefined };
  const result = isRecord(reply.body) ? reply.body["result"] : undefined;
  if (reply.status !== 200 || !isRecord(result) || !Array.isArray(result["rows"])) {
    const error = isRecord(reply.body) ? reply.body["error"] : undefined;
    return { kind: "failed", why: isRecord(error) ? text(error["message"]) : undefined };
  }
  const rows = result["rows"].filter(isRecord);
  const tasks = rows
    .filter((r) => r["kind"] === "task" && typeof r["id"] === "string")
    .map((r): FoundEntry => ({
      id: String(r["id"]),
      ref: text(r["ref"]) ?? "",
      title: text(r["title"]) ?? "",
      lifecycle: text(r["lifecycle"]) ?? "",
      status: text(r["status"]) ?? "",
      inbox: r["inbox"] === true,
      priority: typeof r["priority"] === "number" ? r["priority"] : undefined,
      under: text(r["under"]),
      completed: text(r["completed"]),
      ending: text(r["ending"]),
      snippet: text(r["snippet"]),
    }));
  const total = result["total"];
  return {
    kind: "found",
    found: {
      tasks,
      total: typeof total === "number" ? total : total === "10000+" ? 10_000 : rows.length,
      page: rows.length,
    },
  };
}

/**
 * The answer's tasks as Search shows them now, less those the phone's own results show (`mine`).
 * `live` is every task the screen holds, with the ones checked off here; `left` says how a task
 * that left the feed went.
 */
export function foundShown(
  found: FoundAll,
  live: ReadonlyMap<string, TaskRow>,
  mine: ReadonlySet<string>,
  left: ReadonlyMap<string, string>,
  nodes: Nodes,
): readonly FoundTask[] {
  const byRef = new Map([...live.values()].map((row): [string, TaskRow] => [row.ref, row]));
  return found.tasks.flatMap((f): FoundTask[] => {
    if (mine.has(f.id)) return [];
    const row = live.get(f.id);
    if (row !== undefined) return [{ row, snippet: f.snippet }];
    // Open when the computer answered and gone from the feed since: finished or trashed since.
    if (f.lifecycle === "active" || left.get(f.id) === "trash") return [];
    const above = f.under === undefined ? undefined : byRef.get(f.under);
    return [
      {
        row: {
          id: f.id,
          ref: f.ref,
          title: f.title,
          status: f.status,
          inbox: f.inbox,
          lifecycle: f.lifecycle,
          ...(f.priority === undefined ? {} : { priority: f.priority }),
          ...(f.ending === undefined ? {} : { ending: f.ending }),
          ...(f.completed === undefined ? {} : { completed_on: f.completed }),
          ...(above === undefined
            ? { parent: nodeAt(nodes, f.under) }
            : { above: above.id, parent: above.parent }),
          position: "",
          // Not known from a search: a card leaves out what is 0.
          created_at: 0,
          version: 0,
        },
        snippet: f.snippet,
      },
    ];
  });
}

/** The computer's page, when it found more than it holds: how many in all, and how many here. */
export function computerPageOf(found: FoundAll): { total: number; page: number } | undefined {
  return found.total > found.page ? { total: found.total, page: found.page } : undefined;
}

/**
 * The answer Search shows for the words `q`: the one asked for these words, and only while the
 * link is up. One for earlier words, or from before the link went down, is not shown.
 */
export function answerFor(
  asked: { readonly q: string; readonly answer: SearchAnswer } | undefined,
  q: string,
  online: boolean,
): SearchAnswer | undefined {
  return online && asked !== undefined && asked.q === q.trim() ? asked.answer : undefined;
}

// The Trash: the tasks someone moved there on purpose (storage's trash.ts decides which), read a
// page at a time, newest change first, each with the change that moved it there.
import { heldAgentSql } from "@ttasks/contracts/launches";
import {
  inTrashSql,
  OPEN_RUN,
  removalSeqSql,
  RUN_WAITS,
  TASK_NODE,
  type Row,
  type WorkerConnection,
} from "@ttasks/storage";
import { byOf } from "./errors.ts";
import { taskColumns, taskRows, type CompactRow, type FeedHere } from "./task-rows.ts";
import { UNDER_PATH, TASK_LEVELS, underOf } from "./tree-task.ts";

/** What a page of the Trash asks for. */
export interface TrashRequest {
  /** Words of a title, all of them, or a reference's number. */
  readonly words: readonly string[];
  readonly ref?: number | undefined;
  /** The prefix the reference was typed with, in capitals: another space's finds nothing. */
  readonly prefix?: string | undefined;
  /**
   * The tasks the Agents page places as it places a live task: with `working`, those whose row
   * shows a run (one that may hold processes, or a newest that asks the person) and those with an
   * agent in a terminal TTasks started on this machine and holds open; with `tasks`, these, which
   * the Agent Monitor links an agent to. Both: either.
   */
  readonly working?: boolean | undefined;
  readonly tasks?: readonly string[] | undefined;
  readonly limit: number;
  /** The last row of the page before: its change's seq and its reference number. */
  readonly after?: { readonly seq: number; readonly ref: number } | undefined;
}

/** A row of the Trash: the task's compact row, where it was, and the change that moved it. */
export interface TrashEntry {
  readonly row: CompactRow;
  readonly seq: number;
  /** Its reference's number: with `seq`, where the next page starts. */
  readonly ref: number;
  readonly under?: string;
  /** Its agents in a terminal that TTasks started on this machine and holds open. */
  readonly terminals: number;
  readonly removed: {
    readonly id: string;
    readonly at: string;
    readonly by: string;
    readonly reason?: string;
    readonly count: number;
  };
}

/**
 * The Trash's tasks with their change's seq, and how many of each change are there. The page's
 * keys are chosen first and the rows built only for them, as Completed's are.
 */
/** The terminal launches of task row `t` on `$machine` whose agent's end is not recorded. */
const HELD_TERMINALS = (t: string): string =>
  `SELECT 1 FROM launches l WHERE l.node_id = ${t}.id AND l.route = 'terminal' AND ` +
  `l.machine_id = $machine AND ${heldAgentSql("l")}`;

function trashSql(request: TrashRequest): string {
  const find: string[] = [];
  if (request.ref !== undefined) {
    find.push(
      request.prefix === undefined
        ? "t.ref = $ref"
        : "(t.ref = $ref AND $prefix = (SELECT upper(ref_prefix) FROM space WHERE one = 1))",
    );
  }
  if (request.words.length > 0) {
    find.push(
      "NOT EXISTS (SELECT 1 FROM json_each($words) w WHERE instr(lower(n.title), w.value) = 0)",
    );
  }
  const where = find.length === 0 ? [] : [`(${find.join(" OR ")})`];
  const agents: string[] = [];
  // The rule of a row's `run` (task-rows.ts runOf).
  if (request.working === true) {
    agents.push(
      `EXISTS (SELECT 1 FROM main.runs r WHERE r.node_id = t.id AND ${OPEN_RUN})`,
      `EXISTS (SELECT 1 FROM main.runs r WHERE ${RUN_WAITS})`,
    );
  }
  // An agent in a terminal shows on no other page: the record of its launch says it goes on.
  if (request.working === true) agents.push(`EXISTS (${HELD_TERMINALS("t")})`);
  if (request.tasks !== undefined) agents.push("t.id IN (SELECT value FROM json_each($tasks))");
  if (request.working === true || request.tasks !== undefined) {
    where.push(agents.length === 0 ? "0" : `(${agents.join(" OR ")})`);
  }
  if (request.after !== undefined)
    where.push("(k.seq < $seq OR (k.seq = $seq AND t.ref > $after))");
  return (
    "WITH k AS (SELECT t.id, " +
    `${removalSeqSql("n", "t")} AS seq FROM main.tasks t ${TASK_NODE} ` +
    `WHERE ${inTrashSql("n", "t")}), ` +
    "counts AS (SELECT seq, count(*) AS n FROM k GROUP BY seq), " +
    `page AS (SELECT k.id, k.seq, t.ref FROM k JOIN main.tasks t ON t.id = k.id ${TASK_NODE} ` +
    `${where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`} ` +
    "ORDER BY k.seq DESC, t.ref LIMIT $limit) " +
    `SELECT ${taskColumns()}, page.seq AS x_seq, cn.n AS x_count, ${UNDER_PATH("n.parent_id")} AS x_under_path, ` +
    "(SELECT pr.ref FROM main.tasks pr WHERE pr.id = n.parent_id) AS x_under_ref, " +
    "c.id AS x_change, c.at AS x_at, c.reason AS x_why, " +
    `(SELECT count(*) FROM (${HELD_TERMINALS("t")})) AS x_terminals, ` +
    "c.origin AS x_origin, x.kind AS x_kind, x.label AS x_label FROM page " +
    `JOIN main.tasks t ON t.id = page.id ${TASK_NODE} ${TASK_LEVELS} ` +
    "JOIN counts cn ON cn.seq = page.seq LEFT JOIN main.commits c ON c.seq = page.seq " +
    "LEFT JOIN actors x ON x.id = c.author_id ORDER BY page.seq DESC, page.ref"
  );
}

const TRASH_OWN = [
  "x_seq",
  "x_terminals",
  "x_count",
  "x_under_path",
  "x_under_ref",
  "x_change",
  "x_at",
  "x_why",
  "x_origin",
  "x_kind",
  "x_label",
] as const;

/**
 * A page of the Trash, newest change first, then by task ID: up to `limit` rows, and whether
 * more follow. Words find a task whose title holds every one of them, a reference that task.
 */
export async function readTrash(
  reader: WorkerConnection,
  request: TrashRequest,
  here?: FeedHere,
): Promise<{ entries: TrashEntry[]; more: boolean }> {
  const [space, rows] = await reader.transaction("deferred", [
    { sql: "SELECT ref_prefix FROM space WHERE one = 1", mode: "get" },
    {
      sql: trashSql(request),
      mode: "all",
      params: {
        limit: request.limit + 1,
        machine: here?.machine ?? "",
        ...(request.words.length === 0 ? {} : { words: JSON.stringify(request.words) }),
        ...(request.ref === undefined ? {} : { ref: request.ref }),
        ...(request.ref === undefined || request.prefix === undefined
          ? {}
          : { prefix: request.prefix }),
        ...(request.tasks === undefined ? {} : { tasks: JSON.stringify(request.tasks) }),
        ...(request.after === undefined
          ? {}
          : { seq: request.after.seq, after: request.after.ref }),
      },
    },
  ]);
  const found = (rows as Row[]).slice(0, request.limit);
  const prefix = (space as Row | null)?.["ref_prefix"];
  const own = found.map((row) => Object.fromEntries(TRASH_OWN.map((key) => [key, row[key]])));
  const plain = found.map((row) =>
    Object.fromEntries(
      Object.entries(row).filter(([key]) => !(TRASH_OWN as readonly string[]).includes(key)),
    ),
  );
  const compact = await taskRows(plain, typeof prefix === "string" ? prefix : "", here);
  const entries = compact.map((row, i): TrashEntry => {
    const x = own[i] ?? {};
    const at = typeof x["x_at"] === "number" ? x["x_at"] : Number(row["deleted_at"] ?? 0);
    const why = x["x_why"];
    return {
      row,
      seq: Number(x["x_seq"]),
      ref: Number(found[i]?.["ref"]),
      ...underOf(
        { under_ref: x["x_under_ref"], under_path: x["x_under_path"] },
        typeof prefix === "string" ? prefix : "",
      ),
      terminals: Number(x["x_terminals"] ?? 0),
      removed: {
        id: String(x["x_change"]),
        at: new Date(at).toISOString(),
        by:
          typeof x["x_kind"] === "string"
            ? byOf({
                kind: x["x_kind"],
                label: String(x["x_label"]),
                origin: String(x["x_origin"]),
              })
            : "user",
        ...(typeof why === "string" && why !== "" ? { reason: why } : {}),
        count: Number(x["x_count"]),
      },
    };
  });
  return { entries, more: (rows as Row[]).length > request.limit };
}

/** A change of the space: its seq, and the tasks whose tombstone it set, in reference order. */
export interface ChangeTasks {
  readonly seq: number;
  readonly tasks: readonly string[];
}

/**
 * The tasks a change moved to the Trash: every task whose tombstone its commit set, whether still
 * there or not, and none whose tombstone it cleared (a restore). Undefined for a commit the space
 * does not have, such as one from before a backup was restored over it.
 */
export async function readChangeTasks(
  reader: WorkerConnection,
  change: string,
): Promise<ChangeTasks | undefined> {
  const [commit, tasks] = await reader.transaction("deferred", [
    { sql: "SELECT seq FROM main.commits WHERE id = $id", mode: "get", params: { id: change } },
    {
      sql:
        "SELECT t.id FROM main.commits k JOIN main.changes ch ON ch.seq = k.seq JOIN main.tasks t " +
        `ON t.id = ch.entity_id ${TASK_NODE} WHERE k.id = $id AND ch.entity = 'nodes' AND ch.field = 'deleted' ` +
        "AND json_extract(ch.after, '$.deleted_at') IS NOT NULL ORDER BY t.ref",
      mode: "all",
      params: { id: change },
    },
  ]);
  if (commit === null || commit === undefined) return undefined;
  return {
    seq: Number((commit as Row)["seq"]),
    tasks: [...new Set((tasks as Row[]).map((row) => String(row["id"])))],
  };
}

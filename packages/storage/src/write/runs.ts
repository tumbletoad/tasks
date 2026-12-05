// Run records in the space database (A4 3.11, 3.16; A1 3.4): the v1 backend of A4's execution
// store writes them only through `run.create` and `run.transition`, two operations of the write
// path, so a run's record, its history and its request's receipt commit together. This module holds
// what the writer needs beyond its generic machinery and A4's run rules (@ttasks/contracts/runs):
// the statements, the record's JSON columns and the reads the execution store makes.
//
// A run is not a child of its task, as a launch is not: its changes carry no task, it moves neither
// the task's `touched` nor its projection, and it is never on an undo stack (A1 3.6). Its exit never
// changes its task (A4 3.11.5). It holds task text (the request, the result), so it keeps its
// task's create from being undone (A1 3.10, history.ts).
import type { Connection, Row } from "../driver.ts";
import { isId, isNodeId, type Id } from "../ids.ts";
import { invalidValue, RowReader } from "../rows.ts";
import { RUN_ADAPTERS, RUN_STATES, type RunState } from "@ttasks/contracts/runs";

/** A run's evidence: one of A4's keys to a value of that key's kind. */
export type RunEvidence = Record<string, string | number | boolean>;

/** A run's limits as the record stores them, in its `spec`. */
export interface RunLimitsRow {
  max_turns: number;
  /** Absent: no wall time. */
  wall_ms?: number;
  /** Absent: no idle time. */
  idle_ms?: number;
  budget_usd?: number;
}

/** What a run fixes when it is queued (its `spec` column), written once. */
export interface RunSpec {
  brief_hash: string;
  permission: string;
  limits: RunLimitsRow;
}

/** A run's final outcome (its `result` column), written once, entering a final state. */
export interface RunResultRow {
  ok: boolean;
  outcome: string;
  exit_code: number | null;
  signal: string | null;
  native_id: string | null;
  text: string | null;
  /** The answer was cut to ANSWER_CAP_BYTES. Absent means false. */
  text_cut?: boolean;
  /** The agent finished its turn with this answer. Absent means false. */
  text_final?: boolean;
  error: string | null;
  usage: Record<string, number> | null;
  app_tools: string | null;
  declined: number;
  permission_denials: number;
  duration_ms: number | null;
  /** How the run's processes ended. Absent on a result written before it was kept. */
  cleanup?: string;
}

/** The usage keys a result may hold, each a non-negative number. */
export const RUN_USAGE_KEYS = [
  "input_tokens",
  "cached_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "cost_usd",
] as const;

/** A run's `detail`: its evidence and the time it entered each state. */
export interface RunDetail {
  evidence: RunEvidence;
  at: Partial<Record<RunState, number>>;
}

export const RUN_SQL = {
  run: "SELECT * FROM runs WHERE id = $id",
  // The same condition as the `runs_open` index's (0003), so the read uses that index.
  open:
    "SELECT * FROM runs WHERE machine_id = $machine AND (state IN ('queued','starting'," +
    "'running','waiting_for_input','cancelling','reconciling') OR (state = 'unknown' AND " +
    "reason = 'stop_timed_out')) ORDER BY queued_at, id",
} as const;

/** One spelling of a JSON object: keys in order, so the same value is the same text. */
export function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

/** The one spelling of a detail: the times in A4's state order, the evidence by key. */
export function runDetailText(detail: RunDetail): string {
  const at: Record<string, number> = {};
  for (const state of RUN_STATES) {
    const value = detail.at[state];
    if (value !== undefined) at[state] = value;
  }
  return sortedJson({ at, evidence: detail.evidence });
}

/** A run row as the execution store reads it, checked against its domain. */
export interface RunRow {
  id: Id<"ru">;
  /** The node it runs on: a task's or a routine's ID; null once that was removed for good. */
  node_id: string | null;
  session_id: Id<"se"> | null;
  instance_id: string;
  machine_id: Id<"m">;
  adapter: string;
  request: string | null;
  spec: RunSpec;
  state: RunState;
  reason: string | null;
  attempt: number;
  evidence: RunEvidence;
  at: Partial<Record<RunState, number>>;
  result: RunResultRow | null;
  queued_at: number;
  started_at: number | null;
  ended_at: number | null;
  version: number;
}

const ADAPTERS: readonly string[] = RUN_ADAPTERS;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Decodes a run row, or SPACE_INVALID naming the column (never the value). The JSON columns are
 * checked for their shape; the execution store checks each key against A4's lists.
 */
export function decodeRun(row: Row): RunRow {
  const r = new RowReader("runs", row);
  const detail = r.json("detail");
  if (!isObject(detail) || !isObject(detail["evidence"]) || !isObject(detail["at"])) {
    throw invalidValue("runs", "detail");
  }
  const at: Partial<Record<RunState, number>> = {};
  for (const [state, value] of Object.entries(detail["at"])) {
    if (!RUN_STATES.includes(state as RunState) || typeof value !== "number") {
      throw invalidValue("runs", "detail");
    }
    at[state as RunState] = value;
  }
  const spec = r.json("spec");
  if (!isObject(spec) || !isObject(spec["limits"])) throw invalidValue("runs", "spec");
  const result = r.json("result");
  if (!isObject(result)) throw invalidValue("runs", "result");
  return {
    id: r.id("id", "ru"),
    node_id: r.optText("node_id", isNodeId),
    session_id: r.optText("session_id", (v) => isId(v, "se")) as Id<"se"> | null,
    instance_id: r.text("instance_id"),
    machine_id: r.id("machine_id", "m"),
    adapter: r.text("adapter", (v) => ADAPTERS.includes(v)),
    request: r.optText("request"),
    spec: spec as unknown as RunSpec,
    state: r.oneOf("state", RUN_STATES),
    reason: r.optText("reason"),
    attempt: r.int("attempt", "count"),
    evidence: detail["evidence"] as RunEvidence,
    at,
    result: Object.keys(result).length === 0 ? null : (result as unknown as RunResultRow),
    queued_at: r.int("queued_at", "instant"),
    started_at: r.optInt("started_at", "instant"),
    ended_at: r.optInt("ended_at", "instant"),
    version: r.int("version", "seq"),
  };
}

/** The run with this ID, on `conn`, or undefined. */
export function readRun(conn: Connection, id: string): RunRow | undefined {
  if (!isId(id, "ru")) return undefined;
  const row = conn.prepare(RUN_SQL.run).get({ id });
  return row === undefined ? undefined : decodeRun(row);
}

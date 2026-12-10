// Background runs: the normalised run events and the final outcome the stream parsers
// produce, and the run record's vocabulary: its states and their edges,
// its reason codes, its evidence keys, and the shapes every backend of the execution
// store reads and writes. Plain TypeScript without Zod, so the parsers, the run shim, the
// execution store and the page load it cheaply (`@ttasks/contracts/runs`).
//
// Nothing here is free text of TTasks's own making: every label, state and reason is a value from a
// fixed vocabulary. The agent-written strings are `message.text`, the answer, the outcome's
// `error`, `native-id.id` and `session.cwd`, each capped (ANSWER_CAP_BYTES, TEXT_CAP_BYTES). A run
// record holds the person's request text and the agent's answer and error, which are task text:
// they stay in the space and never reach a log, an argv, a URL or a snapshot. A working folder
// never reaches a record: the space holds no absolute path.

// ---------------------------------------------------------------------------------------------
// Adapters and caps

/** The run adapters: the driver a run's agent is spoken to with. */
export const RUN_ADAPTERS = ["claude-print", "codex"] as const;
export type RunAdapterId = (typeof RUN_ADAPTERS)[number];

/**
 * A stdout line up to this many UTF-8 bytes, without its line break, is read as it is. It is well
 * above ANSWER_CAP_BYTES: the line that carries an answer is JSON, whose escaping and other fields
 * make it several times longer than the answer itself. A longer line is read the same way, up to
 * LONG_LINE_CAP_BYTES, and then each string in it longer than this is cut to its start.
 */
export const LINE_CAP_BYTES = 8 * 1024 * 1024;

/**
 * The longest stdout line read at all, in UTF-8 bytes. While it is parsed, a line takes a few
 * times its length in memory, in each run that sends one; a longer line is not read.
 */
export const LONG_LINE_CAP_BYTES = 64 * 1024 * 1024;

/**
 * The agent's answer is kept whole up to this many UTF-8 bytes, and cut with a flag beyond it: in
 * the parser's answer events and outcome, in the run's answer file and in the run record.
 */
export const ANSWER_CAP_BYTES = 1024 * 1024;

/**
 * Message, error and other agent-written text is cut to this many UTF-8 bytes, in the journal and
 * in the run record alike. The answer has its own cap (ANSWER_CAP_BYTES).
 */
export const TEXT_CAP_BYTES = 8 * 1024;

/** The person's instruction for a run, in UTF-8 bytes: a note's size. */
export const RUN_REQUEST_MAX_BYTES = 64 * 1024;

// ---------------------------------------------------------------------------------------------
// Run events

/**
 * A progress label is a key, not a sentence: the UI translates it, and no tool name or input
 * reaches it. "Reading the task", "Running a command", "Editing files".
 */
export const PROGRESS_LABELS = [
  "tasks", // a TTasks tool call
  "command", // a shell command
  "edit", // a file edit
  "read", // reading or searching files
  "web", // a web search or fetch
  "plan", // a to-do list update
  "agent", // a subagent
  "tool", // any other tool
] as const;
export type ProgressLabel = (typeof PROGRESS_LABELS)[number];

/** Whether the run's TTasks MCP server was connected, from Claude's `system/init`. */
export const APP_TOOLS_STATES = ["connected", "not-connected", "absent"] as const;
export type AppToolsState = (typeof APP_TOOLS_STATES)[number];

/**
 * Why a run ended as it did, judged from the stream and the process exit.
 * - `success`: the final event said success and the process exited 0.
 * - `agent_error`: the final event said the turn failed (Claude `is_error`, Codex `turn.failed`).
 * - `interrupted`: Claude's final event says the turn was aborted (Ctrl+C or SIGINT).
 * - `max_turns`, `max_budget`: Claude stopped at `--max-turns` or `--max-budget-usd`.
 * - `exit_status`: the final event said success, but the process did not exit 0.
 * - `no_result`: the stream had events but no final one (killed, or a cancel that flushed none).
 * - `no_output`: the stream held no event at all (a startup failure; see stderr).
 * - `needs_input`: the agent asked for the person's own words and could not go on without them;
 *   its question is the result's text.
 * - `unreachable`: the agent could not reach its provider, as its own protocol names it (Claude
 *   Code's `api_error` `connection_failed`, Codex's retried `responseStreamDisconnected` with no
 *   HTTP status). An agent's routine tries such a time again.
 */
export const OUTCOME_REASONS = [
  "success",
  "agent_error",
  "interrupted",
  "max_turns",
  "max_budget",
  "exit_status",
  "no_result",
  "no_output",
  "needs_input",
  "unreachable",
] as const;
export type OutcomeReason = (typeof OUTCOME_REASONS)[number];

/** The reasons a run of an agent's routine could not start or reach its provider: its time is tried again. */
export const ROUTINE_RETRIED = [
  "spawn_failed",
  "start_timed_out",
  "no_output",
  "service_ended",
  "unreachable",
] as const;

/** How long after such a run its time is tried again. */
export const ROUTINE_RETRY_MS = 15 * 60_000;

/** Token counts and cost. `inputTokens` includes cached input on both CLIs. */
export interface Usage {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
  costUsd?: number;
}

/**
 * A normalised run event. `progress` carries a label key, never text. `session`
 * reports Claude's `system/init` facts that the outcome uses: the working folder, which the page
 * compares with the run's folder and which never leaves machine state, and whether the TTasks tools
 * connected. There is no `needs-input`: neither v1 adapter can wait for input.
 */
export type RunEvent =
  | { kind: "native-id"; id: string }
  | { kind: "session"; cwd: string | null; appTools: AppToolsState }
  /**
   * The model the agent works with, and its effort when the program says, as it names them; `fast`
   * whether it serves the run at its faster speed, when the program says.
   */
  | { kind: "model"; model: string; effort: string | null; fast: boolean | null }
  | { kind: "progress"; label: ProgressLabel }
  | { kind: "message"; text: string }
  /**
   * The agent's answer so far (≤ ANSWER_CAP_BYTES, `cut` when it was longer): Claude's `result`,
   * and each assistant message of either CLI. `final` once the agent finished its turn with it:
   * Claude's `result`, or Codex's last message when its turn completed. The run host saves each
   * one at once, so a crash keeps the last.
   */
  | { kind: "answer"; text: string; final: boolean; cut: boolean }
  | ({ kind: "usage" } & Usage)
  | { kind: "finished"; ok: boolean; reason: OutcomeReason };

/** How the agent process ended, as the run shim saw it. */
export interface ProcessExit {
  code: number | null;
  signal: string | null;
}

/** What the parser counted. Counts only: no content of a skipped line is kept. */
export interface StreamCounts {
  /** Complete lines, blank ones included, plus a final unterminated line. */
  lines: number;
  blank: number;
  /** JSON objects of a known event type. */
  events: number;
  /** JSON objects of an unknown event type, or a known event with an unknown item type. */
  unknownEvents: number;
  /** Lines that were not JSON, or JSON that was not an object. */
  notJson: number;
  /** Lines that could not be read: over LONG_LINE_CAP_BYTES, or over LINE_CAP_BYTES and not JSON. */
  oversized: number;
  /** Lines that were not valid UTF-8. They are still parsed, with replacement characters. */
  invalidUtf8: number;
  /** 1 when the stream ended inside a line that was not a whole JSON object. */
  truncatedTail: number;
  /** Known events with a field of the wrong shape: the field is ignored. */
  malformed: number;
  /** Texts cut to TEXT_CAP_BYTES, and answers cut to ANSWER_CAP_BYTES. */
  cappedTexts: number;
  /** Progress and message events produced. */
  progress: number;
  messages: number;
  /** Codex command executions with status `declined`: counted and shown. */
  declined: number;
  /** Claude's `permission_denials` in the last result: shown. */
  permissionDenials: number;
  /** A defect guard: an exception inside a line handler. Stays 0; the fuzz test checks it. */
  handlerFaults: number;
}

/** The final run outcome (without the shim's own fields). */
export interface RunOutcome {
  ok: boolean;
  reason: OutcomeReason;
  exit: ProcessExit;
  nativeId: string | null;
  /** The answer: Claude's `result`, else the last assistant message (≤ ANSWER_CAP_BYTES). */
  result: string | null;
  /** The answer was longer than ANSWER_CAP_BYTES and is cut. */
  resultCut: boolean;
  /** The agent finished its turn with this answer (see the `answer` event). */
  resultFinal: boolean;
  /** The agent's last error message on a failed run (≤ TEXT_CAP_BYTES), else null. */
  error: string | null;
  usage: Usage | null;
  /** Claude's `system/init` facts; null for Codex or when no init event came. */
  session: { cwd: string | null; appTools: AppToolsState } | null;
  counts: StreamCounts;
}

// ---------------------------------------------------------------------------------------------
// Run records

/** A run's states. `reconciling` is a lost shim's record while its files are read. */
export const RUN_STATES = [
  "queued",
  "starting",
  "running",
  "waiting_for_input",
  "cancelling",
  "reconciling",
  "succeeded",
  "failed",
  "timed_out",
  "cancelled",
  "unknown",
] as const;
export type RunState = (typeof RUN_STATES)[number];

/**
 * The states `openWork` lists: the queue and every run whose process group may hold
 * processes. It also lists the `unknown` runs not yet confirmed ended (`awaitsConfirmation`).
 */
export const OPEN_RUN_STATES = [
  "queued",
  "starting",
  "running",
  "waiting_for_input",
  "cancelling",
  "reconciling",
] as const satisfies readonly RunState[];

/** The states a run ends in. Only `unknown` still moves, on a definite observation. */
export const FINAL_RUN_STATES = [
  "succeeded",
  "failed",
  "timed_out",
  "cancelled",
  "unknown",
] as const satisfies readonly RunState[];

/** The final states a task's row and the Activity screen tell a run's end by: it answered, failed or was stopped. */
export const ENDED_RUN_STATES = [
  "succeeded",
  "failed",
  "timed_out",
  "cancelled",
] as const satisfies readonly RunState[];
export type EndedRunState = (typeof ENDED_RUN_STATES)[number];

/**
 * An `unknown` run whose process group was not confirmed empty: processes of it may still live. End by
 * force or the next start confirms the process group and settles it, so `openWork` keeps listing it.
 */
export const awaitsConfirmation = (run: { state: RunState; reason: string | null }): boolean =>
  run.state === "unknown" && run.reason === "stop_timed_out";

/** Whether `openWork` lists the run: the open states, and an `unknown` run not yet confirmed. */
export const isOpenRun = (run: { state: RunState; reason: string | null }): boolean =>
  (OPEN_RUN_STATES as readonly RunState[]).includes(run.state) || awaitsConfirmation(run);

/**
 * The state every read gives a run or a launch that a restored copy, not claimed, records as open:
 * it was open when the backup was made, and nothing of it runs now. A claim or a restore in place
 * ends such a record as `restored`, so no copy that takes changes shows one.
 */
export const RECORDED = "recorded";

/** The states a read gives a run besides its record's own (RUN_STATES). */
const READ_RUN_STATES = [RECORDED] as const;

/** A run's state as a read gives it: its record's, or one of READ_RUN_STATES. */
export type ReadRunState = RunState | (typeof READ_RUN_STATES)[number];

/**
 * A task's newest run as its row shows it: working (open), ended asking the person, or a state a
 * read gives besides its record's, which every row then takes too.
 */
export const ROW_RUN_STATES = ["working", "needs_you", ...READ_RUN_STATES] as const;
export type RowRunState = (typeof ROW_RUN_STATES)[number];

/**
 * The legal transitions. A self edge records evidence and changes no state: the agent's PID on
 * `starting` or `cancelling`, its native ID on `running`. A queued run has no process group: a Stop
 * cancels it at once, and one that can no longer start (its task closed, its instance or folder
 * gone) fails with why. `unknown` moves only on a definite outcome, to a final state, and never
 * back to one a process may still hold.
 */
export const RUN_EDGES: Readonly<Record<RunState, readonly RunState[]>> = {
  queued: ["starting", "cancelled", "failed"],
  starting: ["starting", "running", "failed", "cancelling", "cancelled", "reconciling", "unknown"],
  running: [
    "running",
    "waiting_for_input",
    "succeeded",
    "failed",
    "timed_out",
    "cancelling",
    "reconciling",
  ],
  waiting_for_input: ["waiting_for_input", "running", "cancelling", "reconciling"],
  cancelling: ["cancelling", "cancelled", "unknown", "reconciling"],
  reconciling: ["succeeded", "failed", "timed_out", "cancelled", "unknown"],
  succeeded: [],
  failed: [],
  timed_out: [],
  cancelled: [],
  unknown: ["reconciling", "succeeded", "failed", "timed_out", "cancelled"],
};

/** Whether `from → to` is an edge of the run state machine. */
export const isRunEdge = (from: RunState, to: RunState): boolean => RUN_EDGES[from].includes(to);

/**
 * The fixed reason codes of the states that take one. A record holds
 * a code, never a message: the UI words it. `succeeded` and `cancelled` take none.
 */
export const RUN_REASONS = {
  failed: [
    /** A queued run whose task was finished or deleted before it could start. Nothing ran. */
    "task_closed",
    /** A queued run whose agent instance left machine.toml before it could start. Nothing ran. */
    "instance_gone",
    /** A queued run whose instance was set up for other spaces before it could start. Nothing ran. */
    "not_for_space",
    /** A queued run whose folder can no longer be found or used. Nothing ran. */
    "folder_gone",
    /** The agent could not be started in its process group. Nothing ran. */
    "spawn_failed",
    /** The process group gave no agent within its start time. Nothing of it is left. */
    "start_timed_out",
    /**
     * TTasks restarted, crashed or was updated while the run was open: its processes ended with the
     * service ("Interrupted because TTasks restarted"). The record keeps the last saved answer.
     */
    "service_ended",
    /**
     * The space was claimed or restored in place from a backup that held the run open: it belongs to
     * the space as it was, so it is neither started nor resumed. The record keeps what it had.
     */
    "restored",
    // The outcome's reasons other than `success` (OUTCOME_REASONS).
    "agent_error",
    "interrupted",
    "max_turns",
    "max_budget",
    "exit_status",
    "no_result",
    "no_output",
    "needs_input",
    "unreachable",
  ],
  /** The run's wall time, or its time without a stdout line, passed (RunLimits). */
  timed_out: ["wall", "idle"],
  unknown: [
    /**
     * The run's process group could not be confirmed empty after it was ended: processes of the run may
     * still live. End by force, or the next start, settles it.
     */
    "stop_timed_out",
  ],
} as const satisfies Partial<Record<RunState, readonly string[]>>;

export type RunReason = (typeof RUN_REASONS)[keyof typeof RUN_REASONS][number];

/** The states that take a reason, and whether `reason` is one of `state`'s. */
export function isRunReason(state: RunState, reason: unknown): reason is RunReason {
  const reasons: readonly string[] | undefined = (
    RUN_REASONS as Partial<Record<RunState, readonly string[]>>
  )[state];
  return reasons !== undefined && typeof reason === "string" && reasons.includes(reason);
}

/** Whether entering `state` takes a reason code. */
export const takesReason = (state: RunState): boolean => Object.hasOwn(RUN_REASONS, state);

/**
 * The access a run may have: never `inherit`, which a run refuses. Each agent app that runs offers
 * all of them, and each lets the run finish with no one to answer.
 */
export const RUN_PERMISSIONS = ["full-access", "auto-edit", "read-only"] as const;
export type RunPermission = (typeof RUN_PERMISSIONS)[number];

/** The access of a run that names none. */
export const DEFAULT_RUN_PERMISSION: RunPermission = "full-access";

/**
 * What a run may switch on or off beyond its model and effort, in TTasks's own words: `fast`, the
 * app's faster service; `ultracode`, Claude Code's standing workflow orchestration. A driver turns
 * each into its program's own arguments; the ID itself never becomes one.
 */
export const RUN_OPTIONS = ["fast", "ultracode"] as const;
export type RunOption = (typeof RUN_OPTIONS)[number];

/** Options on or off. On a run, a missing one is the app's own default. */
export type RunOptions = Readonly<Partial<Record<RunOption, boolean>>>;

/** Run options from a stored or sent value, or undefined when it is not one. */
export function runOptionsOf(value: unknown): RunOptions | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(([, on]) => on !== undefined);
  const known: readonly string[] = RUN_OPTIONS;
  if (entries.some(([key, on]) => !known.includes(key) || typeof on !== "boolean")) {
    return undefined;
  }
  return Object.fromEntries(entries);
}

/**
 * The kinds of an evidence value: an ID, a name as an agent program gives it (MODEL_ID), an instant
 * in ms or a count. None holds text.
 */
export type RunEvidenceKind = "id" | "name" | "instant" | "count";

/** The evidence a run record may hold. Evidence only grows: a key, once written, keeps its value. */
export const RUN_EVIDENCE_FIELDS = {
  /** The agent's PID and when it started, once its process group started it. */
  pid: "count",
  pid_started_at: "instant",
  /** The agent's native session or thread ID. */
  native_id: "id",
  /** The agent home the run started its app in, as a digest: never the path. */
  home: "id",
  /**
   * The process group the run's processes start in, recorded with `starting`: `cgroup` or `job`,
   * a group the operating system counts, or `tree`, none.
   */
  process_group: "id",
  /** The identity of the folder the run started in (`identityKey`): never its path. */
  folder_id: "id",
  /** The model the agent worked with and its effort, as the program reported them at its start. */
  model: "name",
  effort: "name",
  /** `on` or `off`: whether the program said it serves the run at its faster speed. */
  fast: "name",
} as const satisfies Record<string, RunEvidenceKind>;

export type RunEvidenceKey = keyof typeof RUN_EVIDENCE_FIELDS;
export type RunEvidence = {
  [K in RunEvidenceKey]?: (typeof RUN_EVIDENCE_FIELDS)[K] extends "id" | "name" ? string : number;
};

/** An ID in evidence or a result: plain characters only (the stream parsers' rule). */
export const RUN_EVIDENCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

/**
 * A model or an effort level as its agent program names it, such as `model-large[1m]`: anything the
 * program lists, as one argument that no program reads as a flag. No leading `-`, no white space or
 * control character.
 */
export const MODEL_ID = /^[^\s\p{C}-][^\s\p{C}]{0,199}$/u;

/** The pattern of each kind of evidence that is a string. */
export const RUN_EVIDENCE_TEXT = { id: RUN_EVIDENCE_ID, name: MODEL_ID } as const;

/** A signal's name as Node reports it, such as `SIGINT`. */
export const SIGNAL_NAME = /^SIG[A-Z0-9]{1,12}$/u;

/**
 * A run's text as the space stores it (storage's `normaliseStored`, which a test compares):
 * well-formed, LF line endings, no C0 control but tab and line feed, NFC. Every execution store
 * measures a run's texts in this form, as the writer does, so the size a store accepts is the size
 * the writer stores. NFC can lengthen a text, so a raw size says nothing.
 */
export function normaliseRunText(text: string): string {
  return (
    text
      .toWellFormed()
      .replace(/\r\n?/gu, "\n")
      // eslint-disable-next-line no-control-regex -- the C0 controls are what this removes.
      .replace(/[\u0000-\u0008\u000b-\u001f]/gu, "")
      .normalize("NFC")
  );
}

const runTextEncoder = new TextEncoder();

/**
 * An agent's result text or error as a run record keeps it: normalised, then cut to at most `bytes`
 * UTF-8 bytes on a code point boundary. A result is never refused for its texts, because what an
 * agent wrote must never keep its run from settling.
 */
export function cutRunText(text: string, bytes: number = TEXT_CAP_BYTES): string {
  let out = normaliseRunText(text);
  const buffer = new Uint8Array(bytes);
  // A cut on a code point boundary of a normalised text is normalised; the loop only guards that.
  for (let pass = 0; pass < 8; pass += 1) {
    const { read } = runTextEncoder.encodeInto(out, buffer);
    if (read >= out.length) return out;
    out = normaliseRunText(out.slice(0, read));
  }
  return "";
}

/** An answer as a run record keeps it (`cutRunText` to ANSWER_CAP_BYTES), and whether it was cut. */
export function cutRunAnswer(text: string): { text: string; cut: boolean } {
  const kept = cutRunText(text, ANSWER_CAP_BYTES);
  return { text: kept, cut: kept.length < normaliseRunText(text).length };
}

/** A run's limits, fixed when it is queued. */
export interface RunLimits {
  /** Claude's `--max-turns`. */
  maxTurns: number;
  /** Wall time, in ms. Without it, a run may take as long as its work does. */
  wallMs?: number;
  /** Time without a stdout line, in ms. Without it, a run may be quiet as long as it needs. */
  idleMs?: number;
  /** Claude's optional `--max-budget-usd`, an estimate that can overshoot. */
  budgetUsd?: number;
}

/**
 * A run's default limits, a task's and a routine's. No time limit ends a run by default: healthy
 * work can be long or quiet, and the person can see a quiet run and stop it. machine.toml's `[runs]`
 * can set one for the runs queued after.
 */
export const RUN_LIMITS: Readonly<Record<"task" | "routine", RunLimits>> = {
  task: { maxTurns: 50 },
  routine: { maxTurns: 150 },
};

/** How many runs may run at once: on this machine, per agent instance, and per task. */
export interface QueueLimits {
  readonly runs: number;
  readonly perInstance: number;
  readonly perTask: number;
}

/** The queue's default limits, guidelines machine.toml's `[runs]` can change. */
export const QUEUE_LIMITS: QueueLimits = { runs: 3, perInstance: 2, perTask: 1 };

/** Bounds of a limit, so a record cannot hold a value no run could use. */
export const RUN_LIMIT_BOUNDS = {
  maxTurns: { min: 1, max: 10_000 },
  wallMs: { min: 1_000, max: 24 * 60 * 60_000 },
  idleMs: { min: 1_000, max: 24 * 60 * 60_000 },
  budgetUsd: { min: 0, max: 100_000 },
} as const;

/**
 * How the run's processes ended, which the run host decides from the process group after the work's
 * result is known, and which never changes it:
 * - `confirmed`: nothing was left when the agent ended, as the operating system counts it.
 * - `ended_leftovers`: processes the agent started, or the agent itself, had to be ended; the
 *   operating system then confirmed none is left.
 * - `ended_found`: no process group could hold the run, so TTasks ended the agent's processes it
 *   could find: the agent itself is gone, and nothing confirms that none of what it started is
 *   left.
 */
export const RUN_CLEANUPS = ["confirmed", "ended_leftovers", "ended_found"] as const;
export type RunCleanup = (typeof RUN_CLEANUPS)[number];

/**
 * The final outcome a run record keeps: the outcome's verdict and counts, the answer
 * (≤ ANSWER_CAP_BYTES) and the error (≤ TEXT_CAP_BYTES), usage and the native ID. Never the working
 * folder.
 */
export interface RunResult {
  ok: boolean;
  outcome: OutcomeReason;
  exitCode: number | null;
  signal: string | null;
  nativeId: string | null;
  /** The agent's answer, or its last message when it never finished its turn (`textFinal`). */
  text: string | null;
  /** The answer was longer than ANSWER_CAP_BYTES and is cut. Absent means false. */
  textCut?: boolean;
  /** The agent finished its turn with `text`. Absent means false. */
  textFinal?: boolean;
  error: string | null;
  usage: Usage | null;
  appTools: AppToolsState | null;
  /** Codex's declined commands and Claude's permission denials. */
  declined: number;
  permissionDenials: number;
  durationMs: number | null;
  /** How the run's processes ended. Absent on a result recorded before it was kept. */
  cleanup?: RunCleanup;
}

/** What Run records: written in `queued` before anything spawns. */
export interface NewRun {
  /** What it works on: a task (`t_` ID), a project (`p_`) or the space (`sp_`). */
  task: string;
  /** The machine that runs it (`m_` ID): the one whose `openWork` recovers it. */
  machine: string;
  /** The instance's key in this machine's `machine.toml`. */
  instance: string;
  adapter: RunAdapterId;
  /** The place the folder resolved from (`pl_` ID), or null for a TTasks work folder. */
  place: string | null;
  /** The session it continues (`se_` ID), when there is one. */
  session?: string;
  /** The person's instruction. */
  request: string;
  /** The files the person attached to it, already in the space's store, by hash. */
  uploads?: readonly RunUpload[];
  /** SHA-256 of the brief, lower-case hex. The brief itself is never stored. */
  briefHash: string;
  permission: RunPermission;
  limits: RunLimits;
  /** The model the person chose (MODEL_ID); without it, the app's own default. */
  model?: string;
  /** The model's effort level the person chose (MODEL_ID); without it, the app's own. */
  effort?: string;
  /** The options the person switched; without one, the app's own default. */
  options?: RunOptions;
}

/** A file in the space's store a run's request carries: its hash, size and the name it shows. */
export interface RunUpload {
  readonly sha256: string;
  readonly size: number;
  readonly name: string;
}

/** A run record, as every backend of the execution store returns it. */
export interface RunRecord {
  /** `ru_` ID. */
  id: string;
  /**
   * The task, or null for a run whose task was redacted, which keeps no request and no result text.
   */
  task: string | null;
  session: string | null;
  machine: string;
  instance: string;
  adapter: RunAdapterId;
  request: string | null;
  briefHash: string;
  permission: RunPermission;
  limits: RunLimits;
  /** The model, effort and options it was asked to run with (NewRun); the evidence says what ran. */
  model?: string;
  effort?: string;
  options?: RunOptions;
  /** The time of its routine the run is for (ms since 1970), on a tree space. */
  dueAt?: number;
  state: RunState;
  /** Why it failed, timed out or is unknown. Null in every other state. */
  reason: RunReason | null;
  attempt: number;
  evidence: RunEvidence;
  /** When it entered each state it has been in, on the writer's wall clock. */
  at: Partial<Record<RunState, number>>;
  /** The final outcome, once a process ended. */
  result: RunResult | null;
  queuedAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Grows with every change, so two reads can be told apart. */
  version: number;
}

/** What a run was given, as a page or a command shows it. */
export interface RanWith {
  model?: string;
  effort?: string;
  /** The options the run asked for, an option asked off included. */
  options?: RunOptions;
  /** Whether it ran fast, as its program reported; absent where the program did not say. */
  fast?: boolean;
  permission: RunPermission;
}

/**
 * What a run worked with: the model and its effort as its program reported them at its start,
 * else as the run asked; the options it asked for, and whether it ran fast where the program said;
 * its access. No model or effort: the app's own, not reported.
 */
export function ranWith(
  run: Pick<RunRecord, "model" | "effort" | "options" | "permission" | "evidence">,
): RanWith {
  const { evidence } = run;
  const model = evidence.model ?? run.model;
  const effort = evidence.effort ?? run.effort;
  return {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(run.options === undefined ? {} : { options: run.options }),
    ...(evidence.fast === undefined ? {} : { fast: evidence.fast === "on" }),
    permission: run.permission,
  };
}

/** The options that were on in a run: fast as its program reported it, else as asked. */
export function optionsOn(ran: Pick<RanWith, "options" | "fast">): RunOption[] {
  const on: RunOptions = { ...ran.options, ...(ran.fast === undefined ? {} : { fast: ran.fast }) };
  return RUN_OPTIONS.filter((option) => on[option] === true);
}

/** What a transition writes beside the state. */
export interface RunPatch {
  /** The reason code of `failed`, `timed_out` and `unknown`, entering them only. */
  reason?: RunReason;
  evidence?: RunEvidence;
  /** The final outcome, entering a final state only, once. */
  result?: RunResult;
}

// ---------------------------------------------------------------------------------------------
// Instances as a page or an app shows them

/** A model an instance can run, as its program lists it for that instance's account. */
export interface RunModel {
  /** What the program takes to run it (MODEL_ID). */
  readonly id: string;
  /** How the program names it. */
  readonly name: string;
  /** Its levels of reasoning effort (MODEL_ID each), when it has them. */
  readonly efforts?: readonly string[];
  /** The options a run of it can switch, each with the app's own default; absent, none. */
  readonly options?: RunOptions;
}

/** An instance as a page or an app shows it: its key, its app's target, and its name. */
export interface Instance {
  /** The instance's key in machine.toml's `[[instance]]`. */
  readonly key: string;
  /** The app's name, which menus group instances by: "Codex". */
  readonly app: string;
  /** Its name, the same everywhere: "Codex", or "Codex · work" beside another Codex. */
  readonly label: string;
  /** Its app's target, which picks the mark it shows: "codex-cli", or a `custom:` one. */
  readonly target: string;
  /** How Open opens it here; absent when it cannot, and the tile is for Run. */
  readonly route?: string;
  /** It can work on a task in the background: Run. */
  readonly runs?: true;
  /**
   * The models a run of it can choose, as its program listed them. Absent while it is not known or
   * when the program cannot say: a run then takes the app's default.
   */
  readonly models?: readonly RunModel[];
}

/**
 * The instances a space last opened a task in and ran one with on this machine, by key, and the
 * model, effort, options and access that run asked for.
 */
export interface LastUsed {
  readonly open?: string;
  readonly run?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly options?: RunOptions;
  readonly permission?: RunPermission;
}

/**
 * A LastUsed from stored values: a model or effort level that is not one argument, and options or
 * an access that are not ones a run takes, are left out.
 */
export const lastUsed = ({
  open,
  run,
  model,
  effort,
  options,
  permission,
}: Readonly<Record<string, unknown>>): LastUsed => {
  const switched = runOptionsOf(options);
  return {
    ...(typeof open === "string" ? { open } : {}),
    ...(typeof run === "string" ? { run } : {}),
    ...(typeof model === "string" && MODEL_ID.test(model) ? { model } : {}),
    ...(typeof effort === "string" && MODEL_ID.test(effort) ? { effort } : {}),
    ...(switched === undefined || Object.keys(switched).length === 0 ? {} : { options: switched }),
    ...((RUN_PERMISSIONS as readonly unknown[]).includes(permission)
      ? { permission: permission as RunPermission }
      : {}),
  };
};

/**
 * What every run of an agent's routine starts with besides its agent: the model, effort, options
 * and access the person chose for it. Each one absent is the app's own, and full access.
 */
export type RoutineChoice = Omit<LastUsed, "open" | "run">;

/** A routine's choice from its stored JSON text: none when there is none. */
export function routineChoiceOf(text: unknown): RoutineChoice | undefined {
  if (typeof text !== "string") return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const choice = lastUsed({ ...value, open: undefined, run: undefined });
  return Object.keys(choice).length === 0 ? undefined : choice;
}

// The page's launch tiles and receipts.
//
// Open and Copy are `launch.open`, a registry entry the page calls like every other
// (`POST /api/v1/op/launch.open`), on the hub's one launch machine per space: the page's click,
// the shim's claim, recovery after a restart and the sweep all act on the same machine, so
// its rules hold across them. This module keeps what the page needs besides: the
// instances it draws a tile for, from the hub's launch service, which agent apps are busy with a
// task on this machine, and a task's last receipts, its history, which the page refetches when the
// change feed names a launch. And Run: the page's click starts a
// background run of a task, reads a task's runs (refetched when the feed names a run) and stops
// one, on the service's runs (runs/service.ts), the same ones `ttasks run` uses. And a task's folder
// shown in the file manager. The page's sign-in is the person: no agent reaches these routes.
//
// A receipt holds IDs, states, instants and fixed codes only, as the launch record does, and what
// only this machine knows: whether its session runs now. The person's request for a launch is a
// note on the task, which the page reads with the task's other notes: a receipt names it by its
// reference. A run as the page reads it holds the person's request and the agent's answer, task
// text that travels in a request's or a response's body only.
import { AppError, RequestId, Uploads } from "@ttasks/contracts";
import { NODE_RUN_WAITS, type WorkerConnection } from "@ttasks/storage";
import {
  isOpenRun,
  lastUsed,
  MODEL_ID,
  ranWith,
  RECORDED,
  RUN_REQUEST_MAX_BYTES,
  type Instance,
  type LastUsed,
  type ReadRunState,
  type RunModel,
  type RunOptions,
  type RunPermission,
  type RunRecord,
  type RunUpload,
} from "@ttasks/contracts/runs";
import {
  isOpenLaunch,
  isRoute,
  sessionRecord,
  type IntentState,
  type Route,
} from "@ttasks/contracts/launches";
import {
  CUSTOM_TARGET_ID,
  INSTANCE_KEY,
  isBuiltInTarget,
  LAUNCH_ID,
  TASK_ID,
  TERMINAL_APPS,
  TERMINAL_SOURCES,
  type OpenResult,
  type T3Activity,
} from "@ttasks/launch";
import { leftOutOf, type LeftOut } from "../launch/open.ts";
import { copyGone, findSpace, isAmbiguity } from "../ops/copies.ts";
import { launchError } from "../ops/handlers.ts";
import { listedOf, runFiles, type EntryFile } from "../ops/files.ts";
import { readOnly, type OpsHost, type ServedSpace } from "../ops/index.ts";
import { readLaunchTask, readProjectFolderAll, type TaskFolder } from "../ops/read.ts";
import { workOn } from "../runs/agent.ts";
import { askedOptions, askedPermission, runAnswer } from "../runs/service.ts";
import type { HttpLog } from "./events.ts";

/**
 * The served space a page's request names (its `TTasks-Space`): an ID or a name. `copy`, the
 * copy the page loaded, must be the one served (copies.ts copyGone).
 */
export function tabSpace(
  spaces: readonly ServedSpace[],
  ref: string | undefined,
  copy: string | undefined,
): ServedSpace {
  if (ref === undefined) throw invalid("Name the space of this tab.", "space");
  const found = findSpace(
    spaces.filter((s) => s.id !== undefined && s.reader !== undefined),
    ref,
  );
  const space = isAmbiguity(found) ? undefined : found;
  const served = space?.reader !== undefined && space.id !== undefined;
  if (served && (copy === undefined || space.copy === copy)) return space;
  if (copy !== undefined) throw copyGone(spaces, ref);
  throw new AppError({
    code: "space_unavailable",
    message: "This space cannot be reached on this computer now.",
  });
}

/** An instance as the page draws its tile, with a route Open knows. */
export interface UiInstance extends Instance {
  readonly route?: Route;
}

/**
 * The hub's launch service as the page sees it: the instances Open can open a task in here, and
 * a way to hear that a space's launch records changed (the feed catches up at once).
 */
export interface UiLaunchPort {
  /** The instances Open can open a task of the space in here. */
  instances(space: string): readonly UiInstance[];
  onChange?(listener: (space: string) => void): () => void;
  /**
   * Whether the launch's session runs now, as this service follows it, and was made in the copy
   * `copy` of its space.
   */
  running?(launch: string, copy: string | undefined): boolean;
  /** The task and agent pairs of a space busy on this machine. */
  busy?(space: string): Promise<readonly UiBusy[]>;
  /** Shows the folder a task opens in here in the file manager (LaunchService.showFolder). */
  showFolder?(space: string, folder: TaskFolder): Promise<OpenResult>;
  /** Starts T3 Code (LaunchService.startT3): true when the OS took its link. */
  startT3?(): Promise<boolean>;
  /** Opens T3's approval page for a pairing (LaunchService.pairT3). */
  pairT3?(): Promise<"opened" | "not_opened" | "not_running">;
  /** Brings a T3 launch's thread up in T3 Code (LaunchService.openThread). */
  openThread?(space: string, launch: string): Promise<boolean>;
  /** What T3 Code says of each T3 thread of a task, by launch (LaunchService.t3Activity). */
  t3Activity?(space: string, task: string): Promise<ReadonlyMap<string, T3Activity>>;
}

/**
 * An agent app busy with a task on this machine, as the page holds its Open: `opening` while an
 * Open of it is on its way, `running` while a session of it runs.
 */
export interface UiBusy {
  readonly task: string;
  readonly instance: string;
  readonly state: "opening" | "running";
}

/** What a folder's file manager answered: it opened, or it ran and said nothing either way. */
export interface FolderShown {
  readonly result: "opened" | "unknown";
  /** This computer's name: the folder opens here, also for a page looked at from elsewhere. */
  readonly machine: string | undefined;
}

/**
 * The service's background runs, as the page starts, reads and stops a task's runs
 * (runs/service.ts), and which instances can run.
 */
export interface UiRunPort {
  /** Whether the instance with this key can work on a task in the background. */
  runnable(instance: string): boolean;
  /** The models a run of it can choose, when its program said (RunService.models). */
  models?(instance: string): readonly RunModel[] | undefined;
  queueTask(
    space: string,
    asked: {
      readonly task: string;
      readonly instance?: string;
      readonly model?: string;
      readonly effort?: string;
      readonly options?: RunOptions;
      readonly permission?: RunPermission;
      readonly request: string | null;
      readonly uploads?: readonly RunUpload[];
      readonly requestId: string;
    },
  ): Promise<RunRecord>;
  list(space: string, task?: string): Promise<readonly { readonly run: RunRecord }[]>;
  stop(space: string, run: string): Promise<RunRecord | undefined>;
  /** What the run's record cannot say now, in the copy `space` serves (RunService.live). */
  live(run: RunRecord, space: ServedSpace): UiRunLive;
  /** Whether Continue can open the run's own conversation here (RunService.continuable). */
  continuable(run: RunRecord): Promise<{ readonly ok: boolean }>;
  /** Hears each run a person queues or stops, here or with `ttasks run`. */
  onChange?(listener: (space: string) => void): () => void;
  /** Asks each instance whose models are due, while a page looks (RunService.askDue). */
  askDue?(): void;
  /** Hears that an instance's models changed (RunService.onModels). */
  onModels?(listener: () => void): () => void;
}

/**
 * Why a queued run waits, since when a running one is quiet, and what a started one said so far;
 * or that the run is only recorded open, in a restored copy (RunLive).
 */
export interface UiRunLive {
  readonly recorded?: true;
  readonly waiting?: string;
  readonly quietSince?: number;
  readonly said?: { readonly text: string; readonly final: boolean; readonly cut: boolean };
}

/**
 * A run as the page shows it in its task's thread. The person's words (`asked`, null when they
 * gave none), the agent's answer or question and its error are task text: they reach the page in
 * a response body only, never a URL or a log.
 */
export interface UiRun {
  readonly id: string;
  readonly instance: string;
  /** The model it ran with as the program reported it, else the one it named; none: not known. */
  readonly model?: string;
  /** The effort level, as the model. */
  readonly effort?: string;
  /** The options it asked for, an option asked off included. */
  readonly options?: RunOptions;
  /** Whether it ran fast, as its program reported; absent where the program did not say. */
  readonly fast?: boolean;
  /** The access it had. */
  readonly permission: RunPermission;
  /** `recorded`: open in a restored copy that is not claimed, so nothing of it runs now. */
  readonly state: ReadRunState;
  readonly reason: string | null;
  /** Why a queued run waits. */
  readonly waiting?: string;
  /** Since when a running run has written nothing, milliseconds since 1970. */
  readonly quiet_since?: number;
  readonly queued_at: number;
  readonly started_at: number | null;
  readonly ended_at: number | null;
  readonly asked: string | null;
  readonly outcome?: string;
  readonly cleanup?: string;
  /**
   * The agent's answer, or its question when it needs the person. While it works, what it said
   * last, so the person can use what it made, a server it keeps running, before stopping it.
   */
  readonly answer: string | null;
  /** The agent finished its turn with `answer`: otherwise it is the last thing it said. */
  readonly answer_final: boolean;
  readonly answer_cut: boolean;
  readonly error?: string;
  /** How many of the agent's requests its permission refused, when any were. */
  readonly refused?: number;
  /** The run holds its agent's own conversation, which Continue opens again. */
  readonly resumable?: true;
  /** Grows with every change of the run. */
  readonly version: number;
  /** On a project or the space: its question still waits for the person (`NODE_RUN_WAITS`). */
  readonly waits?: true;
  /** The files the person attached to the request, which `asked` may name by their IDs. */
  readonly files?: readonly EntryFile[];
}

/** A run's files as the page lists them, none when it has none. */
async function filesOfRun(space: ServedSpace, run: string): Promise<Pick<UiRun, "files">> {
  if (space.reader === undefined) return {};
  const files = await runFiles(space.reader, run);
  return files.length === 0 ? {} : { files: files.map(listedOf) };
}

/**
 * The page's view of a run record, with what only the service knows of it now, and whether
 * Continue can open its conversation here.
 */
export function uiRun(run: RunRecord, live: UiRunLive = {}, continuable = false): UiRun {
  const result = run.result;
  const { waiting, quietSince, said } = live;
  const refused = result === null ? 0 : result.declined + result.permissionDenials;
  const asked = run.request === null || run.request === workOn(run.task ?? "") ? null : run.request;
  return {
    id: run.id,
    instance: run.instance,
    ...ranWith(run),
    state: live.recorded === true ? RECORDED : run.state,
    reason: run.reason,
    ...(waiting === undefined ? {} : { waiting }),
    ...(quietSince === undefined ? {} : { quiet_since: quietSince }),
    queued_at: run.queuedAt,
    started_at: run.startedAt,
    ended_at: run.endedAt,
    asked,
    ...(result === null
      ? {}
      : {
          outcome: result.outcome,
          ...(result.cleanup === undefined ? {} : { cleanup: result.cleanup }),
          ...(result.error === null ? {} : { error: result.error }),
        }),
    ...runAnswer(run, said),
    ...(refused === 0 ? {} : { refused }),
    // A restored copy's run is only a record here: nothing of its conversation is this copy's.
    ...(continuable && live.recorded !== true ? { resumable: true as const } : {}),
    version: run.version,
  };
}

/** A launch receipt as the page shows it. IDs, states, instants and codes only. */
export interface UiReceipt {
  readonly id: string;
  readonly reference: string;
  readonly instance: string;
  readonly route: string;
  /**
   * `recorded`: open (isOpenLaunch) in a restored copy that is not claimed, so nothing of it goes
   * on now; `at` says how far it had come.
   */
  readonly state: IntentState | typeof RECORDED;
  readonly reason: string | null;
  /** When it entered each state, milliseconds since 1970. */
  readonly at: Readonly<Partial<Record<IntentState, number>>>;
  /**
   * A terminal launch: the terminal that was Dispatched and why it was chosen, as the
   * fixed words of `[terminal] app` and TERMINAL_SOURCES. Absent before its dispatch, and for a
   * launch recorded by a build that did not record them.
   */
  readonly terminal?: { readonly app: string; readonly source: string };
  /** The note on the task that holds what the person asked the launch's agent, such as `n2`. */
  readonly request?: string;
  /**
   * A Confirmed launch's session: `running` while this service follows it and it runs, or while
   * T3 Code has the task's thread; `ended` once its agent's end was reported or T3 Code no longer
   * has the thread, whose entry then offers no link to it; `restored` once a claim or a restore in place ended it as a backup's. Absent
   * when the service does not know: a link, a shim that went without a word, a launch of another
   * computer or of an earlier build, an earlier thread of the task.
   */
  readonly session?: "running" | "ended" | "restored";
  /** The task's T3 thread: what its agent does, as T3 Code tells. */
  readonly activity?: Exclude<T3Activity, "gone">;
  /** How long its agent ran, when its end was reported with it. */
  readonly ran_ms?: number;
  /** What of its instance's settings its click could not carry (LeftOut codes). */
  readonly left_out?: readonly LeftOut[];
}

/** A note's entry reference, as a launch's evidence names its request. */
const NOTE_REF = /^n[1-9][0-9]{0,5}$/u;

/** The port's instances, checked: an entry that is not one is left out, never guessed. */
function checkInstances(list: readonly UiInstance[]): UiInstance[] {
  const seen = new Set<string>();
  const out: UiInstance[] = [];
  for (const item of list) {
    if (
      !INSTANCE_KEY.test(item.key) ||
      seen.has(item.key) ||
      typeof item.label !== "string" ||
      item.label.length === 0 ||
      item.label.length > 40 ||
      typeof item.app !== "string" ||
      item.app.length > 40 ||
      !(isBuiltInTarget(item.target) || CUSTOM_TARGET_ID.test(item.target)) ||
      (item.route !== undefined && !isRoute(item.route)) ||
      (item.route === undefined && item.runs !== true)
    ) {
      continue;
    }
    seen.add(item.key);
    out.push({
      key: item.key,
      app: item.app,
      label: item.label,
      target: item.target,
      ...(item.route === undefined ? {} : { route: item.route }),
      ...(item.runs === true ? { runs: true } : {}),
      ...(item.runs === true && item.models !== undefined ? { models: item.models } : {}),
    });
  }
  return out;
}

const invalid = (message: string, field?: string): AppError =>
  new AppError({
    code: "invalid_input",
    message,
    ...(field === undefined ? {} : { data: { field } }),
  });

const LAST_OPEN =
  "FROM launches WHERE machine_id = $machine AND route <> 'clipboard' AND state <> 'failed' " +
  "ORDER BY created_at DESC, id DESC LIMIT 1";
const LAST_SQL =
  `SELECT (SELECT instance_id ${LAST_OPEN}) AS open, r.instance_id AS run, ` +
  "json_extract(r.spec, '$.model') AS model, json_extract(r.spec, '$.effort') AS effort, " +
  "json_extract(r.spec, '$.options') AS options, json_extract(r.spec, '$.permission') AS permission " +
  "FROM (SELECT 1) LEFT JOIN (SELECT u.instance_id, u.spec FROM main.runs u " +
  "WHERE u.machine_id = $machine " +
  "AND NOT EXISTS (SELECT 1 FROM main.routines o WHERE o.id = u.node_id) " +
  "ORDER BY u.queued_at DESC, u.id DESC LIMIT 1) r";

/** A JSON text a query returned, read; undefined for anything else. */
function jsonOf(value: unknown): unknown {
  if (typeof value !== "string") return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

const LIST_SQL =
  "SELECT id, reference, instance_id, route, state, reason, detail FROM launches " +
  "WHERE node_id = $task ORDER BY created_at DESC, id DESC LIMIT 10";

/**
 * A `launches` row as the page's receipt, or undefined for a detail that does not parse. `runs`
 * says whether this service follows the launch's session as running now: it counts only for a
 * Confirmed launch whose record names no end. `restored`: the row is read in a restored copy that
 * is not claimed, where an open launch is `recorded`.
 */
export function receiptOf(
  row: Record<string, unknown>,
  runs: (launch: string) => boolean = () => false,
  restored = false,
  thread: (launch: string) => T3Activity | undefined = () => undefined,
): UiReceipt | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(row["detail"]));
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const detail = parsed as { at?: Record<string, unknown>; evidence?: Record<string, unknown> };
  const at: Partial<Record<IntentState, number>> = {};
  for (const [state, value] of Object.entries(detail.at ?? {})) {
    if (typeof value === "number") at[state as IntentState] = value;
  }
  const evidence = detail.evidence ?? {};
  // Only the fixed words reach the page: anything else is left out, never shown.
  const app = evidence["terminal"];
  const source = evidence["terminal_source"];
  const terminal =
    typeof app === "string" &&
    typeof source === "string" &&
    app !== "auto" &&
    (TERMINAL_APPS as readonly string[]).includes(app) &&
    (TERMINAL_SOURCES as readonly string[]).includes(source)
      ? { app, source }
      : undefined;
  const asked = evidence["request"];
  const request = typeof asked === "string" && NOTE_REF.test(asked) ? asked : undefined;
  const id = String(row["id"]);
  const state = String(row["state"]) as IntentState;
  const route = String(row["route"]);
  const reason = row["reason"];
  const ran = evidence["ran_ms"];
  const ranMs = typeof ran === "number" && Number.isSafeInteger(ran) && ran >= 0 ? ran : undefined;
  const leftOut = leftOutOf(evidence);
  const recorded = restored && isOpenLaunch({ state, route, evidence });
  const record = state === "confirmed" && !recorded ? sessionRecord(evidence) : undefined;
  const activity = record === "open" ? thread(id) : undefined;
  // A T3 thread recorded lost is one T3 no longer has: it ended. A terminal's lost shim tells nothing.
  const gone = activity === "gone" || (record === "lost" && route === "t3-mcp");
  const session =
    record === "ended" || record === "restored"
      ? record
      : gone
        ? "ended"
        : record === "open" && (runs(id) || activity !== undefined)
          ? "running"
          : undefined;
  return {
    id,
    reference: String(row["reference"]),
    instance: String(row["instance_id"]),
    route,
    state: recorded ? RECORDED : state,
    reason: typeof reason === "string" ? reason : null,
    at,
    ...(terminal === undefined ? {} : { terminal }),
    ...(request === undefined ? {} : { request }),
    ...(session === undefined ? {} : { session }),
    ...(activity === undefined || activity === "gone" ? {} : { activity }),
    ...(ranMs === undefined ? {} : { ran_ms: ranMs }),
    ...(leftOut.length === 0 ? {} : { left_out: leftOut }),
  };
}

export interface UiLaunchesOptions {
  readonly host: OpsHost;
  readonly port: UiLaunchPort | undefined;
  /** The service's runs. None: no instance runs and Run is refused. */
  readonly runs?: UiRunPort | undefined;
  readonly log: HttpLog;
  /** A launch record changed: the feed's subscribers of that space catch up. */
  readonly changed: (space: string) => void;
}

/** The page's tiles, receipts and runs, over the hub's launch service and runs. */
const PROJECT_ID = /^p_[0-7][0-9a-hjkmnp-tv-z]{25}$/;

/** A project's folder on `machine`, as a task's folder names it; none is refused. */
async function projectFolder(
  reader: WorkerConnection,
  project: string,
  machine: string,
): Promise<TaskFolder> {
  const rows = await readProjectFolderAll(reader, project);
  const here = rows.find((row) => row.machine === machine);
  if (here !== undefined) return { kind: "project", path: here.stored, owner: project };
  const elsewhere = rows[0];
  if (elsewhere !== undefined) return { kind: "other_machine", machine: elsewhere.machineName };
  throw new AppError({
    code: "invalid_input",
    message: "This project has no folder on this computer.",
    data: { field: "task", reason: "path_missing" },
  });
}

/**
 * What a run works on, as the page names it in `task`: a task's or a project's ID, or `space`, as
 * a run's record names its node.
 */
function runTarget(input: Record<string, unknown>): string {
  const { task } = input;
  if (
    task !== "space" &&
    (typeof task !== "string" || ![TASK_ID, PROJECT_ID].some((id) => id.test(task)))
  ) {
    throw invalid("Expected the ID of a task or a project, or space.", "task");
  }
  return task;
}

export class UiLaunches {
  readonly #options: UiLaunchesOptions;
  readonly #unlisten: readonly (() => void)[];

  constructor(options: UiLaunchesOptions) {
    this.#options = options;
    const changed = (space: string): void => {
      options.changed(space);
    };
    this.#unlisten = [options.port?.onChange?.(changed), options.runs?.onChange?.(changed)].filter(
      (off) => off !== undefined,
    );
  }

  /**
   * The instances the page draws a tile for in `space`, each marked when it can run. None without
   * a launch service: Copy only.
   */
  instances(space: string): UiInstance[] {
    const port = this.#options.port;
    const runs = this.#options.runs;
    if (port === undefined) return [];
    return checkInstances(
      port.instances(space).map((tile) => {
        if (runs?.runnable(tile.key) !== true) return tile;
        const models = runs.models?.(tile.key);
        return { ...tile, runs: true as const, ...(models === undefined ? {} : { models }) };
      }),
    );
  }

  close(): void {
    for (const off of this.#unlisten) off();
  }

  #space(ref: string | undefined, copy: string | undefined): ServedSpace {
    return tabSpace(this.#options.host.spaces(), ref, copy);
  }

  /**
   * The served space a run starts or stops in, which must take changes: a read-only one is refused
   * with its own reason, as a write to it is.
   */
  #writable(ref: string | undefined, copy: string | undefined): ServedSpace {
    const space = this.#space(ref, copy);
    if (space.state === "read_only") throw readOnly(space.reason, space.message);
    return space;
  }

  /**
   * The agent apps busy with a task on this machine, for every task of the space: what the
   * page's tiles and Open buttons hold to, whatever receipts a tab has read.
   */
  async busy(spaceRef: string | undefined, copy?: string): Promise<readonly UiBusy[]> {
    const space = this.#space(spaceRef, copy).id ?? "";
    return (await this.#options.port?.busy?.(space)) ?? [];
  }

  /**
   * The instances this machine last opened a task of the space in and last ran one with, from the
   * space's own records: what the page's Open and Run use when the task names none of its own. A
   * routine's run is the routine's choice, made once, not the person's: it is passed over.
   */
  async last(spaceRef: string | undefined, copy?: string): Promise<LastUsed> {
    const { reader } = this.#space(spaceRef, copy);
    if (reader === undefined) return {};
    const [row] = await reader.all(LAST_SQL, { machine: this.#options.host.machine.id });
    return lastUsed({ ...row, options: jsonOf(row?.["options"]) });
  }

  /**
   * Shows a task's folder, or a project's, in this computer's file manager: the folder the task or
   * the project itself names here, never a path the page sends. A folder that is gone, on another
   * computer, or a file, a project with no folder, and a computer where no file manager answers, are
   * refused with the reason.
   */
  async showFolder(
    spaceRef: string | undefined,
    input: Record<string, unknown>,
    copy?: string,
  ): Promise<FolderShown> {
    const { task } = input;
    if (typeof task !== "string" || ![TASK_ID, PROJECT_ID].some((id) => id.test(task))) {
      throw invalid("Expected the ID of a task or a project.", "task");
    }
    const space = this.#space(spaceRef, copy);
    const show = this.#options.port?.showFolder?.bind(this.#options.port);
    if (show === undefined || space.reader === undefined || space.id === undefined) {
      throw new AppError({
        code: "space_unavailable",
        message: "This space cannot open folders on this computer now.",
      });
    }
    const { machine } = this.#options.host;
    const folder = PROJECT_ID.test(task)
      ? await projectFolder(space.reader, task, machine.id)
      : (await readLaunchTask(space.reader, task, machine.id)).folder;
    let result: OpenResult;
    try {
      result = await show(space.id, folder);
    } catch (error) {
      throw launchError(error);
    }
    if (result !== "opened" && result !== "unknown") {
      throw new AppError({
        code: "invalid_input",
        message: "No file manager answered on this computer.",
        data: { field: "task", reason: "no_file_manager" },
      });
    }
    return { result, machine: machine.name };
  }

  /**
   * T3 Code from the page: `t3_start` starts it, `t3_pair` opens its approval page for
   * a pairing, `t3_open` brings a launch's thread up. Each answers whether it opened, or for
   * Pair, `not_running` when T3 does not run.
   */
  async t3(
    action: string,
    spaceRef: string | undefined,
    input: Record<string, unknown>,
    copy?: string,
  ): Promise<{ readonly opened: boolean | "not_running" }> {
    const port = this.#options.port;
    if (action === "t3_start") return { opened: (await port?.startT3?.()) ?? false };
    if (action === "t3_pair") {
      const paired = (await port?.pairT3?.()) ?? "not_running";
      return { opened: paired === "not_running" ? paired : paired === "opened" };
    }
    const { launch } = input;
    if (typeof launch !== "string" || !LAUNCH_ID.test(launch)) {
      throw invalid("Expected a launch ID.", "launch");
    }
    const space = this.#space(spaceRef, copy).id ?? "";
    return { opened: (await port?.openThread?.(space, launch)) ?? false };
  }

  /** A task's launch receipts, newest last (at most ten). */
  async list(
    spaceRef: string | undefined,
    input: Record<string, unknown>,
    copy?: string,
  ): Promise<UiReceipt[]> {
    const { task } = input;
    if (typeof task !== "string" || !TASK_ID.test(task))
      throw invalid("Expected a task ID.", "task");
    const space = this.#space(spaceRef, copy);
    const reader = space.reader;
    if (reader === undefined) throw invalid("The space is not served.", "space");
    const rows = await reader.all(LIST_SQL, { task });
    const port = this.#options.port;
    // Only the copy a launch was made in shows its session as running: a restored copy shows its
    // open launches as recorded.
    const runs = (launch: string): boolean => port?.running?.(launch, space.copy) ?? false;
    const restored = space.restored !== undefined;
    const none: ReadonlyMap<string, T3Activity> = new Map();
    const threads = restored ? none : ((await port?.t3Activity?.(space.id ?? "", task)) ?? none);
    const thread = (launch: string): T3Activity | undefined => threads.get(launch);
    return rows.flatMap((r) => receiptOf(r, runs, restored, thread) ?? []).reverse();
  }

  /**
   * Run: the person's click starts a background run of a task, a project or the space (`task`), with their words as its request
   * or none. A repeat of the same request ID gives the run it queued and starts nothing twice. A
   * run that cannot start here is refused with its reason, and nothing is queued.
   */
  async run(
    spaceRef: string | undefined,
    input: Record<string, unknown>,
    copy?: string,
  ): Promise<UiRun> {
    const runs = this.#runs();
    const { instance, text, request_id: requestId, model, effort } = input;
    const options = askedOptions(input["options"]);
    const permission = askedPermission(input["permission"]);
    const task = runTarget(input);
    const uploads =
      input["uploads"] === undefined ? undefined : Uploads.safeParse(input["uploads"]);
    if (uploads?.success === false)
      throw invalid("Expected the files the upload answered.", "uploads");
    if (instance !== undefined && (typeof instance !== "string" || !INSTANCE_KEY.test(instance))) {
      throw invalid("Expected an instance's key.", "instance");
    }
    if (model !== undefined && (typeof model !== "string" || !MODEL_ID.test(model))) {
      throw invalid("Expected a model as its agent app names it.", "model");
    }
    if (effort !== undefined && (typeof effort !== "string" || !MODEL_ID.test(effort))) {
      throw invalid("Expected an effort level as its agent app names it.", "effort");
    }
    if (typeof requestId !== "string" || !RequestId.safeParse(requestId).success) {
      throw invalid("Expected a request ID.", "request_id");
    }
    if (text !== undefined && typeof text !== "string") throw invalid("Expected a text.", "text");
    const words = text === undefined || text.trim() === "" ? null : text;
    if (words !== null && Buffer.byteLength(words, "utf8") > RUN_REQUEST_MAX_BYTES) {
      throw new AppError({
        code: "too_large",
        message: "The request is longer than a note may be.",
        data: { field: "text" },
      });
    }
    const space = this.#writable(spaceRef, copy);
    const queued = await runs.queueTask(space.id ?? "", {
      task,
      ...(instance === undefined ? {} : { instance }),
      ...(model === undefined ? {} : { model }),
      ...(effort === undefined ? {} : { effort }),
      ...(options === undefined ? {} : { options }),
      ...(permission === undefined ? {} : { permission }),
      request: words,
      ...(uploads === undefined ? {} : { uploads: uploads.data }),
      requestId,
    });
    return { ...uiRun(queued, runs.live(queued, space)), ...(await filesOfRun(space, queued.id)) };
  }

  /**
   * A task's, a project's or the space's newest runs, and every older one that may still work,
   * oldest first.
   */
  async runs(
    spaceRef: string | undefined,
    input: Record<string, unknown>,
    copy?: string,
  ): Promise<UiRun[]> {
    const runs = this.#runs();
    const task = runTarget(input);
    const space = this.#space(spaceRef, copy);
    const listed = await runs.list(space.id ?? "", task);
    // A project's or the space's runs whose question waits, by the rule its reply follows: the
    // page shows those, and their reply, whatever ran after them.
    const node = task === "space" ? space.id : task.startsWith("p_") ? task : undefined;
    const waiting = new Set(
      node === undefined || space.reader === undefined
        ? []
        : (
            await space.reader.all(
              `SELECT r.id FROM main.runs r WHERE ${NODE_RUN_WAITS("$node")}`,
              { node },
            )
          ).map((row) => String(row["id"])),
    );
    const shown = listed.filter(
      ({ run }, at) => at < RUNS_SHOWN || isOpenRun(run) || waiting.has(run.id),
    );
    const read = await Promise.all(
      shown.map(async ({ run }) => ({
        ...uiRun(run, runs.live(run, space), (await runs.continuable(run)).ok),
        ...(waiting.has(run.id) ? { waits: true as const } : {}),
        ...(await filesOfRun(space, run.id)),
      })),
    );
    return read.reverse();
  }

  /**
   * Stop: a queued run never starts, a working one is asked to stop and its processes are ended
   * after a grace time. Answers at once with the run as it is then.
   */
  async stop(
    spaceRef: string | undefined,
    input: Record<string, unknown>,
    copy?: string,
  ): Promise<UiRun> {
    const runs = this.#runs();
    const { run } = input;
    if (typeof run !== "string" || !RUN_ID.test(run)) throw invalid("Expected a run ID.", "run");
    const space = this.#writable(spaceRef, copy).id ?? "";
    const after = await runs.stop(space, run);
    if (after === undefined) {
      throw new AppError({ code: "not_found", message: "No run has this ID in this space." });
    }
    return uiRun(after);
  }

  #runs(): UiRunPort {
    const runs = this.#options.runs;
    if (runs === undefined) {
      throw new AppError({
        code: "service_unavailable",
        message: "This service runs no agent in the background.",
        data: { reason: "runs_unavailable", retryable: false },
      });
    }
    return runs;
  }
}

/** A task's runs the thread shows: the newest ones. */
const RUNS_SHOWN = 10;

const RUN_ID = /^ru_[0-7][0-9a-hjkmnp-tv-z]{25}$/;

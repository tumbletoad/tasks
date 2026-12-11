// Background runs in the service: at start, the probe of this machine's process groups (on Linux
// it is also when the service moves itself into its unit's `main` cgroup), which decides only how a
// run's processes are ended: in a process group where one can be made, else as far as TTasks can
// find them. Before a space is served as this machine's, the runs a claim or a restore in place
// brought back open from a backup are ended for good (settleRestored). Then for each space open as
// this machine's a run host over its execution store, whose recovery settles the space's open runs
// before any of them is hosted again; and over all of them one supervisor, which starts queued runs within machine.toml's `[runs]` limits, holds new starts
// while an update waits, and removes old run folders.
import { dirname, join } from "node:path";
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import { AppError } from "@ttasks/contracts";
import {
  DEFAULT_RUN_PERMISSION,
  FINAL_RUN_STATES,
  isOpenRun,
  normaliseRunText,
  RUN_LIMITS,
  RUN_OPTIONS,
  RUN_PERMISSIONS,
  routineChoiceOf,
  runOptionsOf,
  type RoutineChoice,
  type NewRun,
  type RunLimits,
  type RunModel,
  type RunOptions,
  type RunPermission,
  type RunRecord,
  type RunUpload,
} from "@ttasks/contracts/runs";
import {
  decodeRun,
  isConversationId,
  newTicket,
  RunRefused,
  servesSpace,
  sessionOf,
  SpaceExecutionStore,
} from "@ttasks/launch";
import { decodeRunRow, type SpaceWriterHandle, type WorkerConnection } from "@ttasks/storage";
import {
  processGroups as platformGroups,
  FallbackProcessGroups,
  RUN_HELPER,
  UngroupedProcesses,
  RunFiles,
  RunHost,
  RunMachine,
  RUNS_FOLDER,
  Supervisor,
  TOOLS_FILE,
  type AgentCommand,
  type ProcessGroups,
  type Hold,
  type Lane,
  type Prepared,
  type ProbeResult,
  type RunHostLog,
  type RunTimes,
  type SavedAnswer,
  type StartRefusal,
  type WaitReason,
} from "@ttasks/runs";
import { DEFAULT_RUN_SETTINGS, type RunSettings } from "../config/machine-toml.ts";
import { errorCode, errorType } from "../hub/crash.ts";
import { NOT_FOR_SPACE, type Continuable } from "../launch/open.ts";
import type { Logger } from "../hub/log.ts";
import type { OpeningSpace } from "../hub/spaces.ts";
import type { ServedSpace } from "../ops/index.ts";
import {
  readRunTarget,
  readRestoredRuns,
  readRunRow,
  readRunRows,
  readTaskRef,
  type TaskFolder,
} from "../ops/read.ts";
import {
  buildRun,
  homeEvidence,
  runBriefHash,
  runFolder,
  workOn,
  type BuiltRun,
  type RunAgents,
} from "./agent.ts";
import { ADAPTER_OPTIONS, runAdapter, runsWith } from "./drivers.ts";
import { InstanceModels } from "./models.ts";
import { claimRoutines, routineRun } from "./routines.ts";
import { readRoutine } from "../ops/routines.ts";
import { copyRunFiles, runFiles, sayFiles } from "../ops/files.ts";

/** The folder in a run's folder that holds the files the person attached to its request. */
const FILES_FOLDER = "files";

/** How long Continue waits for a run it stopped to end before it gives up and opens nothing. */
const CONTINUE_STOP_MS = 120_000;

/** What a start of the service may set for runs. Tests pass their process groups or times. */
export interface RunSetup {
  /** This platform's process groups. Default: the cgroup or job process groups (`processGroups()`). */
  readonly groups?: ProcessGroups;
  /** Where no process group can be made. Default: the agent's process tree as TTasks finds it. */
  readonly ungrouped?: ProcessGroups;
  /** Windows: ttasks-run.exe. Default: the one in this version folder's `bin`. */
  readonly runHelper?: string;
  readonly times?: Partial<RunTimes>;
  /**
   * How often a round runs. Default: ROUND_MS. Null: never on its own timing, only when the caller
   * ticks it, as a test with a clock it moves does.
   */
  readonly roundMs?: number | null;
}

export interface RunServiceOptions extends RunSetup {
  /** This machine (`m_` ID). */
  readonly machine: string;
  /** The install's machine state folder: run folders go in `<state>/runs`. */
  readonly stateDir: string;
  readonly platform: NodeJS.Platform;
  readonly spaces: () => readonly ServedSpace[];
  readonly log: Logger;
  /** machine.toml's `[runs]` as it is now. Default: DEFAULT_RUN_SETTINGS. */
  readonly settings?: () => RunSettings;
  /** The agent instances machine.toml names now. Default: not checked. */
  readonly instances?: () => readonly { readonly id: string }[];
  /**
   * Whether the folder a task opens in here, as a launch decides it, is one a run can use now.
   * Default: not checked.
   */
  readonly folderUsable?: (space: string, folder: TaskFolder) => Promise<boolean>;
  /** Whether an update of this install has not finished (its journal is there). Default: no. */
  readonly updating?: () => boolean;
  /** What a run starts, built from its record. Without it only the internal call starts runs. */
  readonly agents?: RunAgents;
}

/** What a run ticket names: the run its bridge acts for, in the copy of its space it started in. */
interface RunTicket {
  readonly space: string;
  readonly copy: string | undefined;
  readonly run: string;
  readonly task: string | null;
  readonly instance: string;
}

/** A run whose ticket is held: the session its agent is, and the instance TTasks gave it. */
export interface LiveRun {
  readonly run: string;
  readonly space: string;
  /** The copy of its space it started in: its session writes there only. */
  readonly copy?: string;
  readonly task: string | null;
  readonly instance: string;
  readonly session: string;
}

/** A run as a person sees it in a list: its record and its task's reference. */
export interface ListedRun {
  readonly run: RunRecord;
  readonly task: string | null;
}

/** What `ttasks run` asks: a task, the instance to use or none, and the person's words. */
export interface RunRequest {
  /** The task's reference or ID. */
  readonly task: string;
  readonly instance?: string;
  /** The person's request, or null for "work on this task". */
  readonly request: string | null;
  /** The files the person attached to the request, already in the space's store. */
  readonly uploads?: readonly RunUpload[];
  readonly requestId: string;
  /** The model and its effort level, as the instance's program names them; without, the app's own. */
  readonly model?: string;
  readonly effort?: string;
  /** The options switched on or off; without one, the app's own default. */
  readonly options?: RunOptions;
  /** The run's access; without, full access. */
  readonly permission?: RunPermission;
}

/** The options a start switches, each on or off, from what a caller sent. */
export function askedOptions(value: unknown): RunOptions | undefined {
  if (value === undefined || value === null) return undefined;
  const options = runOptionsOf(value);
  if (options === undefined) {
    throw new AppError({
      code: "invalid_input",
      message: `Not run options: ${RUN_OPTIONS.join(" and ")}, each on (true) or off (false).`,
      data: { field: "options" },
    });
  }
  return options;
}

/** The access a start asks for, from what a caller sent. */
export function askedPermission(value: unknown): RunPermission | undefined {
  if (value === undefined || value === null) return undefined;
  if (!(RUN_PERMISSIONS as readonly unknown[]).includes(value)) {
    throw new AppError({
      code: "invalid_input",
      message: `Not an access a run can have: ${RUN_PERMISSIONS.join(", ")}.`,
      data: { field: "permission" },
    });
  }
  return value as RunPermission;
}

/**
 * An agent's routine's own agent, words and choice for its runs, by its task ID; undefined for any
 * other task.
 */
async function routineAgent(
  reader: WorkerConnection,
  task: string | null,
): Promise<{ instance: string; words: string; choice?: RoutineChoice } | undefined> {
  if (task === null) return undefined;
  const row = (await readRoutine(reader, task))?.row;
  if (typeof row?.["instance"] !== "string") return undefined;
  const choice = routineChoiceOf(row["choice"]);
  return {
    instance: row["instance"],
    words: String(row["instruction"]),
    ...(choice === undefined ? {} : { choice }),
  };
}

/**
 * Whether `asked` asks for the run `run` was queued for: its task, its words, and its agent when one
 * was named. A task asked for that cannot be read is the same only when the run's own task cannot be
 * read either (deleted since); else it is another task, refused as not found.
 */
async function sameAsked(
  reader: WorkerConnection,
  run: RunRecord,
  asked: RunRequest,
  machine: string,
): Promise<boolean> {
  const routine = await routineAgent(reader, run.task);
  const words = asked.request ?? routine?.words ?? workOn(asked.task);
  // The run's request names its files by their IDs where the person's named them by place.
  const files = await runFiles(reader, run.id);
  const request =
    run.request === null
      ? null
      : sayFiles(run.request, files, (_file, at) => `attachment:${String(at + 1)}`);
  if (request !== normaliseRunText(words)) return false;
  if (asked.instance !== undefined && run.instance !== asked.instance) return false;
  const named = (file: { sha256: string; name: string }) => `${file.sha256} ${file.name}`;
  const sent = JSON.stringify((asked.uploads ?? []).map(named));
  if (JSON.stringify(files.map(named)) !== sent) return false;
  // A routine's run took the routine's choice for each part the person did not name.
  const free = (part: unknown) => routine !== undefined && part === undefined;
  if (!free(asked.model) && run.model !== asked.model) return false;
  if (!free(asked.effort) && run.effort !== asked.effort) return false;
  if (!free(asked.permission) && run.permission !== (asked.permission ?? DEFAULT_RUN_PERMISSION)) {
    return false;
  }
  // An option the model did not offer was not stored: the stored ones are as asked.
  const stored = run.options ?? {};
  if (
    RUN_OPTIONS.some(
      (o) =>
        !free(asked.options?.[o]) && stored[o] !== undefined && stored[o] !== asked.options?.[o],
    )
  ) {
    return false;
  }
  if (run.task === asked.task) return true;
  try {
    return (await readRunTarget(reader, asked.task, machine)).id === run.task;
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "not_found") throw error;
  }
  if (run.task === null) return false;
  try {
    await readRunTarget(reader, run.task, machine);
    return false;
  } catch (error) {
    if (error instanceof AppError && error.code === "not_found") return true;
    throw error;
  }
}

/** How often spaces that opened since are recovered, and the queue looked at. */
const ROUND_MS = 30_000;

/** What a run's record cannot say, from this service: see RunService.live. */
export interface RunLive {
  /**
   * The run is open in a restored copy that is not claimed: it was when the backup was made, and
   * nothing of it runs now. Every view shows it `recorded`.
   */
  readonly recorded?: true;
  readonly waiting?: WaitReason;
  /** Wall clock milliseconds since when a running run wrote nothing. */
  readonly quietSince?: number;
  /** The answer saved so far, while a run that started has none in its record yet. */
  readonly said?: { readonly text: string; readonly final: boolean; readonly cut: boolean };
}

/**
 * What the agent said, as a person reads it: the answer its record keeps once it ended, else what it
 * said so far; whether it finished its turn with it, and whether only its start is kept.
 */
export function runAnswer(
  run: RunRecord,
  said: RunLive["said"],
): { answer: string | null; answer_final: boolean; answer_cut: boolean } {
  const result = run.result;
  return result === null
    ? {
        answer: said?.text ?? null,
        answer_final: said?.final === true,
        answer_cut: said?.cut === true,
      }
    : {
        answer: result.text,
        answer_final: result.textFinal === true,
        answer_cut: result.textCut === true,
      };
}

/** The time limits `[runs]` sets, and only those: a run without one has none. */
const timeLimits = (settings: RunSettings): Pick<RunLimits, "wallMs" | "idleMs"> => ({
  ...(settings.wallMs === undefined ? {} : { wallMs: settings.wallMs }),
  ...(settings.idleMs === undefined ? {} : { idleMs: settings.idleMs }),
});

interface Hosted {
  readonly writer: unknown;
  readonly made: Promise<{ host: RunHost; machine: RunMachine }>;
  readonly life: HostLife;
}

interface HostLife {
  /** Set once made, before its recovery: closing it also ends a recovery still under way. */
  host: RunHost | undefined;
  /** Its space's writer is gone, or the service ends: no recovery starts on it any more. */
  closed: boolean;
}

/** A run an update would cut short, as the updater shows it to the person. */
export interface RunBlocker {
  readonly space: string;
  readonly space_name: string | null;
  readonly run: string;
  /** The task's reference, such as `MIRA-12`, or null for a run whose task was redacted. */
  readonly task: string | null;
  readonly state: string;
}

/** Whether runs get a process group here, for `service status` and doctor. */
export type RunsStatus =
  | { readonly available: true }
  | { readonly available: false; readonly reason: string; readonly message: string }
  | { readonly available: null };

/**
 * ttasks-run.exe beside the launchers of the version folder this Node runs from
 * (`<version>/runtime/node.exe`, `<version>/bin/ttasks-run.exe`).
 */
const defaultRunHelper = (execPath: string = process.execPath): string =>
  join(dirname(execPath), "..", "bin", RUN_HELPER);

export class RunService {
  readonly #options: RunServiceOptions;
  readonly #groups: ProcessGroups;
  readonly #files: RunFiles;
  readonly #hosted = new Map<string, Hosted>();
  /** The spaces whose host recovered, as the supervisor works on them. */
  readonly #lanes = new Map<string, Lane>();
  /** What runs for each run the internal call queued, until it starts. */
  readonly #commands = new Map<string, (run: RunRecord) => AgentCommand | Promise<AgentCommand>>();
  /** The tickets of the runs this service started, by ticket. */
  readonly #tickets = new Map<string, RunTicket>();
  readonly #supervisor: Supervisor;
  #probe: Promise<ProbeResult> | undefined;
  #probed: ProbeResult | undefined;
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;
  #ending: () => void = () => undefined;
  /** Who hears that a person queued or stopped a run, by whichever way they asked. */
  readonly #changed = new Set<(space: string) => void>();
  readonly #modelsChanged = new Set<() => void>();
  readonly #models: InstanceModels | undefined;
  /** Resolves once the service began to close: an update's hold ends with it. */
  readonly closing: Promise<void> = new Promise((resolve) => {
    this.#ending = resolve;
  });

  constructor(options: RunServiceOptions) {
    this.#options = options;
    const grouped =
      options.groups ??
      platformGroups({
        platform: options.platform,
        runHelper: options.runHelper ?? defaultRunHelper(),
      });
    this.#groups = new FallbackProcessGroups(
      grouped,
      options.ungrouped ?? new UngroupedProcesses({ platform: options.platform }),
      async () => (await this.probe()).available,
    );
    this.#files = new RunFiles(join(options.stateDir, RUNS_FOLDER));
    this.#models =
      options.agents === undefined
        ? undefined
        : new InstanceModels({
            agents: options.agents,
            cwd: options.stateDir,
            changed: () => {
              for (const listener of this.#modelsChanged) listener();
            },
          });
    this.#supervisor = new Supervisor({
      lanes: () => [...this.#lanes.values()],
      limits: () => this.#settings().limits,
      prepare: (lane, run) => this.#prepare(lane, run),
      ...(options.updating === undefined ? {} : { updating: options.updating }),
      folders: this.#files,
      log: (event, fields) => {
        this.#options.log.log(event, fields);
      },
    });
  }

  /**
   * Probes this machine's process groups. Only a success is kept: a machine that could not group
   * runs a moment ago, a busy user manager for one, is asked again at the next call.
   */
  probe(): Promise<ProbeResult> {
    const probe = (this.#probe ??= this.#groups.probe().then(
      (result) => {
        this.#options.log.log(
          "runs.probe",
          result.available
            ? { available: true, kind: result.kind }
            : { available: false, reason: result.reason },
        );
        return result;
      },
      (error: unknown): ProbeResult => {
        this.#failed("probe", error);
        return {
          available: false,
          reason: "check_failed",
          message: `${PRODUCT_NAME} could not check whether runs can be grouped here.`,
        };
      },
    ));
    void probe.then((result) => {
      this.#probed = result;
      if (!result.available && this.#probe === probe) this.#probe = undefined;
    });
    return probe;
  }

  /** What the last probe found, without asking again: for `service status`. */
  status(): RunsStatus {
    const probed = this.#probed;
    if (probed === undefined) return { available: null };
    return probed.available
      ? { available: true }
      : { available: false, reason: probed.reason, message: probed.message };
  }

  /** Recovers every open space now and every 30 s the spaces that opened since. */
  watch(): void {
    const ms = this.#options.roundMs;
    if (this.#stopped || this.#timer !== undefined || ms === null) return;
    this.#timer = setInterval(() => {
      void this.tick();
    }, ms ?? ROUND_MS);
    this.#timer.unref();
    void this.tick();
  }

  /**
   * One round: a host, with its recovery, for every space that opened since, the end of the hosts
   * whose space closed, each tree space's agent routines asked to claim their time
   * (routines.ts), and then the supervisor's round. Each space's recovery goes on by itself,
   * so one whose store does not answer holds up no other space and no later round. Resolves once
   * this round's recoveries ended.
   */
  async tick(): Promise<void> {
    if (this.#stopped) return;
    for (const [space, hosted] of [...this.#hosted]) {
      if (!this.#serves(space, hosted.writer)) this.#drop(space, hosted);
    }
    await Promise.all(
      this.#options
        .spaces()
        .filter(isOpen)
        .map((space) => this.#space(space.id ?? "").catch(() => undefined)),
    );
    this.#claim();
    await this.#supervisor.round();
  }

  /**
   * Each open tree space's agent routines claim their time, each space by itself, as its recovery
   * goes: a claim that queued a run starts a round of its own, and one that failed waits for the next.
   */
  #claim(): void {
    const agents = this.#options.agents;
    if (agents === undefined) return;
    const open = this.#options.spaces().filter(isOpen);
    if (open.length === 0) return;
    const look = {
      agents,
      machine: this.#options.machine,
      times: () => timeLimits(this.#settings()),
      models: (instance: string) => this.models(instance),
      asking: (instance: string) => this.asking(instance),
    };
    for (const space of open) {
      void claimRoutines(space, look).then(
        (queued) => {
          if (queued && !this.#stopped) void this.#supervisor.round();
        },
        () => undefined,
      );
    }
  }

  /** Ends hosting: the process groups of live runs are killed; the next start settles their runs. */
  async close(): Promise<void> {
    this.#stopped = true;
    this.#ending();
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#timer = undefined;
    this.#supervisor.close();
    await Promise.all([...this.#hosted.values()].map((hosted) => this.#close(hosted)));
  }

  /**
   * Queues a run to start with `command`, once its limits allow. Its time limits are `[runs]`'s
   * unless it names its own.
   */
  async start(
    space: string,
    input: Omit<NewRun, "machine" | "limits"> & { readonly limits?: RunLimits },
    requestId: string,
    command: (run: RunRecord) => AgentCommand | Promise<AgentCommand>,
  ): Promise<RunRecord> {
    const hosted = await this.#space(space);
    if (hosted === undefined) throw new Error("The space is not open on this computer");
    const settings = this.#settings();
    const limits = input.limits ?? {
      ...RUN_LIMITS.task,
      ...timeLimits(settings),
    };
    // No round may take the run before its command is known.
    const hold = this.#supervisor.hold();
    try {
      const queued = await hosted.machine.queue({ ...input, limits }, requestId);
      if (queued.state === "queued") this.#commands.set(queued.id, command);
      return queued;
    } finally {
      hold.release();
    }
  }

  /**
   * `ttasks run`: queues a run of a task, to start once its limits allow, built from its record
   * then. Refused at once with the person's words when it could not start here: no such task, a
   * task that is done, no instance that runs tasks, or a folder on another machine or not found.
   * A repeat of the same request ID gives the run it queued, and starts nothing twice.
   */
  async queueTask(space: string, asked: RunRequest): Promise<RunRecord> {
    const agents = this.#options.agents;
    const served = this.#served(space);
    const hosted = await this.#space(space);
    if (agents === undefined || served?.reader === undefined || hosted === undefined) {
      throw refusal("not_served", "The space is not open on this computer.");
    }
    // A repeat is given its run as it is now, before the task is read again: a rename since, or
    // the run's end, would build another request under the same ID. Another task, agent or words
    // under that ID is no repeat, and goes on to be refused below.
    const replayed = await hosted.machine.replayed(asked.requestId);
    if (
      replayed !== undefined &&
      (await sameAsked(served.reader, replayed, asked, this.#options.machine))
    ) {
      return replayed;
    }
    let task: Awaited<ReturnType<typeof readRunTarget>>;
    try {
      task = await readRunTarget(served.reader, asked.task, this.#options.machine);
    } catch (error) {
      if (error instanceof AppError && error.code === "not_found") {
        throw refusal("task_not_found", "No task has this reference in this space.");
      }
      throw error;
    }
    if (!task.active) throw refusal("task_closed", "This task is done, or in the Trash.");
    // An agent's routine runs with its own agent, words and choice, unless the person names others.
    const routine = await routineAgent(served.reader, task.id);
    const words = asked.request ?? routine?.words ?? null;
    const named = asked.instance ?? routine?.instance;
    const runnable = agents.instances().filter(runsWith);
    const able = runnable.filter((i) => servesSpace(i, { id: space, name: served.name }));
    const instance =
      named === undefined
        ? able.length === 1
          ? able[0]
          : undefined
        : able.find((i) => i.id === named);
    if (instance === undefined && runnable.some((i) => i.id === named)) {
      throw refusal(
        "not_for_space",
        NOT_FOR_SPACE,
        "Add this space to its spaces in machine.toml, or run the task with another instance.",
      );
    }
    if (instance === undefined) {
      const ids = able.map((i) => i.id).join(", ");
      throw refusal(
        "instance",
        asked.instance !== undefined
          ? "No instance with this ID on this computer can run a task."
          : runnable.length === 0
            ? "No instance on this computer can run a task: runs use a Codex or Claude Code instance."
            : able.length === 0
              ? "No instance on this computer that can run a task is set up for this space."
              : "Several instances on this computer can run a task.",
        runnable.length === 0
          ? `Set one up with: ${CLI_NAME} setup instances`
          : able.length === 0
            ? "Add this space to an instance's spaces in machine.toml."
            : `Name one with --instance: ${ids}`,
      );
    }
    const folder = await runFolder(agents, space, task.folder);
    if (!folder.ok) {
      throw folder.reason === "other_machine"
        ? refusal(
            "other_machine",
            `This task's folder is on another computer (${folder.machine}): it runs there.`,
            undefined,
            { machine: folder.machine },
          )
        : folder.reason === "folder_missing"
          ? refusal(
              "folder_missing",
              "This task's folder is not found on this computer.",
              undefined,
              folder.folder === undefined ? {} : { folder: folder.folder },
            )
          : refusal(
              folder.reason,
              "This may not be the folder set for this task: its marker is missing or names another task.",
              "Open the task in this folder once to confirm it, then run it.",
              folder.folder === undefined ? {} : { folder: folder.folder },
            );
    }
    const adapter = runAdapter(instance);
    const cannot = RUN_OPTIONS.find(
      (o) => asked.options?.[o] !== undefined && !ADAPTER_OPTIONS[adapter].includes(o),
    );
    if (cannot !== undefined) {
      throw refusal("option", `A run of ${instance.label} cannot use ${cannot}.`);
    }
    // A routine's run starts with its choice; on another agent only its access holds, since a
    // model names one app's.
    const saved =
      routine === undefined
        ? undefined
        : instance.id === routine.instance
          ? routine.choice
          : {
              ...(routine.choice?.permission === undefined
                ? {}
                : { permission: routine.choice.permission }),
            };
    // Only a model named needs the list: reading it may start the agent's program to ask.
    const models =
      asked.model !== undefined || saved?.model !== undefined
        ? this.models(instance.id)
        : undefined;
    const wanted = routine === undefined ? asked : routineRun(saved, asked, models);
    // An option the model's known list does not offer goes, as the page drops it.
    const listed =
      wanted.model === undefined ? undefined : models?.find((m) => m.id === wanted.model);
    const options = Object.fromEntries(
      Object.entries(wanted.options ?? {}).filter(
        ([o]) => listed === undefined || Object.hasOwn(listed.options ?? {}, o),
      ),
    );
    const settings = this.#settings();
    const queued = await hosted.machine
      .queue(
        {
          task: task.id,
          instance: instance.id,
          adapter,
          place: null,
          // A task's run always holds what was asked: the person's words, else to work on the task.
          request: words ?? workOn(task.ref),
          ...(asked.uploads === undefined || asked.uploads.length === 0
            ? {}
            : { uploads: asked.uploads }),
          briefHash: runBriefHash(
            task.ref,
            task.title,
            words !== null && words.trim() !== "",
            routine !== undefined,
            (asked.uploads?.length ?? 0) > 0,
          ),
          permission: wanted.permission ?? DEFAULT_RUN_PERMISSION,
          limits: { ...RUN_LIMITS.task, ...timeLimits(settings) },
          ...(wanted.model === undefined ? {} : { model: wanted.model }),
          ...(wanted.effort === undefined ? {} : { effort: wanted.effort }),
          ...(Object.keys(options).length === 0 ? {} : { options }),
        },
        asked.requestId,
      )
      .catch((error: unknown) => {
        if (error instanceof RunRefused && error.code === "request_id_reused") {
          throw new AppError({
            code: "request_id_conflict",
            message: "This request ID was used for another run: use a new ID.",
          });
        }
        throw error;
      });
    void this.#supervisor.round();
    this.#tell(space);
    return queued;
  }

  /**
   * The models a run of the instance with this key can choose, as its program last listed them;
   * undefined while not known or when the program cannot say (InstanceModels).
   */
  models(instance: string): readonly RunModel[] | undefined {
    return this.#models?.of(instance);
  }

  /** Whether the instance's models are asked for the first time now (InstanceModels.asking). */
  asking(instance: string): boolean {
    return this.#models?.asking(instance) ?? false;
  }

  /** Asks each instance that runs whose models are due (InstanceModels.askDue). */
  askDue(): void {
    this.#models?.askDue();
  }

  /** Hears that an instance's models changed: its program listed others than before. */
  onModels(listener: () => void): () => void {
    this.#modelsChanged.add(listener);
    return () => {
      this.#modelsChanged.delete(listener);
    };
  }

  /** Hears each run a person queues or stops, from the page or `ttasks run`. */
  onChange(listener: (space: string) => void): () => void {
    this.#changed.add(listener);
    return () => {
      this.#changed.delete(listener);
    };
  }

  #tell(space: string): void {
    for (const listener of this.#changed) listener(space);
  }

  /**
   * A space's newest runs, or a task's, each with its task's reference, as the copy served now
   * recorded them: also a copy that takes no change.
   */
  async list(space: string, task?: string): Promise<ListedRun[]> {
    const served = this.#readable(space);
    if (served?.reader === undefined) {
      throw refusal("not_served", "The space is not open on this computer.");
    }
    let id: string | undefined;
    if (task !== undefined) {
      try {
        // A task in the Trash keeps its runs: one may still work, with its Stop and its answer.
        id = (await readRunTarget(served.reader, task, this.#options.machine, { trash: true })).id;
      } catch (error) {
        if (error instanceof AppError && error.code === "not_found") {
          throw refusal("task_not_found", "No task has this reference in this space.");
        }
        throw error;
      }
    }
    const rows = await readRunRows(served.reader, id);
    return rows.flatMap(({ row, ref }) => {
      try {
        return [{ run: decodeRun(decodeRunRow(row)), task: ref }];
      } catch {
        return [];
      }
    });
  }

  /** One run as a person reads it: its record and its task's reference. */
  async show(
    space: string,
    run: string,
  ): Promise<{ run: RunRecord; task: string | null } | undefined> {
    const served = this.#readable(space);
    if (served?.reader === undefined) return undefined;
    const found = await readRunRow(served.reader, run).catch(() => undefined);
    if (found === undefined) return undefined;
    let record: RunRecord;
    try {
      record = decodeRun(decodeRunRow(found.row));
    } catch {
      return undefined;
    }
    return { run: record, task: found.ref };
  }

  /**
   * The run a ticket names while it is held: from the moment the run's command is taken until the
   * host is done with the run.
   */
  liveByTicket(ticket: string): LiveRun | undefined {
    const found = this.#tickets.get(ticket);
    if (found === undefined) return undefined;
    return {
      run: found.run,
      space: found.space,
      ...(found.copy === undefined ? {} : { copy: found.copy }),
      task: found.task,
      instance: found.instance,
      session: sessionOf({ id: found.run }),
    };
  }

  /**
   * How many of each task's runs in `space` run now, by the host's own state, of those started in
   * its copy `copy`.
   */
  liveSessions(space: string, copy: string | undefined): Map<string, number> {
    const host = this.#lanes.get(space)?.host;
    const runs = new Map<string, string>();
    for (const ticket of this.#tickets.values()) {
      if (copy === undefined || ticket.space !== space || ticket.copy !== copy) continue;
      if (ticket.task !== null && host?.running(ticket.run) === true) {
        runs.set(ticket.run, ticket.task);
      }
    }
    const counts = new Map<string, number>();
    for (const task of runs.values()) counts.set(task, (counts.get(task) ?? 0) + 1);
    return counts;
  }

  /**
   * Whether `run`, of `instance`, runs in `space` now: TTasks gave that run its tools, so its own
   * calls may use that space whether or not its home was set up for it.
   */
  allows(instance: string, space: string, run: string): boolean {
    // The right ends as the run's end is recorded, before anyone can read that end.
    if (this.#lanes.get(space)?.host.running(run) !== true) return false;
    for (const ticket of this.#tickets.values()) {
      if (ticket.run === run && ticket.instance === instance && ticket.space === space) {
        return true;
      }
    }
    return false;
  }

  /**
   * The person's Stop: a queued run is cancelled at once and never starts, and one whose processes
   * were not confirmed ended (`unknown`) is ended by force.
   */
  async stop(space: string, run: string): Promise<RunRecord | undefined> {
    const { host } = await this.#required(space);
    let after = await host.stop(run);
    if (after?.state === "unknown") after = await host.forceEnd(run);
    if (after?.state === "cancelled") this.#commands.delete(run);
    void this.#supervisor.round();
    this.#tell(space);
    return after;
  }

  /** End by force, for an `unknown` run. */
  async forceEnd(space: string, run: string): Promise<RunRecord | undefined> {
    return (await this.#required(space)).host.forceEnd(run);
  }

  /** The run as the space holds it now. */
  async read(space: string, run: string): Promise<RunRecord | undefined> {
    return (await this.#required(space)).machine.read(run);
  }

  /**
   * Whether Continue can open the run's own conversation here, and its ID: its agent named it,
   * the run started on this machine in a folder it recorded, and its instance still runs the same
   * app in the same home, where that conversation is kept. Reads only: nothing is stopped.
   */
  async continuable(run: RunRecord): Promise<Continuable> {
    const conversation = run.result?.nativeId ?? run.evidence.native_id ?? null;
    if (conversation === null || !isConversationId(conversation)) {
      return { ok: false, why: "conversation" };
    }
    if (run.machine !== this.#options.machine) return { ok: false, why: "machine" };
    const folder = run.evidence.folder_id;
    if (folder === undefined) return { ok: false, why: "folder" };
    const agents = this.#options.agents;
    const instance = agents?.instances().find((i) => i.id === run.instance);
    if (
      agents === undefined ||
      instance === undefined ||
      !runsWith(instance) ||
      runAdapter(instance) !== run.adapter
    ) {
      return { ok: false, why: "instance" };
    }
    const home = await homeEvidence(instance, agents.home, agents.platform);
    if (home !== run.evidence.home) return { ok: false, why: "home" };
    return { ok: true, conversation, folder };
  }

  /**
   * The run once nothing of it runs, for Continue: one that may still work is stopped first and
   * waited for, at most `withinMs`. Undefined when the space has no such run; the run as it is
   * then when it did not end in time.
   */
  async stopped(
    space: string,
    run: string,
    withinMs = CONTINUE_STOP_MS,
  ): Promise<RunRecord | undefined> {
    const now = await this.read(space, run);
    if (now === undefined || !isOpenRun(now)) return now;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => {
        resolve("late");
      }, withinMs);
    });
    try {
      const ended = await Promise.race([
        this.stop(space, run).then(() => this.ended(space, run)),
        late,
      ]);
      return ended === "late" ? await this.read(space, run).catch(() => now) : ended;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The run once it is final: started and ended, refused, or stopped. */
  async ended(space: string, run: string): Promise<RunRecord | undefined> {
    const { host, machine } = await this.#required(space);
    return this.#supervisor.ended({ space, host, machine }, run);
  }

  /**
   * What a run's record cannot say: why a queued run waits, as the last round saw it, since when
   * a running one has written nothing, and what one that started said so far, while this service
   * hosts the runs of the copy `space` serves (#hosts). Each holds only in the state it is about:
   * a run being stopped is not quiet, a started one does not wait.
   */
  live(run: RunRecord, space: ServedSpace): RunLive {
    if (space.restored !== undefined) return isOpenRun(run) ? { recorded: true } : {};
    if (!this.#hosts(space)) return {};
    if (run.state === "queued") {
      const waiting = this.#supervisor.waitingFor(space.id ?? "", run);
      return waiting === undefined ? {} : { waiting };
    }
    if (run.result !== null || FINAL.has(run.state)) return {};
    let quietSince: number | undefined;
    if (run.state === "running") {
      for (const lane of this.#lanes.values()) quietSince ??= lane.host.quietSince(run.id);
    }
    let saved: SavedAnswer | undefined;
    try {
      saved = this.#files.readAnswer(run.id);
    } catch {
      saved = undefined;
    }
    const text = saved?.text ?? null;
    return {
      ...(quietSince === undefined ? {} : { quietSince }),
      ...(saved === undefined || text === null
        ? {}
        : { said: { text, final: saved.final, cut: saved.cut } }),
    };
  }

  /** An update's hold: no run starts until it is released. */
  hold(): Hold {
    this.#options.log.log("runs.hold", { held: true });
    const hold = this.#supervisor.hold();
    return {
      release: () => {
        hold.release();
        this.#options.log.log("runs.hold", { held: false });
      },
    };
  }

  /** The runs an update would cut short now, each with its space's name and its task's reference. */
  async blocking(): Promise<RunBlocker[]> {
    return this.#described(await this.#supervisor.blocking());
  }

  /** Stops every run an update would cut short, and returns those that did not end in time. */
  async stopAll(): Promise<RunBlocker[]> {
    return this.#described(await this.#supervisor.stopAll());
  }

  async #described(
    blockers: readonly { space: string; run: string; task: string | null; state: string }[],
  ): Promise<RunBlocker[]> {
    const spaces = this.#options.spaces();
    return Promise.all(
      blockers.map(async (b) => {
        const served = spaces.find((s) => s.id === b.space);
        let task: string | null = null;
        if (b.task !== null && served?.reader !== undefined) {
          task = (await readTaskRef(served.reader, b.task).catch(() => undefined)) ?? null;
        }
        return {
          space: b.space,
          space_name: served?.name ?? null,
          run: b.run,
          task,
          state: b.state,
        };
      }),
    );
  }

  #settings(): RunSettings {
    try {
      return this.#options.settings?.() ?? DEFAULT_RUN_SETTINGS;
    } catch {
      return DEFAULT_RUN_SETTINGS;
    }
  }

  /**
   * A queued run checked again right before it starts, and what runs for it, built from its
   * record. Its command is taken only once its `starting` commit landed, so a start that did not
   * land can be tried again; its ticket names it to the bridge from then until it ends.
   */
  async #prepare(lane: Lane, run: RunRecord): Promise<Prepared> {
    // The copy whose writer hosts the lane: a run never starts from another copy's task.
    const served = this.#served(lane.space);
    const hosted = this.#hosted.get(lane.space);
    if (
      served === undefined ||
      hosted?.life.host !== lane.host ||
      hosted.writer !== served.writer
    ) {
      throw new Error("The space is not open on this computer");
    }
    const given = this.#commands.get(run.id);
    const agents = this.#options.agents;
    if (given === undefined && agents !== undefined) {
      const ticket = newTicket();
      let built: BuiltRun | StartRefusal;
      try {
        const folder = this.#files.folder(run.id);
        built = await buildRun(
          agents,
          served,
          run,
          this.#options.machine,
          ticket,
          join(folder, TOOLS_FILE),
          join(folder, FILES_FOLDER),
        );
      } catch (error) {
        if (error instanceof AppError && error.code === "not_found")
          return { refused: "task_closed" };
        throw error;
      }
      if (typeof built === "string") return { refused: built };
      const { command, toolsFile, files } = built;
      const space = served.folder;
      return {
        command: () => {
          // The run's folder is there now: its tools file and the files the person attached go in
          // before its program starts, and its brief says which of them are there.
          if (toolsFile !== undefined) this.#files.writePrivate(run.id, TOOLS_FILE, toolsFile);
          const copied = space === undefined ? [] : copyRunFiles(space, files);
          this.#tickets.set(ticket, {
            space: lane.space,
            copy: served.copy,
            run: run.id,
            task: run.task,
            instance: run.instance,
          });
          const forget = (): void => {
            this.#tickets.delete(ticket);
          };
          void lane.host.hosting(run.id).then(forget, forget);
          return command(copied);
        },
      };
    }
    const refused = await this.#check(served, run);
    if (refused !== undefined || given === undefined) {
      this.#commands.delete(run.id);
      return { refused: refused ?? "spawn_failed" };
    }
    return {
      command: (started) => {
        this.#commands.delete(run.id);
        return given(started);
      },
    };
  }

  #served(space: string): ServedSpace | undefined {
    return this.#options.spaces().find((s) => s.id === space && isOpen(s));
  }

  /** The copy that serves `space` now, open or read-only: what its run history is read from. */
  #readable(space: string): ServedSpace | undefined {
    return this.#options
      .spaces()
      .find((s) => s.id === space && s.reader !== undefined && s.state !== "closed");
  }

  /**
   * Whether this service hosts the runs of the copy `space` now: its writer's run host has
   * recovered. Only then does what the machine knows of a run (why it waits, what it said so far)
   * belong to that copy's runs: a restored copy, or a claimed one before its recovery, shows them
   * as they were recorded.
   */
  #hosts(space: ServedSpace): boolean {
    const id = space.id;
    if (id === undefined || space.writer === undefined) return false;
    const hosted = this.#hosted.get(id);
    return hosted?.writer === space.writer && this.#lanes.get(id)?.host === hosted.life.host;
  }

  /** What a queued run needs, read now: its task open, its instance and its folder still there. */
  async #check(served: ServedSpace, run: RunRecord): Promise<StartRefusal | undefined> {
    if (run.task !== null && served.reader !== undefined) {
      let task: Awaited<ReturnType<typeof readRunTarget>>;
      try {
        task = await readRunTarget(served.reader, run.task, this.#options.machine);
      } catch (error) {
        if (error instanceof AppError && error.code === "not_found") return "task_closed";
        throw error;
      }
      if (!task.active) return "task_closed";
      const usable = this.#options.folderUsable;
      if (usable !== undefined && !(await usable(served.id ?? "", task.folder))) {
        return "folder_gone";
      }
    }
    const instances = this.#options.instances?.();
    if (instances !== undefined && !instances.some((i) => i.id === run.instance)) {
      return "instance_gone";
    }
    return undefined;
  }

  async #required(space: string): Promise<{ host: RunHost; machine: RunMachine }> {
    const hosted = await this.#space(space);
    if (hosted === undefined) throw new Error("The space is not open on this computer");
    return hosted;
  }

  /** The space's run host, made once per writer with that writer's recovery. */
  async #space(space: string): Promise<{ host: RunHost; machine: RunMachine } | undefined> {
    if (this.#stopped) return undefined;
    const served = this.#options.spaces().find((s) => s.id === space && isOpen(s));
    const writer = served?.writer;
    if (served === undefined || writer === undefined) return undefined;
    const known = this.#hosted.get(space);
    if (known?.writer === writer) return known.made;
    if (known !== undefined) this.#drop(space, known);
    const life: HostLife = { host: undefined, closed: false };
    const made = this.#make(space, served, life);
    this.#hosted.set(space, { writer, made, life });
    made.catch(() => {
      if (this.#hosted.get(space)?.made === made) this.#hosted.delete(space);
    });
    return made;
  }

  /** A host over the space's store; it is handed out, and supervised, once its recovery ended. */
  async #make(
    space: string,
    served: ServedSpace,
    life: HostLife,
  ): Promise<{ host: RunHost; machine: RunMachine }> {
    const writer = served.writer;
    if (writer === undefined) throw new Error("The space has no writer");
    const id = this.#options.machine;
    const machine = new RunMachine({ store: await this.#store(space, writer), machine: id });
    const log: RunHostLog = (event, fields) => {
      this.#options.log.log(event, fields);
    };
    const host = new RunHost({
      machine,
      groups: this.#groups,
      files: this.#files,
      log,
      ...(this.#options.times === undefined ? {} : { times: this.#options.times }),
    });
    life.host = host;
    // Recovery waits for the probe: on Linux the service must sit in its own cgroup first.
    await this.probe();
    const closed = (): boolean => life.closed;
    if (closed()) throw new Error("The space's host was closed");
    await host.recover();
    if (closed()) throw new Error("The space's host was closed");
    this.#lanes.set(space, { space, machine, host });
    return { host, machine };
  }

  /**
   * Ends every run the space holds open from before its last claim or restore in place, which a
   * backup brought back, before the space is served: whichever machine made it, none starts or goes
   * on. A queued one fails `restored`, as does one that ran (`cancelled` after an accepted Stop).
   * No process is asked about: one this machine still ran for that record belonged to the copy it
   * was started in, whose host ends it when that copy is no longer served.
   */
  async settleRestored(space: OpeningSpace): Promise<void> {
    const restored = await readRestoredRuns(space.reader);
    if (restored.size === 0) return;
    const machine = new RunMachine({
      store: await this.#store(space.id, space.writer),
      machine: this.#options.machine,
    });
    for (const id of restored) {
      const after = await machine.settle(id, { kind: "restored" });
      if (after !== undefined && isOpenRun(after)) throw new Error("A restored run did not end");
    }
  }

  /** The space's execution store over `writer`, writing as the space's human, in runs' scope. */
  async #store(space: string, writer: SpaceWriterHandle): Promise<SpaceExecutionStore> {
    const id = this.#options.machine;
    return new SpaceExecutionStore({
      writer,
      spaceId: space,
      credential: {
        scope_id: `runs:${id}`,
        principal_id: await writer.actor("human", "user"),
        actor_kind: "human",
        machine_id: id,
        origin: "ui",
      },
    });
  }

  #serves(space: string, writer: unknown): boolean {
    return this.#options.spaces().some((s) => s.id === space && isOpen(s) && s.writer === writer);
  }

  /**
   * Ends the host of a space whose writer is gone: its runs can no longer be recorded, so their
   * process groups are killed, and the space's next open settles them.
   */
  #drop(space: string, hosted: Hosted): void {
    if (this.#hosted.get(space) === hosted) this.#hosted.delete(space);
    if (this.#lanes.get(space)?.host === hosted.life.host) this.#lanes.delete(space);
    void this.#close(hosted);
  }

  async #close(hosted: Hosted): Promise<void> {
    hosted.life.closed = true;
    await hosted.life.host?.close();
  }

  #failed(stage: "probe", error: unknown): void {
    const code = errorCode(error);
    this.#options.log.log("run.failed", {
      stage,
      type: errorType(error),
      ...(code === undefined ? {} : { code }),
    });
  }
}

/** A refusal of `ttasks run`, in the person's words, with what the page needs to say it too. */
const refusal = (
  reason: string,
  message: string,
  hint?: string,
  facts: Readonly<Record<string, string>> = {},
): AppError =>
  new AppError({
    code: reason === "task_not_found" ? "not_found" : "invalid_input",
    message,
    ...(hint === undefined ? {} : { hint }),
    data: { ...facts, reason },
  });

const FINAL: ReadonlySet<string> = new Set(FINAL_RUN_STATES);

const isOpen = (space: ServedSpace): boolean =>
  space.state === "open" && space.writer !== undefined && space.id !== undefined;

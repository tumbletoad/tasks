// Launching in the service: one LaunchMachine per space open as this
// machine's, on the space database's execution store, and the shim host over this install's launch
// folders. It answers the shim's rpc methods, recovers each space's open launches when the space
// opens, and every 30 s sweeps them and checks the attached shims by PID and start time.
//
// What it gives the steps after it: `open` (a click, with the terminal's spawn plan), `dispatch`
// (the person confirmed), `read`, and the terminal's start as one seam (`TerminalStart`): the
// terminal adapters replace the tests' direct start of `ttasks shim <ticket>`.
//
// Each connection that claimed or attached holds its attachment (a WeakMap on the connection the
// library hands every handler), so a report is accepted only on the connection that presented the
// ticket or the credential, and never names its launch itself.
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { basename, isAbsolute, join, win32 } from "node:path";
import { PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import type { JsonObject } from "@ttasks/bridge/protocol";
import { AppError } from "@ttasks/contracts";
import { isOpenRun, type RunRecord } from "@ttasks/contracts/runs";
import {
  isOpening,
  isOpenLaunch,
  sessionRecord,
  type Evidence,
  type Route,
} from "@ttasks/contracts/launches";
import {
  agentSetup,
  appName,
  instanceNames,
  checkPlan,
  CLAIM_WINDOW_MS,
  PREPARED_TTL_MS,
  cliArgv,
  codexToolEnv,
  DEFAULT_TERMINAL,
  DESKTOP_READ_MS,
  desktopReader,
  ExecutionRefused,
  expandUrl,
  fileProbe,
  findOnPosixPath,
  folderKeyOf,
  FolderRecords,
  identityKey,
  START_FILE,
  isBuiltInTarget,
  isUncPath,
  customReady,
  LaunchMachine,
  MATCH_POLL_MS,
  MATCH_WINDOW_MS,
  needsDefault,
  openFolder,
  openUrl,
  osProbe,
  osSpawner,
  osTerminalHost,
  powershellPath,
  presetSession,
  readDelegation,
  readDesktopTexts,
  readProgramFacts,
  ReferenceMatch,
  REFUSED,
  regPath,
  renderBrief,
  renderContextPack,
  resolveLaunchFolder,
  resumeArgv,
  routeOf,
  servesSpace,
  sanitiseComposer,
  instanceHome,
  instanceVersion,
  inTestedRange,
  sanitiseTitle,
  SHIM_METHODS,
  ShimHost,
  SpaceExecutionStore,
  TerminalLauncher,
  terminalEnvironment,
  UserEnvironment,
  sessionOf,
  type Brief,
  type BriefComposer,
  type BriefFolder,
  type Instance,
  type AgentBase,
  type EnvironmentSource,
  type Spawner,
  type TerminalHost,
  type TerminalSettings,
  type TicketControl,
  type WindowsDelegation,
  type Attachment,
  type FolderResolution,
  type PlanFolder,
  type ClaimReply,
  type ClickGiven,
  type DispatchOutcome,
  type HostRefusal,
  type LaunchIntent,
  type NewIntent,
  type Observation,
  type OpenerOptions,
  type OpenResult,
  type ProcessProbe,
  type RecordStore,
  type ReportMethod,
  type SpawnPlan,
  type T3Activity,
  type T3Route,
  type T3Unavailable,
  type TargetId,
} from "@ttasks/launch";
import { errorCode, errorType } from "../hub/crash.ts";
import type { Logger } from "../hub/log.ts";
import type { OpeningSpace } from "../hub/spaces.ts";
import type { ConnectionInfo, RpcContext, RpcHandlers } from "../local/index.ts";
import type { SpaceWriterHandle } from "@ttasks/storage";
import {
  readT3Launch,
  readT3Threads,
  type ServedSpace,
  type T3ThreadRow,
  type ThreadLaunch,
} from "../ops/index.ts";
import { copyOf } from "../ops/copies.ts";
import { bounded, openPath } from "../ops/folders.ts";
import type { FolderMarkers } from "../ops/marker.ts";
import { readRestoredLaunches, type TaskFolder } from "../ops/read.ts";
import { runsWith } from "../runs/drivers.ts";
import { agentHomeOf, homeDigest, physicalHome } from "../setup/agents.ts";
import {
  briefNames,
  chooseRoute,
  leftOutEvidence,
  codexEntryOf,
  codexHomeOf,
  COPY,
  COPY_INSTANCE,
  LaunchFolderUnavailable,
  LaunchFolderUnmarked,
  LaunchUnavailable,
  LaunchWriterGone,
  type Choice,
  type Continuable,
  type OpenTaskRequest,
  type OpenTaskResult,
} from "./open.ts";

/**
 * An agent app that is busy with a task on this machine: an Open of it is on its way, or a session
 * of it runs. The page holds Open while one is opening and offers another while one runs.
 */
export interface BusyLaunch {
  readonly task: string;
  readonly instance: string;
  readonly state: "opening" | "running";
}

export interface LaunchInstance {
  /** The instance's key in machine.toml's `[[instance]]`. */
  readonly key: string;
  /** The app's name: "Codex". */
  readonly app: string;
  /** Its name as every place shows it (instanceNames): "Codex", or "Codex · work" beside another. */
  readonly label: string;
  /** Its app's target: "codex-cli". */
  readonly target: TargetId;
  /** How Open opens it here; absent when it cannot, and it only runs in the background. */
  readonly route?: Route;
}

/**
 * The folder a background run of a task works in here, or why it has none: not found, or a
 * marker that says it may be another folder. `folder` is the folder as the space stores it.
 */
export type RunFolderFound =
  | {
      readonly path: string;
      /** The folder's identity (`identityKey`), which the run records in place of its path. */
      readonly identity: string;
    }
  | {
      readonly refused: "folder_missing" | "marker_missing" | "marker_other";
      readonly folder?: string;
    };

/** Open's terminal as Settings shows it (LaunchService.terminalView): fixed words only. */
export interface TerminalView {
  /** machine.toml's `[terminal] app`: `auto` follows the operating system's default. */
  readonly chosen: TerminalSettings["app"];
  /** The terminal a launch now opens first, why, and whether its program is there. */
  readonly used: {
    readonly app: string;
    readonly source: string;
    readonly found: boolean;
  } | null;
  readonly unsupported: string | null;
  readonly unread: "windows" | "desktop" | null;
  /** The terminals found here, which a person can choose. */
  readonly installed: readonly string[];
}

/** A reference of a launch reference's length, for deciding a brief's budget before the click. */
const REFERENCE_LENGTH_STAND_IN = "L00000";

/** Shims are checked by PID and start time every 30 s; the sweep runs with it. */
const CHECK_MS = 30_000;

/**
 * At most this many via_login_shell bases are kept for their claims at once; a launch past it has
 * its claim take the snapshot itself.
 */
const FRESH_MAX = 32;

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Starts the terminal that runs `ttasks shim <ticket>` for a terminal launch, after Dispatching is
 * durable, the folder resolved, the environment's snapshot brought up to date and the ticket
 * issued. The default is the terminal adapters (`TerminalLauncher`); tests of the shim pass
 * a direct start. The terminal starts with `folder` as its working directory, and the shim enters
 * that real path itself before its check. Its answer is the adapter's acceptance
 * rule; `tickets` lets it revoke a ticket a failed direct terminal carried and give the
 * next terminal a new one.
 */
export type TerminalStart = (start: {
  readonly intent: LaunchIntent;
  readonly ticket: string;
  readonly plan: SpawnPlan;
  readonly folder: string;
  readonly tickets: TicketControl;
}) => Promise<DispatchOutcome>;

/** The seams of the terminal adapters, for tests: the spawner records argv and starts fakes. */
export interface TerminalSeams {
  readonly spawn?: Spawner;
  /** `systemd-run`, absolute, or undefined for none. Default: found on the service's PATH. */
  readonly systemdRun?: string | undefined;
  readonly trueProgram?: string;
  /** Detection's view of the machine. Default: the OS's. */
  readonly host?: (
    session: Readonly<Record<string, string>>,
    path: readonly string[],
  ) => TerminalHost;
  /** Windows: reads the "Default terminal application" setting. Default: reg.exe. */
  readonly delegation?: () => Promise<WindowsDelegation | undefined>;
  readonly watchMs?: number;
  /** How long the OS opener may take before its answer counts as unknown. Default: OPENER_MS. */
  readonly openerMs?: number;
}

export { LaunchFolderUnavailable };

/** What a start of the service may set for launching. Tests set the clocks and the probe. */
export interface LaunchOptions {
  /** Wall clock milliseconds. Default: Date.now. */
  readonly now?: () => number;
  /** A monotonic clock (LaunchMachine). Default: performance.now. */
  readonly elapsed?: () => number;
  readonly probe?: ProcessProbe;
  /** Replaces the terminal adapters entirely (the shim's own tests start the shim directly). */
  readonly terminal?: TerminalStart;
  /** The terminal adapters' seams. */
  readonly terminals?: TerminalSeams;
  /**
   * The product's command the terminal runs before `shim <ticket>`, absolute program first.
   * Default: the install's stable launcher, else `node <entry>` for a service run from source.
   */
  readonly shimCommand?: readonly string[];
  /**
   * How often the sweep and the PID check run. Default: CHECK_MS. Null: never on their own timing,
   * only when the caller ticks them, as a test with a clock it moves does.
   */
  readonly checkMs?: number | null;
  /**
   * A fixed base for the agent's environment, taken through the allow-list as the service's own
   * would be. Tests only; `environment` wins when both are given.
   */
  readonly baseEnv?: () => Env;
  /** Where the agent's environment comes from. Default: this machine's account. */
  readonly environment?: EnvironmentSource;
  /** The machine state. Default: the install's launch folders. */
  readonly records?: RecordStore;
  /**
   * Blocks between the tries of a launch file held for a moment as the launch folders are read
   * (`HELD_FILE_WAITS_MS`). Default: a real wait.
   */
  readonly recordsWait?: (ms: number) => void;
  /** Shows a resolved folder in the file manager. Default: the OS's (openFolder). */
  readonly showFolder?: (folder: string) => Promise<OpenResult>;
  /** Opens a link of an app such as T3 Code's: true when it opened. Default: the OS's opener. */
  readonly openLink?: (url: string) => Promise<boolean>;
}

export interface LaunchServiceOptions extends LaunchOptions {
  /** This machine (`m_` ID). */
  readonly machine: string;
  /** The install's launch folders. */
  readonly root: string;
  /** The install's machine state folder, which holds the spaces' work folders. */
  readonly stateDir: string;
  readonly platform: NodeJS.Platform;
  readonly env: Env;
  readonly spaces: () => readonly ServedSpace[];
  readonly log: Logger;
  /** machine.toml's `[terminal]`. Default: DEFAULT_TERMINAL. */
  readonly terminalSettings?: TerminalSettings;
  /** The install ID: scope unit names carry it. */
  readonly install?: string;
  /**
   * The install's command folder (the layout's `bin`: `~/.local/bin`, or `<root>/bin` of
   * a TTASKS_HOME install): its stable launcher is the shim's program.
   */
  readonly commandFolder?: string;
  /** The account's home folder. */
  readonly home?: string;
  /**
   * machine.toml's `[[instance]]`: what Open can open a task in. Default: none. A function
   * is asked at each use, so instances `ttasks setup instances` writes are used at once.
   */
  readonly instances?: readonly Instance[] | (() => readonly Instance[]);
  /** The markers in projects' and tasks' folders (marker.ts). None: a launch checks no marker. */
  readonly markers?: FolderMarkers;
  /**
   * The space an agent app's own connection works in: the machine's default, else the only space.
   * A link route's agent has only that one. None: no link route opens.
   */
  readonly defaultSpace?: () => string | undefined;
  /** The background runs a Continue opens again (runs/service.ts). None: no run continues. */
  readonly runs?: ContinueRuns;
  /** T3 Code's paired route. None: a T3 instance opens nothing. */
  readonly t3?: T3Route;
}

/** How long an idle T3 thread T3 has not changed still shows on the Agents page. */
const T3_HELD_MS = 24 * 60 * 60_000;

/**
 * A task's T3 thread for the Agents page, as T3 tells what its agent does: the monitor's
 * AgentsThread, which this module may not import (monitor data stays with the page).
 */
export interface T3Agent {
  readonly task: {
    readonly space: string;
    readonly spaceName: string;
    readonly kind: "task" | "project" | "space";
    readonly id: string;
    readonly ref: string;
    readonly started: "t3";
    readonly of: string;
  };
  readonly activity: "working" | "waiting" | "idle";
}

/** At most this many T3 briefs whose thread did not come up are kept for a second try. */
const UNSENT_MAX = 64;

/** A space's launching on one writer: its machine and store, and the copy that writer serves. */
interface Launching {
  readonly machine: LaunchMachine;
  readonly store: SpaceExecutionStore;
  readonly copy: string | undefined;
}

interface Hosted {
  readonly writer: unknown;
  readonly made: Promise<Launching>;
}

/** The one answer every refused shim call gets: no reason a guesser could learn from. */
const refusal = (): AppError =>
  new AppError({
    code: "forbidden",
    message: `This launch expired. Press Open again in ${PRODUCT_NAME}.`,
    data: { reason: REFUSED },
  });

/**
 * What the service could not decide or record yet rather than refused: the space is still
 * opening, the OS did not answer about the process, or the store did not take a report now. Each
 * comes only after the ticket or the credential and the process it names matched, and none spends
 * the ticket, so the shim tries again; only `refusal` ends a launch for it.
 */
const NOT_YET: ReadonlySet<HostRefusal> = new Set<HostRefusal>(["space", "check_failed", "store"]);

const answer = (reason: HostRefusal): AppError =>
  NOT_YET.has(reason)
    ? new AppError({
        code: "service_unavailable",
        message: `${PRODUCT_NAME} cannot take this launch call yet.`,
        data: { reason: "not_ready", retryable: true },
      })
    : refusal();

/** A best-effort app's folder check, as `launch.folder_check` logs it. */
type FolderCheck = "same" | "other" | "unknown";

export class LaunchService {
  readonly host: ShimHost;
  /** Where the agent's environment comes from. */
  readonly environment: EnvironmentSource;
  /** The terminal adapters. */
  readonly terminals: TerminalLauncher;
  readonly #options: LaunchServiceOptions;
  readonly #hosted = new Map<string, Hosted>();
  readonly #attachments = new WeakMap<ConnectionInfo, Attachment>();
  #timer: NodeJS.Timeout | undefined;
  #ticking: Promise<void> | undefined;
  #stopped = false;
  /** The person's environment as the last base read it: terminal detection searches its PATH. */
  #personEnv: Env = {};
  /**
   * `via_login_shell` launches: the base their dispatch step took in the task's folder, for their
   * claims (a claim normally never waits for a shell). Kept for the claim window, after which no
   * claim is taken; a live one is never dropped for room (#baseFor recovers one that is missing).
   */
  readonly #fresh = new Map<
    string,
    { readonly base: AgentBase | undefined; readonly at: number }
  >();
  /**
   * A link launch's brief and folder, from its click to its dispatch step, which builds the URL
   * with the folder resolved right then. In memory only: a click is dispatched in the same call,
   * and an intent whose service restarted before it was dispatched expires.
   */
  readonly #links = new Map<
    string,
    {
      readonly space: string;
      readonly brief: string;
      readonly folder: PlanFolder | null;
      readonly at: number;
      /** The instance's link template. */
      readonly url: string;
      /** A best-effort app's link: the folder's identity is recorded for the binding's check. */
      readonly confirmFolder: boolean;
    }
  >();
  /**
   * Codex launches' reference match: what their home's session folders held at
   * dispatch, so only newer files are read; the watch runs from the agent's start.
   */
  readonly #matches = new Map<
    string,
    {
      readonly space: string;
      /** The copy the launch's click was made in: its evidence goes there only. */
      readonly copy: string | undefined;
      readonly match: ReferenceMatch;
      readonly at: number;
    }
  >();
  readonly #timers = new Set<NodeJS.Timeout>();
  /** The versions instances' programs reported (#versionOf), by program file as it was then. */
  readonly #versions = new Map<string, string>();
  readonly #listeners = new Set<(space: string) => void>();
  /** `launch.open` calls under way, by space and request ID: the last of each queue. */
  readonly #opening = new Map<string, Promise<OpenTaskResult>>();
  /**
   * The brief of a T3 launch whose thread link did not open, by launch: Open in T3 delivers it
   * then. In memory only; after a restart the thread opens without it.
   */
  readonly #unsent = new Map<string, string>();

  constructor(options: LaunchServiceOptions) {
    this.#options = options;
    this.environment = options.environment ?? defaultEnvironment(options);
    this.host = new ShimHost({
      records:
        options.records ??
        new FolderRecords(options.root, {
          ...(options.recordsWait === undefined ? {} : { wait: options.recordsWait }),
          unreadable: (launch, code) => {
            options.log.log("launch.file_unreadable", { launch, code });
          },
        }),
      probe: options.probe ?? osProbe,
      platform: options.platform,
      machine: (space, copy) => this.#machineOf(space, copy),
      environment: (launch) => this.#baseFor(launch),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    const seams = options.terminals ?? {};
    const servicePath = pathEntries(options.env, options.platform);
    const systemdRun =
      "systemdRun" in seams
        ? seams.systemdRun
        : options.platform === "linux"
          ? findOnPosixPath("systemd-run", options.env["PATH"])
          : undefined;
    const home = options.home ?? "";
    const delegation =
      seams.delegation ??
      (() =>
        readDelegation({
          reg: regPath(options.env),
          env: helperEnv(options.env),
        }));
    const readDesktop = desktopReader();
    const probe = fileProbe(options.platform);
    this.terminals = new TerminalLauncher({
      platform: options.platform,
      settings: options.terminalSettings ?? DEFAULT_TERMINAL,
      install: options.install ?? "",
      shimCommand: options.shimCommand ?? defaultShimCommand(options),
      host: async (session, offered) => {
        // The person's PATH first, where `~/.local/bin` and the like are, then the service's.
        const person = pathEntries(this.#personEnv, options.platform);
        const path = [...person, ...servicePath.filter((p) => !person.includes(p))];
        if (seams.host !== undefined) return seams.host(session, path);
        // The session's variables first: a service started at boot may lack the desktop's.
        const variable = (name: string): string | undefined => session[name] ?? options.env[name];
        const input = {
          platform: options.platform,
          path,
          terminalVar: session["TERMINAL"],
          xdg: {
            configHome: variable("XDG_CONFIG_HOME"),
            configDirs: variable("XDG_CONFIG_DIRS"),
            dataHome: variable("XDG_DATA_HOME"),
            dataDirs: variable("XDG_DATA_DIRS"),
            currentDesktop: variable("XDG_CURRENT_DESKTOP"),
          },
          home,
          windowsApps: windowsAppsOf(options.env),
        };
        const known =
          options.platform === "win32"
            ? {
                ...input,
                powershell: powershellPath(options.env),
                // Read at each launch that needs it: the person may change it at any time.
                delegation: needsDefault(this.terminals.settings)
                  ? await delegation().catch(() => undefined)
                  : undefined,
              }
            : {
                ...input,
                desktop: await readDesktopTexts(
                  this.terminals.settings,
                  osTerminalHost(input),
                  readDesktop,
                  DESKTOP_READ_MS,
                ),
              };
        const programs = await readProgramFacts(
          this.terminals.settings,
          osTerminalHost(known),
          probe,
          { offered },
        );
        return osTerminalHost({ ...known, programs });
      },
      ...(seams.host === undefined ? { executable: (path: string) => probe.executable(path) } : {}),
      systemdRun,
      startFile: (launch) => join(options.root, launch, START_FILE),
      ...(seams.trueProgram === undefined
        ? options.platform === "linux"
          ? { trueProgram: findOnPosixPath("true", options.env["PATH"]) ?? "/bin/true" }
          : {}
        : { trueProgram: seams.trueProgram }),
      ...(seams.spawn === undefined ? {} : { spawn: seams.spawn }),
      ...(seams.watchMs === undefined ? {} : { watchMs: seams.watchMs }),
    });
  }

  /** Starts the periodic sweep and PID check, with one round at once. */
  start(): void {
    const ms = this.#options.checkMs;
    if (this.#stopped || this.#timer !== undefined || ms === null) return;
    this.#timer = setInterval(() => {
      void this.tick();
    }, ms ?? CHECK_MS);
    this.#timer.unref();
    void this.tick();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#timer = undefined;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
  }

  /** Calls `listener` with a space whose launch records this service changed (the page's feed). */
  onChange(listener: (space: string) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #changed(space: string): void {
    for (const listener of this.#listeners) {
      try {
        listener(space);
      } catch {
        // A listener's failure is its own.
      }
    }
  }

  /**
   * `doctor/launch`: whether terminals start in scopes, asked through the
   * very probe and environment a terminal launch uses (Linux only, else null), and how the agent's
   * environment stands (null for a source doctor does not check): with `take` (`doctor --live`)
   * the login shell's snapshot is taken now. The facts are words and times only; `env` is the
   * person's environment as a launch now would start from it, for the report's other rows: on
   * Windows the one the check read, so the registry is read once.
   */
  async doctor(take: boolean): Promise<{ readonly facts: JsonObject; readonly env: Env }> {
    const { platform } = this.#options;
    let scopes: boolean | null = null;
    const session = await this.environment.session().catch(() => ({}));
    if (platform === "linux") {
      scopes = await this.terminals.scopes(
        terminalEnvironment(this.#options.env, session, platform),
      );
    }
    const terminal = this.terminals.ready() ? await this.#terminalFacts(session) : null;
    const checked = await this.environment.check?.(take).catch(() => undefined);
    const time = (at: number | undefined) => (at === undefined ? null : new Date(at).toISOString());
    const environment: JsonObject | null =
      checked === undefined
        ? null
        : checked.kind === "registry"
          ? { kind: "registry", read: checked.read }
          : {
              kind: "snapshot",
              outcome: checked.outcome ?? null,
              attempted_at: time(checked.attemptedAt),
              taken_at: time(checked.takenAt),
            };
    const base =
      checked?.kind === "registry"
        ? checked.base
        : await this.environment.base().catch(() => undefined);
    return { facts: { scopes, environment, terminal }, env: base?.env ?? this.#options.env };
  }

  /**
   * The terminal a launch now would try first: its adapter, why, whether its program
   * was found, a default the person set that TTasks cannot open, and whether the operating
   * system's setting could not be read. Words only, never a path.
   */
  async #terminalFacts(session: Readonly<Record<string, string>>): Promise<JsonObject | null> {
    const choice = await this.terminals.choose(session).catch(() => undefined);
    if (choice === undefined) return null;
    const first = choice.chain[0];
    return {
      app: first?.app ?? null,
      source: first?.source ?? null,
      found: first?.program !== undefined,
      unsupported: choice.unsupported ?? null,
      unread: choice.unread ?? null,
    };
  }

  /**
   * What Settings shows of Open's terminal: what machine.toml chooses (`auto` for the system's
   * default), the terminal a launch now opens first and why, and the terminals a person can choose
   * here. Null where this service opens no terminal. Words only, never a path.
   */
  async terminalView(): Promise<TerminalView | null> {
    if (!this.terminals.ready()) return null;
    const session = await this.environment.session().catch(() => ({}));
    const found = await this.terminals.options(session).catch(() => undefined);
    if (found === undefined) return null;
    const settings = this.terminals.settings;
    const first = found.choice.chain[0];
    return {
      chosen: settings.app,
      used:
        first === undefined
          ? null
          : {
              app: first.app,
              source: first.source,
              found: first.app === "custom" ? customReady(settings) : first.program !== undefined,
            },
      unsupported: found.choice.unsupported ?? null,
      unread: found.choice.unread ?? null,
      installed: found.installed,
    };
  }

  /** The instances now: machine.toml's as this start read them, or as setup last wrote them. */
  #instances(): readonly Instance[] {
    const given = this.#options.instances;
    return typeof given === "function" ? given() : (given ?? []);
  }

  /** Whether a terminal route can start here: a product command, or a test's terminal. */
  #terminalReady(): boolean {
    return this.#options.terminal !== undefined || this.terminals.ready();
  }

  /**
   * The instances that can do something for a task of `space` on this machine (the tiles), in
   * machine.toml's order: the ones for the space (servesSpace) that Open has a route for here now
   * (chooseRoute), or that can run in the background. Copy is not an instance.
   */
  instances(space: string): LaunchInstance[] {
    const shown: { instance: Instance; route: Route | undefined }[] = [];
    for (const instance of this.#instances()) {
      if (!instance.enabled || !servesSpace(instance, this.#spaceOf(space))) continue;
      let route: Route | undefined;
      try {
        route = this.#route(instance, space).route;
      } catch {
        route = undefined;
      }
      if (route === undefined && !runsWith(instance)) continue;
      shown.push({ instance, route });
    }
    // Named among every instance set up here, as Settings names it, whichever space it serves.
    const named = this.#instances()
      .filter((instance) => instance.enabled)
      .map((instance) => ({ ...instance, app: appName(instance) }));
    const names = instanceNames(named);
    const nameOf = (id: string) => names[named.findIndex((n) => n.id === id)];
    return shown.map(({ instance, route }) => ({
      key: instance.id,
      app: appName(instance),
      label: nameOf(instance.id) ?? instance.label,
      target: instance.target,
      ...(route === undefined ? {} : { route }),
    }));
  }

  /**
   * A click on Open or Copy (`launch.open`): the route its instance takes
   * now, the brief for that route, the Prepared intent, then the route's one external call. A
   * repeated request returns the same intent and starts nothing.
   *
   * Throws LaunchUnavailable when no route of the instance can open the task here, and
   * LaunchFolderUnavailable when the task's folder does not resolve: no intent is
   * made either way. Copy is always available.
   *
   * Calls with the same request ID in a space run one after the other: a retry that arrives while
   * its first call is still under way waits for it and then replays its intent, so it is never
   * built again from a task that changed in between.
   */
  openTask(request: OpenTaskRequest): Promise<OpenTaskResult> {
    const key = `${request.space}\n${request.requestId}`;
    const before = this.#opening.get(key) ?? Promise.resolve();
    const run = before.then(
      () => this.#openTask(request),
      () => this.#openTask(request),
    );
    this.#opening.set(key, run);
    const done = (): void => {
      if (this.#opening.get(key) === run) this.#opening.delete(key);
    };
    void run.then(done, done);
    return run;
  }

  async #openTask(clicked: OpenTaskRequest): Promise<OpenTaskResult> {
    const { space, task, requestId } = clicked;
    // The writer the call checked, also after its turn in the queue: another one serving the space
    // now holds another copy, whose task the call never read.
    const hosted = await this.#space(space, clicked.writer);
    if (hosted === undefined) throw new LaunchWriterGone();
    // Continue opens the run's own conversation in the run's instance. Everything it needs is
    // checked before the run is stopped, which comes last before the launch is recorded.
    const continued =
      clicked.continues === undefined ? undefined : await this.#continued(space, clicked);
    const request =
      continued === undefined ? clicked : { ...clicked, instance: continued.run.instance };
    // A repeated request replays the intent it made, read from its receipt before the
    // task or machine.toml is read again: an edit to the task since the click never turns a retry
    // into a conflict, and a retry saves, prepares and dispatches nothing.
    const replayed = await hosted.store.replayed(requestId);
    if (replayed !== undefined) return this.#replay(space, replayed, request);
    // An Open of an app that runs this task here is that session, whatever the page showed when
    // it was clicked: only "Open another" starts a second agent in the same folder. A Continue is
    // the session that continues the same conversation, if one runs: never a second writer on it.
    // One still opening is the writer's to join (launch.create).
    if (request.instance !== undefined && (request.another !== true || continued !== undefined)) {
      const runs = await this.#sessions(space, hosted);
      const session = runs.find(
        (i) =>
          i.task === task.id &&
          i.instance === request.instance &&
          (continued === undefined || i.evidence.resumes === continued.conversation),
      );
      if (session !== undefined) {
        // That agent never gets this click's words: they stay on the task, a note of the person's,
        // saved as typed like a new launch's request, since they never stand in a brief.
        const words = request.composer;
        const given = words !== undefined && words.trim() !== "";
        const note = given
          ? await this.#saveWords(request, { composer: "request", composerText: words })
          : undefined;
        return {
          intent: session,
          copy: undefined,
          composer: composerOf(given ? "request" : "none", note, session),
          ...(note === undefined ? {} : { note }),
          removed: false,
        };
      }
    }
    const { platform } = this.#options;
    let instance: Instance | undefined;
    let choice: Choice = COPY;
    if (request.instance !== undefined) {
      instance = this.#instances().find((i) => i.id === request.instance);
      if (instance === undefined) throw this.#unavailable("not_set_up");
      try {
        choice = await this.#routeNow(instance, space);
      } catch (error) {
        if (error instanceof LaunchUnavailable) this.#log("launch.unavailable", error.reason);
        throw error;
      }
    }
    // A folder only on another machine opens there, never in this machine's work folder.
    if (choice.route !== "clipboard" && task.folder.kind === "other_machine") {
      throw this.#unavailable("other_machine");
    }
    // A link route hands its agent no ticket: the agent connects as the app itself, which works in
    // the default space only. Elsewhere it could not find this launch, so nothing starts.
    if (choice.route === "link") {
      const fallback = this.#options.defaultSpace?.();
      if (fallback !== space) {
        this.#log("launch.unavailable", "default_space");
        throw new LaunchUnavailable(
          "default_space",
          this.#options.spaces().find((s) => s.id === fallback)?.name,
        );
      }
    }
    // Continue opens the run's own conversation in a terminal, or not at all: never a new one.
    if (continued !== undefined && choice.route !== "terminal") {
      throw this.#unavailable("no_terminal");
    }
    if (choice.route === "t3-mcp" && instance !== undefined) {
      return this.#openT3(space, hosted, request, instance, choice);
    }
    // Copy starts nothing: its brief says where the task opens (#briefOf).
    const set = choice.route === "clipboard" ? null : this.#planFolder(task.folder);
    // A link opens the folder resolved now (and again at its dispatch); a UNC one cannot.
    if (choice.route === "link") {
      const where = await this.resolveFolder(space, set);
      if (where.status === "failed") {
        this.#options.log.log("launch.folder_refused", { stage: "open", reason: where.reason });
        throw new LaunchFolderUnavailable(where.reason, set?.stored);
      }
      if (isUncPath(where.folder)) throw this.#unavailable("unc");
    }
    // The directory whose marker was checked: the dispatch opens nothing in another.
    const at =
      choice.route === "clipboard"
        ? undefined
        : await this.#checkMarker(space, task.folder, request.markFolder === true);
    // A run's conversation opens only in the folder the run worked in, and the dispatch opens
    // nothing in another one found at the path later.
    if (continued !== undefined) await this.#sameFolder(space, set, continued);
    const pinned = continued?.folder ?? at;
    const folder: PlanFolder | null =
      set === null || pinned === undefined ? set : { ...set, at: pinned };
    const resume = continued?.conversation;

    // A conversation that opens again holds its task already: it gets no brief.
    const brief = resume === undefined ? await this.#briefOf(space, request, choice) : noBrief;
    // Decided on a reference of the real one's length: the real brief has the same length, so
    // the same lines and the same hash (the hash holds the reference as a slot).
    const probe = brief(REFERENCE_LENGTH_STAND_IN);
    if (probe.status !== "ok") throw this.#unavailable("too_long");
    const briefSent = resume === undefined && choice.briefSent === true;

    // The terminal route's plan: the agent's argv with the brief, kept in machine state. Claude
    // Code's session ID is the click's preset, or the one it opens again.
    const session =
      choice.route === "terminal" && instance?.target === "claude-cli"
        ? (resume ?? presetSession(space, requestId))
        : undefined;
    // Codex's thread is the one it opens again; a new one is found in its session files.
    const thread = instance?.target === "codex-cli" ? resume : undefined;
    let planFor: ((reference: string) => SpawnPlan) | undefined;
    let given: ClickGiven = {};
    // The home the app keeps this launch's session in, as the link to the monitor's agents reads
    // it later, whatever the instance is configured as by then.
    const sessionHome =
      choice.route === "terminal" && instance !== undefined
        ? instanceHome(instance, this.#options.home, platform)?.path
        : undefined;
    if (choice.route === "terminal" && instance !== undefined) {
      const chosen = instance;
      const agent = agentHomeOf(chosen, this.#options.home, platform);
      given = {
        ...(agent === undefined ? {} : { app: agent.app }),
        ...(agent?.home === undefined ? {} : { home: agent.home }),
        ...(session === undefined ? {} : { preset: session }),
      };
      const codexHome =
        chosen.target === "codex-cli"
          ? codexHomeOf(chosen, this.#options.home, platform)
          : undefined;
      const entry = codexHome === undefined ? undefined : codexEntryOf(codexHome);
      const toolEnv = entry?.kind === "lacks_env_vars" ? codexToolEnv(entry.names) : [];
      const setup = agentSetup(chosen, this.#options.home, platform);
      const title = sanitiseTitle(task.title);
      planFor = (reference) => {
        const text = brief(reference);
        const built =
          resume === undefined
            ? cliArgv(
                chosen,
                {
                  task: task.ref,
                  title,
                  reference,
                  toolEnv,
                  ...(session === undefined ? {} : { session }),
                  ...(text.status !== "ok" ? {} : { brief: text.text }),
                },
                choice.kind === "sent" ? "sent" : "prefilled",
              )
            : resumeArgv(chosen, { task: task.ref, title, toolEnv, resume });
        return {
          argv: built.argv,
          folder,
          env: setup.env,
          ...(setup.ownHome === undefined ? {} : { ownHome: setup.ownHome }),
          title: shownName(task),
          afterExit: this.terminals.settings.afterExit,
          ...(chosen.viaLoginShell && platform !== "win32" ? { loginShell: true } : {}),
          ...(built.folderArgs.length === 0 ? {} : { folderArgs: built.folderArgs }),
          ...(codexHome === undefined || thread !== undefined
            ? {}
            : { match: { home: codexHome } }),
          ...(briefSent ? { notice: "brief_sent" as const } : {}),
        };
      };
      if (checkPlan(planFor(REFERENCE_LENGTH_STAND_IN)) === undefined) {
        throw new Error("The spawn plan is not one the shim can start");
      }
      // The terminal's folder is the last check of a new click: a refused click saves nothing.
      await this.#preflight(space, hosted, requestId, folder);
    }
    // Last before the launch is recorded: the run is stopped, and nothing opens until it ended.
    if (continued !== undefined) await this.#stopRun(space, continued);

    // The person's words are on the task before the launch is recorded, so a launch that fails, a
    // service that stops, or a page that closes never loses them.
    const note = await this.#saveWords(request, probe);
    const leftOut = leftOutEvidence(choice.leftOut);
    const evidence = {
      ...(session === undefined ? {} : { preset: session }),
      ...(thread === undefined ? {} : { thread }),
      ...(resume === undefined ? {} : { resumes: resume }),
      ...(leftOut === undefined ? {} : { left_out: leftOut }),
      ...(sessionHome === undefined
        ? {}
        : { home: homeDigest(platform, await physicalHome(platform, sessionHome)) }),
      ...(probe.composer === "request" && note !== undefined ? { request: note } : {}),
    };
    const click: Omit<NewIntent, "machine"> = {
      task: task.id,
      instance: instance?.id ?? COPY_INSTANCE,
      route: choice.route,
      place: null,
      taskVersion: task.version,
      briefHash: probe.hash,
      ...(Object.keys(evidence).length === 0 ? {} : { evidence }),
    };
    const planned = planFor;
    let intent =
      planned === undefined
        ? await hosted.machine.open(click, requestId)
        : await this.#openWith(space, hosted, click, requestId, (i) => planned(i.reference), given);
    const text = brief(intent.reference);
    if (text.status !== "ok") throw this.#unavailable("too_long");
    const composer = composerOf(probe.composer, note, intent);
    if (choice.route === "link" && intent.state === "prepared" && !this.#links.has(intent.id)) {
      const link =
        instance !== undefined && isBuiltInTarget(instance.target)
          ? routeOf(instance.target, "link")
          : undefined;
      if (link?.url !== undefined) {
        this.#links.set(intent.id, {
          space,
          brief: text.text,
          folder,
          at: performance.now(),
          url: link.url,
          confirmFolder: link.confirmFolder === true,
        });
      }
    }
    this.#changed(space);
    if (intent.state === "prepared") {
      const dispatching = hosted.machine
        .dispatch(intent.id)
        .then((after) => {
          this.#changed(space);
          return after;
        })
        .catch((error: unknown) => {
          // The machine recorded what it could; the sweep settles the rest.
          this.#failed("dispatch", error);
          return undefined;
        });
      // Copy is Dispatched at once: its one external step is the page's own copy.
      if (choice.route === "clipboard") intent = (await dispatching) ?? intent;
    }
    return {
      intent,
      copy: choice.copy ? text.text : undefined,
      composer,
      ...(note === undefined ? {} : { note }),
      removed: probe.removed,
      ...(briefSent ? { briefSent: true as const } : {}),
    };
  }

  /**
   * Open in T3 Code: T3 runs and is paired; the task's folder is bound to a T3 project,
   * registered as one of its own when it is no project's root or worktree; then the click records
   * its intent, makes the idle thread under the pairing's grant, checks the thread's folder, and
   * opens the thread with the brief in its composer, unsent. The click waits for all of it, so the
   * person sees the thread come up or hears why not. Nothing is recorded before T3 has the folder.
   */
  async #openT3(
    space: string,
    hosted: Launching,
    request: OpenTaskRequest,
    instance: Instance,
    choice: Choice,
  ): Promise<OpenTaskResult> {
    const t3 = this.#options.t3;
    if (t3 === undefined) throw this.#unavailable("no_route");
    const refuse = (why: T3Unavailable): LaunchUnavailable => {
      this.#log("launch.unavailable", "t3");
      return new LaunchUnavailable("t3", undefined, why);
    };
    const available = await t3.availability();
    if (available.state !== "ready") {
      // Pairing needs T3's server: when it does not run, Start T3 Code comes first.
      const running = available.state === "not_running" || (await t3.running());
      throw refuse(running ? available.state : "not_running");
    }
    if (request.another !== true) {
      const thread = await this.#t3Thread(space, hosted, request, instance);
      if (thread !== undefined) return thread;
    }
    const { task, requestId } = request;
    const set = this.#planFolder(task.folder);
    const where = await this.resolveFolder(space, set);
    if (where.status === "failed") {
      this.#options.log.log("launch.folder_refused", { stage: "open", reason: where.reason });
      throw new LaunchFolderUnavailable(where.reason, set?.stored);
    }
    await this.#checkMarker(space, task.folder, request.markFolder === true);
    const bound = await t3.prepare({
      folder: { path: where.folder, identity: where.identity },
      name: basename(where.folder),
    });
    if (bound.kind !== "bound") throw refuse(bound.reason);
    const brief = await this.#briefOf(space, request, choice);
    const probe = brief(REFERENCE_LENGTH_STAND_IN);
    if (probe.status !== "ok") throw this.#unavailable("too_long");
    const note = await this.#saveWords(request, probe);
    let intent = await hosted.machine.open(
      {
        task: task.id,
        instance: instance.id,
        route: "t3-mcp",
        place: null,
        taskVersion: task.version,
        briefHash: probe.hash,
        ...(probe.composer === "request" && note !== undefined
          ? { evidence: { request: note } }
          : {}),
      },
      requestId,
    );
    this.#changed(space);
    const text = brief(intent.reference);
    if (text.status !== "ok") throw this.#unavailable("too_long");
    let linkOpened: boolean | undefined;
    if (intent.state === "prepared") {
      const planned = t3.plan(intent.id, {
        projectId: bound.projectId,
        strategy: bound.strategy,
        title: shownName(task),
        instance,
        folder: where.identity,
      });
      // A pairing that ended between the check above and now leaves the intent to expire.
      if (planned.kind === "ready") {
        intent = (await hosted.machine.dispatch(intent.id, { grant: planned.grant })) ?? intent;
        if (intent.state === "dispatched") {
          intent = (await hosted.machine.report(intent.id, await t3.confirm(intent))) ?? intent;
        }
        if (intent.state === "confirmed") {
          linkOpened = (await t3.openThread(intent, text.text)).opened;
          if (!linkOpened) this.#keepUnsent(intent.id, text.text);
        }
        this.#changed(space);
      }
    }
    return {
      intent,
      copy: undefined,
      composer: composerOf(probe.composer, note, intent),
      ...(note === undefined ? {} : { note }),
      removed: probe.removed,
      ...(linkOpened === undefined ? {} : { linkOpened }),
    };
  }

  /**
   * An Open of a task whose T3 thread T3 still has brings that thread forward, as an Open of a
   * terminal agent that runs joins its session: the click's words stay on the task as the person's
   * note. A thread T3 no longer has is recorded gone, and the Open makes a new one. Undefined when
   * the Open makes a new thread.
   */
  async #t3Thread(
    space: string,
    hosted: Launching,
    request: OpenTaskRequest,
    instance: Instance,
  ): Promise<OpenTaskResult | undefined> {
    const t3 = this.#options.t3;
    if (t3 === undefined) return undefined;
    const row = (await this.#t3Threads(space, hosted.copy, request.task.id)).find(
      (r) => r.instance === instance.id,
    );
    if (row === undefined) return undefined;
    const state = await t3.thread(row.thread);
    // Unsure whether the thread is there: a second thread is not made on a guess.
    if (state === undefined) {
      this.#log("launch.unavailable", "t3");
      throw new LaunchUnavailable("t3", undefined, "no_answer");
    }
    const intent = await hosted.store.readIntent(row.launch);
    if (intent === undefined) return undefined;
    if (state.activity === "gone") {
      await hosted.machine.report(intent.id, {
        kind: "evidence",
        evidence: { lost_at: (this.#options.now ?? Date.now)() },
      });
      this.#changed(space);
      return undefined;
    }
    const words = request.composer;
    const given = words !== undefined && words.trim() !== "";
    const note = given
      ? await this.#saveWords(request, { composer: "request", composerText: words })
      : undefined;
    const { opened } = await t3.openThread(intent, this.#unsent.get(intent.id));
    if (opened) this.#unsent.delete(intent.id);
    return {
      intent,
      copy: undefined,
      composer: composerOf(given ? "request" : "none", note, intent),
      ...(note === undefined ? {} : { note }),
      removed: false,
      linkOpened: opened,
    };
  }

  /** The T3 threads of a space's tasks here, of one task or the newest ones, in copy `copy`. */
  async #t3Threads(space: string, copy: string | undefined, task?: string): Promise<T3ThreadRow[]> {
    const served = this.#options
      .spaces()
      .find((s) => s.id === space && s.copy === copy && isOpen(s));
    if (served?.reader === undefined || served.restored !== undefined) return [];
    return readT3Threads(served.reader, {
      machine: this.#options.machine,
      ...(task === undefined ? {} : { task }),
    });
  }

  /**
   * What T3 says of each T3 thread of a task here, by its launch: what the task's entries show.
   * None when T3 cannot be asked now.
   */
  async t3Activity(space: string, task: string): Promise<ReadonlyMap<string, T3Activity>> {
    const t3 = this.#options.t3;
    const hosted = await this.#space(space).catch(() => undefined);
    if (t3 === undefined || hosted === undefined) return new Map();
    const rows = await this.#t3Threads(space, hosted.copy, task);
    const read = await Promise.all(
      rows.map(async (row) => [row.launch, (await t3.thread(row.thread))?.activity] as const),
    );
    return new Map(
      read.flatMap(([launch, activity]) => (activity === undefined ? [] : [[launch, activity]])),
    );
  }

  /**
   * The T3 threads of this machine's launches in every open space, with what T3 says each does:
   * what the Agents page shows with their tasks. A thread T3 has not changed for a day is left out,
   * as an ended terminal agent is.
   */
  async t3Agents(): Promise<T3Agent[]> {
    const t3 = this.#options.t3;
    if (t3 === undefined || !(await t3.running())) return [];
    const now = (this.#options.now ?? Date.now)();
    const open = this.#options.spaces().filter(isOpen);
    // One copy per space: the one that serves it, as the monitor's links read them.
    const spaces = [...new Set(open.map((s) => s.id ?? ""))].flatMap(
      (id) => copyOf(open, id) ?? [],
    );
    const found = await Promise.all(
      spaces.map(async (served): Promise<T3Agent[]> => {
        const id = served.id ?? "";
        const rows = await this.#t3Threads(id, served.copy).catch(() => []);
        const read = await Promise.all(
          rows.map(async (row): Promise<T3Agent | undefined> => {
            const state = await t3.thread(row.thread);
            if (state === undefined || state.activity === "gone") return undefined;
            const quiet = state.updatedAt === undefined ? 0 : now - state.updatedAt;
            if (state.activity === "idle" && quiet > T3_HELD_MS) return undefined;
            return {
              task: {
                space: id,
                spaceName: served.name ?? id,
                kind: row.kind,
                id: row.task,
                ref: row.ref,
                started: "t3",
                of: row.launch,
              },
              activity: state.activity,
            };
          }),
        );
        return read.filter((agent) => agent !== undefined);
      }),
    );
    return found.flat();
  }

  /**
   * The confirmed launch of the T3 Code thread `thread` on this machine, in the copy that serves
   * each open space: what a bridge in that thread's agent is the session of. `not_yet` while a
   * space is still opening, so the bind is tried again; none when no space has it, or two do.
   */
  async threadLaunch(thread: string): Promise<ThreadLaunch | "not_yet" | undefined> {
    const served = this.#options.spaces();
    const open = served.filter(isOpen);
    const spaces = [...new Set(open.map((s) => s.id ?? ""))].flatMap(
      (id) => copyOf(open, id) ?? [],
    );
    const found = await Promise.all(
      spaces.map(async (space): Promise<ThreadLaunch | undefined> => {
        if (space.reader === undefined || space.restored !== undefined) return undefined;
        const row = await readT3Launch(space.reader, {
          machine: this.#options.machine,
          thread,
        }).catch(() => undefined);
        if (row === undefined) return undefined;
        return {
          launch: row.launch,
          space: space.id ?? "",
          task: row.node,
          session: sessionOf({ id: row.launch, session: row.session }),
          ...(space.copy === undefined ? {} : { copy: space.copy }),
        };
      }),
    );
    const hits = found.filter((hit) => hit !== undefined);
    if (hits.length > 0) return hits.length === 1 ? hits[0] : undefined;
    return served.some((s) => s.state === "opening") ? "not_yet" : undefined;
  }

  #keepUnsent(launch: string, brief: string): void {
    this.#unsent.set(launch, brief);
    const oldest = this.#unsent.keys().next().value;
    if (this.#unsent.size > UNSENT_MAX && oldest !== undefined) this.#unsent.delete(oldest);
  }

  /**
   * Open in T3 for a launch whose thread exists: the thread link through the OS, with the brief in
   * the composer only when its first delivery did not come up (a draft the person changed in T3
   * since stays). True when the opener took it.
   */
  async openThread(space: string, launch: string): Promise<boolean> {
    const t3 = this.#options.t3;
    const intent = await (await this.#space(space))?.store.readIntent(launch);
    if (t3 === undefined || intent?.route !== "t3-mcp") return false;
    const { opened } = await t3.openThread(intent, this.#unsent.get(launch));
    if (opened) this.#unsent.delete(launch);
    return opened;
  }

  /** Start T3 Code: its link with nothing to open starts the app, which ignores it. */
  startT3(): Promise<boolean> {
    return this.openLink("t3code://");
  }

  /**
   * Pair with T3 Code from the page: T3's approval page opens in the
   * browser, where the person approves; the pairing is kept when T3 answers. `not_running` when
   * no T3 server answers.
   */
  async pairT3(): Promise<"opened" | "not_opened" | "not_running"> {
    const t3 = this.#options.t3;
    if (t3 === undefined) return "not_running";
    let attempt: Awaited<ReturnType<T3Route["beginPairing"]>>;
    try {
      attempt = await t3.beginPairing();
    } catch {
      return "not_running";
    }
    void t3.finishPairing(attempt).then(
      (kept) => {
        this.#options.log.log("setup.paired", { replaced: kept.replaced });
      },
      () => undefined,
    );
    return (await this.openLink(attempt.url)) ? "opened" : "not_opened";
  }

  /** Opens a URL with the OS's opener: true when the opener took it. */
  async openLink(url: string): Promise<boolean> {
    if (this.#options.openLink !== undefined) return this.#options.openLink(url);
    const opened = await openUrl(url, await this.#openerOptions());
    this.#options.log.log("launch.opener", { opener: opened.opener, result: opened.result });
    return opened.result === "opened";
  }

  /**
   * Whether the launch's session runs now and belongs to the copy `copy` served now: its shim is
   * here, attached, its agent started, and its click was made in that copy.
   */
  running(launch: string, copy: string | undefined): boolean {
    return this.host.madeIn(launch, copy) && this.host.running(launch);
  }

  /**
   * The task and agent pairs of a space that are busy on this machine, one entry each: opening
   * when one of its launches is still on its way, else running when a session of it runs. Only
   * this machine's launches count, so a launch another machine left open blocks nothing here.
   */
  async busy(space: string): Promise<BusyLaunch[]> {
    const hosted = await this.#space(space).catch(() => undefined);
    if (hosted === undefined) return [];
    const { intents } = await hosted.store.openWork(this.#options.machine);
    const runs = await this.#sessions(space, hosted);
    const out = new Map<string, BusyLaunch>();
    const add = ({ task, instance }: LaunchIntent, state: BusyLaunch["state"]): void => {
      if (task === null) return;
      const key = `${task}
${instance}`;
      if (out.get(key)?.state !== "opening") out.set(key, { task, instance, state });
    };
    // A Prepared launch is on its way only while a call of this service holds it: one a crash
    // left between its click and its dispatch is opened by the next click, which joins it.
    const owned = new Set(hosted.machine.owned());
    for (const intent of intents) {
      if (isOpening(intent) && (intent.state !== "prepared" || owned.has(intent.id))) {
        add(intent, "opening");
      }
    }
    for (const intent of runs) if (intent.state === "confirmed") add(intent, "running");
    return [...out.values()];
  }

  /** The launches of a space whose agent runs here now, as the shims say and no end is recorded. */
  async #sessions(space: string, hosted: Launching): Promise<LaunchIntent[]> {
    const read = await Promise.all(
      this.host.runningIn(space, hosted.copy).map((launch) => hosted.store.readIntent(launch)),
    );
    return read.filter(
      (intent): intent is LaunchIntent =>
        intent !== undefined && sessionRecord(intent.evidence) === "open",
    );
  }

  /**
   * Saves the person's words as a note of theirs on the task and gives its reference: an Open
   * route's request, or Copy's words over its budget, addressed to agents. A request that names a
   * note already on the task saves nothing. Undefined when the words go nowhere else.
   */
  async #saveWords(
    request: OpenTaskRequest,
    brief: { readonly composer: BriefComposer; readonly composerText: string | undefined },
  ): Promise<string | undefined> {
    const words = brief.composerText;
    if (brief.composer === "request") {
      if (request.requestNote !== undefined) return request.requestNote;
      return words === undefined ? undefined : request.saveNote(words, false);
    }
    if (brief.composer === "note" && words !== undefined) return request.saveNote(words, true);
    return undefined;
  }

  /**
   * The folder a launch of the task works in here: its own folder or its project's, `~` expanded
   * with the account's home, or null for the space's work folder. A folder only on another
   * machine throws LaunchUnavailable (`other_machine`): it is never this machine's work folder. A
   * home path when the home is not known throws LaunchFolderUnavailable.
   */
  #planFolder(folder: TaskFolder): PlanFolder | null {
    if (folder.kind === "other_machine") throw new LaunchUnavailable("other_machine");
    if (folder.kind === "none") return null;
    const path = openPath(folder.path, this.#options.home, this.#options.platform);
    if (path === undefined) throw new LaunchFolderUnavailable("path_missing", folder.path);
    return { stored: folder.path, path };
  }

  /**
   * The folder a task opens in here, resolved now, when its marker says it is the one set: where
   * a background run works, so it works where a launch would, never in another machine's stead or
   * in a folder that may be another. Undefined when a launch could not use it.
   */
  async runFolder(space: string, folder: TaskFolder): Promise<RunFolderFound> {
    const stored = folder.kind === "task" || folder.kind === "project" ? folder.path : undefined;
    const missing: RunFolderFound = {
      refused: "folder_missing",
      ...(stored === undefined ? {} : { folder: stored }),
    };
    let planned: PlanFolder | null;
    try {
      planned = this.#planFolder(folder);
    } catch {
      return missing;
    }
    const found = await this.resolveFolder(space, planned);
    if (found.status !== "ok") return missing;
    try {
      await this.#checkMarker(space, folder, false);
    } catch (error) {
      return error instanceof LaunchFolderUnmarked
        ? { refused: error.reason, folder: error.folder }
        : missing;
    }
    return { path: found.folder, identity: identityKey(found.identity) };
  }

  /** Whether the folder a task opens in here resolves now and is the one set (`runFolder`). */
  async folderUsable(space: string, folder: TaskFolder): Promise<boolean> {
    return "path" in (await this.runFolder(space, folder));
  }

  /**
   * Shows the folder a task opens in here in this computer's file manager: its own folder, its
   * project's, or the space's work folder, resolved now as Open resolves it. Nothing but the file
   * manager starts. Throws LaunchUnavailable (`other_machine`) or LaunchFolderUnavailable.
   */
  async showFolder(space: string, folder: TaskFolder): Promise<OpenResult> {
    const planned = this.#planFolder(folder);
    const where = await this.resolveFolder(space, planned);
    if (where.status === "failed") {
      throw new LaunchFolderUnavailable(where.reason, planned?.stored);
    }
    const show = this.#options.showFolder;
    if (show !== undefined) return show(where.folder);
    const shown = await openFolder(where.folder, await this.#openerOptions());
    this.#options.log.log("launch.opener", { opener: shown.opener, result: shown.result });
    return shown.result;
  }

  /** The OS opener's options: the person's desktop session, and the programs on their PATH. */
  async #openerOptions(): Promise<OpenerOptions> {
    const { platform } = this.#options;
    const session = await this.environment.session().catch(() => ({}));
    const env = terminalEnvironment(this.#options.env, session, platform);
    const path = [
      ...pathEntries(this.#personEnv, platform),
      ...pathEntries(this.#options.env, platform),
    ].join(":");
    return {
      platform,
      env,
      spawn: this.#options.terminals?.spawn ?? osSpawner,
      outside: (argv) => this.terminals.outside(env, argv),
      which: (name) => findOnPosixPath(name, path),
      cwd: this.#options.home ?? this.#options.stateDir,
      ...(this.#options.terminals?.openerMs === undefined
        ? {}
        : { timeoutMs: this.#options.terminals.openerMs }),
    };
  }

  /**
   * The look at the folder's marker just before an agent starts (marker.ts): a folder whose
   * marker names other owners only, or whose marker this machine wrote and is gone, throws
   * LaunchFolderUnmarked. With `mark`, the person chose to use it: it is marked and opens. Gives
   * the directory it looked at (identityKey), when there was one.
   */
  async #checkMarker(
    space: string,
    folder: TaskFolder,
    mark: boolean,
  ): Promise<string | undefined> {
    const markers = this.#options.markers;
    if (markers === undefined || (folder.kind !== "task" && folder.kind !== "project")) {
      return undefined;
    }
    const owner = { space, kind: folder.kind, id: folder.owner };
    const found = await (mark
      ? markers.use(owner, folder.path)
      : markers.check(owner, folder.path));
    if (found.kind === "ok") return found.at;
    const reason = found.kind === "missing" ? "marker_missing" : "marker_other";
    this.#options.log.log("launch.folder_unmarked", { reason });
    throw new LaunchFolderUnmarked(
      reason,
      folder.path,
      folder.kind,
      found.kind === "other" ? found.owners : [],
    );
  }

  /** The route an instance takes for a task of `space` here now (chooseRoute). */
  #route(instance: Instance, space: string, terminal = this.#terminalReady()): Choice {
    return chooseRoute(instance, {
      terminal,
      home: this.#options.home,
      platform: this.#options.platform,
      space: this.#spaceOf(space),
    });
  }

  /**
   * The route an Open takes: #route, where a terminal counts only when one of the launch's chain
   * can start here now. The tiles do not look, since that reads the desktop.
   */
  async #routeNow(instance: Instance, space: string): Promise<Choice> {
    const choice = this.#route(instance, space);
    if (choice.route !== "terminal") return choice;
    if (this.#options.terminal === undefined) {
      const session = await this.environment.session().catch(() => ({}));
      const found = await this.terminals.startable(session).catch(() => false);
      if (!found) return this.#route(instance, space, false);
    }
    return this.#heldBy(instance, choice);
  }

  /**
   * A terminal route that leaves the brief unsent needs the app's version from its `since` on: an
   * older one, or one whose version cannot be read, gets the brief sent, and the person is told.
   */
  async #heldBy(instance: Instance, choice: Choice): Promise<Choice> {
    if (choice.kind !== "prefilled" || !isBuiltInTarget(instance.target)) return choice;
    const since = routeOf(instance.target, "terminal", "prefilled")?.since;
    if (since === undefined) return choice;
    const version = await this.#versionOf(instance);
    if (version !== undefined && inTestedRange(version, `>=${since}`) === true) return choice;
    return { ...choice, kind: "sent", briefSent: true };
  }

  /** The instance's version, read once per program file as it is now: an update changes the file. */
  async #versionOf(instance: Instance): Promise<string | undefined> {
    const files = [instance.exec ?? "", ...instance.argsPrefix].map((file) => {
      try {
        const stat = statSync(file);
        return [file, stat.size, stat.mtimeMs];
      } catch {
        return [file];
      }
    });
    const key = JSON.stringify([files, instance.env]);
    const known = this.#versions.get(key);
    if (known !== undefined) return known;
    const version = await instanceVersion(instance, {
      env: { ...this.#options.env, ...instance.env },
      cwd: this.#options.home ?? process.cwd(),
    });
    if (version !== undefined) this.#versions.set(key, version);
    return version;
  }

  /** The space as an instance's `spaces` name it: its ID, and its name when it is served. */
  #spaceOf(space: string): { readonly id: string; readonly name: string | undefined } {
    return { id: space, name: this.#options.spaces().find((s) => s.id === space)?.name };
  }

  /**
   * The brief of a click on a route, for any launch reference. Copy's pointer brief
   * has the folder line: where the task works here, as far as it resolves.
   */
  async #briefOf(
    space: string,
    request: OpenTaskRequest,
    choice: Choice,
  ): Promise<(reference: string) => Brief> {
    const { task } = request;
    let folder: BriefFolder | undefined;
    if (choice.route === "clipboard") {
      const own = task.folder;
      if (own.kind === "other_machine") folder = { kind: "elsewhere", machine: own.machine };
      else {
        let planned: PlanFolder | null | undefined;
        try {
          planned = this.#planFolder(own);
        } catch {
          planned = undefined;
        }
        const where =
          planned === undefined
            ? undefined
            : await this.resolveFolder(space, planned).catch(() => undefined);
        folder =
          own.kind === "none"
            ? { kind: "work_folder", absolute: where?.status === "ok" ? where.folder : undefined }
            : { kind: "folder", path: own.path, found: where?.status === "ok" };
      }
    }
    const names = briefNames();
    const pack = request.pack;
    if (choice.route === "clipboard" && pack !== undefined && folder !== undefined) {
      // Shift+Copy: the context pack in place of the pointer brief. The person's words
      // are part of it, whole, so they never become a note.
      const shown = folder;
      const words = request.composer === undefined ? undefined : sanitiseComposer(request.composer);
      const given = words !== undefined && words.text.trim() !== "";
      return (reference) => {
        const made = renderContextPack({
          ...pack,
          task: task.ref,
          title: task.title,
          reference,
          folder: shown,
          ...(given ? { composer: words.text } : {}),
        });
        return {
          status: "ok",
          text: made.text,
          hash: made.hash,
          composer: given ? "inline" : "none",
          composerText: undefined,
          removed: words?.removed === true,
        };
      };
    }
    return (reference) =>
      renderBrief({
        kind: choice.kind,
        task: task.ref,
        // A brief that travels in a URL keeps the title out: a link route's, and T3's, whose
        // thread link carries the brief as its prompt (the thread's own name has the title).
        ...(choice.route === "link" || choice.route === "t3-mcp" ? {} : { title: task.title }),
        space,
        reference,
        composer: request.composer,
        ...(folder === undefined ? {} : { folder }),
        budget: choice.budget,
        names,
      });
  }

  /**
   * A repeated `launch.open`: the intent its request made, as it is now. A request ID
   * names one click, so another task or instance under it is refused as reused, whatever the
   * rest says. The text for the clipboard is rendered again for the intent's reference with the
   * task as it is now, while the instance still takes the intent's route here. Nothing is prepared
   * or dispatched: the click that made the intent did that, or its intent expires. The words' note
   * is the one the click saved, which the same request finds again.
   */
  /**
   * The run a Continue opens again, read and checked before anything is stopped or opened: a run
   * of this task, in the instance the click names if it names one, whose conversation can open
   * here.
   */
  async #continued(space: string, request: OpenTaskRequest): Promise<Continued> {
    const runs = this.#options.runs;
    const run = runs === undefined ? undefined : await runs.read(space, request.continues ?? "");
    if (runs === undefined || run === undefined || run.task !== request.task.id) {
      throw new AppError({
        code: "not_found",
        message: "This task has no run with this ID.",
        data: { field: "run" },
      });
    }
    if (request.instance !== undefined && request.instance !== run.instance) {
      throw continueRefused("instance");
    }
    const can = await runs.continuable(run);
    if (!can.ok) throw continueRefused(can.why);
    return { run, conversation: can.conversation, folder: can.folder };
  }

  /** The task's folder here is the one the run worked in, by its identity, or Continue refuses. */
  async #sameFolder(space: string, set: PlanFolder | null, continued: Continued): Promise<void> {
    const where = await this.resolveFolder(space, set);
    if (where.status === "ok" && identityKey(where.identity) === continued.folder) return;
    throw continueRefused("folder_moved");
  }

  /** Stops the run and waits for its end: a run that did not end opens nothing. */
  async #stopRun(space: string, continued: Continued): Promise<void> {
    const after = await this.#options.runs?.stopped(space, continued.run.id);
    if (after === undefined || isOpenRun(after)) throw continueRefused("not_stopped");
  }

  async #replay(
    space: string,
    intent: LaunchIntent,
    request: OpenTaskRequest,
  ): Promise<OpenTaskResult> {
    if (
      intent.task !== request.task.id ||
      intent.instance !== (request.instance ?? COPY_INSTANCE)
    ) {
      throw new ExecutionRefused("request_id_reused", "This request ID was used for another click");
    }
    let choice: Choice | undefined = COPY;
    if (request.instance !== undefined) {
      const instance = this.#instances().find((i) => i.id === request.instance);
      try {
        choice = instance === undefined ? undefined : await this.#routeNow(instance, space);
      } catch {
        choice = undefined;
      }
    }
    const text =
      choice?.route === intent.route
        ? (await this.#briefOf(space, request, choice))(intent.reference)
        : undefined;
    const brief = text?.status === "ok" ? text : undefined;
    const given = request.composer?.trim() ?? "";
    const kind: BriefComposer =
      brief?.composer ??
      (given === "" ? "none" : intent.route === "clipboard" ? "inline" : "request");
    const note = await this.#saveWords(request, {
      composer: kind,
      composerText: brief?.composerText ?? request.composer,
    });
    return {
      intent,
      copy: brief !== undefined && choice?.copy === true ? brief.text : undefined,
      composer: composerOf(kind, note, intent),
      ...(note === undefined ? {} : { note }),
      removed: brief?.removed ?? false,
      ...(choice?.briefSent === true ? { briefSent: true as const } : {}),
    };
  }

  #unavailable(reason: LaunchUnavailable["reason"]): LaunchUnavailable {
    this.#log("launch.unavailable", reason);
    return new LaunchUnavailable(reason);
  }

  #log(event: "launch.unavailable", reason: LaunchUnavailable["reason"]): void {
    this.#options.log.log(event, { reason });
  }

  /**
   * One round: a machine for every space that opened since (with its recovery), the sweep of
   * each, then the PID check. One round at a time.
   */
  tick(): Promise<void> {
    if (this.#ticking === undefined) {
      // Held before the round can end, so a round that ends at once never stands for later ones.
      const ticking: Promise<void> = this.#round()
        .catch((error: unknown) => {
          this.#failed("sweep", error);
        })
        .finally(() => {
          if (this.#ticking === ticking) this.#ticking = undefined;
        });
      this.#ticking = ticking;
    }
    return this.#ticking;
  }

  async #round(): Promise<void> {
    const spaces = this.#options.spaces().filter(isOpen);
    for (const space of spaces) {
      const id = space.id ?? "";
      const hosted = await this.#space(id).catch(() => undefined);
      if (hosted === undefined) continue;
      await hosted.machine.sweep().catch((error: unknown) => {
        if (this.#stillOpen(id, space.writer)) this.#failed("sweep", error);
      });
    }
    await this.host.check().catch((error: unknown) => {
      this.#failed("check", error);
    });
    this.#pruneMatches();
    // A link click whose dispatch never ran: its intent expires in Prepared.
    for (const [id, link] of this.#links) {
      if (performance.now() - link.at > PREPARED_TTL_MS) this.#links.delete(id);
    }
  }

  /** The launch machine of a space open as this machine's, or undefined. */
  async machine(space: string): Promise<LaunchMachine | undefined> {
    return (await this.#space(space))?.machine;
  }

  /**
   * The launch machine of `space` while it is served from `copy`, the copy a launch's click was
   * made in: a report or evidence never lands in another copy.
   */
  async #machineOf(space: string, copy: string | undefined): Promise<LaunchMachine | undefined> {
    const hosted = await this.#space(space);
    return hosted !== undefined && hosted.copy === copy ? hosted.machine : undefined;
  }

  /**
   * The folder a launch of `space` with this plan folder would work in, resolved now: the folder,
   * or for none the space's work folder. `open` and the dispatch step ask it.
   */
  async resolveFolder(space: string, folder: PlanFolder | null): Promise<FolderResolution> {
    const found = await bounded(() =>
      resolveLaunchFolder(folder, space, {
        stateDir: this.#options.stateDir,
        platform: this.#options.platform,
      }),
    );
    return found === "not_answering" ? { status: "failed", reason: "not_answering" } : found;
  }

  /**
   * A click: the Prepared intent, or the one a repeated request or a second click
   * returns. A terminal launch keeps its spawn plan in machine state. Before a new intent is made,
   * its folder must resolve now, or the click is refused with the reason
   * (`LaunchFolderUnavailable`) and no intent is made; it is resolved again right before the
   * launch.
   *
   * A repeated request (the same request ID) is a replay: the store returns the intent it
   * made the first time, as it is now, or refuses the ID for another click. No new intent can come
   * from it, so nothing that guards only a new intent stands in front of it: the folder may have
   * gone since the first call succeeded and its answer was lost, and the replay still returns that
   * intent (its dispatch resolves the folder again). The plan's shape is the input's own and is
   * checked before anything; machine state is made only for a Prepared intent that has none.
   * `given` is what a real click knows of the agent it starts (its app, home and preset), kept
   * with the plan; the session a click continues is the click's own `session`.
   */
  async open(
    space: string,
    click: Omit<NewIntent, "machine">,
    requestId: string,
    plan?: SpawnPlan,
    given: ClickGiven = {},
  ): Promise<LaunchIntent> {
    const hosted = await this.#space(space);
    if (hosted === undefined) throw new Error("The space is not open on this machine");
    if (click.route !== "terminal") return hosted.machine.open(click, requestId);
    if (plan === undefined) throw new Error("A terminal launch needs its spawn plan");
    if (checkPlan(plan) === undefined) {
      throw new Error("The spawn plan is not one the shim can start");
    }
    await this.#preflight(space, hosted, requestId, plan.folder);
    return this.#openWith(space, hosted, click, requestId, () => plan, given);
  }

  /**
   * A new terminal click's folder must resolve now, or it is refused with the reason
   * (`LaunchFolderUnavailable`). A repeated request is not checked: it makes no new intent.
   */
  async #preflight(
    space: string,
    hosted: { store: SpaceExecutionStore },
    requestId: string,
    folder: PlanFolder | null,
  ): Promise<void> {
    if (await hosted.store.decided(requestId)) return;
    const where = await this.resolveFolder(space, folder);
    if (where.status === "failed") {
      this.#options.log.log("launch.folder_refused", { stage: "open", reason: where.reason });
      throw new LaunchFolderUnavailable(where.reason, folder?.stored);
    }
  }

  /**
   * A terminal click: the intent, then its spawn plan in machine state for a Prepared intent that
   * has none. `planFor` builds the plan for the intent the store returned (its launch reference is
   * the writer's).
   */
  async #openWith(
    space: string,
    hosted: Launching,
    click: Omit<NewIntent, "machine">,
    requestId: string,
    planFor: (intent: LaunchIntent) => SpawnPlan,
    given: ClickGiven = {},
  ): Promise<LaunchIntent> {
    const intent = await hosted.machine.open(click, requestId);
    if (intent.route === "terminal" && intent.state === "prepared") {
      // The launch's session and reports belong to the copy its click was made in.
      const copy = hosted.copy === undefined ? {} : { copy: hosted.copy };
      this.host.prepare(space, intent, planFor(intent), { ...given, ...copy });
    }
    return intent;
  }

  /** The person confirmed: Dispatching, then the route's one external call. */
  async dispatch(
    space: string,
    launch: string,
    evidence: Evidence = {},
  ): Promise<LaunchIntent | undefined> {
    const hosted = await this.#space(space);
    if (hosted === undefined) throw new Error("The space is not open on this machine");
    return hosted.machine.dispatch(launch, evidence);
  }

  /** The intent as the space holds it now. */
  async read(space: string, launch: string): Promise<LaunchIntent | undefined> {
    return (await this.#space(space))?.store.readIntent(launch);
  }

  /**
   * An agent read a launch's task by its reference: `confirmed` with `bound_at`, in
   * the launch's section, which also settles an Unknown launch. Only through `writer`, the open
   * writable copy the read used: when that writer no longer serves the space, nothing is marked.
   * Returns the launch as it is after: one that took no mark (it failed, or a terminal launch no
   * shim claimed) holds no `bound_at`, and one marked before holds its first. A store that cannot
   * take it now is `space_unavailable`, to retry.
   */
  async connected(
    space: string,
    writer: SpaceWriterHandle,
    launch: string,
    at: number,
    folder: string | undefined,
  ): Promise<LaunchIntent | undefined> {
    const served = this.#options.spaces().find((s) => s.id === space && isOpen(s));
    if (served?.writer !== writer) return undefined;
    const hosted = await this.#space(space).catch(() => undefined);
    const machine = hosted?.machine;
    if (hosted === undefined || machine === undefined) {
      throw new AppError({
        code: "space_unavailable",
        message: "The space cannot record this launch as connected now.",
        hint: "Try again in a moment.",
        data: { reason: "not_served", retryable: true },
      });
    }
    try {
      // The bridge's folder is read by one stat before the section, only for a link launch (its
      // route never changes); the decision is made in the section, on the record as it is then.
      const before = await hosted.store.readIntent(launch);
      const here =
        before?.route === "link" && folder !== undefined
          ? await folderKeyOf(folder, this.#options.platform)
          : undefined;
      let check: FolderCheck | undefined;
      const after = await machine.report(launch, (intent) => {
        const decided = this.#bindingObservation(intent, at, here);
        check = decided.check;
        return decided.observation;
      });
      if (check !== undefined) this.#options.log.log("launch.folder_check", { result: check });
      // The page's receipts follow at once, as for the shim's reports.
      this.#changed(space);
      return after;
    } catch {
      throw new AppError({
        code: "space_unavailable",
        message: "The space cannot record this launch as connected now.",
        hint: "Try again in a moment.",
        data: { reason: "busy", retryable: true },
      });
    }
  }

  /**
   * What an agent's read by the reference tells about a launch: Confirmed, except for a
   * best-effort app's link, whose session may have started in another folder than
   * the link named. That one is Confirmed only when the bridge's working folder has the identity the
   * link's folder had at its dispatch; otherwise the read is recorded as evidence and the launch
   * stays Dispatched ("Opened · not confirmed"). It is decided in the launch's section on the record
   * as it is then (`here` is the bridge folder's identity key, read before), so a read that arrives
   * while the opener still runs is decided after the dispatch recorded the folder. A link launch is
   * checked when its record holds a folder identity (only a best-effort app's link records one,
   * whatever its instance has become in machine.toml since), when its instance's route asks for
   * the check, and when its instance is no longer in machine.toml.
   */
  #bindingObservation(
    intent: LaunchIntent,
    at: number,
    here: string | undefined,
  ): { observation: Observation; check?: FolderCheck } {
    const confirmed: Observation = { kind: "confirmed", evidence: { bound_at: at } };
    if (intent.route !== "link") return { observation: confirmed };
    const recorded = intent.evidence.folder_id;
    const instance = this.#instances().find((i) => i.id === intent.instance);
    const checks =
      recorded !== undefined ||
      instance === undefined ||
      !isBuiltInTarget(instance.target) ||
      routeOf(instance.target, "link")?.confirmFolder === true;
    if (!checks) return { observation: confirmed };
    const same = recorded !== undefined && here !== undefined && here === recorded;
    return {
      observation: same ? confirmed : { kind: "evidence", evidence: { bound_at: at } },
      check: same ? "same" : recorded === undefined || here === undefined ? "unknown" : "other",
    };
  }

  /** The rpc methods of the shim class: the hub registers these in its handler table. */
  handlers(): RpcHandlers {
    const report =
      (method: ReportMethod) =>
      (params: JsonObject, context: RpcContext): Promise<unknown> =>
        this.#report(method, params, context);
    return {
      "launch.claim": (params, context) => this.#claim(params, context),
      "launch.attach": (params, context) => this.#attach(params, context),
      "launch.started": report(SHIM_METHODS.started),
      "launch.settled": report(SHIM_METHODS.settled),
      "launch.exited": report(SHIM_METHODS.exited),
      "launch.failed": report(SHIM_METHODS.failed),
    };
  }

  /**
   * `launch.claim`. The host runs the reply inside the claim's section; it hands the reply to this
   * handler, which returns it, and the step ends once the line has gone to the socket. The claim
   * itself may end after the reply left.
   */
  async #claim(params: JsonObject, context: RpcContext): Promise<unknown> {
    let deliver!: (reply: ClaimReply) => void;
    const replied = new Promise<ClaimReply>((resolve) => {
      deliver = resolve;
    });
    const outcome = this.host.claim(params, async (reply, attachment) => {
      this.#attachments.set(context.connection, attachment);
      deliver(reply);
      // The server writes the reply when this handler returns it, a few microtasks from now.
      await new Promise<void>((resolve) => setImmediate(resolve));
      await context.drained();
    });
    const first = await Promise.race([
      replied.then((reply) => ({ reply })),
      outcome.then((result) => ({ result })),
    ]);
    if ("reply" in first) {
      outcome.then(
        () => undefined,
        () => undefined,
      );
      this.#options.log.log("launch.claimed", {});
      return first.reply;
    }
    if (first.result.kind === "refused") {
      this.#refused("claim", first.result.reason);
      throw answer(first.result.reason);
    }
    throw refusal();
  }

  async #attach(params: JsonObject, context: RpcContext): Promise<unknown> {
    const outcome = await this.host.attach(params);
    if (outcome.kind === "refused") {
      this.#refused("attach", outcome.reason);
      throw answer(outcome.reason);
    }
    this.#attachments.set(context.connection, outcome.attachment);
    this.#options.log.log("launch.attached", {});
    return outcome.reply;
  }

  async #report(method: ReportMethod, params: JsonObject, context: RpcContext): Promise<unknown> {
    const attachment = this.#attachments.get(context.connection);
    if (attachment === undefined) {
      this.#refused("report", "not_attached");
      throw refusal();
    }
    const outcome = await this.host.report(attachment, method, params);
    if (outcome.kind === "refused") {
      this.#refused("report", outcome.reason);
      throw answer(outcome.reason);
    }
    if (outcome.ended) this.#attachments.delete(context.connection);
    if (outcome.folder !== undefined) {
      this.#options.log.log("launch.folder_refused", { stage: "shim", reason: outcome.folder });
    }
    this.#changed(attachment.space);
    if (method === SHIM_METHODS.started) this.#watchMatch(attachment.space, attachment.launch);
    return {};
  }

  /** Drops reference matches whose agent never started within the windows. */
  #pruneMatches(): void {
    const limit = CLAIM_WINDOW_MS + MATCH_WINDOW_MS;
    for (const [id, kept] of this.#matches) {
      if (performance.now() - kept.at > limit) this.#matches.delete(id);
    }
  }

  /**
   * Codex's reference match, from the agent's start for two minutes: the thread ID of
   * the session file that names this launch's folder and reference becomes the launch's `thread`
   * evidence. No match leaves the launch as its shim's reports make it: no native ID, no Resume.
   */
  #watchMatch(space: string, launch: string): void {
    const kept = this.#matches.get(launch);
    if (kept === undefined) return;
    const until = performance.now() + MATCH_WINDOW_MS;
    const look = (): void => {
      if (this.#stopped || this.#matches.get(launch) !== kept) return;
      let thread: string | undefined;
      try {
        thread = kept.match.look((this.#options.now ?? Date.now)());
      } catch {
        thread = undefined;
      }
      if (thread !== undefined || kept.match.settled || performance.now() > until) {
        this.#matches.delete(launch);
        this.#options.log.log("launch.native_id", {
          source: "reference_match",
          result: thread === undefined ? "none" : "matched",
        });
        if (thread === undefined) return;
        const found = thread;
        void this.#machineOf(kept.space, kept.copy)
          .then((machine) =>
            machine?.report(launch, { kind: "evidence", evidence: { thread: found } }),
          )
          .then(() => {
            this.#changed(space);
          })
          .catch(() => {
            this.#failed("match", undefined);
          });
        return;
      }
      const timer = setTimeout(() => {
        this.#timers.delete(timer);
        look();
      }, MATCH_POLL_MS);
      timer.unref();
      this.#timers.add(timer);
    };
    look();
  }

  /** The space's machine and store, made once per writer, with that writer's recovery. */
  async #space(space: string, only?: SpaceWriterHandle): Promise<Launching | undefined> {
    const served = this.#options.spaces().find((s) => s.id === space && isOpen(s));
    const writer = served?.writer;
    if (served === undefined || writer === undefined) return undefined;
    if (only !== undefined && writer !== only) return undefined;
    const known = this.#hosted.get(space);
    if (known?.writer === writer) return known.made;
    const made = this.#make(space, served);
    this.#hosted.set(space, { writer, made });
    made.then(
      ({ machine }) => this.#recover(space, served, machine),
      () => {
        if (this.#hosted.get(space)?.made === made) this.#hosted.delete(space);
      },
    );
    return made;
  }

  /**
   * Ends every launch the space holds open from before its last claim or restore in place, which a
   * backup brought back, before the space is served (LaunchMachine.endRestored).
   */
  async settleRestored(space: OpeningSpace): Promise<void> {
    const restored = await readRestoredLaunches(space.reader);
    if (restored.size === 0) return;
    const { machine } = await this.#make(space.id, { writer: space.writer });
    for (const id of restored) {
      const after = await machine.endRestored(id);
      if (after !== undefined && isOpenLaunch(after))
        throw new Error("A restored launch did not end");
    }
  }

  async #make(space: string, served: Pick<ServedSpace, "writer" | "copy">): Promise<Launching> {
    const writer = served.writer;
    if (writer === undefined) throw new Error("The space has no writer");
    const { machine: id, now, elapsed } = this.#options;
    // `created_by = user`. The launch path writes as the space's human, in a scope of
    // its own.
    const human = await writer.actor("human", "user");
    const store = new SpaceExecutionStore({
      writer,
      spaceId: space,
      credential: {
        scope_id: `launch:${id}`,
        principal_id: human,
        actor_kind: "human",
        machine_id: id,
        origin: "ui",
      },
    });
    const machine = new LaunchMachine({
      store,
      machine: id,
      steps: { dispatch: (intent) => this.#dispatchStep(intent) },
      recovery: {
        observe: (intent) => this.host.observe(intent, served.copy),
        // T3's one repeat with the same key, only under the grant the launch was dispatched with.
        grant: () => this.#options.t3?.grant() ?? Promise.resolve(undefined),
        replay: (intent) =>
          this.#options.t3?.replay(intent) ?? Promise.resolve({ kind: "refused" }),
      },
      ...(now === undefined ? {} : { now }),
      ...(elapsed === undefined ? {} : { elapsed }),
    });
    return { machine, store, copy: served.copy };
  }

  /**
   * The route's external call. Terminal only so far: right before the launch the folder is
   * resolved again; a folder that no longer resolves fails the launch before anything
   * external, with the folder's own reason as the launch's. Then the environment's
   * snapshot is brought up to date (before the terminal, so the claim never waits for a
   * shell), the ticket is issued with the folder's check, and the terminal adapters start the
   * terminal in that folder by their acceptance rules.
   */
  async #dispatchStep(intent: LaunchIntent): Promise<DispatchOutcome> {
    switch (intent.route) {
      case "terminal":
        return this.#dispatchTerminal(intent);
      case "link":
        return this.#dispatchLink(intent);
      case "clipboard":
        // Copy: the page copies the pointer brief in the person's click. The launch is
        // Dispatched at once and Confirmed once an agent reads its task by its reference.
        return { kind: "accepted" };
      case "t3-mcp":
        // T3's idle-thread create under the grant Dispatching recorded (t3-route.ts).
        return this.#options.t3?.dispatch(intent) ?? { kind: "refused" };
      default:
        return { kind: "refused" };
    }
  }

  /**
   * A link route's one external call (`claude-cli://`): the folder resolved again
   * right before, the URL with that folder and the click's brief, each value
   * encoded once, opened through the OS's opener. Each opener outcome is a defined state: opened
   * is Dispatched, a definite "nothing opened" Failed, anything else Unknown ("it may have
   * opened"); a fallback opener runs only when the one before never started (opener.ts).
   */
  async #dispatchLink(intent: LaunchIntent): Promise<DispatchOutcome> {
    const pending = this.#links.get(intent.id);
    this.#links.delete(intent.id);
    // The click's brief is gone (a restart between the click and its dispatch): nothing opens.
    if (pending === undefined) return { kind: "refused", reason: "cancelled" };
    const where = this.#checked(
      pending.folder,
      await this.resolveFolder(pending.space, pending.folder),
    );
    if (where.status === "failed") {
      this.#options.log.log("launch.folder_refused", { stage: "dispatch", reason: where.reason });
      return { kind: "refused", reason: where.reason };
    }
    if (isUncPath(where.folder)) {
      this.#log("launch.unavailable", "unc");
      return { kind: "refused", reason: "cancelled" };
    }
    const url = expandUrl(pending.url, { cwd: where.folder, brief: pending.brief });
    const opened = await openUrl(url, await this.#openerOptions());
    this.#options.log.log("launch.opener", { opener: opened.opener, result: opened.result });
    switch (opened.result) {
      case "opened":
        // A best-effort app's link records the identity of the folder it named: the bridge's
        // binding confirms the launch only from that folder.
        return pending.confirmFolder
          ? { kind: "accepted", evidence: { folder_id: identityKey(where.identity) } }
          : { kind: "accepted" };
      case "unknown":
        return { kind: "unknown" };
      default:
        return { kind: "refused" };
    }
  }

  /**
   * A dispatch's resolution, failed as `folder_changed` when it found another directory than the
   * one whose marker the click checked: it was replaced at its path in between.
   */
  #checked(folder: PlanFolder | null, where: FolderResolution): FolderResolution {
    if (where.status !== "ok" || folder?.at === undefined) return where;
    return identityKey(where.identity) === folder.at
      ? where
      : { status: "failed", reason: "folder_changed" };
  }

  async #dispatchTerminal(intent: LaunchIntent): Promise<DispatchOutcome> {
    const record = this.host.record(intent.id);
    if (record === undefined) return { kind: "refused" };
    const where = this.#checked(
      record.plan.folder,
      await this.resolveFolder(record.space, record.plan.folder),
    );
    if (where.status === "failed") {
      this.#options.log.log("launch.folder_refused", { stage: "dispatch", reason: where.reason });
      // No ticket was issued and nothing started: nothing more can come from its machine state.
      this.host.release(intent.id);
      return { kind: "refused", reason: where.reason };
    }
    // `via_login_shell`: the person's login shell runs now, in the task's folder, and its
    // environment is this launch's base. The agent still starts directly from the shim, after its
    // folder check and the environment scrub: no profile runs between them.
    const loginShell = record.plan.loginShell === true && this.#options.platform !== "win32";
    const fresh = loginShell
      ? await this.environment.inFolder(where.folder, where.check).catch(() => undefined)
      : undefined;
    // What it gave, for its claims: a failed one means the stored snapshot, brought up to date.
    if (loginShell) this.#keepFresh(intent.id, fresh);
    if (fresh === undefined) await this.environment.prepare().catch(() => undefined);
    // Codex's reference match: what its home's session folders hold before anything
    // can start, so only newer files are ever read.
    const match = record.plan.match;
    if (match !== undefined) {
      this.#pruneMatches();
      this.#matches.set(intent.id, {
        space: record.space,
        copy: record.copy,
        match: new ReferenceMatch(
          match.home,
          { folder: where.folder, reference: intent.reference, platform: this.#options.platform },
          (this.#options.now ?? Date.now)(),
        ),
        at: performance.now(),
      });
    }
    let ticket = this.host.issueTicket(intent.id, { path: where.folder, check: where.check });
    const tickets: TicketControl = {
      current: () => ticket,
      claimed: () => this.host.ticketSpent(intent.id),
      replace: () => {
        const next = this.host.replaceTicket(intent.id);
        if (next !== undefined) ticket = next;
        return next;
      },
    };
    const start =
      this.#options.terminal ?? ((s) => this.#startTerminal(s.intent, s.folder, s.tickets));
    return start({ intent, ticket, plan: record.plan, folder: where.folder, tickets });
  }

  /** Drops the via_login_shell bases past the claim window: no claim can use them any more. */
  #pruneFresh(): void {
    const now = performance.now();
    for (const [id, kept] of this.#fresh) {
      if (now - kept.at > CLAIM_WINDOW_MS) this.#fresh.delete(id);
    }
  }

  /**
   * Keeps what a via_login_shell launch's snapshot gave for its claims: the base, or undefined when
   * the snapshot failed (its claims then take the stored one). Past FRESH_MAX live ones it keeps
   * none more, and that launch's claim takes its snapshot itself (#baseFor): nothing live is dropped.
   */
  #keepFresh(launch: string, base: AgentBase | undefined): void {
    this.#pruneFresh();
    if (this.#fresh.size < FRESH_MAX || this.#fresh.has(launch)) {
      this.#fresh.set(launch, { base, at: performance.now() });
    }
  }

  /**
   * The base a claim builds the agent's environment from. A via_login_shell launch gets the base
   * its dispatch step took in its folder (or, when that snapshot failed, the stored one, as the
   * fallback). When its dispatch's result is not here at all (a restart between the dispatch and
   * the claim, or no room), the claim takes the snapshot again in the launch's resolved folder: a
   * launch never silently runs without its folder's environment.
   */
  async #baseFor(launch: string): Promise<AgentBase> {
    this.#pruneFresh();
    const kept = this.#fresh.get(launch);
    if (kept !== undefined) return kept.base ?? this.environment.base();
    const record = this.host.record(launch);
    if (
      record?.plan.loginShell === true &&
      record.folder !== undefined &&
      this.#options.platform !== "win32"
    ) {
      const fresh = await this.environment
        .inFolder(record.folder.path, record.folder.check)
        .catch(() => undefined);
      this.#keepFresh(launch, fresh);
      if (fresh !== undefined) return fresh;
    }
    return this.environment.base();
  }

  /** The terminal adapters' start, with each terminal tried logged by its words. */
  async #startTerminal(
    intent: LaunchIntent,
    folder: string,
    tickets: TicketControl,
  ): Promise<DispatchOutcome> {
    const { platform } = this.#options;
    const session = await this.environment.session().catch(() => ({}));
    if (platform !== "win32") {
      const base =
        this.#fresh.get(intent.id)?.base ?? (await this.environment.base().catch(() => undefined));
      if (base?.kind === "user") this.#personEnv = base.env;
    }
    const env = terminalEnvironment(this.#options.env, session, platform);
    const { outcome, attempts, scoped, terminal } = await this.terminals.start({
      launch: intent.id,
      folder,
      tickets,
      env,
      session,
    });
    for (const attempt of attempts) {
      this.#options.log.log("launch.terminal", {
        app: attempt.app,
        ...(attempt.kind === undefined ? {} : { kind: attempt.kind }),
        result: attempt.result,
        ...(attempt.error === undefined ? {} : { error: attempt.error }),
        ...(typeof attempt.code === "number" ? { code: attempt.code } : {}),
        scoped,
        ...(terminal === undefined || attempt.result !== "dispatched"
          ? {}
          : { source: terminal.source }),
      });
    }
    // The receipt names the terminal and why it was chosen.
    if (outcome.kind === "accepted" && terminal !== undefined) {
      return {
        ...outcome,
        evidence: {
          ...outcome.evidence,
          terminal: terminal.app,
          terminal_source: terminal.source,
        },
      };
    }
    return outcome;
  }

  async #recover(space: string, served: ServedSpace, machine: LaunchMachine): Promise<void> {
    const t0 = performance.now();
    const writer = served.writer;
    try {
      const left = await machine.recover();
      this.#options.log.log("launch.recovered", {
        space,
        open: left.length,
        ms: Math.round(performance.now() - t0),
      });
      // What recovery finalized from exit.json, or found gone, leaves machine state now.
      await this.host.check();
    } catch (error) {
      // A space that closed meanwhile takes its writer with it: its next open recovers again.
      if (this.#stillOpen(space, writer)) this.#failed("recover", error);
    }
  }

  /** Whether the space is still open with the writer a call started on. */
  #stillOpen(space: string, writer: unknown): boolean {
    return this.#options.spaces().some((s) => s.id === space && isOpen(s) && s.writer === writer);
  }

  #refused(method: "claim" | "attach" | "report", reason: HostRefusal): void {
    this.#options.log.log("launch.refused", { method, reason });
  }

  #failed(stage: "recover" | "sweep" | "check" | "dispatch" | "match", error: unknown): void {
    const code = errorCode(error);
    this.#options.log.log("launch.failed", {
      stage,
      type: errorType(error),
      ...(code === undefined ? {} : { code }),
    });
  }
}

/**
 * Where a click's words went, as the launch it got says: an Open route's words are its request only
 * when the launch names their note. A second click that got the launch of an earlier one
 * leaves them a note of the person's.
 */
function composerOf(
  kind: BriefComposer,
  note: string | undefined,
  intent: LaunchIntent,
): BriefComposer {
  if (kind !== "request") return kind;
  if (note === undefined) return "none";
  return intent.evidence.request === note ? "request" : "note";
}

/** A run a Continue opens again, as checked before anything stops: its conversation and folder. */
interface Continued {
  readonly run: RunRecord;
  readonly conversation: string;
  /** The identity of the folder it worked in (`identityKey`). */
  readonly folder: string;
}

/** What Continue needs of the background runs (RunService). */
interface ContinueRuns {
  read(space: string, run: string): Promise<RunRecord | undefined>;
  continuable(run: RunRecord): Promise<Continuable>;
  stopped(space: string, run: string): Promise<RunRecord | undefined>;
}

/** Why a Continue opened nothing, in the person's words. Nothing was stopped, unless it says so. */
const CONTINUE_REFUSED = {
  instance: "This run was another agent app's. Nothing was stopped or opened.",
  conversation: "This run's agent did not name its conversation, so there is none to continue.",
  machine: "This run worked on another computer: its conversation is there.",
  folder: "This run did not record the folder it worked in, so its conversation is not opened.",
  home: "This agent app uses another account now than the run did, and the run's conversation is kept in the other. Nothing was stopped or opened.",
  folder_moved:
    "This task's folder is not the one the run worked in, so its conversation is not opened there. Nothing was stopped or opened.",
  not_stopped: "The run did not end, so its conversation was not opened. Stop it, then continue.",
} as const;

function continueRefused(why: keyof typeof CONTINUE_REFUSED): AppError {
  return new AppError({
    code: "invalid_input",
    message: CONTINUE_REFUSED[why],
    data: { field: "run", reason: why },
  });
}

/** The brief of a conversation that opens again: none, which the launch records by its hash. */
const NO_BRIEF: Brief = {
  status: "ok",
  text: "",
  hash: createHash("sha256").update("", "utf8").digest("hex"),
  composer: "none",
  composerText: undefined,
  removed: false,
};
const noBrief = (): Brief => NO_BRIEF;

const isOpen = (space: ServedSpace): boolean =>
  space.state === "open" && space.writer !== undefined && space.id !== undefined;

/** The environment a start without one gets: this machine's account. */
function defaultEnvironment(options: LaunchServiceOptions): EnvironmentSource {
  const fixed = options.baseEnv;
  if (fixed !== undefined) {
    return {
      prepare: () => Promise.resolve(),
      base: () => Promise.resolve({ kind: "service", env: fixed() }),
      inFolder: () => Promise.resolve(undefined),
      session: () => Promise.resolve({}),
    };
  }
  const { log } = options;
  return new UserEnvironment({
    platform: options.platform,
    serviceEnv: options.env,
    stateDir: options.stateDir,
    home: options.home ?? options.stateDir,
    log: (event, fields) => {
      if (event === "launch.env_snapshot") {
        log.log("launch.env_snapshot", fields);
      } else if (event === "launch.env_registry") {
        log.log("launch.env_registry", fields);
      }
    },
  });
}

/**
 * The product's command a terminal runs (`{shim}`), so the shim is the service's own
 * build: for a service run from source (`pnpm ttasks serve`), the Node that runs it with its entry
 * script; otherwise the install's stable launcher in its command folder (`ttasks`, `ttasks.exe`),
 * which follows the current version. Undefined when neither is there: a terminal launch is then
 * refused before anything starts.
 */
export function defaultShimCommand(
  options: Pick<LaunchServiceOptions, "commandFolder" | "platform">,
  argv: readonly string[] = process.argv,
  execPath: string = process.execPath,
): readonly string[] | undefined {
  const entry = argv[1];
  const source =
    entry !== undefined && isAbsolute(entry) && entry.endsWith(".ts") && existsSync(entry);
  if (source) return [execPath, entry];
  const bin = options.commandFolder;
  if (bin === undefined) return undefined;
  const launcher = join(bin, options.platform === "win32" ? `${PRODUCT_ID}.exe` : PRODUCT_ID);
  return existsSync(launcher) ? [launcher] : undefined;
}

/** A PATH's absolute entries (Windows: `Path` in any case, `;`-separated). */
function pathEntries(env: Env, platform: NodeJS.Platform): string[] {
  const value =
    platform === "win32"
      ? Object.entries(env).find(([name]) => name.toUpperCase() === "PATH")?.[1]
      : env["PATH"];
  return (value ?? "")
    .split(platform === "win32" ? ";" : ":")
    .filter((entry) => entry !== "" && isAbsolute(entry));
}

/** Windows: the variables a system helper (reg.exe) needs, and nothing else of the service's. */
function helperEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && ["SYSTEMROOT", "WINDIR"].includes(key.toUpperCase())) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Windows: the folder where Windows keeps the account's app execution aliases (Windows Terminal's
 * `wt.exe`, for detection). Read only; TTasks never writes there.
 */
function windowsAppsOf(env: Env): string | undefined {
  // eslint-disable-next-line no-restricted-syntax -- where Windows keeps app aliases, never a path TTasks writes
  const name = "LOCALAPPDATA";
  const local = Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1];
  return local === undefined || !win32.isAbsolute(local)
    ? undefined
    : win32.join(local, "Microsoft", "WindowsApps");
}

/** A terminal's or a thread's name: a task's reference and title, a project's or the space's title. */
function shownName(task: { readonly ref: string; readonly title: string }): string {
  const title = sanitiseTitle(task.title);
  return (/^[A-Z]/u.test(task.ref) ? `${task.ref} ${title}` : title).trim();
}

// The terminal route's start: the chain of this machine's terminals, each command
// line built with the launch's ticket, wrapped in a transient scope on Linux, started by the
// spawner, and judged by its adapter's acceptance rule (accept.ts).
//
// Linux scopes: the first launch after a start probes `systemd-run --user --scope … true`;
// when the probe fails, or there is no systemd-run, terminals start detached in a session
// of their own instead (`setsid`), and doctor will say a restart may end them.
// Windows: Windows Terminal's client is a normal child (it hands off at once, and the tab belongs
// to Windows Terminal, as measured); the console's starter is a hidden normal child too,
// and the shim it starts through ShellExecute gets a console of its own, outside the service's
// kill-on-close job (libuv's job lets a child's children break away silently).
// macOS: Ghostty starts in a session of its own, and the service's LaunchAgent abandons its process
// group; Terminal is started by LaunchServices, never as the service's child. Neither needs a scope.
import { posix } from "node:path";
import { envVar } from "@ttasks/brand";
import type { TerminalSettings } from "../sections.ts";
import {
  acceptTerminal,
  osSpawner,
  type Attempt,
  type BuiltCommand,
  type Spawner,
  type TicketControl,
} from "./accept.ts";
import {
  openerUnit,
  SCOPE_UNIT,
  scopeCommand,
  scopeProbe,
  scopeUnit,
  terminalCommand,
  type AdapterApp,
} from "./commands.ts";
import {
  installedTerminals,
  terminalChoice,
  type ChainEntry,
  type TerminalChoice,
  type TerminalHost,
  type TerminalSource,
} from "./detect.ts";
import type { DispatchOutcome } from "../machine.ts";

/** How long the scope probe may take. */
export const SCOPE_PROBE_MS = 5_000;

export interface TerminalLauncherOptions {
  readonly platform: NodeJS.Platform;
  readonly settings: TerminalSettings;
  /** The install ID, for scope unit names. */
  readonly install: string;
  /**
   * The product's own command, absolute program first: the stable launcher (`<root>/bin/ttasks`),
   * or `node <entry>` for a service run from source. `shim <ticket>` follows it.
   */
  readonly shimCommand: readonly string[] | undefined;
  /**
   * Detection's view of this machine, with the session's variables, the person's PATH and, on
   * Windows, the default terminal setting read now. `offered`: it must also answer which terminals
   * a person can choose, not only what the choice needs.
   */
  readonly host: (
    session: Readonly<Record<string, string>>,
    offered: boolean,
  ) => TerminalHost | Promise<TerminalHost>;
  /**
   * Whether the program a command runs is there, right before its spawn, without blocking the
   * service (detect.ts fileProbe). Default: the host's answer.
   */
  readonly executable?: (path: string) => Promise<boolean>;
  /** `systemd-run`, absolute, or undefined (no user manager, or not Linux). */
  readonly systemdRun: string | undefined;
  /**
   * macOS's Terminal: the start file of a launch, in its own private folder (records.ts). Without
   * it Terminal cannot be started.
   */
  readonly startFile?: (launch: string) => string;
  /** `true`, absolute, for the scope probe. */
  readonly trueProgram?: string;
  readonly spawn?: Spawner;
  readonly watchMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface TerminalStartInput {
  /** The launch's ID: the scope's unit name carries it. */
  readonly launch: string;
  /** The folder resolved right before the launch: the terminal's working directory. */
  readonly folder: string;
  readonly tickets: TicketControl;
  /** The terminal's environment (environment.ts terminalEnvironment). */
  readonly env: Readonly<Record<string, string>>;
  /** The session layer now (Linux), for detection's TERMINAL. */
  readonly session: Readonly<Record<string, string>>;
}

export class TerminalLauncher {
  readonly #o: TerminalLauncherOptions;
  readonly #spawn: Spawner;
  #settings: TerminalSettings;
  /** The scope probe's answer, once per start of the service. */
  #scopes: Promise<boolean> | undefined;

  constructor(options: TerminalLauncherOptions) {
    this.#o = options;
    this.#settings = options.settings;
    this.#spawn = options.spawn ?? osSpawner;
  }

  /** machine.toml's `[terminal]` as the next launch uses it. */
  get settings(): TerminalSettings {
    return this.#settings;
  }

  /** The person chose another terminal: the next launch and doctor use it. */
  set settings(next: TerminalSettings) {
    this.#settings = next;
  }

  /**
   * Whether a terminal launch can start at all: the product's command is known. Which terminal
   * opens is decided at the launch (the terminal chain).
   */
  ready(): boolean {
    return this.#o.shimCommand !== undefined;
  }

  /** Whether terminals go into transient scopes (Linux, with a working user manager). */
  scopes(env: Readonly<Record<string, string>>): Promise<boolean> {
    this.#scopes ??= this.#probe(env);
    return this.#scopes;
  }

  /**
   * `argv` for a program the service starts that must outlive it, an OS opener and what it opens:
   * on Linux in a transient scope of its own when scopes work here, outside the service's unit,
   * whose stop or update ends every process in it. Elsewhere as it is: the spawner detaches it.
   */
  async outside(
    env: Readonly<Record<string, string>>,
    argv: readonly string[],
  ): Promise<readonly string[]> {
    const run = this.#o.systemdRun;
    const unit = openerUnit(this.#o.install);
    if (run === undefined || !SCOPE_UNIT.test(unit) || !(await this.scopes(env))) return argv;
    return scopeCommand(run, unit, argv);
  }

  async #probe(env: Readonly<Record<string, string>>): Promise<boolean> {
    const run = this.#o.systemdRun;
    if (this.#o.platform !== "linux" || run === undefined) return false;
    try {
      const started = await this.#spawn({
        argv: scopeProbe(run, this.#o.trueProgram ?? "/bin/true"),
        cwd: "/",
        env,
        detached: true,
      });
      const exit = await Promise.race([
        started.exited,
        new Promise<undefined>((resolve) => {
          setTimeout(() => {
            resolve(undefined);
          }, SCOPE_PROBE_MS).unref();
        }),
      ]);
      // A probe that did not answer in time is ended, with what it started: no scopes.
      if (exit === undefined) started.stop();
      return exit?.code === 0;
    } catch {
      return false;
    }
  }

  /** The choice a launch now would make: settings over what this machine has now (doctor). */
  async choose(session: Readonly<Record<string, string>>): Promise<TerminalChoice> {
    return terminalChoice(this.#settings, await this.#o.host(session, false));
  }

  /** The choice a launch now would make, and the terminals a person can choose from here. */
  async options(
    session: Readonly<Record<string, string>>,
  ): Promise<{ choice: TerminalChoice; installed: AdapterApp[] }> {
    const settings = this.#settings;
    const host = await this.#o.host(session, true);
    return {
      choice: terminalChoice(settings, host),
      installed: installedTerminals(settings, host),
    };
  }

  /**
   * Starts the launch's terminal by the chain and the acceptance rules. `terminal` is the one that
   * was Dispatched, with why it was in the chain.
   */
  async start(input: TerminalStartInput): Promise<{
    outcome: DispatchOutcome;
    attempts: Attempt[];
    scoped: boolean;
    terminal?: { app: AdapterApp; source: TerminalSource };
  }> {
    const product = this.#o.shimCommand;
    if (product === undefined || product.length === 0) {
      return { outcome: { kind: "refused", reason: "refused" }, attempts: [], scoped: false };
    }
    const scoped = await this.scopes(input.env);
    const host = await this.#o.host(input.session, false);
    const settings = this.#settings;
    const chain = terminalChoice(settings, host).chain;
    const run = this.#o.systemdRun;
    const installHome = input.env[envVar("HOME")];
    const startFile = this.#o.startFile?.(input.launch);
    const build = (entry: ChainEntry, ticket: string, attempt: number) => {
      const command = this.#command(settings, entry, [...product, "shim", ticket], {
        ...(startFile === undefined ? {} : { startFile }),
        ...(installHome === undefined ? {} : { installHome }),
      });
      if ("refused" in command) return command;
      const program = command.program ?? command.argv[0] ?? "";
      const argv =
        scoped && run !== undefined
          ? scopeCommand(run, scopeUnit(this.#o.install, input.launch, attempt), command.argv)
          : command.argv;
      const built: BuiltCommand = { ...command, argv, program };
      return built;
    };
    const result = await acceptTerminal({
      chain,
      build,
      ready: (program) => this.#found(host, program),
      spawn: this.#spawn,
      tickets: input.tickets,
      cwd: input.folder,
      env: input.env,
      ...(this.#o.watchMs === undefined ? {} : { watchMs: this.#o.watchMs }),
      ...(this.#o.sleep === undefined ? {} : { sleep: this.#o.sleep }),
    });
    // The last attempt is the one that ended the chain; it was Dispatched when the outcome is not
    // a refusal. Each adapter is in the chain once.
    const last = result.attempts.at(-1);
    const used =
      result.outcome.kind === "refused" || last === undefined
        ? undefined
        : chain.find((entry) => entry.app === last.app);
    return {
      ...result,
      scoped,
      ...(used === undefined ? {} : { terminal: { app: used.app, source: used.source } }),
    };
  }

  /**
   * Whether a launch now would find a terminal to start: one of the chain whose command builds
   * and whose program is here, as start tries them. Where none is, Open takes another route.
   */
  async startable(session: Readonly<Record<string, string>>): Promise<boolean> {
    const product = this.#o.shimCommand;
    if (!this.ready() || product === undefined || product.length === 0) return false;
    const host = await this.#o.host(session, false);
    const settings = this.#settings;
    // Built to be looked at only: nothing is written or started, so the start file is a name.
    const startFile = this.#o.startFile?.("la_check");
    for (const entry of terminalChoice(settings, host).chain) {
      const command = this.#command(
        settings,
        entry,
        [...product, "shim", "ticket"],
        startFile === undefined ? {} : { startFile },
      );
      if ("refused" in command) continue;
      if (await this.#found(host, command.program ?? command.argv[0] ?? "")) return true;
    }
    return false;
  }

  #command(
    settings: TerminalSettings,
    entry: ChainEntry,
    shim: readonly string[],
    extra: { startFile?: string; installHome?: string } = {},
  ) {
    return terminalCommand({
      ...extra,
      app: entry.app,
      program: entry.program,
      shim,
      platform: this.#o.platform,
      window: settings.window,
      ...(settings.custom === undefined ? {} : { custom: settings.custom }),
      ...(entry.linkKind === undefined ? {} : { linkKind: entry.linkKind }),
    });
  }

  async #found(host: TerminalHost, program: string): Promise<boolean> {
    return (
      (this.#o.platform === "win32" || posix.isAbsolute(program)) &&
      (this.#o.executable === undefined
        ? host.executable(program)
        : await this.#o.executable(program))
    );
  }
}

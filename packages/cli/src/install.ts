// `ttasks install --finish [--created <path>]... [--sample]`:
// the install scripts' hand-over to the version they have verified and renamed into
// `<root>/versions/<v>/`, run through that version's own version-local launcher. Authenticity was
// settled by the script before anything from the archive ran; this is the
// functional half:
//   1. the install it belongs to is checked: a separate install whose root the launcher named, a
//      umask that leaves the person's own bits, and a state folder no other user can change,
//   2. the self-test: doctor's integrity and runtime rows and the candidate's checks, named as it
//      starts and again after a minute, since it has no limit; printed as doctor prints them when
//      one fails, else said in one line. Any failure stops here, and current stays as it was. It
//      checks the version, not whether bin holds both stable launchers yet: an install cut off
//      between them is finished by the next step, never refused by this one,
//   3. only then the switch (service's finishInstall): update.lock, current, the stable command,
//      install.json with what the installer created,
//   4. the stable command, and for the daily install `ttasks service install --yes`; a separate
//      install only names it,
//   5. when this install's service runs another version, the last lines say so and name the
//      restart. A person at a terminal is asked once whether to restart it now: a restart ends
//      background runs, so it never happens unasked,
//   6. with --sample, a test or rehearsal build makes two spaces to try it on: the test sample
//      "Sample" in <spaces>/sample and the demo "Maren" in <spaces>/maren, each unless its folder is
//      there already; a release build carries neither and refuses --sample before the self-test,
//   7. the daily install's first install opens the window, as its Start menu or app grid entry
//      does. An update or a repair opens nothing.
// It loads the service's install code, and with it storage, only for this command.
import { existsSync, readdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { CLI_NAME, DEMO_FOLDER, PRODUCT_NAME, SAMPLE_FOLDER } from "@ttasks/brand";
import { labelledRows, terminalStyle, wrapLine, type TerminalStyle } from "@ttasks/brand/terminal";
import { makeDir } from "@ttasks/files";
import { shellLine } from "@ttasks/launch";
import type { ServiceInstalled } from "@ttasks/service/install";
import { hostFacts, shownPaths, type Layout } from "@ttasks/service/paths";
import type { Globals } from "./args.ts";
import { candidateRows, versionChecks, type Check } from "./doctor.ts";
import { homeOf, type Io } from "./io.ts";
import { openCommand, type OpenOptions } from "./open.ts";
import { laidOut, printError, printUsage } from "./output.ts";
import { loadSample } from "./sample.ts";
import { windowApp } from "./window.ts";

/** When a person who waits for the self-test hears that it still runs, and how to stop it. */
const STILL_TESTING_MS = 60_000;

const INSTALL_USAGE = `${CLI_NAME} install --finish [--created <path>]... [--sample]: the install scripts run it, through the new version's own launcher.`;

function parse(args: readonly string[]): { created: string[]; sample: boolean } | undefined {
  const created: string[] = [];
  let finish = false;
  let sample = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const value = args[i + 1];
    if (arg === "--finish" && !finish) finish = true;
    else if (arg === "--sample" && !sample) sample = true;
    else if (arg === "--created" && value !== undefined) {
      created.push(value);
      i += 1;
    } else return undefined;
  }
  return finish ? { created, sample } : undefined;
}

/** A space to try the build on: its folder, and whether this install made it or found it there. */
type SampleMade =
  | { readonly folder: string; readonly made: boolean }
  | { readonly folder: string; readonly failed: string };

/**
 * Makes the test sample "Sample" in `<spaces>/sample` and the demo in `<spaces>/maren`, each as
 * this machine's own with history up to now, where the service would make a new space. A folder of
 * either name that is there already, whoever made it, stays as it is.
 */
async function makeSamples(
  generator: NonNullable<typeof loadSample>,
  layout: Pick<Layout, "spaces" | "state">,
  io: Pick<Io, "platform" | "env">,
  version: string,
): Promise<SampleMade[]> {
  const failed = (folder: string, error: unknown): SampleMade => ({
    folder,
    failed: error instanceof Error ? error.message : String(error),
  });
  let sample: Awaited<ReturnType<typeof generator>>;
  try {
    sample = await generator();
  } catch (error) {
    return [failed(layout.spaces, error)];
  }
  const { seedDemo, seedMira } = sample;
  const spaces = [
    { folder: SAMPLE_FOLDER, seed: seedMira, options: { name: "Sample" } },
    { folder: DEMO_FOLDER, seed: seedDemo, options: {} },
  ];
  const made: SampleMade[] = [];
  for (const space of spaces) {
    const folder = join(layout.spaces, space.folder);
    if (existsSync(folder)) {
      made.push({ folder, made: false });
      continue;
    }
    try {
      const { newSpaceFolderProblem } = await import("@ttasks/service/new-space");
      const problem = await newSpaceFolderProblem(folder, io.platform, io.env);
      if (problem !== undefined) {
        made.push({ folder, failed: problem });
        continue;
      }
      const { loadOrCreateMachine } = await import("@ttasks/service/machine");
      makeDir(layout.spaces);
      const { machine } = loadOrCreateMachine(layout.state, io.platform);
      await space.seed(layout.spaces, {
        ...space.options,
        now: Date.now(),
        fresh: true,
        machine,
        appVersion: version,
      });
      made.push({ folder, made: true });
    } catch (error) {
      made.push(failed(folder, error));
    }
  }
  return made;
}

/** Removes the layout's `<state>/tmp` and `<state>` when this run made them and they are empty again. */
function removeIfMade(layout: Pick<Layout, "state" | "tmp">): void {
  for (const dir of [layout.tmp, layout.state]) {
    try {
      if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
    } catch {
      // Something else is in it now: it stays.
    }
  }
}

export async function installCommand(
  io: Io,
  globals: Globals,
  args: readonly string[],
  options: OpenOptions,
): Promise<number> {
  const { versionFolder } = options;
  const parsed = parse(args);
  if (parsed === undefined) return printUsage(io, globals.json, INSTALL_USAGE, "install");
  if (parsed.sample && loadSample === undefined) {
    return printError(io, globals.json, {
      code: "invalid_input",
      message:
        "This is a release, which makes no sample space: --sample is for a test or rehearsal build. Nothing was installed.",
    });
  }
  if (versionFolder === undefined) {
    return printUsage(
      io,
      globals.json,
      `${CLI_NAME} install --finish runs in a version folder, through its own launcher. From source there is nothing to install.`,
      "install",
    );
  }
  const install = await import("@ttasks/service/version-install");
  const facts = hostFacts(io.env, io.platform);
  let target: ReturnType<typeof install.installTarget>;
  try {
    target = install.installTarget(versionFolder, facts);
    // Before the self-test writes into `<state>/tmp`: the umask and the state folder.
    install.refuseBeforeFinish(target, io.platform);
  } catch (error) {
    if (error instanceof install.InstallError) {
      io.stderr(laidOut(io, "stderr", `${error.message}\n`));
      return error.exitCode;
    }
    throw error;
  }
  const state = target.layout.state;
  const stateExisted = existsSync(state);

  const { selfTestLine } = await import("@ttasks/service/candidate");
  const tell = (line: string): void => {
    if (!globals.json) io.stderr(laidOut(io, "stderr", `${line}\n`));
  };
  tell(selfTestLine(target.version));
  const still = setTimeout(() => {
    tell(
      "The self-test is still running, as it can on a slow or busy computer. Ctrl+C stops the install and changes nothing.",
    );
  }, STILL_TESTING_MS);
  let checks: Check[];
  try {
    checks = [
      ...(await versionChecks(io, versionFolder, undefined, { launchers: false })),
      ...(await candidateRows(io, versionFolder, true, state)),
    ];
  } finally {
    clearTimeout(still);
  }
  const failed = checks.some((check) => check.status === "fail");
  const style = terminalStyle(io.tty.stdout, io.env, io.columns);
  if (failed && !globals.json) {
    io.stdout(`Self-test of ${PRODUCT_NAME} ${target.version} (${target.manifest.build}):\n`);
    for (const check of checks) {
      const status = check.status.padEnd(4);
      io.stdout(
        `${check.status === "fail" ? style.fail(status) : status}  ${check.id}: ${check.detail}\n`,
      );
    }
  }
  if (failed) {
    if (!stateExisted) removeIfMade(target.layout);
    if (globals.json) io.stdout(`${JSON.stringify({ ok: false, checks })}\n`);
    const outcome = existsSync(join(target.root, "current"))
      ? "nothing changed: what you had stays as it was"
      : `${PRODUCT_NAME} is not installed`;
    io.stderr(
      laidOut(
        io,
        "stderr",
        `${terminalStyle(io.tty.stderr, io.env, io.columns).fail(`${CLI_NAME} install:`)} the new version failed its self-test, so ${outcome}.\n`,
      ),
    );
    return 1;
  }

  // A service of this install that answers now is seen working on its version: a later switch
  // keeps that version as the way back.
  const service = await installedService(io);
  const before = await service?.running();
  let finished: Awaited<ReturnType<typeof install.finishInstall>>;
  try {
    finished = await install.finishInstall({
      versionFolder,
      facts,
      created: parsed.created,
      stateCreated: !stateExisted,
      ...(typeof before === "string" ? { seen: before } : {}),
    });
  } catch (error) {
    if (error instanceof install.InstallError) {
      if (globals.json) io.stdout(`${JSON.stringify({ ok: false, checks })}\n`);
      io.stderr(laidOut(io, "stderr", `${error.message}\n`));
      return error.exitCode;
    }
    throw error;
  }
  // The install is done: a sample that cannot be made is said, and the install still succeeds.
  const samples =
    parsed.sample && loadSample !== undefined
      ? await makeSamples(loadSample, target.layout, io, finished.version)
      : undefined;
  const running = await service?.running();
  const pending = running !== undefined && running !== finished.version;
  if (globals.json) {
    io.stdout(
      `${JSON.stringify({
        ok: true,
        checks,
        install: {
          root: finished.root,
          version: finished.version,
          build: finished.build,
          install_id: finished.installId,
          command: finished.command,
        },
        ...(samples === undefined ? {} : { samples }),
        ...(pending ? { service: { version: running, restart_needed: true } } : {}),
      })}\n`,
    );
    return 0;
  }
  // The daily install is the person's own: its service starts when they sign in. A separate install
  // (a test install, a second one beside it) only offers it.
  const daily = target.layout.home === undefined;
  io.stdout(
    installedMessage(
      {
        platform: io.platform,
        version: finished.version,
        build: finished.build,
        root: finished.root,
        command: finished.command,
        data: target.layout.data,
        backups: target.layout.backups,
        home: homeOf(io),
        daily,
        // A new account's shell puts ~/.local/bin on the PATH at the next sign-in, once the folder
        // exists.
        onPath: (io.env["PATH"] ?? "")
          .split(io.platform === "win32" ? ";" : ":")
          .includes(target.layout.bin),
        window: windowApp(versionFolder, io) !== undefined,
        ...(finished.mac === undefined ? {} : { mac: finished.mac }),
        ...(samples === undefined ? {} : { samples }),
        service: daily && service !== undefined ? await service.install() : undefined,
        olderRuns: pending,
      },
      style,
    ),
  );
  if (pending && service !== undefined) {
    await offerRestart(
      io,
      { version: finished.version, command: finished.command },
      running,
      service,
    );
  }
  if (daily && finished.first) await openAfterInstall(io, globals, options);
  return 0;
}

/**
 * The end of a first install: TTasks opens in its window, as `ttasks open` opens it. The install
 * has finished and its message says how to open it, so where the window cannot open (no display,
 * an agent's shell, a service that does not start) this says nothing.
 */
export async function openAfterInstall(
  io: Io,
  globals: Globals,
  options: OpenOptions,
): Promise<void> {
  if (globals.json || windowApp(options.versionFolder, io) === undefined) return;
  let notes = "";
  const quiet: Io = {
    ...io,
    stderr: (text) => {
      notes += text;
    },
  };
  if ((await openCommand(quiet, globals, [], options)) === 0) io.stderr(notes);
}

/** What the end of an install knows, for its message. */
export interface InstalledFacts {
  readonly platform: NodeJS.Platform;
  readonly version: string;
  readonly build: string;
  readonly root: string;
  /** The stable command, by its full path. */
  readonly command: string;
  readonly data: string;
  readonly backups: string;
  /** The person's home folder, shown as `~`; undefined when it cannot be read. */
  readonly home: string | undefined;
  /** The person's own install; else a separate one, which only offers the service. */
  readonly daily: boolean;
  /** The command's folder is on this shell's PATH already. */
  readonly onPath: boolean;
  /** The build has a window: the daily install has its entry in the Start menu or the app grid. */
  readonly window: boolean;
  /** The daily macOS install: its app in ~/Applications and the PATH line (finishInstall). */
  readonly mac?: {
    readonly app: string;
    readonly copy: "absent" | "current" | "stale" | "foreign" | "placed";
    readonly pathLine: "on_path" | "added" | "present" | "not_added";
  };
  /** The spaces to try the build on, when the install was asked for them. */
  readonly samples?: readonly SampleMade[];
  /** The service install's result; undefined when it did not run. */
  readonly service: ServiceSetUp | undefined;
  /**
   * The service still runs an older version: the Starts row does not say it runs, since the lines
   * after the message say what runs and ask about the restart (offerRestart).
   */
  readonly olderRuns?: boolean;
}

function sampleText(sample: SampleMade, style: TerminalStyle): string {
  const folder = style.dim(sample.folder);
  if ("failed" in sample) {
    return style.warn(`could not be made in ${sample.folder}: ${sample.failed}`);
  }
  return sample.made
    ? `${folder}, to try this build on: "Found on this computer" offers it`
    : `${folder} is there already, so it stays as it is`;
}

/**
 * The end of an install: the result first, then one aligned row each for how to open it, when it
 * starts, the command, the data, the samples when they were asked for and the removal, then what was
 * checked.
 */
export function installedMessage(facts: InstalledFacts, style: TerminalStyle): string {
  const shown = (line: string) => shownPaths(facts.platform, facts.home, line);
  // On macOS the command is on the PATH by its name only through the PATH line.
  const named = facts.daily && facts.mac?.pathLine !== "not_added";
  const command = named ? CLI_NAME : facts.command;
  const typed = (words: string) => style.command(`${command} ${words}`);
  const foreignApp = facts.mac?.copy === "foreign";
  const entry =
    facts.daily && facts.window && !foreignApp
      ? facts.platform === "win32"
        ? "from the Start menu, or: "
        : facts.platform === "darwin"
          ? "from Spotlight or Launchpad, or: "
          : "from your apps, or: "
      : "";
  const rows: [string, string[]][] = [
    [
      "Open it",
      [
        `${entry}${typed("open")}`,
        ...(foreignApp
          ? [style.warn(`${facts.mac.app} is not this install's own, so it was left as it is.`)]
          : []),
      ],
    ],
    ...(facts.service === undefined && facts.daily
      ? []
      : [
          ["Starts", startsText(facts.service, facts.olderRuns === true, typed, style)] as [
            string,
            string[],
          ],
        ]),
    [
      "Command",
      named && !facts.onPath
        ? [
            facts.platform === "win32" || facts.platform === "darwin"
              ? `${style.command(CLI_NAME)}, in a new terminal window. In this one: ${style.dim(facts.command)}`
              : `${style.command(CLI_NAME)}, after your next sign-in on most systems. Until then: ${style.dim(facts.command)}`,
          ]
        : [style.command(command)],
    ],
    ["Data", [`${style.dim(facts.data)}, and backups in ${style.dim(facts.backups)}`]],
    ...(facts.samples === undefined
      ? []
      : [
          ["Samples", facts.samples.map((sample) => sampleText(sample, style))] as [
            string,
            string[],
          ],
        ]),
    ["Remove", [`${typed("uninstall")}, which keeps your data and backups`]],
  ];
  return [
    "",
    ...wrapLine(
      style,
      "",
      "",
      shown(
        `${style.done(`${PRODUCT_NAME} ${facts.version} is installed`)} ${style.dim(`in ${facts.root}`)}.`,
      ),
    ),
    "",
    ...labelledRows(
      style,
      rows.map(([label, lines]) => [label, lines.map(shown)]),
    ),
    "",
    ...wrapLine(
      style,
      "  ",
      "  ",
      style.dim(
        `Checked: the release's signature, every file and a self-test. Build ${facts.build}.`,
      ),
    ),
    "",
    "",
  ].join("\n");
}

/** This install's service as the end of an install sees it (the service install's context). */
export interface InstalledService {
  /**
   * The version the running service answers with; null for one that runs but speaks another
   * protocol, so its version is not known; undefined when none runs.
   */
  readonly running: () => Promise<string | null | undefined>;
  /** An agent's shell may not restart the service: it is not asked. */
  readonly agentShell: boolean;
  /** `ttasks service restart`, printing what it prints; its exit code. */
  readonly restart: () => Promise<number>;
  /** `ttasks service install --yes`: what it did, or its exit code and what it said when it failed. */
  readonly install: () => Promise<ServiceSetUp>;
}

type ServiceSetUp =
  | { readonly ok: true; readonly installed: ServiceInstalled }
  | { readonly ok: false; readonly said: string };

/** The Starts row: when the service starts from now on, or why it does not. */
function startsText(
  set: ServiceSetUp | undefined,
  olderRuns: boolean,
  typed: (words: string) => string,
  style: TerminalStyle,
): string[] {
  if (set === undefined) return [`not by itself. To have it start: ${typed("service install")}`];
  if (!set.ok) {
    return [
      style.warn("not by itself yet: setting that up failed."),
      ...set.said
        .trimEnd()
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => style.dim(line)),
      `Once that is fixed: ${typed("service install")}`,
    ];
  }
  const { starts, note } = set.installed;
  const runs = set.installed.runs && !olderRuns;
  const now = runs ? ", and it runs now" : "";
  const lines =
    starts === "turned_off"
      ? [
          style.warn(
            `not by itself: it is turned off in Startup apps (Task Manager)${runs ? ". It runs now" : ""}.`,
          ),
          style.dim("Turn it on there to have it start by itself."),
        ]
      : [
          `${starts === "boot" ? "at boot" : "when you sign in"}${now}.`,
          `To turn that off: ${typed("service uninstall")}`,
        ];
  return note === "" ? lines : [...lines, style.warn(note.trimEnd())];
}

async function installedService(io: Io): Promise<InstalledService | undefined> {
  const install = await import("@ttasks/service/install");
  let ctx: ReturnType<typeof install.defaultServiceContext>;
  try {
    ctx = install.defaultServiceContext({ env: io.env });
  } catch {
    return undefined;
  }
  return {
    agentShell: ctx.agentShell,
    running: async () => {
      const probe = await ctx.probe();
      if (probe.answers) return probe.status.version;
      return probe.reason === "service_too_old" || probe.reason === "restart_session"
        ? null
        : undefined;
    },
    restart: () =>
      install.serviceEntry(
        "restart",
        {},
        {
          out: (text) => {
            io.stdout(text);
          },
          err: (text) => {
            io.stderr(text);
          },
          ask: undefined,
        },
        () => ctx,
      ),
    install: async () => {
      // Said in the install's own message: what it did, or what went wrong.
      let installed: ServiceInstalled | undefined;
      let said = "";
      const code = await install.serviceEntry(
        "install",
        { yes: true },
        {
          out: (text) => {
            said += text;
          },
          err: (text) => {
            said += text;
          },
          ask: undefined,
          installed: (result) => {
            installed = result;
          },
        },
        () => ctx,
      );
      return code === 0 && installed !== undefined ? { ok: true, installed } : { ok: false, said };
    },
  };
}

/**
 * The end of an install whose service still runs another version: at a terminal, one question
 * whether to restart it now; otherwise, or when the restart did not happen, the last lines say
 * what runs now and name the one command that brings up the installed version.
 */
export async function offerRestart(
  io: Io,
  installed: { readonly version: string; readonly command: string },
  running: string | null,
  service: InstalledService,
): Promise<void> {
  let now: string | null | undefined = running;
  if (io.ask !== undefined && !service.agentShell) {
    const yes = await io.ask(
      `\n${PRODUCT_NAME}'s service still runs ${running ?? "another version"}. Restart it on ${installed.version} now? Background runs end and keep their answers so far. Agent sessions keep running and reconnect. [y/N] `,
    );
    if (yes) {
      if ((await service.restart()) === 0) return;
      // The restart said why it failed; it may have stopped the old service first.
      now = await service.running();
      if (now === installed.version) return;
    }
  }
  const verb = now === undefined ? "start" : "restart";
  const line =
    shellLine(io.platform, [installed.command, "service", verb]) ??
    `${installed.command} service ${verb}`;
  const state =
    now === undefined
      ? `${PRODUCT_NAME}'s service is not running.`
      : `${PRODUCT_NAME}'s service still runs ${now ?? "another version"}.`;
  io.stdout(`\n${state} To run ${installed.version}, ${verb} it:\n  ${line}\n`);
}

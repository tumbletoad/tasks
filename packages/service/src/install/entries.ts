// The thin entries of `ttasks service install|uninstall|start|stop|restart|status`: they print and
// return the exit code. The CLI (packages/cli/src/service.ts) parses the command
// line and calls serviceEntry with the verb and its flags.
//
// install and uninstall print their plan, the preview, and ask once before they change anything.
// `--yes` applies without asking and says only what was done: a plan nobody is asked about reads
// as something still to do. `--dry-run` shows the preview and changes nothing. A run that cannot
// ask (no terminal, or `--json`) and has neither flag changes nothing and exits 2.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import {
  askYesNo,
  PLAIN_STYLE,
  terminalStyle,
  wrapLine,
  type TerminalStyle,
} from "@ttasks/brand/terminal";
import { blockedMessage, movedMessage, portUnsaved, unsavedMessage } from "../http/messages.ts";
import {
  autostartLine,
  autostartStatus,
  applyPlan,
  NO_UNIT_LINE,
  planInstall,
  planUninstall,
  restartService,
  serviceStatus,
  startService,
  stopService,
  type EntryInfo,
  type Plan,
  type RestartOutcome,
  type ServiceAnswer,
  type StartOutcome,
  type StatusReport,
  type Step,
  type StopOutcome,
} from "./commands.ts";
import { defaultServiceContext, isTty, type ServiceContext } from "./context.ts";
import { ServiceCommandError } from "./errors.ts";
import { RegExportError, RegistryError } from "./registry.ts";
import { shownPaths } from "../hub/paths.ts";

export const SERVICE_VERBS = [
  "install",
  "uninstall",
  "start",
  "stop",
  "restart",
  "status",
] as const;
export type ServiceVerb = (typeof SERVICE_VERBS)[number];

export const isServiceVerb = (value: string): value is ServiceVerb =>
  (SERVICE_VERBS as readonly string[]).includes(value);

export interface ServiceFlags {
  /** One JSON document on stdout. */
  readonly json?: boolean | undefined;
  /** install and uninstall: apply the plan without asking. */
  readonly yes?: boolean | undefined;
  /** install and uninstall: print the plan and change nothing. */
  readonly dryRun?: boolean | undefined;
}

const FLAGS: Readonly<Record<string, keyof ServiceFlags>> = {
  "--yes": "yes",
  "-y": "yes",
  "--dry-run": "dryRun",
  "--json": "json",
};

// A flag a verb does not act on is refused, never ignored: `stop --dry-run` would stop the service.
const CHANGE_FLAGS: ReadonlySet<keyof ServiceFlags> = new Set(["json", "yes", "dryRun"]);
const JSON_ONLY: ReadonlySet<keyof ServiceFlags> = new Set(["json"]);
const VERB_FLAGS: Readonly<Record<ServiceVerb, ReadonlySet<keyof ServiceFlags>>> = {
  install: CHANGE_FLAGS,
  uninstall: CHANGE_FLAGS,
  start: JSON_ONLY,
  stop: JSON_ONLY,
  restart: JSON_ONLY,
  status: JSON_ONLY,
};

/** The verb and flags of `ttasks service <verb> [flags]`, or undefined when they are not valid. */
export function parseServiceArgs(
  args: readonly string[],
): { readonly verb: ServiceVerb; readonly flags: ServiceFlags } | undefined {
  const [verb, ...rest] = args;
  if (verb === undefined || !isServiceVerb(verb)) return undefined;
  const flags: { -readonly [K in keyof ServiceFlags]: boolean } = {};
  for (const arg of rest) {
    const flag = Object.hasOwn(FLAGS, arg) ? FLAGS[arg] : undefined;
    if (flag === undefined || !VERB_FLAGS[verb].has(flag)) return undefined;
    flags[flag] = true;
  }
  return { verb, flags };
}

export interface EntryIO {
  /** stdout: the result. */
  readonly out: (text: string) => void;
  /** stderr: errors and hints. */
  readonly err: (text: string) => void;
  /** Asks a yes-or-no question. Undefined when no one can answer (no terminal). */
  readonly ask: ((question: string) => Promise<boolean>) | undefined;
  /** How the result looks on stdout. Plain by default. */
  readonly style?: TerminalStyle;
  /** Install's result for a caller that says it in its own message: then nothing goes to out. */
  readonly installed?: (result: ServiceInstalled) => void;
  /**
   * Uninstall `--yes`'s result for a caller that says it in its own message: whether there was an
   * entry to take back. Then nothing goes to out.
   */
  readonly uninstalled?: (changed: boolean) => void;
}

/** What `install --yes` did. */
export interface ServiceInstalled {
  readonly starts: NonNullable<Plan["starts"]>;
  /** The service runs now. */
  readonly runs: boolean;
  /** That the UI's port could not be saved, when it could not; else empty. */
  readonly note: string;
}

/** The process's own streams, and a question on the terminal when stdin and stdout are one. */
export function processIO(): EntryIO {
  const interactive = isTty(process.stdin) && isTty(process.stdout);
  return {
    style: terminalStyle(isTty(process.stdout), process.env, process.stdout.columns),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    ask: interactive ? (question) => askYesNo(question) : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// Text for people

const indent = (text: string, by: string): string =>
  text
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => `${by}${line}`.trimEnd())
    .join("\n");

function whichInstall(ctx: ServiceContext): string {
  return ctx.layout.home === undefined
    ? `this user's ${PRODUCT_NAME} (install ID ${ctx.installId})`
    : `the test install at ${ctx.layout.home} (install ID ${ctx.installId})`;
}

function startText(ctx: ServiceContext): string {
  switch (ctx.platform) {
    case "linux":
      return `Start the service: systemctl --user start ${ctx.names.unit}, and wait until it is ready.`;
    case "win32":
      return `Start the service through Explorer, as Windows does at sign-in: explorer.exe "${ctx.program}", and wait until it is ready.`;
    case "darwin":
      return `Start the service: launchctl kickstart gui/${String(ctx.uid ?? 0)}/${ctx.names.label}, and wait until it is ready.`;
  }
}

/** The keys a value's write creates, topmost first, for the preview. */
const createdKeys = (keys: readonly string[]): string =>
  keys.length === 0
    ? ""
    : `\n     It creates the key${keys.length === 1 ? "" : "s"} ${[...keys].reverse().join(", ")}, which ${keys.length === 1 ? "does" : "do"} not exist yet.`;

const EXISTING = {
  absent: "",
  same: " It is already there and the same, so it is left as it is.",
  different: ` It replaces the ${PRODUCT_NAME} entry there, which starts another program path.`,
} as const;

function stepText(ctx: ServiceContext, step: Step): string {
  switch (step.do) {
    case "create-folder":
      return `Create the folder ${step.path}.`;
    case "write-file":
      return step.existing === "same"
        ? `Keep ${step.path}.${EXISTING.same}`
        : `Write ${step.path}:${EXISTING[step.existing]}\n${indent(step.text, "     | ")}`;
    case "remove-file":
      return `Remove ${step.path}.`;
    case "remove-empty-folder":
      return `Remove the folder ${step.path} if it is empty: install created it.`;
    case "set-value":
      return step.existing === "same"
        ? `Keep the value "${step.name}" in ${step.key}.${EXISTING.same}`
        : `Set the value "${step.name}" (REG_SZ) in ${step.key}\n     to ${step.data}${step.existing === "different" ? `, replacing the ${PRODUCT_NAME} path there` : ""}. Windows starts it at each sign-in.${createdKeys(step.creates)}`;
    case "remove-value":
      return step.record === "entry"
        ? `Remove the value "${step.name}" from ${step.key}.`
        : `Remove Task Manager's on or off record for "${step.name}" from ${step.key}.`;
    case "remove-empty-key":
      return `Remove the key ${step.key} if it is empty: install created it.`;
    case "forget-created":
      return `Remove ${step.path}, the note of what install created.`;
    case "run":
      return `Run: ${[step.file, ...step.args].join(" ")}${step.creates === undefined ? "" : `\n     It creates the folder ${step.creates}.`}`;
    case "start":
      return startText(ctx);
    case "stop":
      return step.startedByHand === true
        ? "If the service runs without its unit (started by hand), stop it and wait until it has stopped, so that the unit starts it in the next step."
        : "Stop the service if it runs, and wait until it has stopped.";
  }
}

/** The preview: every step the plan takes, in order, with the text of what it writes. */
function previewText(ctx: ServiceContext, plan: Plan): string {
  const lines = [`${CLI_NAME} service ${plan.verb}, for ${whichInstall(ctx)}.`];
  if (plan.steps.length === 0) {
    lines.push(
      plan.verb === "uninstall"
        ? `Nothing to remove: ${plan.entry.where}${plan.entry.kind === "run-value" ? ` has no value "${plan.entry.name}"` : " does not exist"}.`
        : "Nothing to do.",
    );
    return `${lines.join("\n")}\n`;
  }
  lines.push("This will:");
  plan.steps.forEach((step, n) => {
    lines.push(indent(`${String(n + 1)}. ${stepText(ctx, step)}`, "  "));
  });
  for (const note of plan.notes) lines.push(note);
  lines.push(
    plan.verb === "install"
      ? `Nothing else changes. To undo it: ${CLI_NAME} service uninstall`
      : `Nothing else changes. To set it up again: ${CLI_NAME} service install`,
  );
  return `${lines.join("\n")}\n`;
}

const minutes = (ms: number): string => {
  const total = Math.round(ms / 60_000);
  return total < 1
    ? "under a minute"
    : total < 120
      ? `${String(total)} min`
      : `${String(Math.round(total / 60))} h`;
};

function runningText(outcome: StartOutcome): string {
  const s = outcome.status;
  const head =
    outcome.outcome === "already_running"
      ? `${PRODUCT_NAME}'s service already runs`
      : `${PRODUCT_NAME}'s service runs`;
  return `${head}: ${s.state}, PID ${String(s.pid)}, version ${s.version} (${s.build}), ${startedBy(s.manager)}.\n${portText(s)}`;
}

/** Where a person finds the entry that starts the service, as a sentence. */
function entryPlace(ctx: ServiceContext, entry: EntryInfo): string {
  switch (ctx.platform) {
    case "win32":
      return "Task Manager lists it in Startup apps";
    case "linux":
      return `Its systemd user unit is ${entry.name}`;
    case "darwin":
      return `Its launch agent is ${entry.name}`;
  }
}

/** What install did: when the service starts from now on, that it runs, where its entry is, and the undo. */
function installedText(
  ctx: ServiceContext,
  entry: EntryInfo,
  installed: ServiceInstalled,
  style: TerminalStyle,
): string {
  const { starts, runs } = installed;
  const head =
    starts === "turned_off"
      ? style.warn(
          `${PRODUCT_NAME} does not start when you sign in: it is turned off in Startup apps (Task Manager).${runs ? " It runs now." : ""}`,
        )
      : style.done(
          `${PRODUCT_NAME} starts by itself ${starts === "boot" ? "at boot" : "when you sign in"}${runs ? ", and it runs now" : ""}.`,
        );
  const detail =
    starts === "turned_off"
      ? "Turn it on there to have it start by itself."
      : `${entryPlace(ctx, entry)}. To stop it starting by itself: ${style.command(`${CLI_NAME} service uninstall`)}`;
  return `${head}\n  ${style.dim(detail)}\n${installed.note}`;
}

/** Install's result: in the install's own message when that asks for it, else printed. */
function sayInstalled(
  ctx: ServiceContext,
  entry: EntryInfo,
  installed: ServiceInstalled,
  io: EntryIO,
): void {
  if (io.installed !== undefined) io.installed(installed);
  else io.out(installedText(ctx, entry, installed, io.style ?? PLAIN_STYLE));
}

/**
 * When this install's entry is there exactly as install writes it, and the OS starts the service
 * by it: when it starts, and whether it runs now. Install then has nothing to change.
 */
async function settledEntry(
  ctx: ServiceContext,
): Promise<{ entry: EntryInfo; installed: ServiceInstalled } | undefined> {
  const { entry, autostart, starts } = await autostartStatus(ctx);
  if (entry.state !== "ours" || !entry.current || starts.on !== true) return undefined;
  return {
    entry,
    installed: {
      starts: autostart.kind === "systemd" && autostart.linger === "yes" ? "boot" : "sign_in",
      runs: (await ctx.probe()).answers,
      note: "",
    },
  };
}

/** After a start: the line that the UI's port could not be saved, when it could not. */
function portText(s: StartOutcome["status"]): string {
  const http = s.http;
  return http !== null && http !== undefined && http.port !== null && portUnsaved(http)
    ? `${unsavedMessage(http.port)}\n`
    : "";
}

function restartedText(outcome: RestartOutcome): string {
  const s = outcome.start.status;
  const head =
    outcome.outcome === "started"
      ? `${PRODUCT_NAME}'s service was not running. It runs version ${s.version} now`
      : outcome.was !== null && outcome.was !== s.version
        ? `${PRODUCT_NAME}'s service restarted on version ${s.version} (it ran ${outcome.was} before)`
        : `${PRODUCT_NAME}'s service restarted on version ${s.version}`;
  return `${head}: ${s.state}, PID ${String(s.pid)}, build ${s.build}, ${startedBy(s.manager)}.\n${portText(s)}`;
}

/** Who started the service, in words: a service manager by its name, else "by hand". */
const startedBy = (manager: string): string =>
  `started ${manager === "manual" ? "by hand" : `by ${manager}`}`;

function stoppedText(outcome: StopOutcome): string {
  return outcome.outcome === "not_running"
    ? `${PRODUCT_NAME}'s service is not running.\n`
    : `${PRODUCT_NAME}'s service has stopped.\n`;
}

const REASONS = {
  not_running: "not running",
  starting: "starting",
  stopping: "stopping",
  unreachable: "not reachable",
  untrusted_endpoint: "not trusted: the endpoint did not prove it is this install's service",
  other_install: "not this install's service",
  restart_session: `runs a newer version than this ${CLI_NAME} command, which cannot talk to it`,
  service_too_old: "runs an older version than the one installed: restart it",
} as const;

/** The spaces line of status: how many, by state. */
function spacesText(spaces: readonly { readonly state: string }[]): string {
  if (spaces.length === 0) return "none";
  const counts = new Map<string, number>();
  for (const space of spaces) counts.set(space.state, (counts.get(space.state) ?? 0) + 1);
  const listed = [...counts].map(([state, n]) => `${String(n)} ${state}`).join(", ");
  return counts.has("unavailable") || counts.has("read_only")
    ? `${listed}. ${CLI_NAME} space list says why and what to run`
    : listed;
}

/** Whether background runs can be grouped here; nothing for a service that hosts none. */
function runsText(runs: Extract<ServiceAnswer, { answers: true }>["runs"]): string | undefined {
  if (runs === null) return undefined;
  if (runs.available === null) return "not checked yet";
  if (runs.available) return "each in a process group";
  if (runs.reason === "unsupported_platform") return runs.message;
  return `without a process group, so Stop ends what ${PRODUCT_NAME} can find. ${runs.message}`;
}

/**
 * The UI line of status: the listener's address, or the moved line or blocked message, and
 * the address with the line that its port could not be saved.
 */
function uiText(http: Extract<ServiceAnswer, { answers: true }>["http"]): string {
  if (http === null) return "no listener";
  if (http.blocked !== null) return blockedMessage(http.port);
  if (http.port === null) return "no listener";
  if (http.moved && http.persisted !== null) return movedMessage(http.persisted, http.port);
  const address = `http://127.0.0.1:${String(http.port)}`;
  return portUnsaved(http) ? `${address}. ${unsavedMessage(http.port)}` : address;
}

/** `ttasks service status` for people: each line wrapped under its label at the terminal's width. */
function statusText(ctx: ServiceContext, report: StatusReport, style: TerminalStyle): string {
  // The home as `~`, as everywhere a person reads a path, before the line is measured.
  const wrapped = (lead: string, hang: string, text: string): string =>
    wrapLine(style, lead, hang, shownPaths(ctx.platform, ctx.home, text)).join("\n");
  const field = (label: string, text: string): string =>
    wrapped(`  ${`${label}:`.padEnd(11)}`, " ".repeat(13), text);
  const entry = report.entry;
  const where =
    entry.kind === "run-value" ? `the value "${entry.name}" in ${entry.where}` : entry.where;
  const state =
    entry.state === "absent"
      ? "not installed"
      : entry.state === "foreign"
        ? "belongs to something else"
        : entry.current
          ? "installed"
          : `installed, but not what install writes now: run ${CLI_NAME} service install to update it`;
  const lines = [
    wrapped("", "", `${PRODUCT_NAME} service, for ${whichInstall(ctx)}`),
    field("Entry", `${where}: ${state}`),
  ];
  lines.push(field("Autostart", autostartLine(report.starts)));
  const a = report.autostart;
  // The unit's own state, beside the answer: whether it runs now is not whether it starts.
  if (a.kind === "systemd" && a.user_manager && entry.state === "ours") {
    lines.push(field("systemd", `${a.enabled ?? "unknown"}, ${a.active ?? "unknown"}`));
  }
  const s = report.service;
  lines.push(
    s.answers
      ? field(
          "Service",
          `${s.state}, PID ${String(s.pid)}, version ${s.version} (${s.build}), up ${minutes(s.uptime_ms)}, ${startedBy(s.manager)}`,
        )
      : field("Service", REASONS[s.reason]),
  );
  if (s.answers && report.installed !== null && report.installed !== s.version) {
    lines.push(
      field(
        "Installed",
        `${report.installed}, not yet running. To run it: ${CLI_NAME} service restart`,
      ),
    );
  }
  if (s.answers) {
    lines.push(field("Spaces", spacesText(s.spaces)), field("Page", uiText(s.http)));
    const runs = runsText(s.runs);
    if (runs !== undefined) lines.push(field("Runs", runs));
  }
  if (!report.program_present) lines.push(field("Build", `missing at ${report.program}`));
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------
// JSON

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

function planJson(plan: Plan): unknown {
  return { verb: plan.verb, entry: plan.entry, steps: plan.steps, notes: plan.notes };
}

function errorJson(error: ServiceCommandError): unknown {
  return {
    error: {
      code: error.code,
      class: error.errorClass,
      message: error.message,
      ...(error.hint === undefined ? {} : { hint: error.hint }),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The entries

async function changeEntry(
  verb: "install" | "uninstall",
  ctx: ServiceContext,
  flags: ServiceFlags,
  io: EntryIO,
): Promise<number> {
  // An agent's shell may not change whether and how the service runs. An entry that is already
  // this install's and on needs no change, so install says when the service starts, as it would
  // after installing it: an agent may install an update for its person.
  if (verb === "install" && ctx.agentShell && flags.dryRun !== true) {
    const settled = await settledEntry(ctx);
    if (settled !== undefined) {
      if (flags.json === true) {
        io.out(json({ verb, entry: settled.entry, steps: [], notes: [], applied: false }));
      } else sayInstalled(ctx, settled.entry, settled.installed, io);
      return 0;
    }
  }
  const plan = verb === "install" ? await planInstall(ctx) : await planUninstall(ctx);
  const asked = flags.yes !== true || flags.dryRun === true || plan.steps.length === 0;
  const told = verb === "uninstall" && flags.yes === true && flags.dryRun !== true;
  const uninstalled = told && flags.json !== true ? io.uninstalled : undefined;
  if (flags.json !== true && asked && uninstalled === undefined) io.out(previewText(ctx, plan));
  if (plan.steps.length === 0 || flags.dryRun === true) {
    if (flags.json === true) io.out(json({ ...(planJson(plan) as object), applied: false }));
    uninstalled?.(false);
    return 0;
  }
  if (flags.yes !== true) {
    if (flags.json === true || io.ask === undefined) {
      throw new ServiceCommandError(
        "usage",
        "confirmation_needed",
        "Nothing was changed: this needs a yes, and no one can answer here.",
        `${CLI_NAME} service ${verb} --yes`,
      );
    }
    if (!(await io.ask("Continue? [y/N] "))) {
      io.out("Nothing was changed.\n");
      return 0;
    }
  }
  const applied = await applyPlan(ctx, plan);
  if (flags.json === true) {
    io.out(
      json({
        ...(planJson(plan) as object),
        applied: true,
        ...(applied.started === undefined ? {} : { started: applied.started }),
        ...(applied.stopped === undefined ? {} : { stopped: applied.stopped }),
      }),
    );
    return 0;
  }
  if (verb === "install") {
    sayInstalled(
      ctx,
      plan.entry,
      {
        starts: plan.starts ?? "sign_in",
        runs: applied.started !== undefined,
        note: applied.started === undefined ? "" : portText(applied.started.status),
      },
      io,
    );
  } else if (uninstalled !== undefined) uninstalled(true);
  else {
    io.out(
      applied.stopped !== undefined && applied.stopped.outcome === "stopped"
        ? `${PRODUCT_NAME}'s service has stopped, and it no longer starts by itself.\n`
        : `${PRODUCT_NAME}'s service no longer starts by itself.\n`,
    );
  }
  return 0;
}

/**
 * Runs one `ttasks service` verb and returns its exit code. `context` gives the install
 * and the places it writes: the real ones by default. Tests pass their own.
 */
export async function serviceEntry(
  verb: ServiceVerb,
  flags: ServiceFlags = {},
  io: EntryIO = processIO(),
  context: () => ServiceContext = () => defaultServiceContext(),
): Promise<number> {
  try {
    const ctx = context();
    switch (verb) {
      case "install":
      case "uninstall":
        return await changeEntry(verb, ctx, flags, io);
      case "start": {
        const outcome = await startService(ctx);
        if (flags.json === true) io.out(json(outcome));
        else {
          io.out(runningText(outcome));
          if (outcome.unit === "not_installed") io.out(`${NO_UNIT_LINE}\n`);
        }
        return 0;
      }
      case "stop": {
        const outcome = await stopService(ctx);
        io.out(flags.json === true ? json(outcome) : stoppedText(outcome));
        return 0;
      }
      case "restart": {
        const outcome = await restartService(ctx);
        if (flags.json === true) io.out(json(outcome));
        else {
          io.out(restartedText(outcome));
          if (outcome.start.unit === "not_installed") io.out(`${NO_UNIT_LINE}\n`);
        }
        return 0;
      }
      case "status": {
        const report = await serviceStatus(ctx);
        io.out(
          flags.json === true ? json(report) : statusText(ctx, report, io.style ?? PLAIN_STYLE),
        );
        return 0;
      }
    }
  } catch (caught) {
    const error =
      caught instanceof ServiceCommandError
        ? caught
        : caught instanceof RegistryError || caught instanceof RegExportError
          ? new ServiceCommandError("internal", "registry_failed", `${caught.message}.`)
          : new ServiceCommandError(
              "internal",
              "internal",
              `${CLI_NAME} service ${verb} failed unexpectedly${caught instanceof Error && typeof (caught as NodeJS.ErrnoException).code === "string" ? ` (${String((caught as NodeJS.ErrnoException).code)})` : ""}.`,
            );
    if (flags.json === true) io.out(json(errorJson(error)));
    else io.err(`${error.message}\n${error.hint === undefined ? "" : `Try: ${error.hint}\n`}`);
    return error.exitCode;
  }
}

// `ttasks run` (runs/*): a background run of a task, with the agent working in the task's folder
// on its own, and what a person needs beside it at the command line.
//
//   ttasks run <task> [--instance <id>] [--model <model>] [--effort <level>] [--fast | --no-fast]
//                     [--ultracode] [--access <access>] [--input <file>] [--wait] [<request> | -]
//   ttasks run list [<task>]
//   ttasks run show <run>
//   ttasks run stop <run>
//
// The request is the person's own words for the agent: typed on their own command line (like
// `ttasks add`), or read from stdin with `-`. Without one, the agent works on the task. It reaches
// the agent over its protocol, never on a command line TTasks starts. Only the person starts a run,
// from an interactive command: a run may change anything their agent setup allows, without asking.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import {
  DEFAULT_RUN_PERMISSION,
  FINAL_RUN_STATES,
  optionsOn,
  RECORDED,
  RUN_OPTIONS,
  runOptionsOf,
  RUN_PERMISSIONS,
  type RunOption,
  type RunOptions,
} from "@ttasks/contracts/runs";
import { isRequestId, REQUEST_ID_RULE, UsageError, type Globals } from "./args.ts";
import { connectService, type ConnectOptions, type Session } from "./connect.ts";
import type { Io } from "./io.ts";
import { local } from "./migrations.ts";
import { bodyOf, columns, printError, printUsage } from "./output.ts";
import { checkedSpace } from "./space.ts";
import { asAppError, newRequestId, readInput } from "./verbs.ts";

/** `ttasks run --help` and `ttasks help run`. */
export const RUN_HELP = `Usage: ${CLI_NAME} run <task> [--instance <id>] [--model <model>]
                [--effort <level>] [--fast | --no-fast] [--ultracode]
                [--access <access>] [--input <file>] [--wait] [<request> | -]
       ${CLI_NAME} run list [<task>]
       ${CLI_NAME} run show <run>
       ${CLI_NAME} run stop <run>

  <task>             Start a background run: an agent works on the task in its
                     folder, on its own
  list [<task>]      The newest runs of the space, or of one task, with their
                     state
  show <run>         A run's state and its answer
  stop <run>         Stop a run: the agent is asked to stop, then ended with
                     what it started

  --instance <id>    The agent instance to use, when more than one can run
                     tasks
  --model <model>    The model, as the agent app names it (its own model menu
                     lists them). Without it, the app's default
  --effort <level>   The model's effort level, as the app names it: low, high...
  --fast             The app's faster service, on a model that has it (it uses
                     more of your plan)
  --no-fast          The standard service, on a model that is fast by default
  --ultracode        Claude Code's ultracode: the agent plans the work as
                     workflows of agents
  --access <access>  full-access (the default), auto-edit (it changes files in
                     the task's folder; anything else only as your agent setup
                     allows) or read-only (it reads and changes no file)
  --wait             Wait for the run to end and print its answer
  <request>          Your words for the agent; - reads them from stdin. Without
                     them it works on the task.
  --input <file>     The start as JSON, - reads it from stdin: task, request,
                     instance, model, effort, access, fast and ultracode (true
                     or false), and request_id. Arguments set their fields over
                     it.

Without --access a run has full access: it may do whatever your agent setup
allows, without asking. Only you can start one, from a terminal.
`;

/** How often --wait looks at the run. */
const WAIT_EVERY_MS = 1_000;

/**
 * Where --wait stops: a run that ended, or one the copy of the space served now records as open
 * when its backup was made, which will never move there.
 */
const STOPS_WAITING: ReadonlySet<string> = new Set([...FINAL_RUN_STATES, RECORDED]);

type Shown = Record<string, unknown>;

/** How long a running run has been quiet, from a minute on: then the person may want to stop it. */
function quiet(run: Shown, now: number): string {
  const since = run["quiet_since"];
  if (typeof since !== "number") return "";
  const minutes = Math.floor((now - since) / 60_000);
  return minutes < 1 ? "" : ` (quiet for ${String(minutes)} min)`;
}

/** One line for a run: its ID, task, state and why, and how many of its requests were refused. */
export function runLine(run: Shown, now = Date.now()): string {
  return runCells(run, now).join("  ");
}

/** `run list` for a person: a run a line, in columns that line up. */
export function runListText(runs: readonly Shown[], now = Date.now()): string {
  if (runs.length === 0) return "No runs.\n";
  return `${columns(
    runs.map((run) => runCells(run, now)),
    new Set(),
  ).join("\n")}\n`;
}

/** When a run started, or was asked for while it waits to start: the local minute. */
function startedText(run: Shown): string {
  const at = run["started_at"] ?? run["queued_at"];
  return typeof at === "number" ? local(new Date(at).toISOString()) : "-";
}

/** A run as the columns of `run list`: its ID, when it started, its task, how it runs, and its state. */
function runCells(run: Shown, now = Date.now()): string[] {
  const state = String(run["state"]);
  const reason = typeof run["reason"] === "string" ? ` (${run["reason"]})` : "";
  const waiting = typeof run["waiting"] === "string" ? ` (waits: ${run["waiting"]})` : "";
  const task = typeof run["task"] === "string" ? run["task"] : "-";
  const model = typeof run["model"] === "string" ? ` ${run["model"]}` : "";
  const effort = typeof run["effort"] === "string" ? ` (${run["effort"]})` : "";
  const asked = runOptionsOf(run["options"]);
  const options = optionsOn({
    ...(asked === undefined ? {} : { options: asked }),
    ...(typeof run["fast"] === "boolean" ? { fast: run["fast"] } : {}),
  }).map((option) => ` ${option}`);
  const access =
    typeof run["permission"] === "string" && run["permission"] !== DEFAULT_RUN_PERMISSION
      ? ` ${run["permission"]}`
      : "";
  const given = `${options.join("")}${access}`;
  const count = run["refused"];
  const refused = typeof count === "number" && count > 0 ? ` (${String(count)} refused)` : "";
  return [
    String(run["id"]),
    startedText(run),
    task,
    `${String(run["instance"])}${model}${effort}${given}`,
    `${state}${reason}${waiting}${quiet(run, now)}${refused}`,
  ];
}

const CLEANUP: Readonly<Record<string, string>> = {
  confirmed: "Nothing it started was left.",
  ended_leftovers: "What it left running was ended, and none of it is left.",
  ended_found: `${PRODUCT_NAME} ended what it could find of what it started: without a process group, nothing confirms that none is left.`,
};

/** A run for a person: its line, how its processes ended, then its answer. */
export function described(run: Shown): string {
  const out = [runLine(run)];
  const cleanup = typeof run["cleanup"] === "string" ? CLEANUP[run["cleanup"]] : undefined;
  if (cleanup !== undefined) out.push(cleanup);
  if (run["state"] === "unknown") {
    out.push(
      `It could not be stopped: the agent, or something it started, may still be running. Try again with: ${CLI_NAME} run stop ${String(run["id"])}`,
    );
  }
  if (run["state"] === "recorded") {
    out.push("It was open when the backup of this restored copy was made. Nothing of it runs now.");
  }
  if (typeof run["error"] === "string") out.push(`The agent said: ${run["error"]}`);
  const refused = run["refused"];
  if (typeof refused === "number" && refused > 0) {
    out.push(
      `Its permission refused ${String(refused)} of the agent's requests: it worked without them.`,
    );
  }
  const answer = run["answer"];
  if (typeof answer === "string" && answer !== "") {
    const what =
      run["reason"] === "needs_input"
        ? "It needs you"
        : run["answer_final"] === true
          ? "Answer"
          : "Its last message";
    const cut =
      run["answer_cut"] === true
        ? ` (only its start: it was longer than ${PRODUCT_NAME} keeps)`
        : "";
    out.push("", `${what}${cut}:`, answer);
  }
  return `${out.join("\n")}\n`;
}

/** The text fields `--input`'s JSON may give a start, as its arguments do. */
const START_FIELDS: ReadonlySet<string> = new Set([
  "task",
  "request",
  "instance",
  "model",
  "effort",
  "access",
  "request_id",
]);

/** The flags of a start that take a value, each the field it sets. */
const START_FLAGS: Readonly<Record<string, "instance" | "model" | "effort" | "access">> = {
  "--instance": "instance",
  "--model": "model",
  "--effort": "effort",
  "--access": "access",
};

/** The flags that switch an option, each the option and on or off. */
const OPTION_FLAGS: Readonly<Record<string, readonly [RunOption, boolean]>> = {
  "--fast": ["fast", true],
  "--no-fast": ["fast", false],
  "--ultracode": ["ultracode", true],
};

interface Start {
  readonly task: string;
  readonly instance: string | undefined;
  readonly model: string | undefined;
  readonly effort: string | undefined;
  readonly options: RunOptions;
  readonly access: string | undefined;
  readonly request: string | undefined;
  readonly requestId: string | undefined;
  readonly wait: boolean;
}

/**
 * A start from `--input`'s JSON and the arguments, which set their fields over it as with every
 * other verb: `<task>`, then `<request>` (`-` reads stdin), `--instance`, `--model`, `--effort`,
 * `--wait`.
 */
async function startOf(io: Io, globals: Globals, args: readonly string[]): Promise<Start> {
  const base = globals.input === undefined ? {} : await readInput(io, globals.input);
  const options: Partial<Record<RunOption, boolean>> = {};
  for (const [field, value] of Object.entries(base)) {
    if ((RUN_OPTIONS as readonly string[]).includes(field)) {
      if (typeof value !== "boolean") throw new UsageError(`--input's ${field} is true or false`);
      options[field as RunOption] = value;
      continue;
    }
    if (!START_FIELDS.has(field)) {
      throw new UsageError(
        `${CLI_NAME} run takes no ${/^[a-z_]{1,40}$/.test(field) ? field : "such field"} in --input: it takes task, request, instance, model, effort, access, fast, ultracode and request_id`,
      );
    }
    if (typeof value !== "string") throw new UsageError(`--input's ${field} is a text`);
  }
  const from = (field: string): string | undefined => base[field] as string | undefined;
  const set = {
    instance: from("instance"),
    model: from("model"),
    effort: from("effort"),
    access: from("access"),
  };
  let wait = false;
  const words: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    const field = START_FLAGS[arg];
    if (field !== undefined) {
      const value = args[i + 1];
      i += 1;
      if (value === undefined) throw new UsageError(`${CLI_NAME} run ${arg} takes a value`);
      set[field] = value;
    } else if (arg === "--wait") wait = true;
    else if (OPTION_FLAGS[arg] !== undefined) {
      const [option, on] = OPTION_FLAGS[arg];
      options[option] = on;
    } else if (arg.startsWith("--"))
      throw new UsageError(
        `${CLI_NAME} run takes --instance, --model, --effort, --fast, --no-fast, --ultracode, --access and --wait`,
      );
    else words.push(arg);
  }
  const { instance, model, effort, access } = set;
  if (access !== undefined && !(RUN_PERMISSIONS as readonly string[]).includes(access)) {
    throw new UsageError(`${CLI_NAME} run --access takes ${RUN_PERMISSIONS.join(", ")}`);
  }
  if (words.length > 2) {
    throw new UsageError(
      `${CLI_NAME} run takes the request as one argument: put it in quotes, or use -`,
    );
  }
  const task = words[0] ?? from("task");
  if (task === undefined)
    throw new UsageError(`${CLI_NAME} run takes a task, or list, show or stop`);
  if (instance !== undefined && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(instance)) {
    throw new UsageError(`${CLI_NAME} run --instance takes an instance ID`);
  }
  let request = words[1] ?? from("request");
  if (words[1] === "-") {
    if (globals.input === "-") throw new UsageError("Only one argument can read stdin");
    request = (await io.readStdin()).trim();
  }
  const givenId = from("request_id");
  if (givenId !== undefined && !isRequestId(givenId)) {
    throw new UsageError(`--input's request_id ${REQUEST_ID_RULE}`);
  }
  if (givenId !== undefined && globals.requestId !== undefined && givenId !== globals.requestId) {
    throw new UsageError("--request-id and --input name two request IDs");
  }
  return {
    task,
    instance,
    model,
    effort,
    options,
    access,
    request,
    requestId: globals.requestId ?? givenId,
    wait,
  };
}

export async function runCommand(
  io: Io,
  globals: Globals,
  args: readonly string[],
  connect: ConnectOptions,
): Promise<number> {
  let session: Session | undefined;
  const connected = async (): Promise<Session> => (session ??= await connectService(io, connect));
  const call = async (method: string, params: Record<string, unknown>): Promise<Shown> => {
    const open = await connected();
    return (await open.call(method, params, {
      timeoutMs: Math.max(globals.timeoutS, 60) * 1000,
    })) as Shown;
  };
  // Every request of the verb goes to one space: the one the person named, then the one the start
  // was queued in, so a default that changes meanwhile moves nothing.
  let space: { space?: string } = {};
  try {
    const named = await checkedSpace(io, globals, undefined, call);
    if (named !== undefined) space = { space: named };
    const [first, ...rest] = args;
    if ((first === "list" || first === "show" || first === "stop") && globals.input !== undefined) {
      throw new UsageError(`${CLI_NAME} run ${first} takes no --input`);
    }
    if (first === "list") {
      if (rest.length > 1 || rest.some((a) => a.startsWith("-"))) {
        throw new UsageError(`${CLI_NAME} run list takes at most one <task>`);
      }
      const listed = await call("runs/list", {
        ...space,
        ...(rest[0] === undefined ? {} : { task: rest[0] }),
      });
      const runs = Array.isArray(listed["runs"]) ? (listed["runs"] as Shown[]) : [];
      if (globals.json) io.stdout(`${JSON.stringify(listed)}\n`);
      else io.stdout(runListText(runs));
      return 0;
    }
    if (first === "show" || first === "stop") {
      if (rest.length !== 1 || rest[0]?.startsWith("-") === true) {
        throw new UsageError(`${CLI_NAME} run ${first} takes one <run>`);
      }
      const shown = await call(`runs/${first}`, { ...space, run: rest[0] });
      if (globals.json) io.stdout(`${JSON.stringify(shown)}\n`);
      else io.stdout(first === "show" ? described(shown) : `${runLine(shown)}\n`);
      return 0;
    }
    const start = await startOf(io, globals, args);
    const {
      task,
      instance,
      model,
      effort,
      options,
      access,
      request,
      requestId: givenId,
      wait,
    } = start;
    // A start whose answer was lost may have queued the run: the same request ID finds it and
    // starts nothing twice. A script keeps the ID; a person reads it when a retry is the way out.
    const requestId = givenId ?? newRequestId();
    if (givenId === undefined && globals.json && !globals.quiet) {
      io.stderr(`request ${requestId}\n`);
    }
    const retry = globals.quiet ? undefined : `Retry with: --request-id ${requestId}\n`;
    // A failure to connect sent nothing: it is not in doubt, and names no retry.
    await connected();
    let started: Shown;
    try {
      io.onInterrupt?.(retry);
      started = await call("runs/start", {
        ...space,
        task,
        ...(instance === undefined ? {} : { instance }),
        ...(model === undefined ? {} : { model }),
        ...(effort === undefined ? {} : { effort }),
        ...(Object.keys(options).length === 0 ? {} : { options }),
        ...(access === undefined ? {} : { permission: access }),
        ...(request === undefined || request === "" ? {} : { request }),
        request_id: requestId,
      });
    } catch (error) {
      const body = bodyOf(asAppError(error));
      if (retry !== undefined && body.data?.["retryable"] === true) io.stderr(retry);
      return printError(io, globals.json, body);
    } finally {
      io.onInterrupt?.(undefined);
    }
    const id = String(started["id"]);
    if (typeof started["space"] === "string") space = { space: started["space"] };
    // As the person can paste it: with the space they chose, which need not be the default.
    const look = `${CLI_NAME} run show ${id}${named === undefined || space.space === undefined ? "" : ` --space ${space.space}`}`;
    if (!wait) {
      if (globals.json) io.stdout(`${JSON.stringify(started)}\n`);
      else {
        io.stdout(`${runLine(started)}\n`);
        io.stderr(`See it with: ${look}\n`);
      }
      return 0;
    }
    io.onInterrupt?.(`The run goes on. See it with: ${look}`);
    for (;;) {
      const shown = await call("runs/show", { ...space, run: id });
      if (STOPS_WAITING.has(String(shown["state"]))) {
        io.stdout(globals.json ? `${JSON.stringify(shown)}\n` : described(shown));
        return shown["state"] === "succeeded" ? 0 : 1;
      }
      await new Promise((resolve) => setTimeout(resolve, WAIT_EVERY_MS));
    }
  } catch (error) {
    if (error instanceof UsageError) return printUsage(io, globals.json, error.message, "run");
    return printError(io, globals.json, bodyOf(asAppError(error)));
  } finally {
    io.onInterrupt?.(undefined);
    session?.close();
  }
}

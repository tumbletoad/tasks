// What the CLI prints. With --json, stdout holds exactly one JSON
// document: the operation's result, or `{"error": {code, class, message, hint, data}}`. Without
// it, stdout holds plain text for a person and every write names its space. Diagnostics go to
// stderr. The exit code follows the error's class.
import { CLI_NAME } from "@ttasks/brand";
import { terminalStyle, wrapLine } from "@ttasks/brand/terminal";
import { RpcError } from "@ttasks/bridge/protocol";
import { shellLine } from "@ttasks/launch";
import {
  errorClass,
  EXIT_CODES,
  isErrorCode,
  messageWithHint,
  AppError,
  effortLevels,
  effortTimeText,
  type EffortLevel,
  type ErrorBody,
  type ErrorClass,
} from "@ttasks/contracts";
import { newerText, type NewerWorkEntry } from "@ttasks/contracts/newer-work";
import type { Io } from "./io.ts";
import { local } from "./migrations.ts";

/** A scalar as text; anything else as nothing. */
export const str = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : "";

export const RESTART_HINT = `Restart the service: ${CLI_NAME} service restart.`;

/** The effort levels of a preference's value, when it is a list of them. */
function levelsIn(value: unknown): EffortLevel[] | undefined {
  return Array.isArray(value) && value.some((item) => typeof item === "object")
    ? effortLevels(value)
    : undefined;
}

/** A set's change of one key: its value from and to, a list of levels by their names. */
export const prefChangeText = (change: { key?: unknown; from?: unknown; to?: unknown }): string =>
  `${str(change.key)}: ${prefShown(change.from)} → ${prefShown(change.to)}`;

/** A preference's value on one line: JSON, and a list of levels by their names. */
function prefShown(value: unknown): string {
  return JSON.stringify(levelsIn(value)?.map((level) => level.key) ?? value);
}

/** One line per level that says more than its name: its time and what belongs on it. */
function levelLines(value: unknown): string[] {
  return (levelsIn(value) ?? []).flatMap((level) => {
    const said = [
      level.time === undefined ? undefined : `about ${effortTimeText(level.time)}`,
      level.about,
    ].filter((part) => part !== undefined);
    return said.length === 0 ? [] : [`  ${level.key}: ${said.join(". ")}`];
  });
}

const tasksText = (n: number): string => `${String(n)} task${n === 1 ? "" : "s"}`;

/** A move of a change of levels: "3 tasks from M to L (1 finished)". */
export function movedText(m: {
  from: string;
  to: string | null;
  active: number;
  finished: number;
  trash: number;
}): string {
  const out = [
    m.finished > 0 ? `${String(m.finished)} finished` : "",
    m.trash > 0 ? `${String(m.trash)} in the Trash` : "",
  ].filter((part) => part !== "");
  const where = `from ${m.from} to ${m.to ?? "no size"}`;
  return `${tasksText(m.active + m.finished + m.trash)} ${where}${out.length === 0 ? "" : ` (${out.join(", ")})`}`;
}

/** What a change of the effort levels moved, and the tasks it left on a size that is no level. */
function levelsReport(result: Result): string[] {
  const moved = (result["moved"] ?? []) as Parameters<typeof movedText>[0][];
  const off = (result["off_list"] ?? []) as { effort: string; tasks: string[]; count: number }[];
  return [
    ...moved.map((m) => movedText(m).replace(/^(\d+ tasks?) /u, "$1 moved ") + "."),
    ...off.map(({ effort, tasks, count }) => {
      const more = count > tasks.length ? ` and ${String(count - tasks.length)} more` : "";
      const are = count === 1 ? "is" : "are";
      return `${tasksText(count)} ${are} on ${effort}, which is not a level now: ${tasks.join(", ")}${more}.`;
    }),
  ];
}

/**
 * Rows as aligned columns, two spaces apart: each column as wide as its widest cell, the columns
 * in `right` aligned to the right. The last column is not padded.
 */
export function columns(
  rows: readonly (readonly string[])[],
  right: ReadonlySet<number>,
): string[] {
  const widths = (rows[0] ?? []).map((_, i) => Math.max(...rows.map((r) => (r[i] ?? "").length)));
  return rows.map((row) =>
    row
      .map((cell, i) => {
        const width = widths[i] ?? 0;
        if (right.has(i)) return cell.padStart(width);
        return i === row.length - 1 ? cell : cell.padEnd(width);
      })
      .join("  ")
      .trimEnd(),
  );
}

/** Text for a person on `stream`: each line wrapped at words at a terminal, whole in a pipe. */
export function laidOut(io: Io, stream: "stdout" | "stderr", text: string): string {
  const style = terminalStyle(io.tty[stream], io.env, io.columns);
  return text
    .split("\n")
    .map((line) => wrapLine(style, "", "", line).join("\n"))
    .join("\n");
}

/** Any failure as the TTasks error body. A JSON-RPC protocol error is the service's `internal`. */
export function bodyOf(error: unknown): ErrorBody {
  if (error instanceof AppError) return error.toBody();
  if (error instanceof RpcError) {
    const data = error.data as Partial<ErrorBody> | undefined;
    if (data !== undefined && isErrorCode(data.code) && typeof data.message === "string") {
      return data as ErrorBody;
    }
    if (error.code === -32601) {
      return {
        code: "op_unknown",
        message: "The running service does not know this command.",
        hint: RESTART_HINT,
      };
    }
  }
  return { code: "internal", message: "Something went wrong.", hint: `Run: ${CLI_NAME} doctor` };
}

/** The class of an error body: `service_unavailable` for a version is class `version`. */
function classOf(body: ErrorBody): ErrorClass {
  const reason = body.data?.["reason"];
  return isErrorCode(body.code)
    ? errorClass(body.code, typeof reason === "string" ? reason : undefined)
    : "internal";
}

export const exitCodeOf = (body: ErrorBody): number => EXIT_CODES[classOf(body)];

/** Prints an error and returns its exit code. */
export function printError(io: Io, json: boolean, body: ErrorBody): number {
  const cls = classOf(body);
  if (json) {
    io.stdout(
      `${JSON.stringify({ error: { code: body.code, class: cls, message: body.message, ...(body.hint === undefined ? {} : { hint: body.hint }), ...(body.data === undefined ? {} : { data: body.data }) } })}\n`,
    );
  } else if (typeof body.data?.["text"] === "string" && newerOf(body.data) === undefined) {
    // The service's refusal as an agent's tools read it. An undo's explanation is the command's.
    io.stderr(laidOut(io, "stderr", `${body.data["text"]}\n`));
  } else {
    // The text form: error <code>: <one sentence>. <hint>
    io.stderr(
      laidOut(
        io,
        "stderr",
        `error ${body.code}: ${messageWithHint(body.message, body.hint, CLI_NAME)}\n`,
      ),
    );
    const issues = body.data?.["issues"];
    if (Array.isArray(issues)) {
      for (const issue of issues.slice(0, 5) as { path?: unknown; message?: unknown }[]) {
        io.stderr(`  ${str(issue.path)}: ${str(issue.message)}\n`);
      }
    }
    // An undo's or a redo's refusal says who changed which tasks since. Another conflict names its
    // task and field, and who wrote it when, never the value.
    const newer = newerOf(body.data);
    const conflicts = body.data?.["conflicts"];
    if (newer !== undefined) {
      io.stderr(`  ${capital(newer)}.\n`);
    } else if (Array.isArray(conflicts)) {
      for (const c of conflicts.slice(0, 5) as Record<string, unknown>[]) {
        const what = [str(c["task"]), str(c["field"])].filter((part) => part !== "").join(" ");
        const who = str(c["by"]) === "" ? "" : `: ${str(c["by"])} at ${str(c["at"])}`;
        io.stderr(`  ${what}${who}\n`);
      }
    }
  }
  return EXIT_CODES[cls];
}

/**
 * Who changed which tasks since, from an undo's or a redo's answer (newerText), or undefined when
 * it names none. With no one else's work, the person's own earlier change holds it back.
 */
function newerOf(data: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const work = data?.["newer_work"];
  if (!Array.isArray(work)) return undefined;
  const entries = (work as Record<string, unknown>[]).flatMap((w): NewerWorkEntry[] =>
    typeof w["by"] === "string" && typeof w["at"] === "string"
      ? [
          {
            ...(typeof w["task"] === "string" ? { task: w["task"] } : {}),
            by: w["by"],
            at: w["at"],
          },
        ]
      : [],
  );
  return newerText(entries) ?? "it needs another change of yours first";
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A usage error (exit 2): the message names options and verbs, never a value. `command`: the
 * command whose help says what it takes, undefined only when no command was recognised.
 */
export function printUsage(
  io: Io,
  json: boolean,
  message: string,
  command: string | undefined,
): number {
  return printError(io, json, {
    code: "invalid_input",
    message,
    hint:
      command === undefined
        ? `Run ${CLI_NAME} help for the commands.`
        : `Run ${CLI_NAME} help ${command} for what it takes.`,
  });
}

// ---------------------------------------------------------------------------------------------
// Results for people

type Result = Record<string, unknown>;

const replay = (r: Result) => (r["replayed"] === true ? " (replayed)" : "");

/** What a note is on, after `word`: a task, a project, "space" or a page; none when neither is said. */
const heldOn = (r: Result, word: string): string => {
  const on = str(r["on"]) || str(r["task"]);
  return on === "" ? "" : `${word} ${on}`;
};

/** An Open's `left_out` in words; a permission is said by its name ("your read-only setting"). */
const LEFT_OUT_WORDS: Readonly<Record<string, string>> = {
  arguments: "your extra arguments",
  environment: "your environment variables",
  home: "the account you chose for it",
};

/** What a launch receipt says its Open could not carry, as a sentence; undefined for nothing. */
export function leftOutLine(launch: unknown): string | undefined {
  const left = (launch as { left_out?: unknown } | undefined)?.left_out;
  if (!Array.isArray(left) || left.length === 0) return undefined;
  const what = left.map((code) => LEFT_OUT_WORDS[String(code)] ?? `your ${str(code)} setting`);
  return `Opened without ${listed(what)}, which this way of opening cannot carry. A terminal can, where one is set up: see ${CLI_NAME} doctor.`;
}

/** `refs` as a sentence lists them: "M-20", "M-20 and M-21", "M-20, M-21 and M-22". */
const listed = (refs: readonly string[]): string =>
  refs.length < 2 ? refs.join("") : `${refs.slice(0, -1).join(", ")} and ${refs.at(-1) ?? ""}`;

/** The list a restored task is back in, and where it is. */
function backIn(task: Result): string {
  const view =
    task["lifecycle"] === "completed"
      ? "Completed"
      : task["lifecycle"] === "archived"
        ? "Completed, dropped"
        : task["inbox"] === true
          ? "New"
          : str(task["status"]).charAt(0).toUpperCase() + str(task["status"]).slice(1);
  const under = task["under"];
  const why =
    task["regrouped"] === "above"
      ? " (its project was deleted)"
      : task["regrouped"] === "inbox"
        ? " (every project above it was deleted)"
        : "";
  return `${view}${typeof under === "string" ? `, in ${under}` : ""}${why}`;
}

/**
 * What `ttasks delete` and `ttasks restore` did: the tasks moved, where each restored one is
 * back, a link that stayed with the task that took its key, and the tasks that were there already.
 */
function deleteLines(result: Result, space: string, restore: boolean): string[] {
  const moved = ((result["moved"] as unknown[] | undefined) ?? []).map(str);
  const already = ((result["already"] as unknown[] | undefined) ?? []).map(str);
  const lines: string[] = [];
  if (!restore && moved.length > 0) {
    lines.push(`Moved ${listed(moved)} to the Trash in ${space}${replay(result)}`);
  }
  for (const task of (result["restored"] as Result[] | undefined) ?? []) {
    lines.push(`${str(task["ref"])} is back in ${backIn(task)}${replay(result)}`);
    for (const held of (task["held"] as Result[] | undefined) ?? []) {
      lines.push(
        `  A source stays with ${str(held["by"])}, which took its key meanwhile: captures go there.`,
      );
    }
  }
  if (already.length > 0) {
    const was = already.length === 1 ? "was" : "were";
    lines.push(
      restore
        ? `${listed(already)} ${was} back already`
        : `${listed(already)} ${was} in the Trash already`,
    );
  }
  const later = ((result["later"] as unknown[] | undefined) ?? []).map(str);
  if (later.length > 0) {
    const is = later.length === 1 ? "is" : "are";
    lines.push(`${listed(later)} ${is} in the Trash from a later change: restore that one`);
  }
  if (lines.length === 0) lines.push(`Nothing moved in ${space}${replay(result)}`);
  return lines;
}

/**
 * Whose change, as the page names it: an agent by its instance, and one that gave no name as "an
 * agent". A session's part of the label is not a name.
 */
function changeBy(by: string): string {
  if (by === "user") return "your change";
  if (by === "import") return "the import's change";
  const key = by.replace(/^agent:/u, "").split(":")[0] ?? "";
  return key === "" || key === "unknown" || key === "manual"
    ? "an agent's change"
    : `${key}'s change`;
}

/**
 * A page of the Trash: one heading per change, who made it and when, then each of its tasks there
 * and where it was, and for a change with more than one, the command that brings them all back.
 * The routines in the Trash follow, each with its schedule and where it was.
 */
function trashLines(result: Result, space: string): string[] {
  const rows = (result["rows"] as Result[] | undefined) ?? [];
  const routines = (result["routines"] as Result[] | undefined) ?? [];
  if (rows.length === 0 && routines.length === 0) return [`Nothing in the Trash in ${space}`];
  const lines: string[] = [];
  let all: string | undefined;
  rows.forEach((row, i) => {
    const removed = (row["removed"] ?? {}) as Result;
    const change = str(removed["id"]);
    if (i === 0 || change !== str((rows[i - 1]?.["removed"] as Result | undefined)?.["id"])) {
      if (all !== undefined) lines.push(all);
      // How many of the change's tasks are here now: some may be back, or with a later change.
      const count = Number(removed["count"]);
      const why = typeof removed["reason"] === "string" ? ` · ${removed["reason"]}` : "";
      const whose = changeBy(str(removed["by"]));
      const at = typeof removed["at"] === "string" ? `, ${local(removed["at"])}` : "";
      lines.push(
        `${String(count)} ${count === 1 ? "task" : "tasks"} here from ${whose}${at}${why}`,
      );
      all =
        count > 1 ? `  All ${String(count)}: ${CLI_NAME} restore --change ${change}` : undefined;
    }
    const under = row["under"];
    lines.push(
      `  ${str(row["ref"])}  ${str(row["title"])}${typeof under === "string" ? `  (${under})` : ""}`,
    );
  });
  if (all !== undefined) lines.push(all);
  if (routines.length > 0) lines.push("Routines:");
  for (const routine of routines) {
    const under = routine["under"];
    lines.push(
      `  ${str(routine["ref"])}  ${str(routine["title"])} · ${str(routine["repeat"])}${typeof under === "string" ? `  (${under})` : ""}`,
    );
  }
  lines.push(`Bring one back: ${CLI_NAME} restore <ref>`);
  const cursor = result["cursor"];
  if (typeof cursor === "string") lines.push(`More: ${CLI_NAME} trash --cursor ${cursor}`);
  return lines;
}

/** A change's operation kind as a verb on its task, for the undo's note on a script's change. */
const SCRIPT_VERBS: Readonly<Record<string, string>> = {
  "task.create": "added",
  "task.complete": "completed",
  "task.archive": "dropped",
  "task.wrap_up": "wrapped up",
  "task.reopen": "reopened",
  "task.move": "moved",
  "log.add": "logged on",
  "note.add": "added a note to",
};

/**
 * What an undo did, by the kind of the change it took back, as the page's Undo names it: an undone
 * check-off reopens its tasks. A change not named here is "your change".
 */
const UNDID: Readonly<Record<string, (tasks: string) => string>> = {
  "task.complete": (tasks) => `Reopened ${tasks}`,
  "task.archive": (tasks) => `Reopened ${tasks}`,
  "task.wrap_up": (tasks) => `Reopened ${tasks}`,
  "task.reopen": (tasks) => `Checked off ${tasks} again`,
  "task.delete": (tasks) => `Brought ${tasks} back from the Trash`,
  "task.restore": (tasks) => `Moved ${tasks} to the Trash again`,
  "task.patch": (tasks) => `Undid your edit of ${tasks}`,
  "task.move": (tasks) => `Moved ${tasks} back`,
};

/** What a redo did, by the kind of the change it made again. */
const REDID: Readonly<Record<string, (tasks: string) => string>> = {
  "task.complete": (tasks) => `Checked off ${tasks} again`,
  "task.archive": (tasks) => `Dropped ${tasks} again`,
  "task.wrap_up": (tasks) => `Checked off ${tasks} again`,
  "task.reopen": (tasks) => `Reopened ${tasks}`,
  "task.delete": (tasks) => `Moved ${tasks} to the Trash again`,
  "task.restore": (tasks) => `Brought ${tasks} back from the Trash`,
  "task.patch": (tasks) => `Redid your edit of ${tasks}`,
  "task.move": (tasks) => `Moved ${tasks} again`,
};

/** What the command asked that a command it prints must ask again. */
export interface Asked {
  /** `--space` as given. */
  readonly space?: string | undefined;
  /** `ttasks restore`, not `ttasks delete`. */
  readonly restore?: boolean;
  /**
   * A person at a terminal (personAtTerminal), not an agent's shell or a script: a task in the Trash
   * tells a person how to restore it, and an agent to tell the person and not to.
   */
  readonly person?: boolean;
  readonly platform?: NodeJS.Platform;
}

/**
 * A command the output tells the person to run next, as they can paste it: in the space this one
 * was run for, since without `--space` it would act on the default space's task of the same
 * reference.
 */
function next(asked: Asked, words: readonly string[]): string {
  const argv = [CLI_NAME, ...words, ...(asked.space === undefined ? [] : ["--space", asked.space])];
  return shellLine(asked.platform ?? process.platform, argv) ?? argv.join(" ");
}

export function render(entry: string, result: Result, space: string, asked: Asked = {}): string {
  const lines: string[] = [];
  switch (entry) {
    case "note.remove": {
      const note = str(result["note"]);
      const on = str(result["on"]);
      const holder = on === "" ? [str(result["task"])] : ["--on", on];
      const number = note.replace(/^n/u, "");
      lines.push(
        result["result"] === "removed"
          ? `Removed note ${note}${heldOn(result, " from")} in ${space}: put it back with ${next(asked, ["note", ...holder, "--put-back", number])}${replay(result)}`
          : result["result"] === "put_back"
            ? `Put back note ${note}${heldOn(result, " on")} in ${space}${replay(result)}`
            : `No change to note ${note}${heldOn(result, " on")} in ${space}${replay(result)}`,
      );
      break;
    }
    case "task.delete":
      lines.push(...deleteLines(result, space, asked.restore === true));
      break;
    case "task.trash":
      lines.push(...trashLines(result, space));
      break;
    case "history.undo":
    case "history.redo": {
      const tasks = ((result["tasks"] as unknown[] | undefined) ?? []).map(str);
      const count = typeof result["task_count"] === "number" ? result["task_count"] : tasks.length;
      const more = count > tasks.length ? ` and ${String(count - tasks.length)} more` : "";
      const which = tasks.length === 0 ? "" : ` to ${tasks.join(", ")}${more}`;
      const redo = entry === "history.redo";
      if (result["result"] === "kept") {
        // A change since kept it, or it cannot be applied now: nothing changed, and the next one
        // reaches the change before.
        const why = typeof result["why"] === "string" ? result["why"] : undefined;
        const reason =
          why === undefined
            ? (newerOf(result) ?? "it is as it was already")
            : why.charAt(0).toLowerCase() + why.slice(1);
        lines.push(
          `Not ${redo ? "redone" : "undone"}${which}: ${reason}, so it stays as it is. Run the command again for your change before it${replay(result)}`,
        );
        break;
      }
      const named = (redo ? REDID : UNDID)[str(result["change"])];
      lines.push(
        named === undefined || tasks.length === 0
          ? `${redo ? "Redid" : "Undid"} your change${which} in ${space}${replay(result)}`
          : `${named(`${tasks.join(", ")}${more}`)} in ${space}${replay(result)}`,
      );
      // A newer change by a script of the same person, which no undo reaches.
      const scripted = result["script_change"] as Result | undefined;
      if (scripted !== undefined) {
        lines.push(
          `Not undone: a script ${SCRIPT_VERBS[str(scripted["change"])] ?? "changed"} ${str(scripted["task"])} after that, and a script's changes are not on your undo stack.`,
        );
      }
      break;
    }
    case "receipt.get":
      lines.push(
        result["found"] === true
          ? `${String(result["status"])} at ${String(result["decided_at"])}, as of ${String(result["as_of"])}`
          : "No receipt for that request ID in this writer scope: nothing was written under it, and the request can be sent again.",
      );
      break;
    case "prefs.manage":
      // `ttasks prefs`: one key a line, its value or what it takes; a set says what
      // it changed from and to, or that the value was so already.
      if (result["action"] === "set" && Array.isArray(result["changed"])) {
        for (const change of result["changed"] as Result[]) {
          lines.push(prefChangeText(change), ...levelLines(change["to"]));
        }
        lines.push(...levelsReport(result));
        if (result["changed"].length > 0 || result["moved"] !== undefined) break;
        lines.push("Nothing changed: the value was so already.");
      }
      for (const pref of (result["prefs"] as Result[] | undefined) ?? []) {
        const shown =
          result["action"] === "describe"
            ? `${str(pref["summary"])} (${str(pref["shape"])})`
            : `${prefShown(pref["value"])}${pref["is_default"] === true ? " (default)" : ""}`;
        const fixed = pref["fixed"] === true ? " · fixed in this build" : "";
        lines.push(
          `${str(pref["key"])}: ${shown}${fixed}`,
          ...(result["action"] === "describe" ? [] : levelLines(pref["value"])),
        );
      }
      break;
    case "launch.open": {
      // `ttasks brief`: the pointer brief itself, ready to paste, or how the launch stands.
      const launch = (result["launch"] ?? {}) as Result;
      const copy = result["copy"];
      if (typeof copy === "string") lines.push(copy);
      else lines.push(`Launch ${String(launch["reference"])}: ${String(launch["state"])}`);
      const left = leftOutLine(launch);
      if (left !== undefined) lines.push(left);
      break;
    }
    default:
      return `${JSON.stringify(result, null, 2)}\n`;
  }
  // A warning is part of what happened: a person reads it here, as an agent does in its answer.
  for (const warning of (result["warnings"] as unknown[] | undefined) ?? []) {
    lines.push(`Warning: ${str(warning)}`);
  }
  return `${lines.join("\n")}\n`;
}

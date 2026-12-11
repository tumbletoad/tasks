// The request path's errors: every failure becomes the contract's error body. Storage's codes
// map through contracts' table. Bodies never quote a value the caller sent: issues
// name a path and a fixed sentence, and storage's messages are fixed sentences.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import {
  a1ErrorBody,
  agentGivesBase,
  AppError,
  cliFaces,
  coreOf,
  defOf,
  descriptionOf,
  findEntry,
  userOnlyIn,
  ReceiptGetResult,
  receiptResult,
  type ErrorBody,
} from "@ttasks/contracts";
import { shellWord } from "@ttasks/launch/shell-line";
import { StorageError, type Receipt, type WriteResult } from "@ttasks/storage";
import { USER_ONLY, type CliSurface, type Surface } from "./caller.ts";

export type { CliSurface, Surface } from "./caller.ts";

/**
 * Refuses an agent's call that uses what only the user may give (contracts' user-only.ts), as
 * anything else only the user may do. The same list keeps it out of the MCP tool list.
 */
export function refuseUserOnly(
  entry: string,
  input: Readonly<Record<string, unknown>>,
  audience: "user" | "agent",
): void {
  if (userOnlyIn(entry, input, audience) !== undefined) throw USER_ONLY();
}

/** One field the handler refuses: a fixed sentence at a path. */
export function invalid(path: string, message: string, hint?: string): AppError {
  return new AppError({
    code: "invalid_input",
    message: `${message}.`,
    ...(hint === undefined ? {} : { hint }),
    data: { issues: [{ path, message }] },
  });
}

/**
 * Zod's issue codes as fixed sentences: a message never quotes a value of the input. An unknown
 * key is named only when it is shaped as a field's name (`unknownFields`).
 */
const ISSUE: Readonly<Record<string, string>> = {
  invalid_type: "Wrong type",
  too_big: "Over its limit",
  too_small: "Too short or too few",
  invalid_value: "Not an allowed value",
  invalid_format: "Wrong format",
  invalid_union: "Not one of the allowed forms",
  unrecognized_keys: "Unknown field",
  not_multiple_of: "Not an allowed number",
};

/** The value at a schema issue's path in the input, or undefined where nothing is. */
function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let node = input;
  for (const key of path) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<PropertyKey, unknown>)[key];
  }
  return node;
}

/** The form of a field whose pattern the caller cannot see in its name, by the field's name. */
const FORMATS: Readonly<Record<string, string>> = {
  request_id: "16 to 64 characters from A-Z, a-z, 0-9, _ and -",
  file: "A file's ID alone: at_ and 26 letters and digits",
};

/**
 * A limit as the caller fixes it: what the field takes at most and how much it was given. Only
 * lengths and counts, never the value.
 */
function overLimit(maximum: unknown, origin: unknown, value: unknown): string {
  const most = typeof maximum === "number" || typeof maximum === "bigint" ? String(maximum) : "";
  if (most === "") return ISSUE["too_big"] ?? "Over its limit";
  if (origin === "string") {
    const given = typeof value === "string" ? `, not ${String(value.length)}` : "";
    return `At most ${most} characters${given}`;
  }
  if (origin === "array") {
    const given = Array.isArray(value) ? `, not ${String(value.length)}` : "";
    return `At most ${most} items${given}`;
  }
  return `At most ${most}`;
}

/** A contract's schema, as contracts reads its definition. */
type Schema = Parameters<typeof defOf>[0];

/** A key an agent mistook for a field: shaped as one, so naming it repeats no text of a task. */
const FIELD_NAME = /^[a-z][a-z0-9_]{0,39}$/u;

/** The names of the fields the object at `path` of `schema` takes: of every form a union allows. */
function fieldsAt(schema: Schema, path: readonly PropertyKey[]): string[] {
  const def = defOf(schema);
  const inner = (["innerType", "in", "element"] as const).find((k) => def[k] !== undefined);
  if (def.type !== "object" && def.type !== "union" && inner !== undefined) {
    return fieldsAt(def[inner] as Schema, def.type === "array" ? path.slice(1) : path);
  }
  if (def.type === "union") {
    return (def["options"] as Schema[]).flatMap((option) => fieldsAt(option, path));
  }
  if (def.type !== "object") return [];
  const shape = def["shape"] as Record<string, Schema>;
  if (path.length === 0) return Object.keys(shape);
  const next = shape[String(path[0])];
  return next === undefined ? [] : fieldsAt(next, path.slice(1));
}

/** The field at `path` of `schema`: in the first form of a union that has it. */
function fieldAt(schema: Schema, path: readonly PropertyKey[]): Schema | undefined {
  if (path.length === 0) return schema;
  const def = defOf(schema);
  const inner = (["innerType", "in", "element"] as const).find((k) => def[k] !== undefined);
  if (def.type !== "object" && def.type !== "union" && inner !== undefined) {
    return fieldAt(def[inner] as Schema, def.type === "array" ? path.slice(1) : path);
  }
  if (def.type === "union") {
    for (const option of def["options"] as Schema[]) {
      const found = fieldAt(option, path);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (def.type !== "object") return undefined;
  const next = (def["shape"] as Record<string, Schema>)[String(path[0])];
  return next === undefined ? undefined : fieldAt(next, path.slice(1));
}

/** A number out of its range, as its field says it: "From 1 to 4. 1 highest, 4 none". */
function outOfRange(schema: Schema | undefined, path: readonly PropertyKey[]): string | undefined {
  const field = schema === undefined ? undefined : fieldAt(schema, path);
  if (field === undefined) return undefined;
  const core = coreOf(field) as Schema & { minValue?: number | null; maxValue?: number | null };
  if (defOf(core).type !== "number") return undefined;
  const { minValue: min, maxValue: max } = core;
  if (typeof min !== "number" || typeof max !== "number") return undefined;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return undefined;
  const said = descriptionOf(field);
  return `From ${String(min)} to ${String(max)}${said === undefined ? "" : `. ${said}`}`;
}

/** Edits from `a` to `b`: inserts, deletes and changes of one letter. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const change = (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min(change, (row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

/** The field `key` was most likely meant as: one it begins with or that begins with it, or two edits away. */
function closest(key: string, fields: readonly string[]): string | undefined {
  const near = fields
    .filter((f) => f !== key && (key.startsWith(f) || f.startsWith(key) || distance(key, f) <= 2))
    .sort((a, b) => distance(key, a) - distance(key, b));
  return near[0];
}

/** At most this many of the fields a place takes, named beside an unknown one. */
const FIELDS_NAMED = 20;

/** The fields a place takes, as an unknown field's issue names them. */
function fieldsHere(fields: readonly string[]): string {
  const all = [...new Set(fields)];
  const more = all.length - FIELDS_NAMED;
  return `Fields here: ${all.slice(0, FIELDS_NAMED).join(", ")}${more > 0 ? `, and ${String(more)} more` : ""}`;
}

/**
 * One issue for each unknown key, at the key's own path with the field it was likely meant as,
 * when the key is shaped as a field's name; any other key is not repeated, as a value is not. The
 * first key with no field close to it names the fields the place takes.
 */
function unknownFields(
  keys: readonly string[],
  path: readonly PropertyKey[],
  schema: Schema | undefined,
): { path: string; message: string }[] {
  const fields = schema === undefined ? [] : fieldsAt(schema, path);
  const at = path.map(String);
  const named = keys.filter((k) => FIELD_NAME.test(k));
  const lost = named.find((key) => closest(key, fields) === undefined);
  return [
    ...named.map((key) => {
      const meant = closest(key, fields);
      return {
        path: [...at, key].join("."),
        message:
          meant !== undefined
            ? `Unknown field; did you mean ${meant}?`
            : key === lost && fields.length > 0
              ? `Unknown field. ${fieldsHere(fields)}`
              : "Unknown field",
      };
    }),
    ...(named.length < keys.length ? [{ path: at.join("."), message: "Unknown field" }] : []),
  ];
}

/**
 * A schema failure: `too_large` when every issue is a limit (over a field, item or
 * request limit), else `invalid_input`, with each issue's path and a fixed sentence: a limit says
 * how much the field takes and how much it got, a format what it looks like. A field the input
 * leaves out is `Missing`, never a wrong type: the caller gave nothing to be wrong. An unknown
 * field is named, with the one of `schema` it was likely meant as.
 * `face` and `entry` say where the caller reads its help: a command names its own.
 */
export function schemaFailure(
  error: {
    readonly issues: readonly {
      readonly code: string;
      readonly path: readonly PropertyKey[];
      readonly maximum?: unknown;
      readonly origin?: unknown;
      readonly keys?: readonly string[];
    }[];
  },
  input?: unknown,
  face: Face = "mcp",
  entry?: string,
  schema?: Schema,
): AppError {
  const issues = error.issues.slice(0, 20).flatMap((issue) => {
    if (issue.code === "unrecognized_keys" && issue.keys !== undefined) {
      return unknownFields(issue.keys, issue.path, schema);
    }
    const path = issue.path.map(String).join(".");
    const value = valueAt(input, issue.path);
    const format = FORMATS[String(issue.path[issue.path.length - 1])];
    const range =
      (issue.code === "too_big" || issue.code === "too_small") && issue.origin === "number"
        ? outOfRange(schema, issue.path)
        : undefined;
    return {
      path,
      message:
        issue.code === "invalid_type" && value === undefined
          ? "Missing"
          : range !== undefined
            ? range
            : issue.code === "too_big"
              ? overLimit(issue.maximum, issue.origin, value)
              : issue.code === "invalid_format" && format !== undefined
                ? format
                : (ISSUE[issue.code] ?? "Invalid"),
    };
  });
  const tooLarge = error.issues.every((issue) => issue.code === "too_big");
  const found = face === "cli" && entry !== undefined ? findEntry(entry) : undefined;
  const verb = found === undefined ? undefined : cliFaces(found)[0]?.verb;
  const help = verb === undefined ? undefined : `Run ${CLI_NAME} help ${verb} for the arguments.`;
  return new AppError({
    code: tooLarge ? "too_large" : "invalid_input",
    message: tooLarge ? "The input is over a limit." : "The input does not match the operation.",
    ...(help === undefined ? {} : { hint: help }),
    data: { issues },
  });
}

/** A failure of the storage layer (StorageError) as its body, through the code table. */
export function storageFailure(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof StorageError) {
    const body = a1ErrorBody(error.code, error.message);
    return new AppError(body);
  }
  return new AppError({ code: "internal", message: "Something went wrong in the service." });
}

/**
 * A request ID whose receipt in the caller's writer scope is another request's, decided at `at`,
 * as the writer refuses one (REQUEST_ID_REUSED).
 */
export function requestIdReused(at: number): AppError {
  return new AppError(
    a1ErrorBody(
      "REQUEST_ID_REUSED",
      "This request ID was used for another change: review it, then use a new ID",
      { field: "request_id", at },
    ),
  );
}

/**
 * A retry of a request another version of TTasks decided, answered from its receipt alone: no
 * answer of the tool is rebuilt and nothing else is read. It says that the request was applied
 * before and nothing was written now, with what receipt.get shows of it: its position and each row
 * it made or changed. A stored result this version cannot read leaves the request ID alone.
 */
export function appliedEarlier(receipt: Receipt): AppError {
  const found = shownOf(receipt);
  const rows = [
    ...new Set(
      (found?.results ?? []).map((r) =>
        r.ref === undefined ? r.id : r.entry === undefined ? r.ref : `${r.ref} ${r.entry}`,
      ),
    ),
  ];
  const named =
    rows.length === 0
      ? ""
      : ` (${rows.slice(0, 10).join(", ")}${rows.length > 10 ? `, ${String(rows.length - 10)} more` : ""})`;
  const did =
    found?.status === "unchanged"
      ? "found nothing to change for this request"
      : "applied this request";
  return new AppError({
    code: "applied_earlier",
    message: `Another version of ${PRODUCT_NAME} ${did} before${named}: nothing was written now.`,
    hint: "Do not send it again under a new request ID. Read the task for how it is now.",
    data: { request: receipt.request_id, ...(found === undefined ? {} : { receipt: found }) },
  });
}

/** The receipt as receipt.get returns it, or undefined when its stored result cannot be read. */
function shownOf(receipt: Receipt) {
  try {
    const parsed = ReceiptGetResult.safeParse(receiptResult(receipt));
    return parsed.success && parsed.data.found ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** The input path of the caller's own operation `op`, with the field a refusal names there. */
export type PathOf = (op: number, field: string | undefined) => string | undefined;

/**
 * Where the caller reads a hint: the commands a person types, an agent's tools, or the UI; or a
 * command line's text call (Caller.surface), whose commands carry its platform's quoting and
 * the space it named. A structured answer (`--json`) never gets the last.
 */
export type Face = "cli" | "mcp" | "ui" | CliSurface;

export const TOOL_SURFACE: Surface = { face: "mcp" };

/**
 * A next call in the words of `surface`: `tool`, the tool call as an agent's tools take it, or
 * the command `argv` (the words after the command's name), quoted for the shell so it works as
 * printed. A word such as `<name>` is what the reader fills in, and stands as it is. In an agent's
 * shell a command that takes the base of the agent's read names `--base`. A command that cannot be
 * quoted points to its verb's help.
 */
export function act(surface: Surface, tool: string, argv: readonly string[]): string {
  if (surface.face === "mcp") return tool;
  // `--input`'s JSON carries its own base.
  const based =
    !surface.person &&
    agentGivesBase(argv[0] ?? "", argv[1]) &&
    !argv.includes("--base") &&
    !argv.includes("--input");
  const words = [
    CLI_NAME,
    ...argv,
    ...(based ? ["--base", "<as_of>"] : []),
    ...(surface.space === undefined ? [] : ["--space", surface.space]),
  ];
  const quoted = words.map((word) =>
    PLACEHOLDER.test(word) ? word : shellWord(surface.platform, word),
  );
  return quoted.every((word) => word !== undefined)
    ? quoted.join(" ")
    : `${CLI_NAME} help ${argv[0] ?? ""}`.trimEnd();
}

/**
 * A hint in the words of `face`: the tools' own sentence for every structured answer, and for a
 * command line's text call the sentence `shell` makes with its commands.
 */
export const forFace = (
  face: Face,
  tools: string,
  shell: (surface: CliSurface) => string,
): string => (typeof face === "object" ? shell(face) : tools);

/**
 * A finish that named no pages: stored as said to every reader, and given a command line's way to
 * name them when its answer is rendered (render.ts), so a replay reads right in either mode.
 */
export const NO_LIBRARY = 'Next time give library: the pages you updated, or "nothing reusable".';

/** After a conflict, what was written since wins where it contradicts the change: a retry never undoes the person's newer word. */
const STILL_HOLDS = "If the newer value contradicts your change, keep it; else";

/**
 * After a conflict, a command line's way on: the command fills a new request ID and, where none is
 * given, reads a fresh base; a base it is given is sent as it is.
 */
export const AGAIN = `${STILL_HOLDS} run the command again with that read's as_of as its base.`;

/** After a conflict, the tools' way on. */
export const SEND_AGAIN = `${STILL_HOLDS} send the change with a new request ID.`;

/** A word no shell needs quoted: a printed command names a space or a project so where it can. */
export const PLAIN_WORD = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

/** What the reader fills in: `<name>`, a path of such, or a field's value such as `repeat=<rule>`. */
const PLACEHOLDER = /^(?:[a-z_]+=|<[a-z]+>=)?<[a-z][a-z_ -]*>(?:\/<[a-z][a-z_ -]*>)*$/u;

/**
 * How the caller on `face` does `entry`: the command or the tool, or nothing in the UI. For a
 * command line's text call the face is its surface, and the command works as printed, in the
 * space the command named. `args` are the words after the verb, a quoted one as one word.
 */
export function way(face: Face, entry: string, args: string): string | undefined {
  const found = findEntry(entry);
  if (face === "mcp") return found?.faces.mcp?.tool ?? entry;
  if (face === "ui") return undefined;
  const verb = (found === undefined ? undefined : cliFaces(found)[0])?.verb ?? entry;
  if (typeof face === "object") {
    const words = [...args.matchAll(/"([^"]*)"|(\S+)/gu)].map((m) => m[1] ?? m[2] ?? "");
    return act(face, "", [verb, ...words]);
  }
  return `${CLI_NAME} ${verb}${args === "" ? "" : ` ${args}`}`;
}

const said = (words: string, how: string | undefined) =>
  how === undefined ? `${words}.` : `${words}: ${how}.`;

/** The hint of a refusal whose remedy is another call, in the words of the caller's face. */
function hintOf(code: string, face: Face): string | undefined {
  switch (code) {
    case "TASK_NOT_ACTIVE":
      return said("Reopen it first", way(face, "task.reopen", "<task> --reason <why>"));
    case "OPEN_SUBTASKS":
      // An agent is told when "all" is right: a person chooses in the dialog.
      return face === "mcp"
        ? 'Send it again with subtasks: "all" only if this work finished its open subtasks, else "only" (this task alone).'
        : typeof face === "object"
          ? "Run the command again with --subtasks all only if this work finished its open subtasks, else --subtasks only (this task alone)."
          : "Send it again with subtasks: only (this task alone) or all (its open subtasks too).";
    case "UNDO_BEFORE_FLOOR":
      return "Changes from before the space's last format change stay as they are.";
    case "USER_ONLY":
      return "Tell the person what you would do.";
    case "BASE_REQUIRED":
      return baseHint(face);
    default:
      return undefined;
  }
}

/**
 * A task's change sent without the base of the read it was decided on: read it, and send that
 * read's `as_of`. A command line reads the task it named, or without one its session's task.
 * Other entries say their own read (readAgainHints).
 */
function baseHint(face: Face): string {
  if (typeof face !== "object") return "Read it, then send base: the as_of of that read.";
  const task = face.input?.["task"];
  const read = act(face, "", ["show", ...(typeof task === "string" ? [task] : [])]);
  return `Read it: ${read}. If your change still holds, run the command again with --base and the as_of that read prints.`;
}

/**
 * The refusals of a change whose read is not the task's, in the words of `face`: without a base,
 * or with one older than a change since. `tool` is the tools' read, `argv` the command's.
 */
export function readAgainHints(
  face: Face,
  tool: string,
  argv: readonly string[],
): Record<"BASE_REQUIRED" | "conflict", string> {
  if (typeof face !== "object") {
    return {
      BASE_REQUIRED: `Read it with ${tool}, then send base: the as_of of that read.`,
      conflict: `Read it again with ${tool}. ${SEND_AGAIN}`,
    };
  }
  const read = act(face, "", argv);
  return {
    BASE_REQUIRED: `Read it: ${read}. If your change still holds, run the command again with --base and the as_of that read prints.`,
    conflict: `Read it again: ${read}. ${AGAIN}`,
  };
}

/** The way on from a task no reference names in the space: find it by its words. */
export const FIND_TASK = "Find the task with search (ttasks find).";

/** The way on from a project's change sent without the base of a list that showed it. */
export const LISTED_BASE = "Pass base: the as_of of the answer that last listed the project.";

/**
 * A refusal as a command line's text call says it: a way on that is a fixed sentence for every
 * reader becomes a command that runs in the space the command named.
 */
export function refusalFor(body: ErrorBody, surface: CliSurface): ErrorBody {
  if (body.hint === FIND_TASK) {
    return { ...body, hint: `Find the task with ${act(surface, "", ["find", "<text>"])}.` };
  }
  if (body.hint === LISTED_BASE) {
    const list = act(surface, "", ["project", "list"]);
    return {
      ...body,
      hint: `List the projects: ${list}. If your change still holds, run the command again with --base and the as_of that list prints.`,
    };
  }
  return body;
}

/** A conflict's `reason` when complete_task's wrap-up was held. */
const ALREADY_WRAPPED = "already_wrapped";
const WRAPPED = "The task is already wrapped up with another outcome, so nothing was changed.";

/** What to do about a task wrapped up already: log on it, or reopen it and finish it again. */
function wrappedHint(face: Face, task: string | undefined): string {
  const ref = task ?? "<task>";
  return [
    said("To add to it, log an entry", way(face, "entry.add", `${ref} <text>`)),
    said("To finish it again, reopen it first", way(face, "task.reopen", `${ref} --reason <why>`)),
  ].join(" ");
}

/**
 * Who wrote a version, as people read it: an import, the user, else the actor's label.
 * read.ts labels entries and history rows by the same rule.
 */
export const byOf = (by: { kind: string; label: string; origin?: string }): string =>
  by.origin === "import" ? "import" : by.kind === "human" ? "user" : by.label;

/**
 * Whether a conflict is complete_task's held wrap-up: every conflict is on `wrap` of
 * the request's `once` wrap-up operation, on a task the writer found wrapped. A base conflict on
 * that operation finds the task not wrapped (else it is held), so the value tells them apart. A
 * replay's receipt holds no value, and is read as held, the case a person meets.
 */
function heldWrapUp(result: WriteResult, op: number | undefined): boolean {
  if (op === undefined || result.status !== "conflict" || result.conflicts.length === 0) {
    return false;
  }
  return result.conflicts.every((c) => {
    if (c.entity !== "tasks" || c.field !== "wrap" || c.op !== op) return false;
    if (c.value === undefined) return true;
    return (
      typeof c.value === "object" &&
      c.value !== null &&
      (c.value as Record<string, unknown>)["wrap_state"] === "wrapped"
    );
  });
}

/**
 * A conflict or a refusal the writer decided, as its body. `hints` replaces a code's hint
 * where one entry's remedy differs, and `conflict` is the hint of a change made since the base to something other than a task. `wrapUp` is the
 * index of complete_task's `once` wrap-up operation, the only one the writer holds whatever the
 * base. `face` is where the caller reads the hint: a command names commands, a tool tools. `own`
 * turns the request's operation index into the caller's own, undefined for one it did not ask for.
 * `pathOf` names where in the input that operation came from, so the caller fixes that draft.
 */
export function resultFailure(
  result: WriteResult,
  hints: Readonly<Record<string, string>> = {},
  wrapUp?: number,
  face: Face = "mcp",
  own: (i: number) => number | undefined = (i) => i,
  pathOf?: PathOf,
): AppError {
  const problem = result.error;
  const op = problem?.op === undefined ? undefined : own(problem.op);
  // complete_task on a task wrapped up already with another outcome: the
  // writer holds the wrap-up whatever the base, so a fresh read changes nothing. The message says
  // what happened, `reason` names it for a script, and the hint says what the person can do.
  const wrapped = heldWrapUp(result, wrapUp);
  const hint = wrapped
    ? wrappedHint(face, result.conflicts[0]?.ref)
    : problem === undefined
      ? undefined
      : (hints[problem.code] ?? hintOf(problem.code, face));
  // The base is the request's own, beside every operation.
  const path =
    problem?.field === "base"
      ? "base"
      : op === undefined
        ? undefined
        : pathOf?.(op, problem?.field);
  let base: ErrorBody =
    problem === undefined
      ? { code: "conflict", message: "A field changed after the base: read again." }
      : {
          ...a1ErrorBody(problem.code, wrapped ? WRAPPED : problem.message, {
            ...(op === undefined ? {} : { op }),
            ...(problem.field === undefined ? {} : { field: problem.field }),
            ...(problem.at === undefined ? {} : { at: problem.at }),
            ...(problem.reason === undefined ? {} : { reason: problem.reason }),
          }),
          ...(hint === undefined ? {} : { hint }),
        };
  if (path !== undefined && problem !== undefined) {
    base = { ...base, data: { ...base.data, issues: [{ path, message: problem.message }] } };
  }
  if (problem?.holders !== undefined) {
    base = { ...base, data: { ...base.data, holders: problem.holders } };
  }
  if (problem?.subtasks !== undefined) {
    base = { ...base, data: { ...base.data, subtasks: problem.subtasks } };
  }
  if (result.status !== "conflict") {
    return new AppError(result.replayed === true ? withReplay(base) : base);
  }
  const conflicts = result.conflicts.map((c) => ({
    ...(c.ref === undefined ? {} : { task: c.ref }),
    // A row other than the task itself, by its table and ID: a link, a page, or a child row that
    // keeps a create from being undone or a redo from taking a key. A source belongs to
    // no one task, so its ID is all that names it.
    ...(c.id === c.task ? {} : { entity: c.entity, id: c.id }),
    field: c.field,
    ...(c.value === undefined ? {} : { value: c.value }),
    // An undo's: what the change wrote, and what undoing it would set back.
    ...(c.wrote === undefined ? {} : { wrote: c.wrote }),
    ...(c.restore === undefined ? {} : { restore: c.restore }),
    version: c.version,
    by: byOf(c.by),
    at: new Date(c.at).toISOString(),
  }));
  return new AppError({
    ...base,
    hint:
      hint ??
      hints["conflict"] ??
      forFace(face, `Read the task again. ${SEND_AGAIN}`, (surface) => {
        const ref = result.conflicts.find((c) => c.ref !== undefined)?.ref;
        const read =
          ref === undefined
            ? "Read the task again"
            : `Read it again: ${act(surface, "", ["show", ref])}`;
        return `${read}. ${AGAIN}`;
      }),
    data: {
      ...base.data,
      ...(wrapped ? { reason: ALREADY_WRAPPED } : {}),
      as_of: result.as_of,
      conflicts,
      ...(result.replayed === true ? { replayed: true } : {}),
    },
  });
}

function withReplay(body: ErrorBody): ErrorBody {
  return { ...body, data: { ...body.data, replayed: true } };
}

/**
 * A space the service does not serve, or not now. `wayOut`: what the space's state tells a person
 * to run, which `ttasks space list` shows with the space's folder.
 */
export function spaceUnavailable(
  reason: string,
  retryable: boolean,
  state?: string,
  wayOut?: string,
): AppError {
  return new AppError({
    code: "space_unavailable",
    message:
      reason === "opening"
        ? "The space is still opening."
        : "The service does not serve that space now.",
    hint: retryable
      ? "Try again in a moment."
      : wayOut === undefined
        ? "Run ttasks space list."
        : `${wayOut} Run ttasks space list for its folder.`,
    data: { reason, retryable, ...(state === undefined ? {} : { state }) },
  });
}

/**
 * A write to a space that takes no write on this machine (`read_only`). `message`, when
 * given, says why in the words people read (a synced folder, a network file system); it
 * never holds a path.
 */
export function readOnly(reason: string | undefined, message?: string): AppError {
  return new AppError({
    code: "read_only",
    message: message ?? "The space is read-only on this computer.",
    data: { reason: reason ?? "read_only", retryable: false },
  });
}

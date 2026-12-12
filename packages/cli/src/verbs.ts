// A generated verb: its arguments into the entry's input, the fields the CLI
// fills itself (the `auto` fields), one `op/call`, and the result printed.
//
// Retries. A write gets a request ID from --request-id, or a new one that the CLI prints on stderr
// with --json, and on a failure or a Ctrl+C after which the write may have applied, so a retry can
// pass it. A write that needs a base and has no --base reads one only when no
// receipt exists: with --request-id the CLI first asks for the receipt in its own writer scope
// (`receipt.get`), and when there is one it sends the same input with the receipt's `as_of` as
// base. The receipt's fingerprint covers the input without the base, so the service replays the
// stored result and nothing is expanded again. Without a receipt it reads the base (baseRead) and
// sends that read's `as_of`, except where an agent's shell gives the base of its own read
// (agentGivesBase): a base read as it writes would hide a person's edit since that read.
import { randomBytes } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";
import { LocalError } from "@ttasks/bridge/protocol";
import { agentGivesBase, findEntry, type ErrorBody } from "@ttasks/contracts";
import {
  faceOfInput,
  isRequestId,
  parseVerb,
  REQUEST_ID_RULE,
  UsageError,
  writes,
  type Globals,
  type VerbSpec,
} from "./args.ts";
import { connectService, transportError, type ConnectOptions, type Session } from "./connect.ts";
import { agentShell, currentFolder, personAtTerminal, type Io } from "./io.ts";
import { bodyOf, printError, printUsage, render } from "./output.ts";

/** A new request ID: 128 random bits, 22 characters of base64url. */
export const newRequestId = (): string => randomBytes(16).toString("base64url");

/** A transport failure from the client library, as the TTasks error body. */
export function asAppError(error: unknown): unknown {
  return error instanceof LocalError
    ? transportError(error.reason, error.retryable, error.detail)
    : error;
}

/** `--input`'s JSON object, from its file or stdin. */
export async function readInput(io: Io, source: string): Promise<Record<string, unknown>> {
  const path = source === "-" || isAbsolute(source) ? source : join(currentFolder(io), source);
  let text: string;
  try {
    text = source === "-" ? await io.readStdin() : await io.readFile(path);
  } catch {
    throw new UsageError("--input cannot be read");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new UsageError("--input is not JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new UsageError("--input is not a JSON object");
  }
  return value as Record<string, unknown>;
}

/** A folder value that names itself: `cwd`, or one under `~`, which the service expands. */
const namesItself = (value: string): boolean =>
  value === "cwd" || value === "~" || value.startsWith("~/") || value.startsWith("~\\");

/**
 * A folder given relative to the working folder (`--folder .`, `folder=../portal`) made absolute
 * here, as `ttasks space` does with its folders: the service never reads a relative path against its
 * own working folder. Every folder field of the input: organize's `folder`, a task update's
 * `set.folder`, a draft's or a follow-up's `folder`; and the files an entry attaches.
 */
function absoluteFolders(input: Record<string, unknown>, cwd: () => string): void {
  const fix = (holder: unknown): void => {
    if (typeof holder !== "object" || holder === null || Array.isArray(holder)) return;
    const record = holder as Record<string, unknown>;
    const folder = record["folder"];
    if (
      typeof folder === "string" &&
      folder !== "" &&
      !namesItself(folder) &&
      !isAbsolute(folder)
    ) {
      record["folder"] = resolve(cwd(), folder);
    }
  };
  fix(input);
  fix(input["set"]);
  for (const list of [input["tasks"], input["follow_ups"]]) {
    if (Array.isArray(list)) list.forEach(fix);
  }
  const files = input["files"];
  if (Array.isArray(files)) {
    input["files"] = files.map((file: unknown) =>
      typeof file === "string" && file !== "" && !isAbsolute(file) ? resolve(cwd(), file) : file,
    );
  }
}

/**
 * What a command prints for a person at a terminal itself, because only the command line says it:
 * where each restored task is back and what went to the Trash (`delete`, `restore`), and the
 * preferences with their descriptions and the levels' moves (`prefs`). A dry run's answer is the
 * command line's for everyone: it says what would change and that nothing did.
 */
const FOR_A_PERSON: ReadonlySet<string> = new Set(["task.delete", "prefs.manage"]);

/**
 * Whether a command prints the service's text: the text an agent's tools read, with its next
 * steps as commands, for every entry with a tool beside it. The rest (FOR_A_PERSON, a dry run, and
 * the entries with no tool: undo and redo, a note taken back, the Trash, a receipt, a brief) print
 * their result here (output.ts).
 */
export function printsServiceText(
  entry: string,
  sent: Readonly<Record<string, unknown>>,
  person: boolean,
): boolean {
  if (findEntry(entry)?.faces.mcp === undefined || sent["dry_run"] === true) return false;
  return !(person && FOR_A_PERSON.has(entry));
}

/**
 * One `op/call` with the call's time limit. Without --json the service sends every refusal with
 * its text, and with `text` the answer itself as the text to print.
 */
function opCall(
  session: Session,
  globals: Globals,
  op: string,
  input: Record<string, unknown>,
  platform?: NodeJS.Platform,
  text = false,
): Promise<unknown> {
  return session.call(
    "op/call",
    {
      op,
      input,
      ...(globals.space === undefined ? {} : { space: globals.space }),
      ...(globals.json || platform === undefined ? {} : { text: { platform, result: text } }),
    },
    { timeoutMs: globals.timeoutS * 1000 },
  );
}

/** The space a result names, for a person's output: by its task reference's prefix. */
function spaceName(session: Session, globals: Globals, result: Record<string, unknown>): string {
  const spaces = session.bound.spaces as { id?: string; name?: string; ref_prefix?: string }[];
  const wanted = globals.space;
  if (wanted !== undefined) {
    const found = spaces.find(
      (s) => s.id === wanted || s.name?.toLowerCase() === wanted.toLowerCase(),
    );
    if (found?.name !== undefined) return found.name;
  }
  // `tasks` lists created tasks (`ttasks add`) or, for an undo or redo, their references.
  const first = (result["tasks"] as unknown[] | undefined)?.[0];
  const listed = typeof first === "string" ? first : (first as { ref?: string } | undefined)?.ref;
  const ref = (typeof result["task"] === "string" ? result["task"] : listed) ?? "";
  const prefix = ref.slice(0, Math.max(0, ref.indexOf("-")));
  return (
    spaces.find((s) => s.ref_prefix === prefix)?.name ??
    spaces.find((s) => s.name !== undefined)?.name ??
    "the space"
  );
}

/** The writes of a page that need no base. */
const UNBASED_PAGE_WRITES: ReadonlySet<string> = new Set(["create", "move", "link", "unlink"]);

/**
 * The read whose `as_of` is the base of a write that has none: for a verb about a task, that task,
 * or without one the session's bound task, as the write itself takes it; for a verb about several,
 * the first of them; else the read action of
 * the verb's own entry (a group's change reads the groups, a setting's the settings), which shows
 * the space as the person sees it now. A create makes something new and needs no base: undefined.
 */
export function baseRead(
  verb: Pick<VerbSpec, "entry" | "actions" | "positionals" | "flags">,
  input: Readonly<Record<string, unknown>>,
): { readonly op: string; readonly input: Record<string, unknown> } | undefined {
  // A page's write is based on the read of that page, or of the node whose texts it sets. A
  // create, a move and a link need none, and their target may be a source, which `read` does not
  // read.
  if (verb.entry === "page.write") {
    const target = input["target"];
    return typeof target === "string" && !UNBASED_PAGE_WRITES.has(String(input["action"]))
      ? { op: "page.read", input: { target } }
      : undefined;
  }
  const task = input["task"];
  if (
    typeof task === "string" ||
    [...verb.positionals, ...verb.flags].some((arg) => arg.field === "task")
  ) {
    return { op: "task.get", input: typeof task === "string" ? { task } : {} };
  }
  // A verb about several tasks by reference (`ttasks delete M-14 M-15`): the first of them.
  const [first] = Array.isArray(input["tasks"]) ? (input["tasks"] as unknown[]) : [];
  if (typeof first === "string") return { op: "task.get", input: { task: first } };
  const actions = verb.actions;
  const read = actions?.reads[0];
  if (actions === undefined || read === undefined || input[actions.field] === "create") {
    return undefined;
  }
  return { op: verb.entry, input: { [actions.field]: read } };
}

/** What a verb adds to the generic path: `ttasks undo`'s check and question. */
export interface VerbHooks {
  /** Fills fields of the input that the verb's arguments do not give. */
  readonly input?: (input: Record<string, unknown>) => void;
  /**
   * A failure the verb answers itself: its exit code, or undefined to print it as any other.
   * `again` sends the call once more with `changes` over the input and a new request ID, and
   * prints what it returns. `retry` is what a person adds to the same command to send `changes`,
   * for the retry line of a write that may have applied.
   */
  readonly failed?: (
    body: ErrorBody,
    again: (changes: Record<string, unknown>, retry: readonly string[]) => Promise<number>,
  ) => Promise<number | undefined>;
}

export async function runVerb(
  io: Io,
  given: Globals,
  chosen: VerbSpec,
  args: readonly string[],
  options: ConnectOptions,
  present?: (result: Record<string, unknown>, printed: string) => Promise<void>,
  hooks?: VerbHooks,
): Promise<number> {
  // `--space` may name a folder, as the space verbs' <space> does: sent absolute, it names the
  // space that folder serves.
  const named = given.space;
  const globals: Globals =
    named !== undefined && (isAbsolute(named) || named.includes("/") || named.includes("\\"))
      ? { ...given, space: resolve(currentFolder(io), named) }
      : given;
  let input: Record<string, unknown>;
  let verb = chosen;
  try {
    const base = globals.input === undefined ? undefined : await readInput(io, globals.input);
    // `--input` can name the face of a shared verb as its flag does: `{"remove": "3"}` on `note`.
    verb = faceOfInput(chosen, base);
    // stdin is read once: by `--input -`, or by one text argument `-`, never both.
    const stdin =
      globals.input === "-"
        ? () => Promise.reject(new UsageError("Only one argument can read stdin"))
        : () => io.readStdin();
    input = (await parseVerb(verb, args, stdin, base)).input;
  } catch (error) {
    if (error instanceof UsageError) {
      return printUsage(io, globals.json, error.message, error.verb ?? verb.verb);
    }
    throw error;
  }
  // A mixed verb's read action (`ttasks project list`) is a read: no request ID, no base.
  const write = writes(verb, input);
  if (verb.auto.includes("cwd") && input["cwd"] === undefined && io.cwd !== undefined) {
    input["cwd"] = io.cwd;
  }
  absoluteFolders(input, () => currentFolder(io));
  hooks?.input?.(input);
  let generated = false;
  if (write && verb.auto.includes("request_id")) {
    const given = input["request_id"];
    if (globals.requestId !== undefined && given !== undefined && given !== globals.requestId) {
      return printUsage(
        io,
        globals.json,
        "--request-id and --input name two request IDs",
        verb.verb,
      );
    }
    if (given !== undefined && !isRequestId(given)) {
      return printUsage(io, globals.json, `--input's request_id ${REQUEST_ID_RULE}`, verb.verb);
    }
    if (given === undefined) {
      input["request_id"] = globals.requestId ?? newRequestId();
      generated = globals.requestId === undefined;
    }
  }
  const requestId = isRequestId(input["request_id"]) ? input["request_id"] : undefined;
  // A script (--json) keeps the ID it can retry with. A person reads it only when a retry is the
  // way out: the failure below names it.
  if (write && generated && requestId !== undefined && globals.json && !globals.quiet) {
    io.stderr(`request ${requestId}\n`);
  }

  let session: Session;
  try {
    session = await connectService(io, options);
  } catch (error) {
    // No call was sent, so nothing is in doubt: no retry line.
    return printError(io, globals.json, bodyOf(asAppError(error)));
  }
  try {
    if (write && verb.auto.includes("base") && input["base"] === undefined) {
      // A retry finds its receipt first and reads no fresh base: any request ID the
      // caller gave, through --request-id or --input, may be a retry.
      if (!generated && requestId !== undefined) {
        const receipt = (await opCall(
          session,
          globals,
          "receipt.get",
          { request: requestId },
          io.platform,
        )) as {
          found: boolean;
          as_of?: string;
        };
        if (receipt.found && receipt.as_of !== undefined) input["base"] = receipt.as_of;
      }
      const own = agentShell(io) && agentGivesBase(verb.verb, input["action"]);
      const source = input["base"] === undefined && !own ? baseRead(verb, input) : undefined;
      if (source !== undefined) {
        const read = (await opCall(session, globals, source.op, source.input, io.platform).catch(
          (error: unknown) => {
            // A verb about several tasks reads one only for a base: one it cannot read (its
            // creation undone, or none) is the write's to name, with what to do. Without a base
            // the write changes nothing.
            if (Array.isArray(input["tasks"]) && bodyOf(asAppError(error)).code === "not_found") {
              return {};
            }
            throw error;
          },
        )) as { as_of?: string };
        if (typeof read.as_of === "string") input["base"] = read.as_of;
      }
    }
    const send = async (sent: Record<string, unknown>): Promise<number> => {
      // A quiet write prints nothing, so it asks for no text.
      const text =
        !globals.json &&
        !(globals.quiet && write) &&
        printsServiceText(verb.entry, sent, personAtTerminal(io));
      const result = (await opCall(
        session,
        globals,
        verb.entry,
        sent,
        io.platform,
        text,
      )) as Record<string, unknown>;
      // A paired entry's only way out is the service's text: no formatter here can print it.
      const printed = text
        ? `${String(result["text"])}\n`
        : globals.json
          ? `${JSON.stringify(result)}\n`
          : !globals.quiet || !write
            ? render(verb.entry, result, spaceName(session, globals, result), {
                space: globals.space,
                restore: sent["restore"] === true,
                person: personAtTerminal(io),
                platform: io.platform,
              })
            : "";
      // A verb with its own output (`ttasks brief --copy`) is given the result and what it would
      // print.
      if (present !== undefined) await present(result, printed);
      else io.stdout(printed);
      return 0;
    };
    try {
      interruptible(requestId, []);
      return await send(input);
    } catch (error) {
      // The call ended: a failure after which it may have applied prints its retry line below, and
      // Ctrl+C at a question that follows (undo's) has nothing in doubt.
      io.onInterrupt?.(undefined);
      const body = bodyOf(asAppError(error));
      const answered = await hooks?.failed?.(body, async (changes, retry) => {
        const id = newRequestId();
        try {
          interruptible(id, retry);
          return await send({ ...input, ...changes, request_id: id });
        } catch (failed) {
          return failure(failed, id, retry);
        }
      });
      if (answered !== undefined) return answered;
      throw error;
    }
  } catch (error) {
    return failure(error, requestId, []);
  } finally {
    io.onInterrupt?.(undefined);
    session.close();
  }

  /**
   * How to retry a write that may have applied without doing it twice: the same command with these
   * arguments. Undefined for a read, or with --quiet.
   */
  function retryLine(id: string | undefined, retry: readonly string[]): string | undefined {
    return write && id !== undefined && !globals.quiet
      ? `Retry with: ${[...retry, "--request-id", id].join(" ")}\n`
      : undefined;
  }

  /** Ctrl+C while a write is sent leaves the person not knowing whether it applied. */
  function interruptible(id: string | undefined, retry: readonly string[]): void {
    io.onInterrupt?.(retryLine(id, retry));
  }

  function failure(error: unknown, id: string | undefined, retry: readonly string[]): number {
    const body = bodyOf(asAppError(error));
    const line = retryLine(id, retry);
    if (line !== undefined && body.data?.["retryable"] === true) io.stderr(line);
    return printError(io, globals.json, body);
  }
}

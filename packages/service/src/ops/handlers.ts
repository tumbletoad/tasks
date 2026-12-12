// The request path for operations (`op/call` and `op/list`). One function per registry entry. It is
// independent of the transport: the
// local endpoint calls it now, MCP and HTTP call the same functions with
// their own caller. For every call:
//
//   entry → exposure (the class may call it) → principal (audience, actor, writer scope)
//   → the space, and for a write its request's receipt: a request the writer accepted is a retry,
//     answered from that receipt, marked `replayed`, before any rule reads its input;
//     a receipt another version of TTasks wrote is answered as applied earlier, and nothing more
//   → the caller's input parsed with the contract (SafeText, defaults, the audience's limits)
//   → reads through the space's reader, writes expanded into storage operations and sent to the
//   space's
//     writer with the scope and the intent
//   → the contract's result, checked against the entry's output schema, or the error body.
//
// A write's answer is built by one function of its entry (ANSWERS) from what the write stored: the
// writer's result and the record the handler sent with the request (`submit`'s `answer`). The
// first answer and every retry are built the same way, so a retry says what the write did. Names
// and lists in an answer are read as of when it is made, in one snapshot whose `as_of` it carries;
// a read that fails leaves them out, and never the answer.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import {
  findEntry,
  AppError,
  FINISHED_CURSOR,
  fitsShape,
  TRASH_CURSOR,
  TREE_DEPTH,
  GROUP_CURSOR,
  isKeyList,
  effortKeys,
  effortNamesFit,
  sizesHeldText,
  type EffortHeld,
  EFFORT_NAME_MAX,
  samePrefValue,
  userOnlyIn,
  FIXED_PREFERENCES,
  LIBRARY_BUDGET,
  mayWrite,
  newerWorkJson,
  NOTHING_REUSABLE,
  opSpec,
  parseInput,
  PREFERENCES,
  readsOnly,
  receiptResult,
  registry,
  RESTORE_MAX,
  SEARCH_IDS,
  shapeText,
  shownSchemaFor,
  type AnyEntry,
  type PreferenceRead,
  type PreferenceSpec,
  type PrefValue,
} from "@ttasks/contracts";
import { isTimeZone, localDate } from "@ttasks/contracts/day";
import { parseRepeat } from "@ttasks/contracts/repeat";
import { formatRule, parseRule } from "@ttasks/contracts/schedule";
import {
  byFolder,
  commandStands,
  folderKey,
  formatEntryRef,
  folderForm,
  formatTaskRef,
  parseTaskRef,
  insideKept,
  intentFingerprint,
  isId,
  newId,
  normaliseSourceKey,
  normaliseStored,
  type InsideFolder,
  type Id,
  type EffortMove,
  type OpResult,
  type PageOwner,
  type SourceFields,
  type Receipt,
  type Row,
  type SpaceWriterHandle,
  type WorkerConnection,
  type WriteRequest,
  type WriteResult,
} from "@ttasks/storage";
import { pathOf, UNDER, underOf } from "./tree-task.ts";
import {
  checkExposure,
  checkHiddenFields,
  principalOf,
  sessionPrincipal,
  type Caller,
  type Principal,
} from "./caller.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { isLaunchRef } from "@ttasks/contracts/launches";
import {
  ExecutionRefused,
  MANUAL_INSTANCE,
  PACK_LOG,
  T3_TEXT,
  type LaunchIntent,
  type PackLevel,
} from "@ttasks/launch";
import {
  ambiguousError,
  copyGone,
  copyOf,
  findSpace,
  isAmbiguity,
  onlySpace,
  sessionReplaced,
  spaceFlags,
  type Copy,
} from "./copies.ts";
import {
  LaunchFolderUnavailable,
  LaunchFolderUnmarked,
  LaunchUnavailable,
  LaunchWriterGone,
  leftOutOf,
  NOT_FOR_SPACE,
  type OpenTaskRequest,
  type OpenTaskResult,
  type PackContent,
} from "../launch/open.ts";
import { sessionTask, type Session, type SessionPort } from "./binding.ts";
import { checkGrant, grantRefused, standingOf, type HomeGate } from "./grant.ts";
import { dueDate, localTimeZone, pastInstant, sourceInstant } from "./dates.ts";
import { HERE_ROWS, hereOf, hereRows, type Here, type Match } from "./here.ts";
import {
  checkFolder,
  deepestProject,
  expanded,
  folderName,
  folderRefused,
  moveOf,
  openPath,
  osOf,
  reservedBy,
  sharers,
  storedForm,
  type BindFacts,
  type Folder,
  type Stayed,
  type Move,
} from "./folders.ts";
import {
  invalid,
  readOnly,
  appliedEarlier,
  requestIdReused,
  resultFailure,
  schemaFailure,
  spaceUnavailable,
  refuseUserOnly,
  storageFailure,
  act,
  way,
  forFace,
  AGAIN,
  SEND_AGAIN,
  NO_LIBRARY,
  LISTED_BASE,
  PLAIN_WORD,
  readAgainHints,
  type Face,
  type PathOf,
} from "./errors.ts";
import {
  handOut,
  listAttached,
  listedOf,
  placedIn,
  readAttached,
  readPaths,
  type Upload,
} from "./files.ts";
import type { FolderMarkers } from "./marker.ts";
import { repoName } from "./repo.ts";
import { SearchCursors } from "../search/cursors.ts";
import { presented, type Presented, type SearchPlan } from "../search/plan.ts";
import { damagedIndex, runSearch, type SearchInput, type SearchResult } from "../search/search.ts";
import { parseQuery, printQuery, termsOf, type Query, type Term } from "../search/query.ts";
import { closeWords } from "../search/close.ts";
import { editDistance, fold } from "./groups.ts";
import {
  readBind,
  readGroupNames,
  readGroups,
  readProjectFolders,
  readLaunch,
  readFoldersHere,
  readHereTasks,
  readMove,
  readPlaces,
  readRemoval,
  readReceipt,
  readCommitChange,
  readScriptChange,
  readUndoTarget,
  readSpacePreferences,
  readLaunchTask,
  readPersonsNote,
  readSpace,
  readStatus,
  readReviewedMark,
  readTaskLinks,
  readEffortHeld,
  readTaskKeys,
  readEffortLevels,
  readTaskProject,
  readTaskRef,
  readHeld,
  readTitles,
  readLaunchNode,
  notFound,
  taskKey,
  logOf,
  noteOf,
  changeOf,
  sourceOf,
  taskRow,
  text,
  type HereIds,
  type TaskFolder,
  type TaskRead,
  type BindRead,
  type MoveRead,
  type Destination,
  type GroupNames,
  type ProjectFolderRow,
  type SpaceFacts,
} from "./read.ts";
import { duplicateWarning } from "./similar.ts";
import {
  DIGEST_RANGES,
  digestOf,
  pagePlan,
  pageRanges,
  requestText,
  sectionsOf,
  type DigestFolder,
} from "./task-view.ts";
import { readFinished } from "./task-rows.ts";
import { readChangeTasks, readTrash } from "./trash.ts";
import { readActivity } from "./activity.ts";
import { digestFolderOf } from "./digest-folder.ts";
import { checkInput } from "./tree.ts";
import { mapOf, nodeRoot, readTree, taskRoot, treePage, type TreeRoot } from "./tree-map.ts";
import {
  noRoutine,
  readRoutine,
  readTaskId,
  RESUMED_BY_PERSON,
  routineGet,
  routineView,
  routinesListed,
  trashedRoutines,
} from "./routines.ts";
import {
  readTreeProjectList,
  readTreeProjects,
  readTreeSiblings,
  readTreeTask,
} from "./tree-read.ts";
import {
  lookupProject,
  pathOf as projectPath,
  projectToCreate,
  treeGroupList,
  type TreeGroups,
  type TreePlace,
  type TreeProject,
} from "./tree-groups.ts";
import {
  holderNow,
  LIST,
  nodePartView,
  nodeView,
  PART_CURSOR,
  noPage,
  ownerOf,
  pageOrSpace,
  pageView,
  projectNamed,
  readHistory,
  readPageRow,
  readPageTrash,
  searchLibrary,
  taskGroups,
  textNode,
  treeTrail,
  type Target,
} from "./library.ts";
import { knownTarget, readSource, sourceFacts, sourceNamed, sourceOwner } from "./node-links.ts";
import { listSkills, readSkills, servedText, type Catalog, type Skill } from "../skills/index.ts";

/** A space as the request path sees it. The hub's space manager provides them. */
export interface ServedSpace {
  /** The space's ID as read from its folder, once it is served. */
  readonly id: string | undefined;
  /**
   * The ID its machine.toml entry names, also before it is served (unavailable, opening): it tells
   * which space an unserved copy is of, so copies of one space count as one (ops/copies.ts).
   */
  readonly registered?: string;
  readonly name: string | undefined;
  readonly state: "opening" | "open" | "read_only" | "unavailable" | "closing" | "closed";
  readonly reason?: string;
  /** Why a space is not open for writing, and the command that gets it out (space-ways.ts). */
  readonly message?: string;
  /** The same for the page, whose ending names the button beside it instead of the command. */
  readonly pageMessage?: string;
  /** The page's button that gets it out, when one press does (space-ways.ts). */
  readonly pageWay?: "again" | "upgrade" | "recover" | "restore";
  /** An open space whose backups are not working: why, in a fixed word (hub/backup-health.ts). */
  readonly backup?: string;
  /** Set while the space is open as this machine's. */
  readonly writer: SpaceWriterHandle | undefined;
  /** Set while the space is served: open or read-only. */
  readonly reader: WorkerConnection | undefined;
  /** The space's folder on this machine. */
  readonly folder?: string;
  /** A restored copy not claimed: when it was restored, and from which backup file. */
  readonly restored?: { readonly at: string; readonly backup?: string };
  /**
   * The copy it is served as, once served (hub/spaces.ts copyToken): a page sends it back with
   * each call, so a tab never writes into another copy than the one it loaded.
   */
  readonly copy?: string;
}

/** What the request path needs from its host. */
export interface OpsHost {
  /** This machine's ID: the writer scopes name it, and places belong to it. */
  readonly machine: { readonly id: string; readonly name?: string };
  spaces(): readonly ServedSpace[];
  /** The OS whose path rules a folder follows. Default: this process's. */
  readonly platform?: NodeJS.Platform;
  /**
   * The person's home folder on this machine: what `~` in a folder means. None: no folder binds,
   * and a folder under `~` is not found here.
   */
  readonly home?: string;
  /** TTasks's own data folder (the TTasks home): no folder is bound inside it. */
  readonly dataFolder?: string;
  /** Where `file.get` hands out copies of attached files (`<state>/files`). None: it hands none. */
  readonly filesFolder?: string;
  /** The person's skills folder (`<TTasks home>/skills`). None: the default skills alone. */
  readonly skillsFolder?: string;
  /** The markers in projects' and tasks' folders (marker.ts). None: no folder is marked. */
  readonly markers?: FolderMarkers;
  /** Milliseconds since 1970. Default: Date.now. */
  readonly now?: () => number;
  /** The space's time zone. Default: this machine's. */
  readonly timeZone?: () => string;
  /**
   * Who an agent's connection is, and what a session may do now (binding/). Without it no
   * connection is a session.
   */
  readonly sessions?: SessionPort;
  /**
   * machine.toml's `[service] default_space` as it is now: what an unbound call of the
   * person and a new tab use. Default: none.
   */
  readonly defaultSpace?: () => string | undefined;
  /**
   * The agent homes' grant rows (grant.ts): which spaces an agent home's calls may use.
   * Without it, every agent home's call is refused.
   */
  readonly homes?: HomeGate;
  /** Launching (`launch.open`): the hub's launch service. None: no task opens here. */
  readonly launches?: LaunchPort;
  /** Told of a write's answer that does not match its entry's contract (the service logs it). */
  readonly resultMismatch?: (entry: string) => void;
  /** An agent instance's label in machine.toml, by its key: undefined for one not set up here. */
  readonly agentLabel?: (key: string) => string | undefined;
}

/** What the request path needs of the launch service (launch/service.ts). */
interface LaunchPort {
  openTask(request: OpenTaskRequest): Promise<OpenTaskResult>;
  /**
   * Marks a link or Copy launch Connected after an agent read its task through `writer`, the open
   * writable copy the read used: nothing when that writer no longer serves the space. A
   * best-effort app's link is confirmed only from the folder its link named. Throws when the space
   * cannot take it now.
   */
  connected(
    space: string,
    writer: SpaceWriterHandle,
    launch: string,
    at: number,
    folder: string | undefined,
  ): Promise<unknown>;
}

/** `op/call`'s params. */
export interface OpCallParams {
  readonly space?: unknown;
  readonly op?: unknown;
  readonly input?: unknown;
  readonly request_id?: unknown;
}

/**
 * Where the caller reads a hint: its surface for a command line's text call, else its origin, so a
 * structured answer holds the same hint whatever asked for it as text.
 */
const faceOf = (call: Pick<Call, "caller" | "principal">): Face =>
  call.caller.surface ?? call.principal.origin;

interface Call {
  readonly host: OpsHost;
  readonly caller: Caller;
  readonly principal: Principal;
  readonly entry: AnyEntry;
  readonly space: ServedSpace;
  /** The input after the contract: SafeText, defaults and the audience's limits. */
  readonly input: Record<string, unknown>;
  readonly today: string;
  /**
   * The fingerprint of the input as the caller sent it, before any rule of this build read it. It
   * goes with the request's record, so a retry sent as it was is known whatever a later build's
   * rules say of its input.
   */
  readonly sent: string;
}

/** One of the tree's own commands, as a request sends it. */
interface TreeCommand {
  readonly command: string;
  readonly input: Record<string, unknown>;
}

/**
 * One command of a call, with where in the call's input it comes from: the path its answer reads,
 * and the path a refusal names for the field the tree names, the path itself by default.
 */
interface Part {
  readonly command: TreeCommand;
  readonly path: string;
  readonly at?: (field: string | undefined) => string | undefined;
}

/** Several of the tree's commands, run in order in one commit, each one's slots after the last's. */
interface TreeCommands {
  readonly commands: readonly TreeCommand[];
}

/** The commands a request sends: one, or the list. */
const commandsOf = (sent: TreeCommand | TreeCommands): readonly TreeCommand[] =>
  "commands" in sent ? sent.commands : [sent];

/** A read with the files its text places under `key`, so the page draws each in place at once. */
async function withPlaced(
  reader: WorkerConnection,
  view: Record<string, unknown>,
  text: string,
  key: "files" | "description_files",
): Promise<Record<string, unknown>> {
  const files = await placedIn(reader, text);
  return files === undefined ? view : { ...view, [key]: files };
}

/** The command whose slots hold slot `at`, by what each stands for. */
function commandAt(sent: TreeCommand | TreeCommands, at: number): TreeCommand | undefined {
  let first = 0;
  for (const one of commandsOf(sent)) {
    const count = commandStands(one.command, one.input)?.length ?? 0;
    if (at < first + count) return one;
    first += count;
  }
  return undefined;
}

/** A task's texts: cleared, they are empty, where another field is none. */
const TEXTS: ReadonlySet<string> = new Set(["brief", "description"]);

/** The task a command writes on, as its input names it: a task, or the node its source or folder is on. */
function taskOfCommand(sent: TreeCommand | undefined): string | undefined {
  const input = sent?.input ?? {};
  const named = [input["task"], input["on"], input["node"]].find((key) => typeof key === "string");
  return input["task"] !== undefined || isId(named, "t") ? keyText(named) : undefined;
}

/** What a write's answer is built from besides the stored record: never the call's input. */
type View = Pick<Call, "host" | "caller" | "principal" | "entry" | "space">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const opUnknown = (): AppError =>
  new AppError({
    code: "op_unknown",
    message: "The running service does not know this operation.",
    hint: `Update ${PRODUCT_NAME}, or restart the service: ${CLI_NAME} service restart.`,
  });

/** `op/list`: the registry's metadata for help and completion. */
export function opList(): {
  entries: { name: string; kind: string; actors: string; summary: string }[];
} {
  return {
    entries: [...registry]
      .map((entry) => ({
        name: entry.name,
        kind: entry.kind,
        actors: entry.actors,
        summary: entry.summary,
      }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  };
}

/** `op/call`: one registry operation for `caller`. Throws AppError. */
export async function opCall(
  host: OpsHost,
  caller: Caller,
  params: OpCallParams,
): Promise<unknown> {
  if (typeof params.op !== "string") throw invalid("op", "Expected an operation name");
  const entry = findEntry(params.op);
  if (entry === undefined) throw opUnknown();
  const who = decided(host, caller);
  checkExposure(entry, caller.class);
  return callAs(host, who, entry, params);
}

/**
 * The caller as its call goes on: an agent's shell is decided as its call starts, by the same rule
 * as a bridge's bind, so the call keeps one identity from here to its answer.
 */
function decided(host: OpsHost, caller: Caller): Caller {
  if (caller.class !== "cli-agent" || caller.binding !== undefined) return caller;
  const decision = host.sessions?.decide({ via: "shell", env: caller.env });
  return decision?.kind === "session"
    ? { ...caller, binding: { kind: "session", session: decision.session } }
    : caller;
}

/**
 * `opCall` as the caller's principal: a session writes as itself, computed from who the connection
 * is and its home's instance now, never from anything in the call. A retry that races its first
 * call needs no wait here: both reach the one writer, which decides one and replays the other.
 */
function callAs(
  host: OpsHost,
  caller: Caller,
  entry: AnyEntry,
  params: OpCallParams,
): Promise<unknown> {
  const standing = standingOf(host.sessions, caller);
  const principal =
    standing !== undefined && caller.binding?.kind === "session"
      ? sessionPrincipal(
          caller.binding.session,
          standing.instance,
          caller.class === "bridge" ? "mcp" : "cli",
        )
      : (caller.principal ?? principalOf(caller.class, host.machine.id, caller.grant));
  return callWith(host, caller, entry, params, principal);
}

/**
 * A mixed entry's write action needs `request_id`, and `base` when every operation the entry may
 * emit needs one. A read action needs neither and ignores both: it writes nothing and
 * stores no receipt, so an agent that sends a request ID with every call loses nothing. Both are
 * input rules, so a refusal stores nothing and a corrected call may reuse the ID.
 */
function checkActionFields(entry: AnyEntry, input: Record<string, unknown>): void {
  const actions = entry.actions;
  if (actions === undefined || readsOnly(entry, input)) return;
  const action = String(input[actions.field]);
  if (input["request_id"] === undefined) {
    throw invalid("request_id", `Required to ${action}`, "Pass a new request_id for this change.");
  }
  const guarded = entry.ops.every((op) => opSpec(op)?.base === true);
  if (guarded && input["base"] === undefined) {
    throw invalid("base", `Required to ${action}`, LISTED_BASE);
  }
}

/**
 * `opCall` as `principal`. A write whose request ID has the receipt of an accepted request in the
 * caller's scope is a retry: the same input as sent is answered from that receipt before any rule
 * reads it, so a write since never turns it into an error. A receipt another version of TTasks
 * wrote is answered as applied earlier, whatever the input and the tool.
 */
async function callWith(
  host: OpsHost,
  caller: Caller,
  entry: AnyEntry,
  params: OpCallParams,
  principal: Principal,
): Promise<unknown> {
  const given = params.input ?? {};
  if (!isRecord(given)) throw invalid("input", "Expected an object");
  const input: Record<string, unknown> = { ...given };
  if (params.request_id !== undefined) {
    if (input["request_id"] !== undefined && input["request_id"] !== params.request_id) {
      throw invalid("request_id", "Two different request IDs");
    }
    if (Object.hasOwn(entry.input.shape, "request_id")) input["request_id"] = params.request_id;
  }
  if (params.space !== undefined && typeof params.space !== "string") {
    throw invalid("space", "Expected a space ID or name");
  }
  // A call whose space cannot be picked is told what is wrong with its input first, as before.
  let space: UsableSpace | undefined;
  let unpicked: unknown;
  try {
    space = pickSpace(host, caller, params.space);
  } catch (error) {
    unpicked = error;
  }
  const picked = (): UsableSpace => {
    if (space === undefined) throw unpicked;
    return space;
  };
  if (space !== undefined) checkInput(entry, input);
  const requestId = input["request_id"];
  // A launch is the user's record of its own, which answers a repeated click itself.
  if (
    space === undefined ||
    entry.kind !== "write" ||
    typeof requestId !== "string" ||
    readsOnly(entry, input) ||
    entry.ops.some((op) => opSpec(op)?.r7 === true)
  ) {
    return decideCall(host, caller, entry, principal, picked, input);
  }
  const receipt = await receiptOf(host, caller, space, principal, requestId);
  if (receipt === undefined || !isAccepted(receipt.status)) {
    return decideCall(host, caller, entry, principal, picked, input);
  }
  const record = receipt.result.answer;
  if (!isRecord(record) || record["version"] !== RECORD_VERSION) throw appliedEarlier(receipt);
  // Under its ID, another entry's request is refused.
  if (record["entry"] !== entry.name) throw requestIdReused(receipt.at);
  const view: View = { host, caller, principal, entry, space };
  if (record["sent"] === intentPrint(space.id, entry.name, input)) {
    return checked(host, entry, await answerOf(view, receipt.result));
  }
  const parsed = checkedInput(entry, principal, input);
  if (intentPrint(space.id, entry.name, parsed) === receipt.fingerprint) {
    return checked(host, entry, await answerOf(view, receipt.result));
  }
  // Another request under this ID: the writer refuses it (REQUEST_ID_REUSED).
  return decideCall(host, caller, entry, principal, picked, input);
}

/**
 * The version of what a receipt records of its request for the answer (`submit`'s `answer`). A
 * receipt without this version was written by another version of TTasks, whose record this one
 * cannot read: it is answered by appliedEarlier alone. Raise it with any change to what the record
 * or the writer's result holds for an answer.
 */
const RECORD_VERSION = 1;

/** The input after the entry's rules: hidden fields, user-only input, the contract, action fields. */
function checkedInput(
  entry: AnyEntry,
  principal: Principal,
  input: Record<string, unknown>,
): Record<string, unknown> {
  checkHiddenFields(entry, input, principal.audience);
  refuseUserOnly(entry.name, input, principal.audience);
  const parsed = parseInput(entry, principal.audience, input);
  if (!parsed.success) {
    const shown = shownSchemaFor(entry, principal.audience);
    throw schemaFailure(parsed.error, input, principal.origin, entry.name, shown);
  }
  checkActionFields(entry, parsed.data);
  return parsed.data;
}

/**
 * A call without a retry's receipt: the input's rules, then the handler. A write that fails once
 * its own request committed, or while its own retry overlaps it and commits, is answered from
 * that request's stored result: never an error after a commit.
 */
async function decideCall(
  host: OpsHost,
  caller: Caller,
  entry: AnyEntry,
  principal: Principal,
  picked: () => UsableSpace,
  input: Record<string, unknown>,
): Promise<unknown> {
  const parsed = checkedInput(entry, principal, input);
  const space = picked();
  const now = (host.now ?? Date.now)();
  const call: Call = {
    host,
    caller,
    principal,
    entry,
    space,
    input: parsed,
    today: localDate(now, (host.timeZone ?? localTimeZone)()),
    sent: intentPrint(space.id, entry.name, input),
  };
  const handler = HANDLERS[entry.name];
  if (handler === undefined) throw opUnknown();
  let result: unknown;
  try {
    // A write takes the space's turn as it arrives, and its handler reads in that turn: the writer
    // commits a space's writes in the order they came, which is the order Undo takes them back in,
    // and two never both create one name or bind one folder by two spellings. An operation that
    // waits on another program or makes its own writes through this path takes no turn, a launch:
    // its writes take theirs.
    const turned =
      entry.kind === "write" &&
      !readsOnly(entry, call.input) &&
      !entry.ops.some((op) => opSpec(op)?.r7 === true);
    result = await (turned ? oneAtATime(space.id, () => handler(call)) : handler(call));
  } catch (error) {
    const own = committed.get(call);
    const stored = own ?? (error instanceof AppError ? await acceptedReceipt(call) : undefined);
    if (stored === undefined) throw error;
    result = await answerOf(call, stored);
  }
  return checked(host, entry, result);
}

/**
 * The result checked against the entry's output schema. A write's is returned all the same: it
 * has done its work, and an error would send the caller to do it again, or to undo an older
 * change. The mismatch is a defect to find in the log. A read has changed nothing, so its caller
 * can be told plainly.
 */
function checked(host: OpsHost, entry: AnyEntry, result: unknown): unknown {
  if (entry.output.safeParse(result).success) return result;
  if (entry.kind === "write") {
    host.resultMismatch?.(entry.name);
    return result;
  }
  throw new AppError({
    code: "internal",
    message: "The service built a result that does not match its contract.",
  });
}

/** The accepted result of each call whose request committed: its answer is built from it. */
const committed = new WeakMap<Call, WriteResult>();

/** The accepted receipt of the call's own intent, if one is there now: a retry that overlapped. */
async function acceptedReceipt(call: Call): Promise<WriteResult | undefined> {
  const id = call.input["request_id"];
  const writer = call.space.state === "open" ? call.space.writer : undefined;
  if (call.entry.kind !== "write" || typeof id !== "string" || writer === undefined) {
    return undefined;
  }
  const found = await writer
    .receipt({ scope_id: call.principal.scope, request_id: id })
    .catch(() => undefined);
  const intent = intentPrint(call.space.id ?? "", call.entry.name, call.input);
  return found !== undefined && found.fingerprint === intent && isAccepted(found.status)
    ? found.result
    : undefined;
}

const isAccepted = (status: string): boolean => status === "applied" || status === "unchanged";

/**
 * The receipt of a call's request ID in its writer scope, read in the writer's queue so that it
 * sees every request sent before. None on a space without a writer here: its write is refused as
 * it was. The grant first, so a home that may not use the space reads no answer of it.
 */
async function receiptOf(
  host: OpsHost,
  caller: Caller,
  space: UsableSpace,
  principal: Principal,
  requestId: string,
): Promise<Receipt | undefined> {
  if (space.state !== "open" || space.writer === undefined) return undefined;
  checkGrant(host, caller, space.id);
  try {
    return await space.writer.receipt({ scope_id: principal.scope, request_id: requestId });
  } catch (error) {
    throw storageFailure(error);
  }
}

/**
 * The fingerprint the writer keeps for a request of `entry` with `input` (receipts.ts), as `submit`
 * sends its intent: the input as the service parsed it, or as the caller sent it (`Call.sent`).
 */
function intentPrint(space: string, entry: string, input: Record<string, unknown>): string {
  const reason = input["reason"];
  return intentFingerprint({
    space_id: space,
    entry,
    input: intentInput(input),
    reason: typeof reason === "string" ? normaliseStored(reason) : null,
  });
}

// ---------------------------------------------------------------------------------------------
// The space

/**
 * The space a call uses: `space` (a folder, an ID or a name), else TTASKS_SPACE from the connection,
 * else the machine's default (`service.default_space`), else the one space this service
 * serves. A default that is set but not served is `space_unavailable`, never another space in its
 * place. An agent's CLI gets no default, so an
 * unbound agent never writes into the default space by
 * accident.
 *
 * Only spaces that are not closed are candidates: a closed space serves no call. One folder serves
 * a space at a time, so an ID or a name means that folder (copies.ts).
 */
/**
 * The machine's default space among `live` (spaces that are not closed): the entry that serves the
 * space with that ID (copies.ts); `not_served` when none has it; undefined when the machine has no
 * default.
 */
export function defaultOf<S extends Copy>(
  live: readonly S[],
  defaultId: string | undefined,
): S | "not_served" | undefined {
  if (defaultId === undefined) return undefined;
  return copyOf(live, defaultId) ?? "not_served";
}

/**
 * The space a call uses, which must be the copy its caller was made for: the copy a page loaded,
 * or the copy an agent's session was launched in.
 */
function pickSpace(host: OpsHost, caller: Caller, named: string | undefined): UsableSpace {
  const space = spaceOfCall(host, caller, named);
  if (caller.copy !== undefined && space.copy !== caller.copy)
    throw copyGone(host.spaces(), space.id);
  const session = caller.binding?.kind === "session" ? caller.binding.session : undefined;
  if (session?.copy !== undefined && space.copy !== session.copy) throw sessionReplaced();
  return space;
}

function spaceOfCall(host: OpsHost, caller: Caller, named: string | undefined): UsableSpace {
  const binding = caller.binding;
  if (binding?.kind === "session") return heldSpace(host, caller, binding.session.space, named);
  if (caller.class === "bridge") {
    // A bridge never picks a space on a call: its bind settled one for its life, or none.
    const held = binding?.space;
    // Read only for a refusal: the space it may use now, the machine's default.
    const entry = (): EntryFacts => ({
      manual: caller.home === undefined || caller.home === MANUAL_INSTANCE,
      mayUse: host.homes?.spaceOf(caller.home ?? ""),
    });
    if (held === undefined) {
      const facts = entry();
      const fallback = host.homes?.machineDefault();
      // An instance whose home has no one live row (turned off, never registered, or two): the
      // grant refusal's command turns it on again.
      if (!facts.manual && facts.mayUse === undefined && fallback !== undefined) {
        throw grantRefused();
      }
      throw noSpace(fallback !== undefined);
    }
    try {
      return heldSpace(host, caller, held, named);
    } catch (error) {
      // The default moved since its bind: it says which, and that a restart moves the agent there.
      // The held space is kept, never replaced, while it is denied.
      if (!(error instanceof AppError) || error.data["rule"] !== "grant") throw error;
      const facts = entry();
      if (facts.mayUse === undefined || facts.mayUse === held) throw error;
      throw grantedElsewhere(host, facts.mayUse);
    }
  }
  return pickByRule(host, caller, named);
}

/**
 * The space a session or a bridge holds, kept whether it is open, opening, closed or denied: the
 * grant first, so a home that may not use it can do nothing whatever the call names; a call that
 * names another space is refused, never sent to either; a held space not served now is
 * `space_unavailable`, never another space.
 */
function heldSpace(
  host: OpsHost,
  caller: Caller,
  held: string,
  named: string | undefined,
): UsableSpace {
  checkGrant(host, caller, held);
  const live = host.spaces().filter((s) => s.state !== "closed");
  if (named !== undefined && named !== held) {
    const other = findSpace(live, named);
    // A name is not known until its space opens: while the held space opens, it may be its own.
    // Another ID, or another space's folder, is never its own, opening or not.
    const ownOpening = live.some((s) => s.state === "opening" && s.registered === held);
    const name = !isId(named, "sp") && !isAbsolute(named);
    if (other === undefined && name && ownOpening) throw spaceUnavailable("opening", true);
    // A copy that is still opening is known by the ID its entry names.
    if (other === undefined || isAmbiguity(other) || (other.id ?? other.registered) !== held) {
      throw new AppError({
        code: "forbidden",
        message: "This session is bound to another space.",
        hint: "Leave out the space: a session's calls go to the space it is bound to.",
        data: { rule: "binding" },
      });
    }
    // A folder names its copy, which a session of the space may use.
    if (isAbsolute(named)) return answerFor(live, other, named);
  }
  const copy = copyOf(live, held);
  const closed = copy === undefined ? closedSpace(host, held) : undefined;
  if (closed !== undefined) throw closed;
  return answerFor(live, copy, held);
}

/** The refusal of a call in `held` when the person closed that space: it names the space. */
function closedSpace(host: OpsHost, held: string): AppError | undefined {
  const name = host
    .spaces()
    .find((s) => s.state === "closed" && (s.id ?? s.registered) === held)?.name;
  if (name === undefined) return undefined;
  return new AppError({
    code: "space_unavailable",
    message: `The space ${name} is closed on this computer.`,
    hint: `Ask the user to open ${name} again in ${PRODUCT_NAME}: this agent works there once it is open.`,
    data: { reason: "not_served", retryable: false, state: "closed" },
  });
}

/** A space a call may go on with: open or read-only, so served, with its ID. */
export type UsableSpace = ServedSpace & { readonly id: string };

/**
 * The one answer for the space a call means, which every call's path ends in (`pickSpace` for a
 * person, an agent's shell, a session and a bridge, and `personSpace` for the run verbs): its copy
 * when it is open or read-only; `opening`, to retry, while it is still opening; else `not_served`,
 * with the copy's reason. A copy found by its folder or its registered ID while it opens has no
 * ID yet, so nothing past here meets one.
 */
function answerFor(
  live: readonly ServedSpace[],
  found: ServedSpace | undefined,
  wanted: string | undefined,
): UsableSpace {
  if (found === undefined) {
    throw wanted === undefined ? spaceUnavailable("not_served", false) : unserved(live, wanted);
  }
  if (found.state === "opening") throw spaceUnavailable("opening", true);
  if (found.id === undefined || (found.state !== "open" && found.state !== "read_only")) {
    throw spaceUnavailable("not_served", false, found.reason ?? found.state, found.message);
  }
  return found as UsableSpace;
}

/**
 * Why no copy answers for the space `wanted` means: `opening`, to retry, while a space that may be
 * it is still opening, else `not_served`. An opening space has no ID of its own yet, only the one
 * its entry names, and no name until it opens.
 */
function unserved(live: readonly ServedSpace[], wanted: string): AppError {
  const opening = live.filter((s) => s.state === "opening");
  const may = isId(wanted, "sp")
    ? opening.some((s) => s.registered === wanted)
    : !isAbsolute(wanted) && opening.length > 0;
  return may ? spaceUnavailable("opening", true) : spaceUnavailable("not_served", false);
}

/**
 * What a bridge's refusal knows of its entry, so its hint says what helps that entry: whether it
 * named a space, whether it is hand-made (no instance, so only the machine's default), and the one
 * space its home may use now. Setup's own entry always names the space its home is registered for,
 * so a registered home's entry that names none, or a name that is no space, was edited by hand,
 * and the default does not help it: naming its space does.
 */
interface EntryFacts {
  readonly manual: boolean;
  readonly mayUse: string | undefined;
}

/** A space as a hint names it: by name when it is open, else by ID. */
function spaceWords(host: OpsHost, space: string): string {
  const name = host.spaces().find((s) => s.id === space)?.name;
  return name === undefined ? space : `the space ${name}`;
}

/**
 * A bridge whose bind found no space: its process started while no space was the default and
 * several were served, or an older bridge reconnected without its space. Refused on every call,
 * saying what settles it.
 */
function noSpace(hasDefault: boolean): AppError {
  const fix = hasDefault
    ? "Ask the user to restart the agent app: it then works in the default space."
    : `Ask the user to make a space the default (Make default in ${PRODUCT_NAME}, or ${CLI_NAME} space use), then to restart the agent app.`;
  return new AppError({
    code: "space_unavailable",
    message: "This connection has no space it can work in.",
    hint: fix,
    data: { reason: "no_space", retryable: false },
  });
}

/** The grant refusal of a bridge whose default space moved since it started: a restart moves it. */
function grantedElsewhere(host: OpsHost, space: string): AppError {
  return new AppError({
    code: "forbidden",
    message: "This agent works in the default space, which is now another one.",
    hint: `It may use ${spaceWords(host, space)} now: ask the user to restart the agent app to work there.`,
    data: { rule: "grant", space },
  });
}

/** The space a person's own command means: the one it names, else the machine's default. */
export function personSpace(host: OpsHost, named: string | undefined): UsableSpace {
  return pickByRule(host, { class: "cli-interactive", env: {} }, named);
}

function pickByRule(host: OpsHost, caller: Caller, named: string | undefined): UsableSpace {
  const live = host.spaces().filter((s) => s.state !== "closed");
  // A bridge's environment is not passed (TTASKS_SPACE never chooses its space).
  const fromEnv = caller.binding === undefined ? caller.env["TTASKS_SPACE"] : undefined;
  const wanted = named ?? (fromEnv === "" ? undefined : fromEnv);
  if (wanted !== undefined) {
    const found = findSpace(live, wanted);
    if (isAmbiguity(found)) throw ambiguousError();
    return answerFor(live, found, wanted);
  }
  // An agent's shell that TTasks did not start never takes the default: M-14 is in every space,
  // and a command in the wrong one changes the wrong task. With one space open there is no other.
  const defaultId = caller.class === "cli-agent" ? undefined : host.defaultSpace?.();
  if (defaultId !== undefined) return answerFor(live, copyOf(live, defaultId), defaultId);
  const only = onlySpace(live);
  if (only === "several") {
    throw invalid("space", "Name the space", `Pass one of: ${spaceFlags(live)}.`);
  }
  return answerFor(live, only, undefined);
}

function readerOf(space: ServedSpace): WorkerConnection {
  if (space.state === "opening") throw spaceUnavailable("opening", true);
  if ((space.state === "open" || space.state === "read_only") && space.reader !== undefined) {
    return space.reader;
  }
  throw spaceUnavailable("not_served", false, space.reason ?? space.state, space.message);
}

function writerOf(space: ServedSpace): SpaceWriterHandle {
  if (space.state === "read_only") throw readOnly(space.reason, space.message);
  if (space.state === "open" && space.writer !== undefined) return space.writer;
  readerOf(space);
  throw spaceUnavailable("not_served", false, space.reason ?? space.state);
}

// ---------------------------------------------------------------------------------------------
// Writes

const actors = new WeakMap<SpaceWriterHandle, Map<string, Promise<Id<"ac">>>>();

/** The principal's actor in this space, added on its first act. */
function actorOf(writer: SpaceWriterHandle, principal: Principal): Promise<Id<"ac">> {
  let known = actors.get(writer);
  if (known === undefined) {
    known = new Map();
    actors.set(writer, known);
  }
  const key = `${principal.actorKind}:${principal.label}`;
  let found = known.get(key);
  if (found === undefined) {
    found = writer.actor(principal.actorKind, principal.label);
    const cache = known;
    found.catch(() => cache.delete(key));
    known.set(key, found);
  }
  return found;
}

/** Whether a field of the input resolves against `cwd`: a folder given as "cwd". */
function resolvesCwd(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(resolvesCwd);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([k, v]) => (k === "folder" && v === "cwd") || resolvesCwd(v));
}

/**
 * The input as the receipt's fingerprint covers it: the input as the
 * caller sent it, without `cwd` when nothing in it resolves against that folder. The CLI fills
 * `cwd` itself, like the base, so a retry from another folder is the same intent; a folder given as
 * "cwd" makes the folder part of what the caller asked for.
 */
function intentInput(input: Record<string, unknown>): Record<string, unknown> {
  if (input["cwd"] === undefined || resolvesCwd(input)) return input;
  const rest = { ...input };
  delete rest["cwd"];
  return rest;
}

/**
 * Sends one request to the space's writer: the tree's commands, the credential from the
 * connection, the base and reason the caller gave, and the intent, whose fingerprint the receipt
 * keeps. A conflict or refusal becomes its error body. `warnings` and `answer` are what
 * the handler decided before the writer (a place bound without a remote check, the group a create
 * found, where each operation came from in the input): the writer keeps them with an accepted
 * result, so they come back in `result.warnings` and `result.answer` and the answer is built from
 * them (ANSWERS). With no command, the request changes nothing and its receipt is kept all the
 * same, with its record.
 */
async function submit(
  call: Call,
  sent: TreeCommand | TreeCommands,
  options: {
    readonly active?: boolean;
    /** The base when the caller gave none: the handler's own read that decided a value. */
    readonly base?: string;
    readonly warnings?: readonly string[];
    readonly answer?: Readonly<Record<string, unknown>>;
    /** The one line of what changed and why, when the entry names it otherwise than `reason`. */
    readonly reason?: string;
    /** Decided as it would be written, then rolled back: a preview (WriteRequest.dry_run). */
    readonly dryRun?: true;
    /** Hints of the refusals whose remedy differs for this entry (resultFailure). */
    readonly hints?: Readonly<Record<string, string>>;
    /** The index of complete_task's `once` wrap-up operation (resultFailure). */
    readonly wrapUp?: number;
    /**
     * The groups a call creates by name, `count` operations put at `at` ahead of the handler's own:
     * a refusal's `op` counts the handler's own operations, as its results do (`ownResults`).
     */
    readonly inserted?: { readonly at: number; readonly count: number };
    /** The input path of the caller's own operation `i`, with the field a refusal names. */
    readonly pathOf?: PathOf;
    /** The task every command of the request writes on, as the caller named it. */
    readonly task?: string;
  } = {},
): Promise<WriteResult> {
  const writer = writerOf(call.space);
  const { principal, input } = call;
  // A command is declared by the operations it stands for, else by its own name.
  const kinds = commandsOf(sent).flatMap((one) => {
    const stood = commandStands(one.command, one.input) ?? [];
    return stood.length > 0 ? stood : [one.command];
  });
  // A handler sends only the operations its entry declares, so contracts' rules on an entry's
  // operations hold on this path: an entry an agent may call never declares one of the user's
  // launches,
  // runs or routines (check.ts), and a launch request carries no registry intent,
  // which every request here does. A broken handler writes nothing.
  if (kinds.some((kind) => !call.entry.ops.includes(kind))) {
    throw new AppError({
      code: "internal",
      message: "The service built an operation its entry does not declare.",
    });
  }
  let result: WriteResult;
  try {
    // The grant again before anything reaches the space: a row revoked while this call
    // read and staged stops it before its actor is registered, and once more (below) before the
    // writer gets the request.
    checkGrant(call.host, call.caller, call.space.id);
    const principalId = await actorOf(writer, principal);
    const envelope: WriteRequest = {
      space_id: writer.spaceId,
      request_id: String(input["request_id"]),
      actor: {
        scope_id: principal.scope,
        principal_id: principalId,
        actor_kind: principal.actorKind,
        machine_id: call.host.machine.id as Id<"m">,
        origin: principal.system === true ? "system" : principal.origin,
        ...(principal.session === undefined ? {} : { session_id: principal.session as Id<"se"> }),
        ...(principal.run === undefined ? {} : { run_id: principal.run as Id<"ru"> }),
      },
      ...(typeof input["base"] === "string"
        ? { base: input["base"] }
        : options.base === undefined
          ? {}
          : { base: options.base }),
      ...(typeof input["reason"] === "string"
        ? { reason: input["reason"] }
        : options.reason === undefined
          ? {}
          : { reason: options.reason }),
      ...(options.active === true ? { active: true } : {}),
      ...(options.dryRun === true ? { dry_run: true } : {}),
      ...(options.warnings === undefined || options.warnings.length === 0
        ? {}
        : { warnings: [...options.warnings] }),
      answer: {
        ...options.answer,
        sent: call.sent,
        entry: call.entry.name,
        version: RECORD_VERSION,
      },
      intent: { entry: call.entry.name, input: intentInput(input) },
    };
    const request = { ...envelope, ...sent };
    // The last step before the writer: no write is handed over after the revoke took effect. Only
    // a request the writer holds already can still commit.
    checkGrant(call.host, call.caller, call.space.id);
    result = await writer.submit(request);
  } catch (error) {
    throw storageFailure(error);
  }
  if (result.status === "conflict" || result.status === "rejected") {
    const { inserted } = options;
    const own =
      inserted === undefined
        ? undefined
        : (i: number): number | undefined =>
            i < inserted.at ? i : i < inserted.at + inserted.count ? undefined : i - inserted.count;
    const field = result.error?.field;
    // The tree names a task's field as the command has it: `status`, or `set.status`.
    const named = field?.replace(/^set\./u, "");
    const keyed = named === "status" || named === "effort" ? named : undefined;
    let hints = options.hints;
    if (result.error?.code === "VALIDATION_FAILED" && keyed !== undefined) {
      const keys = await readTaskKeys(readerOf(call.space)).catch(() => undefined);
      if (keys !== undefined) {
        hints = { ...hints, VALIDATION_FAILED: allowedHint(keyed, keys[keyed]) };
      }
    }
    const failure = await readablePlaces(
      call,
      resultFailure(result, hints, options.wrapUp, faceOf(call), own, options.pathOf),
    );
    // The task a refusal is of, as the request gave it: the one the entry writes on, else the task
    // the refused command names.
    const at = result.error?.op;
    const task =
      options.task ?? (at === undefined ? undefined : taskOfCommand(commandAt(sent, at)));
    throw (await inTrash(call, task, result, failure)) ?? failure;
  }
  committed.set(call, result);
  return result;
}

const keyText = (key: unknown): string | undefined => (typeof key === "string" ? key : undefined);

/**
 * A conflict on `under` with `place` beside its stored value: where it is now, as a read gives it
 * and a caller sends it back. The refusal stands as it was when the place cannot be read.
 */
async function readablePlaces(call: Call, failure: AppError): Promise<AppError> {
  const conflicts = failure.data["conflicts"];
  if (!Array.isArray(conflicts)) return failure;
  const parentOf = (c: Record<string, unknown>): string | undefined => {
    const value = c["value"];
    return c["field"] === "under" && isRecord(value) && typeof value["parent_id"] === "string"
      ? value["parent_id"]
      : undefined;
  };
  const ids = (conflicts as Record<string, unknown>[]).flatMap((c) => parentOf(c) ?? []);
  if (ids.length === 0) return failure;
  const places = await readPlaces(readerOf(call.space), ids).catch(() => undefined);
  if (places === undefined) return failure;
  return new AppError({
    ...failure.toBody(),
    data: {
      ...failure.data,
      conflicts: (conflicts as Record<string, unknown>[]).map((c) => {
        const place = places.get(parentOf(c) ?? "");
        return place === undefined ? c : { ...c, place };
      }),
    },
  });
}

/**
 * A write refused because its task is in the Trash, or a restore because an earlier version undid
 * its creation: says who moved it there and when, or that it is not in the Trash, and what to do.
 * An agent is told to tell the person, never to add it again, and to restore it only when the
 * person asks: a task recreated after the person removed it is the mistake the Trash undoes.
 */
async function inTrash(
  call: Call,
  task: string | undefined,
  result: WriteResult,
  failure: AppError,
): Promise<AppError | undefined> {
  const problem = result.error;
  if (task === undefined) return undefined;
  const undone = problem?.code === "NOT_FOUND" && problem.reason === "creation_undone";
  // The task named, or the task a new step was to go under (`tasks.N.under`).
  const named = problem?.field === "task" || /^tasks\.\d+\.under$/u.test(problem?.field ?? "");
  if (!undone && (problem?.code !== "DELETED" || !named)) return undefined;
  const found = await readRemoval(readerOf(call.space), task).catch(() => undefined);
  if (found === undefined) return undefined;
  const { ref, removal } = found;
  if (undone) {
    return new AppError({
      ...failure.toBody(),
      message: `${ref}'s creation was undone: it is not in the Trash, and nothing was restored.`,
      data: { ...failure.data, reason: "creation_undone", task: ref },
    });
  }
  // A write to a task whose creation was undone stays plain not_found: it is in no Trash.
  if (removal.undone) return undefined;
  const who = removal.by === "user" ? "the user" : removal.by;
  const at = new Date(removal.at).toISOString().slice(0, 10);
  const face = faceOf(call);
  const restore = typeof face === "object" ? act(face, "", ["restore", ref]) : undefined;
  const hint =
    call.principal.actorKind !== "human"
      ? restore === undefined
        ? `Tell the user. Do not add it again. Restore it only when the user asks: delete_tasks with restore true (${CLI_NAME} restore ${ref}).`
        : `Tell the user. Do not add it again. Restore it only when the user asks: ${restore}`
      : restore !== undefined
        ? `Restore it first: ${restore}`
        : call.principal.origin === "cli"
          ? `Restore it first: ${CLI_NAME} restore ${ref}.`
          : "Restore it first.";
  return new AppError({
    ...failure.toBody(),
    message: `${ref} is in the Trash: ${who} moved it there on ${at}.`,
    hint,
    data: { ...failure.data, reason: "in_trash", task: ref },
  });
}

/**
 * A change the space does not have: a mistyped ID, or one from before a backup was restored over
 * the space. Which, the service cannot tell, so the answer does not say.
 */
function changeGone(): AppError {
  return new AppError({
    code: "not_found",
    message: "The space has no change with this ID, so nothing was restored.",
    hint: "The Trash shows what is there now, with each change's ID.",
    data: { field: "change", reason: "change_gone" },
  });
}

const replayed = (result: WriteResult) => (result.replayed === true ? { replayed: true } : {});

/** What a status or an effort may be in this space, as a refusal's hint. */
function allowedHint(field: "status" | "effort", keys: readonly string[]): string {
  return field === "status"
    ? `Use one of the space's statuses: ${keys.join(", ")}.`
    : `Use one of the space's efforts: ${keys.join(", ")}. Put another estimate in the description.`;
}

/** Names as a sentence lists them: "M-20", "M-20 and M-21", "M-20, M-21 and M-22". */
const listed = (refs: readonly string[]): string =>
  refs.length < 2 ? refs.join("") : `${refs.slice(0, -1).join(", ")} and ${refs.at(-1) ?? ""}`;

/**
 * What a source the request added keeps or shares, from the writer's result, so a replay warns the
 * same, by the input path of the source. `source_differs`: a source that exists
 * already keeps its metadata, and the warning names the fields the input gave otherwise, never a
 * value. `shared_key`: other active tasks hold the source's key too, so a capture of it asks which.
 */
function sourceWarnings(result: WriteResult, paths: ReadonlyMap<number, string>): string[] {
  return result.results.flatMap((op) => {
    const path = paths.get(op.i);
    if (path === undefined) return [];
    const warnings: string[] = [];
    if (op.differs !== undefined && op.differs.length > 0) {
      warnings.push(
        `The source at ${path} exists already and keeps its own ${op.differs.join(", ")} (source_differs).`,
      );
    }
    if (op.shared_with !== undefined && op.ref !== undefined) {
      warnings.push(
        `The source at ${path} is on ${listed(op.shared_with)} too: a capture of its key asks which of ${listed([op.ref, ...op.shared_with])} (shared_key).`,
      );
    }
    return warnings;
  });
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** A link a name resolved to: its source, and its version as read, when it was read. */
interface NamedLink {
  readonly source: Id<"s">;
  readonly version?: number;
}

/**
 * The links `names` name among all of a task's links, live and detached, at `path`: a source ID,
 * or a key (normalised as it is stored) or URL that names one link. A name that fits several
 * links is ambiguous and lists their IDs, whatever state each is in. Two names of one link are that
 * link once. A name that fits none is not_found, except a source ID, which the writer decides.
 */
function linksNamed(links: readonly Row[], names: readonly string[], path: string): NamedLink[] {
  const found = new Map<string, NamedLink>();
  names.forEach((name, k) => {
    const key = normaliseSourceKey(name) ?? name;
    const fits = links.filter(
      (row) =>
        row["id"] === name ||
        row["source_key"] === key ||
        row["url"] === name ||
        (row["source_key"] === null && row["ref"] === key),
    );
    const [one] = fits;
    if (fits.length > 1) {
      const ids = fits.map((row) => text(row["id"]));
      throw new AppError({
        code: "ambiguous",
        message: "Several sources of the task have this key or URL.",
        hint: `Name one by its ID: ${ids.join(", ")}.`,
        data: {
          issues: [{ path: `${path}.${String(k)}`, message: "Names several sources" }],
          candidates: fits.map((row) => ({ id: text(row["id"]), title: text(row["title"]) })),
        },
      });
    }
    if (one !== undefined) {
      const source = text(one["id"]) as Id<"s">;
      found.set(source, { source, version: Number(one["version"]) });
      return;
    }
    if (isId(name, "s")) {
      found.set(name, { source: name });
      return;
    }
    throw new AppError({
      code: "not_found",
      message: "No source of the task has this ID, key or URL.",
      hint: 'Read their IDs with get_task, sections ["sources"] (ttasks show <task> --section sources).',
      data: { issues: [{ path: `${path}.${String(k)}`, message: "Names no source of the task" }] },
    });
  });
  return [...found.values()];
}

/**
 * A put back refused because other active tasks hold the source's key: the writer names each
 * holder's link in its conflicts, and this says where captures go, with the key from `links`.
 * Undefined for any other refusal, such as a stale base on the task's own link.
 */
async function keyHeld(
  call: Call,
  error: unknown,
  task: Id<"t"> | undefined,
  links: readonly Row[],
): Promise<unknown> {
  if (!(error instanceof AppError) || error.code !== "conflict" || task === undefined) {
    return undefined;
  }
  const conflicts = (error.data["conflicts"] ?? []) as {
    task?: string;
    entity?: string;
    id?: string;
  }[];
  if (conflicts.length === 0 || conflicts.some((c) => c.entity !== "links")) return undefined;
  // Each conflict is another task's link to the source: its two ends, as the space has them.
  const ends = new Map<string, { owner: string; target: string }>();
  try {
    const [rows] = await readerOf(call.space).transaction("deferred", [
      {
        sql: "SELECT id, owner_id, target_id FROM links WHERE id IN (SELECT value FROM json_each($ids))",
        mode: "all",
        params: { ids: JSON.stringify(conflicts.map((c) => c.id)) },
      },
    ]);
    for (const row of rows as Row[]) {
      ends.set(String(row["id"]), {
        owner: String(row["owner_id"]),
        target: String(row["target_id"]),
      });
    }
  } catch (cause) {
    throw storageFailure(cause);
  }
  const held = new Map<string, string[]>();
  for (const c of conflicts) {
    const end = ends.get(c.id ?? "");
    if (end === undefined || end.owner === task || c.task === undefined) return undefined;
    held.set(end.target, [...(held.get(end.target) ?? []), c.task]);
  }
  if (held.size === 0) return undefined;
  // A replay answers with the holders the request was refused for: they may hold it no more.
  const then = error.data["replayed"] === true;
  const said = [...held].map(([source, refs]) => {
    const row = links.find((link) => link["id"] === source);
    const key = typeof row?.["source_key"] === "string" ? row["source_key"] : "Its key";
    if (then) return `${key} was on ${listed(refs)} when this was decided.`;
    return refs.length === 1
      ? `${key} is on ${listed(refs)} now: captures go there.`
      : `${key} is on ${listed(refs)} now: a capture of it asks which.`;
  });
  return new AppError({
    code: "conflict",
    message: `${said.join(" ")} Nothing was put back.`,
    hint: "Put it back once no other active task holds the key: finished, dropped, or the source detached from it.",
    data: { ...error.data, reason: "key_held" },
  });
}

/**
 * The sources of the draft at `path` that were linked without their key, because another active
 * task holds it (Dedupe.decide), by their index in the draft.
 */
function heldOf(
  result: WriteResult,
  paths: ReadonlyMap<number, string>,
  path: string,
): { held?: { source: number; held_by: string }[] } {
  const prefix = `${path}.sources.`;
  const held = result.results.flatMap((op) => {
    const at = paths.get(op.i);
    if (op.held_by === undefined || at?.startsWith(prefix) !== true) return [];
    return [{ source: Number(at.slice(prefix.length)), held_by: op.held_by }];
  });
  return held.length === 0 ? {} : { held };
}

function opAt(result: WriteResult, i: number): OpResult {
  const found = result.results.find((r) => r.i === i);
  if (found === undefined)
    throw new AppError({ code: "internal", message: "A result is missing." });
  return found;
}

const refOf = (op: OpResult): string => {
  if (op.ref === undefined)
    throw new AppError({ code: "internal", message: "A result is missing." });
  return op.ref;
};

/** At most this many candidate rows in an error. */
const CANDIDATES = 3;

/**
 * An agent read a link or Copy launch's task: the launch is marked Connected, once. Only for a
 * bridge or an agent's shell, on the open writable copy this call read, with the grant checked
 * again. It never fails the read: a mark that did not land is tried again at the next such read.
 */
async function markConnected(call: Call, launch: FoundLaunch): Promise<void> {
  const { caller, space } = call;
  if (caller.class !== "bridge" && caller.class !== "cli-agent") return;
  if (launch.route !== "link" && launch.route !== "clipboard") return;
  if (launch.state === "failed" || launch.boundAt !== undefined) return;
  if (space.state !== "open" || space.writer === undefined || space.id === undefined) return;
  try {
    checkGrant(call.host, caller, space.id);
    await call.host.launches?.connected(
      space.id,
      space.writer,
      launch.id,
      (call.host.now ?? Date.now)(),
      caller.folder,
    );
  } catch {
    // Tried again at the next read.
  }
}

/**
 * The files an entry.add names by path, read into the space's store first. A path names a file
 * where the caller runs, a command line or an agent's process, which sends its bytes: the page
 * uploads its files instead.
 */
async function attachedPaths(call: Call): Promise<Upload[]> {
  const paths = call.input["files"] as string[] | undefined;
  if (paths === undefined) return [];
  const read = call.caller.readFile;
  if (read === undefined) {
    throw invalid("files", "The page uploads a file instead of naming its path");
  }
  const writer = writerOf(call.space);
  const folder = call.space.folder;
  if (folder === undefined) throw spaceUnavailable("not_served", false, call.space.state);
  return readPaths(read, folder, writer, paths);
}

/** The session a call's connection is, if it is one. */
const sessionIn = (call: Call): Session | undefined =>
  call.caller.binding?.kind === "session" ? call.caller.binding.session : undefined;

/**
 * What `on` names on a tree space, as its note commands take it (`owner`) and its answers name it
 * (`on`): the space, a project by its path or ID, or a page by its reference or ID. Undefined
 * without `on`; a task's reference in `on` stands for `task`, and the call goes on with it.
 */
async function holderOf(call: Call): Promise<{ owner: string; on: string } | undefined> {
  const given = call.input["on"];
  if (typeof given !== "string") return undefined;
  if (call.input["task"] !== undefined) {
    throw invalid(
      "on",
      "Name one place: task or on",
      "Pass task for a task, or on for a project, the space or a page.",
    );
  }
  const reader = readerOf(call.space);
  const whole = given.trim();
  const read = await treeProjectsOf(call);
  if (whole.toLowerCase() === "space") return { owner: read.space.id, on: "space" };
  const ref = parseTaskRef(whole);
  // Another space's reference never stands for this space's page or task of that number.
  if (ref !== undefined && ref.prefix !== read.space.refPrefix) {
    throw new AppError({
      code: "not_found",
      message: `${whole} is a reference of another space.`,
      hint: `This space's references start with ${read.space.refPrefix}-.`,
      data: { field: "on" },
    });
  }
  if (ref !== undefined || isId(whole, "pg") || isId(whole, "t")) {
    const { row } = await readPageRow(reader, whole);
    if (row !== undefined) {
      return {
        owner: String(row["id"]),
        on: formatTaskRef(read.space.refPrefix, Number(row["ref"])),
      };
    }
    if (isId(whole, "pg")) throw noPage("on");
    call.input["task"] = whole;
    delete call.input["on"];
    return undefined;
  }
  const project = lookupProject(read.projects, read.space.id, whole, "on", faceOf(call));
  return { owner: project.id, on: project.id };
}

/**
 * The task a call names, else its session's task, else `unbound` with the tasks for the caller's
 * `cwd` as candidates, best first, when it gave one. The working folder never picks the task:
 * the model or the user chooses from the candidates. A session on a project or the space has no
 * task of its own: a call about a task names it.
 */
async function taskOf(call: Call, place = false): Promise<string> {
  const task = call.input["task"];
  if (typeof task === "string") return task;
  const session = sessionIn(call);
  const bound = sessionTask(session);
  if (bound !== undefined) return bound;
  if (session !== undefined) {
    const on = session.anchor.kind === "space" ? "the space" : `project ${session.anchor.id}`;
    throw new AppError({
      code: "unbound",
      message: `Name the task: this session is on ${on}, not on one task.`,
      hint: `Pass task, such as M-41. ${way(faceOf(call), "tree.list", "") ?? "The list"} lists the tasks under it.`,
    });
  }
  const cwd = call.input["cwd"];
  let candidates: Record<string, unknown>[] = [];
  if (typeof cwd === "string") {
    const here = await hereFor(call, cwd);
    if (here !== undefined) {
      const read = await readHereTasks(readerOf(call.space), here.ids);
      candidates = hereRows(read.rows, here.found)
        .slice(0, CANDIDATES)
        .map(({ row }) => taskRow(row, read.space.refPrefix));
    }
  }
  const face = faceOf(call);
  throw new AppError({
    code: "unbound",
    message: place
      ? "Name where it goes: this call is not bound to a task."
      : typeof face === "object"
        ? "Name the task, such as M-14."
        : "Name the task: this call is not bound to one.",
    hint: place
      ? forFace(
          face,
          "Pass on: a project's path or ID for what other tasks reuse, or a task's reference for that task's own page.",
          () =>
            "Run it again with --on <project> for what other tasks reuse, or --on <task> for that task's own page.",
        )
      : typeof face === "object"
        ? `Run ${String(way(face, "space.status", ""))} for the tasks of your folder.`
        : "Pass task, such as M-14. status with your cwd lists the tasks for your folder.",
    ...(candidates.length === 0 ? {} : { data: { candidates } }),
  });
}

/**
 * Where write_page puts a page: what `given` names, a task by its reference, `"task"` for the
 * session's task, or by default the session task's project, else its area, else the task itself.
 * A session on a project or the space puts it there. The space is never a task's default: it is in
 * every trail.
 */
async function holderFor(
  call: Call,
  reader: WorkerConnection,
  space: SpaceFacts,
  given: string | undefined,
  field: string,
): Promise<PageOwner> {
  const anchor = sessionIn(call)?.anchor;
  if (given === undefined && anchor !== undefined && anchor.kind !== "task") {
    return anchor.kind === "space" ? { kind: "space" } : { kind: "project", project: anchor.id };
  }
  if (given === undefined || given === "task") {
    const task = await taskOf(call, given === undefined);
    if (given === "task") return { kind: "task", task };
    const groups = await taskGroups(reader, task);
    const nearest = groups?.project ?? groups?.area;
    if (nearest != null) return { kind: "project", project: nearest };
    return { kind: "task", task };
  }
  if ((await taskGroups(reader, given)) !== undefined) return { kind: "task", task: given };
  const target = await targetIn(call, given, space.refPrefix, field);
  if ("page" in target)
    throw invalid(field, "A page holds no page: name a task, a project or the space.");
  return textNode(target.node);
}

/**
 * What a Library call's `given` names: a page, the space, or a node, which on a tree space is a
 * project found as every tool finds one (tree-groups.ts).
 */
async function targetIn(
  call: Call,
  given: string,
  refPrefix: string,
  field: string,
): Promise<Target> {
  const head = pageOrSpace(given, refPrefix);
  if (head !== undefined) return head;
  const read = await treeProjectsOf(call);
  const project = lookupProject(read.projects, read.space.id, given, field, faceOf(call));
  return { node: { kind: "project", id: project.id } };
}

/**
 * What list_tree lists: the task or routine a reference or an ID names, else the project or the
 * space as every tool finds one; without a root, the session's task, else the space.
 */
async function treeRootOf(call: Call, reader: WorkerConnection, given: unknown): Promise<TreeRoot> {
  const anchor = sessionIn(call)?.anchor;
  const named =
    typeof given === "string" ? given.trim() : anchor?.kind === "space" ? "space" : anchor?.id;
  if (named === undefined) return nodeRoot(reader, undefined);
  const space = await readSpace(reader);
  const key = taskKey(named);
  if (key.id !== null || (key.ref !== null && key.prefix === space.refPrefix)) {
    const ref = key.ref ?? undefined;
    const task = await taskRoot(
      reader,
      { ...(key.id === null ? {} : { id: key.id }), ...(ref === undefined ? {} : { ref }) },
      space.refPrefix,
    );
    if (task === undefined) throw notFound();
    return task;
  }
  const target = await targetIn(call, named, space.refPrefix, "root");
  if ("page" in target) throw notFound();
  return nodeRoot(reader, target.node.kind === "space" ? undefined : target.node.id);
}

/** The project `on` names, by its ID or path, or none for the space: what a launch opens on. */
async function launchNodeOf(call: Call, on: string): Promise<string | undefined> {
  const space = await readSpace(readerOf(call.space));
  const target = await targetIn(call, on, space.refPrefix, "on");
  if ("page" in target) {
    throw invalid("on", "on names a project or the space", "Pass task for a task.");
  }
  return target.node.kind === "space" ? undefined : target.node.id;
}

/**
 * The first read of a project or the space (`on`, its node's ID), by a launch on it or by the
 * session of one (a run's): the node as `read` gives it, the launch's request, and the map of what
 * is under it, with the skills, as a task's first read has them.
 */
async function overviewOf(
  call: Call,
  on: string,
  launch?: FoundLaunch,
): Promise<Record<string, unknown>> {
  const reader = readerOf(call.space);
  const isSpace = on.startsWith("sp_");
  const key = isSpace ? "space" : on;
  let answer: Record<string, unknown>;
  try {
    const space = await readSpace(reader);
    const target = await targetIn(call, key, space.refPrefix, "launch");
    if ("page" in target) throw launchUnknown(false);
    const node = await nodeView(reader, target.node, undefined);
    const tree = await readTree(reader, isSpace ? undefined : on, key);
    const asked = launch?.request;
    const body = asked === undefined ? undefined : await readPersonsNote(reader, on, asked);
    answer = {
      view: "overview",
      as_of: tree.space.asOf,
      bound: sessionIn(call)?.anchor.id === on,
      ...(asked === undefined
        ? {}
        : {
            request:
              body === undefined ? { note: asked, removed: true } : { note: asked, text: body },
          }),
      node,
      map: await mapOf(reader, tree),
      ...listFields(await listSkills(call.host.skillsFolder)),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw storageFailure(error);
  }
  if (launch !== undefined) await markConnected(call, launch);
  return answer;
}

/** A launch as its reference finds it in the call's space. */
interface FoundLaunch {
  /** `la_` ID. */
  readonly id: string;
  /** Its task (`t_` ID). */
  readonly task: string;
  readonly state: string;
  readonly route: string;
  /** Whether it was marked Connected already (evidence `bound_at`). */
  readonly boundAt: number | undefined;
  /** The note the launch names as the person's request. */
  readonly request: string | undefined;
}

const launchUnknown = (typo: boolean): AppError =>
  new AppError({
    code: "launch_unknown",
    message: "No launch in this space has this reference.",
    hint: typo
      ? "Its check character does not match: a symbol may be mistyped. Check the launch reference in your first message."
      : "Check the launch reference in your first message, or pass task.",
  });

/**
 * The launch a reference names in the call's space: one whose check character fails, that no
 * launch of this space and machine has, without a task, or that never left the service (Prepared) is
 * `launch_unknown`. Any other reads its task, whatever its age or state: a reference is never
 * given to another launch.
 */
async function launchOf(call: Call, reference: unknown): Promise<FoundLaunch> {
  if (!isLaunchRef(reference)) throw launchUnknown(true);
  let found;
  try {
    found = await readLaunch(readerOf(call.space), reference);
  } catch (error) {
    throw storageFailure(error);
  }
  const launch = found.launch;
  if (
    launch === undefined ||
    launch.task === null ||
    launch.machine !== call.host.machine.id ||
    launch.state === "prepared"
  ) {
    throw launchUnknown(false);
  }
  const boundAt = launch.evidence["bound_at"];
  const request = launch.evidence["request"];
  return {
    id: launch.id,
    task: launch.task,
    state: launch.state,
    route: launch.route,
    boundAt: typeof boundAt === "number" ? boundAt : undefined,
    request: typeof request === "string" ? request : undefined,
  };
}

/**
 * What relates to the working folder `cwd` on this machine (here.ts): undefined when `cwd` is no
 * folder here or nothing relates to it, else the matches and the IDs the reads take.
 */
async function hereFor(
  call: Call,
  cwd: string,
): Promise<{ found: Here; ids: HereIds } | undefined> {
  const machine = call.host.machine.id;
  const folders = await readFoldersHere(readerOf(call.space), machine);
  const found = await hereOf(cwd, folders, {
    home: call.host.home,
    platform: call.host.platform ?? process.platform,
  });
  if (found === undefined || (found.tasks.size === 0 && found.projects.size === 0)) {
    return undefined;
  }
  return {
    found,
    ids: { machine, tasks: [...found.tasks.keys()], projects: [...found.projects.keys()] },
  };
}

/**
 * Where a task opens on this machine, for the digest: its folder, whether it is there now and the
 * repository it holds.
 */
const digestFolder = (call: Call, folder: TaskFolder): Promise<DigestFolder | undefined> =>
  digestFolderOf(call.host, folder);

function due(value: unknown, today: string, path: string): { date: string } | undefined {
  if (typeof value !== "string") return undefined;
  const date = dueDate(value, today);
  if (date === undefined) {
    throw invalid(
      path,
      "Not a date this service reads",
      "Use an ISO date, today, tomorrow, +3d or a weekday.",
    );
  }
  return { date };
}

/**
 * When something the caller recreates really happened (a draft's `created`, complete_task's
 * `finished`, an entry's `at`), as an instant: never in the future.
 */
function pastAt(call: Call, value: unknown, path: string): number | undefined {
  if (typeof value !== "string") return undefined;
  const now = (call.host.now ?? Date.now)();
  const at = pastInstant(value, now, (call.host.timeZone ?? localTimeZone)());
  if (at === "future") {
    throw invalid(path, "In the future", "Give when it really happened: today or earlier.");
  }
  if (at === undefined) {
    throw invalid(
      path,
      "Not a date or an instant",
      "Use an ISO date, or an instant with its offset such as 2026-03-02T14:05:00Z.",
    );
  }
  return at;
}

/** A source as the writer takes it: its date a real date, or an instant with its offset. */
function sourceFields(source: Record<string, unknown>, path: string): SourceFields {
  const fields: SourceFields = {
    kind: source["kind"] as SourceFields["kind"],
    title: String(source["title"]),
  };
  for (const key of ["key", "who", "url"] as const) {
    // SafeText may leave a who empty (a name of hidden characters only): then there is none.
    const value = source[key];
    if (typeof value === "string" && (key === "key" || value !== "")) fields[key] = value;
  }
  if (typeof source["at"] === "string") {
    const at = sourceInstant(source["at"]);
    if (at === undefined) {
      throw invalid(
        `${path}.at`,
        "Not a date or an instant",
        "Use an ISO date, or an instant with its offset such as 2026-03-02T14:05:00Z.",
      );
    }
    fields.at = at;
  }
  return fields;
}

/** What a folder's checks need to know of this machine (folders.ts). */
function bindFacts(call: Call): BindFacts & { readonly home: string } {
  const { host } = call;
  const home = host.home;
  if (home === undefined) {
    throw new AppError({ code: "internal", message: "This service has no home folder to bind." });
  }
  return {
    home,
    platform: host.platform ?? process.platform,
    reserved: [
      ...(host.dataFolder === undefined ? [] : [host.dataFolder]),
      ...host.spaces().flatMap((s) => (s.folder === undefined ? [] : [s.folder])),
    ],
  };
}

/** The folder a field names, in its stored form: `"cwd"` is the caller's working folder. */
function folderOf(
  call: Call,
  value: string,
  at: string,
  facts: BindFacts & { readonly home: string },
): Folder {
  let given = value;
  if (value === "cwd") {
    const cwd = call.input["cwd"];
    if (typeof cwd !== "string") throw folderRefused("cwd", "no_cwd");
    given = cwd;
  }
  const form = storedForm(given, facts.home, facts.platform);
  if (typeof form === "string") throw folderRefused(at, form);
  return form;
}

/** The folder a task's field names, in its stored form and checked at bind (folders.ts). */
async function taskFolder(
  call: Call,
  value: string,
  at: string,
  facts: BindFacts & { readonly home: string },
): Promise<Folder> {
  const folder = folderOf(call, value, at, facts);
  const problem = await checkFolder(folder, facts);
  if (problem !== undefined) throw folderRefused(at, problem);
  return folder;
}

/**
 * The checks at bind of `project`'s folder on this machine (folders.ts), and the other projects
 * that have the folder here too.
 */
async function projectFolderChecked(
  facts: BindFacts & { readonly home: string },
  project: string,
  folder: Folder,
  read: BindRead,
): Promise<ProjectFolderRow[]> {
  const problem = await checkFolder(folder, facts);
  if (problem !== undefined) throw folderRefused("folder", problem);
  return sharers(
    folder,
    read.projects.filter((p) => p.project !== project),
    facts,
  );
}

const NO_MOVE: Move = { moved: [], stayed: [] };

/**
 * What changing an owner's folder here to `folder` does to the folders inside its old one
 * (`moveOf`). The folders that move along are checked as a bind checks one: none may land in
 * TTasks's own data.
 */
async function folderMove(
  call: Call,
  facts: BindFacts & { readonly home: string },
  owner: { readonly kind: "project" | "task"; readonly id: string },
  folder: Folder,
): Promise<Move> {
  let read: MoveRead;
  try {
    read = await readMove(readerOf(call.space), owner, call.host.machine.id);
  } catch (error) {
    throw storageFailure(error);
  }
  const id = read.owner ?? owner.id;
  const from = read.current;
  const { markers } = call.host;
  const space = call.space.id;
  const move = await moveOf(from, folder, { kind: owner.kind, owner: id }, read.here, facts, () =>
    markers === undefined || space === undefined || from === undefined
      ? Promise.resolve(false)
      : markers.movedTo({ space, kind: owner.kind, id }, from, folder.stored),
  );
  for (const follower of move.moved) {
    const reason = await reservedBy(expanded(follower.to, facts.home, facts.platform), facts);
    if (reason !== undefined) {
      throw folderRefused(
        "folder",
        reason,
        follower.kind === "task" ? { task: follower.label } : {},
      );
    }
  }
  return move;
}

/** A folder write's `carry`: the owners whose folders moved along with it. */
const carryOf = (move: Move): { carry?: string[] } =>
  move.moved.length === 0 ? {} : { carry: move.moved.map((f) => f.owner) };

/** An owner's folder here that a write cleared, which loses that owner's marker. */
interface Cleared {
  readonly kind: "project" | "task";
  readonly id: string;
  readonly stored: string;
}

/** The owner's folder here before a clear, for its marker. Undefined when it has none. */
async function clearedOf(
  call: Call,
  owner: { readonly kind: "project" | "task"; readonly id: string },
): Promise<Cleared | undefined> {
  if (call.host.markers === undefined) return undefined;
  const read = await readMove(readerOf(call.space), owner, call.host.machine.id).catch(
    () => undefined,
  );
  if (read?.current === undefined || read.owner === undefined) return undefined;
  return { kind: owner.kind, id: read.owner, stored: read.current };
}

/**
 * A folder a write gives an owner, by the slot that gives it: a task by its ID, else by the slot's
 * result.
 */
interface FolderMark {
  readonly at: number;
  readonly kind: "project" | "task";
  readonly owner: string;
  readonly path: string;
}

/**
 * After a write applied (marker.ts): each folder it gave an owner takes that owner's marker, a
 * folder it cleared loses it, and the folders the writer moved along keep theirs, which moved with
 * them. A folder that takes no marker changes nothing here.
 */
async function markersAfter(
  call: Call,
  marks: readonly FolderMark[],
  result: WriteResult,
  extra: { readonly cleared?: Cleared | undefined } = {},
): Promise<void> {
  const markers = call.host.markers;
  const space = call.space.id;
  if (markers === undefined || space === undefined) return;
  if (result.status !== "applied" || result.replayed === true) return;
  for (const mark of marks) {
    // A draft that matched a task takes no folder.
    if (result.results[mark.at]?.status === "existing") continue;
    const id =
      mark.kind === "project" || isId(mark.owner, "t") ? mark.owner : result.results[mark.at]?.task;
    if (id === undefined) continue;
    await markers.mark({ space, kind: mark.kind, id }, mark.path);
  }
  for (const f of result.results.flatMap((op) => op.inside?.along ?? [])) {
    await markers.moved({ space, kind: f.kind, id: f.owner }, f.from, f.to);
  }
  const cleared = extra.cleared;
  if (cleared !== undefined) {
    await markers.unmark({ space, kind: cleared.kind, id: cleared.id }, cleared.stored);
  }
}

/**
 * Why the service leaves the folders inside the old one where they are, when it does: what it
 * found on disk, which goes with the request's record (`submit`'s `answer`).
 */
const stayedOf = (move: Move): { stayed_because?: Stayed } =>
  move.because === undefined ? {} : { stayed_because: move.because };

/** The projects' names, by ID, in an answer's snapshot (`Now`): what it calls a project. */
type Names = ReadonlyMap<string, string>;

/**
 * A move's part of an answer (folder.manage, organize, update_task): what the writer did to the
 * folders inside the old one (OpResult.inside), those it took along and those it left, with why
 * the service left them. A task by its reference; a project by its name now, when it was read.
 * One the writer found there that the service had not looked at stays unchecked.
 */
function movedOf(result: WriteResult, names: Names | undefined): Record<string, unknown> {
  const inside = result.results.find((op) => op.inside !== undefined)?.inside;
  if (result.status !== "applied" || inside === undefined) return {};
  // Those the receipt keeps, so a request sent again names the same folders. In their order, with
  // the projects that share a folder by their names, which a space does not number.
  const name = (f: InsideFolder): string => names?.get(f.owner) ?? "";
  const named = (list: readonly InsideFolder[]) =>
    insideKept(list)
      .sort(byFolder((a, b) => name(a).localeCompare(name(b))))
      .map((f) => {
        const known = names?.get(f.owner);
        return {
          kind: f.kind,
          ...(f.kind === "task" ? { ref: f.ref } : known === undefined ? {} : { name: known }),
          folder: f.to,
        };
      });
  const because = result.answer?.["stayed_because"] ?? "unchecked";
  return {
    ...(inside.moved === 0 ? {} : { moved: inside.moved, followed: named(inside.along) }),
    ...(inside.stayed === 0
      ? {}
      : { stayed: inside.stayed, stayed_because: because, kept: named(inside.left) }),
  };
}

/** Whether a write's answer names a project that its folder move took along or left. */
const namesProjects = (result: WriteResult): boolean =>
  result.results.some(
    (op) =>
      op.inside !== undefined &&
      [...op.inside.along, ...op.inside.left].some((f) => f.kind === "project"),
  );

/** What binding an owner's folder on this machine reads first (read.ts). */
async function bindRead(call: Call, kind: "project" | "task", id: string): Promise<BindRead> {
  try {
    return await readBind(readerOf(call.space), { kind, id }, call.host.machine.id);
  } catch (error) {
    throw storageFailure(error);
  }
}

/** The drafts with the projects their folders file them in, and their folders. */
interface DraftFolders {
  readonly list: Record<string, unknown>[];
  /** The folder of each draft `k` that keeps one of its own: set after every draft. */
  readonly folders: { readonly k: number; readonly path: string }[];
  readonly warnings: string[];
  /** By draft index: the projects that share the folder of a draft that joined none of them. */
  readonly shared: Record<string, string[]>;
}

/**
 * The folders of new tasks. A draft that names nothing it is under goes to
 * the project whose folder holds its folder most closely (`deepestProject`), and keeps a folder of
 * its own only when it is not that project's folder itself. A draft that names where it goes is
 * filed there, and keeps its folder. When several live projects have the folder, the task goes to
 * the project of the session's task if it is one of them, else to none, and `shared` keeps them,
 * so the answer names them as data. Archived projects count only when no live one has it: the
 * task is in no project, and the result says so.
 */
async function draftFolders(
  call: Call,
  list: readonly Record<string, unknown>[],
  path: (k: number) => string,
): Promise<DraftFolders> {
  const none = (): DraftFolders => ({ list: [...list], folders: [], warnings: [], shared: {} });
  if (!list.some((draft) => typeof draft["folder"] === "string")) {
    return none();
  }
  const facts = bindFacts(call);
  const out = [...list];
  const folders: { k: number; path: string }[] = [];
  const warnings: string[] = [];
  const shared: Record<string, string[]> = {};
  let projects: readonly ProjectFolderRow[] | undefined;
  let bound: Promise<string | undefined> | undefined;
  const looks = new Map<string, Promise<string | undefined>>();
  const agent = call.principal.actorKind !== "human";
  for (const [k, draft] of list.entries()) {
    const value = draft["folder"];
    if (typeof value !== "string") continue;
    const at = `${path(k)}.folder`;
    const folder = await taskFolder(call, value, at, facts);
    let own = true;
    const placed = draft["under"] !== undefined;
    if (!placed) {
      try {
        projects ??= await readProjectFolders(readerOf(call.space), call.host.machine.id);
      } catch (error) {
        throw storageFailure(error);
      }
      const found = await deepestProject(folder, projects, facts, looks);
      const live = found?.projects.filter((p) => !p.archived) ?? [];
      let chosen = live.length === 1 ? live[0] : undefined;
      if (live.length > 1) {
        const task = sessionTask(sessionIn(call));
        bound ??=
          task === undefined
            ? Promise.resolve(undefined)
            : readTaskProject(readerOf(call.space), task).catch(() => undefined);
        const project = await bound;
        chosen = live.find((p) => p.project === project);
        if (chosen === undefined) {
          const where = toInbox(draft, agent) ? "New" : "in no project";
          shared[String(k)] = live.map((p) => p.project);
          warnings.push(
            `${at}: several projects have the folder, so the task is ${where}. Name one of them as its project to file it there.`,
          );
        }
      } else if (found !== undefined && live.length === 0) {
        warnings.push(
          `${at}: the folder is in an archived project's folder, so the task is in no project. Unarchive the project to file tasks there.`,
        );
      }
      if (chosen !== undefined && found !== undefined) {
        out[k] = { ...draft, under: chosen.project };
        own = !found.exact;
      }
    }
    if (own) folders.push({ k, path: folder.stored });
  }
  return { list: out, folders, warnings, shared };
}

/**
 * What happened to a draft, from the writer's result for its task.create at `first`:
 * `created`, or `exists` when its source keys matched a task, with how it matched and the
 * task's lifecycle. Several active matches name no task: their references are listed, and the
 * caller picks one. From the result alone, so a replay says the same.
 */
function draftOutcome(
  result: WriteResult,
  first: number,
): {
  result: "created" | "exists";
  id?: string;
  ref?: string;
  lifecycle: string;
  matched_by?: "source_key";
  ambiguous?: string[];
} {
  const create = opAt(result, first);
  if (create.status !== "existing") {
    return { result: "created", id: create.id, ref: refOf(create), lifecycle: "active" };
  }
  return {
    result: "exists",
    ...(create.ambiguous === undefined
      ? { id: create.id, ref: refOf(create) }
      : { ambiguous: create.ambiguous }),
    lifecycle: create.lifecycle ?? "active",
    matched_by: "source_key",
  };
}

/**
 * Whether an agent's draft is New: without a project or a status it is, unless it says
 * `inbox: false`. The user's own faces decide where a capture lands themselves.
 */
function toInbox(draft: Record<string, unknown>, agent: boolean): boolean {
  if (typeof draft["inbox"] === "boolean") return draft["inbox"];
  return agent && draft["under"] === undefined && draft["status"] === undefined;
}

/** A draft's project and Inbox flag, as the writer will place its task. */
function destinationOf(draft: Record<string, unknown>, agent: boolean): Destination {
  return {
    project: typeof draft["under"] === "string" ? draft["under"] : null,
    inbox: toInbox(draft, agent),
  };
}

/** A project a call's drafts make: its ID, its title, and the project it is in (none: the top). */
interface NewProject {
  readonly id: string;
  readonly title: string;
  readonly under?: string;
}

/** The drafts with their projects resolved, and the projects their new names make. */
interface ResolvedDrafts {
  readonly list: Record<string, unknown>[];
  /** The project each new name makes, once per name, in first-named order. */
  readonly groups: NewProject[];
  /** The input path of the name that made each of `groups`. */
  readonly made: Made[];
  /** On a tree: its projects with those the names make, where the drafts' places are found. */
  readonly projects?: readonly TreeProject[];
}

/** A project a call's name makes: the input path of that name. */
interface Made {
  readonly at: string;
}

/** Whether `under` names a project, by path or ID: not a task, and not the space. */
const namesProject = (under: unknown): under is string =>
  typeof under === "string" &&
  under.trim().toLowerCase() !== "space" &&
  parseTaskRef(under) === undefined &&
  !isId(under, "t");

/**
 * The drafts (or `update_task`'s `set`) with the project their `under` names resolved to its ID,
 * as the writer takes them; `path` gives each item's input path. Without one to resolve, nothing
 * is read (`treeDrafts`).
 */
async function resolvedDrafts(
  call: Call,
  list: readonly Record<string, unknown>[],
  path: (k: number) => string,
): Promise<ResolvedDrafts> {
  if (!list.some((d) => namesProject(d["under"]))) return { list: [...list], groups: [], made: [] };
  return treeDrafts(call, list, path);
}

/**
 * A draft's `under` found as organize finds a path or an ID (tree-groups.ts): the draft goes in
 * that project, at any depth, resolved to its ID. A missing last level is a new project, made once
 * however many drafts name it, and a later draft of the call finds it; a new one close to an existing name is a typo. A made level is told as the field that
 * named it.
 */
async function treeDrafts(
  call: Call,
  list: readonly Record<string, unknown>[],
  path: (k: number) => string,
): Promise<ResolvedDrafts> {
  const read = await treeProjectsOf(call);
  const space = read.space.id;
  // The projects an earlier draft makes join the tree, so a later one finds them.
  const projects = [...read.projects];
  const groups: NewProject[] = [];
  const made: Made[] = [];
  const resolved = list.map((draft, k) => {
    const { under } = draft;
    if (!namesProject(under)) return draft;
    const at = `${path(k)}.under`;
    const to = projectToCreate(projects, space, under, faceOf(call), { field: at, create: false });
    if ("exists" in to) return { ...draft, under: to.exists.id };
    const parent = to.under;
    const id = newId("p");
    groups.push({ id, title: to.title, ...(parent === space ? {} : { under: parent }) });
    made.push({ at });
    const slug = folderForm(to.title);
    projects.push({ id, parent, title: to.title, slug, position: "", archived: false });
    return { ...draft, under: id };
  });
  return { list: resolved, groups, made, projects };
}

/** At most this many paths of the names that made a group, then how many more. */
const MADE_SHOWN = 5;

/**
 * The one warning for the groups a call's names made, whatever their number, so it fits the
 * answer, from the writer's result: a group that only drafts matching a task by key named is not
 * made (the writer leaves it out), and is not said. Its names go with the request (`answer`), so a
 * replay says the same. Not "<path>: ...": a draft that matched an existing task drops those, and
 * a group it named first may be made for a later draft. A project's name matched none in its area,
 * which another area may have. `at` is the index of the first group's result.
 */
function madeOf(result: WriteResult, at: number): string[] {
  const made = result.answer?.["made"];
  if (!Array.isArray(made)) return [];
  const created = (made as Made[]).filter((_, k) => result.results[at + k]?.status === "created");
  return madeWarning(created.map((m) => m.at));
}

function madeWarning(made: readonly string[]): string[] {
  if (made.length === 0) return [];
  // A path made of several new levels names its field once.
  const paths = [...new Set(made)];
  const more = paths.length - MADE_SHOWN;
  const at = `${paths.slice(0, MADE_SHOWN).join(", ")}${more > 0 ? ` and ${String(more)} more` : ""}`;
  const what = `${String(made.length)} new project${made.length === 1 ? "" : "s"}`;
  return [`Made ${what} for names that matched none: ${at}.`];
}

/**
 * A result as the call's own operations see it: the results of the groups it created by name are
 * left out and the rest numbered from 0, so a handler reads its operations by their own indexes
 * whether a name made a group or not, and a replay, which creates none, reads the same.
 */
function ownResults(result: WriteResult): WriteResult {
  const own = result.results.filter((r) => !isId(r.id, "a") && !isId(r.id, "p"));
  return { ...result, results: own.map((r, i) => ({ ...r, i })) };
}

/**
 * The `possible duplicate` warnings of the drafts (similar.ts): one per draft whose
 * title is close to an active task's in the group it lands in, or to an earlier draft's of the
 * same call, which it names by its path. They go with the request, so the receipt keeps them; a
 * draft that matched an existing task drops its warning in the answer (`draftWarnings`).
 */
async function duplicateWarnings(
  call: Call,
  list: readonly Record<string, unknown>[],
  agent: boolean,
): Promise<string[]> {
  if (list.length === 0) return [];
  const destinations = list.map((draft) => destinationOf(draft, agent));
  let siblings;
  try {
    siblings = await readTreeSiblings(readerOf(call.space), destinations);
  } catch (error) {
    throw storageFailure(error);
  }
  const drafted = list.map((draft, k) => ({
    ref: `tasks.${String(k)}`,
    title: String(draft["title"]),
    destination: destinations[k] as Destination,
  }));
  return list.flatMap((draft, k) => {
    const destination = destinations[k];
    if (destination === undefined) return [];
    const found = duplicateWarning(`tasks.${String(k)}`, String(draft["title"]), destination, [
      ...siblings,
      ...drafted.slice(0, k),
    ]);
    return found === undefined ? [] : [found];
  });
}

/**
 * A task draft as the tree's block takes it: its fields in the tree's names, its log
 * entry and its sources. A draft with a keyed source upserts by it: `on_existing` says what
 * a match takes. An agent's draft without a project or a status is New (`toInbox`).
 */
function draftOf(
  call: Call,
  draft: Record<string, unknown>,
  id: string,
  path: string,
  agent: boolean,
): { draft: Record<string, unknown>; log?: string; sources: SourceFields[] } {
  const { today } = call;
  const out: Record<string, unknown> = { id, title: String(draft["title"]) };
  const created = pastAt(call, draft["created"], `${path}.created`);
  if (created !== undefined) out["created_at"] = created;
  const inbox = toInbox(draft, agent);
  if (inbox || draft["inbox"] === false) out["inbox"] = inbox;
  // `return`, the default: an active match takes the draft's log entry, nothing else.
  const existing = draft["on_existing"];
  if (existing === "add_sources" || existing === "create_new") out["on_existing"] = existing;
  for (const key of ["brief", "status", "effort", "blocked_on", "description", "under"] as const) {
    if (typeof draft[key] === "string") out[key] = draft[key];
  }
  if (typeof draft["priority"] === "number") out["priority"] = draft["priority"];
  if (draft["uploads"] !== undefined) out["uploads"] = draft["uploads"];
  // A star is for today, as task.update's.
  if (draft["focus"] === true) out["focus"] = today;
  const date = due(draft["due"], today, `${path}.due`);
  if (date !== undefined) out["due"] = date;
  const sources = Array.isArray(draft["sources"])
    ? (draft["sources"] as Record<string, unknown>[])
    : [];
  return {
    draft: out,
    ...(typeof draft["log"] === "string" ? { log: draft["log"] } : {}),
    sources: sources.map((source, k) => sourceFields(source, `${path}.sources.${String(k)}`)),
  };
}

/** A call's drafts as the tree's `tasks.draft`, with what the call's answer and refusals read. */
interface DraftsSent {
  readonly command: TreeCommand;
  /** The input path of each of the call's own slots from `first` on: the new projects' are not. */
  readonly paths: string[];
  readonly marks: FolderMark[];
  /** The input path of a refused field, by the call's own slot. */
  readonly pathOf: PathOf;
}

/**
 * The tree's block of a call's drafts: the projects their names make, each draft with its log and
 * sources, then the folders of those that keep one, each part a slot in that order. `first` is the
 * call's own slot of the first draft: the slots of its operations come before it.
 */
function draftsSent(
  call: Call,
  named: ResolvedDrafts,
  folders: DraftFolders,
  list: readonly Record<string, unknown>[],
  at: (k: number) => string,
  first: number,
): DraftsSent {
  const agent = call.principal.actorKind !== "human";
  const ids = list.map(() => newId("t"));
  const paths: string[] = [];
  const drafts = list.map((draft, k) => {
    const one = draftOf(call, draft, ids[k] ?? "", at(k), agent);
    paths.push(at(k));
    if (one.log !== undefined) paths.push(`${at(k)}.log`);
    one.sources.forEach((_, j) => paths.push(`${at(k)}.sources.${String(j)}`));
    return one;
  });
  const marks: FolderMark[] = [];
  const set = folders.folders.map(({ k, path }) => {
    const task = ids[k] ?? "";
    marks.push({ at: first + paths.length, kind: "task", owner: task, path });
    paths.push(`${at(k)}.folder`);
    return { task, path };
  });
  return {
    command: { command: "tasks.draft", input: { groups: named.groups, drafts, folders: set } },
    paths,
    marks,
    // A draft's create is refused for any of its fields, its log and its sources included.
    pathOf: (i, field) => {
      const path = paths[i - first];
      if (path === undefined) return undefined;
      const whole = !/\.(?:log|folder|sources\.[0-9]+)$/u.test(path);
      return whole && field !== undefined && /^[a-z_]+(?:\.[0-9]+(?:\.[a-z_]+)?)?$/u.test(field)
        ? `${path}.${field}`
        : path;
    },
  };
}

/** A finish's own fields by the caller's names. */
const FINISH_FIELDS: Readonly<Record<string, string | undefined>> = {
  task: "task",
  outcome: "outcome",
  at: "finished",
};

/** Status values that mean a finished task: complete_task's, never update_task's. */
const FINISHED: ReadonlySet<string> = new Set(["done", "completed", "dropped"]);

/** A link's URL: a scheme, then no blank, control, format character, quote or angle bracket. */
const LINK_URL = /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"\p{Cc}\p{Cf}]+$/u;

/**
 * An entry's text with its links as a list below it, one `- title: <url>` line each.
 * Schema 0.1 stores no link rows for notes and log entries, so the links are part of the entry's
 * Markdown, where every face and the projection show them. A URL that would break the line is
 * refused; TTasks never fetches one.
 */
function withLinks(text: string, links: unknown): string {
  const list = Array.isArray(links) ? (links as Record<string, unknown>[]) : [];
  if (list.length === 0) return text;
  const lines = list.map((link, k) => {
    const url = String(link["url"]);
    if (!LINK_URL.test(url)) {
      throw invalid(
        `links.${String(k)}.url`,
        `Not a link ${PRODUCT_NAME} can show`,
        "Give a URL with its scheme.",
      );
    }
    const title = String(link["title"]).trim();
    return `- ${title === "" ? "" : `${title}: `}<${url}>`;
  });
  return `${text}\n\nLinks:\n${lines.join("\n")}`;
}

const drafts = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? (value as Record<string, unknown>[]) : [];

/** Whether a draft's `under` names a task, by reference or ID: the draft is a step of it. */
const underTask = (draft: Record<string, unknown>): boolean => {
  const under = draft["under"];
  return typeof under === "string" && (parseTaskRef(under) !== undefined || isId(under, "t"));
};

/** A draft under "space" goes at the top: filed in no project. */
const atTop = (list: readonly Record<string, unknown>[]): Record<string, unknown>[] =>
  list.map((draft) =>
    draft["under"] === undefined || namesProject(draft["under"])
      ? draft
      : Object.fromEntries(Object.entries(draft).filter(([key]) => key !== "under")),
  );

/**
 * On a tree, a warning for each draft filed in an archived project or below one, by its ID: the
 * filing stands, and the task is open and found as any other. `projects`: the tree with those the
 * call's names make, which may be made under an archived one.
 */
async function archivedWarnings(
  call: Call,
  list: readonly Record<string, unknown>[],
  path: (k: number) => string,
  projects?: readonly TreeProject[],
): Promise<string[]> {
  const places = list.map((draft) => draft["under"]);
  if (!places.some((place) => typeof place === "string")) return [];
  const tree = projects ?? (await treeProjectsOf(call)).projects;
  const byId = new Map(tree.map((p) => [p.id, p]));
  return places.flatMap((place, k) => {
    for (
      let p = typeof place === "string" ? byId.get(place) : undefined;
      p !== undefined;
      p = byId.get(p.parent)
    ) {
      if (p.archived) {
        const where = p.id === place ? "in archived project" : "below archived project";
        return [`${path(k)}: filed ${where} ${p.id}; the task is open and found as any other`];
      }
    }
    return [];
  });
}

/** The project `given` names by path or ID, at any depth; refused with the nearest paths. */
async function projectAt(call: Call, given: string, field: string): Promise<string> {
  const read = await treeProjectsOf(call);
  return lookupProject(read.projects, read.space.id, given, field, faceOf(call)).id;
}

/** A tree space's projects, for a call that names one. */
async function treeProjectsOf(call: Call): Promise<Awaited<ReturnType<typeof readTreeProjects>>> {
  try {
    return await readTreeProjects(readerOf(call.space), call.host.machine.id);
  } catch (error) {
    throw storageFailure(error);
  }
}

/** The list a session's first call gives: every skill, and the folders it did not read. */
const listFields = ({ skills, unread }: Catalog): Record<string, unknown> => ({
  skills: skills.map(skillRow),
  ...(unread === 0 ? {} : { skills_unread: unread }),
});

/** A skill as an answer lists it: its name, when to read it, and why the user's file is unused. */
function skillRow(skill: Skill): Record<string, unknown> {
  const file = skill.path === undefined ? "The user's file" : `The user's file ${skill.path}`;
  const problem =
    skill.problem === undefined
      ? undefined
      : skill.origin === "own"
        ? `${file} cannot be used: ${skill.problem}.`
        : `${file} is not used: ${skill.problem}. This is the default.`;
  return {
    name: skill.name,
    ...(skill.description === "" ? {} : { when: skill.description }),
    ...(problem === undefined ? {} : { problem }),
  };
}

// ---------------------------------------------------------------------------------------------
// The handlers

type Handler = (call: Call) => Promise<unknown>;

// ---------------------------------------------------------------------------------------------
// Routines: one task that comes back on a schedule, on a tree space (ops/routines.ts). Each call
// sends the tree's own command.

/** The zone a routine made here counts its days in, unless the call names one. */
const zoneOf = (call: Call): string => (call.host.timeZone ?? localTimeZone)();

/** A schedule's stored rule, refused by name when it is none. */
function ruleOf(text: unknown, field: string): string {
  if (typeof text !== "string" || parseRule(text) === undefined) {
    throw invalid(field, "Not a schedule", "Pass a rule such as FREQ=WEEKLY;BYDAY=SA.");
  }
  return text;
}

/**
 * The rule `repeat`'s words say, read on the calendar of the routine's own zone, so "every week"
 * is its today's weekday there; refused by name when they say none.
 */
function repeatRule(call: Call, words: unknown, field: string, zone: string): string {
  const today = localDate((call.host.now ?? Date.now)(), zone);
  const rule = typeof words === "string" ? parseRepeat(words, today) : undefined;
  if (rule === undefined) {
    throw invalid(
      field,
      "Not a schedule",
      'Say it as "every saturday", "weekdays at 7" or "the first monday of every month".',
    );
  }
  return formatRule(rule);
}

/** A routine's row by the key the call names. */
async function routineOf(call: Call, key: unknown): Promise<Row> {
  if (typeof key !== "string") {
    throw invalid("routine", "Name the routine", "Pass routine, such as M-21.");
  }
  const found = await readRoutine(readerOf(call.space), key);
  if (found === undefined) throw noRoutine(key);
  return found.row;
}

/** The fields each action of routine.manage takes besides the routine. */
const ROUTINE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  make: [
    "from_task",
    "title",
    "brief",
    "description",
    "uploads",
    "under",
    "priority",
    "rule",
    "start",
    "tz",
    "agent",
    "words",
    "choice",
    "role",
  ],
  change: [
    "title",
    "brief",
    "description",
    "uploads",
    "priority",
    "rule",
    "start",
    "tz",
    "agent",
    "words",
    "choice",
  ],
};

/** The command routine.manage's call sends, with the routine it is for. */
async function routineCommand(call: Call): Promise<{ id: string; sent: TreeCommand }> {
  const { input } = call;
  const action = String(input["action"]);
  const takes = ROUTINE_FIELDS[action] ?? [];
  const extra = Object.keys(input).find(
    (k) => !["action", "routine", "base", "request_id", ...takes].includes(k),
  );
  if (extra !== undefined) throw invalid(extra, `${action} does not take ${extra}`);
  const given = (k: string, as = k) => (input[k] === undefined ? {} : { [as]: input[k] });
  if (typeof input["tz"] === "string" && !isTimeZone(input["tz"])) {
    throw invalid("tz", "Not a time zone", "Pass an IANA time zone, such as Europe/Amsterdam.");
  }
  const rule = input["rule"] === undefined ? undefined : ruleOf(input["rule"], "rule");
  const schedule = { ...(rule === undefined ? {} : { rule }), ...given("start"), ...given("tz") };
  const words = {
    ...given("title"),
    ...given("brief"),
    ...given("description"),
    ...given("priority"),
  };
  // An empty agent is the person: their routine takes no words for an agent.
  const agent =
    input["agent"] === "" ? { instance: null, instruction: null } : given("agent", "instance");
  const who = { ...agent, ...given("words", "instruction"), ...given("choice") };
  if (action === "make") {
    if (rule === undefined) throw invalid("rule", "make takes a schedule");
    const made = { ...schedule, tz: typeof input["tz"] === "string" ? input["tz"] : zoneOf(call) };
    const from = input["from_task"];
    if (typeof from === "string") {
      const named = Object.keys({
        ...words,
        ...given("uploads"),
        ...given("under"),
        ...given("role"),
      });
      if (named[0] !== undefined) throw invalid(named[0], "A task becomes a routine as it is");
      const id = await readTaskId(readerOf(call.space), from);
      if (id === undefined) throw invalid("from_task", "The space has no such task");
      return { id, sent: { command: "routine.set", input: { task: id, ...who, ...made } } };
    }
    if (input["title"] === undefined) throw invalid("title", "make takes a title");
    const id = newId("t");
    const under = await routinePlace(call, input, "under");
    return {
      id,
      sent: {
        command: "routine.set",
        input: {
          id,
          ...words,
          ...given("uploads"),
          ...who,
          ...(under === undefined ? {} : { under }),
          ...given("role"),
          ...made,
        },
      },
    };
  }
  const id = String((await routineOf(call, input["routine"]))["id"]);
  const sent =
    action === "change"
      ? {
          command: "routine.set",
          input: { routine: id, ...words, ...given("uploads"), ...who, ...schedule },
        }
      : action === "extra"
        ? { command: "routine.done", input: { routine: id, extra: true } }
        : { command: `routine.${action}`, input: { routine: id } };
  return { id, sent };
}

// ---------------------------------------------------------------------------------------------
// Subtasks: a task's steps on a tree space, made and moved by the tree's own commands. Today's
// operations have no form of a task under a task.

/** What a subtask's draft takes: its words, its priority, size and status, and the task above it. */
const SUBTASK_FIELDS = ["title", "brief", "description", "priority", "effort", "status", "under"];

/** add_tasks with drafts `under` a task: the steps of a task, added in a call of their own. */
async function addSubtasks(call: Call): Promise<Record<string, unknown>> {
  const list = call.input["tasks"] as Record<string, unknown>[];
  const made = list.map((draft, k) => {
    const at = `tasks.${String(k)}`;
    if (draft["under"] === undefined) {
      throw invalid(
        `${at}.under`,
        "Subtasks are added in a call of their own",
        "Add the others apart.",
      );
    }
    const other = Object.keys(draft).find(
      (key) => !SUBTASK_FIELDS.includes(key) && !(key === "inbox" && draft[key] === false),
    );
    if (other !== undefined) {
      // A log entry is written with its own call; every other field is a change of the task.
      throw invalid(
        `${at}.${other}`,
        `A subtask is added without ${other}`,
        other === "log"
          ? forFace(
              faceOf(call),
              "Log it after with add_entry.",
              (s) => `Log it after with ${act(s, "", ["log", "<task>", "<text>"])}.`,
            )
          : forFace(
              faceOf(call),
              "Change it after with update_task.",
              (s) => `Change it after with ${act(s, "", ["set", "<task>", "<field>=<value>"])}.`,
            ),
      );
    }
    const given = (key: string, as = key) => (draft[key] === undefined ? {} : { [as]: draft[key] });
    return {
      id: newId("t"),
      title: draft["title"],
      ...given("brief"),
      ...given("description"),
      ...given("priority"),
      ...given("effort"),
      ...given("status"),
      under: draft["under"],
    };
  });
  const sent = { command: "tasks.add", input: { tasks: made } };
  // Steps of one task: a refusal because that task is in the Trash says so.
  const above = new Set(made.map((d) => d.under));
  const [one] = above;
  const result = await submit(call, sent, {
    answer: { subtasks: made.map((d) => d.id) },
    ...(above.size === 1 && typeof one === "string" ? { task: one } : {}),
  });
  return answerOf(call, result);
}

/**
 * update_task with `under`: the task moves under another task, or to a project, alone. `field` is
 * where the call names the place: `under`, or `set` for a routine filed as the page files a task.
 */
async function moveUnder(call: Call, place: unknown): Promise<Record<string, unknown>> {
  const { input } = call;
  const alone = ["task", "set", "base", "request_id", "reason", "cwd"];
  const set = isRecord(input["set"]) ? input["set"] : {};
  const other = [
    ...Object.keys(input).filter((key) => !alone.includes(key)),
    ...Object.keys(set)
      .filter((key) => key !== "under")
      .map((key) => `set.${key}`),
  ][0];
  if (other !== undefined) {
    throw invalid(other, "This move goes in a call of its own", "Send the other changes apart.");
  }
  const field = "set.under";
  const key = await taskOf(call);
  const task = await readTaskId(readerOf(call.space), key);
  if (task === undefined) throw invalid("task", "The space has no such task");
  const given = String(place).trim();
  // A task, by reference or ID, or the space; else a project, found as every tool finds one.
  const named =
    parseTaskRef(given) !== undefined || isId(given, "t") || given.toLowerCase() === "space";
  const read = named ? undefined : await treeProjectsOf(call);
  const under =
    read === undefined
      ? given
      : lookupProject(read.projects, read.space.id, given, field, faceOf(call)).id;
  const sent = { command: "task.move", input: { task, under } };
  return answerOf(call, await submit(call, sent, { answer: { under, task } }));
}

/** What a request that is only a move holds besides its `set`. */
const MOVE_KEYS: ReadonlySet<string> = new Set([
  "task",
  "set",
  "base",
  "request_id",
  "reason",
  "cwd",
]);

/** A `set` that names where the task goes and nothing else. */
const filedOnly = (set: unknown): set is Record<string, unknown> =>
  isRecord(set) && Object.keys(set).length === 1 && set["under"] !== undefined;

/**
 * The project a routine's `under` names, found as every tool finds one, or undefined for the top:
 * a routine makes no project, so one the space does not have is not found.
 */
async function routinePlace(
  call: Call,
  named: Record<string, unknown>,
  field: string,
): Promise<string | undefined> {
  const under = named["under"];
  if (typeof under !== "string" || under.trim().toLowerCase() === "space") return undefined;
  const read = await treeProjectsOf(call);
  return lookupProject(read.projects, read.space.id, under, field, faceOf(call)).id;
}

/** The references and titles of tasks by ID, as they are now, in the order given. */
async function tasksNow(view: View, ids: readonly string[]): Promise<Record<string, unknown>[]> {
  const reader = readerOf(view.space);
  const [space, rows] = await reader.transaction("deferred", [
    { sql: "SELECT ref_prefix FROM space WHERE one = 1", mode: "get" },
    {
      sql:
        `SELECT t.id, t.ref, n.title, ${UNDER} FROM tasks t JOIN nodes n ON n.id = t.id ` +
        "WHERE t.id IN (SELECT value FROM json_each($ids))",
      mode: "all",
      params: { ids: JSON.stringify(ids) },
    },
  ]);
  const prefix = textOf((space as Row | null)?.["ref_prefix"]);
  const byId = new Map((rows as Row[]).map((r) => [textOf(r["id"]), r]));
  return ids.map((id) => {
    const row = byId.get(id);
    return {
      id,
      ...(row === undefined ? {} : { ref: formatTaskRef(prefix, Number(row["ref"])) }),
      ...(row === undefined ? {} : { title: textOf(row["title"]) }),
      ...(row === undefined ? {} : underOf(row, prefix)),
    };
  });
}

/** add_tasks' answer for subtasks: each made, read as it is now. */
async function subtasksAdded(view: View, stored: WriteResult): Promise<Record<string, unknown>> {
  const ids = (stored.answer?.["subtasks"] as string[] | undefined) ?? [];
  const rows = await tasksNow(view, ids);
  return {
    as_of: stored.as_of,
    tasks: rows.map((row) => ({
      result: "created",
      ...row,
      lifecycle: "active",
      log_added: false,
    })),
    warnings: [],
    ...replayed(stored),
  };
}

/** update_task's answer for `under`. */
async function subtaskMoved(view: View, stored: WriteResult): Promise<Record<string, unknown>> {
  const moved = stored.status === "applied";
  const [row] = await tasksNow(view, [String(stored.answer?.["task"])]);
  return {
    result: moved ? "updated" : "no_change",
    task: row?.["ref"] ?? "",
    fields: moved ? ["under"] : [],
    as_of: stored.as_of,
    warnings: [],
    ...replayed(stored),
  };
}

/** A draft that repeats: a routine you do, added alone. */
async function addRoutine(call: Call): Promise<Record<string, unknown>> {
  const list = call.input["tasks"] as Record<string, unknown>[];
  if (list.length > 1) {
    throw invalid("tasks.1", "A draft that repeats is added alone", "Add it in a call of its own.");
  }
  const draft = list[0] ?? {};
  const kept = ["title", "brief", "description", "under", "priority", "repeat"];
  // A routine is never in the Inbox: a capture that says `inbox: false` asks nothing more.
  const other = Object.keys(draft).find(
    (k) => !kept.includes(k) && !(k === "inbox" && draft[k] === false),
  );
  if (other !== undefined) {
    throw invalid(`tasks.0.${other}`, `A routine takes no ${other}`, "Leave it out.");
  }
  const zone = zoneOf(call);
  const rule = repeatRule(call, draft["repeat"], "tasks.0.repeat", zone);
  const under = await routinePlace(call, draft, "tasks.0.under");
  const id = newId("t");
  const sent = {
    command: "routine.set",
    input: {
      id,
      title: draft["title"],
      ...(draft["brief"] === undefined ? {} : { brief: draft["brief"] }),
      ...(draft["description"] === undefined ? {} : { description: draft["description"] }),
      ...(draft["priority"] === undefined ? {} : { priority: draft["priority"] }),
      ...(under === undefined ? {} : { under }),
      rule,
      tz: zone,
    },
  };
  return answerOf(call, await submit(call, sent, { answer: { routine: id } }));
}

/** update_task with `repeat`: the task becomes a routine, or the routine's schedule changes. */
async function updateRepeat(call: Call): Promise<Record<string, unknown>> {
  const { input } = call;
  const other = [
    "set",
    "clear",
    "description",
    "add_sources",
    "remove_sources",
    "put_back_sources",
  ];
  const named = other.find((k) => input[k] !== undefined);
  if (named !== undefined) {
    throw invalid(named, "repeat goes in a call of its own", "Send the other changes apart.");
  }
  const key = await taskOf(call);
  const reader = readerOf(call.space);
  const routine = await readRoutine(reader, key);
  const words = String(input["repeat"]);
  if (routine !== undefined) {
    const id = String(routine.row["id"]);
    const sent =
      words === ""
        ? { command: "routine.pause", input: { routine: id } }
        : {
            command: "routine.set",
            input: {
              routine: id,
              rule: repeatRule(call, words, "repeat", String(routine.row["tz"])),
            },
          };
    return answerOf(call, await submit(call, sent, { answer: { routine: id } }));
  }
  if (words === "") {
    throw invalid("repeat", "The task does not repeat", "Pass a schedule, such as every saturday.");
  }
  const id = await readTaskId(reader, key);
  if (id === undefined) throw noRoutine(key);
  const sent = {
    command: "routine.set",
    input: { task: id, rule: repeatRule(call, words, "repeat", zoneOf(call)), tz: zoneOf(call) },
  };
  return answerOf(call, await submit(call, sent, { answer: { routine: id } }));
}

const ROUTINE_RUN = {
  /** A run of the routine, by its ID. */
  own: "SELECT id FROM main.runs WHERE id = $run AND node_id = $id",
  /** The run of the routine whose conversation the launch `$launch` continues. */
  continued:
    "SELECT u.id FROM main.launches l JOIN main.runs u ON u.node_id = $id " +
    "AND json_extract(u.detail, '$.evidence.native_id') = json_extract(l.detail, '$.evidence.resumes') " +
    "WHERE l.id = $launch ORDER BY u.queued_at DESC, u.id DESC LIMIT 1",
} as const;

/**
 * complete_task on a routine marks a time, never the routine: the person's marks its open time; an
 * agent's marks the time of the run of that routine it acts for, its own or the one its Continue goes
 * on with, and nothing else. A routine you do is checked off by the person alone.
 */
async function finishTime(call: Call, row: Row): Promise<Record<string, unknown>> {
  const { input } = call;
  const other = ["status", "finished", "follow_ups"].find(
    (k) => input[k] !== undefined && !(k === "status" && input[k] === "done"),
  );
  if (other !== undefined) {
    throw invalid(
      other,
      "A routine's time takes only an outcome",
      forFace(
        faceOf(call),
        "Add tasks with add_tasks.",
        (s) => `Add tasks with ${act(s, "", ["add", "<title>"])}.`,
      ),
    );
  }
  const id = String(row["id"]);
  let run: string | undefined;
  if (call.principal.actorKind !== "human") {
    if (typeof row["instance"] !== "string") {
      throw new AppError({
        code: "forbidden",
        message: "Checking off a routine the person does is theirs.",
        hint: "Tell the person what you did: they check it off in the app.",
        data: { rule: "user_only" },
      });
    }
    const { run: own, launch } = call.principal;
    const found =
      own !== undefined
        ? await readerOf(call.space).get(ROUTINE_RUN.own, { run: own, id })
        : launch !== undefined
          ? await readerOf(call.space).get(ROUTINE_RUN.continued, { launch, id })
          : undefined;
    if (found === undefined) {
      throw new AppError({
        code: "forbidden",
        message: "A time of this routine is marked only by its own run, or a Continue of one.",
        hint: "Tell the person what you did: they check it off in the app.",
        data: { rule: "routine_run" },
      });
    }
    run = String(found["id"]);
  }
  // The pages a run updated, each one the space shows, stand below its outcome as on a task;
  // "nothing reusable" adds nothing.
  const library = libraryOf(input["library"]);
  await checkLibrary(call);
  const given = typeof input["outcome"] === "string" ? input["outcome"] : undefined;
  const outcome = library === NOTHING_REUSABLE ? given : withLibrary(given, library);
  const sent = {
    command: "routine.done",
    input: {
      routine: id,
      ...(run === undefined ? {} : { run }),
      ...(outcome === undefined ? {} : { note: outcome }),
    },
  };
  const answer = { routine: id, ...(library === undefined ? {} : { library }) };
  return answerOf(call, await submit(call, sent, { answer }));
}

/** complete_task's answer for a routine's time: the routine stays active. */
async function timeDone(view: View, stored: WriteResult): Promise<Record<string, unknown>> {
  const { reader, row, prefix } = await routineNow(view, stored);
  const said = await routineView(reader, row, prefix);
  const marked = stored.status === "applied";
  return {
    result: marked ? "completed" : "no_change",
    task: said["ref"],
    lifecycle: "active",
    ...(stored.answer?.["library"] === undefined ? {} : { library: stored.answer["library"] }),
    follow_ups: [],
    ...(marked
      ? {}
      : { warnings: ["This run's time was done or skipped already: nothing was marked."] }),
    as_of: stored.as_of,
    ...replayed(stored),
  };
}

/** The routine a write's record names, as it is now. */
async function routineNow(view: View, stored: WriteResult) {
  const id = String(stored.answer?.["routine"]);
  const reader = readerOf(view.space);
  const found = await readRoutine(reader, id);
  if (found === undefined) throw noRoutine(id);
  return { reader, ...found };
}

const routineAnswer: Answer = async (view, stored) => {
  if (stored.answer?.["action"] === "to_task") {
    const [task] = await tasksNow(view, [String(stored.answer["routine"])]);
    return {
      action: "to_task",
      result: stored.status === "applied" ? "applied" : "no_change",
      task: task?.["ref"],
      as_of: stored.as_of,
      ...replayed(stored),
    };
  }
  const { reader, row, prefix } = await routineNow(view, stored);
  const applied = stored.status === "applied";
  return {
    action: stored.answer?.["action"],
    result: applied ? "applied" : "no_change",
    routine: await routineView(reader, row, prefix),
    ...(applied && stored.answer?.["files"] === true ? await madeFiles(view, stored) : {}),
    as_of: stored.as_of,
    ...replayed(stored),
  };
};

/** add_tasks's answer for a draft that repeats. */
async function routineAdded(view: View, stored: WriteResult): Promise<Record<string, unknown>> {
  const { reader, row, prefix } = await routineNow(view, stored);
  const said = await routineView(reader, row, prefix);
  const [placed] = await tasksNow(view, [String(said["id"])]);
  return {
    as_of: stored.as_of,
    tasks: [
      {
        result: "created",
        id: said["id"],
        ref: said["ref"],
        title: said["title"],
        ...(placed?.["under"] === undefined ? {} : { under: placed["under"] }),
        lifecycle: "active",
        log_added: false,
        repeats: said["repeat"],
      },
    ],
    warnings: [],
    ...replayed(stored),
  };
}

/** update_task's answer for `repeat`. */
async function repeatUpdated(view: View, stored: WriteResult): Promise<Record<string, unknown>> {
  const { reader, row, prefix } = await routineNow(view, stored);
  const said = await routineView(reader, row, prefix);
  const updated = stored.status === "applied";
  return {
    result: updated ? "updated" : "no_change",
    task: said["ref"],
    fields: updated ? ["repeat"] : [],
    as_of: stored.as_of,
    // A new schedule leaves a paused routine paused: the answer says so, and who resumes it.
    warnings:
      said["state"] === "paused" ? [`${String(said["ref"])} is paused. ${RESUMED_BY_PERSON}`] : [],
    ...replayed(stored),
  };
}

const isRoutineRecord = (stored: WriteResult): boolean =>
  typeof stored.answer?.["routine"] === "string";

// ---------------------------------------------------------------------------------------------
// Answers: what a write did, from what it stored

/**
 * A write's answer, from what the write stored: the writer's result, with the record its handler
 * sent with the request (`submit`'s `answer`). One function per entry builds the first answer and
 * every retry, so what the write did is the same in both. Its `as_of` is the write's own
 * (WriteResult.as_of), in every answer: a caller hands it back as the base of its next write, which
 * is then refused if anything it has not seen changed since. Names and lists come from one read of
 * the space as it is when the answer is made (`now`), and may be newer than that.
 */
type Answer = (view: View, stored: WriteResult) => Promise<Record<string, unknown>>;

/** A read of the space as it is now, for an answer's names and lists: undefined when it fails. */
async function now<T>(
  view: View,
  read: (reader: WorkerConnection) => Promise<T>,
): Promise<T | undefined> {
  try {
    return await read(readerOf(view.space));
  } catch {
    return undefined;
  }
}

/** A draft's operations among a request's own results (ownResults): where each came from. */
interface Draft {
  /** Its input path, such as `tasks.0`. */
  readonly at: string;
  /** Its task.create. */
  readonly first: number;
  /** Its log.add. */
  readonly log?: number;
  /** Its source.add operations, with each source's input path. */
  readonly sources: ReadonlyMap<number, string>;
}

/**
 * The drafts at `prefix` (`tasks` or `follow_ups`), by the input path of each operation that the
 * record keeps (`paths`).
 */
function draftsOf(result: WriteResult, prefix: string): Draft[] {
  const drafts: { at: string; first: number; log?: number; sources: Map<number, string> }[] = [];
  const whole = new RegExp(`^${prefix}\\.[0-9]+$`, "u");
  strings(result.answer?.["paths"]).forEach((path, i) => {
    if (whole.test(path)) drafts.push({ at: path, first: i, sources: new Map() });
    const draft = drafts.at(-1);
    if (draft === undefined) return;
    if (path === `${draft.at}.log`) draft.log = i;
    else if (path.startsWith(`${draft.at}.sources.`)) draft.sources.set(i, path);
  });
  return drafts;
}

/** Every source of the drafts, by its operation, with its input path. */
const sourcesOf = (drafts: readonly Draft[]): Map<number, string> =>
  new Map(drafts.flatMap((d) => [...d.sources]));

/**
 * What became of a draft's log entry: added to a created task or to its one active match,
 * which the writer reports as created, unchanged when that task has it already, and left out
 * (existing) when several match or the match is finished. Left out, the answer must say so: this
 * request added it nowhere, and the caller may hold the only copy.
 */
function draftLog(result: WriteResult, draft: Draft): { log_added: boolean; log_left_out?: true } {
  if (draft.log === undefined) return { log_added: false };
  const status = opAt(result, draft.log).status;
  return {
    log_added: status === "created",
    ...(status === "existing" ? { log_left_out: true } : {}),
  };
}

/**
 * Each draft's row: what the writer did with it, and its task's title as it is now. A matched task
 * keeps its own title, and an echo of the draft's would hand a caller a title it never had.
 */
async function draftRows(
  view: View,
  result: WriteResult,
  drafts: readonly Draft[],
): Promise<Record<string, unknown>[]> {
  const outcomes = drafts.map((d) => draftOutcome(result, d.first));
  const ids = outcomes.flatMap((o) => (o.id === undefined ? [] : [o.id]));
  const titles = ids.length === 0 ? undefined : await now(view, (r) => readTitles(r, ids));
  // The projects that share the folder of a draft that joined none of them: their names now.
  const shared = (result.answer?.["shared"] ?? {}) as Record<string, string[] | undefined>;
  const groups = Object.keys(shared).length === 0 ? undefined : await now(view, readGroups);
  return drafts.map((d, k) => {
    const outcome = outcomes[k] ?? draftOutcome(result, d.first);
    const read = titles?.get(outcome.id ?? "");
    const folderOf = (shared[String(k)] ?? []).flatMap((id) => {
      const { name } = nameNow(groups, id);
      return name === undefined ? [] : [name];
    });
    return {
      ...outcome,
      ...(read === undefined ? {} : { title: read.title }),
      ...(read?.under === undefined ? {} : { under: read.under }),
      ...(folderOf.length === 0 ? {} : { folder_of: folderOf }),
      ...draftLog(result, d),
      ...heldOf(result, d.sources, d.at),
    };
  });
}

/**
 * The warnings of a request with drafts: the groups its names made, its sources', and what the
 * writer and the service's look before it found, without those of a draft that matched a task,
 * which took no folder and made no task. Each of those starts with the draft's path.
 */
function draftWarnings(
  stored: WriteResult,
  result: WriteResult,
  drafts: readonly Draft[],
  rows: readonly Record<string, unknown>[],
  groupsAt: number,
): string[] {
  const matched = drafts.filter((_, k) => rows[k]?.["result"] === "exists").map((d) => d.at);
  return [
    ...madeOf(stored, groupsAt),
    ...sourceWarnings(result, sourcesOf(drafts)),
    ...result.warnings.filter(
      (w) => !matched.some((at) => w.startsWith(`${at}:`) || w.startsWith(`${at}.`)),
    ),
  ];
}

const addAnswer: Answer = async (view, stored) => {
  if (isRoutineRecord(stored)) return routineAdded(view, stored);
  if (Array.isArray(stored.answer?.["subtasks"])) return subtasksAdded(view, stored);
  const result = ownResults(stored);
  const drafts = draftsOf(result, "tasks");
  const rows = await draftRows(view, result, drafts);
  return {
    as_of: result.as_of,
    tasks: rows,
    warnings: draftWarnings(stored, result, drafts, rows, 0),
    ...replayed(stored),
  };
};

/**
 * The fields of `named`, in their order, that the request's operations changed: a task field by
 * the writer's result for it (OpResult.fields), `folder` and `sources` by an operation of theirs
 * that changed something.
 */
function changedOf(result: WriteResult, paths: readonly string[], named: readonly string[]) {
  const changed = new Set<string>();
  for (const op of result.results) {
    if (op.status === "unchanged" || op.status === "existing") continue;
    const path = paths[op.i] ?? "";
    for (const field of op.fields ?? []) changed.add(field === "reviewed_at" ? "reviewed" : field);
    if (/^(?:add_sources|remove_sources|put_back_sources)/u.test(path)) changed.add("sources");
    if (path === "set.folder" || path === "clear") changed.add("folder");
    if (path === "set.under") changed.add("under");
  }
  return named.filter((field) => changed.has(field));
}

const updateAnswer: Answer = async (view, stored) => {
  if (isRoutineRecord(stored)) return repeatUpdated(view, stored);
  if (typeof stored.answer?.["under"] === "string") return subtaskMoved(view, stored);
  const result = ownResults(stored);
  const updated = result.status === "applied";
  const record = stored.answer ?? {};
  const paths = strings(record["paths"]);
  const fields = updated ? changedOf(result, paths, strings(record["fields"])) : [];
  const appended = result.results.some(
    (op) => paths[op.i] === "description" && op.status === "updated",
  );
  const names = namesProjects(result) ? await now(view, readGroups) : undefined;
  const sources = new Map(
    paths.flatMap((path, i) => (path.startsWith("add_sources.") ? [[i, path] as const] : [])),
  );
  return {
    result: updated ? "updated" : "no_change",
    task: refOf(opAt(result, 0)),
    fields,
    ...(updated && fields.includes("description")
      ? { description: appended ? ("appended" as const) : ("replaced" as const) }
      : {}),
    ...(updated && record["files"] === true ? await madeFiles(view, stored) : {}),
    as_of: result.as_of,
    ...movedOf(result, names === undefined ? undefined : projectNames(names)),
    warnings: [...sourceWarnings(result, sources), ...result.warnings],
    ...replayed(stored),
  };
};

/** What `on` named, when a write named it: the answer names it so, and never a task. */
const heldOn = (stored: WriteResult): string | undefined =>
  typeof stored.answer?.["on"] === "string" ? stored.answer["on"] : undefined;

/** The note a write on `on` made: the one its commit created on what it is on. */
async function madeEntry(view: View, stored: WriteResult): Promise<string> {
  const owner = String(stored.answer?.["owner"]);
  const row = await now(view, async (reader) => {
    const [made] = await reader.transaction("deferred", [
      {
        sql: "SELECT ordinal, kind FROM notes WHERE owner_id = $owner AND created_seq = $seq",
        mode: "get",
        params: { owner, seq: stored.seq },
      },
    ]);
    return (made as Row | null) ?? undefined;
  });
  if (row === undefined) {
    throw new AppError({ code: "internal", message: "The entry written is not found." });
  }
  return formatEntryRef(row["kind"] === "note" ? "note" : "log", Number(row["ordinal"]));
}

/** The files a write attached, in its order. */
async function madeFiles(view: View, stored: WriteResult): Promise<{ files?: string[] }> {
  const rows = await now(view, (reader) =>
    reader.all("SELECT id FROM attachments WHERE created_seq = $seq ORDER BY rowid", {
      seq: stored.seq,
    }),
  );
  return rows === undefined || rows.length === 0
    ? {}
    : { files: rows.map((row) => String(row["id"])) };
}

/** Project `id`'s name and path, which an answer gives beside its ID. */
async function onProject(view: View, id: string): Promise<{ title?: string; path?: string }> {
  return (await now(view, (reader) => projectNamed(reader, id))) ?? {};
}

const entryAnswer: Answer = async (view, stored) => {
  const on = heldOn(stored);
  const done = on === undefined ? opAt(stored, 0) : undefined;
  return {
    result: "logged",
    ...(done === undefined ? { on } : { task: refOf(done) }),
    ...(on !== undefined && isId(on, "p") ? pathOf(await onProject(view, on)) : {}),
    entry: done === undefined ? await madeEntry(view, stored) : done.entry,
    ...(stored.answer?.["files"] === true ? await madeFiles(view, stored) : {}),
    kind: stored.answer?.["kind"],
    as_of: stored.as_of,
    ...replayed(stored),
  };
};

const noteAnswer: Answer = (_view, stored) => {
  const on = heldOn(stored);
  const done = on === undefined ? opAt(stored, 0) : undefined;
  const changed = done === undefined ? stored.status === "applied" : done.status === "updated";
  const removed = stored.answer?.["action"] === "remove";
  return Promise.resolve({
    result: !changed ? "no_change" : removed ? "removed" : "put_back",
    ...(done === undefined ? { on } : { task: refOf(done) }),
    note: done === undefined ? stored.answer?.["ref"] : done.entry,
    as_of: stored.as_of,
    ...replayed(stored),
  });
};

const editAnswer: Answer = (_view, stored) => {
  const on = heldOn(stored);
  const done = on === undefined ? opAt(stored, 0) : undefined;
  const changed = done === undefined ? stored.status === "applied" : done.status === "updated";
  return Promise.resolve({
    result: changed ? "edited" : "no_change",
    ...(done === undefined ? { on } : { task: refOf(done) }),
    entry: done === undefined ? stored.answer?.["ref"] : done.entry,
    as_of: stored.as_of,
    ...replayed(stored),
  });
};

const finishAnswer: Answer = async (view, stored) => {
  if (isRoutineRecord(stored)) return timeDone(view, stored);
  const result = ownResults(stored);
  const drafts = draftsOf(result, "follow_ups");
  // The task's own operations come first: its finish, and its wrap-up when the call gave one.
  const own = drafts[0]?.first ?? result.results.length;
  const done = opAt(result, 0);
  const changed = result.results.slice(0, own).some((op) => op.status !== "unchanged");
  const rows = await draftRows(view, result, drafts);
  const warnings = draftWarnings(stored, result, drafts, rows, own);
  return {
    result: changed ? "completed" : "no_change",
    task: refOf(done),
    lifecycle: done.lifecycle,
    ...(done.wrap_state === undefined ? {} : { wrap_state: done.wrap_state }),
    ...(stored.answer?.["library"] === undefined ? {} : { library: stored.answer["library"] }),
    // A follow-up upserts by its source keys as task.add's drafts do.
    follow_ups: rows.map((row) => ({
      result: row["result"],
      ...(row["ref"] === undefined ? {} : { ref: row["ref"] }),
      ...(row["title"] === undefined ? {} : { title: row["title"] }),
      ...(row["under"] === undefined ? {} : { under: row["under"] }),
      ...(row["folder_of"] === undefined ? {} : { folder_of: row["folder_of"] }),
      ...(row["result"] === "exists" ? { lifecycle: row["lifecycle"] } : {}),
      ...(row["ambiguous"] === undefined ? {} : { ambiguous: row["ambiguous"] }),
      log_added: row["log_added"],
      ...(row["log_left_out"] === undefined ? {} : { log_left_out: row["log_left_out"] }),
      ...(row["held"] === undefined ? {} : { held: row["held"] }),
    })),
    ...(warnings.length === 0 ? {} : { warnings }),
    as_of: result.as_of,
    ...replayed(stored),
  };
};

const reopenAnswer: Answer = (_view, stored) => {
  const done = opAt(stored, 0);
  return Promise.resolve({
    result: stored.status === "applied" ? "reopened" : "no_change",
    task: refOf(done),
    lifecycle: done.lifecycle,
    status: done.status_key,
    as_of: stored.as_of,
    ...replayed(stored),
  });
};

const deleteAnswer: Answer = (_view, stored) => {
  // A task named twice (its reference and its ID) is one task: the operation that moved it says
  // so, and the one that then found it moved says nothing.
  const moved = stored.results.filter((r) => r.status === "updated");
  const movedIds = new Set(moved.map((r) => r.id));
  const skipped = stored.results.filter((r) => r.status === "unchanged" && !movedIds.has(r.id));
  // A task of the change restored and moved to the Trash again since is there, with that later
  // change: not back already.
  const later = skipped.filter((r) => r.later === true);
  const already = skipped.filter((r) => r.later !== true);
  const refs = (list: readonly OpResult[]) => [...new Set(list.map(refOf))];
  // Where each restored task is back, by the names its commit found: the answer has no part read
  // later, so its as_of, the write's, dates them.
  const restored = moved.flatMap((op) =>
    op.back === undefined
      ? []
      : [
          {
            id: op.id,
            ref: refOf(op),
            ...op.back,
            ...(op.regrouped === undefined ? {} : { regrouped: op.regrouped }),
            ...(op.held_links === undefined ? {} : { held: op.held_links }),
          },
        ],
  );
  // The subtasks the answer does not name already: a restore by its change names each task it
  // brought back, its subtasks among them.
  let tasks = 0;
  const along = { subtasks: 0, pages: 0 };
  for (const op of moved) {
    tasks += op.along === undefined ? 0 : op.along.steps + 1;
    along.pages += op.along?.pages ?? 0;
  }
  along.subtasks = Math.max(0, tasks - refs(moved).length);
  return Promise.resolve({
    // Only a restore that brought a task back says where it is back.
    result: moved.length === 0 ? "no_change" : restored.length > 0 ? "restored" : "moved",
    moved: refs(moved),
    ...(already.length === 0 ? {} : { already: refs(already) }),
    ...(later.length === 0 ? {} : { later: refs(later) }),
    ...(restored.length === 0 ? {} : { restored }),
    ...(along.subtasks + along.pages === 0 ? {} : { along }),
    ...(stored.commit === undefined ? {} : { commit: stored.commit }),
    as_of: stored.as_of,
    ...replayed(stored),
  });
};

/**
 * An undo's or a redo's answer: the change it moved and the tasks its commit changed (the
 * writer's result), or, when someone's newer work kept the change, who that was.
 */
const historyAnswer: Answer = async (view, stored) => {
  const undo = view.entry.name === "history.undo";
  const kept = stored.kept === true;
  const done = opAt(stored, 0);
  // A script of the same person (`cli-script` on this machine) writes as `script`, whose
  // changes are on no undo stack. When one changed the space after the change undone, the answer
  // names it, so the person knows this undo did not take it back. That is history between the two
  // changes: it is read here, never stored, and does not date the answer.
  const scripted =
    !undo || kept
      ? undefined
      : await now(view, (reader) =>
          readScriptChange(reader, {
            scope: principalOf("cli-script", view.host.machine.id).scope,
            undone: done.id,
            seq: stored.seq,
          }),
        );
  const change = kept ? undefined : await now(view, (reader) => readCommitChange(reader, done.id));
  return {
    result: kept ? "kept" : undo ? "undone" : "redone",
    commit: done.id,
    ...(change === undefined ? {} : { change }),
    tasks: done.tasks,
    task_count: done.task_count,
    ...(done.lifecycles === undefined ? {} : { lifecycles: done.lifecycles }),
    ...(stored.why === undefined ? {} : { why: stored.why }),
    ...(stored.newer === undefined ? {} : newerWorkJson(stored.newer)),
    as_of: stored.as_of,
    ...replayed(stored),
    ...(scripted === undefined ? {} : { script_change: scripted }),
  };
};

/** A record's text field, or empty. */
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** What one read of the groups holds; a tree space lists its projects at the top as its areas. */
type GroupRead = { readonly areas: readonly Row[]; readonly projects: readonly Row[] };

/** The projects' names by ID, from a read of the groups, a tree's at the top included. */
const projectNames = (read: GroupRead): Names =>
  new Map([...read.projects, ...read.areas].map((p) => [String(p["id"]), String(p["title"])]));

/** A project's name now, from one read of the groups. */
function nameNow(read: GroupRead | undefined, id: string): { name?: string } {
  const name = read === undefined ? undefined : projectNames(read).get(id);
  return name === undefined ? {} : { name };
}

/** A project's path now, as a call names it, and its name, from one read of the groups. */
function pathNow(read: GroupRead | undefined, id: string): { path?: string; name?: string } {
  if (read === undefined) return {};
  const tree = [...read.areas, ...read.projects].map((row) => ({
    id: String(row["id"]),
    parent: typeof row["area_id"] === "string" ? row["area_id"] : "",
    title: String(row["title"]),
  }));
  const project = tree.find((p) => p.id === id);
  return project === undefined ? {} : { path: projectPath(tree, project), name: project.title };
}

/**
 * The other projects with a project's new folder, by ID, for its record: those that had it, and
 * those whose folder the write moves along to it.
 */
function alsoOf(
  also: readonly ProjectFolderRow[],
  move: Move = NO_MOVE,
  folder?: string,
): { also?: string[] } {
  const carried = move.moved.filter((f) => f.kind === "project" && f.to === folder);
  const ids = [...new Set([...also.map((p) => p.project), ...carried.map((f) => f.owner)])];
  return ids.length === 0 ? {} : { also: ids };
}

/** A record's `also` as an answer names it: each project by ID and its name now. */
function alsoNow(
  record: Record<string, unknown>,
  read: GroupRead | undefined,
): { also?: { id: string; name: string }[] } {
  const ids = record["also"];
  if (!Array.isArray(ids)) return {};
  const also = ids.flatMap((id) => {
    const { name } = nameNow(read, String(id));
    return name === undefined ? [] : [{ id: String(id), name }];
  });
  return also.length === 0 ? {} : { also };
}

/** What organize's write did, from its record (`treeGroupWrite`), with the list read now. */
const groupAnswer: Answer = async (view, stored) => {
  const record = stored.answer ?? {};
  const action = textOf(record["action"]);
  const changed = stored.status === "applied";
  const written = record["group"] as { id: string };
  return treeGroupAnswer(
    view,
    {
      action,
      as_of: stored.as_of,
      result: changed ? textOf(record["done"]) : "no_change",
      id: written.id,
      archived: record["archived"] === true,
      ...replayed(stored),
    },
    stored,
  );
};

/**
 * What folder.manage's write did, from its record: the action, the owner by kind and ID, the
 * folder it set and the other projects with that folder here (`also`), or the project of that
 * name that has it already (`exists`). Projects' names and areas are read now.
 */
const folderAnswer: Answer = async (view, stored) => {
  const record = stored.answer ?? {};
  const action = textOf(record["action"]);
  const changed = stored.status === "applied";
  const read = await now(view, readGroups);
  const dated = { as_of: stored.as_of };
  const holder = record["exists"] as { id: string; folder: string } | undefined;
  if (holder !== undefined) {
    return {
      action,
      result: "exists",
      owner: { kind: "project", id: holder.id, ...pathNow(read, holder.id) },
      folder: holder.folder,
      ...dated,
      ...replayed(stored),
    };
  }
  const folder = record["folder"];
  if (action === "add_project") {
    // The project made: a level made above it with the same write is not it.
    const project = textOf(record["project"]);
    return {
      action,
      result: changed ? "created" : "no_change",
      owner: { kind: "project", id: project, ...pathNow(read, project) },
      ...(typeof folder === "string" ? { folder } : {}),
      ...alsoNow(record, read),
      ...dated,
      ...replayed(stored),
    };
  }
  const done = stored.results[0];
  const { kind, id: named } = record["owner"] as { kind: "project" | "task"; id: string };
  // The record names a task as the call gave it; its ID is in the writer's result.
  const id = kind === "task" ? (done?.task ?? "") : named;
  return {
    action,
    result: changed ? (action === "set" ? "set" : "cleared") : "no_change",
    owner: {
      kind,
      id,
      ...(kind === "project" ? pathNow(read, id) : {}),
      ...(done?.ref === undefined ? {} : { ref: done.ref }),
    },
    ...(action === "set" && typeof folder === "string" ? { folder } : {}),
    ...alsoNow(record, read),
    ...movedOf(stored, read === undefined ? undefined : projectNames(read)),
    ...dated,
    ...replayed(stored),
  };
};

/**
 * What a preference set did, from its record: each key from the value it had to the one it set,
 * where the writer changed it. The keys as they are now are read when the answer is made.
 */
const prefsAnswer: Answer = async (view, stored) => {
  const sets = (stored.answer?.["changed"] ?? []) as { key: string }[];
  const keys = new Set(sets.map((s) => s.key));
  const read = await now(view, readSpacePreferences);
  const held = keys.has(EFFORT_SCALE_KEY) ? await now(view, readEffortHeld) : undefined;
  const asked = TOOL_PREFERENCES.filter((p) => keys.has(p.key));
  return {
    action: "set",
    as_of: stored.as_of,
    ...(read === undefined
      ? {}
      : {
          prefs: asked.map((p) => prefRow(p, "get", read.reads.get(p.key), view.principal, held)),
        }),
    result: stored.status === "applied" ? "updated" : "no_change",
    changed: sets.filter((_, k) => stored.results[k]?.status !== "unchanged"),
    ...levelsOf(stored.results[0]),
    ...replayed(stored),
  };
};

/** What a change of the effort levels says the writer did: from its receipt. */
const levelsOf = (done: OpResult | undefined) => ({
  ...(done?.moved === undefined ? {} : { moved: done.moved }),
  ...(done?.off_list === undefined ? {} : { off_list: done.off_list }),
});

/** What each write_page action did, as its answer says it. */
const PAGE_DONE: Readonly<Record<string, string>> = {
  create: "created",
  edit: "edited",
  append: "appended",
  set: "set",
  move: "moved",
  trash: "trashed",
  restore: "restored",
  link: "linked",
  unlink: "unlinked",
};

/** How the tree's commands name the node a page owner is. */
/** What holds a page, as the tree's page commands take it: a task by its key, else a node. */
const holderInput = (owner: PageOwner): { task: string } | { on: string } =>
  owner.kind === "task" ? { task: owner.task } : { on: nodeKeyOf(owner) };

function nodeKeyOf(owner: PageOwner): string {
  switch (owner.kind) {
    case "space":
      return "space";
    case "area":
      return owner.area;
    case "project":
      return owner.project;
    case "task":
      return owner.task;
  }
}

/**
 * A `write_page` call that writes a source or a link, as the tree's own command: a link or an
 * unlink, a create with `source`, a move of a source, its removal and its way back. Undefined for
 * a page's write.
 */
async function knownWrite(
  call: Call,
  reader: WorkerConnection,
  space: SpaceFacts,
  action: string,
): Promise<TreeCommand | undefined> {
  const { input } = call;
  const given = (key: string): string | undefined =>
    typeof input[key] === "string" ? input[key] : undefined;
  if (action === "create" && isRecord(input["source"])) {
    const page = ["title", "brief", "body"].find((key) => input[key] !== undefined);
    if (page !== undefined) {
      throw invalid(
        page,
        "A create with source makes a source, and a page's text does not go with it",
        "Send the source alone, or leave source out to make a page.",
      );
    }
    const on = await holderFor(call, reader, space, given("on"), "on");
    return {
      command: "source.add",
      input: { on: nodeKeyOf(on), source: sourceFields(input["source"], "source") },
    };
  }
  if (action === "link" || action === "unlink") {
    const on = await holderFor(call, reader, space, given("on"), "on");
    if (on.kind === "task") {
      throw invalid(
        "on",
        "A link is on a project or the space",
        'Name the project, or "space": a task reads the links of the levels above it.',
      );
    }
    const target = given("target");
    if (target === undefined) {
      throw invalid("target", `${action} takes target: a page or a source, such as M-180.`);
    }
    const command = action === "link" ? "link.add" : "link.remove";
    return { command, input: { on: nodeKeyOf(on), target } };
  }
  const target = given("target");
  const trash = action === "trash" || action === "restore";
  if ((action !== "move" && !trash) || target === undefined) return undefined;
  const source = await sourceNamed(reader, space.refPrefix, target);
  if (source === undefined) return undefined;
  // A person removes a source and puts it back; an agent takes it off where it is held.
  if (trash && call.principal.audience === "user") {
    if (action === "restore") return { command: "source.put_back", input: { source } };
    // Removed from where the person saw it, and only while it still lies there.
    const seen = given("on");
    if (seen === undefined) {
      throw invalid("on", 'A source is removed from where it lies: name its project, or "space".');
    }
    const on = nodeKeyOf(await holderFor(call, reader, space, seen, "on"));
    return { command: "source.remove", input: { source, on } };
  }
  if (trash) {
    throw invalid(
      "target",
      "A source does not go to the Trash",
      forFace(
        faceOf(call),
        "Take it off a task with update_task remove_sources, a link with write_page unlink, or move it with write_page move.",
        (s) =>
          `Take it off its task with ${act(s, "", ["set", "<task>", "--remove-source", source])}, a link with ${act(s, "", ["page", "unlink", target, "--on", "<project>", "--why", "<why>"])}, or move it with ${act(s, "", ["page", "move", target, "--to", "<project>", "--why", "<why>"])}.`,
      ),
    );
  }
  const to = given("to");
  if (to === undefined) throw invalid("to", "move takes to.");
  const on = nodeKeyOf(await holderFor(call, reader, space, to, "to"));
  return { command: "source.move", input: { source, on } };
}

/** The answer of a source's or a link's write: what it names, and where that lives now. */
async function knownAnswer(
  view: View,
  stored: WriteResult,
  done: OpResult,
  action: string,
): Promise<Record<string, unknown>> {
  const facts = await now(view, async (reader) =>
    knownTarget(reader, (await readSpace(reader)).refPrefix, done.id),
  );
  const result =
    stored.status === "unchanged"
      ? "no_change"
      : action === "create" && done.status === "existing"
        ? "linked"
        : (PAGE_DONE[action] ?? "set");
  return {
    result,
    target: facts?.ref ?? done.id,
    ...(facts === undefined ? {} : { on: facts.on, ...pathOf(facts) }),
    as_of: stored.as_of,
    ...replayed(stored),
  };
}

/** What a page and its holder now hold beyond the library's budget: none for a node's texts. */
async function overBudget(reader: WorkerConnection, page: string): Promise<("page" | "holder")[]> {
  const [row] = await reader.transaction("deferred", [
    {
      sql:
        "SELECT length(CAST(p.body AS BLOB)) AS bytes, p.deleted_at IS NULL AS live, " +
        "(SELECT count(*) FROM main.pages o WHERE o.owner_id = p.owner_id AND o.deleted_at IS NULL) " +
        "AS pages FROM main.pages p WHERE p.id = $id",
      mode: "get",
      params: { id: page },
    },
  ]);
  const held = row as Row | null;
  if (held === null) return [];
  return [
    ...(held["live"] === 1 && Number(held["bytes"]) > LIBRARY_BUDGET.pageBytes
      ? (["page"] as const)
      : []),
    ...(Number(held["pages"]) > LIBRARY_BUDGET.nodePages ? (["holder"] as const) : []),
  ];
}

/**
 * write_page's answer: what the write did, the page's reference or the node's ID, and where the
 * page is now by name. An edit that wrote nothing says how often its old words stand, with the
 * page's start and, when the page is longer, the cursor to read the rest.
 */
const pageAnswer: Answer = async (view, stored) => {
  const done = opAt(stored, 0);
  const named = stored.answer?.["action"];
  const action = typeof named === "string" ? named : "";
  if (isId(done.id, "s") || isId(done.id, "lk")) return knownAnswer(view, stored, done, action);
  const unapplied = done.found !== undefined;
  const result = unapplied
    ? done.found === 0
      ? "stale"
      : "ambiguous"
    : done.status === "unchanged"
      ? "no_change"
      : (PAGE_DONE[action] ?? "set");
  const holder =
    done.owner === undefined
      ? undefined
      : await now(view, (reader) => holderNow(reader, done.owner as { kind: string; id: string }));
  const target = done.ref ?? done.id;
  // A project's own text names the project it set.
  const own = holder === undefined && isId(target, "p") ? await onProject(view, target) : {};
  const excerpt = done.excerpt ?? "";
  const over =
    unapplied || view.principal.audience !== "agent"
      ? undefined
      : await now(view, (reader) => overBudget(reader, done.id));
  return {
    result,
    target,
    ...(holder === undefined
      ? own.title === undefined
        ? {}
        : { on: own.title, ...pathOf(own) }
      : {
          on: holder.title,
          ...pathOf(holder),
          holder: { kind: holder.kind, ref: holder.read },
        }),
    ...(unapplied ? { found: done.found, excerpt } : {}),
    ...(unapplied && excerpt.endsWith(" chars)") ? { cursor: "b0" } : {}),
    ...(over === undefined || over.length === 0 ? {} : { over }),
    ...(!unapplied && stored.answer?.["files"] === true ? await madeFiles(view, stored) : {}),
    as_of: stored.as_of,
    ...replayed(stored),
  };
};

const instructAnswer: Answer = (_view, stored) => {
  const done = opAt(stored, 0);
  return Promise.resolve({
    result: done.status === "unchanged" ? "no_change" : "set",
    target: done.id,
    as_of: stored.as_of,
    ...replayed(stored),
  });
};

const ANSWERS: Readonly<Record<string, Answer>> = {
  "page.write": pageAnswer,
  "node.instruct": instructAnswer,
  "task.add": addAnswer,
  "task.update": updateAnswer,
  "entry.add": entryAnswer,
  "note.remove": noteAnswer,
  "entry.edit": editAnswer,
  "task.finish": finishAnswer,
  "task.reopen": reopenAnswer,
  "task.delete": deleteAnswer,
  "history.undo": historyAnswer,
  "history.redo": historyAnswer,
  "group.manage": groupAnswer,
  "folder.manage": folderAnswer,
  "prefs.manage": prefsAnswer,
  "routine.manage": routineAnswer,
};

/**
 * A write's answer: the entry's own (ANSWERS), from what the write stored, for its first answer,
 * a retry, or a call that failed after its commit; with `step` when storage made its commit the
 * caller's newest step on Undo, which the page then offers to take back.
 */
async function answerOf(view: View, stored: WriteResult): Promise<Record<string, unknown>> {
  const answer = ANSWERS[view.entry.name];
  if (answer === undefined) throw opUnknown();
  const said = await answer(view, stored);
  return stored.step === true && stored.commit !== undefined
    ? { ...said, step: stored.commit }
    : said;
}

/**
 * How a routine or a project has a query's term: words and phrases and `project:`, and for a routine its
 * time and the two exclusions Today's links carry. A term only a task has gives none: the query is
 * then a search for tasks alone. An exclusion only narrows what other terms find.
 */
function heldBy(kind: Presented, term: Term): "finds" | "narrows" | undefined {
  const by = term.negated ? "narrows" : "finds";
  if (term.type === "text" || term.key === "project") return by;
  if (kind === "project") return undefined;
  const value = term.value.toLowerCase();
  if (term.key === "due" || (term.key === "is" && value === "overdue")) return by;
  return term.key === "is" && term.negated && (value === "completed" || value === "archived")
    ? "narrows"
    : undefined;
}

/** Whether a query searches `kind` too: it has every term, and one of them finds. */
const searches = (kind: Presented, terms: readonly Term[]): boolean => {
  const held = terms.map((term) => heldBy(kind, term));
  return held.includes("finds") && !held.includes(undefined);
};

/**
 * What a first page names beside its tasks on a tree, found by the search's own plan: every routine
 * and every project the query matches, a hit in a project's own thread naming its notes. Neither
 * is a task row, so each is listed beside them.
 */
async function foundBeside(
  call: Call,
  input: SearchInput,
  plan: SearchPlan,
): Promise<Record<string, unknown>> {
  if (plan.kind !== "tasks") return {};
  const scope = input.scope ?? "active";
  if (scope !== "active" && scope !== "all") return {};
  const terms = termsOf(parseQuery(input.q ?? ""));
  const kinds = (["routine", "project"] as const).filter((kind) => searches(kind, terms));
  if (kinds.length === 0) return {};
  const reader = readerOf(call.space);
  const found = await reader.transaction(
    "deferred",
    kinds.map((kind) => ({ sql: presented(plan.sql, kind), params: plan.params, mode: "all" })),
  );
  const rowsOf = (kind: Presented) =>
    ((found[kinds.indexOf(kind)] as Row[] | undefined) ?? []).slice(0, SEARCH_IDS);
  const routines = await routinesListed(
    reader,
    rowsOf("routine").map((row) => String(row["id"])),
  );
  const hits = rowsOf("project");
  const projects = hits.length === 0 ? [] : await projectsListed(reader, hits);
  return {
    ...(routines.length === 0 ? {} : { routines }),
    ...(projects.length === 0 ? {} : { projects }),
  };
}

/**
 * A search's first answer, and when it found nothing (no row, source, project or routine) the
 * words the space holds close to those written.
 */
async function withClose(
  reader: WorkerConnection,
  query: Query,
  answer: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const found = ["rows", "sources", "projects", "routines"].some(
    (key) => ((answer[key] as unknown[] | undefined)?.length ?? 0) > 0,
  );
  if (found) return { ...answer };
  const close = await closeWords((queries) => reader.transaction("deferred", queries), query);
  return close.length === 0 ? { ...answer } : { ...answer, close };
}

/** Each project's path from the top, by titles: the space's own title left out. */
const PROJECT_PATHS =
  "WITH RECURSIVE up(start, id, depth) AS (SELECT value, value, 0 FROM json_each($ids) " +
  "UNION ALL SELECT up.start, n.parent_id, up.depth + 1 FROM up JOIN nodes n ON n.id = up.id " +
  "WHERE n.parent_id IS NOT NULL) SELECT up.start AS id, " +
  "(SELECT title FROM nodes WHERE id = up.start) AS title, " +
  "group_concat(n.title, '/' ORDER BY up.depth DESC) AS path FROM up " +
  "JOIN nodes n ON n.id = up.id AND n.kind = 'project' GROUP BY up.start";

/** Projects a search hit, in its order: each with its name, path, and whether the hit is in its notes. */
async function projectsListed(
  reader: WorkerConnection,
  hits: readonly Row[],
): Promise<Record<string, unknown>[]> {
  const [nodes, notes] = await reader.transaction("deferred", [
    {
      sql: PROJECT_PATHS,
      params: { ids: JSON.stringify(hits.map((hit) => hit["id"])) },
      mode: "all",
    },
    {
      sql: "SELECT id, owner_id FROM notes WHERE id IN (SELECT value FROM json_each($ids))",
      params: { ids: JSON.stringify(hits.map((hit) => hit["entity"])) },
      mode: "all",
    },
  ]);
  const named = new Map((nodes as Row[]).map((row) => [String(row["id"]), row]));
  const owners = new Map((notes as Row[]).map((row) => [String(row["id"]), row["owner_id"]]));
  return hits.flatMap((hit) => {
    const id = String(hit["id"]);
    const node = named.get(id);
    if (node === undefined) return [];
    const inNotes = owners.get(String(hit["entity"])) === id;
    const title = String(node["title"]);
    return [{ id, title, path: String(node["path"]), ...(inNotes ? { notes: true } : {}) }];
  });
}

/** A reference that names no page: a task's points to the task's own read. */
async function notAPage(
  reader: WorkerConnection,
  prefix: string,
  given: string,
  call: Call,
): Promise<AppError> {
  const ref = parseTaskRef(given);
  const task =
    ref === undefined || ref.prefix !== prefix
      ? undefined
      : await reader.get("SELECT id FROM main.tasks WHERE ref = $ref", { ref: ref.ref });
  if (ref === undefined || task === undefined) return noPage("target");
  const shown = `${prefix}-${String(ref.ref)}`;
  return new AppError({
    code: "not_found",
    message: `${shown} is a task, not a page.`,
    hint: forFace(
      faceOf(call),
      `Read it with ${String(way("mcp", "task.get", ""))}.`,
      (face) => `Run ${String(way(face, "task.get", shown))}.`,
    ),
    data: { field: "target" },
  });
}

const HANDLERS: Readonly<Record<string, Handler>> = {
  "page.read": async (call) => {
    const { input } = call;
    const reader = readerOf(call.space);
    const space = await readSpace(reader);
    const target = await targetIn(call, String(input["target"]), space.refPrefix, "target");
    const cursor = typeof input["cursor"] === "string" ? input["cursor"] : undefined;
    if ("node" in target) {
      if (cursor !== undefined && PART_CURSOR.test(cursor)) {
        const part = await nodePartView(reader, target.node, cursor);
        return part["note"] === undefined
          ? withPlaced(reader, part, String(part["text"]), "files")
          : part;
      }
      const node = await nodeView(reader, target.node, cursor);
      return withPlaced(reader, node, String(node["description"]), "description_files");
    }
    const section = typeof input["section"] === "string" ? input["section"] : undefined;
    // The comments come with the page's first part, and read on by a cursor of their own (`c`),
    // in the same snapshot as the page and its as_of.
    const from = cursor?.startsWith("c") === true ? Number(cursor.slice(1)) || 0 : undefined;
    const alone = from === undefined && (cursor !== undefined || section !== undefined);
    const ask = { which: "all", limit: LIST, offset: from ?? 0, data: true } as const;
    const {
      space: read,
      row,
      comments,
    } = await readPageRow(reader, target.page, alone ? undefined : ask);
    // A page in the Trash is read only by its history and Restore. A source shares the pages'
    // references, so a reference that names no page may name one.
    if (row?.["shown"] !== 1 || row["deleted_at"] !== null) {
      const source = await readSource(reader, read.refPrefix, target.page);
      if (source === undefined) throw await notAPage(reader, read.refPrefix, target.page, call);
      return {
        view: "source",
        as_of: read.asOf,
        id: String(source["id"]),
        ref: formatTaskRef(read.refPrefix, Number(source["ref"])),
        kind: String(source["kind"]),
        title: String(source["title"]),
        ...sourceFacts(source),
        ...(typeof source["who"] === "string" && source["who"] !== ""
          ? { who: source["who"] }
          : {}),
        ...(typeof source["at"] === "number" ? { at: new Date(source["at"]).toISOString() } : {}),
        owner: sourceOwner(read, source),
      };
    }
    const owner = await ownerOf(reader, read, row);
    const shown = pageView(read, row, owner, section, from === undefined ? cursor : undefined);
    const view =
      from === undefined && typeof shown["body"] === "string"
        ? await withPlaced(reader, shown, shown["body"], "files")
        : shown;
    if (alone) return view;
    const said = comments ?? { notes: [], total: 0 };
    const older = said.total - (from ?? 0) - said.notes.length;
    // A read of the comments alone carries none of the body.
    const head = { ...view };
    if (from !== undefined) {
      delete head["body"];
      delete head["slice"];
      delete head["cursor"];
    }
    return {
      ...head,
      ...(said.notes.length === 0 ? {} : { comments: said.notes }),
      ...(older > 0 ? { comments_more: older } : {}),
      ...(from === undefined || from === 0 ? {} : { comments_from: from }),
    };
  },

  "page.write": async (call) => {
    const { input } = call;
    const action = String(input["action"]);
    // Files go with a set's text: any other action refuses them.
    if (input["uploads"] !== undefined && action !== "set") {
      throw invalid("uploads", "Files go with the body or the description that names them");
    }
    const reader = readerOf(call.space);
    const space = await readSpace(reader);
    const text = (key: string): string | undefined =>
      typeof input[key] === "string" ? input[key] : undefined;
    const needs = (key: string): string => {
      const value = text(key);
      if (value === undefined) throw invalid(key, `${action} takes ${key}.`);
      return value;
    };
    // What the refusals name to read again: the target as given, or what it resolved to where a
    // shell would need its name quoted.
    let read: string | undefined;
    const target = async (): Promise<Target> => {
      const given = needs("target");
      const found = await targetIn(call, given, space.refPrefix, "target");
      read = PLAIN_WORD.test(given)
        ? given
        : "page" in found
          ? found.page
          : found.node.kind === "space"
            ? "space"
            : found.node.id;
      return found;
    };
    const page = async (): Promise<string> => {
      const found = await target();
      if (!("page" in found)) throw invalid("target", `${action} takes a page, such as M-180.`);
      return found.page;
    };
    const why = text("why");
    const reason = why === undefined ? {} : { reason: why };
    const known = await knownWrite(call, reader, space, action);
    if (known !== undefined) {
      return answerOf(call, await submit(call, known, { answer: { action }, ...reason }));
    }
    let sent: TreeCommand;
    switch (action) {
      case "create": {
        const brief = text("brief") ?? "";
        if (call.principal.audience === "agent" && brief.trim() === "") {
          throw invalid(
            "brief",
            "A page an agent makes has a brief.",
            "One line: what a reader finds in it.",
          );
        }
        const owner = await holderFor(call, reader, space, text("on"), "on");
        sent = {
          command: "page.create",
          input: { ...holderInput(owner), title: needs("title"), brief, body: text("body") ?? "" },
        };
        break;
      }
      case "edit":
        sent = {
          command: "page.edit",
          input: { page: await page(), old: needs("old"), new: needs("new") },
        };
        break;
      case "append":
        sent = { command: "page.append", input: { page: await page(), text: needs("text") } };
        break;
      case "set": {
        const found = await target();
        const from = input["from_seq"];
        const uploads = input["uploads"] === undefined ? {} : { uploads: input["uploads"] };
        if ("page" in found) {
          sent = {
            command: "page.set",
            input: {
              page: found.page,
              ...(text("title") === undefined ? {} : { title: needs("title") }),
              ...(text("brief") === undefined ? {} : { brief: needs("brief") }),
              ...(text("body") === undefined ? {} : { body: needs("body") }),
              ...(typeof from === "number" ? { from_seq: from } : {}),
              ...uploads,
            },
          };
          break;
        }
        const { node } = found;
        const brief = text("brief");
        const description = text("description");
        if (brief !== undefined && description !== undefined && node.kind !== "space") {
          throw invalid(
            "brief",
            "A project's brief is a call of its own.",
            "Set the brief, then the description.",
          );
        }
        // A project's or an area's brief is its own field: the command says so of what it finds.
        sent = {
          command: "node.set",
          input: {
            node: nodeKeyOf(textNode(node)),
            ...(brief === undefined ? {} : { brief }),
            ...(description === undefined ? {} : { description }),
            ...uploads,
          },
        };
        break;
      }
      case "move": {
        const moved = await page();
        const owner = await holderFor(call, reader, space, needs("to"), "to");
        sent = { command: "page.move", input: { page: moved, ...holderInput(owner) } };
        break;
      }
      case "trash":
      case "restore":
        sent = {
          command: action === "trash" ? "page.trash" : "page.restore",
          input: { page: await page() },
        };
        break;
      default:
        throw invalid("action", "Not an action of write_page.");
    }
    const hints =
      read === undefined
        ? {}
        : {
            hints: readAgainHints(
              faceOf(call),
              `${String(way("mcp", "page.read", ""))} target "${read}"`,
              ["read", read],
            ),
          };
    const files = input["uploads"] === undefined ? {} : { files: true };
    return answerOf(
      call,
      await submit(call, sent, { answer: { action, ...files }, ...reason, ...hints }),
    );
  },

  "page.history": async (call) => {
    const { input } = call;
    const reader = readerOf(call.space);
    const space = await readSpace(reader);
    const given = String(input["target"]).trim();
    // A reference names a task or a page, never both; a task's description is a field of its node,
    // read in the Trash too.
    const key = taskKey(given);
    const task =
      key.id !== null || (key.ref !== null && key.prefix === space.refPrefix)
        ? await taskRoot(
            reader,
            key.id === null ? { ref: key.ref ?? 0 } : { id: key.id },
            space.refPrefix,
          )
        : undefined;
    let of: { entity: "pages" | "nodes"; id: string };
    if (task?.id !== undefined) of = { entity: "nodes", id: task.id };
    else {
      const target = await targetIn(call, given, space.refPrefix, "target");
      if ("page" in target) {
        const { row } = await readPageRow(reader, target.page);
        if (row?.["shown"] !== 1) throw noPage("target");
        of = { entity: "pages", id: String(row["id"]) };
      } else of = { entity: "nodes", id: target.node.kind === "space" ? space.id : target.node.id };
    }
    return readHistory(reader, of, {
      seq: typeof input["seq"] === "number" ? input["seq"] : undefined,
      cursor: typeof input["cursor"] === "string" ? input["cursor"] : undefined,
      limit: Number(input["limit"]),
    });
  },

  "tree.list": async (call) => {
    const { input } = call;
    const reader = readerOf(call.space);
    const root = await treeRootOf(call, reader, input["root"]);
    const tree = await readTree(reader, root.id, root.key);
    // A cursor keeps the depth of the read it continues, whatever depth comes with it.
    const cursor =
      typeof input["cursor"] === "string" ? /^r(\d+)d(\d+)$/u.exec(input["cursor"]) : null;
    const depth = cursor
      ? Number(cursor[2])
      : typeof input["depth"] === "number"
        ? input["depth"]
        : TREE_DEPTH;
    const page = treePage(tree, depth, cursor ? Number(cursor[1]) : 0);
    const path =
      root.kind === "project" && root.id !== undefined
        ? (await projectNamed(reader, root.id))?.path
        : undefined;
    return {
      as_of: tree.space.asOf,
      root: {
        key: root.key,
        kind: root.kind,
        title: root.kind === "space" ? tree.space.name : root.title,
        ...(path === undefined ? {} : { path }),
      },
      counts: tree.counts,
      ...(tree.hidden === undefined ? {} : { hidden: tree.hidden }),
      ...(page.continues.length === 0 ? {} : { continues: page.continues }),
      rows: page.rows,
      ...(page.next === undefined ? {} : { cursor: `r${String(page.next)}d${String(depth)}` }),
    };
  },

  "page.trashed": async (call) => {
    const { input } = call;
    const reader = readerOf(call.space);
    return readPageTrash(reader, {
      q: typeof input["q"] === "string" ? input["q"] : undefined,
      limit: Number(input["limit"]),
      cursor: typeof input["cursor"] === "string" ? input["cursor"] : undefined,
    });
  },

  "node.instruct": async (call) => {
    const { input } = call;
    const reader = readerOf(call.space);
    const space = await readSpace(reader);
    const target = await targetIn(call, String(input["target"]), space.refPrefix, "target");
    if (!("node" in target))
      throw invalid("target", "A text for agents is on the space or a project.");
    const sent: TreeCommand = {
      command: "node.instruct",
      input: { node: nodeKeyOf(textNode(target.node)), text: String(input["text"]) },
    };
    return answerOf(call, await submit(call, sent));
  },
  "activity.list": async (call) => {
    const { input } = call;
    const seq = (key: string) => (typeof input[key] === "number" ? input[key] : undefined);
    try {
      return await readActivity(readerOf(call.space), {
        before: seq("before"),
        after: seq("after"),
        limit: Number(input["limit"]),
      });
    } catch (error) {
      throw storageFailure(error);
    }
  },

  "space.status": async (call) => {
    const { input } = call;
    const asked = Array.isArray(input["skills"]) ? [...new Set(input["skills"] as string[])] : [];
    const reader = readerOf(call.space);
    const now = (call.host.now ?? Date.now)();
    // Skills asked for come instead of the overview: no sections, no `here`.
    const reading = asked.length > 0;
    const include =
      !reading && Array.isArray(input["include"]) ? (input["include"] as string[]) : [];
    const cwd = !reading && typeof input["cwd"] === "string" ? input["cwd"] : undefined;
    // Null: a cwd that relates to no folder here, so no task matches it.
    const found = cwd === undefined ? undefined : ((await hereFor(call, cwd)) ?? null);
    const boundTask = sessionTask(sessionIn(call));
    const status = await readStatus(reader, {
      clock: { today: call.today, now, timeZone: (call.host.timeZone ?? localTimeZone)() },
      since: sinceOf(input["since"], now),
      include,
      ...(found === undefined || found === null ? {} : { here: found.ids }),
      ...(boundTask === undefined ? {} : { bound: boundTask }),
    });
    const here =
      found === undefined ? undefined : found === null ? [] : hereRows(status.here, found.found);
    // A session has its task: the hint is for a connection that has to name one.
    const hint =
      here === undefined || boundTask !== undefined
        ? undefined
        : hereHint(here, status.space.refPrefix);
    const live =
      here === undefined || here.length === 0
        ? undefined
        : call.host.sessions?.live(status.space.id, call.space.copy);
    let skillFields: Record<string, unknown>;
    if (reading) {
      // Only the files asked for are read.
      const [space, read] = await Promise.all([
        readEffortLevels(reader).then((sizes) => ({
          sizes,
          commandLine: call.caller.surface,
        })),
        readSkills(call.host.skillsFolder, asked),
      ]);
      skillFields = {
        asked: read.skills.map((skill) => {
          const text = servedText(skill, space);
          return { ...skillRow(skill), ...(text === undefined ? {} : { text }) };
        }),
        ...(read.missing.length === 0 ? {} : { missing: read.missing }),
      };
    } else {
      skillFields = listFields(await listSkills(call.host.skillsFolder));
    }
    return {
      as_of: status.space.asOf,
      date: call.today,
      time_zone: (call.host.timeZone ?? localTimeZone)(),
      space: { id: status.space.id, name: status.space.name, ref_prefix: status.space.refPrefix },
      session: sessionOf(call, status.bound, await sessionPath(call, reader)),
      ...(here === undefined
        ? {}
        : {
            here: here.slice(0, HERE_ROWS).map(({ row, match }) => ({
              ...taskRow(row, status.space.refPrefix),
              match,
              live_sessions: live?.get(String(row["id"])) ?? 0,
            })),
            here_total: here.length,
          }),
      counts: { statuses: status.statuses, new: status.new },
      ...(include.length === 0 ? {} : { sections: status.sections }),
      ...skillFields,
      ...(hint === undefined ? {} : { hint }),
    };
  },

  "task.finished": async (call) => {
    const { input, host } = call;
    let after: { at: number; id: string } | undefined;
    const cursor = input["cursor"];
    if (cursor !== undefined) {
      if (typeof cursor !== "string" || !FINISHED_CURSOR.test(cursor)) {
        throw invalid("cursor", "Not a cursor this read gave", "Read from the start again.");
      }
      const dot = cursor.indexOf(".");
      after = { at: Number(cursor.slice(0, dot)), id: cursor.slice(dot + 1) };
    }
    const limit = Number(input["limit"]);
    const checkedOff = typeof input["checked_off"] === "boolean" ? input["checked_off"] : undefined;
    const reader = readerOf(call.space);
    let read;
    try {
      read = await readFinished(
        reader,
        { checkedOff, limit, after },
        {
          machine: host.machine.id,
          home: host.home,
          platform: host.platform ?? process.platform,
        },
      );
    } catch (error) {
      throw storageFailure(error);
    }
    const at = read.rows[read.rows.length - 1]?.["finished_at"];
    const id = read.rows[read.rows.length - 1]?.["id"];
    return {
      rows: read.rows,
      ...(read.more && typeof at === "number" && typeof id === "string"
        ? { cursor: `${String(at)}.${id}` }
        : {}),
    };
  },

  "task.get": async (call) => {
    const { input } = call;
    const sections = Array.isArray(input["sections"]) ? (input["sections"] as string[]) : [];
    if (sections.length === 0 && input["before"] !== undefined) {
      throw invalid("before", "A before token pages a sections read", "Pass its sections too.");
    }
    const reader = readerOf(call.space);
    let task: string;
    // A reference reads its launch's task for this call, on any connection: it never binds.
    let launch: FoundLaunch | undefined;
    if (typeof input["launch"] === "string") {
      if (input["task"] !== undefined) throw invalid("task", "Pass task or launch, not both");
      launch = await launchOf(call, input["launch"]);
      // A launch on a project or the space reads as its overview.
      if (!launch.task.startsWith("t_")) return overviewOf(call, launch.task, launch);
      task = launch.task;
    } else {
      // A session on a project or the space reads its own node's overview, as its start did.
      const anchor = sessionIn(call)?.anchor;
      if (input["task"] === undefined && anchor !== undefined && anchor.kind !== "task") {
        return overviewOf(call, anchor.id);
      }
      task = await taskOf(call);
    }
    // A routine reads as what it is: its schedule, its open time and its last entries.
    if (launch === undefined) {
      const routine = await readRoutine(reader, task);
      if (routine !== undefined) {
        const { asOf } = await readSpace(reader);
        return routineGet(
          reader,
          routine.row,
          routine.prefix,
          asOf,
          sections,
          call.host.agentLabel,
          faceOf(call),
        );
      }
    }
    const machine = call.host.machine.id;
    const ranges =
      sections.length === 0
        ? DIGEST_RANGES
        : pageRanges(
            pagePlan(
              sections,
              input["before"],
              typeof input["log_limit"] === "number" ? input["log_limit"] : 20,
            ),
          );
    const named = Array.isArray(input["notes"])
      ? (input["notes"] as string[]).map((ref) => Number(ref.slice(1)))
      : undefined;
    // A task in the Trash reads as it is, marked so: an agent that gets not_found would add it again.
    const readTask = () =>
      readTreeTask(reader, task, {
        machine,
        ...ranges,
        ...(named === undefined ? {} : { named }),
        trash: true,
        // The notes the person took back are theirs to read and put back, never an agent's; so is
        // the thread's line of who made and changed the task.
        removed: sections.length === 0 && call.principal.audience === "user",
        changes: sections.length === 0 && call.principal.audience === "user",
      });
    // What is known above the task, and its own pages: with the digest and with every sections
    // read, since many agents read only sections. The trail is read after the task, in reads of
    // its own: when a write landed in between, both are read once more, so the answer's as_of
    // covers what it shows.
    const forPerson = call.principal.audience === "user";
    const trail = (on: WorkerConnection, space: SpaceFacts, row: Row) =>
      treeTrail(on, space, row, forPerson);
    // A digest of a task with steps maps what is under it.
    const steps = (of: TaskRead) =>
      sections.length === 0 && (of.subtasks?.total ?? 0) > 0
        ? readTree(
            reader,
            String(of.row["id"]),
            formatTaskRef(of.space.refPrefix, Number(of.row["ref"])),
          )
        : Promise.resolve(undefined);
    let read = await readTask();
    let listed = await trail(reader, read.space, read.row);
    let tree = await steps(read);
    if ((await readSpace(reader)).asOf !== read.space.asOf) {
      read = await readTask();
      listed = await trail(reader, read.space, read.row);
      tree = await steps(read);
    }
    const map = tree === undefined ? {} : { map: await mapOf(reader, tree) };
    const notes = named === undefined ? {} : { notes: read.named.map(noteOf) };
    const removed = read.removedNotes.map(noteOf);
    const changes = read.changes.map(changeOf);
    // The connection is this task's session: its later calls need no task.
    const bound = sessionTask(sessionIn(call)) === String(read.row["id"]);
    // What the person asked this launch's agent to do: the note the launch names. The launch named
    // a note of the person's, so one not read now was taken back.
    const asked = launch?.request;
    let request: Record<string, unknown> | undefined;
    if (asked !== undefined) {
      let body: string | undefined;
      try {
        body = await readPersonsNote(reader, String(read.row["id"]), asked);
      } catch (error) {
        throw storageFailure(error);
      }
      request =
        body === undefined ? { note: asked, removed: true } : { note: asked, ...requestText(body) };
    }
    let answer: Record<string, unknown>;
    // A page is read only while what holds it is out of the Trash (page.read): a task in the Trash
    // lists none of its own.
    const library =
      read.row["deleted_at"] === null || read.row["deleted_at"] === undefined
        ? listed
        : { ...listed, pages: [], count: 0 };
    const stepOf = listed.stepOf === undefined ? {} : { subtask_of: listed.stepOf };
    if (sections.length === 0) {
      const digest = digestOf(read, call.today, await digestFolder(call, read.folder));
      const more = digest["more"] as Record<string, unknown>;
      answer = {
        view: "digest",
        as_of: read.space.asOf,
        bound,
        ...(request === undefined ? {} : { request }),
        task: {
          ...digest,
          pages: library.pages,
          more: { ...more, pages: library.count - library.pages.length },
        },
        ...stepOf,
        ...map,
        trail: library.trail,
        ...notes,
        ...(removed.length === 0 ? {} : { removed_notes: removed }),
        ...(changes.length === 0 ? {} : { changes }),
      };
    } else {
      const logLimit = typeof input["log_limit"] === "number" ? input["log_limit"] : 20;
      const page = sectionsOf(read, pagePlan(sections, input["before"], logLimit));
      const description = page.sections["description"];
      answer = {
        view: "sections",
        as_of: read.space.asOf,
        bound,
        ...(request === undefined ? {} : { request }),
        task: taskRow(read.row, read.space.refPrefix),
        sections:
          typeof description === "string"
            ? await withPlaced(reader, page.sections, description, "description_files")
            : page.sections,
        ...(page.before === undefined ? {} : { before: page.before }),
        ...stepOf,
        pages: library.pages,
        pages_more: library.count - library.pages.length,
        trail: library.trail,
        ...notes,
      };
    }
    // A read by launch is a session's first call: it lists the skills, as status does.
    if (launch !== undefined) {
      Object.assign(answer, listFields(await listSkills(call.host.skillsFolder)));
    }
    // Connected only once the agent has its whole answer, the person's request included.
    if (launch !== undefined) await markConnected(call, launch);
    return answer;
  },

  "task.add": async (call) => {
    const { input } = call;
    if ((input["tasks"] as Record<string, unknown>[]).some((d) => d["repeat"] !== undefined)) {
      return addRoutine(call);
    }
    // Under a task a draft is a step of it; under a project it is a task filed there.
    if (drafts(input["tasks"]).some(underTask)) return addSubtasks(call);
    const agent = call.principal.actorKind !== "human";
    const at = (k: number): string => `tasks.${String(k)}`;
    const named = await resolvedDrafts(call, drafts(input["tasks"]), at);
    const folders = await draftFolders(call, named.list, at);
    const list = atTop(folders.list);
    const sent = draftsSent(call, named, folders, list, at, 0);
    const duplicates = await duplicateWarnings(call, list, agent);
    const archived = await archivedWarnings(call, list, at, named.projects);
    // The folders' and the possible duplicates' warnings go with the request: the writer keeps
    // them with the result. The new projects' slots come first, so the drafts can name them; the
    // drafts' results are read without them.
    const submitted = await submit(call, sent.command, {
      warnings: [...archived, ...duplicates, ...folders.warnings],
      answer: { made: named.made, paths: sent.paths, shared: folders.shared },
      inserted: { at: 0, count: named.groups.length },
      pathOf: sent.pathOf,
    });
    await markersAfter(call, sent.marks, ownResults(submitted));
    return answerOf(call, submitted);
  },

  "task.update": async (call) => {
    const { input, today } = call;
    if (input["repeat"] !== undefined) return updateRepeat(call);
    const filed = input["set"];
    // Under a task or at the top: the tree's own move, alone. A request that is only a move, into
    // a project too: the tree's own move as well, which a finished task and a routine take.
    const moveOnly = filedOnly(filed) && Object.keys(input).every((key) => MOVE_KEYS.has(key));
    if (
      moveOnly ||
      (isRecord(filed) && filed["under"] !== undefined && !namesProject(filed["under"]))
    ) {
      return moveUnder(call, isRecord(filed) ? filed["under"] : undefined);
    }
    const task = await taskOf(call);
    const parts: Part[] = [];
    const fields: string[] = [];
    const set = isRecord(input["set"]) ? input["set"] : {};
    // A finished task is not a status. The input alone decides it, so no receipt.
    if (typeof set["status"] === "string" && FINISHED.has(set["status"].toLowerCase())) {
      throw new AppError({
        code: "wrong_tool",
        message: "A task is finished, not given a status.",
        hint: forFace(
          faceOf(call),
          "Use complete_task with an outcome (ttasks done).",
          (s) => `Finish it with ${act(s, "", ["done", "<task>", "--outcome", "<text>"])}.`,
        ),
        data: { issues: [{ path: "set.status", message: "Finish the task instead" }] },
      });
    }
    const values: Record<string, unknown> = {};
    for (const key of ["title", "brief", "status", "inbox", "priority", "effort", "blocked_on"]) {
      if (set[key] !== undefined) values[key] = set[key];
    }
    const date = due(set["due"], today, "set.due");
    if (date !== undefined) values["due"] = date;
    if (typeof set["focus"] === "boolean") values["focus"] = set["focus"] ? today : null;
    // A dismissal's mark comes from this read, which is the base of a request that only dismisses.
    let readBase: string | undefined;
    const reviewed = set["reviewed"];
    if (typeof reviewed === "string") {
      let read: Awaited<ReturnType<typeof readReviewedMark>>;
      try {
        read = await readReviewedMark(readerOf(call.space), task, reviewed);
      } catch (error) {
        throw storageFailure(error);
      }
      if (read.mark === undefined) {
        throw invalid("set.reviewed", "No question of this task has this entry");
      }
      values["reviewed_at"] = read.mark;
      readBase = read.asOf;
    }
    const clear = [...new Set(strings(input["clear"]))];
    // A field both set and cleared asks for two values: the caller says which.
    const both = clear.find((field) => set[field] !== undefined);
    if (both !== undefined) throw invalid("clear", `Set ${both} or clear it, not both`);
    // The folder is a row of its own, set or cleared after the task's fields.
    const clearFolder = clear.includes("folder");
    const emptied = clear.filter((field) => field !== "folder");
    const description = isRecord(input["description"]) ? input["description"] : undefined;
    const append = description?.["mode"] === "append";
    if (description !== undefined && !append) values["description"] = description["text"];
    const uploads = input["uploads"] as Upload[] | undefined;
    if (uploads !== undefined && values["description"] === undefined) {
      throw invalid("uploads", "Files go with the description that names them");
    }
    // A cleared text is empty, a cleared priority is none (4), any other cleared field has no value.
    for (const field of emptied) {
      values[field] = field === "priority" ? 4 : TEXTS.has(field) ? "" : null;
    }
    if (Object.keys(values).length > 0) {
      parts.push({
        command: {
          command: "task.patch",
          input: { task, set: values, ...(uploads === undefined ? {} : { uploads }) },
        },
        path: "set",
        // The tree names a field of the patch as `set.status` or as `status`, a file as `uploads.N`.
        at: (field) => {
          if (field?.startsWith("uploads") === true) return field;
          const name = field?.replace(/^set\./u, "");
          if (name === undefined || !/^[a-z_]+$/u.test(name)) return undefined;
          if (emptied.includes(name)) return "clear";
          if (name === "description") return "description.text";
          return `set.${name === "reviewed_at" ? "reviewed" : name}`;
        },
      });
    }
    // An append needs no base and commutes with another.
    const appended = append ? description["text"] : undefined;
    if (typeof appended === "string") {
      parts.push({
        command: { command: "task.context_append", input: { task, text: appended } },
        path: "description",
        at: () => "description.text",
      });
    }
    if (namesProject(set["under"])) {
      // Moving makes no project, adding does: a level none has is refused with the nearest paths.
      const read = await treeProjectsOf(call);
      const into = lookupProject(
        read.projects,
        read.space.id,
        set["under"],
        "set.under",
        faceOf(call),
      );
      parts.push({
        command: { command: "task.file", input: { task, under: into.id } },
        path: "set.under",
      });
    }
    const added = Array.isArray(input["add_sources"])
      ? (input["add_sources"] as Record<string, unknown>[])
      : [];
    added.forEach((source, k) => {
      const path = `add_sources.${String(k)}`;
      parts.push({
        command: {
          command: "source.link",
          input: { on: task, source: sourceFields(source, path) },
        },
        path,
        at: (field) => (field?.startsWith("source.") === true ? `${path}.${field.slice(7)}` : path),
      });
    });
    const detach = strings(input["remove_sources"]);
    const putBack = strings(input["put_back_sources"]);
    /** The task's links, live and detached: what the names name, and a refusal's keys. */
    let links: Row[] = [];
    let linkTask: Id<"t"> | undefined;
    if (detach.length > 0 || putBack.length > 0) {
      try {
        links = await readTaskLinks(readerOf(call.space), task);
      } catch (error) {
        throw storageFailure(error);
      }
      const [first] = links;
      if (first !== undefined) linkTask = text(first["task_id"]) as Id<"t">;
      const detached = linksNamed(links, detach, "remove_sources");
      const back = linksNamed(links, putBack, "put_back_sources");
      const twice = back.findIndex((b) => detached.some((d) => d.source === b.source));
      if (twice >= 0) {
        throw invalid(
          `put_back_sources.${String(twice)}`,
          "Detach a source or put it back, not both",
        );
      }
      // Without a base, each change is checked against the link's version as read just now.
      const based = typeof input["base"] === "string";
      const linked = (link: NamedLink) => ({
        on: task,
        source: link.source,
        ...(based || link.version === undefined ? {} : { version: link.version }),
      });
      for (const link of detached) {
        parts.push({
          command: { command: "source.unlink", input: linked(link) },
          path: "remove_sources",
        });
      }
      for (const link of back) {
        parts.push({
          command: { command: "source.relink", input: linked(link) },
          path: "put_back_sources",
        });
      }
    }
    // The folder is a row of its own, after the task's other changes.
    const folder = set["folder"];
    let move = NO_MOVE;
    const marks: FolderMark[] = [];
    if (typeof folder === "string") {
      const facts = bindFacts(call);
      const checked = await taskFolder(call, folder, "set.folder", facts);
      move = await folderMove(call, facts, { kind: "task", id: task }, checked);
      marks.push({ at: parts.length, kind: "task", owner: task, path: checked.stored });
      parts.push({
        command: {
          command: "task.folder_set",
          input: { node: task, path: checked.stored, ...carryOf(move) },
        },
        path: "set.folder",
      });
    }
    const cleared = clearFolder ? await clearedOf(call, { kind: "task", id: task }) : undefined;
    if (clearFolder) {
      parts.push({
        command: { command: "task.folder_clear", input: { node: task } },
        path: "clear",
      });
    }
    fields.push(...Object.keys(set), ...clear);
    if (description !== undefined) fields.push("description");
    if (added.length > 0 || detach.length > 0 || putBack.length > 0) fields.push("sources");
    if (parts.length === 0) throw invalid("set", "Nothing to change");
    /** Whether a part changes only when the person read an agent's questions. */
    const dismisses = (part: Part): boolean =>
      part.command.command === "task.patch" &&
      Object.keys(part.command.input["set"] as object).join() === "reviewed_at";
    // update_task changes an active task: the writer refuses a completed or archived
    // one with TASK_NOT_ACTIVE (wrong_tool), in the request's transaction. A
    // request that only detaches or puts back sources also corrects a finished task, which still
    // catches captures of its sources for a while, and a dismissal of its questions sets aside
    // what waits for the person whatever became of the task.
    const anyLifecycle = parts.every(
      (part) =>
        part.command.command === "source.unlink" ||
        part.command.command === "source.relink" ||
        dismisses(part),
    );
    // Any other field in the request keeps its own check against the base the caller read.
    const dismissOnly = parts.every(dismisses);
    let submitted: WriteResult;
    try {
      submitted = await submit(
        call,
        { commands: parts.map((part) => part.command) },
        {
          active: !anyLifecycle,
          task,
          ...(readBase === undefined || !dismissOnly ? {} : { base: readBase }),
          answer: {
            ...stayedOf(move),
            fields: [...new Set(fields)],
            paths: parts.map((part) => part.path),
            ...(uploads === undefined ? {} : { files: true }),
          },
          // A refusal of the task itself (in the Trash, finished, no such task) names it, whichever
          // command met it; the tree names it as each command does.
          pathOf: (i, field) => {
            const part = parts[i];
            if (part === undefined) return undefined;
            if (field === "task" || field === "on" || field === "node") return "task";
            return part.at?.(field) ?? part.path;
          },
        },
      );
    } catch (error) {
      throw (await keyHeld(call, error, linkTask, links)) ?? error;
    }
    await markersAfter(call, marks, ownResults(submitted), { cleared });
    return answerOf(call, submitted);
  },

  "entry.add": async (call) => {
    const { input } = call;
    const kind = String(input["kind"]);
    if (input["for_agents"] === true && kind !== "note") {
      throw invalid("for_agents", "Only a note is addressed to agents");
    }
    const body = withLinks(String(input["text"]), input["links"]);
    if (kind === "note" && input["at"] !== undefined) {
      throw invalid("at", "A note is dated when it is written", "Give the entry a log kind.");
    }
    const at = pastAt(call, input["at"], "at");
    // A session on a project or the space logs on it when the call names neither task nor on.
    const anchor = sessionIn(call)?.anchor;
    const holder =
      (await holderOf(call)) ??
      (input["task"] === undefined && anchor !== undefined && anchor.kind !== "task"
        ? { owner: anchor.id, on: anchor.kind === "space" ? "space" : anchor.id }
        : undefined);
    const target = holder === undefined ? { task: await taskOf(call) } : { on: holder.owner };
    const uploads = [
      ...(await attachedPaths(call)),
      ...((input["uploads"] as Upload[] | undefined) ?? []),
    ];
    const sent: TreeCommand = {
      command: "note.add",
      input: {
        ...target,
        body,
        kind,
        ...(input["for_agents"] === true ? { for_agents: true } : {}),
        ...(at === undefined ? {} : { at }),
        ...(uploads.length === 0 ? {} : { uploads }),
      },
    };
    const answer = { kind, ...holder, ...(uploads.length === 0 ? {} : { files: true }) };
    return answerOf(call, await submit(call, sent, { answer }));
  },

  "file.list": async (call) => {
    const ids = call.input["files"] as string[];
    return { files: await listAttached(readerOf(call.space), ids) };
  },

  "ref.list": async (call) => ({
    refs: await readHeld(readerOf(call.space), call.input["refs"] as string[]),
  }),

  "file.get": async (call) => {
    const { space, host } = call;
    const reader = readerOf(space);
    const id = String(call.input["file"]);
    const file = await readAttached(reader, id);
    if (host.filesFolder === undefined || space.folder === undefined) {
      throw spaceUnavailable("not_served", false, space.state);
    }
    const now = (host.now ?? Date.now)();
    const path = handOut(space.folder, file, host.filesFolder, now);
    return { ...listedOf(file), path };
  },

  "note.remove": async (call) => {
    const { input } = call;
    const remove = typeof input["remove"] === "string" ? input["remove"] : undefined;
    const putBack = typeof input["put_back"] === "string" ? input["put_back"] : undefined;
    const given = remove ?? putBack;
    if (given === undefined || (remove !== undefined && putBack !== undefined)) {
      throw invalid(
        remove === undefined ? "remove" : "put_back",
        "Name one note: to remove, or to put back",
        "Pass remove or put_back with the note's number, such as 3.",
      );
    }
    const ordinal = Number(given.replace(/^n/u, ""));
    const action = remove === undefined ? "put_back" : "remove";
    const holder = await holderOf(call);
    if (holder !== undefined) {
      const sent: TreeCommand = {
        command: remove === undefined ? "note.put_back" : "note.remove",
        input: { on: holder.owner, ordinal },
      };
      const answer = { action, ref: `n${String(ordinal)}`, ...holder };
      return answerOf(call, await submit(call, sent, { answer }));
    }
    const sent: TreeCommand = {
      command: remove === undefined ? "note.put_back" : "note.remove",
      input: { task: await taskOf(call), ordinal },
    };
    return answerOf(call, await submit(call, sent, { answer: { action } }));
  },

  "entry.edit": async (call) => {
    const { input } = call;
    const entry = String(input["entry"]);
    const holder = await holderOf(call);
    if (holder !== undefined) {
      const sent: TreeCommand = {
        command: "note.edit",
        input: { on: holder.owner, ordinal: Number(entry.slice(1)), body: String(input["text"]) },
      };
      return answerOf(call, await submit(call, sent, { answer: { ref: entry, ...holder } }));
    }
    const note = entry.startsWith("n");
    const sent: TreeCommand = {
      command: "note.edit",
      input: {
        task: await taskOf(call),
        ordinal: Number(entry.slice(1)),
        kind: note ? "note" : "log",
        body: String(input["text"]),
      },
    };
    return answerOf(call, await submit(call, sent));
  },

  "task.finish": async (call) => {
    const { input } = call;
    const steps = Array.isArray(input["follow_ups"])
      ? (input["follow_ups"] as Record<string, unknown>[])
      : [];
    const stepAt = steps.findIndex(underTask);
    if (stepAt >= 0) {
      throw invalid(
        `follow_ups.${String(stepAt)}.under`,
        "A follow-up is not added under a task",
        forFace(
          faceOf(call),
          "Add the subtask with add_tasks in a call of its own.",
          (s) => `Add the subtask with ${act(s, "", ["add", "<title>", "--under", "<task>"])}.`,
        ),
      );
    }
    const task = await taskOf(call);
    const routine = await readRoutine(readerOf(call.space), task);
    if (routine !== undefined) return finishTime(call, routine.row);
    const dropped = input["status"] === "dropped";
    const unnamed = await checkLibrary(call);
    const library = libraryOf(input["library"]);
    const outcome = withLibrary(
      typeof input["outcome"] === "string" ? input["outcome"] : undefined,
      library,
    );
    if (dropped && input["finished"] !== undefined) {
      throw invalid("finished", "A dropped task keeps no time it was done", "Leave out finished.");
    }
    const finishedAt = pastAt(call, input["finished"], "finished");
    // Decided by the writer on the task as it finds it: an active task is completed
    // (done) or archived (dropped), one the user finished first is left as it is (`if_active`),
    // and the outcome is its wrap-up, `once`: a task wrapped already is no change with the same
    // outcome and a conflict otherwise. The commands follow from the input alone, so a replay's
    // stored result lines up with them whatever the task's state is now.
    const subtasks = input["subtasks"] as "only" | "all" | undefined;
    const below = subtasks === undefined ? {} : { subtasks };
    const commands: TreeCommand[] = [
      dropped
        ? { command: "task.archive", input: { task, if_active: true, ...below } }
        : {
            command: "task.complete",
            input: {
              task,
              if_active: true,
              ...(finishedAt === undefined ? {} : { at: finishedAt }),
              ...below,
            },
          },
    ];
    if (outcome !== undefined) {
      commands.push({ command: "task.wrap_up", input: { task, outcome, once: true } });
    }
    const own = commands.length;
    const at = (k: number): string => `follow_ups.${String(k)}`;
    const named = await resolvedDrafts(call, drafts(input["follow_ups"]), at);
    const folders = await draftFolders(call, named.list, at);
    const follow = atTop(folders.list);
    // The follow-ups after the task's own operations, so its wrap-up keeps its index; their new
    // projects' slots come first in the block, and the results are read without them.
    const block =
      follow.length === 0 ? undefined : draftsSent(call, named, folders, follow, at, own);
    const submitted = await submit(
      call,
      { commands: [...commands, ...(block === undefined ? [] : [block.command])] },
      {
        ...(own > 1 ? { wrapUp: 1 } : {}),
        inserted: { at: own, count: named.groups.length },
        task,
        warnings: [...folders.warnings, ...unnamed],
        answer: {
          made: named.made,
          paths: [...commands.map(() => ""), ...(block?.paths ?? [])],
          shared: folders.shared,
          ...(library === undefined ? {} : { library }),
        },
        // The task's own refusals by the caller's names (`at` is when it was `finished`); a
        // follow-up's, of its draft.
        pathOf: (i, field) =>
          i >= own
            ? block?.pathOf(i, field)
            : field !== undefined && Object.hasOwn(FINISH_FIELDS, field)
              ? FINISH_FIELDS[field]
              : undefined,
      },
    );
    await markersAfter(call, block?.marks ?? [], ownResults(submitted));
    return answerOf(call, submitted);
  },

  "routine.manage": async (call) => {
    const { id, sent } = await routineCommand(call);
    const action = String(call.input["action"]);
    const files = call.input["uploads"] === undefined ? {} : { files: true };
    return answerOf(call, await submit(call, sent, { answer: { routine: id, action, ...files } }));
  },

  "task.reopen": async (call) => {
    const { input } = call;
    const task = await taskOf(call);
    const reason = input["reason"];
    // A list of one, so a refusal of its check has its slot and names the caller's field.
    const reopen = { task, ...(typeof reason === "string" ? { reason } : {}) };
    const result = await submit(
      call,
      { commands: [{ command: "task.reopen", input: reopen }] },
      { task, pathOf: (_, field) => (field === "task" ? "task" : undefined) },
    );
    return answerOf(call, result);
  },

  "task.delete": async (call) => {
    const { input } = call;
    const restore = input["restore"] === true;
    const change = typeof input["change"] === "string" ? input["change"] : undefined;
    // A task named twice is one task: the answer never calls it both moved and there already.
    const named = Array.isArray(input["tasks"]) ? [...new Set(input["tasks"] as string[])] : [];
    if (change !== undefined && !restore) {
      throw invalid(
        "change",
        "A change is named to restore it",
        "Pass restore, or leave out change.",
      );
    }
    if (change !== undefined && named.length > 0) {
      throw invalid("tasks", "Pass tasks or change, not both");
    }
    if (change === undefined && named.length === 0) {
      throw typeof faceOf(call) === "object"
        ? invalid(
            "tasks",
            `Name the tasks, such as M-14${restore ? ", or a change with --change" : ""}`,
          )
        : invalid("tasks", "Name the tasks", restore ? "Pass tasks, or change." : "Pass tasks.");
    }
    let commands: TreeCommand[];
    if (change === undefined) {
      commands = named.map((task) => ({
        command: restore ? "task.restore" : "task.delete",
        input: { task },
      }));
    } else {
      // Every task the change moved, whether still there or not: the writer restores those whose
      // tombstone it still holds and names the rest, so the answer says how many were back.
      let found;
      try {
        found = await readChangeTasks(readerOf(call.space), change);
      } catch (error) {
        throw storageFailure(error);
      }
      if (found === undefined) throw changeGone();
      // A change that moved nothing there (a restore, an edit) has nothing to bring back.
      if (found.tasks.length === 0) {
        throw invalid(
          "change",
          "This change moved nothing to the Trash, so nothing was restored",
          "The Trash shows what is there now, with each change's ID.",
        );
      }
      if (found.tasks.length > RESTORE_MAX) {
        throw new AppError({
          code: "too_large",
          message: `This change moved ${String(found.tasks.length)} tasks to the Trash, and a restore brings back at most ${String(RESTORE_MAX)} at once, so nothing was restored.`,
          hint: "Restore them by their references, up to 100 a call.",
          data: {
            issues: [{ path: "change", message: "More tasks than one restore brings back" }],
          },
        });
      }
      commands = found.tasks.map((task) => ({ command: "task.restore", input: { task, change } }));
    }
    // A refusal names the task as the caller named it, or the change it named.
    const given = Array.isArray(input["tasks"]) ? (input["tasks"] as string[]) : [];
    const pathOf: PathOf = (i) =>
      change === undefined ? `tasks.${String(given.indexOf(named[i] ?? ""))}` : "change";
    // A command line reads its base itself: a tool is told which read's as_of to send.
    const face = faceOf(call);
    const hints =
      face === "mcp"
        ? {
            BASE_REQUIRED: `Send base: the as_of of the ${String(way(face, "task.get", ""))} or ${String(way(face, "tree.list", ""))} that showed the tasks.`,
          }
        : undefined;
    return answerOf(
      call,
      await submit(call, { commands }, { pathOf, ...(hints === undefined ? {} : { hints }) }),
    );
  },

  "task.trash": async (call) => {
    const { input, host } = call;
    let after: { seq: number; ref: number } | undefined;
    const cursor = input["cursor"];
    if (cursor !== undefined) {
      if (typeof cursor !== "string" || !TRASH_CURSOR.test(cursor)) {
        throw invalid("cursor", "Not a cursor this read gave", "Read from the start again.");
      }
      const dot = cursor.indexOf(".");
      after = { seq: Number(cursor.slice(0, dot)), ref: Number(cursor.slice(dot + 1)) };
    }
    const q = typeof input["q"] === "string" ? input["q"].trim() : "";
    // Title words, all of them, or a reference: its task by number, with this space's prefix.
    const ref = /^(?:([A-Za-z]{1,6})-)?([1-9][0-9]{0,9})$/u.exec(q);
    const words = q === "" ? [] : q.toLowerCase().split(/\s+/u);
    let read;
    try {
      read = await readTrash(
        readerOf(call.space),
        {
          words,
          ref: ref === null ? undefined : Number(ref[2]),
          prefix: ref?.[1]?.toUpperCase(),
          working: input["working"] === true,
          ...(Array.isArray(input["tasks"]) ? { tasks: input["tasks"] as string[] } : {}),
          limit: Number(input["limit"]),
          after,
        },
        {
          machine: host.machine.id,
          home: host.home,
          platform: host.platform ?? process.platform,
        },
      );
    } catch (error) {
      throw storageFailure(error);
    }
    const last = read.entries[read.entries.length - 1];
    const first = after === undefined && input["working"] !== true && input["tasks"] === undefined;
    const routines = first
      ? await trashedRoutines(readerOf(call.space), {
          words,
          ref: ref === null ? undefined : Number(ref[2]),
          prefix: ref?.[1]?.toUpperCase(),
        })
      : [];
    return {
      ...(routines.length === 0 ? {} : { routines }),
      rows: read.entries.map((entry) => ({
        ...entry.row,
        ...(entry.under === undefined ? {} : { under: entry.under }),
        ...(entry.terminals === 0 ? {} : { terminals: entry.terminals }),
        removed: entry.removed,
      })),
      ...(read.more && last !== undefined
        ? { cursor: `${String(last.seq)}.${String(last.ref)}` }
        : {}),
    };
  },

  "launch.open": async (call) => {
    const { input, host } = call;
    const launches = host.launches;
    if (launches === undefined) {
      throw new AppError({ code: "internal", message: "This service opens no tasks." });
    }
    // A launch writes launch records: the space must be open for writing on this machine.
    const writer = writerOf(call.space);
    const space = call.space.id;
    if (space === undefined) throw spaceUnavailable("not_served", false);
    // A launch opens on a task, or on a project or the space (`on`): one of them.
    const on = typeof input["on"] === "string" ? input["on"] : undefined;
    if ((on === undefined) === (input["task"] === undefined)) {
      throw invalid(on === undefined ? "task" : "on", "Pass task or on, one of them");
    }
    if (on !== undefined && input["pack"] === true) {
      throw invalid("pack", "The context pack is a task's", "Copy the pointer, or open it.");
    }
    let read;
    try {
      read =
        on === undefined
          ? await readLaunchTask(readerOf(call.space), String(input["task"]), host.machine.id)
          : await readLaunchNode(
              readerOf(call.space),
              await launchNodeOf(call, on),
              host.machine.id,
            );
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw storageFailure(error);
    }
    const requestId = String(input["request_id"]);
    let text = typeof input["text"] === "string" ? input["text"] : undefined;
    const instance = typeof input["instance"] === "string" ? input["instance"] : undefined;
    // Open again with a request already on the task: a note the person wrote, as it is now.
    const requestNote = typeof input["request"] === "string" ? input["request"] : undefined;
    // Continue: the run's own conversation in the run's app, never a new one under that name. It
    // takes no words: the person types them in the agent app.
    const continues = typeof input["run"] === "string" ? input["run"] : undefined;
    if (
      continues !== undefined &&
      (text !== undefined || requestNote !== undefined || input["pack"] === true)
    ) {
      throw invalid("run", "Continue takes no words", "Type them in the agent app.");
    }
    if (requestNote !== undefined) {
      if (instance === undefined)
        throw invalid("request", "Copy takes no request note", "Pass instance.");
      if (text !== undefined) throw invalid("request", "Pass text or request, not both");
      let body: string | undefined;
      try {
        body = await readPersonsNote(readerOf(call.space), read.id, requestNote);
      } catch (error) {
        throw storageFailure(error);
      }
      if (body === undefined) {
        throw new AppError({
          code: "not_found",
          message: "The task has no note of yours with this reference.",
          hint: "Type the request again.",
          data: { field: "request" },
        });
      }
      text = body;
    }
    // Shift+Copy: the context pack is a Copy, so it takes no instance.
    let pack: PackContent | undefined;
    if (input["pack"] === true) {
      if (instance !== undefined) {
        throw invalid("pack", "The context pack is a Copy", "Leave out instance.");
      }
      try {
        const reader = readerOf(call.space);
        const task = await readTreeTask(reader, read.id, {
          machine: host.machine.id,
          instructions: { upto: null, limit: PACK_NOTES },
          notes: { upto: null, limit: 0 },
          log: { upto: null, limit: PACK_LOG },
        });
        // What get_task shows from above, read by its own reader.
        const listed = await treeTrail(reader, task.space, task.row);
        pack = packOf(task, listed.trail);
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw storageFailure(error);
      }
    }
    let opened: OpenTaskResult;
    try {
      opened = await launches.openTask({
        space,
        writer,
        task: read,
        instance,
        composer: text,
        ...(requestNote === undefined ? {} : { requestNote }),
        requestId,
        ...(pack === undefined ? {} : { pack }),
        ...(input["mark_folder"] === true ? { markFolder: true } : {}),
        ...(input["another"] === true ? { another: true } : {}),
        ...(continues === undefined ? {} : { continues }),
        // The person's words as a note of theirs: the note entry's own request path, under a
        // request ID the click's derives. Its writer scope is the click's
        // as the launch's replay is, not the sign-in's: a click repeated from any page or shell
        // finds the note instead of adding a second one.
        // It goes into the copy the click was checked against, or nowhere.
        saveNote: async (body, forAgents) => {
          const principal = { ...call.principal, scope: `launch-note:${host.machine.id}` };
          const copy = call.space.copy === undefined ? {} : { copy: call.space.copy };
          const saved = (await opCall(
            host,
            { ...call.caller, principal, ...copy },
            {
              space,
              op: "entry.add",
              input: {
                ...(on === undefined ? { task: read.id } : { on: read.ref }),
                kind: "note",
                text: body,
                ...(forAgents ? { for_agents: true } : {}),
                request_id: noteRequestOf(requestId),
              },
            },
          )) as { entry: string };
          return saved.entry;
        },
      });
    } catch (error) {
      if (error instanceof LaunchFolderUnmarked) throw await unmarkedError(call, error);
      throw launchError(error);
    }
    return {
      launch: launchReceipt(opened.intent),
      ...(opened.copy === undefined ? {} : { copy: opened.copy }),
      text: opened.composer,
      ...(opened.note === undefined ? {} : { note: opened.note }),
      ...(opened.linkOpened === undefined ? {} : { link_opened: opened.linkOpened }),
      ...(opened.briefSent === true ? { brief_sent: true } : {}),
    };
  },

  // The user's one stack, shared by every tab and the user's CLI. Guarded in the
  // writer by others' newer work, so no base; newer work keeps the step, as `kept`.
  "history.undo": async (call) => {
    const { input } = call;
    if (input["check_script"] === true && input["commit"] === undefined) {
      await refuseBehindScript(call);
    }
    return answerOf(call, await submit(call, { command: "undo", input: namedCommit(input) }));
  },

  "history.redo": async (call) =>
    answerOf(call, await submit(call, { command: "redo", input: namedCommit(call.input) })),

  "receipt.get": async (call) => {
    // A read: through the reader, so a read-only space answers too (its receipts came with it).
    const reader = readerOf(call.space);
    let stored;
    try {
      stored = await readReceipt(reader, {
        scope_id: call.principal.scope,
        request_id: String(call.input["request"]),
      });
    } catch (error) {
      throw storageFailure(error);
    }
    return receiptResult(stored);
  },

  "task.search": async (call) => {
    // A read through the reader: a read-only space answers too.
    const reader = readerOf(call.space);
    if (call.input["scope"] === "library") {
      const query = parseQuery(typeof call.input["q"] === "string" ? call.input["q"] : "");
      const grouped = termsOf(query).some((t) => t.type === "filter" && t.key === "project");
      const tree = grouped ? await treeProjectsOf(call) : undefined;
      try {
        const found = await searchLibrary(reader, {
          query,
          limit: typeof call.input["limit"] === "number" ? call.input["limit"] : 15,
          agent: call.principal.audience === "agent",
          parsed: printQuery(query),
          task: sessionTask(sessionIn(call)),
          ...(tree === undefined
            ? {}
            : { tree: { projects: tree.projects, space: tree.space.id } }),
        });
        return await withClose(reader, query, found);
      } catch (error) {
        throw storageFailure(await damagedIndex(reader, error));
      }
    }
    const { host } = call;
    const space = call.space.id ?? "";
    const boundTask = sessionTask(sessionIn(call));
    const named = call.input["time_zone"];
    if (named !== undefined && !isTimeZone(named)) {
      throw invalid("time_zone", "Not a time zone this service knows", "Name an IANA time zone.");
    }
    const timeZone = named ?? (host.timeZone ?? localTimeZone)();
    const now = (host.now ?? Date.now)();
    try {
      // The input passed the entry's schema (TaskSearchInput) and its SafeText.
      const input: SearchInput = call.input;
      // What a first page names beside its rows comes with it, so its rows are sized with them
      // before its cursor is issued: a row they leave no room for is the next page's first.
      let beside: Record<string, unknown> = {};
      const withBeside = (page: SearchResult) => ({ ...page, ...beside });
      const found = await runSearch(reader, input, {
        cursors: cursorsOf(host),
        // A cursor serves the binding it was issued to: the scope the call acts in.
        owner: call.principal.scope,
        space,
        audience: call.principal.audience,
        today: localDate(now, timeZone),
        now,
        timeZone,
        machine: host.machine.id,
        ...(boundTask === undefined ? {} : { boundTask }),
        beside: async (plan) => {
          beside = await foundBeside(call, input, plan);
        },
        ...(call.caller.shows === undefined
          ? {}
          : {
              shows: (page: SearchResult) =>
                call.caller.shows?.("task.search", withBeside(page)) !== false,
            }),
        live: () =>
          [...(host.sessions?.live(space, call.space.copy) ?? new Map<string, number>())]
            .filter(([, count]) => count > 0)
            .map(([task]) => task),
        here: async (cwd) => {
          const found = await hereFor(call, cwd);
          return found === undefined ? { tasks: [], projects: [] } : found.ids;
        },
        folderOf: (given) => {
          const platform = host.platform ?? process.platform;
          if (host.home === undefined) return undefined;
          const form = storedForm(given, host.home, platform);
          return typeof form === "string" ? undefined : { stored: form.stored, os: osOf(platform) };
        },
      });
      return input.cursor === undefined
        ? await withClose(reader, parseQuery(input.q ?? ""), withBeside(found))
        : withBeside(found);
    } catch (error) {
      throw storageFailure(await damagedIndex(reader, error));
    }
  },

  "group.manage": async (call) => {
    const { input } = call;
    const action = String(input["action"]);
    if (action !== "list") {
      // The input rules of a write come first, so the agent fixes its call once: every
      // write names its group, and a change to an existing one needs base.
      if (input["path"] === undefined) {
        throw invalid("path", `Required to ${action}`, "Name the project by its path.");
      }
      if (action !== "create" && input["base"] === undefined) {
        throw invalid(
          "base",
          `Required to ${action}`,
          "Pass base: the as_of of the answer that last listed the project.",
        );
      }
      if (input["cursor"] !== undefined) throw invalid("cursor", "Only a list takes a cursor");
      return treeGroupWrite(call, action);
    }
    if (input["folder"] !== undefined) throw invalid("folder", "A list takes no folder");
    return treeGroupListed(call);
  },

  "folder.manage": async (call) => {
    const { input } = call;
    const action = String(input["action"]);
    const folder = typeof input["folder"] === "string" ? input["folder"] : undefined;
    if (action === "add_project") {
      if (input["task"] !== undefined) throw invalid("task", "A new project takes no task");
    } else {
      if ((input["project"] === undefined) === (input["task"] === undefined)) {
        throw invalid("project", "Name a project or a task, one of them");
      }
      if (input["under"] !== undefined) throw invalid("under", "Only a new project takes under");
    }
    if (action === "clear" && folder !== undefined) {
      throw invalid("folder", "A clear takes no folder");
    }
    if (action !== "clear" && folder === undefined) {
      throw invalid("folder", `Required to ${action === "set" ? "set" : "add"} a folder`);
    }
    return folderWrite(call, action, folder);
  },

  "prefs.manage": async (call) => {
    const { input } = call;
    const action = String(input["action"]);
    if (action === "set") return prefsSet(call);
    const declared = prefsAsked(input["keys"], TOOL_PREFERENCES);
    let read;
    let held;
    try {
      read = await readSpacePreferences(readerOf(call.space));
      const levels = action === "get" && declared.some((p) => p.key === EFFORT_SCALE_KEY);
      held = levels ? await readEffortHeld(readerOf(call.space)) : undefined;
    } catch (error) {
      throw storageFailure(error);
    }
    return {
      action,
      as_of: read.space.asOf,
      prefs: declared.map((p) => prefRow(p, action, read.reads.get(p.key), call.principal, held)),
    };
  },
};

// ---------------------------------------------------------------------------------------------
// group.manage and prefs.manage

// ---------------------------------------------------------------------------------------------
// folder.manage: a project's or a task's folder on this machine (folders.ts)

/** The writes in flight, by space: each waits for the one that arrived before it. */
const turns = new Map<string, Promise<unknown>>();

/** The turn the running code is in, while it lasts: a write of its space made in it is refused. */
const inTurn = new AsyncLocalStorage<{ readonly space: string; ended: boolean }>();

/**
 * Runs `work` in the space's next turn. Every await in it is the database's or bounded (the folder
 * looks of folders.ts and marker.ts), so a turn always ends; a write made inside it through this
 * path would wait for the turn it is in, and is refused at once instead.
 */
async function oneAtATime<T>(space: string, work: () => Promise<T>): Promise<T> {
  const outer = inTurn.getStore();
  if (outer !== undefined && outer.space === space && !outer.ended) {
    throw new AppError({
      code: "internal",
      message:
        "A write of this space was made inside another write's turn: it would wait for itself.",
    });
  }
  const turn = { space, ended: false };
  const run = () => inTurn.run(turn, work);
  const before = turns.get(space) ?? Promise.resolve();
  const mine = before.then(run, run);
  const settled = mine.then(
    () => undefined,
    () => undefined,
  );
  turns.set(space, settled);
  try {
    return await mine;
  } finally {
    turn.ended = true;
    if (turns.get(space) === settled) turns.delete(space);
  }
}

/** A project made, as the tree's command takes it: in the project `under`, else at the top. */
const projectMade = (id: string, title: string, under?: string, before?: string): TreeCommand => ({
  command: "project.make",
  input: {
    id,
    title,
    ...(under === undefined ? {} : { under }),
    ...(before === undefined ? {} : { before }),
  },
});

/** A folder given to a project or a task, with the owners inside the old one it takes along. */
const folderSet = (
  kind: "project" | "task",
  owner: string,
  path: string,
  carry: { carry?: string[] } = {},
): TreeCommand => ({
  command: `${kind}.folder_set`,
  input: { node: owner, path, ...carry },
});

/** A project's or a task's folder cleared. */
const folderClear = (kind: "project" | "task", owner: string): TreeCommand => ({
  command: `${kind}.folder_clear`,
  input: { node: owner },
});

async function folderWrite(
  call: Call,
  action: string,
  given: string | undefined,
): Promise<unknown> {
  const { input } = call;
  const facts = bindFacts(call);
  let stored: Folder | undefined;
  if (given !== undefined) {
    const form = storedForm(given, facts.home, facts.platform);
    if (typeof form === "string") throw folderRefused("folder", form);
    stored = form;
  }
  const reader = readerOf(call.space);
  let names: GroupNames;
  try {
    names = await readGroupNames(reader);
  } catch (error) {
    throw storageFailure(error);
  }

  if (action === "add_project") {
    const folder = must(stored);
    const name =
      typeof input["project"] === "string" && input["project"].trim() !== ""
        ? input["project"].trim()
        : folderName(folder.absolute, facts.platform);
    if (name === undefined) {
      throw invalid("project", "A drive or a root has no name to give the project", "Name it.");
    }
    const projectId = newId("p");
    const read = await bindRead(call, "project", projectId);
    const also = await projectFolderChecked(facts, projectId, folder, read);
    const commands: TreeCommand[] = [];
    let area: string | undefined;
    const parent = typeof input["under"] === "string" ? input["under"].trim() : undefined;
    if (parent !== undefined && (parseTaskRef(parent) !== undefined || isId(parent, "t"))) {
      throw invalid(
        "under",
        "A project goes in a project or at the top",
        'Name a project, or "space".',
      );
    }
    if (parent !== undefined && parent.toLowerCase() !== "space") {
      // As the project's area was: one name at the top that none has is made there; a deeper
      // path is found, never made.
      const tree = await treeProjectsOf(call);
      const to = projectToCreate(tree.projects, tree.space.id, parent, faceOf(call), {
        field: "under",
        create: false,
      });
      if ("exists" in to) area = to.exists.id;
      else if (to.under === tree.space.id && to.above.length === 0) {
        area = newId("p");
        commands.push(projectMade(area, to.title));
      } else {
        lookupProject(tree.projects, tree.space.id, parent, "under", faceOf(call));
      }
    }
    // A project of this name under this one that has the folder already is the one asked for. The
    // request writes nothing, and its receipt keeps the project the call found.
    const same = also.find(
      (p) =>
        fold(p.name) === fold(name) &&
        (names.projects.find((n) => n.id === p.project)?.area ?? undefined) === area,
    );
    if (same !== undefined) {
      const exists = { id: same.project, folder: same.stored };
      return answerOf(call, await submit(call, { commands: [] }, { answer: { action, exists } }));
    }
    commands.push(
      projectMade(projectId, name, area),
      folderSet("project", projectId, folder.stored),
    );
    const result = await submit(
      call,
      { commands },
      { answer: { action, project: projectId, folder: folder.stored, ...alsoOf(also) } },
    );
    const at = commands.length - 1;
    await markersAfter(
      call,
      [{ at, kind: "project", owner: projectId, path: folder.stored }],
      result,
    );
    return answerOf(call, result);
  }

  // set or clear, on a project or a task. The writer resolves a task's reference.
  const owner: { kind: "project" | "task"; id: string } =
    typeof input["project"] === "string"
      ? { kind: "project", id: await projectAt(call, input["project"], "project") }
      : { kind: "task", id: String(input["task"]) };
  let move = NO_MOVE;
  let also: readonly ProjectFolderRow[] = [];
  if (action === "set") {
    const folder = must(stored);
    if (owner.kind === "project") {
      also = await projectFolderChecked(
        facts,
        owner.id,
        folder,
        await bindRead(call, "project", owner.id),
      );
    } else {
      const problem = await checkFolder(folder, facts);
      if (problem !== undefined) throw folderRefused("folder", problem);
    }
    move = await folderMove(call, facts, owner, folder);
  }
  const sent =
    action === "set"
      ? folderSet(owner.kind, owner.id, must(stored).stored, carryOf(move))
      : folderClear(owner.kind, owner.id);
  const cleared = action === "clear" ? await clearedOf(call, owner) : undefined;
  const result = await submit(call, sent, {
    // A task's refusal is of the task as the caller named it (in the Trash, finished).
    ...(owner.kind === "task" ? { task: owner.id } : {}),
    answer: {
      action,
      owner,
      ...(action === "set" ? { folder: must(stored).stored } : {}),
      ...stayedOf(move),
      ...alsoOf(also, move, stored?.stored),
    },
  });
  const marks: FolderMark[] =
    action === "set"
      ? [{ at: 0, kind: owner.kind, owner: owner.id, path: must(stored).stored }]
      : [];
  await markersAfter(call, marks, result, { cleared });
  return answerOf(call, result);
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new AppError({ code: "internal", message: "A value is missing." });
  return value;
}

/** What organize's write did, by its action, when it changed the group. */
const GROUP_DONE: Readonly<Record<string, string>> = {
  create: "created",
  rename: "renamed",
  move: "moved",
  archive: "archived",
  unarchive: "unarchived",
  set_folder: "folder_set",
  clear_folder: "folder_cleared",
};

/** The list a call reads: archived groups when it asks, and a page its face shows whole. */
function listScope(
  caller: Caller,
  archived: boolean,
  extra: Record<string, unknown> = {},
): ListScope {
  const { shows } = caller;
  return {
    archived,
    ...(shows === undefined
      ? {}
      : { shows: (page: Record<string, unknown>) => shows("group.manage", { ...page, ...extra }) }),
  };
}

/** organize's `folder` as given: only create and set_folder take one, and set_folder needs it. */
function folderGiven(input: Record<string, unknown>, action: string): string | undefined {
  const given = typeof input["folder"] === "string" ? input["folder"] : undefined;
  if (given !== undefined && action !== "create" && action !== "set_folder") {
    throw invalid("folder", `Action ${action} takes no folder`);
  }
  if (action === "set_folder" && given === undefined) {
    throw invalid(
      "folder",
      "Required to set_folder",
      'Give "cwd", an absolute folder or one under ~.',
    );
  }
  return given;
}

/**
 * A group's change refused without a base, or changed since the caller's read: what to read
 * again is the list, in the caller's words.
 */
function groupHints(face: Face): Record<"BASE_REQUIRED" | "conflict", string> {
  const tool = way(face, "group.manage", "list");
  const base =
    tool === undefined
      ? "List the projects again."
      : face === "mcp"
        ? `List the projects with ${tool} action list, then send base: the as_of of that list.`
        : `List the projects: ${tool}. If your change still holds, run the command again with --base and the as_of that list prints.`;
  return { BASE_REQUIRED: base, conflict: groupConflict(face) };
}

/** A group changed since the caller's read: what to read again is the list, in the caller's words. */
function groupConflict(face: Face): string {
  const tool = way(face, "group.manage", "list");
  const read =
    tool === undefined
      ? "Read the projects again"
      : face === "mcp"
        ? `List the projects again with ${tool} action list`
        : `List the projects again: ${tool}`;
  return forFace(face, `${read}. ${SEND_AGAIN}`, () => `${read}. ${AGAIN}`);
}

/** The project a new one goes just above, by the path or ID `before` names. */
const besideOf = (
  call: Call,
  projects: readonly TreeProject[],
  space: string,
): string | undefined =>
  typeof call.input["before"] === "string"
    ? lookupProject(projects, space, call.input["before"], "before", faceOf(call)).id
    : undefined;

/**
 * organize's writes on a tree space, each one of the tree's own commands: create a project at any
 * depth (the new levels above it too), rename one, move one with everything under it to another
 * project or to the top, archive and unarchive one. A project that exists is `no_change` for
 * create, and nothing is written.
 */
async function treeGroupWrite(call: Call, action: string): Promise<unknown> {
  const { input } = call;
  const to = typeof input["to"] === "string" ? input["to"].trim() : undefined;
  if ((action === "rename" || action === "move") && (to === undefined || to === "")) {
    throw invalid(
      "to",
      `Required to ${action}`,
      action === "move" ? 'Name the project it goes in, or "space".' : undefined,
    );
  }
  const folder = folderGiven(input, action);
  const facts = folder === undefined ? undefined : bindFacts(call);
  const bound =
    folder === undefined || facts === undefined
      ? undefined
      : { facts, folder: folderOf(call, folder, "folder", facts) };
  const read = await treeProjectsOf(call);
  if (bound !== undefined || action === "clear_folder") {
    return treeFolderWrite(call, action, read, bound);
  }
  const { projects } = read;
  const space = read.space.id;
  const given = String(input["path"]);
  const archived = input["archived"] === true;
  let id: string;
  let sent: TreeCommand;
  if (action === "create") {
    const made = projectToCreate(projects, space, given, faceOf(call));
    if ("exists" in made) {
      // Nothing is written, and the request keeps its receipt, so a retry after an Undo makes
      // nothing again.
      const found = await submit(
        call,
        { commands: [] },
        {
          answer: {
            action,
            done: "no_change",
            group: { kind: "project", id: made.exists.id },
            ...(archived ? { archived: true } : {}),
          },
        },
      );
      return answerOf(call, found);
    }
    id = newId("p");
    const before = besideOf(call, projects, space);
    sent = {
      command: "project.create",
      input: {
        id,
        under: made.under,
        title: made.title,
        ...(made.above.length === 0 ? {} : { above: made.above }),
        ...(before === undefined ? {} : { before }),
      },
    };
  } else {
    id = lookupProject(projects, space, given, "path", faceOf(call)).id;
    if (action === "rename") {
      sent = { command: "project.set", input: { project: id, title: to } };
    } else if (action === "move") {
      const under =
        to?.toLowerCase() === "space"
          ? undefined
          : lookupProject(projects, space, to ?? "", "to", faceOf(call)).id;
      sent = {
        command: "project.move",
        input: { project: id, ...(under === undefined ? {} : { under }) },
      };
    } else {
      sent = { command: `project.${action}`, input: { project: id } };
    }
  }
  try {
    const result = await submit(call, sent, {
      answer: {
        action,
        done: GROUP_DONE[action] ?? "no_change",
        group: { kind: "project", id },
        ...(archived ? { archived: true } : {}),
      },
      hints: groupHints(faceOf(call)),
    });
    return await answerOf(call, result);
  } catch (error) {
    // The tree names where a project goes `under`, and its new name `title`; the caller named
    // either `to`.
    if (
      error instanceof AppError &&
      (error.data["field"] === "under" || error.data["field"] === "title")
    ) {
      throw new AppError({
        code: error.code,
        message: error.message,
        ...(error.hint === undefined ? {} : { hint: error.hint }),
        data: { ...error.data, field: "to", issues: [{ path: "to", message: error.message }] },
      });
    }
    throw error;
  }
}

/**
 * organize's folder writes on a tree space, as the page's folder dialog asks for them: a
 * project made with its folder here (the missing levels above it too), one that exists given its
 * first folder here, a folder changed with what is inside the old one, and a folder cleared.
 */
async function treeFolderWrite(
  call: Call,
  action: string,
  read: Awaited<ReturnType<typeof readTreeProjects>>,
  bound:
    { readonly facts: BindFacts & { readonly home: string }; readonly folder: Folder } | undefined,
): Promise<unknown> {
  const { input } = call;
  const { projects } = read;
  const space = read.space.id;
  const given = String(input["path"]);
  const archived = input["archived"] === true;
  /** The folder checked as a bind checks one, and the other projects that have it here. */
  const sharing = async (
    to: NonNullable<typeof bound>,
    project: string,
  ): Promise<ProjectFolderRow[]> => {
    const problem = await checkFolder(to.folder, to.facts);
    if (problem !== undefined) throw folderRefused("folder", problem);
    const others = projects.flatMap((p) => {
      const stored = read.folders.get(p.id);
      return stored === undefined || p.id === project
        ? []
        : [{ project: p.id, name: p.title, stored, archived: p.archived }];
    });
    return sharers(to.folder, others, to.facts);
  };
  const commands: TreeCommand[] = [];
  let id: string;
  let done = GROUP_DONE[action] ?? "no_change";
  let move = NO_MOVE;
  let also: readonly ProjectFolderRow[] = [];
  let cleared: Cleared | undefined;
  let there = false;
  /** The folder the write sets, or found there: what its answer says, on a retry too. */
  let folder = bound?.folder.stored;
  if (action === "create" && bound !== undefined) {
    const made = projectToCreate(projects, space, given, faceOf(call));
    if ("exists" in made) {
      id = made.exists.id;
      const here = read.folders.get(id);
      const os = osOf(bound.facts.platform);
      if (here !== undefined && folderKey(here, os) !== folderKey(bound.folder.stored, os)) {
        throw invalid(
          "folder",
          "The project has another folder here",
          "Change it with action set_folder and base.",
        );
      }
      // The folder is there already: nothing is written, and the request keeps its receipt, so a
      // retry after the folder was cleared sets nothing again.
      there = here !== undefined;
      done = there ? "no_change" : "folder_set";
      folder = here ?? folder;
    } else {
      let above = made.under === space ? undefined : made.under;
      id = newId("p");
      const before = besideOf(call, projects, space);
      for (const [k, title] of [...made.above, made.title].entries()) {
        const last = k === made.above.length;
        const level = last ? id : newId("p");
        commands.push(projectMade(level, title, above, last ? before : undefined));
        above = level;
      }
    }
    if (!there) {
      also = await sharing(bound, id);
      commands.push(folderSet("project", id, bound.folder.stored));
    }
  } else {
    id = lookupProject(projects, space, given, "path", faceOf(call)).id;
    if (bound === undefined) {
      cleared = await clearedOf(call, { kind: "project", id });
      commands.push(folderClear("project", id));
    } else {
      also = await sharing(bound, id);
      move = await folderMove(call, bound.facts, { kind: "project", id }, bound.folder);
      commands.push(folderSet("project", id, bound.folder.stored, carryOf(move)));
    }
  }
  const result = await submit(
    call,
    { commands },
    {
      answer: {
        action,
        done,
        group: { kind: "project", id, ...(folder === undefined ? {} : { folder }) },
        ...(archived ? { archived: true } : {}),
        ...stayedOf(move),
        ...alsoOf(also, move, bound?.folder.stored),
      },
      hints: groupHints(faceOf(call)),
    },
  );
  const set = commands.at(-1)?.command === "project.folder_set" && bound !== undefined;
  const marks: FolderMark[] = set
    ? [{ at: commands.length - 1, kind: "project", owner: id, path: bound.folder.stored }]
    : [];
  await markersAfter(call, marks, result, { cleared });
  return answerOf(call, result);
}

/** organize's list on a tree space: every project in tree order, or the one `path` names with all under it. */
async function treeGroupListed(call: Call): Promise<unknown> {
  const { input } = call;
  let read;
  try {
    read = await treeGroupsHere(call, readerOf(call.space));
  } catch (error) {
    throw storageFailure(error);
  }
  const only =
    typeof input["path"] === "string"
      ? lookupProject(read.projects, read.space.id, input["path"], "path", faceOf(call)).id
      : undefined;
  const cursor = input["cursor"];
  return treeGroupList(read, {
    ...treeScope(call.caller, input["archived"] === true),
    ...(only === undefined ? {} : { only }),
    ...(typeof cursor === "string" ? { after: treeAfter(cursor, read.space.id) } : {}),
  });
}

/** A tree list's archived projects when asked, and a page its face shows whole. */
function treeScope(caller: Caller, archived: boolean, extra: Record<string, unknown> = {}) {
  const { shows } = listScope(caller, archived, extra);
  return { archived, ...(shows === undefined ? {} : { shows }) };
}

/** The place a tree list's cursor names, in the list of `space`, whose list gave it. */
function treeAfter(cursor: string, space: string): TreePlace {
  const [from, ...parts] = cursor.split(".");
  const id = parts.at(-1);
  const positions = parts.slice(0, -1);
  if (!GROUP_CURSOR.test(cursor) || id === undefined || !isId(id, "p") || positions.length === 0) {
    throw invalid("cursor", "The cursor is damaged", "Start the list again without a cursor.");
  }
  if (from !== space) {
    throw invalid(
      "cursor",
      "The cursor is from another space's list",
      "Start the list again without a cursor, or pass it with the space it came from.",
    );
  }
  return { positions, id };
}

/** A tree space's projects with each one's folder here and the repository in it. */
async function treeGroupsHere(view: View, reader: WorkerConnection): Promise<TreeGroups> {
  const read = await readTreeProjectList(reader, view.host.machine.id);
  const platform = view.host.platform ?? process.platform;
  const folders = await Promise.all(
    [...read.folders].map(async ([project, stored]) => {
      const open = openPath(stored, view.host.home, platform);
      const repo = open === undefined ? undefined : await repoName(open, platform);
      return [project, { stored, ...(repo === undefined ? {} : { repo }) }] as const;
    }),
  );
  return { space: read.space, projects: read.projects, folders: new Map(folders) };
}

/** What organize's write did on a tree space, with the list as it is now. */
async function treeGroupAnswer(
  view: View,
  said: {
    readonly action: string;
    readonly as_of: string;
    readonly result: string;
    readonly id: string;
    readonly archived: boolean;
    readonly replayed?: boolean;
  },
  stored?: WriteResult,
): Promise<Record<string, unknown>> {
  const read = await now(view, (reader) => treeGroupsHere(view, reader));
  const byId = new Map(read?.projects.map((p) => [p.id, p]));
  const projects = read?.projects ?? [];
  const self = byId.get(said.id);
  const path = self === undefined ? undefined : projectPath(projects, self);
  let archivedIn: string | undefined;
  for (let p = byId.get(self?.parent ?? ""); p !== undefined; p = byId.get(p.parent)) {
    if (p.archived) {
      archivedIn = projectPath(projects, p);
      break;
    }
  }
  // A folder write says the folder it set or found, as it was decided; another write, the folder now.
  const recorded = (stored?.answer?.["group"] as { folder?: string } | undefined)?.folder;
  const folder =
    recorded !== undefined || said.action.endsWith("_folder")
      ? recorded
      : read?.folders.get(said.id)?.stored;
  const titles =
    read === undefined ? undefined : new Map(read.projects.map((p) => [p.id, p.title]));
  // A folder write's record: the other projects with the folder, each by its name now.
  const ids = stored?.answer?.["also"];
  const also = (Array.isArray(ids) ? ids : []).flatMap((id) => {
    const name = titles?.get(String(id));
    return name === undefined ? [] : [{ id: String(id), name }];
  });
  const answer = {
    action: said.action,
    as_of: said.as_of,
    result: said.result,
    project: {
      id: said.id,
      ...(path === undefined ? {} : { path }),
      ...(self === undefined ? {} : { name: self.title }),
      ...(folder === undefined ? {} : { folder }),
      ...(archivedIn === undefined ? {} : { archived_in: archivedIn }),
    },
    ...(also.length === 0 ? {} : { also }),
    ...(stored === undefined ? {} : movedOf(stored, titles)),
    ...(said.replayed === true ? { replayed: true } : {}),
  };
  // A write whose list could not be read leaves it out: never part of it shown as whole.
  return {
    ...(read === undefined
      ? {}
      : treeGroupList(read, treeScope(view.caller, said.archived, answer))),
    ...answer,
  };
}

/** Which groups an organize list holds, and where its page starts. */
interface ListScope {
  /** Archived groups too. */
  readonly archived: boolean;
  /** One area with its projects; with `project`, that project alone under its area, if any. */
  readonly only?: { readonly area?: string | undefined; readonly project?: string | undefined };
  /** The place in the list's order after which the page starts: the cursor of the page before. */
  readonly after?: Place;
  /** Whether the caller's face shows a page whole (Caller.shows): a page holds what it shows. */
  readonly shows?: ((page: Record<string, unknown>) => boolean) | undefined;
}

/**
 * A place in the list's order: an area's position and ID, or none for the projects without an
 * area, which come after every area; then a project's position and ID, or none for the area
 * itself, which comes before its projects.
 */
interface Place {
  readonly area?: readonly [string, string];
  readonly project?: readonly [string, string];
}

/**
 * The keys the `preferences` tool shows, sorted: the registry's space keys whose value
 * is one of the tool's kinds, a word, a whole number, true or false, or a list of keys. An object
 * has no form in the schema grammar's outputs yet, and a machine key lives in machine.toml.
 */
const TOOL_PREFERENCES: readonly PreferenceSpec[] = PREFERENCES.filter(
  (p) =>
    p.scope === "space" &&
    (p.shape.type === "enum" ||
      p.shape.type === "boolean" ||
      p.shape.type === "integer" ||
      p.shape.type === "text" ||
      (p.shape.type === "list" && p.shape.item.type === "text") ||
      isKeyList(p.shape)),
).toSorted((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

/** The declarations `keys` names: exact keys or prefixes ending in `.*`, else all. */
function prefsAsked(keys: unknown, shown: readonly PreferenceSpec[]): PreferenceSpec[] {
  if (!Array.isArray(keys) || keys.length === 0) return [...shown];
  const wanted = new Set<string>();
  (keys as string[]).forEach((key, k) => {
    const prefix = key.endsWith(".*") ? key.slice(0, -1) : undefined;
    const found = shown.filter((p) =>
      prefix === undefined ? p.key === key : p.key.startsWith(prefix),
    );
    if (found.length === 0) throw unknownPref(`keys.${String(k)}`, key, shown);
    for (const p of found) wanted.add(p.key);
  });
  return shown.filter((p) => wanted.has(p.key));
}

/**
 * A key no declaration has. Keys are the product's own words, never stored text, so the closest
 * one may stand in the hint.
 */
function unknownPref(path: string, key: string, shown: readonly PreferenceSpec[]): AppError {
  const close = shown
    .map((p) => p.key)
    .find((name) => editDistance(name, key.toLowerCase(), 3) <= 3);
  return invalid(
    path,
    "No preference has this key",
    close === undefined
      ? "Call preferences with action describe for the keys."
      : `Did you mean ${close}?`,
  );
}

/**
 * Whether the caller may set the key here: a key this build lets be set, by its
 * writers, and only for a caller who may set at all (user-only.ts).
 */
const prefWritable = (p: PreferenceSpec, principal: Principal): boolean =>
  userOnlyIn("prefs.manage", { action: "set" }, principal.audience) === undefined &&
  !FIXED_PREFERENCES.has(p.key) &&
  mayWrite(p, principal.actorKind);

/**
 * A value as the caller gave it, in its key's form: the command line gives one text, so a list is
 * keys separated by commas, a number its digits and a switch true or false. A list of named items
 * given as names keeps what `current` says of each name that stays: a person who reorders or adds
 * levels by name keeps every time and line. A new name that one move renames a level to takes that
 * level's time and line. Undefined when it does not fit the key.
 */
function prefValueOf(
  p: PreferenceSpec,
  given: unknown,
  current: PrefValue | null,
  moves: readonly EffortMove[] = [],
): PrefValue | undefined {
  let value: unknown = given;
  const { shape } = p;
  if (typeof given === "string") {
    const text = given.trim();
    if (shape.type === "list") {
      value = text
        .split(",")
        .map((key) => key.trim())
        .filter((key) => key !== "");
    } else if (shape.type === "integer" && /^-?[0-9]{1,15}$/.test(text)) {
      value = Number(text);
    } else if (shape.type === "boolean" && (text === "true" || text === "false")) {
      value = text === "true";
    }
  }
  if (isKeyList(shape) && Array.isArray(value)) {
    const items: readonly unknown[] = Array.isArray(current) ? current : [];
    const known = (key: unknown) => items.find((item) => (item as { key?: unknown }).key === key);
    const kept = new Set(scaleKeysOf(value));
    const renamed = (name: string): object | undefined => {
      const into = moves.filter((move) => move.to === name);
      const from = into.length === 1 && !kept.has(into[0]?.from ?? "") ? into[0]?.from : undefined;
      const level = from === undefined ? undefined : known(from);
      return level === undefined ? undefined : { ...(level as object), key: name };
    };
    value = value.map((item: unknown) =>
      typeof item === "string" ? (known(item) ?? renamed(item) ?? { key: item }) : item,
    );
  }
  return fitsShape(shape, value) ? (value as PrefValue) : undefined;
}

/** The one preference whose change moves tasks with it, and joins the undo stack. */
const EFFORT_SCALE_KEY = "tasks.effort_scale";

/** A key's new value, checked, and where the caller gave it. */
interface PrefChange {
  readonly p: PreferenceSpec;
  readonly value: PrefValue | null;
  readonly path: string;
  readonly moves?: EffortMove[];
}

/**
 * `set`: the keys' new values through `pref.set`, in one request. None is a step
 * on the person's undo stack: setting the earlier value again changes it back. The answer says
 * what changed.
 */
async function prefsSet(call: Call): Promise<unknown> {
  const items = (call.input["set"] ?? []) as {
    key: string;
    value?: unknown;
    reset?: boolean;
    moves?: EffortMove[];
  }[];
  if (items.length === 0) throw invalid("set", "Required to set", "Give a key and its new value.");
  const reader = readerOf(call.space);
  const before = await readSpacePreferences(reader).catch((error: unknown) => {
    throw storageFailure(error);
  });
  const changes = items.map((item, k): PrefChange => {
    const path = `set.${String(k)}`;
    const p = TOOL_PREFERENCES.find((spec) => spec.key === item.key);
    if (p === undefined) throw unknownPref(`${path}.key`, item.key, TOOL_PREFERENCES);
    if (FIXED_PREFERENCES.has(p.key)) {
      throw invalid(`${path}.key`, "This setting is fixed in this build");
    }
    if (!prefWritable(p, call.principal)) {
      throw invalid(`${path}.key`, "Not a key this caller changes");
    }
    if (item.moves !== undefined && p.key !== EFFORT_SCALE_KEY) {
      throw invalid(`${path}.moves`, "Only the effort levels move tasks");
    }
    const moves = item.moves === undefined ? {} : { moves: item.moves };
    const reset = item.reset === true;
    if (reset === (item.value !== undefined)) {
      throw invalid(
        `${path}.value`,
        reset ? "Give a value or reset, not both" : "Required to set",
        "Give the new value, or reset to put the key back to its default.",
      );
    }
    if (reset) return { p, value: null, path, ...moves };
    const now = before.reads.get(p.key)?.value ?? p.default;
    const value = prefValueOf(p, item.value, now, item.moves);
    if (value === undefined) {
      const meantReset = String(item.value).trim().toLowerCase() === "null";
      throw invalid(
        `${path}.value`,
        "Not a value of this key",
        `It takes ${shapeText(p.shape)}.${meantReset ? " reset puts it back to its default." : ""}`,
      );
    }
    if (p.key === "tasks.effort_scale") {
      const held = effortKeys(now) ?? [];
      const long = (effortKeys(value) ?? []).find((name) => !effortNamesFit([name], held));
      if (long !== undefined) {
        throw invalid(
          `${path}.value`,
          `A new level's name has at most ${String(EFFORT_NAME_MAX)} characters`,
          "Give it a shorter name: it shows whole in the row and the card.",
        );
      }
    }
    return { p, value, path, ...moves };
  });
  for (const { p, path } of changes) {
    if (before.reads.get(p.key)?.state === "newer") {
      throw invalid(
        `${path}.key`,
        "A newer build wrote this setting, so this build only reads it",
        `Change it with the newer build, or update ${PRODUCT_NAME} here.`,
      );
    }
  }
  // Each key from the value it had to the one it is given, as the answer says it if the writer
  // changes that key: kept with the request, so a replay says what changed then.
  const sets = changes.map(({ p, value }) => ({
    key: p.key,
    from: before.reads.get(p.key)?.value ?? p.default,
    to: value ?? p.default,
  }));
  let result;
  try {
    result = await submit(
      call,
      {
        commands: changes.map(({ p, value, moves }) => ({
          command: "pref.set",
          input: { key: p.key, value, ...(moves === undefined ? {} : { moves }) },
        })),
      },
      {
        ...(call.input["dry_run"] === true ? { dryRun: true } : {}),
        answer: { changed: sets },
        // Each change is one command of one slot, in the order of `set`.
        pathOf: (i, field) => {
          const path = changes[i]?.path;
          return path === undefined || field === undefined ? path : `${path}.${field}`;
        },
        hints: {
          conflict:
            "It changed since you read it: read it again, make your change to what it holds now, and set it again.",
        },
      },
    );
  } catch (error) {
    throw sizesHeld(error) ?? error;
  }
  return answerOf(call, result);
}

/**
 * The writer's refusal of a change of levels that drops sizes tasks hold, without a move, in the
 * person's words: each size with how many tasks hold it, and the move that takes them along.
 */
function sizesHeld(error: unknown): AppError | undefined {
  const held = error instanceof AppError ? error.data["holders"] : undefined;
  if (!(error instanceof AppError) || !Array.isArray(held) || held.length === 0) return undefined;
  return new AppError({
    code: "invalid_input",
    ...sizesHeldText(held as EffortHeld[]),
    data: error.data,
  });
}

/** A scale's keys from its value: a list of keys, or of `{key}` objects. */
const scaleKeysOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map((item: unknown) =>
        typeof item === "string" ? item : String((item as { key?: unknown }).key),
      )
    : [];

/** One key's row: its value as the registry reads it (the default unless it fits). */
function prefRow(
  p: PreferenceSpec,
  action: string,
  read: PreferenceRead | undefined,
  principal: Principal,
  held?: Awaited<ReturnType<typeof readEffortHeld>>,
): Record<string, unknown> {
  const value = read?.value ?? p.default;
  const fallback = p.default;
  return {
    key: p.key,
    ...(action === "describe" ? { summary: p.summary, shape: shapeText(p.shape) } : {}),
    ...(action === "get" ? { value, is_default: samePrefValue(value, fallback) } : {}),
    default: fallback,
    writable: prefWritable(p, principal) && read?.state !== "newer",
    ...(FIXED_PREFERENCES.has(p.key) ? { fixed: true } : {}),
    ...(action === "get" && p.key === EFFORT_SCALE_KEY && held !== undefined ? { held } : {}),
  };
}

/**
 * The commit an undo or redo names, checked here: a malformed one depends on the input alone, so
 * it is refused before the writer and stores nothing.
 */
function namedCommit(input: Record<string, unknown>): { commit?: Id<"op"> } {
  const commit = input["commit"];
  if (commit === undefined) return {};
  if (!isId(commit, "op")) {
    throw invalid("commit", "Expected a change's commit ID", "Copy it from the change's history.");
  }
  return { commit };
}

/** A conflict's `reason` when an undo with `check_script` found a newer change by a script. */
const SCRIPT_CHANGE_AFTER = "script_change_after";

/**
 * `check_script`: the person's newest change is older than a change a script of theirs made, which
 * no undo reaches. Undoing now would take back the older change, which is rarely what someone who
 * just ran a script and then `undo` means, so nothing is undone and the conflict names both: the
 * change that would be undone (its commit, which a confirmed undo passes) and the script's. A
 * retry of an undo that applied finds its receipt and replays it instead.
 */
async function refuseBehindScript(call: Call): Promise<void> {
  const reader = readerOf(call.space);
  const { principal } = call;
  let found;
  try {
    const stored = await readReceipt(reader, {
      scope_id: principal.scope,
      request_id: String(call.input["request_id"]),
    });
    if (receiptResult(stored).found) return;
    const target = await readUndoTarget(reader, await actorOf(writerOf(call.space), principal));
    if (target === undefined) return;
    const scripted = await readScriptChange(reader, {
      scope: principalOf("cli-script", call.host.machine.id).scope,
      undone: target.commit,
      seq: Number.MAX_SAFE_INTEGER,
    });
    if (scripted === undefined) return;
    found = { target, scripted };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw storageFailure(error);
  }
  const { target, scripted } = found;
  throw new AppError({
    code: "conflict",
    message: `A script changed ${scripted.task} after your newest change, so nothing was undone: an undo now would take back your older change${target.tasks.length === 0 ? "" : ` to ${target.tasks.join(", ")}`}.`,
    hint: "Undo it anyway with --yes, or leave it.",
    data: {
      reason: SCRIPT_CHANGE_AFTER,
      commit: target.commit,
      ...(target.change === undefined ? {} : { change: target.change }),
      tasks: target.tasks,
      task_count: target.count,
      script_change: scripted,
    },
  });
}

/** The search cursors of one service run: a restart drops them with the host. */
const searchCursors = new WeakMap<OpsHost, SearchCursors>();

function cursorsOf(host: OpsHost): SearchCursors {
  let cursors = searchCursors.get(host);
  if (cursors === undefined) {
    cursors = new SearchCursors(host.now ?? Date.now);
    searchCursors.set(host, cursors);
  }
  return cursors;
}

/** The `since` of a changes section: 24h, 7d or an ISO time, in milliseconds. */
/** The request ID of a click's over-budget note: derived, so a repeated click replays it. */
function noteRequestOf(requestId: string): string {
  const digest = createHash("sha256")
    .update(`launch-note\n${requestId}`, "utf8")
    .digest("base64url");
  return `launch-note-${digest.slice(0, 40)}`;
}

/**
 * A launch intent as `launch.open` returns it: IDs, states, instants and fixed codes only, with
 * what its click left out as recorded then.
 */
function launchReceipt(intent: LaunchIntent): Record<string, unknown> {
  const leftOut = leftOutOf(intent.evidence);
  return {
    id: intent.id,
    reference: intent.reference,
    instance: intent.instance,
    route: intent.route,
    state: intent.state,
    ...(intent.reason === null ? {} : { reason: intent.reason }),
    ...(leftOut.length === 0 ? {} : { left_out: leftOut }),
    at: { ...intent.at },
  };
}

/** Why a click opened nothing, as a registry error: a fixed reason word, no path or command. */
/** At most this many notes the user addressed to agents are read for a pack; it counts the rest. */
const PACK_NOTES = 200;

/** A level of get_task's trail, as far as the pack reads it: the user's instructions there. */
interface InstructedLevel {
  readonly kind?: unknown;
  readonly id?: unknown;
  readonly for_agents?: { readonly text: string; readonly at: string };
  readonly instructions?: readonly {
    readonly by: string;
    readonly at: string;
    readonly text: string;
    readonly for_agents?: true;
  }[];
  readonly instructions_more?: number;
}

/** A level above the task as the pack takes it: what get_task shows of it as the user's. */
function packLevel(level: InstructedLevel): PackLevel {
  const day = (at: string): string => at.slice(0, 10);
  return {
    on: level.kind === "space" ? "the space" : String(level.id),
    ...(level.for_agents === undefined
      ? {}
      : { text: { day: day(level.for_agents.at), text: level.for_agents.text } }),
    notes: (level.instructions ?? [])
      .filter((note) => note.for_agents === true && note.by === "user")
      .map((note) => ({ day: day(note.at), text: note.text })),
    more: level.instructions_more ?? 0,
  };
}

/**
 * What the context pack takes of a task, from one read: its row, the notes the user
 * addressed to agents (oldest first), the user's instructions on the levels above it (`trail`,
 * as get_task reads them), its sources and its newest log entries. The pack holds no related
 * learnings yet.
 */
function packOf(read: TaskRead, trail: readonly InstructedLevel[]): PackContent {
  const row = taskRow(read.row, read.space.refPrefix);
  const due = row["due"];
  const day = (at: string): string => at.slice(0, 10);
  const optional = (value: unknown): string | undefined =>
    typeof value === "string" && value !== "" ? value : undefined;
  return {
    status: String(row["status"]),
    priority: Number(row["priority"]),
    under: optional(row["under"]),
    due:
      typeof due === "string"
        ? due
        : typeof due === "object" && due !== null
          ? `${String((due as { at: unknown }).at)} ${String((due as { tz: unknown }).tz)}`
          : undefined,
    brief: optional(text(read.row["brief"])),
    description: optional(text(read.row["description"])),
    instructions: read.instructions
      .map(noteOf)
      .reverse()
      .map((note) => ({ day: day(note.at), text: note.text })),
    instructionsTotal: read.counts.instructions,
    above: trail.map(packLevel),
    sources: read.sources.map(sourceOf).map((s) => ({
      kind: s.kind,
      title: s.title,
      key: s.key,
      who: s.who,
    })),
    learnings: [],
    log: read.log.map(logOf).map((e) => ({
      day: day(e.at),
      kind: e.kind,
      author: e.author,
      text: e.text,
    })),
    logTotal: read.counts.log,
  };
}

/**
 * A launch whose folder's marker is gone or names other owners (marker.ts), as the person reads
 * it: whose the folder is instead, by a project's name, a task's reference or another space's
 * name, and the way on. The folder is named as the space stores it.
 */
async function unmarkedError(call: Call, error: LaunchFolderUnmarked): Promise<AppError> {
  const whose = error.of === "project" ? "this task's project" : "this task";
  const space = call.space.id;
  const names: string[] = [];
  let groups: GroupNames | undefined;
  for (const owner of error.owners.slice(0, 3)) {
    if (owner.space !== space) {
      const other = call.host.spaces().find((s) => s.id === owner.space)?.name;
      names.push(other === undefined ? "another space" : `the space ${other}`);
      continue;
    }
    if (owner.kind === "project") {
      groups ??= await readGroupNames(readerOf(call.space)).catch(() => undefined);
      const name = groups?.projects.find((p) => p.id === owner.id)?.title;
      names.push(name === undefined ? "another project" : `the project ${name}`);
    } else {
      const ref = await readTaskRef(readerOf(call.space), owner.id).catch(() => undefined);
      names.push(ref === undefined ? "another task" : `the task ${ref}`);
    }
  }
  const why =
    error.reason === "marker_missing"
      ? `The folder has no ${PRODUCT_NAME} marker`
      : names.length === 0
        ? `The folder's ${PRODUCT_NAME} marker cannot be read`
        : `The folder's ${PRODUCT_NAME} marker names ${[...new Set(names)].join(", ")}`;
  return new AppError({
    code: "invalid_input",
    message: `${why}, so it may not be the folder set for ${whose}. Nothing was started.`,
    hint: `To use this folder and mark it, open it again with --mark-folder. Or give ${whose} another folder.`,
    data: {
      field: "task",
      reason: error.reason,
      folder: error.folder,
      of: error.of,
      ...(names.length === 0 ? {} : { owners: [...new Set(names)] }),
    },
  });
}

export function launchError(error: unknown): unknown {
  if (error instanceof LaunchUnavailable) {
    if (error.reason === "default_space") {
      return new AppError({
        code: "invalid_input",
        message: `This agent app works only in your default space${error.works === undefined ? "" : `, ${error.works}`}, so it could not find this task here. Nothing was started.`,
        hint: "Open it in Claude Code, Codex or T3 Code, which work in every space.",
        data: {
          field: "instance",
          reason: error.reason,
          ...(error.works === undefined ? {} : { space: error.works }),
        },
      });
    }
    const said = (() => {
      switch (error.reason) {
        case "not_set_up":
          return {
            message: "This instance is not set up on this computer.",
            hint: `Run ${CLI_NAME} setup instances for the ones you can add.`,
          };
        case "other_machine":
          return { message: "This task's folder is on another computer." };
        case "not_for_space":
          return {
            message: NOT_FOR_SPACE,
            hint: "Add this space to its spaces in machine.toml, or open the task with another instance.",
          };
        case "no_terminal":
          return {
            message: "No terminal can open this instance here. Nothing was started.",
            hint: `Run ${CLI_NAME} doctor to see which terminal it would use.`,
          };
        case "own_home":
          return {
            message:
              "Only a terminal opens this instance with the account chosen for it, and none can start here. Nothing was started.",
            hint: `Run ${CLI_NAME} doctor to see which terminal it would use.`,
          };
        case "t3":
          return {
            message: error.t3 === undefined ? "T3 Code cannot open it." : T3_TEXT[error.t3],
          };
        default:
          return { message: "This instance cannot open the task here." };
      }
    })();
    return new AppError({
      code: "invalid_input",
      ...said,
      data: {
        field: "instance",
        reason: error.reason,
        ...(error.t3 === undefined ? {} : { t3: error.t3 }),
      },
    });
  }
  if (error instanceof LaunchFolderUnavailable) {
    const { reason, folder } = error;
    return new AppError({
      code: "invalid_input",
      message:
        reason === "path_missing"
          ? "Folder not found on this computer."
          : reason === "not_a_directory"
            ? "The task's folder is a file on this computer, not a folder."
            : reason === "not_answering"
              ? "The task's folder did not answer in time."
              : "This task's folder cannot be used on this computer.",
      ...(folder === undefined
        ? {}
        : {
            hint: "Connect the drive it is on, or give the task or its project another folder, then open it again.",
          }),
      data: { field: "task", reason, ...(folder === undefined ? {} : { folder }) },
    });
  }
  if (error instanceof LaunchWriterGone) return spaceUnavailable("not_served", true);
  if (error instanceof ExecutionRefused) {
    switch (error.code) {
      case "not_found":
        return new AppError({ code: "not_found", message: "The task or its place is gone." });
      case "request_id_reused":
        return new AppError({
          code: "request_id_conflict",
          message: "This request ID was used for another click.",
        });
      case "unavailable":
        return spaceUnavailable("not_served", true);
      default:
        return invalid("task", "The launch could not be recorded");
    }
  }
  return error;
}

function sinceOf(value: unknown, now: number): number {
  if (value === "7d") return now - 7 * 86_400_000;
  if (typeof value === "string" && value !== "24h") {
    const at = Date.parse(value);
    if (!Number.isNaN(at)) return at;
  }
  return now - 86_400_000;
}

/** The path of the project this connection's session was started on, if it has one. */
async function sessionPath(call: Call, reader: WorkerConnection): Promise<string | undefined> {
  const anchor = sessionIn(call)?.anchor;
  return anchor?.kind === "project" ? (await projectNamed(reader, anchor.id))?.path : undefined;
}

/** An instance or app word a connection may show: a key, never a sentence. */
const CLIENT_WORD = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * This connection's session: bound, with its task line and the notes from the user for agents on
 * it, or unbound. An MCP connection shows the instance and app its entry names.
 */
function sessionOf(
  call: Call,
  bound: { readonly ref: string; readonly instructions: number } | undefined,
  path: string | undefined,
): Record<string, unknown> {
  const { instance, app } = call.caller.client ?? {};
  const session = sessionIn(call);
  return {
    state: session === undefined ? "unbound" : "bound",
    ...(session === undefined || bound === undefined
      ? {}
      : { task: bound.ref, notes_for_agents: bound.instructions }),
    ...(session === undefined || session.anchor.kind === "task"
      ? {}
      : { on: session.anchor.kind === "space" ? "space" : session.anchor.id, ...pathOf({ path }) }),
    ...(instance !== undefined && CLIENT_WORD.test(instance) ? { instance } : {}),
    ...(app !== undefined && CLIENT_WORD.test(app) ? { app } : {}),
  };
}

/**
 * What a connection that is no session does next when tasks match the working folder exactly: with
 * one clear match it names that task on the calls that act on it, with several it asks. The folder itself never
 * chooses the task.
 */
function hereHint(
  here: readonly { readonly row: Row; readonly match: Match }[],
  prefix: string,
): string | undefined {
  const exact = here.filter((h) => h.match === "exact");
  const [only] = exact;
  if (exact.length === 1 && only !== undefined) {
    const ref = String(taskRow(only.row, prefix)["ref"]);
    return `One task matches this folder. If your work belongs to it, pass task ${ref} on the calls that act on it, and tell the user.`;
  }
  if (exact.length > 1) {
    return `${String(exact.length)} tasks match this folder. Ask the user which one, then pass its task on the calls that act on it.`;
  }
  return undefined;
}

/**
 * complete_task's library: an agent names the pages its work updated, or "nothing reusable", so it
 * weighs what a later task should know before it leaves. One that names neither still finishes, and
 * is told so: a finish is never lost at the end of the work. Every page it names is one the space shows. Returns the
 * warning for a finish that named nothing.
 */
/** The pages a finish says it updated, as given: references, or "nothing reusable". */
function libraryOf(given: unknown): readonly string[] | typeof NOTHING_REUSABLE | undefined {
  if (given === NOTHING_REUSABLE) return NOTHING_REUSABLE;
  if (!Array.isArray(given)) return undefined;
  return given[0] === NOTHING_REUSABLE ? NOTHING_REUSABLE : [...new Set(given as string[])];
}

/**
 * The outcome with the finish's pages below it, so whoever reads the outcome reads which pages the
 * agent says it updated. It is the outcome's own text: the person may edit it as the rest.
 */
function withLibrary(
  outcome: string | undefined,
  library: readonly string[] | typeof NOTHING_REUSABLE | undefined,
): string | undefined {
  if (library === undefined) return outcome;
  const line = `Library: ${library === NOTHING_REUSABLE ? NOTHING_REUSABLE : library.join(", ")}`;
  return outcome === undefined || outcome.trim() === ""
    ? line
    : `${outcome.trimEnd()}

${line}`;
}

async function checkLibrary(call: Call): Promise<string[]> {
  const library = call.input["library"];
  if (library === undefined) {
    return call.principal.audience === "agent" ? [NO_LIBRARY] : [];
  }
  const given = libraryOf(library);
  if (given === undefined || given === NOTHING_REUSABLE) return [];
  const reader = readerOf(call.space);
  for (const [i, ref] of (library as string[]).entries()) {
    const { row } = await readPageRow(reader, ref);
    if (row?.["shown"] !== 1 || row["deleted_at"] !== null) throw noPage(`library.${String(i)}`);
  }
  return [];
}

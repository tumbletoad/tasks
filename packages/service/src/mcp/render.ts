// The compact text of each tool's result and of every error. The text is the entry's rendering
// of the structured result that `op/call` returns, so every face reports the same outcome: the MCP
// contract suite holds the two equal. text.ts frames stored text and fits the budget.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import {
  FROM_THE_USER,
  LIBRARY_BUDGET,
  LIMITS,
  REQUEST_CHARS,
  PLACE_MAX,
  BYTES_PER_TOKEN,
  TRAIL_NOTES,
  findEntry,
  localClock,
  messageWithHint,
  resultTokens,
  type ErrorBody,
  type OutputOf,
} from "@ttasks/contracts";
import { listText, oneLine } from "../skills/index.ts";
import { act, NO_LIBRARY, TOOL_SURFACE, type Surface } from "../ops/errors.ts";
import { stayedWhy } from "../ops/folders.ts";
import { FILTERS_ARE, parseQuery, termsOf } from "../search/query.ts";
import { DATA_RULE, INSTRUCTIONS_RULE } from "./instructions.ts";
import { toolOf } from "./tools.ts";
import {
  clip,
  entryLines,
  fit,
  fitsWhole,
  floorTokens,
  fixed,
  wholeTokens,
  textLines,
  type Part,
  type Random,
  type Rendered,
} from "./text.ts";

/**
 * An error, with up to three candidate rows: room for a way on that names a command with its space
 * and for the value a conflict found, which is how an agent decides whether its change still holds.
 */
export const ERROR_TOKENS = 400;
/**
 * The first answer of `get_task` without sections: the task's digest and the trail above it
 * together. A target: the request and the user's texts for agents get room of their own above it.
 */
export const DIGEST_TOKENS = 2_500;

/**
 * The room a sections read gives the trail on top of its page, which fills its own budget: as
 * much as the trail needs up to TRAIL_TOKENS, and always its head lines and the user's texts for
 * agents above the task. The trial's trail of three levels, about 940 characters, takes about 630
 * by this estimate.
 */
export const TRAIL_TOKENS = 700;

type Status = OutputOf<"space.status">;
type TaskGet = OutputOf<"task.get">;

/** The fields of the task row (contracts' TaskRow) a line shows. */
interface RowLike {
  readonly ref: string;
  readonly title: string;
  readonly lifecycle: string;
  readonly status: string;
  readonly inbox: boolean;
  readonly priority: number;
  readonly effort?: string | undefined;
  readonly due?: string | { readonly at: string; readonly tz: string } | undefined;
  readonly under?: string | undefined;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** `2026-11-13 (Fri)` for an ISO date. */
function withWeekday(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  const name = WEEKDAYS[day];
  return name === undefined ? date : `${date} (${name})`;
}

function dueText(due: RowLike["due"]): string | undefined {
  if (due === undefined) return undefined;
  return typeof due === "string" ? withWeekday(due) : `${due.at} ${due.tz}`;
}

/** A level by its kind and key, as a header names it: the space has no key to show. */
const levelWords = (kind: string, key: string): string =>
  kind === "space" ? "the space" : `${kind} ${key}`;

const join = (...parts: (string | false | undefined)[]): string =>
  parts.filter((part): part is string => typeof part === "string" && part !== "").join(" · ");

/** One task as a list line: ref, state, priority, effort, due, title. Stored names: data only. */
function rowLine(row: RowLike): string {
  return join(
    row.ref,
    row.lifecycle !== "active" && row.lifecycle,
    // A finished task's status is the one it had: it waits for nothing now.
    row.lifecycle === "active" && row.status,
    `P${String(row.priority)}`,
    row.effort,
    row.due !== undefined && `due ${dueText(row.due) ?? ""}`,
    row.inbox && "new",
    clip(row.title, 200),
  );
}

/** What an acknowledgement is on, by name: data, beside the ID TTasks's own words give it. */
/**
 * That calls take `id`'s ID, where it is a project's that no path names alone (a slash in a name,
 * two siblings with one name, or a path longer than a place takes).
 */
const byIdOnly = (id: string): Part[] =>
  id.startsWith("p_") ? [fixed(`No path names ${id} alone: calls take its ID.`)] : [];

/** Project `id` by its path, `label: path` in a data block, or else that calls take its ID. */
const projectParts = (id: string, path: string | undefined, label = "On"): Part[] =>
  path === undefined ? byIdOnly(id) : [{ data: true, fixed: true, units: [[`${label}: ${path}`]] }];

const replayed = (result: { readonly replayed?: boolean | undefined }): string =>
  result.replayed === true ? " (replayed)" : "";

// ---------------------------------------------------------------------------------------------
// space.status

function sessionLine(session: Status["session"]): string {
  const on = session.on === "space" ? "the space" : session.on;
  const state =
    session.state === "bound" ? `bound to ${session.task ?? on ?? "a task"}` : "not bound";
  return `Session: ${join(
    state,
    session.instance !== undefined && `instance ${session.instance}`,
    session.app,
    session.notes_for_agents !== undefined &&
      `${String(session.notes_for_agents)} notes from the user for agents`,
  )}`;
}

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/u;

// ---------------------------------------------------------------------------------------------
// Skills: the user's instructions to their agents, as a note for agents is. They follow the
// answer, which is fitted to its own budget as if there were none, outside every data block.

/** The skills asked for, each whole, and the names that are no skill. */
function skillTexts(result: Status, surface: Surface): string[] {
  const blocks = (result.asked ?? []).map((skill) =>
    [
      `Skill ${skill.name}${skill.when === undefined ? "" : `: ${oneLine(skill.when)}`}`,
      ...(skill.problem === undefined ? [] : [skill.problem]),
      ...(skill.text === undefined ? [] : ["", skill.text.split(LINE_BREAK).join("\n")]),
    ].join("\n"),
  );
  if (result.missing !== undefined) {
    blocks.push(
      `No skill is named ${result.missing.map(oneLine).join(", ")}. ${act(surface, `${toolOf("space.status")} without skills`, ["status"])} lists them.`,
    );
  }
  return blocks;
}

/** What follows an answer: the skills a status asked for, or the list a first call gives. */
function skillsAfter(entryName: string, result: unknown, surface: Surface): string {
  const status = act(surface, `${toolOf("space.status")} skills [names]`, [
    "status",
    "--skill",
    "<name>",
  ]);
  if (entryName === "space.status") {
    const read = result as Status;
    return read.asked !== undefined || read.missing !== undefined
      ? skillTexts(read, surface).join("\n\n")
      : listText(read.skills ?? [], status, read.skills_unread);
  }
  if (entryName !== "task.get") return "";
  const read = result as TaskGet;
  if (read.view === "routine") return "";
  return listText(read.skills ?? [], status, read.skills_unread);
}

function statusParts(result: Status, surface: Surface): Part[] {
  const counts = result.counts;
  // No as_of: a status row is no base (instructions.ts), so the text offers none.
  const header = fixed(
    join(PRODUCT_NAME, withWeekday(result.date), result.time_zone),
    sessionLine(result.session),
    // An agent's tools are told this as they start; an agent's shell, where it arrives.
    ...(surface.face === "cli" && !surface.person ? [INSTRUCTIONS_RULE, DATA_RULE] : []),
  );
  const opened = [
    header,
    ...projectParts(result.session.on ?? "", result.session.path, "Session on"),
  ];
  // Skills asked for come instead of the overview, after the header.
  if (result.asked !== undefined || result.missing !== undefined) return opened;
  const parts: Part[] = [
    ...opened,
    {
      data: true,
      fixed: true,
      units: [[`Space: ${result.space.name} (${result.space.ref_prefix})`]],
    },
  ];
  if (result.here !== undefined) {
    parts.push({
      data: true,
      total: result.here_total ?? result.here.length,
      title: (kept, total) =>
        total === 0
          ? "Here: no task for this folder"
          : `Here (${String(kept)} of ${String(total)}):`,
      units: result.here.map((row) => [
        `  ${join(
          rowLine(row),
          row.under,
          row.match,
          row.live_sessions > 0 &&
            `${String(row.live_sessions)} live session${row.live_sessions === 1 ? "" : "s"}`,
        )}`,
      ]),
    });
  }
  parts.push({
    data: true,
    fixed: true,
    units: [
      [
        `Counts: ${join(
          ...counts.statuses.map((s) => `${s.status} ${String(s.count)}`),
          `new ${String(counts.new)}`,
        )}`,
      ],
    ],
  });
  for (const section of result.sections ?? []) {
    parts.push({
      data: true,
      total: section.total,
      // A task is listed once, in its first section: the count says where the rest are.
      title: (kept, total) =>
        `${section.name} (${String(kept)} of ${String(total)}${section.more === true ? "+" : ""}${section.above === undefined ? "" : `, ${String(section.above)} listed above`}):`,
      units: section.tasks.map((row) => [`  ${rowLine(row)}`]),
    });
    // A routine is no task: checking one off is the user's, and get_task of it says so.
    const routines = section.routines ?? [];
    if (routines.length > 0) {
      parts.push({
        data: true,
        total: routines.length + (section.routines_more ?? 0),
        title: (kept, total) =>
          `${section.name} routines (${String(kept)} of ${String(total)}), each checked off by ${surface.face === "cli" && surface.person ? "you" : "the user"}:`,
        units: routines.map((r) => [
          `  ${join(r.ref, r.due < result.date ? `late, due ${r.due}` : `due ${withWeekday(r.due)}${r.at === undefined ? "" : ` ${r.at}`}`, r.title)}`,
        ]),
      });
    }
  }
  if (result.hint !== undefined) parts.push(fixed(result.hint));
  return parts;
}

/** How to see what a status left out: its rows are cut last-first. */
const statusMore = (surface: Surface): string =>
  surface.face === "mcp"
    ? "Pass a deeper cwd, or ask for fewer include sections."
    : `Run ${CLI_NAME} status from a deeper folder, or with fewer --include sections.`;

// ---------------------------------------------------------------------------------------------
// task.get

type Slice = { readonly from: number; readonly to: number; readonly of: number };
type AttachedFile = {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
};
type Note = {
  readonly ref: string;
  readonly author: string;
  readonly for_agents: boolean;
  readonly at: string;
  readonly text: string;
  readonly files?: readonly AttachedFile[] | undefined;
  readonly request_for?:
    readonly { readonly launch: string; readonly instance: string }[] | undefined;
  readonly cut?: number | undefined;
  readonly slice?: Slice | undefined;
};
type LogEntry = {
  readonly ref: string;
  readonly kind: string;
  readonly author: string;
  readonly at: string;
  readonly text: string;
  readonly files?: readonly AttachedFile[] | undefined;
  readonly cut?: number | undefined;
  readonly slice?: Slice | undefined;
};
type Source = {
  readonly id: string;
  readonly key?: string | undefined;
  readonly kind: string;
  readonly title: string;
  readonly who?: string | undefined;
  readonly url?: string | undefined;
  readonly ref?: string | undefined;
  readonly at?: string | undefined;
  readonly captures_to?: readonly string[] | undefined;
  readonly captures_more?: number | undefined;
  readonly removed?: { readonly at: string; readonly by: string } | undefined;
  readonly cut?: number | undefined;
};

const day = (at: string): string => at.slice(0, 10);

/** A time of a routine on its own clock: its date, with the time when it has one. */
const routineTime = (time: { date: string; at?: string | undefined }, tz: string): string =>
  time.at === undefined ? time.date : localClock(Date.parse(time.at), tz);

/** A note the user addressed to agents: the only stored text presented as instructions. */
const isInstruction = (note: Note): boolean => note.for_agents && note.author === "user";

/** What the digest left out of a text, said where the text ends. */
const withCut = (text: string, cut: number | undefined): string =>
  cut === undefined ? text : `${text}... (+${String(cut)} chars)`;

/** The range of a text a page holds, before the text: `(chars 4001-8000 of 65536) `. */
const rangeOf = (slice: Slice | undefined): string =>
  slice === undefined
    ? ""
    : `(chars ${String(slice.from + 1)}-${String(slice.to)} of ${String(slice.of)}) `;

/**
 * The digest's notes the user addressed to agents, outside the data block, each whole: the request
 * path took them whole or not at all, and the budget leaves out whole notes only, behind
 * the overflow line, which counts every note the digest does not show.
 */
function instructionsPart(notes: readonly Note[], total: number, calls: Calls, ref: string): Part {
  return {
    units: notes.map((note) => [
      ...entryLines(`- ${note.ref} ${day(note.at)} `, note.text),
      ...fileLines(note.files),
    ]),
    total,
    title: (kept, all) =>
      all === 0
        ? undefined
        : `${FROM_THE_USER} (${kept < all ? `${String(kept)} of ${String(all)} shown` : `${String(all)} of ${String(all)}`}):`,
    // The task by its reference: a session that is not bound to it can follow the line as it is.
    overflow: () => [
      `Load the rest with ${calls.task(ref, ["instructions"])} before you start${calls.end}`,
    ],
  };
}

/**
 * The notes the person took back, which only the person's read holds: each with when and by whom,
 * as data, and the command that puts one back.
 */
function removedPart(removed: readonly RemovedNote[], ref: string, calls: Calls): Part[] {
  if (removed.length === 0) return [];
  return [
    {
      data: true,
      title: () => "Taken back:",
      units: removed.map((note) => [
        ...entryLines(
          `- ${note.ref} removed ${day(note.removed.at)} by ${note.removed.by}: `,
          note.text,
        ),
        ...fileLines(note.files),
      ]),
    },
    fixed(
      `Put a note back with ${act(calls.surface, "", ["note", ref, "--put-back", "<number>"])}`,
    ),
  ];
}

type RemovedNote = NonNullable<Extract<TaskGet, { view: "digest" }>["removed_notes"]>[number];

/**
 * Whether the reader is the task's session, or names the task on the calls that act on it. A
 * person's terminal is no agent's session, and is told nothing of one.
 */
const sessionOfRead = (bound: boolean, ref: string, surface: Surface): string | undefined =>
  surface.face === "mcp"
    ? bound
      ? "Session: this task's, so calls without task act on it"
      : `Pass task ${ref} on the calls that act on it: this connection is not its session`
    : surface.person
      ? undefined
      : bound
        ? "Session: this task's, so commands without a task act on it"
        : `Name ${ref} in the commands that act on it: this shell is not its session`;

/** A finished task's wrap-up, in words: what is still to come of it, or that it is done. */
const wrapWords = (state: string | undefined): string | undefined =>
  state === "pending" ? "wrap-up pending" : state;

/** Whose request a note was: launches of other sessions, which the reader only learns from. */
const requestFor = (note: Note): string =>
  note.request_for === undefined || note.request_for.length === 0
    ? ""
    : `(request for ${note.request_for.map((l) => `launch ${l.launch} [${l.instance}]`).join(", ")}) `;

/** A size in the unit a person reads it in. */
const sizeWords = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${String(Math.max(1, Math.round(bytes / 1024)))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** An entry's files, a line each: the ID that reads it, its name, its type and its size. */
const fileLines = (files: readonly AttachedFile[] | undefined): string[] =>
  (files ?? []).map((f) => `  file ${f.id}: ${f.name} (${f.type}, ${sizeWords(f.size)})`);

const noteLines = (note: Note): string[] => [
  ...entryLines(
    `- ${note.ref} [${note.author}] ${day(note.at)} ${requestFor(note)}${rangeOf(note.slice)}`,
    withCut(note.text, note.cut),
  ),
  ...fileLines(note.files),
];

const logLines = (entry: LogEntry): string[] => [
  ...entryLines(
    `- ${entry.ref} ${day(entry.at)} [${entry.author}] ${entry.kind}: ${rangeOf(entry.slice)}`,
    withCut(entry.text, entry.cut),
  ),
  ...fileLines(entry.files),
];

/** Where captures of a source's item go: one task, or several a capture asks between. */
const capturesTo = (refs: readonly string[], more = 0): string =>
  refs.length === 1 && more === 0
    ? `captures go to ${refs.join("")}`
    : `captures ask which of ${refs.join(", ")}${more > 0 ? ` and ${String(more)} more` : ""}`;

const sourceLine = (source: Source): string =>
  `- ${join(
    source.removed !== undefined && `detached ${day(source.removed.at)} by ${source.removed.by}:`,
    `[${source.kind}] "${withCut(source.title, source.cut)}"`,
    source.who,
    source.key !== undefined && `key ${source.key}`,
    source.ref !== undefined && `ref ${source.ref}`,
    source.url,
    source.at !== undefined && `at ${source.at}`,
    source.captures_to !== undefined && capturesTo(source.captures_to, source.captures_more),
    source.id,
  )}`;

/**
 * A task in the Trash, before anything else of it: who moved it there, that the agent tells the
 * person rather than adding it again, and the call that restores it when the person asks, with
 * this read as its base. A step under a task in the Trash comes back only after that task: the
 * call names the farthest such task, which brings the step back when they went there together.
 */
function trashLine(
  task: {
    readonly ref: string;
    readonly deleted?: { readonly at: string; readonly by: string } | undefined;
  },
  asOf: string,
  stepOf: SubtaskOf | undefined,
  calls: Calls,
): string | undefined {
  if (task.deleted === undefined) return undefined;
  const { surface, end } = calls;
  const above = stepOf?.findLast((t) => t.trash !== undefined);
  // A command reads its base itself.
  const call = (ref: string) =>
    act(
      surface,
      `${toolOf("task.delete")} with tasks ["${ref}"], restore true and base "${asOf}"`,
      ["restore", ref],
    );
  const restore =
    above === undefined
      ? `${call(task.ref)}${end}`
      : above.trash === "together"
        ? `it went there with ${above.ref}, and comes back with it: ${call(above.ref)}${end}`
        : `${above.ref} above it is in the Trash and comes back first: ${call(above.ref)}, then this one.`;
  if (surface.face === "cli" && surface.person) {
    const who = task.deleted.by === "user" ? "you" : task.deleted.by;
    return `In the Trash: ${who} moved it there ${day(task.deleted.at)}. Restore it with ${restore}`;
  }
  const who = task.deleted.by === "user" ? "the user" : task.deleted.by;
  return `In the Trash: ${who} moved it there ${day(task.deleted.at)}. Tell the user; do not add it again. Restore it only when the user asks: ${restore}`;
}

function headerLine(
  task: RowLike & {
    readonly wrap_state?: string | undefined;
    readonly deleted?: { readonly at: string; readonly by: string } | undefined;
  },
  asOf: string,
  calls: Calls,
  stepOf?: SubtaskOf,
): string {
  const trash = trashLine(task, asOf, stepOf, calls);
  // A task in the Trash is not open: the header says where it is instead.
  const trashed = task.deleted !== undefined;
  return `${trash === undefined ? "" : `${trash}\n`}${join(
    task.ref,
    !(trashed && task.lifecycle === "active") && task.lifecycle,
    trashed && "in the Trash",
    wrapWords(task.wrap_state),
    `P${String(task.priority)}`,
    task.due !== undefined && `due ${dueText(task.due) ?? ""}`,
    task.inbox && "new",
  )} · as_of ${asOf}`;
}

type DigestTask = Extract<TaskGet, { view: "digest" }>["task"];

/**
 * A finished task shows no status: the header says it is finished, and reopen_task gives it back
 * the status it had, in its answer.
 */
function statusLine(task: DigestTask): string[][] {
  const line = join(
    task.lifecycle === "active" && `Status: ${task.status}`,
    task.effort !== undefined && `Effort: ${task.effort}`,
    task.under !== undefined && `Under: ${task.under}`,
  );
  return line === "" ? [] : [[line]];
}

/**
 * The header's folder line, in fixed words: whose folder the task opens in on this machine and
 * whether it is there now, or that it opens on another machine; and that the folders above it
 * are hints.
 */
function folderLine(task: DigestTask): string | undefined {
  const { folder } = task;
  const hints = task.other_folders === undefined ? "" : "; folders above it are hints";
  if (folder === undefined) return hints === "" ? undefined : `Folder: none${hints}`;
  if ("machine" in folder) return `Folder: on another computer, where it opens${hints}`;
  const whose = folder.of === "task" ? "its own folder" : "its project's folder";
  return folder.missing === true
    ? `Folder: ${whose}, not found on this computer${hints}`
    : `Folder: ${whose} on this computer${hints}`;
}

/**
 * The folder's path and the project it comes from, or the machine it is on, and the folders above
 * it: text someone wrote, so it stands inside the data block.
 */
const storedFolder = ({ folder, other_folders: above = [] }: DigestTask): string[][] => [
  ...(folder === undefined
    ? []
    : "machine" in folder
      ? [[`Opens on: ${clip(folder.machine, 80)}`]]
      : [
          [
            `Folder: ${clip(folder.path, 200)}${folder.repo === undefined ? "" : ` [${clip(folder.repo, 80)}]`}${folder.level === undefined ? "" : ` (from ${clip(folder.level, 80)})`}`,
          ],
        ]),
  ...above.map((hint) => [`Above: ${clip(hint.path, 200)} (from ${clip(hint.level, 80)})`]),
];

const SECTION_NAMES = ["description", "notes", "log", "sources", "outcome", "history"];

/** The sections a digest left out or cut: history always, the others when they hold more. */
function digestLeftOut(task: DigestTask): string[] {
  const { more } = task;
  const cut = task.cut ?? {};
  const left: Record<string, boolean> = {
    description: cut.description !== undefined,
    notes: more.notes > 0,
    log: more.log > 0,
    sources: more.sources > 0,
    outcome: cut.outcome !== undefined || more.learnings > 0,
    history: true,
  };
  return SECTION_NAMES.filter((name) => left[name]);
}

/** A command's --log-limit as it was given, which its next page gives again. */
const logLimit = (surface: Surface): string[] => {
  const limit = surface.face === "cli" ? surface.input?.["log_limit"] : undefined;
  return typeof limit === "number" ? ["--log-limit", String(limit)] : [];
};

/**
 * The sections a command asked for, which its next page asks for again: a page holds only those
 * it reached, so the request is read, not the page.
 */
function sectionsAsked(surface: Surface, sections: Readonly<Record<string, unknown>>): string[] {
  const asked = surface.face === "cli" ? surface.input?.["sections"] : undefined;
  return Array.isArray(asked)
    ? asked.map(String)
    : ["instructions", ...SECTION_NAMES].filter((name) => sections[name] !== undefined);
}

type Request = NonNullable<TaskGetRequest>;
type TaskGetRequest = Extract<TaskGet, { view: "digest" }>["request"];

/**
 * The user's request for the launch the call named: their own words, the instruction to act on,
 * so they stand outside the data block, each line as typed after a two-space indent. A request
 * longer than a result holds says where the rest is.
 */
function requestPart(request: Request | undefined, calls: Calls, ref: string): Part[] {
  if (request === undefined) return [];
  if ("removed" in request) {
    return [
      fixed(
        `The user took back their request for this launch (note ${request.note}): do not act on it. Ask the user what they want.`,
      ),
    ];
  }
  return [
    {
      fixed: true,
      whole: true,
      units: [
        ["Request from the user for this launch:"],
        ...request.text.split(LINE_BREAK).map((line) => [`  ${line}`]),
        ...(request.cut === undefined
          ? []
          : [
              [
                `  ... (+${String(request.cut)} chars) The rest is note ${request.note}: ${/^(?:space|p_)/u.test(ref) ? calls.read(ref) : calls.task(ref, ["notes"])}${calls.end}`,
              ],
            ]),
      ],
    },
  ];
}

/** The tokens the request's lines take: its room on top of the result's budget. */
const requestTokens = (request: Request | undefined, calls: Calls, ref: string): number =>
  request === undefined
    ? 0
    : resultTokens(
        requestPart(request, calls, ref)
          .flatMap((part) => part.units.flat())
          .join("\n"),
      ) + 1;

type Digest = Extract<TaskGet, { view: "digest" }>;
type Level = NonNullable<Digest["trail"]>[number];
type PageLine = Level["pages"][number];

const readTool = toolOf("page.read");

/**
 * The reads a read's text tells the reader to make next, in the words of the surface that asked:
 * a tool call for the tools, a command that works as printed for a command line. `end` closes a
 * sentence that ends in one: a command stands without a full stop.
 */
interface Calls {
  readonly surface: Surface;
  readonly end: string;
  task(ref: string, sections?: readonly string[]): string;
  read(target: string, cursor?: string): string;
  tree(root: string, cursor?: string): string;
}

function callsOf(surface: Surface): Calls {
  const getTask = toolOf("task.get");
  const listTree = toolOf("tree.list");
  return {
    surface,
    end: surface.face === "mcp" ? "." : "",
    tree: (root, cursor) =>
      act(
        surface,
        `${listTree} root "${root}"${cursor === undefined ? "" : ` cursor "${cursor}"`}`,
        ["tree", root, ...(cursor === undefined ? [] : ["--cursor", cursor])],
      ),
    task: (ref, sections) =>
      act(
        surface,
        `${getTask} task "${ref}"${sections === undefined ? "" : ` sections ${JSON.stringify(sections)}`}`,
        ["show", ref, ...(sections ?? []).flatMap((section) => ["--section", section])],
      ),
    read: (target, cursor) =>
      act(
        surface,
        `${readTool} target "${target}"${cursor === undefined ? "" : ` cursor "${cursor}"`}`,
        ["read", target, ...(cursor === undefined ? [] : ["--cursor", cursor])],
      ),
  };
}

const LEVEL_WORD: Readonly<Record<Level["kind"], string>> = {
  project: "Project",
  space: "Space",
};

const pageLine = (page: PageLine): string =>
  `- ${page.ref} ${page.title}${page.brief === "" ? "" : `: ${page.brief}`} · ${page.by} ${day(page.at)}`;

/**
 * The user's texts for agents on the levels above a task or a project, nearest first, outside the
 * data block: a fixed label and the level's ID only, never its title, which an agent can edit, so
 * no stored name reads as the user's instruction.
 */
function levelInstructions(trail: readonly Level[], calls: Calls): string[] {
  return trail.flatMap((level) => {
    const on = level.kind === "space" ? "the space" : level.id;
    return [
      ...forAgentsLines(level.for_agents, on),
      ...nodeInstructions(
        level.instructions ?? [],
        on,
        calls,
        level.instructions_more ?? 0,
        level.read,
      ),
    ];
  });
}

/**
 * A node's note as far as it is shown, and when it is cut, how many characters are left and the
 * read of `target` that goes on from there.
 */
function noteText(
  note: NodeNote,
  shown: readonly string[],
  target: string | undefined,
  calls: Calls,
): string {
  const cut = (note.cut ?? 0) + Array.from(note.text).length - shown.length;
  const text = shown.join("");
  if (cut === 0) return text;
  const way =
    target === undefined ? "" : `: ${calls.read(target, `${note.ref}@${String(shown.length)}`)}`;
  return `${text}... (+${String(cut)} chars${way})`;
}

/** A node's text for agents, outside the data block. */
const forAgentsLines = (forAgents: Level["for_agents"], on: string): string[] =>
  forAgents === undefined
    ? []
    : [`${FROM_THE_USER}, on ${on} (${day(forAgents.at)}):`, ...entryLines("- ", forAgents.text)];

/**
 * The user's own notes to agents on a node, outside the data block under one label, and how many
 * more there are with the read that has them: a left-out instruction is never silent. One cut to
 * fit a read ends with the read of its rest.
 */
function nodeInstructions(
  notes: readonly NodeNote[],
  on: string,
  calls: Calls,
  more = 0,
  read = "",
): string[] {
  const mine = notes.filter(isNodeInstruction);
  if (mine.length === 0 && more === 0) return [];
  return [
    `${FROM_THE_USER}, on ${on}:`,
    ...mine.flatMap((note) => [
      ...entryLines(
        `- ${note.ref} ${day(note.at)}: `,
        noteText(note, Array.from(note.text), read === "" ? undefined : read, calls),
      ),
      ...fileLines(note.files),
    ]),
    ...(more === 0 ? [] : [`+${String(more)} more: ${calls.read(read)}`]),
  ];
}

type NodeNote = NonNullable<Level["notes"]>[number];

/** A note the user wrote to agents themselves: the only one that reads as an instruction. */
const isNodeInstruction = (note: NodeNote): boolean =>
  note.for_agents === true && note.by === "user";

/**
 * The characters of one note a read shows: a longer one is cut, with the read of its holder
 * (`target`, none for a page's comment) that goes on in it, and the read goes on to the next.
 */
const NOTE_CHARS = 1_500;

const nodeNoteHead = (note: NodeNote): string =>
  `- ${note.ref} ${day(note.at)} [${note.by}]${note.kind === "note" ? "" : ` ${note.kind}`}: `;

function nodeNoteLines(note: NodeNote, calls: Calls, target?: string): string[] {
  return [
    ...entryLines(
      nodeNoteHead(note),
      noteText(note, Array.from(note.text).slice(0, NOTE_CHARS), target, calls),
    ),
    ...fileLines(note.files),
  ];
}

/**
 * A page's comments, newest first: data, whoever wrote them and whatever their flag. Those cut, and
 * the older ones, are read on by the comments' own cursor.
 */
function commentsPart(result: PageView, calls: Calls): Part {
  const comments = result.comments ?? [];
  const from = result.comments_from ?? 0;
  return {
    data: true,
    total: comments.length + (result.comments_more ?? 0),
    title: (kept, total) =>
      total === 0 ? undefined : `Comments, newest (${String(kept)} of ${String(total)})`,
    units: comments.map((comment) => nodeNoteLines(comment, calls)),
    overflow: (kept, total) => [
      `+${String(total - kept)} more: ${calls.read(result.ref, `c${String(from + kept)}`)}`,
    ],
  };
}

type KnownSource = NonNullable<Level["sources"]>[number];
type NodeLink = NonNullable<Level["links"]>[number];

/** A source on a node: its reference, kind and title, and in a read of the node where it is. */
const knownSourceLine = (source: KnownSource): string =>
  `- ${join(
    `${source.ref} [${source.kind}] ${source.title}`,
    source.who,
    source.url,
    source.at !== undefined && `at ${source.at}`,
  )}`;

/** What a node links to, and where that lives. */
const linkLine = (link: NodeLink): string =>
  `- ${join(
    `${link.ref}${link.kind === undefined ? "" : ` [${link.kind}]`} ${link.title}` +
      (link.brief === undefined ? "" : `: ${link.brief}`),
    link.url,
    `on ${link.on}`,
  )}`;

/**
 * A node's sources and links, each a list of data: titles and addresses are text someone else
 * wrote. A level of a trail counts the rest in the list's title and no more: its head line says
 * how to read it, and the trail is read with every task.
 */
function knownParts(
  sources: readonly KnownSource[],
  sourcesMore: number,
  links: readonly NodeLink[],
  linksMore: number,
  inLevel: boolean,
): Part[] {
  const [sourcesWord, linksWord] = inLevel
    ? ["  Its sources", "  It links to"]
    : ["Sources", "Links to"];
  return [
    {
      data: true,
      total: sources.length + sourcesMore,
      title: (kept, all) =>
        all === 0 ? undefined : `${sourcesWord} (${String(kept)} of ${String(all)})`,
      units: sources.map((source) => [knownSourceLine(source)]),
    },
    {
      data: true,
      total: links.length + linksMore,
      title: (kept, all) =>
        all === 0 ? undefined : `${linksWord} (${String(kept)} of ${String(all)})`,
      units: links.map((link) => [linkLine(link)]),
    },
  ];
}

/** A level's sources and links, below its pages, cut with them. */
const levelKnown = (level: Level): Part[] =>
  knownParts(
    level.sources ?? [],
    level.sources_more ?? 0,
    level.links ?? [],
    level.links_more ?? 0,
    true,
  );

/** A level's newest notes, below its pages: data, whoever wrote them, and cut before the pages. */
function levelNotes(level: Level, calls: Calls): Part[] {
  const notes = [...(level.instructions ?? []), ...(level.notes ?? [])].filter(
    (note) => !isNodeInstruction(note),
  );
  if (notes.length === 0) return [];
  return [
    {
      data: true,
      total: notes.length + (level.notes_more ?? 0),
      title: (kept, all) => `  Its notes (${String(kept)} of ${String(all)})`,
      units: notes.map((note) => nodeNoteLines(note, calls, level.read)),
      overflow: (kept, all) => [`+${String(all - kept)} more: ${calls.read(level.read)}`],
    },
  ];
}

/**
 * One level of the trail: its head line with how many pages it holds, whatever is cut, so the
 * level is never lost from sight; then its pages. The call that reads it all follows the trail.
 */
function levelPart(level: Level, calls: Calls): Part {
  const brief = level.brief === "" ? "no brief" : level.brief;
  const described = level.has_description ? " · description: read it" : "";
  const count = `${String(level.count)} page${level.count === 1 ? "" : "s"}`;
  return {
    data: true,
    total: level.count,
    title: () =>
      `${LEVEL_WORD[level.kind]} ${level.path ?? level.title}: ${brief}${described} · ${count}`,
    units: level.pages.map((page) => [pageLine(page)]),
    overflow: (kept, total) => [`+${String(total - kept)} more: ${calls.read(level.read)}`],
  };
}

/**
 * The calls that read each level above whole, nearest first: TTasks's own words, so they stand
 * outside the data the levels' names and briefs are.
 */
const levelReads = (levels: readonly Pick<Level, "read" | "path">[], calls: Calls): Part[] =>
  levels.length === 0
    ? []
    : [
        fixed(
          `Read a level whole, nearest first: ${levels.map((level) => calls.read(level.read)).join("; ")}${calls.end}`,
        ),
        ...levels.flatMap((level) => (level.path === undefined ? byIdOnly(level.read) : [])),
      ];

/**
 * The task's pages and the levels above it, nearest first. `fit` cuts lower parts first, so the
 * far level's pages go before the near ones, and the task's log, sources and learnings, which come
 * below, go before any of them.
 */
function trailParts(
  pages: readonly PageLine[],
  more: number,
  trail: readonly Level[],
  calls: Calls,
): Part[] {
  const total = pages.length + more;
  return [
    {
      data: true,
      total,
      title: (kept, all) =>
        all === 0 ? undefined : `Pages on this task (${String(kept)} of ${String(all)})`,
      units: pages.map((page) => [pageLine(page)]),
    },
    ...(trail.length === 0
      ? []
      : [{ data: true, fixed: true, units: [["Known above this task, nearest first:"]] }]),
    ...trail.flatMap((level) => [
      levelPart(level, calls),
      ...levelKnown(level),
      ...levelNotes(level, calls),
    ]),
    ...levelReads(trail, calls),
  ];
}

type SubtaskOf = NonNullable<Digest["subtask_of"]>;

/**
 * The tasks a subtask is a subtask of, nearest first, each with its pages, then the calls that
 * read them, outside the titles' data: never cut, so an agent handed a subtask always sees what
 * commissioned it.
 */
function subtaskOfPart(above: SubtaskOf | undefined, calls: Calls): Part[] {
  if (above === undefined) return [];
  const pages = (n: number) => `${String(n)} page${n === 1 ? "" : "s"}`;
  return [
    {
      data: true,
      fixed: true,
      units: above.map((task, k) => [
        `${k === 0 ? "Subtask of" : "  which is a subtask of"} ${task.ref} ${clip(task.title, SEARCH_CUTS.title)} · ${pages(task.pages)}`,
      ]),
    },
    fixed(
      `Read ${above.length === 1 ? "it" : "them, nearest first"}: ${above.map((task) => calls.task(task.ref)).join("; ")}${calls.end}`,
    ),
  ];
}

/**
 * The user's notes to agents on the tasks a subtask is a subtask of, nearest first, outside the
 * data block as a level's are: they hold for the subtask too.
 */
function subtaskInstructions(above: SubtaskOf | undefined, calls: Calls): string[] {
  return (above ?? []).flatMap((task) => {
    const mine = (task.instructions ?? []).filter(isNodeInstruction);
    const more = task.instructions_more ?? 0;
    if (mine.length === 0 && more === 0) return [];
    return [
      `${FROM_THE_USER}, on ${task.ref}, which this is a subtask of:`,
      ...mine.flatMap((note) => entryLines(`- ${note.ref} ${day(note.at)}: `, note.text)),
      ...(more === 0 ? [] : [`+${String(more)} more: ${calls.task(task.ref, ["instructions"])}`]),
    ];
  });
}

/** The user's notes to agents from above a task: its tasks' if it is a subtask, then the levels'. */
const aboveInstructions = (
  result: {
    readonly subtask_of?: SubtaskOf | undefined;
    readonly trail?: readonly Level[] | undefined;
  },
  calls: Calls,
): string[] => [
  ...subtaskInstructions(result.subtask_of, calls),
  ...levelInstructions(result.trail ?? [], calls),
];

type TreeMap = NonNullable<Digest["map"]>;
type MapRow = TreeMap["rows"][number];

/**
 * All of a map, its head, its rows and the line of what was left out, on top of the answer's own
 * budget, so the map and the anchor's own texts never take room from each other: about 5,300
 * estimated tokens.
 */
export const MAP_BYTES = 8_000;
/**
 * An overview's request and map together: the request is never cut, so a request past
 * REQUEST_CHARS bytes takes its room from the map.
 */
const OVERVIEW_BYTES = MAP_BYTES + REQUEST_CHARS;
/** The room the line of what was left out keeps, when rows are left out. */
const LEFT_OUT_BYTES = 1_200;
/** A brief's characters on a map's row, and a description's when the whole one does not fit. */
const MAP_BRIEF = 120;
const MAP_DESCRIPTION = 600;

const UTF8 = new TextEncoder();
const linesBytes = (lines: readonly string[]): number =>
  lines.reduce((n, line) => n + UTF8.encode(line).length + 1, 0);

/** A row's first line: its key, its state, its title and what is under it. Stored names: data. */
function mapHead(row: MapRow): string {
  const finished = row.lifecycle !== undefined && row.lifecycle !== "active";
  const state =
    row.kind === "project"
      ? "project"
      : finished
        ? `${row.lifecycle ?? ""}${row.finished === undefined ? "" : ` ${day(row.finished)}`}`
        : row.kind === "routine"
          ? "routine"
          : row.status;
  const under =
    row.under === undefined
      ? undefined
      : `${row.kind === "project" ? "tasks" : "subtasks"} ${[
          row.under.open > 0 || row.under.finished === 0 ? `${String(row.under.open)} open` : "",
          row.under.finished > 0 ? `${String(row.under.finished)} finished` : "",
        ]
          .filter((said) => said !== "")
          .join(", ")}`;
  return join(
    row.key,
    state,
    row.inbox === true && "new",
    row.due !== undefined && `due ${dueText(row.due) ?? ""}`,
    row.blocked_on !== undefined && `blocked on ${clip(row.blocked_on, 80)}`,
    clip(row.title, 200),
    under,
  );
}

/** A row's forms, the least first. Each says on the row what it leaves out of what its tier aims at. */
interface Forms {
  readonly title: readonly string[];
  readonly brief?: readonly string[];
  /** In full, its description cut at MAP_DESCRIPTION: only when the description is longer. */
  readonly cut?: readonly string[];
  readonly whole?: readonly string[];
}

const words = (list: readonly string[]): string =>
  list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1) ?? ""}`;

function mapForms(row: MapRow, tier: TreeMap["tier"]): Forms {
  const indent = "  ".repeat(row.depth - 1);
  const head = `${indent}- ${mapHead(row)}`;
  const brief = row.brief === undefined ? undefined : `${indent}  ${clip(row.brief, MAP_BRIEF)}`;
  const more =
    tier === "full"
      ? [
          ...(row.description === undefined ? [] : ["description"]),
          ...(row.pages === undefined ? [] : ["pages"]),
        ]
      : [];
  const unshown = (list: readonly string[]): string =>
    list.length === 0 ? "" : ` [${words(list)} not shown]`;
  const title = [
    `${head}${unshown([...(tier !== "titles" && brief !== undefined ? ["brief"] : []), ...more])}`,
  ];
  const short = brief === undefined ? {} : { brief: [`${head}${unshown(more)}`, brief] };
  if (more.length === 0) return { title, ...short };
  const pages =
    row.pages === undefined
      ? []
      : [
          `${indent}  Pages: ${row.pages.map((page) => `${page.ref} ${clip(page.title, 80)}`).join("; ")}${row.pages_more === undefined ? "" : `; +${String(row.pages_more)} more`}`,
        ];
  const body = (description: string): string[] => [
    head,
    ...(brief === undefined ? [] : [brief]),
    ...(description === "" ? [] : textLines(description, `${indent}  `)),
    ...pages,
  ];
  const description = row.description ?? "";
  // The whole description first; a longer one cut at MAP_DESCRIPTION, the cut said where it is made.
  const cut =
    Array.from(description).length > MAP_DESCRIPTION
      ? { cut: body(clip(description, MAP_DESCRIPTION)) }
      : {};
  return { title, ...short, ...cut, whole: body(description) };
}

/**
 * The rows that fit `room`: every row it can as a title, most useful first; then those rows with
 * their brief, in the same order, while the room holds; then, for a small tree, in full: the whole
 * description, else cut, else the row stays as it is.
 */
function fitRows(
  forms: readonly Forms[],
  room: number,
  tier: TreeMap["tier"],
): (readonly string[])[] {
  const shown: (readonly string[])[] = [];
  let used = 0;
  for (const form of forms) {
    const size = linesBytes(form.title);
    if (used + size > room) break;
    used += size;
    shown.push(form.title);
  }
  const raise = (to: (form: Forms) => readonly (readonly string[] | undefined)[]): void => {
    shown.forEach((now, i) => {
      const form = forms[i];
      if (form === undefined) return;
      for (const next of to(form)) {
        if (next === undefined) continue;
        const more = linesBytes(next) - linesBytes(now);
        if (used + more > room) continue;
        used += more;
        shown[i] = next;
        return;
      }
    });
  };
  if (tier !== "titles") raise((form) => [form.brief]);
  if (tier === "full") raise((form) => [form.whole, form.cut]);
  return shown;
}

const many = (n: number, one: string, more: string): string =>
  `${String(n)} ${n === 1 ? one : more}`;

/**
 * What is under a root, counted: tasks (or steps), projects, routines, and what was archived or
 * put in the Trash, each once, with nothing under it counted.
 */
function countsLine(c: TreeMap["counts"], word: "subtasks" | "tasks"): string {
  return join(
    `${many(c.open + c.finished, word.slice(0, -1), word)} (${String(c.open)} open, ${String(c.finished)} finished)`,
    c.projects > 0 && many(c.projects, "project", "projects"),
    c.routines > 0 && many(c.routines, "routine", "routines"),
    c.archived > 0 &&
      `${many(c.archived, "project", "projects")} archived, what is in ${c.archived === 1 ? "it" : "them"} not counted`,
    c.trash > 0 &&
      `${String(c.trash)} put in the Trash with what was under ${c.trash === 1 ? "it" : "them"}`,
  );
}

/** That the root, or a node above it, is archived or in the Trash: its rows are not current work. */
const hiddenText = (hidden: TreeMap["hidden"], root: string): string => {
  if (hidden === undefined) return "";
  const state = hidden.state === "trash" ? "in the Trash" : "archived";
  return hidden.of === root
    ? ` · ${root === "space" ? "it" : root} is ${state}`
    : ` · it is under ${hidden.of}, which is ${state}`;
};

const isOpenRow = (row: Pick<MapRow, "kind" | "lifecycle">): boolean =>
  row.kind === "project" || row.lifecycle === undefined || row.lifecycle === "active";

interface LeftOut {
  readonly key: string;
  open: number;
  finished: number;
}

/**
 * What was left out, within LEFT_OUT_BYTES: each row directly under the root that lost rows, in
 * the order of the rows, with the call that lists them; past the room, the rest in one sum under
 * the root. The counts add up to what the head counts and the rows do not show.
 */
function leftOutLine(groups: readonly LeftOut[], root: string, asOf: string, calls: Calls): string {
  const lead = `Left out as of ${asOf}: `;
  const said: string[] = [];
  const entry = (
    count: number,
    under: string,
    g: { open: number; finished: number },
    key: string,
  ) =>
    `${String(count)} under ${under} (${String(g.open)} open, ${String(g.finished)} finished), ${calls.tree(key)}`;
  let k = 0;
  for (; k < groups.length; k += 1) {
    const g = groups[k];
    if (g === undefined) break;
    const next = entry(g.open + g.finished, g.key, g, g.key);
    // Room is kept for the sum of the rest.
    if (linesBytes([lead + [...said, next].join("; ")]) > LEFT_OUT_BYTES - 240) break;
    said.push(next);
  }
  const rest = groups.slice(k);
  if (rest.length > 0) {
    const sum = rest.reduce(
      (all, g) => ({ open: all.open + g.open, finished: all.finished + g.finished }),
      { open: 0, finished: 0 },
    );
    said.push(
      entry(
        sum.open + sum.finished,
        `${many(rest.length, "other row", "other rows")} of ${root}`,
        sum,
        root,
      ),
    );
  }
  return `${lead}${said.join("; ")}${calls.end}`;
}

/**
 * A map within MAP_BYTES, its head and its line of what was left out included. The rows stand
 * under the row that holds them, and every row that shows less than its tier aims at says so.
 */
function mapRendered(
  map: TreeMap,
  root: string,
  asOf: string,
  calls: Calls,
  word: "subtasks" | "tasks",
  bytes = MAP_BYTES,
): { parts: Part[]; bytes: number } {
  const rows = map.rows;
  const forms = rows.map((row) => mapForms(row, map.tier));
  const head = `Under ${root === "space" ? "the space" : root}: ${countsLine(map.counts, word)}${hiddenText(map.hidden, root)}`;
  const room = bytes - linesBytes([head]);
  let shown = fitRows(forms, room, map.tier);
  if (shown.length < rows.length || (map.beyond?.length ?? 0) > 0) {
    shown = fitRows(forms, room - LEFT_OUT_BYTES, map.tier);
  }

  // Each row under the one that holds it, in the order they came.
  const children = new Map<string, number[]>();
  shown.forEach((_, i) => {
    const parent = rows[i]?.parent ?? root;
    children.set(parent, [...(children.get(parent) ?? []), i]);
  });
  const lines: string[] = [];
  const walk = (key: string): void => {
    for (const i of children.get(key) ?? []) {
      lines.push(...(shown[i] ?? []));
      walk(rows[i]?.key ?? "");
    }
  };
  walk(root);

  // What was left out, by the row directly under the root it is in, in the order of the rows.
  const at = new Map(rows.map((row, i) => [row.key, i]));
  const branchOf = (row: MapRow): string => {
    let top = row;
    for (let parent = at.get(top.parent); parent !== undefined; parent = at.get(top.parent)) {
      top = rows[parent] ?? top;
    }
    return top === row ? root : top.key;
  };
  const left = new Map<string, LeftOut>();
  const count = (key: string, open: number, finished: number): void => {
    const group = left.get(key) ?? { key, open: 0, finished: 0 };
    group.open += open;
    group.finished += finished;
    left.set(key, group);
  };
  for (const row of rows.slice(shown.length)) {
    count(branchOf(row), isOpenRow(row) ? 1 : 0, isOpenRow(row) ? 0 : 1);
  }
  for (const group of map.beyond ?? []) count(group.branch, group.open, group.finished);
  const leftOut = left.size === 0 ? undefined : leftOutLine([...left.values()], root, asOf, calls);
  const parts: Part[] = [
    fixed(head),
    { data: true, fixed: true, units: lines.length === 0 ? [] : [lines] },
    fixed(leftOut),
  ];
  return {
    parts,
    bytes: linesBytes([head, ...lines, ...(leftOut === undefined ? [] : [leftOut])]),
  };
}

function trailRoom(result: Extract<TaskGet, { view: "sections" }>, calls: Calls): number {
  const trail = result.trail ?? [];
  const forAgents = aboveInstructions(result, calls);
  const rendered: Rendered = {
    parts: [
      ...(forAgents.length === 0 ? [] : [{ fixed: true, whole: true, units: [forAgents] }]),
      ...trailParts(result.pages ?? [], result.pages_more ?? 0, trail, calls),
    ],
    more: "",
  };
  return Math.min(wholeTokens(rendered), Math.max(TRAIL_TOKENS, floorTokens(rendered)));
}

/** A digest, with the map of what is under the task in place of its list of steps. */
function digestRendered(result: Digest, calls: Calls, map?: readonly Part[]): Rendered {
  const task = result.task;
  const { more } = task;
  const cut = task.cut ?? {};
  const forAgents = aboveInstructions(result, calls);
  const parts: Part[] = [
    fixed(
      headerLine(task, result.as_of, calls, result.subtask_of),
      folderLine(task),
      sessionOfRead(result.bound, task.ref, calls.surface),
    ),
    ...requestPart(result.request, calls, task.ref),
    instructionsPart(
      task.instructions,
      task.instructions.length + more.instructions,
      calls,
      task.ref,
    ),
    ...(forAgents.length === 0 ? [] : [{ fixed: true, whole: true, units: [forAgents] }]),
    {
      data: true,
      fixed: true,
      units: [
        [`Title: ${withCut(task.title, cut.title)}`],
        ...statusLine(task),
        ...storedFolder(task),
        // One line with its own limit, and no section holds it: the digest is its only full read.
        ...(task.brief === "" ? [] : [[`Brief: ${task.brief}`]]),
      ],
    },
    ...subtaskOfPart(result.subtask_of, calls),
    {
      data: true,
      units: [
        // Only while it is active and Blocked: the name stays stored when the status moves on.
        ...(task.blocked_on === undefined ||
        task.lifecycle !== "active" ||
        task.status !== "blocked"
          ? []
          : [[`Blocked on: ${clip(task.blocked_on, 80)}`]]),
        ...(task.focus ? [["Focus: today"]] : []),
      ],
    },
    // Its steps, with which are open: what a finish with subtasks "all" would finish too.
    ...(map ?? [
      {
        data: true,
        total: (task.subtasks?.length ?? 0) + (task.subtasks_more ?? 0),
        title: (kept: number, total: number) =>
          total === 0 ? undefined : `Subtasks (${String(kept)} of ${String(total)})`,
        units: (task.subtasks ?? []).map((step) => [
          `${step.ref} ${step.lifecycle === "active" ? "open" : step.lifecycle}: ${step.title}`,
        ]),
      },
    ]),
    {
      data: true,
      total: task.notes.length + more.notes,
      title: (kept, total) =>
        total === 0 ? undefined : `Notes (${String(kept)} of ${String(total)})`,
      units: task.notes.map(noteLines),
    },
    ...removedPart(result.removed_notes ?? [], task.ref, calls),
    {
      data: true,
      title: (_kept, total) => (total === 0 ? undefined : "Description"),
      units:
        task.description === ""
          ? []
          : [textLines(withCut(task.description, cut.description), "  ")],
    },
    ...trailParts(task.pages ?? [], task.more.pages ?? 0, result.trail ?? [], calls),
    {
      data: true,
      total: task.log.length + more.log,
      title: (kept, total) =>
        total === 0 ? undefined : `Log, newest (${String(kept)} of ${String(total)})`,
      units: task.log.map(logLines),
    },
    {
      data: true,
      total: task.sources.length + more.sources,
      title: (kept, total) =>
        total === 0 ? undefined : `Sources (${String(kept)} of ${String(total)})`,
      units: task.sources.map((source) => [sourceLine(source)]),
    },
    {
      data: true,
      total: task.learnings.length + more.learnings,
      title: (kept, total) =>
        kept === 0 ? undefined : `Learnings (${String(kept)} of ${String(total)})`,
      units: task.learnings.map((learning) => [`- ${learning}`]),
      // With no lesson shown, an agent still learns that there are some and where they are.
      overflow: (kept, total) =>
        kept === 0
          ? [
              `Learnings: ${String(total)}, read them with ${calls.task(task.ref, ["outcome"])}${calls.end}`,
            ]
          : [],
    },
    ...(task.outcome === undefined
      ? []
      : [{ data: true, units: [[`Outcome: ${withCut(task.outcome, cut.outcome)}`]] }]),
    fixed(`More: ${calls.task(task.ref, digestLeftOut(task))}`),
  ];
  return {
    parts,
    more: `Load them with ${act(calls.surface, `${toolOf("task.get")} sections`, ["show", task.ref, "--section", "<name>"])}${calls.end}`,
  };
}

type Overview = Extract<TaskGet, { view: "overview" }>;

/**
 * Whether the reader is the session of the project or the space it reads, or names what it acts
 * on: a person's terminal is told nothing of a session.
 */
function overviewSession(result: Overview, calls: Calls): string | undefined {
  const key = result.node.kind === "space" ? "space" : result.node.id;
  const it = result.node.kind === "space" ? "the space" : `project ${key}`;
  const log = toolOf("entry.add");
  if (calls.surface.face !== "mcp") {
    return calls.surface.person
      ? undefined
      : `Name the task in the commands about one, and ${it} to log on it: this shell is not its session`;
  }
  return result.bound
    ? `Session: ${it}'s, so ${log} without task or on logs on it; a call about a task names the task`
    : `Pass on "${key}" to log on ${it}, and task on the calls about a task: this connection is not its session`;
}

/**
 * A launch's first read of a project or the space: who it is for, the person's request, the node
 * as read gives it, and the map of what is under it. Sized by what it holds, never cut: the read
 * is by counts, the request is whole, and the map fits the room the request leaves it.
 */
function overviewRendered(
  result: Overview,
  calls: Calls,
): Rendered & { max: number; extra: number } {
  const key = result.node.kind === "space" ? "space" : result.node.id;
  const read = nodeRendered(result.node, calls);
  const asked =
    result.request === undefined || "removed" in result.request
      ? 0
      : UTF8.encode(result.request.text).length;
  const map = mapRendered(
    result.map,
    key,
    result.as_of,
    calls,
    "tasks",
    Math.min(MAP_BYTES, OVERVIEW_BYTES - asked),
  );
  const rendered: Rendered = {
    parts: [
      fixed(overviewSession(result, calls)),
      ...requestPart(result.request, calls, key),
      ...read.parts,
      ...map.parts,
    ],
    more: read.more,
  };
  return { ...rendered, max: 0, extra: wholeTokens(rendered) };
}

/**
 * A page of a sections read. The request path sized the page to fit the budget whole (ops/pages.ts),
 * so nothing here is cut: each text is shown in full, or the part of it the page holds with its
 * range, and the way on is the page's before token.
 */
function sectionsRendered(result: Extract<TaskGet, { view: "sections" }>, calls: Calls): Rendered {
  const { task, sections } = result;
  // A page never needs cutting; `clip` is the fit's last resort for a result built otherwise.
  const section = (title: string, units: string[][], data = true): Part => ({
    ...(data ? { data: true, clip: true } : {}),
    title: () => (units.length === 0 ? `${title} none` : title),
    units,
  });
  const parts: Part[] = [fixed(headerLine(task, result.as_of, calls, result.subtask_of))];
  parts.push(fixed(sessionOfRead(result.bound, task.ref, calls.surface)));
  parts.push(...requestPart(result.request, calls, task.ref));
  const forAgents = aboveInstructions(result, calls);
  let byOthers: Note[] = [];
  if (sections.instructions !== undefined) {
    // Only what the user wrote stands outside the data block as instructions.
    const mine = sections.instructions.filter(isInstruction);
    byOthers = sections.instructions.filter((note) => !isInstruction(note));
    // "None" only when no instruction is on screen: under those from above it would read as
    // taking them back.
    if (mine.length > 0 || (byOthers.length === 0 && forAgents.length === 0)) {
      parts.push(
        section(
          `${FROM_THE_USER}:`,
          mine.map((note) =>
            entryLines(`- ${note.ref} ${day(note.at)} ${rangeOf(note.slice)}`, note.text),
          ),
          false,
        ),
      );
    }
  }
  // The task's own first, then the levels above it, nearest first, as the digest has them.
  if (forAgents.length > 0) parts.push({ fixed: true, whole: true, units: [forAgents] });
  // The title only names the task: 200 characters, the rest said.
  parts.push({ data: true, fixed: true, units: [[`Title: ${clip(task.title, 200)}`]] });
  parts.push(...subtaskOfPart(result.subtask_of, calls));
  if (byOthers.length > 0) parts.push(section("Notes for agents:", byOthers.map(noteLines)));
  if (sections.description !== undefined) {
    parts.push({
      data: true,
      clip: true,
      title: () => `Description ${rangeOf(sections.description_slice)}`.trimEnd() + ":",
      units: sections.description === "" ? [["  (none)"]] : [textLines(sections.description, "  ")],
    });
  }
  if (sections.notes !== undefined) parts.push(section("Notes:", sections.notes.map(noteLines)));
  if (sections.log !== undefined) {
    parts.push(section("Log, newest first:", sections.log.map(logLines)));
  }
  if (sections.sources !== undefined) {
    parts.push(
      section(
        "Sources:",
        sections.sources.map((source) => [sourceLine(source)]),
      ),
    );
  }
  if (sections.outcome !== undefined) {
    const { outcome, wrap_state: wrap, learnings, slice } = sections.outcome;
    const state = wrap === undefined ? "" : ` (${wrapWords(wrap) ?? ""})`;
    // A page that holds learnings without the outcome's text may continue an earlier page, so it
    // names them alone rather than saying there is no outcome.
    const text = outcome !== undefined || slice !== undefined || learnings.length === 0;
    parts.push({
      data: true,
      clip: true,
      units: [
        text
          ? entryLines(`Outcome${state}: ${rangeOf(slice)}`, outcome ?? "none")
          : [`Learnings${state}:`],
        ...learnings.map((learning) => entryLines("- learning: ", learning)),
      ],
    });
  }
  if (sections.history !== undefined) {
    parts.push(
      section(
        "History, newest first:",
        sections.history.map((row) => [`- #${String(row.seq)} ${row.actor} ${row.what}`]),
      ),
    );
  }
  // Last, so a page that fills its budget loses the trail's pages before any section's line.
  parts.push(...trailParts(result.pages ?? [], result.pages_more ?? 0, result.trail ?? [], calls));
  if (result.before !== undefined) {
    parts.push(
      fixed(
        calls.surface.face === "mcp"
          ? `More: call ${toolOf("task.get")} task "${task.ref}" again with the same sections and before "${result.before}".`
          : `More: ${act(calls.surface, "", ["show", task.ref, ...sectionsAsked(calls.surface, sections).flatMap((s) => ["--section", s]), ...logLimit(calls.surface), "--before", result.before])}`,
      ),
    );
  }
  return {
    parts,
    more:
      calls.surface.face === "mcp"
        ? `Ask ${toolOf("task.get")} for fewer sections, or a smaller log_limit.`
        : "Run it with fewer --section, or a smaller --log-limit.",
  };
}

/**
 * A routine as an agent reads it: what it is and its open time, then the user's notes for agents
 * as instructions, outside the data block; everything anyone can write on it inside, as a task's.
 */
function routineRendered(result: Extract<TaskGet, { view: "routine" }>, calls: Calls): Rendered {
  const r = result.routine;
  const s = result.sections ?? {};
  const mine = (s.instructions ?? []).filter(isInstruction);
  const byOthers = (s.instructions ?? []).filter((note) => !isInstruction(note));
  const description = r.description ?? s.description;
  const section = (title: string, units: string[][]): Part => ({
    data: true,
    clip: true,
    title: () => (units.length === 0 ? undefined : title),
    units,
  });
  return {
    parts: [
      fixed(
        // A paused routine has no next time: it runs only when the person starts it.
        `${join(r.ref, "routine", r.state, r.state === "active" ? `next ${routineTime(r.next, r.tz)}` : undefined)} · as_of ${result.as_of}`,
        result.say,
      ),
      {
        fixed: true,
        title: (kept) => (kept === 0 ? undefined : `${FROM_THE_USER}:`),
        units: [
          ...(r.words === undefined ? [] : [entryLines("- request of each run: ", r.words)]),
          ...mine.map((note) => entryLines(`- ${note.ref} ${day(note.at)} `, note.text)),
        ],
      },
      {
        data: true,
        fixed: true,
        units: [
          [`Title: ${clip(r.title, 200)}`],
          ...(r.brief === undefined ? [] : [[`Brief: ${r.brief}`]]),
        ],
      },
      ...(result.history.length === 0 ? [fixed("Done or skipped: never yet.")] : []),
      section(
        "Done or skipped, newest first, each with its outcome:",
        result.history.map((e) => [
          `- ${e.due === undefined ? "extra" : routineTime(e.due, r.tz)} ${e.why === "run_failed" ? "skipped because the run failed" : `${e.state} by ${e.by}`} at ${localClock(Date.parse(e.at), r.tz)}${e.note === undefined ? "" : `: ${e.note}`}`,
        ]),
      ),
      section("Description:", description === undefined ? [] : [textLines(description, "  ")]),
      section("Notes for agents:", byOthers.map(noteLines)),
      section("Notes:", (s.notes ?? []).map(noteLines)),
      section("Log, newest first:", (s.log ?? []).map(logLines)),
    ],
    more:
      calls.surface.face === "mcp"
        ? `Ask ${toolOf("task.get")} for fewer sections.`
        : "Run it with fewer --section.",
  };
}

// ---------------------------------------------------------------------------------------------
// task.search

type Search = OutputOf<"task.search">;

/** The routines and the projects a search's text lists: the first of them, and how many matched. */
const BESIDE_SHOWN = 5;
type SearchRow = Search["rows"][number];

/** A title is cut at 90 characters, a snippet at 100, a learning at 200. */
const SEARCH_CUTS = { title: 90, snippet: 100, learning: 200 } as const;

/** One search row: a task, a learning, or a placeholder for what went since. */
function searchLine(row: SearchRow): string {
  const changed = "changed" in row && row.changed === true ? " *" : "";
  switch (row.kind) {
    case "deleted":
    case "redacted":
      return `${row.ref} · ${row.kind} since this search`;
    case "learning":
      return `${join(row.task, row.date, row.under, `"${clip(row.text, SEARCH_CUTS.learning)}"`)}${changed}`;
    case "page":
      return `${join(`${row.ref} ${row.title}`, row.brief === "" ? undefined : row.brief, `on ${row.on}`, `${row.by} ${day(row.at)}`, row.snippet === undefined ? undefined : `"${row.snippet}"`)}${changed}`;
    default: {
      const state =
        row.lifecycle === "active"
          ? row.status
          : join(row.lifecycle, row.completed).replaceAll(" · ", " ");
      const from =
        row.snippet_from === undefined || row.snippet_from === "task"
          ? ""
          : `${row.snippet_from}: `;
      // A finished task without a match in its text says how it ended in the brief's place.
      const line = row.snippet ?? row.ending;
      // A line that only repeats the title (a match in the title alone) costs tokens for nothing.
      const snippet =
        line === undefined || line === row.title
          ? ""
          : ` — ${from}${clip(line, SEARCH_CUTS.snippet)}`;
      return `${join(
        row.ref,
        state,
        `P${String(row.priority)}`,
        row.effort,
        row.due !== undefined && `due ${dueText(row.due) ?? ""}`,
        row.inbox && "new",
        row.under,
        clip(row.title, SEARCH_CUTS.title),
      )}${snippet}${changed}`;
    }
  }
}

/**
 * Whether a query that found nothing holds a word such as parent:M-37: no filter has that key, so
 * it was searched as words. Never refused, since a title may hold a colon. `parsed` always parses.
 */
const holdsNoFilter = (parsed: string): boolean =>
  termsOf(parseQuery(parsed)).some(
    (t) => t.type === "text" && !t.phrase && /^[A-Za-z]+:[^\s/\\]/u.test(t.text),
  );

function searchRendered(
  result: Search,
  search: string,
  getTask: string,
  surface: Surface,
): Rendered {
  const each = (tool: string, verb: string) =>
    `read each with ${surface.face === "mcp" ? tool : act(surface, "", [verb, "<ref>"])}`;
  const { rows, first, total } = result;
  const span =
    rows.length <= 1
      ? String(rows.length === 0 ? 0 : first)
      : `${String(first)}-${String(first + rows.length - 1)}`;
  const changed = rows.some((row) => "changed" in row && row.changed === true);
  // Beside a list of routines or sources, the count says which rows it counts: "0 of 0" alone
  // reads as nothing found.
  const beside =
    result.routines !== undefined || result.projects !== undefined || result.sources !== undefined;
  const counted = !beside ? "" : result.scope === "library" ? " pages and learnings" : " tasks";
  const sources = result.sources ?? [];
  return {
    parts: [
      fixed(
        // No as_of: a row shows part of a task, so it is no base (instructions.ts).
        `${span} of ${String(total)}${counted} · scope ${result.scope}${total === 0 && result.scope === "all" ? ", not the Trash" : ""}${changed ? " · * changed since the search ran" : ""}`,
      ),
      // The query as read: the caller's words, which may hold names copied from stored text.
      ...(result.parsed === ""
        ? []
        : [{ data: true, fixed: true, units: [[`Query: ${result.parsed}`]] }]),
      { data: true, units: rows.map((row) => [searchLine(row)]) },
      // A routine is no task: get_task of it says what may be done with it. The read is TTasks's
      // own word, outside the rows' data.
      ...((result.routines?.length ?? 0) === 0
        ? []
        : [fixed(`Routines below: ${each(getTask, "show")}${surface.face === "mcp" ? "." : ""}`)]),
      {
        data: true,
        total: result.routines?.length ?? 0,
        title: (kept, all) =>
          all === 0 ? undefined : `Routines (${String(kept)} of ${String(all)}):`,
        units: (result.routines ?? [])
          .slice(0, BESIDE_SHOWN)
          .map((r) => [
            join(
              r.ref,
              r.state === "active" ? "routine" : `routine, ${r.state}`,
              r.repeat,
              `next ${r.next}`,
              clip(r.title, SEARCH_CUTS.title),
            ),
          ]),
        overflow: (kept, all) => [`+${String(all - kept)} more: add words, or project: to narrow.`],
      },
      ...((result.projects?.length ?? 0) === 0
        ? []
        : [
            fixed(
              `Projects below: ${each(`${readTool} target`, "read")}${surface.face === "mcp" ? "." : ""}`,
            ),
          ]),
      {
        data: true,
        total: result.projects?.length ?? 0,
        title: (kept, all) =>
          all === 0 ? undefined : `Projects (${String(kept)} of ${String(all)}):`,
        units: (result.projects ?? [])
          .slice(0, BESIDE_SHOWN)
          .map((p) => [join(p.id, p.notes === true ? "in its notes" : "project", p.path)]),
        overflow: (kept, all) => [`+${String(all - kept)} more: add words, or project: to narrow.`],
      },
      // Beside the pages, outside their count and cursor.
      ...(sources.length + (result.sources_more ?? 0) === 0
        ? []
        : [
            fixed(
              `Sources below: ${each(`${readTool} target`, "read")}${surface.face === "mcp" ? "." : ""}`,
            ),
          ]),
      {
        data: true,
        total: sources.length + (result.sources_more ?? 0),
        title: (kept, all) =>
          all === 0 ? undefined : `Sources (${String(kept)} of ${String(all)}):`,
        units: sources.map((s) => [
          join(`${s.ref} [${s.kind}] ${s.title}`, s.key, s.url, `on ${s.on}`),
        ]),
        overflow: (kept, all) => [
          `+${String(all - kept)} more: add words, name one with id: or source:, or narrow with project:.`,
        ],
      },
      ...(result.cursor === undefined
        ? []
        : [
            fixed(
              `Next page: ${act(surface, `${search} with cursor "${result.cursor}" and nothing else.`, ["find", "--cursor", result.cursor])}`,
            ),
          ]),
      // A Library search is one page: what it left out is reached by asking otherwise.
      ...(result.scope === "library" && typeof total === "number" && total > rows.length
        ? [
            fixed(
              `+${String(total - rows.length)} more: a larger limit (at most 50), another word, or project: to narrow.`,
            ),
          ]
        : []),
      ...(result.some_words === true
        ? [
            fixed(
              // The routines, projects and sources listed hold every word: the line speaks of the rows.
              !beside
                ? "Nothing holds every word; these hold some of them."
                : `No ${result.scope === "library" ? "page or learning" : "task"} holds every word; these rows hold some of them.`,
            ),
          ]
        : []),
      // The words are the caller's and the space's: data, after TTasks's own line.
      ...(result.close === undefined
        ? []
        : [
            fixed("Words the space holds close to those written:"),
            {
              data: true,
              fixed: true,
              units: result.close.map((c) => [`${c.written}: ${c.words.join(", ")}`]),
            },
          ]),
      ...(total === 0 && holdsNoFilter(result.parsed)
        ? [
            fixed(
              `A key:value word in the query is no filter, so it was searched as words. ${FILTERS_ARE} A task's subtasks: ${act(surface, `${getTask} of that task.`, ["show", "<task>"])}`,
            ),
          ]
        : []),
      ...(result.try_scope === undefined
        ? []
        : [
            fixed(
              `${result.some_words === true ? "Scope" : "No page or learning holds every word: scope"} "${result.try_scope}" also searches finished tasks' logs and outcomes.`,
            ),
          ]),
    ],
    more:
      surface.face === "mcp"
        ? `Call ${search} again with a smaller limit.`
        : "Run the same command with a smaller --limit.",
  };
}

// ---------------------------------------------------------------------------------------------
// task.add, task.reopen

type Added = OutputOf<"task.add">["tasks"][number] | OutputOf<"task.finish">["follow_ups"][number];

/** At most this many references of an ambiguous match, then how many more. */
const AMBIGUOUS_SHOWN = 3;

/**
 * What became of the draft at `path`: created, or matched by its source key,
 * with its reference or the references it matched, and whether its log entry was added. Only the
 * product's words and references, so the line is never cut and needs no data block; the draft's
 * title is the caller's own and is not echoed.
 */
function draftLine(row: Added, path: string): string {
  const refs = row.ambiguous ?? [];
  const log = row.log_left_out === true ? "log not added here" : row.log_added && "log added";
  const what =
    row.result === "exists"
      ? row.ambiguous !== undefined
        ? join(
            `exists, several match: ${refs.slice(0, AMBIGUOUS_SHOWN).join(", ")}${refs.length > AMBIGUOUS_SHOWN ? ` and ${String(refs.length - AMBIGUOUS_SHOWN)} more` : ""}`,
            log,
          )
        : join(
            `exists ${row.ref ?? ""}`,
            row.lifecycle !== undefined && row.lifecycle !== "active" && row.lifecycle,
            "matched_by" in row && row.matched_by === "source_key" && "by source key",
            log,
          )
      : join(`${row.result} ${row.ref ?? ""}`.trimEnd(), heldCount(row.held));
  return `${path}: ${what.trimEnd()}`;
}

/**
 * The project each draft's task is in now, or the projects that share its folder when it joined
 * none of them, by the draft's path: stored names, so data.
 */
function projectLines(rows: readonly Added[], path: string): string[][] {
  return rows.flatMap((row, k) => {
    const at = `${path}.${String(k)}:`;
    const names = (row.folder_of ?? []).map((name) => clip(name, 120));
    return [
      ...(row.under === undefined ? [] : [[`${at} in ${clip(row.under, 120)}`]]),
      ...(names.length === 0 ? [] : [[`${at} its folder is the folder of ${names.join(", ")}`]]),
    ];
  });
}

/** What to do with a log entry this request added to no task: a matched one may hold it already. */
function leftOutLog(rows: readonly Added[], surface: Surface): string[] {
  const add = act(surface, toolOf("entry.add"), ["log", "<task>", "<text>"]);
  return rows.some((row) => row.log_left_out === true)
    ? [
        `A log not added here was added to no task by this request. Look at the tasks on its line first, as one may hold it already, then add it with ${add} where it belongs.`,
      ]
    : [];
}

type Held = readonly { source: number; held_by: string }[] | undefined;

/** How many of a new task's sources were linked without their key: a short, fixed length. */
function heldCount(held: Held): string | false {
  const n = held?.length ?? 0;
  return (
    n > 0 &&
    `${String(n)} ${n === 1 ? "source linked without its key" : "sources linked without their key"}`
  );
}

/**
 * Which task holds each key a new task's source was linked without, one line each. They may be
 * cut, so every draft's line, with its reference, always shows.
 */
function heldLines(rows: readonly { held?: Held }[], at: string): string[][] {
  return rows.flatMap((row, k) =>
    (row.held ?? []).map((h) => [
      `${at}.${String(k)}.sources.${String(h.source)}: its key is held by ${h.held_by}`,
    ]),
  );
}

/**
 * `add_tasks`' text: the counts and every draft's line, never cut, then the warnings,
 * then which task holds each key a draft's source was linked without. A cut takes from the end, so
 * the held lines go first: each draft's own line already says how many of its sources were held,
 * and the warnings (one line for every group the call made) say what nothing else does. A cut says
 * the tasks were added and where to read on, never to send them again: a draft without a source
 * key sent again is a task of its own.
 */
function addRendered(result: OutputOf<"task.add">, getTask: string, surface: Surface): Rendered {
  const created = result.tasks.filter((t) => t.result !== "exists").length;
  // An existing task's line shows only its reference: with no task written, the answer offers no
  // base for changing one.
  const asOf = created === 0 ? "" : ` · as_of ${result.as_of}`;
  // One task added says so first, plainly; a batch counts its drafts and gives each its line.
  const [only] = result.tasks;
  const one = result.tasks.length === 1 && only?.result === "created" ? only : undefined;
  const head =
    one?.ref !== undefined
      ? join(`added ${one.ref}${inSpace(surface)}`, heldCount(one.held))
      : join(`${String(created)} created`, `${String(result.tasks.length - created)} existing`);
  return {
    parts: [
      fixed(
        `${head}${asOf}${replayed(result)}`,
        ...(one?.ref !== undefined
          ? []
          : result.tasks.map((row, k) => draftLine(row, `tasks.${String(k)}`))),
        ...leftOutLog(result.tasks, surface),
      ),
      { data: true, units: projectLines(result.tasks, "tasks") },
      { units: result.warnings.map((w) => [`warning: ${w}`]) },
      { units: heldLines(result.tasks, "tasks") },
    ],
    more: `The tasks above are added or found as their lines say: ${surface.face === "mcp" ? "send none of them again" : "run none of them again"}. Read one with ${act(surface, getTask, ["show", "<task>"])} for its sources and folder.`,
  };
}

// ---------------------------------------------------------------------------------------------
// group.manage: names are data, counts are not

type Groups = OutputOf<"group.manage">;

/** The most characters of a folder a list shows. */
const LIST_FOLDER = 240;

/** What a folder change did to the folders inside the old one (organize, update_task). */
type Inside = Pick<Groups, "moved" | "followed" | "stayed" | "stayed_because" | "kept">;

/**
 * The counts and the reason are the product's words and always shown; the folders inside, named
 * by a project's name or a task's reference, are data.
 */
function insideOf(result: Inside): { counts: (string | undefined)[]; lines: string[][] } {
  const line =
    (what: string) =>
    (f: NonNullable<Inside["kept"]>[number]): string[] => [
      `${what}: ${f.kind === "task" ? (f.ref ?? "") : (f.name ?? "")} ${f.folder}`,
    ];
  return {
    counts: [
      result.moved === undefined
        ? undefined
        : `Moved along with the old folder: ${String(result.moved)}`,
      result.stayed === undefined || result.stayed_because === undefined
        ? undefined
        : `Stayed where they are, because ${stayedWhy(result.stayed_because, result.stayed)}: ${String(result.stayed)}`,
    ],
    lines: [
      ...(result.followed ?? []).map(line("moved")),
      ...(result.kept ?? []).map(line("stayed")),
    ],
  };
}

function groupsRendered(result: Groups, organize: string, surface: Surface): Rendered {
  // A project's facts after its count: archived, and its ID, which names it still after a rename.
  const facts = (g: { archived?: true | undefined; id: string }) =>
    `${g.archived === true ? ", archived" : ""}, id ${g.id}`;
  // A folder is shortened, so the line of any project fits a page and none is left out of the text.
  // A project by its path, which is what a call names it by.
  const project = (p: NonNullable<Groups["projects"]>[number]) =>
    `${p.name === undefined ? p.path : JSON.stringify(p.name)}${p.repo === undefined ? "" : ` [${p.repo}]`} (${String(p.active)}${facts(p)}${p.folder === undefined ? "" : `, ${clip(p.folder, LIST_FOLDER)}`})`;
  const { counts: insideCounts, lines: insideLines } = insideOf(result);
  const projects = result.projects ?? [];
  const count = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? "" : "s"}`;
  // A write whose list could not be read has none: it says so rather than count nothing.
  const counted =
    result.total_projects === undefined ? "list not read" : count(result.total_projects, "project");
  const head = `${counted} · as_of ${result.as_of}${replayed(result)}`;
  const done =
    result.result === undefined
      ? undefined
      : join(result.result, result.project !== undefined && `project ${result.project.id}`);
  // The request path sizes a page to show whole (Caller.shows); a project a unit all the same.
  return {
    parts: [
      fixed(done, head, ...insideCounts),
      {
        data: true,
        units: [
          ...(result.also === undefined
            ? []
            : [[`Also the folder of ${result.also.map((p) => clip(p.name, 120)).join(", ")}`]]),
          ...insideLines,
          ...projects.map((p) => [project(p)]),
        ],
      },
      ...(result.cursor === undefined
        ? []
        : [fixed(`Next page: ${groupsNext(result, organize, surface, result.cursor)}`)]),
    ],
    more:
      surface.face === "mcp"
        ? `Call ${organize} with action list and one project as path.`
        : `Run ${act(surface, "", ["project", "list", "<project>"])} for one project.`,
  };
}

/** The space a command named, which its answer names too: the caller's own word for it. */
const inSpace = (surface: Surface): string =>
  surface.face === "cli" && surface.named !== undefined ? ` in ${surface.named}` : "";

/**
 * A finish's warning for its reader: a command line is also told the command that names the pages,
 * which no stored answer holds.
 */
function warningFor(warning: string, task: string, surface: Surface): string {
  if (surface.face === "mcp" || warning !== NO_LIBRARY) return warning;
  const command = act(surface, "", ["done", task, "--input", "-"]);
  return `${warning.slice(0, -1)}: ${command} with {"outcome": "<text>", "library": ["<page-ref>"]} on stdin.`;
}

/**
 * The list's next page: with the same path and archived groups as the list, or after a write the
 * whole list with its archived ones. A path is a name someone wrote, so a command that would hold
 * it says only to run the same command with the cursor.
 */
function groupsNext(result: Groups, organize: string, surface: Surface, cursor: string): string {
  if (surface.face === "mcp") {
    return `${organize} with action list, cursor "${cursor}", and the same ${result.action === "list" ? "path and archived" : "archived"}.`;
  }
  const input = surface.input ?? {};
  if (result.action === "list" && typeof input["path"] === "string") {
    return `the same command with --cursor ${cursor}`;
  }
  return act(surface, "", [
    "project",
    "list",
    ...(input["archived"] === true ? ["--archived"] : []),
    "--cursor",
    cursor,
  ]);
}

// ---------------------------------------------------------------------------------------------
// prefs.manage: keys are the product's words, values are data

type Prefs = OutputOf<"prefs.manage">;

/** A value as JSON; a list of effort levels by their names, which the sizing skill says whole. */
const prefText = (value: unknown): string =>
  JSON.stringify(
    Array.isArray(value)
      ? value.map((item: unknown) =>
          typeof item === "object" && item !== null && "key" in item ? item.key : item,
        )
      : value,
  );

function prefsRendered(result: Prefs): Rendered {
  const prefs = result.prefs ?? [];
  const row = (p: NonNullable<Prefs["prefs"]>[number]): string[] => {
    const who =
      p.fixed === true ? "fixed in this build" : p.writable ? "you may set it" : "the user's";
    if (result.action === "describe") {
      return [
        `${p.key}: ${p.summary ?? ""}`,
        `  ${join(p.shape, `default ${prefText(p.default)}`, who)}`,
      ];
    }
    return [`${p.key} = ${prefText(p.value)}${p.is_default === true ? " (default)" : ""} · ${who}`];
  };
  const changed = (result.changed ?? []).map((c) => [
    `${c.key}: ${prefText(c.from)} -> ${prefText(c.to)}`,
  ]);
  return {
    parts: [
      // No as_of: the answer shows no task's or group's field, so it is no base for changing one.
      fixed(
        `${join(
          result.result,
          result.prefs === undefined
            ? "keys not read"
            : `${String(prefs.length)} key${prefs.length === 1 ? "" : "s"}`,
        )}${replayed(result)}`,
      ),
      { data: true, units: [...changed, ...prefs.map(row)] },
    ],
    more: "Ask for fewer keys.",
  };
}

// ---------------------------------------------------------------------------------------------
// The renderers, by entry

type Renderer = (
  result: never,
  tools: { readonly getTask: string; readonly tool: string; readonly surface: Surface },
) => Rendered & {
  max?: number;
  /** Tokens on top of every budget: the user's request, which is never cut. */
  extra?: number;
};

// ---------------------------------------------------------------------------------------------
// read: sized before its cursor is issued, so the cursor reads on after the last row or character
// the answer showed and nothing between is skipped.

type PageRead = OutputOf<"page.read">;
type PageView = Extract<PageRead, { view: "page" }>;
type NodeView = Extract<PageRead, { view: "node" }>;
type SourceView = Extract<PageRead, { view: "source" }>;

/** The largest n from `low` to `high` for which `fits(n)`, with `fits` true up to some n; `low` when none. */
function largest(low: number, high: number, fits: (n: number) => boolean): number {
  let lo = low;
  let hi = high;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const readTail = (
  cursor: string | undefined,
  target: string,
  section: boolean,
  calls: Calls,
): Part[] =>
  cursor === undefined
    ? []
    : [
        // The heading's words are stored text: the way on names the section only as the same one.
        fixed(
          calls.surface.face === "mcp"
            ? `More: ${readTool} target "${target}"${section ? " with the same section" : ""} cursor "${cursor}"`
            : section
              ? `More: the same command with --cursor ${cursor}`
              : `More: ${calls.read(target, cursor)}`,
        ),
      ];

function pageRendered(result: PageView, calls: Calls): Rendered {
  const changed = `Changed by ${result.last.by} ${day(result.last.at)}`;
  return {
    parts: [
      fixed(
        `${result.ref} · page on ${levelWords(result.owner.kind, result.owner.read)} · as_of ${result.as_of}`,
      ),
      {
        data: true,
        fixed: true,
        units: [
          [`Title: ${result.title}`],
          [`Brief: ${result.brief === "" ? "none" : result.brief}`],
          [`On: ${result.owner.path ?? result.owner.title}`],
          [result.last.why === undefined ? changed : `${changed}: ${result.last.why}`],
        ],
      },
      ...(result.owner.path === undefined ? byIdOnly(result.owner.read) : []),
      ...(result.headings === undefined
        ? []
        : [
            fixed("No heading matched. Its headings:"),
            { data: true, units: result.headings.map((h) => [`- ${h}`]) },
          ]),
      ...(result.body === undefined
        ? []
        : [
            {
              data: true,
              title: () =>
                `${result.section === undefined ? "Body" : `Section ${result.section}`} ${rangeOf(result.slice)}`.trimEnd(),
              units: [textLines(result.body, "  ")],
            },
          ]),
      commentsPart(result, calls),
      ...readTail(result.cursor, result.ref, result.section !== undefined, calls),
    ],
    more:
      calls.surface.face === "mcp"
        ? `Read it in parts with ${readTool} section or cursor.`
        : "Read it in parts with --section or --cursor.",
  };
}

/** A source: its own fields as data, and the call that reads what holds it. */
function sourceRendered(result: SourceView, calls: Calls): Rendered {
  const { owner } = result;
  return {
    parts: [
      fixed(
        `${result.ref} · ${result.kind} source on ${levelWords(owner.kind, owner.read)} · as_of ${result.as_of}`,
      ),
      {
        data: true,
        fixed: true,
        units: [
          [`Title: ${result.title}`],
          ...(result.key === undefined ? [] : [[`Key: ${result.key}`]]),
          ...(result.url === undefined ? [] : [[`URL: ${result.url}`]]),
          ...(result.who === undefined ? [] : [[`Who: ${result.who}`]]),
          ...(result.at === undefined ? [] : [[`Sent: ${result.at}`]]),
          [`On: ${owner.path ?? owner.title}`],
        ],
      },
      ...(owner.path === undefined ? byIdOnly(owner.read) : []),
      fixed(
        owner.kind === "task"
          ? `What holds it: ${calls.task(owner.read)}`
          : `What holds it: ${calls.read(owner.read)}`,
      ),
    ],
    more: "",
  };
}

/** A text's first `n` characters as this answer's part of it, and the cursor after them. */
function firstChars<T extends { slice?: Slice | undefined; cursor?: string | undefined }>(
  result: T,
  chars: readonly string[],
  n: number,
  key: "body" | "description",
): T {
  const from = result.slice?.from ?? 0;
  const of = result.slice?.of ?? chars.length;
  return {
    ...result,
    [key]: chars.slice(0, n).join(""),
    slice: { from, to: from + n, of },
    cursor: `b${String(from + n)}`,
  };
}

/** A page's answer within the tool's budget, its body cut where the answer ends. */
function pageSized(result: PageView, calls: Calls): Rendered {
  const max = budgetOf("page.read");
  // The body is sized without the comments: they come after it, and give way first.
  const { comments, comments_more, ...bare } = result;
  const withComments = (page: PageView): Rendered =>
    pageRendered(
      {
        ...page,
        ...(comments === undefined ? {} : { comments }),
        ...(comments_more === undefined ? {} : { comments_more }),
      },
      calls,
    );
  if (bare.body === undefined || fitsWhole(pageRendered(bare, calls), max)) {
    return withComments(bare);
  }
  const chars = Array.from(bare.body);
  const shown = (n: number) => firstChars(bare, chars, n, "body");
  return withComments(
    shown(
      Math.max(
        1,
        largest(0, chars.length - 1, (n) => fitsWhole(pageRendered(shown(n), calls), max)),
      ),
    ),
  );
}

/**
 * Where a project stands, in the product's words and by IDs only: archived, itself or by a level
 * above, which leaves its tasks open and filing there possible; and how many open tasks are in it,
 * with the search that lists them.
 */
function placedLines(result: NodeView, calls: Calls): string[] {
  const kept = "Its tasks stay open and found, and tasks can still be filed in it.";
  return [
    ...(result.archived === true ? [`Archived. ${kept}`] : []),
    ...(result.archived_in === undefined
      ? []
      : [`Archived above: ${result.archived_in} is archived. ${kept}`]),
    ...(result.open_tasks === undefined
      ? []
      : [
          result.open_tasks === 0
            ? "Open tasks: none"
            : `Open tasks: ${String(result.open_tasks)}, listed by ${act(calls.surface, `${toolOf("task.search")} q "project:${result.id}"`, ["find", `project:${result.id}`])}`,
        ]),
  ];
}

// A node's read is paged by count. Its first answer gives the first NODE_FIRST rows of each list,
// with each list's total; past them, each list reads on by a call of its own (`lp6`: the pages
// from their 7th row), which gives that list's next NODE_PAGE rows alone. Each field of a row is
// cut to a number of characters, so an answer's size follows from its counts alone and nothing of
// it is ever left out. The first answer also gives the person's instructions (whole, with room of
// their own), the description's start and the levels above. A text cut here ends with the call
// that reads its rest, which gives that text alone.

/** Rows of each list in a node's first answer. */
const NODE_FIRST = 6;

/** Rows of one list on a page of its own: the operation's own page of a list. */
const NODE_PAGE = 25;

/** The characters of each field a node's read shows, whole in ordinary use; the rest is said. */
const NODE_CHARS = {
  title: 120,
  brief: 200,
  url: 200,
  by: 40,
  who: 120,
  on: 120,
  note: TRAIL_NOTES.chars,
  description: 1_500,
} as const;

/** The levels above a node whose head lines its first answer gives; the rest are counted. */
const NODE_LEVELS = 3;

/** A node's lists, in the order an answer gives them, each with the letter of its own cursor. */
const NODE_LIST_ORDER = [
  ["p", "pages", "Pages"],
  ["t", "task_pages", "Pages of its tasks"],
  ["n", "notes", "Notes, newest"],
  ["s", "sources", "Sources"],
  ["k", "links", "Links to"],
] as const;

const cappedPage = <P extends PageLine>(page: P): P => ({
  ...page,
  title: clip(page.title, NODE_CHARS.title),
  brief: clip(page.brief, NODE_CHARS.brief),
  by: clip(page.by, NODE_CHARS.by),
});

const cappedSource = (source: KnownSource): KnownSource => ({
  ...source,
  title: clip(source.title, NODE_CHARS.title),
  ...(source.who === undefined ? {} : { who: clip(source.who, NODE_CHARS.who) }),
  ...(source.url === undefined ? {} : { url: clip(source.url, NODE_CHARS.url) }),
});

const cappedLink = (link: NodeLink): NodeLink => ({
  ...link,
  title: clip(link.title, NODE_CHARS.title),
  ...(link.brief === undefined ? {} : { brief: clip(link.brief, NODE_CHARS.brief) }),
  ...(link.url === undefined ? {} : { url: clip(link.url, NODE_CHARS.url) }),
  on: clip(link.on, NODE_CHARS.on),
});

/**
 * A note as a row of a node's list: its first NODE_CHARS.note characters, with the call that reads
 * the rest. The person's note to agents is given with the instructions on the first answer,
 * whatever its age: its row only points there.
 */
function noteRow(note: NodeNote, target: string, calls: Calls): string[] {
  const head = nodeNoteHead({ ...note, by: clip(note.by, NODE_CHARS.by) });
  if (isNodeInstruction(note)) {
    return [`${head}the user's note for agents, given with the instructions on the first answer`];
  }
  return [
    ...entryLines(
      head,
      noteText(note, Array.from(note.text).slice(0, NODE_CHARS.note), target, calls),
    ),
    ...fileLines(note.files),
  ];
}

/** A row of `list` as a node's read shows it. */
function rowOf(
  result: NodeView,
  list: (typeof NODE_LIST_ORDER)[number][1],
  k: number,
  target: string,
  calls: Calls,
) {
  switch (list) {
    case "pages": {
      const p = result.pages[k];
      return p === undefined ? undefined : [pageLine(cappedPage(p))];
    }
    case "task_pages": {
      const p = result.task_pages[k];
      return p === undefined ? undefined : [`${pageLine(cappedPage(p))} · on ${p.task}`];
    }
    case "notes": {
      const note = result.notes?.[k];
      return note === undefined ? undefined : noteRow(note, target, calls);
    }
    case "sources": {
      const source = result.sources?.[k];
      return source === undefined ? undefined : [knownSourceLine(cappedSource(source))];
    }
    case "links": {
      const link = result.links?.[k];
      return link === undefined ? undefined : [linkLine(cappedLink(link))];
    }
  }
}

/** A level above a node, by its head line: its title, brief and pages. levelReads reads it. */
function levelLine(level: Level): string {
  const brief = level.brief === "" ? "no brief" : clip(level.brief, NODE_CHARS.brief);
  const described = level.has_description ? " · description: read it" : "";
  const count = `${String(level.count)} page${level.count === 1 ? "" : "s"}`;
  return `${LEVEL_WORD[level.kind]} ${level.path ?? clip(level.title, NODE_CHARS.title)}: ${brief}${described} · ${count}`;
}

/**
 * The person's texts for agents a node's first answer gives, whole, with room of their own: its
 * own, then those of every level above.
 */
function nodeInstructionLines(result: NodeView, target: string, calls: Calls): string[] {
  const on = result.kind === "space" ? "the space" : result.id;
  const older = result.instructions_more ?? 0;
  return [
    ...forAgentsLines(result.for_agents, on),
    ...nodeInstructions(result.instructions ?? [], on, calls, 0, target),
    ...(older === 0
      ? []
      : [`+${String(older)} older notes for agents on ${on}, not shown: the newest are above`]),
    ...levelInstructions(result.above, calls),
  ];
}

/**
 * The description's start on a node's first answer, then the call that reads its rest, outside
 * the description's data.
 */
function descriptionParts(result: NodeView, target: string, calls: Calls): Part[] {
  const all = Array.from(result.description);
  const shown = all.slice(0, NODE_CHARS.description);
  const of = result.slice?.of ?? all.length;
  if (of === 0) return [];
  return [
    {
      data: true,
      fixed: true,
      units: [
        [
          shown.length >= of
            ? "Description"
            : `Description (chars 1-${String(shown.length)} of ${String(of)})`,
          ...textLines(shown.join(""), "  "),
        ],
      ],
    },
    ...(shown.length >= of
      ? []
      : [
          fixed(
            `  ... (+${String(of - shown.length)} chars: ${calls.read(target, `b${String(shown.length)}`)})`,
          ),
        ]),
  ];
}

/** What a node's read is of, outside the data block: never its name, which is data. */
const nodeHead = (result: Pick<NodeView, "kind" | "id">): string =>
  result.kind === "space" ? "The space" : `${LEVEL_WORD[result.kind]} ${result.id}`;

/** One answer of a node's read, by count (above). */
function nodeRendered(result: NodeView, calls: Calls): Rendered {
  const target = result.kind === "space" ? "space" : result.id;
  const from = result.offset ?? 0;
  const first = from === 0 && result.only === undefined;
  const rows = first ? NODE_FIRST : NODE_PAGE;
  const lists = NODE_LIST_ORDER.filter(
    ([, list]) => result.only === undefined || result.only === list,
  );
  const listParts = lists.flatMap(([letter, list, name]): Part[] => {
    const held = (result[list] ?? []).length;
    const total = from + held + (result.more[list] ?? 0);
    const shown = Array.from({ length: Math.min(rows, held) }, (_, k) =>
      rowOf(result, list, k, target, calls),
    ).filter((row): row is string[] => row !== undefined);
    const next = from + shown.length;
    return [
      {
        data: true,
        fixed: true,
        units:
          shown.length === 0
            ? first && list === "pages"
              ? [["Pages: none"]]
              : []
            : [[`${name}, ${String(from + 1)}-${String(next)} of ${String(total)}`], ...shown],
      },
      ...(total > next
        ? [
            fixed(
              `+${String(total - next)} more: ${calls.read(target, `l${letter}${String(next)}`)}`,
            ),
          ]
        : []),
    ];
  });
  const above = result.above.slice(0, NODE_LEVELS);
  const beyond = result.above[NODE_LEVELS - 1];
  const forAgents = first ? nodeInstructionLines(result, target, calls) : [];
  const which = result.only === undefined ? "its lists" : `its ${result.only.replace("_", " ")}`;
  return {
    parts: [
      fixed(
        first
          ? `${nodeHead(result)} · as_of ${result.as_of}`
          : `${nodeHead(result)}: ${which} from row ${String(from + 1)} · as_of ${result.as_of}`,
      ),
      ...(forAgents.length === 0 ? [] : [{ fixed: true, whole: true, units: [forAgents] }]),
      ...(first
        ? [
            {
              data: true,
              fixed: true,
              units: [
                [result.path === undefined ? `Title: ${result.title}` : `Project: ${result.path}`],
                [`Brief: ${result.brief === "" ? "none" : result.brief}`],
              ],
            } satisfies Part,
            ...(result.path === undefined ? byIdOnly(result.id) : []),
            fixed(...placedLines(result, calls)),
            ...descriptionParts(result, target, calls),
          ]
        : // A later page of its lists still says which project they are of.
          projectParts(result.id, result.path, "Project")),
      ...listParts,
      ...(first && above.length > 0
        ? [
            {
              data: true,
              fixed: true,
              units: [
                ["Known above it, nearest first:"],
                ...above.map((level) => [levelLine(level)]),
              ],
            } satisfies Part,
            ...levelReads(above, calls),
            ...(result.above.length > NODE_LEVELS && beyond !== undefined
              ? [
                  fixed(
                    `+${String(result.above.length - NODE_LEVELS)} more levels above: ${calls.read(beyond.read)}`,
                  ),
                ]
              : []),
          ]
        : []),
    ],
    more: "",
  };
}

/**
 * A node's answer as its counts make it: never cut, so its room is its whole size. Its counts and
 * caps keep it within the budget for ordinary text; the person's instructions have room of their
 * own, and a dense script may take more.
 */
function nodeSized(result: NodeView, calls: Calls): Rendered & { extra: number } {
  const rendered = nodeRendered(result, calls);
  return { ...rendered, extra: Math.max(0, wholeTokens(rendered) - budgetOf("page.read")) };
}

const counted = (n: number, word: string): string | false =>
  n > 0 && `${String(n)} ${word}${n === 1 ? "" : "s"}`;

/** What went to the Trash with the tasks, or came back with them: ` with 1 subtask and 2 pages`. */
function alongText(along: OutputOf<"task.delete">["along"]): string {
  if (along === undefined) return "";
  const said = [counted(along.subtasks, "subtask"), counted(along.pages, "page")].filter(
    (part): part is string => part !== false,
  );
  return said.length === 0 ? "" : ` with ${said.join(" and ")}`;
}

type PartView = Extract<PageRead, { view: "part" }>;

/**
 * A part of one text of a node and the cursor for its next part: the user's note to agents outside
 * the data block, as in the read of the node; the description and any other note inside it.
 */
function partRendered(result: PartView, calls: Calls): Rendered {
  const target = result.kind === "space" ? "space" : result.id;
  const on = result.kind === "space" ? "the space" : result.id;
  const { note } = result;
  const { from, to, of } = result.slice;
  const range = `chars ${String(from + 1)}-${String(to)} of ${String(of)}`;
  const what = note === undefined ? "the description" : `note ${note.ref}`;
  const head = fixed(
    `${note === undefined ? "Description" : `${note.ref} · note`} of ${levelWords(result.kind, target)} · as_of ${result.as_of}`,
  );
  if (result.changed === true) {
    return {
      parts: [
        head,
        fixed(
          `${what} is shorter than that cursor: it changed since. Read it from its start: ${calls.read(target, note === undefined ? "b0" : `${note.ref}@0`)}`,
        ),
      ],
      more: "",
    };
  }
  const body: Part =
    note === undefined
      ? {
          data: true,
          fixed: true,
          units: [[`Description, ${range}:`, ...textLines(result.text, "  ")]],
        }
      : isNodeInstruction({ ...note, text: result.text })
        ? {
            fixed: true,
            whole: true,
            units: [
              [
                `${FROM_THE_USER}, on ${on}:`,
                ...entryLines(`- ${note.ref} ${day(note.at)} (${range}): `, result.text),
              ],
            ],
          }
        : {
            data: true,
            fixed: true,
            units: [entryLines(`${nodeNoteHead({ ...note, text: "" })}(${range}) `, result.text)],
          };
  return {
    parts: [
      head,
      ...projectParts(result.id, result.path, "Project"),
      body,
      ...readTail(result.cursor, target, false, calls),
    ],
    more: "",
  };
}

/** A text's part within the tool's budget, cut where the answer ends. */
function partSized(result: PartView, calls: Calls): Rendered {
  const max = budgetOf("page.read");
  if (fitsWhole(partRendered(result, calls), max)) return partRendered(result, calls);
  const chars = Array.from(result.text);
  const { from, of } = result.slice;
  const shown = (n: number): PartView => ({
    ...result,
    text: chars.slice(0, n).join(""),
    slice: { from, to: from + n, of },
    cursor:
      result.note === undefined ? `b${String(from + n)}` : `${result.note.ref}@${String(from + n)}`,
  });
  return partRendered(
    shown(
      Math.max(
        1,
        largest(0, chars.length - 1, (n) => fitsWhole(partRendered(shown(n), calls), max)),
      ),
    ),
    calls,
  );
}

const RENDERERS: Readonly<Record<string, Renderer>> = {
  "page.read": (result: PageRead, { surface }) => {
    const calls = callsOf(surface);
    return result.view === "page"
      ? pageSized(result, calls)
      : result.view === "source"
        ? sourceRendered(result, calls)
        : result.view === "part"
          ? partSized(result, calls)
          : nodeSized(result, calls);
  },
  // The acknowledgement stands outside the data markers: it names the page by its reference and
  // nothing an agent can write, such as the title of what holds it.
  "page.write": (result: OutputOf<"page.write">, { surface }) => {
    const calls = callsOf(surface);
    if (result.result === "stale" || result.result === "ambiguous") {
      return {
        parts: [
          fixed(
            result.result === "stale"
              ? `nothing written: the old words are not in ${result.target} now`
              : `nothing written: the old words stand ${String(result.found ?? 0)} times in ${result.target}: give more of them`,
            `The page as it is now${result.cursor === undefined ? "" : `, its start (read the rest: ${calls.read(result.target)})`}:`,
          ),
          { data: true, clip: true, units: [textLines(result.excerpt ?? "", "  ")] },
        ],
        more: `Read the page with ${calls.read(result.target)}${calls.end}`,
      };
    }
    const word = result.result === "no_change" ? "no change" : result.result;
    const over = result.over ?? [];
    // Where the page lies, by kind and the name a read takes: a page filed in the wrong place shows.
    // A tree's project at the top is an area in the data, as its level is; its ID says project.
    const holder = result.holder;
    const kind = holder?.ref.startsWith("p_") === true ? "project" : holder?.kind;
    const where =
      holder === undefined
        ? ""
        : ` ${result.result === "moved" ? "to" : "on"} ${kind === "space" ? "the space" : `${String(kind)} ${holder.ref}`}`;
    return {
      parts: [
        fixed(
          `${word} ${result.target}${where} · as_of ${result.as_of}${replayed(result)}`,
          over.includes("page")
            ? `${result.target} is over ${String(LIBRARY_BUDGET.pageBytes / 1024)} KB: split it by subject into pages a reader takes in at once.`
            : undefined,
          over.includes("holder")
            ? `What holds ${result.target} has over ${String(LIBRARY_BUDGET.nodePages)} pages: merge pages that cover one subject, or move a page up a level when a second project needs it.`
            : undefined,
        ),
        // A project, or the project whose own text this set, by its path: a task's reference says it.
        ...(kind !== undefined && kind !== "project"
          ? []
          : projectParts(holder?.ref ?? result.target, result.path)),
      ],
      more: "",
    };
  },
  // A page of rows is never cut: its cursor goes on after the last row it lists.
  "tree.list": (result: OutputOf<"tree.list">, { surface }) => {
    const calls = callsOf(surface);
    const { root } = result;
    const word = root.kind === "task" || root.kind === "routine" ? "subtasks" : "tasks";
    const rendered: Rendered = {
      parts: [
        fixed(
          `Tree of ${levelWords(root.kind, root.key)}: ${countsLine(result.counts, word)}${hiddenText(result.hidden, root.key)} · as_of ${result.as_of}`,
        ),
        {
          data: true,
          fixed: true,
          units: [
            [root.path === undefined ? `Title: ${clip(root.title, 200)}` : `Project: ${root.path}`],
            // The rows of a page before that this page's first rows stand under.
            ...(result.continues ?? []).map((above) => [
              `${"  ".repeat(above.depth - 1)}- ${above.key} · ${clip(above.title, 200)} (continued)`,
            ]),
            ...result.rows.map((row) => {
              const form = mapForms(row, "brief");
              return form.brief ?? form.title;
            }),
          ],
        },
        ...(root.path === undefined ? byIdOnly(root.key) : []),
        fixed(
          result.cursor === undefined
            ? undefined
            : `More: ${calls.tree(root.key, result.cursor)}${calls.end}`,
        ),
      ],
      more: "",
    };
    return { ...rendered, extra: Math.max(0, wholeTokens(rendered) - budgetOf("tree.list")) };
  },
  "node.instruct": (result: OutputOf<"node.instruct">) => ({
    parts: [
      fixed(
        `${result.result === "set" ? "set the text for agents on" : "no change"} ${result.target} · as_of ${result.as_of}${replayed(result)}`,
      ),
    ],
    more: "",
  }),
  "space.status": (result: Status, { surface }) => ({
    parts: statusParts(result, surface),
    more: statusMore(surface),
  }),
  "task.get": (result: TaskGet, { surface }) => {
    const calls = callsOf(surface);
    if (result.view === "routine") return routineRendered(result, calls);
    if (result.view === "overview") return overviewRendered(result, calls);
    const request = requestTokens(result.request, calls, result.task.ref);
    if (result.view === "digest") {
      // The user's request has room of its own on top of the budget, and so has the map. Inside
      // it, the user's texts for agents and the other lines never cut count first: only they take
      // it past its target.
      const map =
        result.map === undefined
          ? undefined
          : mapRendered(result.map, result.task.ref, result.as_of, calls, "subtasks");
      // The notes on the tasks a subtask is a subtask of have room of their own too: a subtask
      // reads its own texts as it did before a note stood on its task.
      const inherited = subtaskInstructions(result.subtask_of, calls);
      const room =
        (map === undefined ? 0 : Math.ceil(map.bytes / BYTES_PER_TOKEN.result) + 1) +
        (inherited.length === 0
          ? 0
          : Math.ceil(linesBytes(inherited) / BYTES_PER_TOKEN.result) + 1);
      const shaped = digestRendered(result, calls, map?.parts);
      return {
        ...shaped,
        max: DIGEST_TOKENS,
        extra: Math.max(request, floorTokens(shaped) - room - DIGEST_TOKENS) + room,
      };
    }
    const shaped = sectionsRendered(result, calls);
    return { ...shaped, extra: request + trailRoom(result, calls) };
  },
  "task.update": (result: OutputOf<"task.update">) => {
    const fields = result.fields.length === 0 ? "" : `: ${result.fields.join(", ")}`;
    const head =
      result.result === "updated"
        ? `updated ${result.task}${fields}`
        : result.result === "no_change"
          ? `no change ${result.task}`
          : `review ${result.task}${fields} (applied, marked for the user's review)`;
    // An append is no base: an answer that only appended offers none. A replace is a set, and is.
    const contextOnly =
      result.description === "appended" && result.fields.every((f) => f === "description");
    const inside = insideOf(result);
    return {
      parts: [
        fixed(
          `${head}${contextOnly ? "" : ` · as_of ${result.as_of}`}${replayed(result)}`,
          ...inside.counts,
          ...result.warnings.map((w) => `warning: ${w}`),
        ),
        ...(inside.lines.length === 0 ? [] : [{ data: true, units: inside.lines }]),
      ],
      more: "",
    };
  },
  "entry.add": (result: OutputOf<"entry.add">, { surface }) => ({
    parts: [
      fixed(
        // No as_of: the answer shows none of the task's fields, so it is no base for changing one.
        `${result.kind === "note" ? `noted ${result.entry}` : `logged ${result.entry}`} on ${result.task ?? result.on ?? ""}${inSpace(surface)}${result.kind === "note" ? "" : ` (${result.kind})`}${replayed(result)}`,
      ),
      ...projectParts(result.on ?? "", result.path),
    ],
    more: "",
  }),
  "file.get": (result: OutputOf<"file.get">) => ({
    parts: [
      fixed(
        `copied file ${result.id} (${result.type}, ${sizeWords(result.size)}): read the copy at this path; it goes after a day`,
      ),
      { data: true, units: [[result.path]] },
    ],
    more: "",
  }),
  "task.finish": (result: OutputOf<"task.finish">, { getTask, surface }) => {
    // A task dropped is said as the caller sent it: its stored lifecycle is archived.
    const done = (lifecycle: string) => (lifecycle === "archived" ? "dropped" : lifecycle);
    // Only a routine's time completes and stays active: the time is marked, the routine goes on.
    const what =
      result.lifecycle === "active"
        ? `marked this time of ${result.task}${inSpace(surface)} done · the routine stays active`
        : `${done(result.lifecycle)} ${result.task}${inSpace(surface)}`;
    const head =
      result.result === "completed"
        ? join(
            what,
            wrapWords(result.wrap_state),
            // References or the fixed words only: nothing an agent can write stands here.
            result.library !== undefined &&
              `library: ${typeof result.library === "string" ? result.library : result.library.join(", ")}`,
          )
        : result.result === "no_change"
          ? `no change ${result.task} (already ${done(result.lifecycle)})`
          : `review ${result.task} · waiting for the user's check-off`;
    // Every follow-up by its input path, never cut, without the caller's own title.
    return {
      parts: [
        fixed(
          `${head} · as_of ${result.as_of}${replayed(result)}`,
          ...result.follow_ups.map((f, k) => draftLine(f, `follow_ups.${String(k)}`)),
          ...leftOutLog(result.follow_ups, surface),
          ...(result.warnings ?? []).map((w) => `warning: ${warningFor(w, result.task, surface)}`),
        ),
        { data: true, units: projectLines(result.follow_ups, "follow_ups") },
        { units: heldLines(result.follow_ups, "follow_ups") },
      ],
      more: `Read them with ${act(surface, getTask, ["show", "<task>"])}${surface.face === "mcp" ? "." : ""}`,
    };
  },
  "task.search": (result: Search, { tool, getTask, surface }) =>
    searchRendered(result, tool, getTask, surface),
  "task.add": (result: OutputOf<"task.add">, { getTask, surface }) =>
    addRendered(result, getTask, surface),
  "task.reopen": (result: OutputOf<"task.reopen">) => {
    const head =
      result.result === "reopened"
        ? `reopened ${result.task}`
        : `no change ${result.task} (already ${result.lifecycle})`;
    return {
      parts: [
        fixed(`${head} · as_of ${result.as_of}${replayed(result)}`),
        // A status is a key of the space's own list, which a person or an agent wrote.
        ...(result.result === "reopened"
          ? [{ data: true, fixed: true, units: [[`Status: ${result.status}`]] }]
          : []),
      ],
      more: "",
    };
  },
  "task.delete": (result: OutputOf<"task.delete">) => {
    const refs = (list: readonly string[] | undefined) => (list ?? []).join(", ");
    const head =
      result.result === "moved"
        ? `moved to the Trash ${refs(result.moved)}${alongText(result.along)}`
        : result.result === "restored"
          ? `restored ${refs(result.moved)}${alongText(result.along)}`
          : "no change";
    return {
      parts: [
        fixed(
          `${join(head, result.commit !== undefined && `change ${result.commit}`, `as_of ${result.as_of}`)}${replayed(result)}`,
          result.already !== undefined ? `Already so: ${refs(result.already)}` : undefined,
          result.later !== undefined
            ? `In the Trash from a later change: ${refs(result.later)}`
            : undefined,
          ...(result.restored ?? []).flatMap((task) => [
            ...(task.regrouped === undefined
              ? []
              : [
                  `${task.ref}: its project was gone, it is ${task.regrouped === "inbox" ? "New" : "in the project above"}`,
                ]),
            ...(task.held ?? []).map(
              (held) =>
                `${task.ref}: link ${held.source} stayed with ${held.by}, which holds its key`,
            ),
          ]),
        ),
      ],
      more: "",
    };
  },
  "group.manage": (result: Groups, { tool, surface }) => groupsRendered(result, tool, surface),
  "prefs.manage": (result: Prefs) => prefsRendered(result),
};

/** Whether `entryName` has a compact rendering. Every MCP tool has one (render.test.ts). */
export const hasRenderer = (entryName: string): boolean => Object.hasOwn(RENDERERS, entryName);

/** An entry's result as its compact text, within the entry's result budget. */
export function renderResult(
  entryName: string,
  result: unknown,
  surface: Surface = TOOL_SURFACE,
  random?: Random,
): string {
  const shaped = rendered(entryName, result, surface);
  if (shaped === undefined) {
    // No tool without a renderer is listed; a later entry gets one with its tool.
    return fit(
      {
        parts: [fixed("ok"), { data: true, units: [[JSON.stringify(result)]] }],
        more: "",
      },
      budgetOf(entryName),
      random,
    );
  }
  const answer = fit(shaped.text, shaped.max, random);
  const after = skillsAfter(entryName, result, surface);
  return after === "" ? answer : `${answer}\n${after}`;
}

/** Whether an entry's result shows whole in its tool's text: nothing of it is cut. */
export function showsWhole(
  entryName: string,
  result: unknown,
  surface: Surface = TOOL_SURFACE,
): boolean {
  const shaped = rendered(entryName, result, surface);
  return shaped === undefined || fitsWhole(shaped.text, shaped.max);
}

const budgetOf = (entryName: string): number => findEntry(entryName)?.budget?.max ?? LIMITS.result;

/** An entry's result as its renderer lays it out, with the budget it fits. */
function rendered(
  entryName: string,
  result: unknown,
  surface: Surface,
): { text: Rendered; max: number } | undefined {
  const renderer = RENDERERS[entryName];
  if (renderer === undefined) return undefined;
  const entry = findEntry(entryName);
  const max = budgetOf(entryName);
  const text = (
    renderer as (
      r: unknown,
      t: { getTask: string; tool: string; surface: Surface },
    ) => Rendered & { max?: number; extra?: number }
  )(result, {
    getTask: toolOf("task.get"),
    tool: entry?.faces.mcp?.tool ?? entryName,
    surface,
  });
  return { text, max: Math.min(max, text.max ?? max, LIMITS.result) + (text.extra ?? 0) };
}

// ---------------------------------------------------------------------------------------------
// Errors: `error <code> (<reason>): <one sentence>. <hint>`, then the issues, then the
// current values of a conflict and any candidate rows inside a data block.

const WORD = /^[a-z][a-z_]{0,39}$/;

interface Conflict {
  readonly task?: unknown;
  readonly field?: unknown;
  readonly value?: unknown;
  /** Where it is now, as a call sends it back: shown whole in place of the stored value. */
  readonly place?: unknown;
  readonly version?: unknown;
  readonly by?: unknown;
  readonly at?: unknown;
}

const asText = (value: unknown): string =>
  typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value);

/**
 * A conflicting field's value as a read shows it: a place as a call sends it back, a task's state
 * by its word, else its stored text, cut.
 */
function conflictValue(c: Conflict): string {
  if (typeof c.place === "string") return JSON.stringify(c.place);
  if (c.value === undefined) return "(none)";
  const value = c.value as Record<string, unknown> | null;
  if (typeof value === "object" && value !== null) {
    if (typeof value["lifecycle"] === "string") return value["lifecycle"];
    if (typeof value["wrap_state"] === "string") return wrapWords(value["wrap_state"]) ?? "";
  }
  return JSON.stringify(clip(asText(c.value), 60));
}

/** What the conflicts of a refusal are, by its reason, when they are not changes since the base. */
const CONFLICT_LEADS: ReadonlyMap<unknown, string> = new Map([
  ["already_wrapped", "Wrapped up already"],
  ["key_held", "Holds the key"],
]);

/** An error body as the text a tool result carries, within the error budget. */
export function renderError(body: ErrorBody, random?: Random): string {
  const data = body.data ?? {};
  const reason =
    typeof data["reason"] === "string" && WORD.test(data["reason"]) ? ` (${data["reason"]})` : "";
  const issues = Array.isArray(data["issues"])
    ? (data["issues"] as { path?: unknown; message?: unknown }[])
    : [];
  const conflicts = Array.isArray(data["conflicts"]) ? (data["conflicts"] as Conflict[]) : [];
  const candidates = Array.isArray(data["candidates"]) ? (data["candidates"] as RowLike[]) : [];
  // Which fields conflict and their versions are structured values: they stay whole. Their
  // current values and who wrote them (an actor's label can be a name someone chose) are inside
  // the block, the first to be cut.
  const where = (c: Conflict) => join(asText(c.task), asText(c.field)).replaceAll(" · ", " ");
  const parts: Part[] = [
    fixed(
      `error ${body.code}${reason}: ${messageWithHint(body.message, body.hint, CLI_NAME)}${data["replayed"] === true ? " (replayed)" : ""}`,
      // An issue that only repeats the sentence is said once.
      ...issues
        .filter((issue) => `${asText(issue.message)}.` !== body.message)
        .slice(0, 5)
        .map(
          (issue) =>
            `- ${asText(issue.path) === "" ? "input" : asText(issue.path)}: ${asText(issue.message)}`,
        ),
      conflicts.length === 0
        ? undefined
        : // A wrap-up or a key held whatever the base did not change since it.
          `${CONFLICT_LEADS.get(data["reason"]) ?? "Changed since your base"}: ${conflicts
            .slice(0, 5)
            .map((c) => `${where(c)} (v${asText(c.version)})`)
            .join(", ")}`,
    ),
  ];
  if (conflicts.length > 0) {
    parts.push({
      data: true,
      title: (kept, total) => `Current values (${String(kept)} of ${String(total)})`,
      units: conflicts
        .slice(0, 5)
        .map((c) => [`- ${where(c)} = ${conflictValue(c)} by ${asText(c.by)}`]),
    });
  }
  if (candidates.length > 0) {
    parts.push({
      data: true,
      title: () => "Candidates",
      units: candidates.slice(0, 3).map((row) => [`- ${join(rowLine(row), row.under)}`]),
    });
  }
  // Close names from the space (stored values only in data.suggestions), as data.
  const suggestions = Array.isArray(data["suggestions"])
    ? (data["suggestions"] as unknown[]).filter((s): s is string => typeof s === "string")
    : [];
  if (suggestions.length > 0) {
    parts.push({
      data: true,
      title: () => "Did you mean",
      // A place whole, as the caller sends it back: none is longer than a place takes.
      units: suggestions.slice(0, 5).map((s) => [`- ${clip(s, PLACE_MAX)}`]),
    });
  }
  return fit({ parts, more: "Read the task again for the rest." }, ERROR_TOKENS, random);
}

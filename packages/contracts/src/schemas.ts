// Shared field schemas for the entries.
//
// Inputs carry the limits and SafeText, and leave the formats of references, `base`, paths and
// source keys to the handler, which resolves them anyway and answers `invalid_input` or
// `not_found` with a hint. Every pattern costs definition tokens in every tool that uses the field.
// Descriptions are short for the same reason. Outputs keep their patterns.
//
// Every pattern carries the `u` flag, so Zod reads it by code point, as Ajv and JSON Schema do.
import { z } from "zod";
import { USER_LIMITS } from "./limits.ts";
import { under, type Pairs } from "./define.ts";
import { EFFORT_KEY_MAX } from "./preferences.ts";
import { ENDED_RUN_STATES, ROW_RUN_STATES, RUN_PERMISSIONS, type RunOption } from "./runs.ts";
import { safeLine, safeName, safeText } from "./safe-text.ts";

export { USER_LIMITS };

/**
 * The agent limits, tighter than the user's on purpose to keep results inside the token budgets.
 * Entries list them in `agent.max`, so `mcp-tools.json` carries them.
 */
export const AGENT_LIMITS = {
  title: 200,
  brief: 240,
  description: 8_000,
  /** A log entry or note through `add_entry`, and a draft's log entry. */
  entry: 2_000,
  outcome: 600,
  sourceTitle: 200,
} as const;

/** Crockford base32 in lower case, the alphabet of every ID. */
const B32 = "[0-9a-hjkmnp-tv-z]";

export const patterns = {
  taskRef: /^[A-Z]{1,6}-[1-9][0-9]{0,9}$/u,
  /** `<epoch>.<seq>.<tag>`, such as `1.1046.5n0w8k3q`. */
  asOf: /^[0-9]{1,10}\.[0-9]{1,15}\.[0-9a-hjkmnp-tv-z]{8}$/u,
  /** 16 to 64 characters from `[A-Za-z0-9_-]`. */
  requestId: /^[A-Za-z0-9_-]{16,64}$/u,
  isoDate: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u,
  /** An instant in UTC, as `Date.toISOString()` writes it, with or without milliseconds. */
  instant: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{3})?Z$/u,
  /** A note or log entry ordinal within its task: `n2`, `l3`. */
  entryRef: /^[nl][1-9][0-9]{0,5}$/u,
} as const;

export const idPattern = (prefix: string) => new RegExp(`^${prefix}_${B32}{26}$`, "u");

// ---------------------------------------------------------------------------------------------
// Inputs

/** A task reference (`M-14`) or ID (`t_...`). */
export const TaskRefInput = z.string().max(40);

/**
 * The task of a call that defaults to the session's. A connection that is no session and names
 * none is refused `unbound`, so the registry check makes every entry that takes it list that.
 */
export const SessionTask = TaskRefInput.describe(
  "Task ref (M-14) or ID; default: this session's task",
).optional();

/**
 * The one `request_id` schema. Every write entry uses this object, and the registry check
 * refuses any other. Every input string states a maximum, even where its pattern
 * bounds it.
 */
export const RequestId = z
  .string()
  .max(64)
  .regex(patterns.requestId)
  .describe("New per intended change; reuse it only to retry that call");

/**
 * The `base` schemas, which the registry check requires on writes that change fields: a task's,
 * and a group's, whose base comes from another answer.
 */
/** Where a base comes from, said in these words wherever an agent is told. */
export const BASE_FROM =
  "as_of of a read showing the field, its add, or your own write of that field";
export const Base = z.string().max(40).describe(BASE_FROM);
export const GroupBase = z
  .string()
  .max(40)
  .describe("as_of of the organize list that showed the project, or of your write of it");

export const Cwd = z.string().max(4096).describe("Your working folder, as an absolute path");

export const Priority = z.int().min(1).max(4);

/** A one-line title: 300 characters for the user. Entries give agents 200. */
export const TitleInput = safeLine(USER_LIMITS.title);

/** A one-line brief: 400 characters for the user. Entries give agents 240. */
export const BriefInput = safeLine(USER_LIMITS.brief);

/** A Markdown description: 64 KiB for the user. Entries give agents 8,000 characters. */
export const DescriptionInput = safeText(USER_LIMITS.description);

/** A log entry: 16 KiB for the user. Entries give agents 2,000 characters. */
const LogInput = safeText(USER_LIMITS.log);

/**
 * The source kinds a caller may write. Outputs take every kind storage keeps
 * (`SOURCE_KINDS`).
 */
const SOURCE_KINDS_IN = [
  "email",
  "chat",
  "ticket",
  "pr",
  "issue",
  "doc",
  "calendar",
  "session",
  "web",
] as const;

/** A link to where a task came from. Stored lean: no message bodies. */
export const SourceInput = z.strictObject({
  key: z.string().max(512).describe("<namespace>:<id>, such as jira:LUM-212").optional(),
  kind: z.enum(SOURCE_KINDS_IN).describe("Source kind"),
  title: safeLine(USER_LIMITS.sourceTitle).describe("Subject, chat or ticket title"),
  who: safeLine(120).describe("Sender or counterpart").optional(),
  url: z
    .string()
    .max(USER_LIMITS.url)
    .regex(/^\P{Cc}*$/u)
    .describe("Link")
    .optional(),
  at: z
    .string()
    .max(40)
    .describe("When it was sent: ISO date, or instant with its offset")
    .optional(),
});

/**
 * A folder on this machine: `"cwd"`, the caller's working folder from its `cwd` field, an absolute
 * path, or one under `~`. The service checks it and stores it with the home written as `~`.
 */
export const FolderInput = z.string().min(1).max(4096);

/**
 * When something happened, for work that existed before it was added here: an ISO date or an
 * instant with its offset, never in the future. The service reads it (ops/dates.ts).
 */
export const PastInput = z.string().max(40);

/**
 * Where a task goes: a project by its path of names from the top (`Home/Garden`, any depth) or by
 * its ID, the task it becomes a step of, or the space itself.
 */
/** The most characters a place takes: a project's path, or a task's `under`. */
export const PLACE_MAX = 250;

export const UnderInput = safeName(PLACE_MAX).describe(
  'Project by path ("Home/Garden") or ID, a task to be a subtask of (M-14), or "space"',
);

/** Where a task is: its project's path of names from the top, or the task it is a step of. */
export const UnderOutput = z
  .string()
  .describe('Its project by path ("Home/Garden"), or the task it is a subtask of; else none');

/** One task to create. */
export const TaskDraft = z.strictObject({
  title: TitleInput.describe("Title"),
  brief: BriefInput.describe("One line: what the task is now").optional(),
  under: UnderInput.describe(
    'Path ("Home/Garden"), ID or task (M-14); only its last level may be new',
  ).optional(),
  status: safeLine(40).describe("open, review, blocked or backlog; default open").optional(),
  inbox: z
    .boolean()
    .describe("New, for the user to sort; default without under or status")
    .optional(),
  priority: Priority.describe("1 highest, 4 none: read skill setting-priority first").optional(),
  effort: safeLine(EFFORT_KEY_MAX)
    .describe("A size of the space: read skill sizing-effort first")
    .optional(),
  due: safeLine(40).describe("ISO date or phrase: fri, +3d").optional(),
  blocked_on: safeLine(USER_LIMITS.blockedOn)
    .describe("Who or what blocks it; give status blocked with it")
    .optional(),
  focus: z
    .boolean()
    .describe("Star it: on Today until cleared. Only when the user asks")
    .optional(),
  created: PastInput.describe(
    "When it was created, only for work that existed before: ISO date or instant",
  ).optional(),
  folder: FolderInput.describe('Its folder: "cwd", an absolute folder or one under ~').optional(),
  sources: z.array(SourceInput).max(10).describe("Where it came from").optional(),
  description: DescriptionInput.describe("Markdown").optional(),
  log: LogInput.describe("Log entry; also added to a matched task that lacks it").optional(),
  on_existing: z
    .enum(["return", "add_sources", "create_new"])
    .describe("When a source key matches; default return")
    .optional(),
});

/** A schedule in words (repeat.ts), for a routine you do. */
export const RepeatWords = safeLine(120).describe(
  'A routine you do: "every saturday", "weekdays at 7", "the first monday of every month"',
);

/** The agent limits of a source's fields, for an entry's `agent.max` through `under()`. */
export const SOURCE_AGENT_MAX: Pairs<number> = [["title", AGENT_LIMITS.sourceTitle]];

/** The agent limits of a task draft's fields, for an entry's `agent.max` through `under()`. */
export const DRAFT_AGENT_MAX: Pairs<number> = [
  ["title", AGENT_LIMITS.title],
  ["brief", AGENT_LIMITS.brief],
  ["description", AGENT_LIMITS.description],
  ["log", AGENT_LIMITS.entry],
  ...under("sources[]", SOURCE_AGENT_MAX),
];

/**
 * What `entry.add` writes: the log kinds except `handoff`, which no tool offers,
 * and `note`. Outputs take every log kind storage keeps (`LOG_KINDS`).
 */
export const ENTRY_KINDS_IN = [
  "progress",
  "evidence",
  "decision",
  "blocker",
  "question",
  "note",
] as const;

// ---------------------------------------------------------------------------------------------
// Outputs. Results are plain values: no transforms and no defaults. A field that carries a stored value
// accepts every value storage can keep, not only what a caller may write.

/** The log kinds storage keeps (`log_entries.kind`). */
export const LOG_KINDS = [
  "progress",
  "evidence",
  "blocker",
  "decision",
  "question",
  "handoff",
] as const;

/**
 * The source kinds storage keeps (`sources.kind`), without a CHECK
 * constraint, so the writer refuses any other kind.
 */
export const SOURCE_KINDS = [
  "email",
  "chat",
  "ticket",
  "pr",
  "issue",
  "doc",
  "calendar",
  "crash",
  "session",
  "book",
  "web",
  "other",
] as const;

export const AsOf = z
  .string()
  .regex(patterns.asOf)
  .describe("The space's position when this answer was made");

/**
 * A write's `as_of`: the position of its own commit, or of the space it was judged on when it
 * changed nothing, in its first answer and in every retry. A caller passes it as the base of its
 * next write, which is then refused when something it has not seen changed since. The names and
 * lists in the answer are read when it is made, and may be newer.
 */
export const WriteAsOf = AsOf.describe(
  "This write's position: your next base. Names and lists here may be newer",
);

export const TaskId = z.string().regex(idPattern("t")).describe("Task ID");
export const TaskRef = z.string().regex(patterns.taskRef).describe("Task reference");
export const SourceId = z.string().regex(idPattern("s")).describe("Source ID");
export const Lifecycle = z.enum(["active", "completed", "archived"]).describe("Lifecycle");
export const WrapState = z.enum(["pending", "wrapped"]).describe("Wrap-up state");
/**
 * A retry's mark. A retry repeats what the write did, from what it stored; the names and lists in
 * its answer are read as of now, and its `as_of` dates them.
 */
export const Replayed = z
  .boolean()
  .describe("True on a retry: what the write did, with names and lists as of now");
/** A write that became the caller's newest step on Undo: its commit, the change Undo takes back. */
export const Step = z
  .string()
  .regex(idPattern("op"))
  .describe("This write is your newest Undo step: the change Undo takes back");
export const Warnings = z.array(z.string()).describe("Warnings, one sentence each");

/** A folder inside one whose change a write made: one that moved along with it, or stayed. */
const InsideFolder = z.strictObject({
  kind: z.enum(["project", "task"]).describe("Whose folder it is"),
  name: z.string().describe("A project's name, when it could be read").optional(),
  ref: TaskRef.optional(),
  folder: z.string().max(4096).describe("Where it is now, the home as ~"),
});

/**
 * What a folder change did to the folders inside the old one: an old folder that is gone and found
 * at the new place was moved, and each folder inside it that is there in the new one moved along;
 * the others stayed, for one reason.
 */
export const InsideFolders = {
  moved: z
    .int()
    .min(0)
    .max(1_000_000)
    .describe("Folders inside the old one that moved along: it was moved, and they are in it")
    .optional(),
  followed: z.array(InsideFolder).max(20).describe("The first of them").optional(),
  stayed: z
    .int()
    .min(0)
    .max(1_000_000)
    .describe("Folders inside the old one that stayed")
    .optional(),
  stayed_because: z
    .enum(["old_folder_there", "old_folder_unseen", "unchecked", "not_in_new_folder"])
    .describe("Why they stayed: old folder there or unseen, unchecked, or not in the new one")
    .optional(),
  kept: z.array(InsideFolder).max(20).describe("The first of them").optional(),
};

/** The other projects that have a project's folder here too: any number of projects may share one. */
export const AlsoProjects = z
  .array(
    z.strictObject({
      id: z.string().regex(idPattern("p")).describe("Its ID"),
      name: z.string().describe("Its name now"),
    }),
  )
  .max(1000)
  .describe("Other projects with this folder here");

/** A draft that matched several active tasks by its source keys: none was picked. */
export const SeveralMatch = z.array(TaskRef).describe("Several active matches: pick one");
export const LogAdded = z.boolean().describe("The draft's log entry was added");
/**
 * A draft's log entry that this request added to no task: several match, or the match is finished.
 * A task may hold it from an earlier call all the same.
 */
export const LogLeftOut = z
  .literal(true)
  .describe("This request added its log to no task: check the matched task before filing it");

/** A new task's sources whose key another active task holds: each is linked without its key. */
export const HeldSources = z
  .array(
    z.strictObject({
      source: z.int().min(0).max(9).describe("Index in the draft's sources"),
      held_by: TaskRef.describe("The task that holds its key"),
    }),
  )
  .describe("Sources linked without their key, which another task holds");

/**
 * A task's due commitment as the store keeps it: a date-only `due_date`, never shifted to UTC, or a
 * timed `due_at` with its IANA zone `due_tz`. A task without one leaves the field out.
 */
export const DueOutput = z.union([
  z.string().regex(patterns.isoDate),
  z.strictObject({
    at: z.string().regex(patterns.instant).describe("Due time, in UTC"),
    tz: z.string().describe("IANA time zone of the commitment"),
  }),
]);

/** One task in a list. */
export const TaskRow = z.strictObject({
  id: TaskId,
  ref: TaskRef,
  title: z.string().describe("Title"),
  lifecycle: Lifecycle,
  status: z.string().describe("Status key"),
  inbox: z.boolean().describe("New: the user has not sorted it yet"),
  priority: z.int().min(1).max(4).describe("1 highest, 4 none"),
  effort: z.string().describe("Effort").optional(),
  due: DueOutput.describe("Due date, or a due time with its zone").optional(),
  under: UnderOutput.optional(),
  deleted: z
    .strictObject({
      at: z.string().regex(patterns.instant).describe("When"),
      by: z.string().describe("Who: user, import or the actor's label"),
      change: z.string().regex(idPattern("op")).describe("The change that moved it").optional(),
    })
    .describe("In the Trash: who moved it there. Tell the user; never add it again")
    .optional(),
});

/** A skill's name, as its folder spells it: the Agent Skills format's alphabet, 64 at most. */
export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const SKILL_NAME_CHARS = 64;

/**
 * One of the user's skills: TTasks' defaults, edited or not, and the user's own. Its text is the
 * user's instruction to their agents, as a note for agents is, and is never framed as data.
 */
export const SkillRow = z.strictObject({
  name: z.string().describe("Skill name"),
  when: z.string().describe("When to read it").optional(),
  problem: z.string().describe("Why the user's file for it is not used").optional(),
  text: z.string().describe("The skill: the user's instructions, when asked for").optional(),
});

/** The user's skill folders a list does not read, past its cap. */
export const SkillsUnread = z
  .int()
  .min(1)
  .max(1_000_000)
  .describe("Skill folders not read, past the cap: one is read only by its name")
  .optional();

/** An instant in milliseconds since the epoch. */
const Millis = z.int().min(-8_640_000_000_000_000).max(8_640_000_000_000_000);
/** A commit's sequence number, or a count. */
const Count = z.int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Questions agents asked that wait for the person, newest first, as a task's or node's row has them. */
const WaitingQuestions = z
  .array(
    z.strictObject({
      ref: z.string().describe("The log entry, such as l3, or the run that ended with it"),
      by: z.string().describe("The agent that asked"),
      instance: z.string().describe("The instance of the run that asked").optional(),
      text: z.string().max(300).describe("Its first 300 characters"),
      at: Millis.describe("When it was asked"),
    }),
  )
  .max(10)
  .describe("Questions agents asked that wait for the person, newest first")
  .optional();

/** The options a run switches on or off; one absent is the app's own default. */
export const RunOptionsShape = z.strictObject({
  fast: z.boolean().describe("Fast: the app's faster service").optional(),
  ultracode: z.boolean().describe("Ultracode: Claude Code's workflows").optional(),
} satisfies Record<RunOption, unknown>);

/**
 * A task's compact row: the change feed's form, which the page's lists draw. A column that is null
 * in the space is left out. It carries no long text (description, outcome, notes), only what a row
 * shows of its children: its first three sources, how many more, where it opens here, its
 * newest background run while it works or needs the person, how that run ended once it did, and
 * the questions that wait.
 */
export const CompactTaskRow = z.strictObject({
  id: TaskId,
  ref: TaskRef,
  title: z.string().describe("Title"),
  brief: z.string().describe("One line: what the task is now").optional(),
  lifecycle: Lifecycle,
  status: z.string().describe("Status key"),
  inbox: z.boolean().describe("New: the user has not sorted it yet"),
  priority: z.int().min(1).max(4).describe("1 highest, 4 none").optional(),
  effort: z.string().describe("Effort").optional(),
  due_date: z.string().describe("Due date, YYYY-MM-DD").optional(),
  due_at: Millis.describe("Due time").optional(),
  due_tz: z.string().describe("The due time's IANA zone").optional(),
  planned_for: z.string().describe("Day planned for").optional(),
  focus_on: z.string().describe("Day starred for").optional(),
  owner: z.string().describe("Owner").optional(),
  blocked_on: z.string().describe("Who or what blocks it").optional(),
  parent: z.string().describe("The node it sits under: a task, a project or the space"),
  above: TaskId.describe("The task it is a subtask of").optional(),
  position: z.string().describe("Order key among its siblings"),
  wrap_state: WrapState.optional(),
  completed_at: Millis.describe("When it was completed").optional(),
  finished_at: Millis.describe("When it was completed or dropped").optional(),
  deleted_at: Millis.describe("When it was deleted").optional(),
  created_at: Millis.describe("When it was created"),
  version: Count.describe("The seq of its last change"),
  touched: Count.describe("The seq of its or a child's last change").optional(),
  blocked_since: Millis.describe("When it became blocked").optional(),
  sources: z
    .array(
      z.strictObject({
        id: SourceId,
        kind: z.string().describe("Source kind"),
        title: z.string().describe("Title"),
        who: z.string().describe("Sender or counterpart").optional(),
        ref: z.string().describe("Its key in its own system").optional(),
        url: z.string().describe("Link").optional(),
      }),
    )
    .describe("Its first three sources")
    .optional(),
  sources_more: Count.describe("How many more sources it has").optional(),
  place: z
    .union([
      z.strictObject({
        state: z.enum(["here", "missing"]).describe("Its or its project's folder here, or missing"),
      }),
      z.strictObject({
        state: z.literal("elsewhere").describe("Only on another computer"),
        machine: z.string().describe("That computer's name"),
      }),
    ])
    .describe("Where it opens on this computer: its folder there, or another computer")
    .optional(),
  run: z
    .strictObject({
      id: z.string().describe("The run's ID"),
      state: z
        .enum(ROW_RUN_STATES)
        .describe(
          "It works, ended asking the person, or was open when this copy's backup was made",
        ),
      instance: z.string().describe("The run's agent instance"),
    })
    .describe("Its newest background run, while it works, needs the person, or is recorded")
    .optional(),
  ran: z
    .strictObject({
      id: z.string().describe("The run's ID"),
      state: z.enum(ENDED_RUN_STATES).describe("How it ended"),
      reason: z.string().describe("Why it failed or timed out: the run's code").optional(),
      instance: z.string().describe("The run's agent instance"),
      at: Millis.describe("When it ended"),
      answered: z.literal(true).describe("It ended with its agent's final answer").optional(),
      error: z.string().max(300).describe("Its agent's error, its first 300 characters").optional(),
    })
    .describe("Its newest background run, once that ended")
    .optional(),
  last: z
    .strictObject({
      open: z.string().describe("The instance of its newest Open that was not refused").optional(),
      run: z.string().describe("The instance of its newest run").optional(),
      model: z.string().describe("The model its newest run named").optional(),
      effort: z.string().describe("The effort level its newest run named").optional(),
      options: RunOptionsShape.describe("The options its newest run switched on or off").optional(),
      permission: z.enum(RUN_PERMISSIONS).describe("The access its newest run had").optional(),
    })
    .describe("The agent instances it was last opened in and ran with, and what that run asked")
    .optional(),
  questions: WaitingQuestions,
  questions_more: Count.describe("How many more questions wait").optional(),
});

/**
 * A node of the space's tree as the feed carries it: the space, or a project at any depth.
 */
export const CompactNode = z.strictObject({
  id: z.string().max(40).describe("Its ID"),
  kind: z.enum(["space", "project"]).describe("What it is"),
  parent: z.string().max(40).describe("The node it sits under; none for the space").optional(),
  title: z.string().describe("Its name"),
  brief: z.string().describe("A project's one line: what it is; none: not given").optional(),
  position: z.string().describe("Order key among its siblings; none for the space").optional(),
  color: z.string().describe("Its colour").optional(),
  state: z.enum(["active", "archived"]).describe("Archived: kept, out of the places work is filed"),
  deleted_at: Millis.describe("When it was deleted").optional(),
  questions: WaitingQuestions.describe(
    "Its runs' questions that wait for the person, newest first: a project's or the space's",
  ),
});
export type CompactNode = z.infer<typeof CompactNode>;

/** The most tasks a read names as holding a source's key. */
export const CAPTURES_TO_MAX = 5;

export const SourceOutput = z.strictObject({
  id: SourceId.describe("Source ID: detach or put back by it"),
  key: z.string().describe("Source key").optional(),
  kind: z.enum(SOURCE_KINDS).describe("Source kind"),
  title: z.string().describe("Title"),
  who: z.string().describe("Sender or counterpart").optional(),
  url: z.string().describe("Link").optional(),
  at: z.string().describe("When it was sent").optional(),
  ref: z.string().describe("Its key, held by another task").optional(),
  captures_to: z
    .array(TaskRef)
    .max(CAPTURES_TO_MAX)
    .describe("Active tasks with its key: captures go there")
    .optional(),
  captures_more: Count.describe("How many more tasks have its key").optional(),
  removed: z
    .strictObject({
      at: z.string().describe("When, ISO date and time"),
      by: z.string().describe("Actor that detached it"),
    })
    .describe("Detached from the task; put_back_sources brings it back")
    .optional(),
});

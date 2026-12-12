// task.update: change an active task's fields, brief, description, group and sources.
import { z } from "zod";
import { defineEntry, under } from "../define.ts";
import { EFFORT_KEY_MAX } from "../preferences.ts";
import { safeLine, safeText } from "../safe-text.ts";
import {
  AGENT_LIMITS,
  WriteAsOf,
  Base,
  DescriptionInput,
  Cwd,
  FolderInput,
  InsideFolders,
  Priority,
  Replayed,
  Step,
  RepeatWords,
  RequestId,
  SOURCE_AGENT_MAX,
  SourceInput,
  BriefInput,
  TaskRef,
  SessionTask,
  TitleInput,
  UnderInput,
  USER_LIMITS,
  Warnings,
} from "../schemas.ts";
import { FileId, Uploads } from "../files.ts";
import { AS_OF, AS_OF_NEXT, requestId } from "./fixture.ts";

/** The fields a task change can clear. */
export const CLEARABLE = [
  "brief",
  "priority",
  "effort",
  "due",
  "blocked_on",
  "folder",
  "focus",
] as const;

export const TaskUpdateInput = z.strictObject({
  task: SessionTask,
  set: z
    .strictObject({
      title: TitleInput.describe("Title: read skill writing-tasks first").optional(),
      brief: BriefInput.describe("One line: what the task is now").optional(),
      status: safeLine(40)
        .describe("open, review, blocked or backlog; it ends New unless inbox is true")
        .optional(),
      inbox: z
        .boolean()
        .describe("New: in the Inbox for the user to sort, wherever the task sits")
        .optional(),
      priority: Priority.describe("1 highest, 4 none").optional(),
      effort: safeLine(EFFORT_KEY_MAX)
        .describe("A size of the space: read skill sizing-effort first")
        .optional(),
      due: safeLine(40).describe("ISO date or phrase: fri, +3d").optional(),
      blocked_on: safeLine(USER_LIMITS.blockedOn)
        .describe("Who or what blocks it; give status blocked with it")
        .optional(),
      under: UnderInput.describe(
        'Move: a project\'s path or ID; alone: "space", or a task to be a subtask of',
      ).optional(),
      folder: FolderInput.describe('"cwd", an absolute folder or one under ~').optional(),
      focus: z
        .boolean()
        .describe("Star it: on Today until cleared. Only when the user asks")
        .optional(),
      reviewed: z
        .string()
        .max(29)
        .regex(/^(?:l[0-9]{1,9}|ru_[0-7][0-9a-hjkmnp-tv-z]{25})$/u)
        .describe("Newest agent question the user read, l4 or a run ID: it and earlier are done")
        .optional(),
    })
    .describe("Fields to change")
    .optional(),
  clear: z.array(z.enum(CLEARABLE)).max(7).describe("Fields to clear").optional(),
  description: z
    .strictObject({
      mode: z.enum(["append", "replace"]).describe("append needs no base"),
      text: DescriptionInput.describe("Markdown"),
    })
    .describe("Change the description")
    .optional(),
  uploads: Uploads.describe(
    "With a replaced description: files uploaded first, named in it as attachment:N",
  ).optional(),
  add_sources: z.array(SourceInput).max(10).describe("Sources to link").optional(),
  remove_sources: z
    .array(z.string().max(USER_LIMITS.url))
    .max(10)
    .describe("Sources to detach (ID, key or URL): captures stop finding this task")
    .optional(),
  put_back_sources: z
    .array(z.string().max(USER_LIMITS.url))
    .max(10)
    .describe("Detached sources to link again; refused on an active task if another has the key")
    .optional(),
  repeat: RepeatWords.describe(
    'A routine you do: "every saturday" makes or changes one; "" pauses it',
  ).optional(),
  base: Base.optional(),
  reason: safeText(200).describe("Why, shown in history").optional(),
  request_id: RequestId,
  cwd: Cwd.optional(),
});

export const TaskUpdateResult = z.strictObject({
  result: z.enum(["updated", "no_change", "review"]).describe("updated, or nothing changed"),
  task: TaskRef,
  fields: z.array(z.string()).describe("The fields the call changed"),
  description: z
    .enum(["appended", "replaced"])
    .describe("How it changed the description")
    .optional(),
  files: z
    .array(FileId)
    .describe("The IDs of the files the description placed, in the order given")
    .optional(),
  as_of: WriteAsOf,
  ...InsideFolders,
  warnings: Warnings,
  replayed: Replayed.optional(),
  step: Step.optional(),
});

export const taskUpdate = defineEntry({
  name: "task.update",
  summary:
    "Change a task's fields, brief, description, where it sits or sources; a finished one's sources only.",
  kind: "write",
  actors: "agent",
  scope: "space:write",
  remote: "write",
  audience: "caller",
  ops: [
    "task.patch",
    "task.context_append",
    "task.move",
    "source.add",
    "source.unlink",
    "source.relink",
    "task.folder_set",
    "task.folder_clear",
    "routine.set",
    "routine.pause",
  ],
  input: TaskUpdateInput,
  agent: {
    hidden: ["set.reviewed", "uploads"],
    max: [
      ["set.title", AGENT_LIMITS.title],
      ["set.brief", AGENT_LIMITS.brief],
      ["description.text", AGENT_LIMITS.description],
      ...under("add_sources[]", SOURCE_AGENT_MAX),
    ],
  },
  output: TaskUpdateResult,
  faces: {
    ui: true,
    cli: {
      verb: "set",
      positional: ["task"],
      keyValue: "set",
      flags: { remove_sources: "remove-source", put_back_sources: "put-back-source" },
      exclude: ["uploads"],
    },
    mcp: {
      tool: "update_task",
      title: "Update a task",
      description:
        "Use to change a task's fields, brief, description, under or sources. Pass base, except " +
        "for a description append alone. Set focus or priority only when the user asks.",
    },
  },
  budget: { typical: 80, max: 400 },
  errors: [
    "invalid_input",
    "not_found",
    "unbound",
    "conflict",
    "forbidden",
    "wrong_tool",
    "request_id_conflict",
    "applied_earlier",
    "ambiguous",
  ],
  examples: [
    {
      title: "Update the brief and append to the description of M-14",
      input: {
        task: "M-14",
        set: { brief: "Store UTC plus the clinic's zone ID, then convert once" },
        description: {
          mode: "append",
          text: "The export converts twice: once in the API and once in the report.",
        },
        base: AS_OF,
        request_id: requestId(2),
      },
      output: {
        result: "updated",
        task: "M-14",
        fields: ["brief", "description"],
        as_of: AS_OF_NEXT,
        warnings: [],
      },
    },
  ],
});

// task.add: create 1 to 25 tasks in one transaction, upserting by source key. Its MCP
// tool is add_tasks. Projects match by path, name or ID, ignoring case, and an agent's task
// without one or a status is New.
import { z } from "zod";
import { defineEntry, under } from "../define.ts";
import {
  WriteAsOf,
  Cwd,
  DRAFT_AGENT_MAX,
  HeldSources,
  Lifecycle,
  LogAdded,
  LogLeftOut,
  Replayed,
  Step,
  RepeatWords,
  RequestId,
  SeveralMatch,
  TaskDraft,
  TaskId,
  TaskRef,
  Warnings,
  UnderOutput,
} from "../schemas.ts";
import { Uploads } from "../files.ts";
import { AS_OF_NEXT, M14, M31, PORTAL, requestId } from "./fixture.ts";

const AddDraft = TaskDraft.extend({
  repeat: RepeatWords.describe(
    'Makes it a routine you do: "every saturday"; alone in its call',
  ).optional(),
  uploads: Uploads.describe(
    "Files uploaded first, named in the description as attachment:N",
  ).optional(),
});

const TaskAddInput = z.strictObject({
  tasks: z.array(AddDraft).min(1).max(25).describe("The tasks to create, 1 to 25"),
  request_id: RequestId,
  cwd: Cwd.optional(),
});

export const TaskAddResult = z.strictObject({
  as_of: WriteAsOf,
  tasks: z
    .array(
      z.strictObject({
        result: z.enum(["created", "exists"]).describe("created, or matched an existing task"),
        id: TaskId.optional(),
        ref: TaskRef.optional(),
        title: z.string().describe("Its title now; absent when it could not be read").optional(),
        under: UnderOutput.optional(),
        folder_of: z
          .array(z.string())
          .max(1000)
          .describe("The projects that share its folder, when it joined none of them")
          .optional(),
        lifecycle: Lifecycle.optional(),
        matched_by: z.enum(["source_key"]).describe("How an existing task matched").optional(),
        ambiguous: SeveralMatch.optional(),
        log_added: LogAdded,
        log_left_out: LogLeftOut.optional(),
        held: HeldSources.optional(),
        repeats: z.string().describe("A routine's schedule in words: Every Saturday").optional(),
      }),
    )
    .describe("One row per draft, in order"),
  warnings: Warnings,
  replayed: Replayed.optional(),
  step: Step.optional(),
});

export const taskAdd = defineEntry({
  name: "task.add",
  summary: "Create 1 to 25 tasks in one transaction. A draft whose source key matches returns it.",
  kind: "write",
  actors: "agent",
  scope: "space:write",
  remote: "write",
  audience: "caller",
  // A path's new last level is made in the same commit as the drafts that name it.
  ops: [
    "task.create",
    "log.add",
    "source.add",
    "task.folder_set",
    "project.create",
    "routine.set",
    "tasks.add",
  ],
  input: TaskAddInput,
  agent: { hidden: ["tasks[].uploads"], max: under("tasks[]", DRAFT_AGENT_MAX) },
  output: TaskAddResult,
  faces: {
    ui: true,
    cli: {
      verb: "add",
      positional: ["title"],
      item: "tasks",
      short: { priority: "p" },
      exclude: ["uploads"],
    },
    mcp: {
      tool: "add_tasks",
      title: "Add tasks",
      description:
        'Work left for later and items from email, chat or tickets: 1 to 25 a call, not TODOs in files. First read skills writing-tasks, sizing-effort, setting-priority. Key only the source a task is (jira:KEY): a match answers exists. folder "cwd" files a task in your folder\'s project.',
    },
  },
  // 25 drafts' lines at their longest fit whole, with the counts.
  budget: { typical: 80, max: 2000 },
  errors: ["invalid_input", "too_large", "forbidden", "request_id_conflict", "applied_earlier"],
  examples: [
    {
      title: "A follow-up found during work, and a ticket that already has a task",
      input: {
        tasks: [
          {
            title: "Fix appointment time zones in the mobile app",
            under: "Client work/Lumen Health",
            priority: 2,
          },
          {
            title: "Fix appointment time zones",
            sources: [
              {
                key: "jira:LUM-212",
                kind: "ticket",
                title: "Appointment times shift by an hour",
              },
            ],
            log: "Seen again in the 11-12 clinic export.",
          },
        ],
        request_id: requestId(1),
        cwd: PORTAL,
      },
      output: {
        as_of: AS_OF_NEXT,
        tasks: [
          {
            result: "created",
            ...M31,
            title: "Fix appointment time zones in the mobile app",
            lifecycle: "active",
            log_added: false,
          },
          {
            result: "exists",
            ...M14,
            title: "Fix appointment time zones",
            lifecycle: "active",
            matched_by: "source_key",
            log_added: true,
          },
        ],
        warnings: ["tasks.0: possible duplicate of M-14 (same project, similar title)"],
      },
    },
  ],
});

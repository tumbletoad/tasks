// entry.add: append to a task's log, or record a note for the user. Only the user can
// address a note to agents (for_agents). On a space on the new storage `on` writes it on a project,
// the space or a page instead: what belongs to the work above one task, or a comment on a page.
import { z } from "zod";
import { defineEntry } from "../define.ts";
import { safeLine, safeText } from "../safe-text.ts";
import {
  AGENT_LIMITS,
  WriteAsOf,
  ENTRY_KINDS_IN,
  PastInput,
  Replayed,
  Step,
  RequestId,
  TaskRef,
  SessionTask,
  USER_LIMITS,
  patterns,
} from "../schemas.ts";
import { AttachPaths, FileId, Uploads } from "../files.ts";
import { EntryOn, EntryOnAnswer, ProjectPath } from "../pages.ts";
import { AS_OF_NEXT, requestId } from "./fixture.ts";
import { LUMEN } from "./page-read.ts";

export const EntryAddInput = z.strictObject({
  task: SessionTask,
  on: EntryOn.optional(),
  kind: z
    .enum(ENTRY_KINDS_IN)
    .describe("question: the user sees it until they answer; note: a note for the user")
    .optional(),
  // The user may write a note as long as storage allows a note. The handler applies storage's
  // log-entry limit to the log kinds.
  text: safeText(USER_LIMITS.note).describe("The entry, in Markdown"),
  links: z
    .array(
      z.strictObject({
        title: safeLine(200).describe("Link title"),
        url: z.string().max(USER_LIMITS.url).describe("URL"),
      }),
    )
    .max(5)
    .describe("Links that back the entry")
    .optional(),
  for_agents: z.boolean().describe("Address the note to agents").optional(),
  files: AttachPaths.optional(),
  uploads: Uploads.optional(),
  at: PastInput.describe(
    "When a log entry was made, only for older work: ISO date or instant",
  ).optional(),
  request_id: RequestId,
});

export const EntryAddResult = z.strictObject({
  result: z.enum(["logged"]).describe("The entry was added"),
  task: TaskRef.optional(),
  on: EntryOnAnswer.optional(),
  path: ProjectPath.optional(),
  entry: z
    .string()
    .regex(patterns.entryRef)
    .describe("Its ordinal: l3 for a log entry, n2 for a note"),
  kind: z.enum(ENTRY_KINDS_IN).describe("Entry kind"),
  files: z.array(FileId).describe("The attached files' IDs, in the order given").optional(),
  as_of: WriteAsOf,
  replayed: Replayed.optional(),
  step: Step.optional(),
});

export const entryAdd = defineEntry({
  name: "entry.add",
  summary: "Append to a task's log, or record a note for the user.",
  kind: "write",
  actors: "agent",
  scope: "space:write",
  remote: "write",
  audience: "caller",
  ops: ["log.add", "note.add"],
  input: EntryAddInput,
  agent: { hidden: ["for_agents", "uploads"], max: [["text", AGENT_LIMITS.entry]] },
  defaults: [["kind", "progress"]],
  output: EntryAddResult,
  faces: {
    ui: true,
    cli: [
      {
        verb: "log",
        summary:
          "Record work in a task's log: progress, evidence, a decision, a blocker or a question.",
        positional: ["task", "text"],
        exclude: ["for_agents", "uploads"],
      },
      {
        verb: "note",
        summary: "Leave a note on a task for people and its agents to read, or take one back.",
        positional: ["task", "text"],
        fixed: { kind: "note" },
        exclude: ["at", "uploads"],
      },
    ],
    mcp: {
      tool: "add_entry",
      title: "Log on a task",
      description:
        "Use often while working: log progress, evidence, decisions, blockers or questions on " +
        "a task. kind note records a note for the user, only when the user asks for one. on, " +
        "instead of task: what belongs to a project, the space or a page. files attaches " +
        "files, such as a screenshot.",
    },
  },
  // The longest: an entry on a project whose path is a place's 250 characters of four bytes each.
  budget: { typical: 40, max: 760 },
  // forbidden: an agent that sends for_agents.
  errors: [
    "invalid_input",
    "unbound",
    "not_found",
    "too_large",
    "forbidden",
    "request_id_conflict",
    "applied_earlier",
  ],
  examples: [
    {
      title: "Log evidence on M-14",
      input: {
        task: "M-14",
        kind: "evidence",
        text: "Reproduced with the 11-12 clinic export: times shift by one hour.",
        request_id: requestId(3),
      },
      output: { result: "logged", task: "M-14", entry: "l4", kind: "evidence", as_of: AS_OF_NEXT },
    },
    {
      title: "The user addresses a note to agents",
      actor: "user",
      input: {
        task: "M-14",
        kind: "note",
        text: "Keep the old export format until Lumen confirms the change.",
        for_agents: true,
        request_id: requestId(4),
      },
      output: { result: "logged", task: "M-14", entry: "n5", kind: "note", as_of: AS_OF_NEXT },
    },
    {
      title: "Log a decision on a project",
      input: {
        on: "Client work/Lumen Health",
        kind: "decision",
        text: "Every clinic's times are stored in UTC with its zone ID.",
        request_id: requestId(98),
      },
      output: {
        result: "logged",
        on: LUMEN.project,
        path: "Client work/Lumen Health",
        entry: "l1",
        kind: "decision",
        as_of: AS_OF_NEXT,
      },
    },
  ],
});

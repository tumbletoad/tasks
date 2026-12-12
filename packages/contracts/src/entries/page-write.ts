// page.write: the library's one write, for agents and the person. A page is created, edited (these
// old words become those new words), appended to, set whole (title, brief or body; Restore is a set
// from an earlier version), moved, moved to the Trash and brought back. On the space, an area or a
// project it sets the brief and the description whole. It also makes a source (a mail, a ticket, a
// document) on a node, moves one, and links a project or the space to a page or a source that lives
// elsewhere, so one page serves two projects without a copy. Every write carries one line of what
// changed and why: agents must give it. A person may make a page with a title only; an agent gives
// a brief on every page it makes.
//
// An edit applies while its old words stand in the body exactly once, whatever else changed, so two
// agents editing different passages both succeed. Words that are gone or stand more than once
// write nothing: the answer says which, with the start of the page and a cursor to read it all.
import { z } from "zod";
import { defineEntry, under } from "../define.ts";
import { FileId, Uploads } from "../files.ts";
import { safeLine, safeText } from "../safe-text.ts";
import { EXCERPT_CHARS, LIBRARY_BUDGET, PAGE_LIMITS, ProjectPath, ReadCursor } from "../pages.ts";
import {
  Base,
  Replayed,
  Step,
  RequestId,
  SessionTask,
  SOURCE_AGENT_MAX,
  SourceInput,
  WriteAsOf,
} from "../schemas.ts";
import { AS_OF, AS_OF_NEXT, M14, requestId } from "./fixture.ts";
import { LUMEN, M180, TIME_ZONES } from "./page-read.ts";

const PAGE_ACTIONS = [
  "create",
  "edit",
  "append",
  "set",
  "move",
  "trash",
  "restore",
  "link",
  "unlink",
] as const;

const { user, agent } = PAGE_LIMITS;

const PageWriteInput = z.strictObject({
  action: z.enum(PAGE_ACTIONS).describe("restore: back from the Trash"),
  target: z
    .string()
    .max(250)
    .describe('The page (M-180) or a source; set: or a project or "space"')
    .optional(),
  on: z
    .string()
    .max(250)
    .describe('create: "task", a task, a project or "space"; link: a project or "space"')
    .optional(),
  to: z.string().max(250).describe('move: a task, a project or "space"').optional(),
  title: safeLine(user.title).describe("create, set: one line").optional(),
  brief: safeLine(user.brief)
    .describe("create, set: what a reader finds in it; agents must give one on create")
    .optional(),
  body: safeText(user.body).describe("create, set: Markdown").optional(),
  source: SourceInput.describe("create: a source on `on`, not a page").optional(),
  description: safeText(user.body).describe("set on a node: its description, whole").optional(),
  uploads: Uploads.describe(
    "set: files uploaded first, named in the body or description as attachment:N",
  ).optional(),
  old: safeText(agent.words)
    .describe("edit: the exact words in the page now, standing once")
    .optional(),
  new: safeText(agent.words).describe("edit: what they become").optional(),
  text: safeText(agent.words).describe("append: Markdown added at the end").optional(),
  from_seq: z
    .int()
    .min(1)
    .max(Number.MAX_SAFE_INTEGER)
    .describe("set: write back the version this change made")
    .optional(),
  why: safeLine(user.why).describe("One line: what changed and why").optional(),
  base: Base.optional(),
  task: SessionTask,
  request_id: RequestId,
});

const PAGE_RESULTS = [
  "created",
  "edited",
  "appended",
  "set",
  "moved",
  "trashed",
  "restored",
  "linked",
  "unlinked",
  "no_change",
  "stale",
  "ambiguous",
] as const;

export const PageWriteResult = z.strictObject({
  result: z.enum(PAGE_RESULTS).describe("stale, ambiguous: nothing written"),
  target: z.string().max(40).describe("The page's or the source's reference, or the node's ID"),
  on: z.string().describe("What holds the page or the source now, by name").optional(),
  path: ProjectPath.optional(),
  holder: z
    .strictObject({
      kind: z.enum(["space", "project", "task"]).describe("What kind of level holds it"),
      ref: z.string().max(40).describe("A task's reference, a project's ID, or space"),
    })
    .describe("What holds the page now, as a read names it")
    .optional(),
  files: z
    .array(FileId)
    .describe("set: the IDs of the files the text placed, in the order given")
    .optional(),
  found: z
    .int()
    .min(0)
    .max(1_000_000)
    .describe("stale: 0, ambiguous: how often the old words stand")
    .optional(),
  excerpt: z
    .string()
    .max(EXCERPT_CHARS + 40)
    .describe("stale, ambiguous: the page's start as it is now")
    .optional(),
  cursor: ReadCursor.describe("stale, ambiguous: pass it to read for the whole page").optional(),
  over: z
    .array(z.enum(["page", "holder"]))
    .min(1)
    .max(2)
    .describe(
      `An agent's write: the page is over ${String(LIBRARY_BUDGET.pageBytes / 1024)} KB, or what ` +
        `holds it has over ${String(LIBRARY_BUDGET.nodePages)} pages`,
    )
    .optional(),
  as_of: WriteAsOf,
  replayed: Replayed.optional(),
  step: Step.optional(),
});

const ref = M180.ref;

export const pageWrite = defineEntry({
  name: "page.write",
  summary: "Create, edit, append to, set, move, trash or restore a page, or set a node's texts.",
  kind: "write",
  actors: "agent",
  scope: "space:write",
  remote: "write",
  audience: "caller",
  ops: [
    "page.create",
    "page.edit",
    "page.append",
    "page.set",
    "page.move",
    "page.trash",
    "page.restore",
    "source.add",
    "source.move",
    "source.remove",
    "source.put_back",
    "link.add",
    "link.remove",
    "node.set",
    // An area's and a project's brief stay in their rows, with their own writes.
    "area.patch",
    "project.patch",
  ],
  input: PageWriteInput,
  agent: {
    required: ["why"],
    hidden: ["from_seq", "uploads"],
    max: [
      ["title", agent.title],
      ["brief", agent.brief],
      ["body", agent.body],
      ["description", agent.body],
      ["why", agent.why],
      ...under("source", SOURCE_AGENT_MAX),
    ],
  },
  output: PageWriteResult,
  faces: {
    ui: true,
    cli: { verb: "page", positional: ["action", "target"], exclude: ["task", "uploads"] },
    mcp: {
      tool: "write_page",
      title: "Write a page",
      description:
        "Library: create a page (on empty: the task's projects from the nearest, then task), edit (old " +
        "words become new), append, set, move, trash, restore; set a node's brief and " +
        "description; create with source makes a source, not a page; link, unlink a page or " +
        "source. why: one line.",
    },
  },
  budget: { typical: 150, max: 1_500 },
  errors: [
    "invalid_input",
    "not_found",
    "ambiguous",
    "unbound",
    "conflict",
    "forbidden",
    "too_large",
    "request_id_conflict",
    "applied_earlier",
  ],
  examples: [
    {
      title: "The person makes a page on the space with a title only",
      actor: "user",
      input: {
        action: "create",
        on: "space",
        title: "Clinic visit, 2 Dec",
        request_id: requestId(89),
      },
      output: { result: "created", target: "M-231", on: "Mira", as_of: AS_OF_NEXT },
    },
    {
      title: "Create a page on M-14's project",
      input: {
        action: "create",
        task: M14.ref,
        title: "Time zone rules",
        brief: "Store UTC plus the clinic's zone ID; convert once",
        body: TIME_ZONES,
        why: "what M-14 found about the clinic's times",
        request_id: requestId(90),
      },
      output: {
        result: "created",
        target: ref,
        on: "Lumen Health",
        path: "Client work/Lumen Health",
        as_of: AS_OF_NEXT,
      },
    },
    {
      title: "Correct one sentence of M-180",
      input: {
        action: "edit",
        target: ref,
        old: "Convert once, when shown.",
        new: "Convert once, when shown, with the clinic's zone ID of that day.",
        why: "a clinic changed its zone on 1 Nov (M-14)",
        request_id: requestId(91),
      },
      output: {
        result: "edited",
        target: ref,
        on: "Lumen Health",
        path: "Client work/Lumen Health",
        as_of: AS_OF_NEXT,
      },
    },
    {
      title: "An edit whose old words are gone writes nothing",
      input: {
        action: "edit",
        target: ref,
        old: "Convert twice.",
        new: "Convert once.",
        why: "fix the conversion rule",
        request_id: requestId(92),
      },
      output: {
        result: "stale",
        target: ref,
        found: 0,
        excerpt: TIME_ZONES,
        as_of: AS_OF,
      },
    },
    {
      title: "Give project Lumen Health a description",
      input: {
        action: "set",
        target: LUMEN.project,
        description: "The portal of the clinic group: booking, reminders and the weekly report.",
        base: AS_OF,
        why: "the harvest of its finished tasks",
        request_id: requestId(93),
      },
      output: {
        result: "set",
        target: LUMEN.project,
        on: "Lumen Health",
        path: "Client work/Lumen Health",
        as_of: AS_OF_NEXT,
      },
    },
    {
      title: "The person restores an earlier version of M-180",
      actor: "user",
      input: { action: "set", target: ref, from_seq: 1012, base: AS_OF, request_id: requestId(94) },
      output: {
        result: "set",
        target: ref,
        on: "Lumen Health",
        path: "Client work/Lumen Health",
        as_of: AS_OF_NEXT,
      },
    },
    {
      title: "Move M-180 up to the project above, where a second project needs it",
      input: {
        action: "move",
        target: ref,
        to: "Client work",
        why: "the reports project converts times too",
        request_id: requestId(95),
      },
      output: {
        result: "moved",
        target: ref,
        on: "Client work",
        path: "Client work",
        as_of: AS_OF_NEXT,
      },
    },
    {
      title: "File the clinic's API specification on its project, not on the task that found it",
      input: {
        action: "create",
        on: "Client work/Lumen Health",
        source: {
          kind: "doc",
          title: "Booking API specification v3",
          url: "https://example.com/lumen/booking-api-v3.pdf",
        },
        why: "every task of the portal books through it",
        request_id: requestId(99),
      },
      output: {
        result: "created",
        target: "M-232",
        on: "Lumen Health",
        path: "Client work/Lumen Health",
        as_of: AS_OF_NEXT,
      },
    },
    {
      title: "Link M-180 from the reports project, which converts times too",
      input: {
        action: "link",
        on: "Client work/Reports",
        target: ref,
        why: "the monthly report shows clinic times",
        request_id: requestId(100),
      },
      output: {
        result: "linked",
        target: ref,
        on: "Lumen Health",
        path: "Client work/Lumen Health",
        as_of: AS_OF_NEXT,
      },
    },
  ],
});

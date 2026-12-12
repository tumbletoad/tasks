// space.status: orientation and session status.
import { z } from "zod";
import { defineEntry } from "../define.ts";
import { ProjectPath } from "../pages.ts";
import {
  AsOf,
  Cwd,
  SKILL_NAME_CHARS,
  SkillRow,
  SkillsUnread,
  TaskRef,
  TaskRow,
  idPattern,
  patterns,
} from "../schemas.ts";
import { AS_OF, M14, M15, PORTAL, SPACE_ID } from "./fixture.ts";
import { LUMEN } from "./page-read.ts";

const INCLUDE = ["today", "week", "new", "review", "blocked", "unwrapped", "changes"] as const;
/** `24h`, `7d` or an ISO date and time with an offset, with seconds and fractions optional. */
const SINCE =
  /^(?:24h|7d|[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,9})?)?(?:Z|[+-][0-9]{2}:[0-9]{2}))$/u;
const Count = z.int().min(0).max(1_000_000_000);
/** The most skills one call reads: those of one moment, such as adding a task, and a few more. */
const MAX_SKILLS = 6;

/** The example space's counts per status, in the space's order. */
const STATUS_COUNTS = [
  { status: "open", count: 11 },
  { status: "review", count: 2 },
  { status: "blocked", count: 2 },
  { status: "backlog", count: 1 },
];

const SpaceStatusInput = z.strictObject({
  cwd: Cwd.optional(),
  include: z
    .array(z.enum(INCLUDE))
    .max(7)
    .describe("Extra sections, up to 8 rows each; unwrapped: finished tasks whose wrap-up waits")
    .optional(),
  since: z
    .string()
    .max(40)
    .regex(SINCE)
    .describe("For changes: 24h, 7d or an ISO time; default 24h")
    .optional(),
  skills: z
    // Any name a list gave, one that is no skill's name included: the answer says why.
    .array(z.string().min(1).max(SKILL_NAME_CHARS))
    .min(1)
    .max(MAX_SKILLS)
    .describe("Return these skills' text instead")
    .optional(),
});

const HereRow = TaskRow.extend({
  match: z
    .enum(["exact", "inside", "below"])
    .describe("Its folder is cwd, contains it or is in it"),
  live_sessions: Count.describe("Live agent sessions on it"),
});

export const SpaceStatusResult = z.strictObject({
  as_of: AsOf,
  date: z
    .string()
    .regex(patterns.isoDate)
    .describe("Today in the time zone of the service's machine"),
  time_zone: z
    .string()
    .describe("IANA time zone of the service's machine; the page uses the browser's"),
  space: z
    .strictObject({
      id: z.string().regex(idPattern("sp")).describe("Space ID"),
      name: z.string().describe("Space name"),
      ref_prefix: z.string().describe("Task reference prefix"),
    })
    .describe("The space this session uses"),
  session: z
    .strictObject({
      state: z
        .enum(["bound", "unbound"])
        .describe("bound: this connection is the session of a task, a project or the space"),
      task: TaskRef.optional(),
      on: z
        .string()
        .max(40)
        .describe('The project (its ID) or "space" the session was started on; calls name a task')
        .optional(),
      path: ProjectPath.optional(),
      instance: z.string().describe("Agent instance").optional(),
      app: z.string().describe("Agent app").optional(),
      notes_for_agents: Count.describe("Notes from the user to agents on the task").optional(),
    })
    .describe("This session"),
  here: z
    .array(HereRow)
    .max(8)
    .describe("Active tasks for cwd: exact, inside, below; up to 8")
    .optional(),
  here_total: Count.describe("Active tasks for cwd in all").optional(),
  counts: z
    .strictObject({
      // A list, not a map: Zod skips a map key named __proto__ without checking its value.
      statuses: z
        .array(
          z.strictObject({
            status: z.string().describe("Status key"),
            count: Count.describe("Active tasks with it that are not New"),
          }),
        )
        .describe("Per status, in the space's order; the sidebar counts custom statuses in Open"),
      new: Count.describe("New tasks: the user has not sorted them yet"),
    })
    .describe("Counts of active tasks"),
  sections: z
    .array(
      z.strictObject({
        name: z
          .enum(INCLUDE)
          .describe("Section; today and week as Today's Focus and This week on the page"),
        tasks: z.array(TaskRow).describe("Up to 8 tasks"),
        routines: z
          .array(
            z.strictObject({
              ref: TaskRef,
              title: z.string().describe("Title"),
              due: z.string().regex(patterns.isoDate).describe("The day of its open time"),
              at: z.string().regex(patterns.instant).describe("Its open time's hour").optional(),
            }),
          )
          .max(8)
          .describe("Routines you do due here, late ones in today; the person checks them off")
          .optional(),
        routines_more: z.int().min(1).max(1_000_000).describe("Its routines not listed").optional(),
        total: Count.describe("Its tasks not listed in an earlier section"),
        more: z.literal(true).describe("It has more tasks than total says").optional(),
        above: z
          .int()
          .min(1)
          .max(1000)
          .describe("Its tasks listed in an earlier section")
          .optional(),
      }),
    )
    .describe("The sections asked for with include")
    .optional(),
  skills: z.array(SkillRow).describe("The user's skills: read one with skills").optional(),
  skills_unread: SkillsUnread,
  asked: z
    .array(SkillRow)
    .max(MAX_SKILLS)
    .describe("The skills asked for, with their text or why they cannot be used")
    .optional(),
  missing: z
    .array(z.string())
    .max(MAX_SKILLS)
    .describe("Skills asked for that do not exist")
    .optional(),
  hint: z.string().describe("What to do next").optional(),
});

const row = { lifecycle: "active", status: "open", inbox: false } as const;

const SIZING = {
  name: "sizing-effort",
  when: "Use before you give a task a size, when you add tasks or change a task's effort.",
} as const;

export const spaceStatus = defineEntry({
  name: "space.status",
  summary: "Orientation: date, whether this is a task's session, a folder's tasks, counts.",
  kind: "read",
  actors: "agent",
  scope: "space:read",
  remote: "read",
  audience: "caller",
  ops: [],
  input: SpaceStatusInput,
  output: SpaceStatusResult,
  faces: {
    ui: true,
    cli: { verb: "status", flags: { skills: "skill" } },
    mcp: {
      tool: "status",
      title: "Orientation and session status",
      description:
        "Call first when a session did not start from a task, and again later. Gives the " +
        "date, whether this is a task's session, the tasks for cwd, counts, the " +
        "user's skills. include adds sections; skills returns their text instead. You cannot " +
        "open or run agents: ask the user.",
      alwaysLoad: true,
    },
  },
  budget: { typical: 400, max: 1500 },
  errors: ["invalid_input", "space_unavailable"],
  examples: [
    {
      title: "An unbound Claude Code session in Mira's portal folder",
      input: { cwd: PORTAL },
      output: {
        as_of: AS_OF,
        date: "2026-11-12",
        time_zone: "Europe/Lisbon",
        space: { id: SPACE_ID, name: "Mira", ref_prefix: "M" },
        session: { state: "unbound", instance: "claude-code", app: "claude-code" },
        here: [
          {
            ...M14,
            ...row,
            title: "Fix appointment time zones",
            priority: 1,
            effort: "M",
            due: "2026-11-13",
            under: "Client work/Lumen Health",
            match: "exact",
            live_sessions: 1,
          },
          {
            ...M15,
            ...row,
            title: "Review Jonas's pull request for the billing export",
            priority: 2,
            effort: "S",
            due: "2026-11-14",
            under: "Client work/Lumen Health",
            match: "exact",
            live_sessions: 0,
          },
        ],
        here_total: 2,
        counts: {
          statuses: STATUS_COUNTS,
          new: 0,
        },
        skills: [
          SIZING,
          {
            name: "client-reports",
            when: "Use when you write a weekly report for a client.",
          },
        ],
        hint: "Two tasks match this folder. Ask the user which one, then pass its task on the calls that act on it.",
      },
    },
    {
      title: "What changed since a time from Date.toISOString()",
      input: { include: ["changes"], since: "2026-11-11T09:00:00.000Z" },
      output: {
        as_of: AS_OF,
        date: "2026-11-12",
        time_zone: "Europe/Lisbon",
        space: { id: SPACE_ID, name: "Mira", ref_prefix: "M" },
        session: { state: "unbound", instance: "codex-work", app: "codex" },
        counts: {
          statuses: STATUS_COUNTS,
          new: 0,
        },
        sections: [
          {
            name: "changes",
            tasks: [
              {
                ...M14,
                ...row,
                title: "Fix appointment time zones",
                priority: 1,
                effort: "M",
                due: "2026-11-13",
                under: "Client work/Lumen Health",
              },
            ],
            total: 1,
          },
        ],
      },
    },
    {
      title: "Read the skill for sizing before adding tasks",
      input: { skills: ["sizing-effort"] },
      output: {
        as_of: AS_OF,
        date: "2026-11-12",
        time_zone: "Europe/Lisbon",
        space: { id: SPACE_ID, name: "Mira", ref_prefix: "M" },
        session: { state: "unbound", instance: "claude-code", app: "claude-code" },
        counts: {
          statuses: STATUS_COUNTS,
          new: 0,
        },
        asked: [
          {
            ...SIZING,
            text:
              "TTasks's part: how its tools do this.\neffort takes exactly one size's name ...\n\n" +
              "This space's sizes, smallest first. ...\n- XS, about 10 minutes: A quick reply, ...\n...\n\n" +
              "The user's part: how they want it done, within the rules above.\n\n# Sizing effort\n\n" +
              "Compare the task with what each size says belongs on it ...",
          },
        ],
      },
    },
    {
      title: "A session started on a project, before it names a task",
      input: {},
      output: {
        as_of: AS_OF,
        date: "2026-11-12",
        time_zone: "Europe/Lisbon",
        space: { id: SPACE_ID, name: "Mira", ref_prefix: "M" },
        session: {
          state: "bound",
          on: LUMEN.project,
          path: "Client work/Lumen Health",
          instance: "claude-code",
          app: "claude-code",
        },
        counts: { statuses: STATUS_COUNTS, new: 0 },
      },
    },
  ],
});

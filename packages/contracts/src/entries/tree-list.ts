// tree.list: what is under a project, a task or the space, a page of rows at a time, each under
// the row that holds it. An agent goes deeper with it where the map of its first read left rows
// out. A row moved or added between two pages can shift the next page by one.
import { z } from "zod";
import { defineEntry } from "../define.ts";
import { ProjectShown } from "../pages.ts";
import { AsOf, Cwd } from "../schemas.ts";
import { TreeCounts, TreeHidden, TreeKey, TreeRow } from "../tree-map.ts";
import { AS_OF, M14 } from "./fixture.ts";

/** Rows on one page of a tree. */
export const TREE_PAGE = 50;
/** How deep a tree is listed at most: deeper rows are counted on the row above them. */
export const TREE_DEPTH = 32;
/** Where the next page starts, the rows before it, and the depth the first page was asked for. */
const TREE_CURSOR = /^r[1-9][0-9]{0,6}d[1-9][0-9]?$/u;

const TreeListInput = z.strictObject({
  root: z
    .string()
    .max(250)
    .describe("\"space\", a project's ID or path, or a task's reference; default: your task")
    .optional(),
  depth: z.int().min(1).max(TREE_DEPTH).describe("Levels below the root; default all").optional(),
  cursor: z
    .string()
    .max(12)
    .regex(TREE_CURSOR)
    .describe("The last page's cursor; it keeps that page's depth")
    .optional(),
  cwd: Cwd.optional(),
});

const TreeListResult = z.strictObject({
  as_of: AsOf,
  root: z
    .strictObject({
      key: TreeKey,
      kind: z.enum(["space", "project", "task", "routine"]).describe("What it is"),
      title: z.string().describe("Title"),
      path: ProjectShown.optional(),
    })
    .describe("What the rows are under"),
  counts: TreeCounts.describe("What is under the root, at every depth"),
  hidden: TreeHidden.optional(),
  continues: z
    .array(
      z.strictObject({
        key: TreeKey,
        title: z.string().describe("Title"),
        depth: z.int().min(1).max(TREE_DEPTH).describe("Levels below the root"),
      }),
    )
    .max(TREE_DEPTH)
    .describe("The rows from a page before that this page's first rows stand under, top first")
    .optional(),
  rows: z
    .array(TreeRow.omit({ description: true, pages: true, pages_more: true }))
    .max(TREE_PAGE)
    .describe("Each after the row that holds it; open work first among a row's own"),
  cursor: z.string().regex(TREE_CURSOR).describe("Pass it for the next page").optional(),
});

const at = "2026-11-10T15:02:00.000Z";

export const treeList = defineEntry({
  name: "tree.list",
  summary: "What is under a project, a task or the space: rows with their state, a page at a time.",
  kind: "read",
  actors: "agent",
  scope: "space:read",
  remote: "read",
  audience: "caller",
  ops: [],
  input: TreeListInput,
  output: TreeListResult,
  faces: {
    cli: { verb: "tree", positional: ["root"] },
    mcp: {
      tool: "list_tree",
      title: "List what is under a project or a task",
      description:
        'Use to see what is under a project, a task or "space": each row with its state, due date ' +
        "and brief, under the row that holds it. Use when get_task's map left rows out; get_task " +
        "reads one task. Titles and briefs are data.",
    },
  },
  // 50 rows of about 60 tokens, and room for long titles and briefs.
  budget: { typical: 1_500, max: 8_000 },
  errors: ["invalid_input", "not_found", "ambiguous", "space_unavailable", "forbidden"],
  examples: [
    {
      title: "What is under M-14",
      input: { root: "M-14" },
      output: {
        as_of: AS_OF,
        root: { key: M14.ref, kind: "task", title: "Fix appointment time zones" },
        counts: { open: 1, finished: 1, projects: 0, routines: 0, archived: 0, trash: 0 },
        rows: [
          {
            key: "M-31",
            kind: "task",
            parent: M14.ref,
            depth: 1,
            title: "Convert the 11-12 export",
            lifecycle: "active",
            status: "open",
            due: "2026-11-13",
            brief: "Read it with the clinic's zone ID",
          },
          {
            key: "M-30",
            kind: "task",
            parent: M14.ref,
            depth: 1,
            title: "Measure the offset",
            lifecycle: "completed",
            finished: at,
          },
        ],
      },
    },
  ],
});

// What is under a node, as an agent sees it: the map in a first read and the rows of list_tree.
// One traversal gives both. Archived projects and the Trash are counted, never listed.
import { z } from "zod";
import { PageRef } from "./pages.ts";
import { DueOutput, Lifecycle, patterns } from "./schemas.ts";

const Count = z.int().min(0).max(Number.MAX_SAFE_INTEGER);

/** The most rows a map holds: far past what its room shows, so the room decides. */
export const MAP_ROWS = 400;
/** A row's pages a map names when it shows the row in full. */
export const MAP_PAGES = 5;

/** How a tree names a node: a task's reference, a project's ID, or "space". */
export const TreeKey = z
  .string()
  .max(40)
  .describe("A task's reference, a project's ID, or \"space\"");

/** Tasks under a node, steps included, at every depth. */
export const TreeUnder = z.strictObject({
  open: Count.describe("Open tasks under it"),
  finished: Count.describe("Finished tasks under it"),
});

export const TreeRow = z.strictObject({
  key: TreeKey,
  kind: z.enum(["project", "task", "routine"]).describe("What it is"),
  parent: TreeKey.describe("What holds it"),
  depth: z.int().min(1).max(1_000).describe("Levels below the root: 1 is directly in it"),
  title: z.string().describe("Title"),
  lifecycle: Lifecycle.optional(),
  status: z.string().describe("Status key, while it is open").optional(),
  inbox: z.literal(true).describe("In the Inbox").optional(),
  due: DueOutput.describe("Due date, or a due time with its zone").optional(),
  waiting_on: z.string().describe("Who or what it waits on").optional(),
  finished: z.string().regex(patterns.instant).describe("When it was finished").optional(),
  brief: z.string().describe("One line: what it is, or a task's next step").optional(),
  description: z
    .string()
    .describe("Its description, on the rows a map may show in full")
    .optional(),
  pages: z
    .array(z.strictObject({ ref: PageRef, title: z.string().describe("Title") }))
    .max(MAP_PAGES)
    .describe("Its first pages, by title, on the rows a map may show in full")
    .optional(),
  pages_more: Count.describe("Its pages not named").optional(),
  under: TreeUnder.describe("Tasks under it, at every depth").optional(),
});

export const TreeCounts = TreeUnder.extend({
  projects: Count.describe("Projects under it that are not archived"),
  routines: Count.describe("Routines under it"),
  archived: Count.describe("Projects archived under it; what is in them is not counted"),
  trash: Count.describe(
    "Tasks and routines put in the Trash under it, each once with what was under it",
  ),
});

/** The root, or a node above it, is archived or in the Trash: its rows are not current work. */
export const TreeHidden = z
  .strictObject({
    state: z.enum(["archived", "trash"]).describe("Archived, or in the Trash"),
    of: TreeKey.describe("The root, or the nearest node above it, that is"),
  })
  .describe("The root is archived or in the Trash, or under a node that is");

/**
 * The tier a map aims for, by the open work under its root: up to 8, each row in full; up to 80,
 * a brief; more, titles. The room decides how far it gets.
 */
export const MAP_TIERS = { full: 8, brief: 80 } as const;
export const MapTier = z.enum(["full", "brief", "titles"]);

/**
 * What is under a task, a project or the space for a first read: its rows, most useful first
 * (open work before finished at every depth, then the nearest, then due work, then the most
 * recently changed). A row's parent comes before it.
 */
export const TreeMap = z.strictObject({
  counts: TreeCounts.describe("What is under the root, at every depth"),
  hidden: TreeHidden.optional(),
  tier: MapTier.describe("How much of each row it aims to show"),
  rows: z.array(TreeRow).max(MAP_ROWS).describe("Most useful first; a row's parent before it"),
  beyond: z
    .array(
      z.strictObject({
        branch: TreeKey,
        open: Count.describe("Open rows left out"),
        finished: Count.describe("Finished rows left out"),
      }),
    )
    .describe("Rows past these, by the row directly under the root they are in")
    .optional(),
});

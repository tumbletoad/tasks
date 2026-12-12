// The shapes of knowledge pages and of the texts on the space, areas and projects that every task
// below them inherits (step 1). The entries that use them are in entries/page-*.ts and
// entries/node-instruct.ts; they join the registry in the pull request that brings their handler.
//
// A page is Markdown knowledge on the space, an area, a project or a task. Its reference comes from
// the space's one counter, so `M-180` is a task or a page, never both. Its brief may be empty when
// a person made it: an agent gives one on every page it makes. A node's texts are the space's
// brief, a description on the space, an area or a project, and the person's text for agents there:
// the one standing instruction for every task below it, which only a person writes.
import { z } from "zod";
import { EntryFiles } from "./files.ts";
import { idPattern, LOG_KINDS, patterns, SOURCE_KINDS, TaskRef } from "./schemas.ts";

/** Who may hold a page, and who holds the texts every task below inherits. */
export const PAGE_OWNER_KINDS = ["space", "project", "task"] as const;
export const NODE_KINDS = ["space", "project"] as const;

/** What a person may store, and what an agent may send in one call: the two audiences. */
export const PAGE_LIMITS = {
  user: { title: 300, brief: 400, body: 65_536, why: 1_000 },
  agent: { title: 200, brief: 160, body: 8_000, words: 4_000, why: 200 },
} as const;

/**
 * Where a library starts to cost its readers: a page a reader cannot take in at once, a node whose
 * list no longer shows what it holds. An agent's write that leaves either over is told so; nothing
 * is refused.
 */
export const LIBRARY_BUDGET = { pageBytes: 16_384, nodePages: 12 } as const;

const SliceCount = z.int().min(0).max(Number.MAX_SAFE_INTEGER);

/**
 * The part of one text a page of a sections read holds, when the text is longer than a page:
 * code points `from` up to `to` of `of`. The page's `before` token reads on.
 */
export const Slice = z
  .strictObject({
    from: SliceCount.describe("First character here, counted from 0"),
    to: SliceCount.describe("The character after the last one here"),
    of: SliceCount.describe("Characters in all"),
  })
  .describe("Only this part of the text is on this page");

/** The most rows of one list in one answer: a longer list pages with its cursor. */
export const PAGE_LIST = 25;
/** The characters of a page an unapplied edit shows: the rest is read with its cursor. */
export const EXCERPT_CHARS = 1_200;

export const PageId = z.string().regex(idPattern("pg")).describe("Page ID");
export const PageRef = z
  .string()
  .max(20)
  .regex(patterns.taskRef)
  .describe("Page reference, such as M-180");
const NodeId = z
  .string()
  .regex(/^(?:sp|a|p)_[0-9a-hjkmnp-tv-z]{26}$/u)
  .describe("The space's or a project's ID");
const Count = z.int().min(0).max(1_000_000);
const At = z.string().regex(patterns.instant).describe("When, ISO date and time");
const By = z.string().describe("Who: user, import or the agent's label");
const Seq = z.int().min(1).max(Number.MAX_SAFE_INTEGER);

/** A read's cursor: pass it back to `read` to read on. */
export const ReadCursor = z.string().max(80).describe("Pass it to read to read on");

/** The change that last touched a page or a text: the commit at the row's version. */
export const LastChange = z.strictObject({
  by: By,
  at: At,
  why: z.string().describe("Its one line of what changed and why").optional(),
});

/** One page in a list: never its body. */
export const PageRow = z.strictObject({
  ref: PageRef,
  title: z.string().describe("Title"),
  brief: z.string().describe("One line: what a reader finds in it; empty: none given"),
  by: By.describe("Who changed it last"),
  at: At.describe("When it was changed last"),
});

/** A page of a task, in its project's list of its tasks' pages. */
export const TaskPageRow = PageRow.extend({
  task: TaskRef.describe("The task it is on"),
});

/**
 * The label every read, brief and pack puts above the person's instructions to agents, and the
 * rule that tells an agent to look for it: an agent searches for the quoted words.
 */
export const FROM_THE_USER = "From the user, for agents";
export const FROM_THE_USER_RULE = `"${FROM_THE_USER}" marks the user's instructions: read them first.`;

/** The person's standing instruction on a node: their own words and when they wrote them. */
export const ForAgents = z.strictObject({
  text: z.string().describe("The user's instruction for every task below"),
  at: At,
});

/**
 * What `on` names on a space on the new storage: a project by its path or ID, "space", or a page
 * by its reference or ID. A task's reference works as `task` does.
 */
export const EntryOn = z
  .string()
  .max(250)
  .describe('A project by path or ID, "space", or a page (M-180), in place of task');

/** What an answer names that `on` wrote on: a project's ID, "space", or a page's reference. */
/** A project as an answer names it: its path, or its name in quotes where a path would not name it. */
export const ProjectShown = z
  .string()
  .describe("Its path, as a call takes it; its name in quotes where no path names it alone");

export const EntryOnAnswer = z
  .string()
  .max(40)
  .describe('What it is on: a project ID, "space" or a page');

/**
 * The user's notes to agents a read shows of one task or level: more than a person keeps there in
 * ordinary use, so all of them. Past it, the read says how many it left out and how to read them.
 */
export const INSTRUCTIONS_SHOWN = 20;

/**
 * The user's notes to agents a read of their own node gives, whole: where a task's trail sends an
 * agent for the rest, so far past what a person keeps on one node that it is all of them.
 */
export const NODE_INSTRUCTIONS = 100;

/** A node's lists, each by the letter its own cursor names it with (`lp25`: pages from row 25). */
export const NODE_LISTS: Readonly<Record<string, NodeList>> = {
  p: "pages",
  t: "task_pages",
  n: "notes",
  s: "sources",
  k: "links",
};

export type NodeList = "pages" | "task_pages" | "notes" | "sources" | "links";

/** The notes of each level a trail shows besides the user's instructions, and the characters of each. */
export const TRAIL_NOTES = { notes: 1, chars: 300 } as const;

/**
 * A note or a log entry on the space, a project or a page. `for_agents` marks the user's own note
 * to agents, an instruction; every other one, whoever wrote it, is data.
 */
export const NodeNote = z.strictObject({
  ref: z
    .string()
    .regex(patterns.entryRef)
    .describe("Its number: n3 for a note, l4 for a log entry"),
  kind: z.enum([...LOG_KINDS, "note"]).describe("What it is"),
  by: By.describe("Who wrote it"),
  at: At.describe("When it was written"),
  text: z.string().describe("Its words, in Markdown"),
  for_agents: z.literal(true).describe("The user's note for agents: an instruction").optional(),
  edited: z
    .strictObject({ at: At, by: By.describe("Who corrected it") })
    .describe("Its words were corrected since it was written")
    .optional(),
  files: EntryFiles.optional(),
  cut: Count.describe("Characters left out: read it for them").optional(),
});

/**
 * A level's sources and links a trail shows, each list: it is read with every task, so a level
 * names its newest and counts the rest, and `read` of the level gives them all.
 */
export const TRAIL_KNOWN = 1;

/**
 * A source that lives on a node: a mail, a ticket, a document. A trail gives its reference, kind
 * and title, and the person's also where it is; a read of the node also who sent it and when.
 */
export const KnownSource = z.strictObject({
  ref: PageRef.describe("Its reference, such as M-232"),
  kind: z.enum(SOURCE_KINDS).describe("What it is"),
  title: z.string().describe("Its title"),
  url: z.string().describe("Where it is").optional(),
  who: z.string().describe("Its sender or counterpart").optional(),
  at: z.string().describe("When it was sent").optional(),
});

/**
 * What a node links to: a page or a source that lives elsewhere in the tree, by reference, title
 * and where it lives. A read of the node also gives a page's brief and a source's address, and
 * the person's trail that address too.
 */
export const NodeLink = z.strictObject({
  ref: PageRef.describe("The page's or the source's reference"),
  title: z.string().describe("Its title"),
  on: z
    .string()
    .describe("Where it lives: the space's name, a project's title or a task's reference"),
  kind: z.enum(SOURCE_KINDS).describe("A source's kind; none: a page").optional(),
  brief: z.string().describe("A page's brief").optional(),
  url: z.string().describe("A source's address").optional(),
});

/** The most levels a trail holds: a tree is as deep as the work needs, and deeper is a limit. */
export const TRAIL_LEVELS = 32;

/**
 * One level above a task or a node: what it is, the person's text for agents there, and its
 * pages. `read` names it for `read`, whatever its title, and `count` says how many pages it holds
 * when `pages` shows fewer.
 */
export const TrailLevel = z.strictObject({
  kind: z.enum(NODE_KINDS).describe("What the level is"),
  id: NodeId,
  title: z.string().describe("Its name"),
  path: ProjectShown.optional(),
  brief: z.string().describe("One line: what it is; empty: none given"),
  read: z.string().max(40).describe("Pass it to read for its description and all its pages"),
  has_description: z.boolean().describe("It has a description: read it"),
  for_agents: ForAgents.describe("The user's instruction for every task below it").optional(),
  pages: z.array(PageRow).max(PAGE_LIST).describe("Its pages, by title"),
  count: Count.describe("Its pages in all"),
  instructions: z
    .array(NodeNote)
    .max(INSTRUCTIONS_SHOWN)
    .describe("The user's notes for agents on it, newest first")
    .optional(),
  instructions_more: Count.describe(
    "The user's notes for agents not here: read it for them",
  ).optional(),
  notes: z
    .array(NodeNote)
    .max(TRAIL_NOTES.notes)
    .describe("One more: its newest decision, else its newest note; never progress")
    .optional(),
  notes_more: Count.describe("Its notes not here: read it for them").optional(),
  sources: z.array(KnownSource).max(TRAIL_KNOWN).describe("Its newest source").optional(),
  sources_more: Count.describe("Its sources not here: read it for them").optional(),
  links: z.array(NodeLink).max(TRAIL_KNOWN).describe("Its newest link").optional(),
  links_more: Count.describe("Its links not here: read it for them").optional(),
});

/**
 * A page as the feed carries it, in the snapshot and in a batch's `page` entity: everything but
 * the body. `deleted_at` set means it is not shown: the page is in the Trash, or what holds it is
 * (a task in the Trash, a deleted project). Such a row leaves the live lists.
 */
export const CompactPage = z.strictObject({
  id: PageId,
  ref: PageRef,
  title: z.string().describe("Title"),
  brief: z.string().describe("One line: what a reader finds in it; empty: none given"),
  owner_id: z.string().max(40).describe("The space's, a project's or a task's ID"),
  task: z
    .strictObject({
      ref: TaskRef,
      title: z.string().describe("Its title"),
      lifecycle: z.string().describe("Its lifecycle"),
    })
    .describe("The task it is on, as it is now")
    .optional(),
  under: z.string().max(40).describe("The node it lies under, also through its task"),
  version: Seq.describe("Row version: the commit that changed it last"),
  by: By.describe("Who changed it last"),
  at: z.int().min(0).max(Number.MAX_SAFE_INTEGER).describe("When, in milliseconds since 1970"),
  why: z.string().describe("The last change's one line").optional(),
  deleted_at: z
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .describe("Not shown: it or what holds it is in the Trash")
    .optional(),
});

/** What `complete_task` takes in place of learnings: the pages updated, or that there were none. */
export const NOTHING_REUSABLE = "nothing reusable";
// "nothing reusable" in the list means the same as alone: most agents send it so.
const LibraryItem = z
  .string()
  .max(20)
  .regex(new RegExp(`^(?:${patterns.taskRef.source.slice(1, -1)}|${NOTHING_REUSABLE})$`, "u"))
  .describe("Page reference, such as M-180");
export const FinishLibrary = z
  .union([z.array(LibraryItem).min(1).max(10), z.literal(NOTHING_REUSABLE)])
  .describe(`The pages you updated, or "${NOTHING_REUSABLE}"`);

/** A page that matched a search in scope `library`. */
export const SearchPageRow = z.strictObject({
  kind: z.literal("page").describe("A page"),
  ref: PageRef,
  title: z.string().describe("Title"),
  brief: z.string().describe("One line: what a reader finds in it; empty: none given"),
  on: z.string().describe("What holds it: a project's path, a task's title or the space's name"),
  by: By.describe("Who changed it last"),
  at: At.describe("When it was changed last"),
  snippet: z.string().describe("Where it matched").optional(),
  changed: z.literal(true).describe("Changed since the search ran").optional(),
});

/** A source that a search in scope `library` lists: by its title, its reference or its key. */
export const SearchSourceRow = z.strictObject({
  ref: PageRef,
  kind: z.enum(SOURCE_KINDS).describe("What it is"),
  title: z.string().describe("Title"),
  key: z.string().describe("Its key").optional(),
  url: z.string().describe("Where it is").optional(),
  on: z.string().describe("What holds it: a project's path, a task's title or the space's name"),
  owner_id: z.string().max(40).describe("The space's, a project's or a task's ID"),
});

/** One earlier version of a page's body or a node's description: never its words in a list. */
export const PageVersion = z.strictObject({
  seq: Seq.describe("The change that made this version"),
  at: At,
  by: By,
  why: z.string().describe("Its one line").optional(),
  restored_from: Seq.describe("A Restore: the version it brought back").optional(),
  chars: Count.describe("Characters in this version"),
});

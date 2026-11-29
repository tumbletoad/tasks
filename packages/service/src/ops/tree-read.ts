// A task of a tree space as today's reads take it (read.ts `TaskRead`), so `task.get`'s digest is
// built by the same functions on both backends. The tree's columns are named as today's: a node's
// brief is the summary, its description the context. A task under a top-level project is in that
// project as its area; under a project inside one, in both. Deeper levels show the nearest two.
import { formatTaskRef, type Row, type WorkerConnection } from "@ttasks/storage";
import { REMOVED_NOTES, SUBTASKS, TRAIL_KNOWN, TRAIL_NOTES } from "@ttasks/contracts";
import { pageRow } from "./library.ts";
import { knownFrom, knownQueries } from "./node-links.ts";
import { readNodeNotes } from "./node-notes.ts";
import type { ListedProject, TreeProject } from "./tree-groups.ts";
import { treeTables } from "./tree.ts";
import {
  foldersAbove,
  levelsAbove,
  notFound,
  snapshot,
  spaceFacts,
  taskFolderOf,
  taskKey,
  text,
  SIBLING_LIMIT,
  type Destination,
  type EntryRange,
  type Sibling,
  type SpaceFacts,
  type Statement,
  type TaskRead,
} from "./read.ts";

/** At most this many folders above a task are named as hints: the nearest. */
const FOLDER_HINTS = 3;

/** The task a key names: its ID or its reference, among the tree's tasks. */
const MATCH = "(SELECT id FROM tasks WHERE id = $id OR ref = $ref LIMIT 1)";

/** Who wrote entry `e`, from history: `import`, `user` for the space's human, else the actor. */
const AUTHOR =
  "CASE WHEN EXISTS (SELECT 1 FROM commits k WHERE k.seq = e.created_seq AND k.origin = 'import') " +
  "THEN 'import' WHEN x.kind = 'human' THEN 'user' ELSE x.label END";

/** A note the person addressed to agents, written by them directly: an instruction. */
const INSTRUCTION =
  "(e.for_agents = 1 AND x.kind = 'human' AND NOT EXISTS (SELECT 1 FROM commits k " +
  "WHERE k.seq = e.created_seq AND k.origin = 'import'))";

/** Entry `e`'s words as someone corrected them, while they differ from those it was written with. */
const EDITED =
  "(SELECT json_object('at', c.at, 'by', CASE WHEN c.origin = 'import' THEN 'import' " +
  "WHEN a.kind = 'human' THEN 'user' ELSE a.label END) FROM commits c " +
  "JOIN actors a ON a.id = c.author_id WHERE c.seq = json_extract(e.fp, '$.body') " +
  "AND c.seq <> e.created_seq AND e.body IS NOT (SELECT json_extract(w.after, '$.body') " +
  "FROM changes w WHERE w.seq = e.created_seq AND w.entity = 'notes' " +
  "AND w.entity_id = e.id AND w.action = 'create'))";

/** The launches that name note `e` as their request, oldest first. */
const REQUEST_FOR =
  "(SELECT json_group_array(json_array(l.reference, l.instance_id) ORDER BY l.created_at, l.id) " +
  "FROM launches l WHERE l.task_id = e.owner_id " +
  "AND json_extract(l.detail, '$.evidence.request') = 'n' || e.ordinal)";

const FROM_NOTES =
  `FROM notes e JOIN actors x ON x.id = e.author_id WHERE e.owner_id = ${MATCH} ` +
  "AND e.deleted_at IS NULL";
const NOTE_COLUMNS =
  "e.ordinal, CASE WHEN e.for_agents = 1 THEN 'agents' END AS addressee, e.body, e.created_at, " +
  `${AUTHOR} AS author, ${REQUEST_FOR} AS request_for, ${EDITED} AS edited`;
const LOG_KINDS = "e.kind NOT IN ('note', 'learning')";

/**
 * Where captures of a source's item go when this link does not decide it, as today's read says it
 * (read.ts CAPTURES_TO): every open task that holds the key's source, by reference.
 */
const CAPTURES_TO =
  "CASE WHEN l.removed_at IS NOT NULL OR s.source_key IS NULL THEN (SELECT json_group_array(r) " +
  "FROM (SELECT (SELECT ref_prefix FROM space WHERE one = 1) || '-' || h.ref AS r FROM sources k " +
  "JOIN links hl ON hl.target_id = k.id AND hl.origin = 1 JOIN tasks h ON h.id = hl.owner_id " +
  "JOIN nodes hn ON hn.id = h.id WHERE k.source_key = coalesce(s.source_key, s.outside_ref) " +
  "AND k.deleted_at IS NULL AND hl.removed_at IS NULL AND hn.deleted_at IS NULL " +
  "AND h.lifecycle = 'active' ORDER BY h.ref)) END";
const SOURCE_COLUMNS =
  "s.id, s.source_key, s.kind, s.title, s.who, s.url, s.at, s.outside_ref AS ref, " +
  `l.owner_id AS task_id, l.version, l.removed_at, ${CAPTURES_TO} AS captures_to`;

const TREE: Record<string, Statement> = {
  space: { sql: "SELECT * FROM space WHERE one = 1", mode: "get" },
  task: {
    sql:
      "SELECT n.id, t.ref, n.title, t.lifecycle, t.status, t.inbox, t.priority, t.effort, " +
      "t.due_date, t.due_at, t.due_tz, n.brief AS summary, n.description AS context, " +
      "t.waiting_on, t.focus_on, n.created_at, t.wrap_state, t.outcome, " +
      "max(n.version, t.version) AS version, n.deleted_at, " +
      "CASE WHEN p.kind = 'project' THEN coalesce(g.title, p.title) END AS area_title, " +
      "CASE WHEN p.kind = 'project' AND g.id IS NOT NULL THEN p.title END AS project_title, " +
      "c.id AS x_removed_change, c.at AS x_removed_at, 1 AS x_in_trash, " +
      "c.origin AS x_removed_origin, x.kind AS x_removed_kind, x.label AS x_removed_label " +
      // A subtask's project is the nearest one above it, as its row says.
      "FROM nodes n JOIN tasks t ON t.id = n.id LEFT JOIN nodes p ON p.id = (SELECT l.id FROM " +
      `${levelsAbove("n.id")} l JOIN nodes x ON x.id = l.id WHERE x.kind <> 'task' ` +
      "ORDER BY l.depth LIMIT 1) " +
      "LEFT JOIN nodes g ON g.id = p.parent_id AND g.kind = 'project' " +
      "LEFT JOIN commits c ON n.deleted_at IS NOT NULL AND c.seq = json_extract(n.fp, '$.deleted') " +
      `LEFT JOIN actors x ON x.id = c.author_id WHERE n.id = ${MATCH}`,
    mode: "get",
  },
  instructions: {
    sql:
      `SELECT ${NOTE_COLUMNS} ${FROM_NOTES} AND e.kind = 'note' AND ${INSTRUCTION} ` +
      "AND ($iupto IS NULL OR e.ordinal <= $iupto) ORDER BY e.ordinal DESC LIMIT $ilimit",
    mode: "all",
  },
  notes: {
    sql:
      `SELECT ${NOTE_COLUMNS} ${FROM_NOTES} AND e.kind = 'note' AND NOT ${INSTRUCTION} ` +
      "AND ($nupto IS NULL OR e.ordinal <= $nupto) ORDER BY e.ordinal DESC LIMIT $nlimit",
    mode: "all",
  },
  /** The notes whose ordinals `$named` lists (a JSON array), whatever their age, newest first. */
  named: {
    sql:
      `SELECT ${NOTE_COLUMNS} ${FROM_NOTES} AND e.kind = 'note' ` +
      "AND e.ordinal IN (SELECT value FROM json_each($named)) ORDER BY e.ordinal DESC",
    mode: "all",
  },
  /**
   * The notes taken back from the task, newest removal first, with who removed them: the person's
   * alone to see and put back.
   */
  removed: {
    sql:
      `SELECT ${NOTE_COLUMNS}, e.deleted_at, CASE WHEN c.origin = 'import' THEN 'import' ` +
      "WHEN rx.kind = 'human' THEN 'user' ELSE rx.label END AS removed_by " +
      "FROM notes e JOIN actors x ON x.id = e.author_id " +
      "JOIN commits c ON c.seq = json_extract(e.fp, '$.deleted') " +
      `JOIN actors rx ON rx.id = c.author_id WHERE e.owner_id = ${MATCH} AND e.kind = 'note' ` +
      "AND e.deleted_at IS NOT NULL ORDER BY e.deleted_at DESC, e.ordinal DESC LIMIT $removed",
    mode: "all",
  },
  counts: {
    sql:
      `SELECT count(*) FILTER (WHERE e.kind = 'note' AND ${INSTRUCTION}) AS i, ` +
      `count(*) FILTER (WHERE e.kind = 'note' AND NOT ${INSTRUCTION}) AS n, ` +
      `count(*) FILTER (WHERE ${LOG_KINDS}) AS l ${FROM_NOTES}`,
    mode: "get",
  },
  log: {
    sql:
      `SELECT e.ordinal, e.kind, e.body, e.created_at, ${AUTHOR} AS author, ${EDITED} AS edited ` +
      `${FROM_NOTES} AND ${LOG_KINDS} ` +
      "AND ($lupto IS NULL OR e.ordinal <= $lupto) ORDER BY e.ordinal DESC LIMIT $llimit",
    mode: "all",
  },
  learnings: {
    sql: `SELECT e.body, e.deleted_at FROM notes e WHERE e.owner_id = ${MATCH} AND e.kind = 'learning' ORDER BY e.ordinal`,
    mode: "all",
  },
  /** The sources its live links point at, in the links' order, as today's live links. */
  sources: {
    sql:
      `SELECT ${SOURCE_COLUMNS} FROM links l JOIN sources s ON s.id = l.target_id ` +
      `WHERE l.owner_id = ${MATCH} AND l.removed_at IS NULL AND s.deleted_at IS NULL ` +
      "ORDER BY l.position",
    mode: "all",
  },
  /** The sources detached from the task, newest first, with who detached them. */
  removedSources: {
    sql:
      `SELECT ${SOURCE_COLUMNS}, CASE WHEN c.origin = 'import' THEN 'import' ` +
      "WHEN x.kind = 'human' THEN 'user' ELSE x.label END AS removed_by FROM links l " +
      "JOIN sources s ON s.id = l.target_id " +
      "JOIN commits c ON c.seq = json_extract(l.fp, '$.removed') " +
      `JOIN actors x ON x.id = c.author_id WHERE l.owner_id = ${MATCH} ` +
      "AND l.removed_at IS NOT NULL AND s.deleted_at IS NULL ORDER BY l.removed_at DESC, s.id",
    mode: "all",
  },
  folders: {
    sql:
      "SELECT f.*, 'task' AS owner_kind, m.name AS machine_name FROM folders f " +
      `JOIN machines m ON m.id = f.machine_id WHERE f.owner_id = ${MATCH} ` +
      "AND f.deleted_at IS NULL ORDER BY f.created_seq DESC, f.id",
    mode: "all",
  },
  /**
   * One row per commit that changed the task or a row under it, newest first, from commit `hupto`
   * down, as today's history says it: the operations by today's kinds, the task's fields by
   * today's names, and the entries it added.
   */
  history: {
    sql:
      "SELECT k.seq AS seq, CASE WHEN k.origin = 'import' THEN 'import' " +
      "WHEN x.kind = 'human' THEN 'user' ELSE x.label END AS actor, " +
      "(SELECT group_concat(DISTINCT json_extract(k.ops, '$[' || c.op || '].op')) FROM changes c " +
      `WHERE c.seq = k.seq AND c.node_id = ${MATCH}) AS ops, ` +
      "(SELECT group_concat(CASE c.field WHEN 'brief' THEN 'summary' WHEN 'description' " +
      "THEN 'context' WHEN 'place' THEN 'grouping' ELSE c.field END) FROM changes c " +
      `WHERE c.seq = k.seq AND c.node_id = ${MATCH} AND c.entity IN ('nodes', 'tasks') ` +
      "AND c.field IS NOT NULL) AS fields, " +
      "(SELECT group_concat(CASE e.kind WHEN 'note' THEN 'n' ELSE 'l' END || e.ordinal, ',') " +
      "FROM changes c JOIN notes e ON e.id = c.entity_id WHERE c.seq = k.seq " +
      `AND c.node_id = ${MATCH} AND c.action = 'create' AND c.entity = 'notes' ` +
      "AND e.kind <> 'learning') AS entries " +
      "FROM commits k JOIN actors x ON x.id = k.author_id WHERE k.seq IN " +
      `(SELECT DISTINCT seq FROM changes WHERE node_id = ${MATCH} ` +
      "AND ($hupto IS NULL OR seq <= $hupto)) ORDER BY k.seq DESC LIMIT $hlimit",
    mode: "all",
  },
  /** Its subtasks, the open ones first, each kind in its order: SUBTASKS of them. */
  subtasks: {
    sql:
      "SELECT t.ref, n.title, t.lifecycle FROM nodes n JOIN tasks t ON t.id = n.id " +
      `WHERE n.parent_id = ${MATCH} AND n.kind = 'task' AND n.deleted_at IS NULL ` +
      "ORDER BY t.lifecycle <> 'active', n.position, n.id LIMIT $subtasks",
    mode: "all",
  },
  subtaskCount: {
    sql:
      "SELECT count(*) AS n FROM nodes WHERE parent_id = " +
      `${MATCH} AND kind = 'task' AND deleted_at IS NULL`,
    mode: "get",
  },
  /**
   * The folders of the levels above the task, nearest first: it opens in the nearest one on this
   * machine when it has none of its own.
   */
  projectFolders: {
    sql:
      "SELECT f.*, 'project' AS owner_kind, m.name AS machine_name, o.title AS owner_title FROM " +
      `${foldersAbove(MATCH)} a JOIN folders f ON f.id = a.id ` +
      "JOIN machines m ON m.id = f.machine_id JOIN nodes o ON o.id = f.owner_id " +
      "ORDER BY a.depth, f.created_seq DESC, f.id",
    mode: "all",
  },
};

/**
 * One task of a tree space and what hangs from it in one snapshot, as `readTask` reads one of
 * today's. A reference with another space's prefix is `not_found`, and so is a task in the Trash
 * unless `trash` asks for one.
 */
export async function readTreeTask(
  served: WorkerConnection,
  ref: string,
  options: {
    readonly machine: string;
    readonly instructions: EntryRange;
    readonly notes: EntryRange;
    readonly log: EntryRange;
    /** Commits by their seq; none without it. */
    readonly history?: EntryRange;
    readonly named?: readonly number[];
    readonly trash?: boolean;
    /** The notes taken back too: for the person, never for an agent. */
    readonly removed?: boolean;
  },
): Promise<TaskRead> {
  const reader = treeTables(served);
  const key = taskKey(ref);
  const params = {
    id: key.id,
    ref: key.ref,
    task: key.id,
    iupto: options.instructions.upto,
    ilimit: options.instructions.limit,
    nupto: options.notes.upto,
    nlimit: options.notes.limit,
    lupto: options.log.upto,
    llimit: options.log.limit,
    hupto: options.history?.upto ?? null,
    hlimit: options.history?.limit ?? 0,
    named: JSON.stringify(options.named ?? []),
    removed: options.removed === true ? REMOVED_NOTES : 0,
    subtasks: SUBTASKS,
  };
  const [
    space,
    row,
    instructions,
    notes,
    counts,
    log,
    learnings,
    sources,
    removedSources,
    folders,
    removed,
    projectFolders,
    history,
    named,
    subtasks,
    subtaskCount,
  ] = await snapshot(
    reader,
    [
      TREE["space"],
      TREE["task"],
      TREE["instructions"],
      TREE["notes"],
      TREE["counts"],
      TREE["log"],
      TREE["learnings"],
      TREE["sources"],
      TREE["removedSources"],
      TREE["folders"],
      TREE["removed"],
      TREE["projectFolders"],
      TREE["history"],
      TREE["named"],
      TREE["subtasks"],
      TREE["subtaskCount"],
    ].map((s) => s as Statement),
    params,
  );
  const facts = spaceFacts(space);
  if (key.prefix !== null && key.prefix !== facts.refPrefix) throw notFound();
  const task = row as Row | null;
  if (task === null || key.alias !== null) throw notFound();
  if (task["deleted_at"] !== null && options.trash !== true) throw notFound();
  const c = (counts as Row | null) ?? {};
  const above = projectFolders as Row[];
  const folder = taskFolderOf(folders as Row[], above, options.machine);
  const level = (owner: string) =>
    text(above.find((r) => text(r["owner_id"]) === owner)?.["owner_title"]);
  const start = folder.kind === "task" || folder.kind === "project" ? folder : undefined;
  const hints = above
    .filter((r) => r["machine_id"] === options.machine && text(r["owner_id"]) !== start?.owner)
    .slice(0, FOLDER_HINTS)
    .map((r) => ({ path: text(r["path"]), level: text(r["owner_title"]) }));
  return {
    space: facts,
    row: task,
    instructions: instructions as Row[],
    notes: notes as Row[],
    named: named as Row[],
    log: log as Row[],
    sources: sources as Row[],
    removedSources: removedSources as Row[],
    removedNotes: removed as Row[],
    folder: start?.kind === "project" ? { ...start, level: level(start.owner) } : folder,
    hints,
    subtasks: {
      rows: subtasks as Row[],
      total: Number((subtaskCount as Row | null)?.["n"] ?? 0),
    },
    history: history as Row[],
    learnings: (learnings as Row[]).flatMap((learning, k) =>
      learning["deleted_at"] === null ? [{ key: k + 1, text: text(learning["body"]) }] : [],
    ),
    counts: {
      instructions: Number(c["i"] ?? 0),
      notes: Number(c["n"] ?? 0),
      log: Number(c["l"] ?? 0),
      sources: (sources as Row[]).length,
    },
  };
}

const LEVELS = {
  /** Every project above the task, nearest first. */
  above:
    "WITH RECURSIVE up(id, depth) AS (SELECT parent_id, 1 FROM nodes WHERE id = $id " +
    "UNION ALL SELECT n.parent_id, depth + 1 FROM nodes n JOIN up ON n.id = up.id " +
    "WHERE n.parent_id IS NOT NULL) SELECT n.id, n.kind, n.title, n.brief, n.description, " +
    "n.for_agents, n.fp, n.created_seq FROM up JOIN nodes n ON n.id = up.id ORDER BY up.depth",
  pages:
    "SELECT p.ref, p.title, p.brief, k.at AS at, k.reason AS why, a.kind AS actor_kind, " +
    "a.label AS label, k.origin AS origin FROM pages p JOIN commits k ON k.seq = p.version " +
    "JOIN actors a ON a.id = k.author_id WHERE p.owner_id = $id AND p.deleted_at IS NULL " +
    "ORDER BY p.title, p.ref LIMIT $limit",
  count: "SELECT count(*) AS n FROM pages WHERE owner_id = $id AND deleted_at IS NULL",
  instructedAt:
    "SELECT at FROM commits WHERE seq = coalesce(json_extract($fp, '$.for_agents'), $seq)",
} as const;

/** Pages in a list, as many as today's trail shows. */
const LIST = 25;

/**
 * The trail above a tree task, as today's digest shows it: its project, its area and the space,
 * nearest first, each with its texts and first pages, and the task's own pages.
 */
export async function treeTrail(
  served: WorkerConnection,
  space: SpaceFacts,
  task: Row,
): Promise<{ trail: Record<string, unknown>[]; pages: unknown[]; count: number }> {
  const reader = treeTables(served);
  const id = text(task["id"]);
  const [levels, pages, count] = await reader.transaction("deferred", [
    { sql: LEVELS.above, mode: "all", params: { id } },
    { sql: LEVELS.pages, mode: "all", params: { id, limit: LIST } },
    { sql: LEVELS.count, mode: "get", params: { id } },
  ]);
  const above = (levels as Row[]).filter((l) => l["kind"] !== "task");
  const projects = above.filter((l) => l["kind"] === "project");
  const trail = await Promise.all(
    above.map(async (level) => {
      const levelId = text(level["id"]);
      const known = { limit: TRAIL_KNOWN, whole: false } as const;
      const [own, total, instructed, ...knownRows] = await reader.transaction("deferred", [
        { sql: LEVELS.pages, mode: "all", params: { id: levelId, limit: LIST } },
        { sql: LEVELS.count, mode: "get", params: { id: levelId } },
        {
          sql: LEVELS.instructedAt,
          mode: "get",
          params: { fp: text(level["fp"]), seq: Number(level["created_seq"]) },
        },
        ...knownQueries(levelId, known),
      ]);
      const held = knownFrom(space.refPrefix, knownRows, known);
      const forAgents = text(level["for_agents"]);
      const space_ = level["kind"] === "space";
      // The project nearest the space is today's area; one inside it, today's project.
      const kind = space_ ? "space" : level === projects.at(-1) ? "area" : "project";
      return {
        kind,
        id: space_ ? space.id : levelId,
        title: space_ ? space.name : text(level["title"]),
        brief: text(level["brief"]),
        read: space_ ? "space" : levelId,
        has_description: text(level["description"]) !== "",
        ...(forAgents === ""
          ? {}
          : {
              for_agents: {
                text: forAgents,
                at: new Date(Number((instructed as Row | null)?.["at"])).toISOString(),
              },
            }),
        pages: (own as Row[]).map((p) => pageRow(space.refPrefix, p)),
        count: Number((total as Row | null)?.["n"] ?? 0),
        ...(held.sources.length === 0 ? {} : { sources: held.sources }),
        ...(held.sourceTotal > held.sources.length
          ? { sources_more: held.sourceTotal - held.sources.length }
          : {}),
        ...(held.links.length === 0 ? {} : { links: held.links }),
        ...(held.linkTotal > held.links.length
          ? { links_more: held.linkTotal - held.links.length }
          : {}),
        ...(await levelNotes(served, levelId)),
      };
    }),
  );
  return {
    trail,
    pages: (pages as Row[]).map((p) => pageRow(space.refPrefix, p)),
    count: Number((count as Row | null)?.["n"] ?? 0),
  };
}

/**
 * A level's notes as its trail shows them: the user's instructions whole, then one other, cut: the
 * newest decision, else the newest note. Progress lines are left for an agent that reads the level.
 */
async function levelNotes(served: WorkerConnection, id: string): Promise<Record<string, unknown>> {
  const [instructions, notes] = await Promise.all([
    readNodeNotes(served, id, { which: "instructions", limit: TRAIL_NOTES.instructions }),
    readNodeNotes(served, id, {
      which: "lead",
      limit: TRAIL_NOTES.notes,
      chars: TRAIL_NOTES.chars,
    }),
  ]);
  const more = notes.total - notes.notes.length;
  return {
    ...(instructions.notes.length === 0 ? {} : { instructions: instructions.notes }),
    ...(notes.notes.length === 0 ? {} : { notes: notes.notes }),
    ...(more > 0 ? { notes_more: more } : {}),
  };
}

const PROJECTS = {
  rows:
    "SELECT id, parent_id, slug, title, position, archived_at FROM nodes WHERE kind = 'project' " +
    "ORDER BY position, id",
  /** For each project, the open tasks at any depth below it. */
  active:
    "WITH RECURSIVE up(task, at) AS (SELECT n.id, n.parent_id FROM nodes n JOIN tasks t " +
    "ON t.id = n.id WHERE n.kind = 'task' AND n.deleted_at IS NULL AND t.lifecycle = 'active' " +
    "UNION ALL SELECT up.task, p.parent_id FROM up JOIN nodes p ON p.id = up.at " +
    "WHERE p.parent_id IS NOT NULL) SELECT up.at AS id, count(*) AS n FROM up " +
    "JOIN nodes x ON x.id = up.at AND x.kind = 'project' GROUP BY up.at",
  foldersHere:
    "SELECT f.owner_id, f.path FROM folders f JOIN nodes o ON o.id = f.owner_id " +
    "AND o.kind = 'project' WHERE f.machine_id = $machine AND f.is_default = 1 " +
    "AND f.deleted_at IS NULL",
} as const;

/** Every project of a tree space in one snapshot, with each one's folder on `machine`. */
export async function readTreeProjects(
  served: WorkerConnection,
  machine: string,
): Promise<{
  space: SpaceFacts;
  projects: TreeProject[];
  folders: ReadonlyMap<string, string>;
}> {
  const { space, projects, folders } = await projectsRead(served, machine, false);
  return { space, projects, folders };
}

/**
 * The projects as `readTreeProjects` reads them, each with its open tasks below it. The count
 * walks every open task up the tree, so only the list reads it: a lookup by name stays the same
 * size whatever the space holds.
 */
export async function readTreeProjectList(
  served: WorkerConnection,
  machine: string,
): Promise<{
  space: SpaceFacts;
  projects: ListedProject[];
  folders: ReadonlyMap<string, string>;
}> {
  const { active, ...read } = await projectsRead(served, machine, true);
  return {
    ...read,
    projects: read.projects.map((p) => ({ ...p, active: active.get(p.id) ?? 0 })),
  };
}

async function projectsRead(served: WorkerConnection, machine: string, counted: boolean) {
  const [space, rows, folders, active] = await treeTables(served).transaction("deferred", [
    TREE["space"] as Statement,
    { sql: PROJECTS.rows, mode: "all" },
    { sql: PROJECTS.foldersHere, mode: "all", params: { machine } },
    ...(counted ? [{ sql: PROJECTS.active, mode: "all" } as const] : []),
  ]);
  return {
    space: spaceFacts(space),
    projects: (rows as Row[]).map((r): TreeProject => ({
      id: text(r["id"]),
      parent: text(r["parent_id"]),
      slug: text(r["slug"]),
      title: text(r["title"]),
      position: text(r["position"]),
      archived: r["archived_at"] !== null,
    })),
    folders: new Map((folders as Row[]).map((f) => [text(f["owner_id"]), text(f["path"])])),
    active: new Map(((active ?? []) as Row[]).map((r) => [text(r["id"]), Number(r["n"])])),
  };
}

/**
 * A tree's tasks directly in the places named, and in the space's top level when `$loose`. The
 * places come first (CROSS JOIN keeps SQLite's order): from the open tasks instead, the read would
 * grow with the space.
 */
const SIBLINGS =
  "SELECT t.ref, n.title, n.parent_id, w.top, t.inbox FROM (SELECT value AS id, 0 AS top " +
  "FROM json_each($places) UNION ALL SELECT id, 1 FROM nodes WHERE parent_id IS NULL " +
  "AND $loose = 1) w CROSS JOIN nodes n ON n.parent_id = w.id AND n.kind = 'task' " +
  "CROSS JOIN tasks t ON t.id = n.id WHERE n.deleted_at IS NULL AND t.lifecycle = 'active' " +
  `ORDER BY n.touched DESC, n.id LIMIT ${String(SIBLING_LIMIT)}`;

/**
 * The active tasks in the places of `destinations`, as `readSiblings` reads them, newest first. A
 * place is the node a task sits in directly, read once however the drafts named it: a subtask is
 * not a sibling of the tasks around its parent, and the read stays the size of the places, whatever
 * the rest of the space holds.
 */
export async function readTreeSiblings(
  served: WorkerConnection,
  destinations: readonly Destination[],
): Promise<Sibling[]> {
  const places = new Set(destinations.flatMap((d) => d.project ?? d.area ?? []));
  const loose = destinations.some((d) => d.project === null && d.area === null);
  const [space, rows] = await treeTables(served).transaction("deferred", [
    TREE["space"] as Statement,
    {
      sql: SIBLINGS,
      mode: "all",
      params: { places: JSON.stringify([...places]), loose: loose ? 1 : 0 },
    },
  ]);
  const prefix = spaceFacts(space).refPrefix;
  return (rows as Row[]).map((row) => ({
    ref: formatTaskRef(prefix, Number(row["ref"])),
    title: text(row["title"]),
    destination: {
      project: row["top"] === 1 ? null : text(row["parent_id"]),
      area: null,
      inbox: row["inbox"] === 1,
    },
  }));
}

// The library's reads: a page, a node's texts with the levels above it and its pages, the trail
// above a task, the versions of a page or a description, the page Trash, and the pages the feed
// carries. Every read is one snapshot of the reader. Who changed a page last is the commit at its
// row version, never its provenance, which an Undo can move back to an earlier author.
import {
  AppError,
  INSTRUCTIONS_SHOWN,
  NODE_INSTRUCTIONS,
  NODE_LISTS,
  type NodeList,
  SEARCH_IDS,
  SEARCH_SOURCES,
  TRAIL_KNOWN,
  TRAIL_LEVELS,
  TRAIL_NOTES,
} from "@ttasks/contracts";
import {
  formatTaskRef,
  normaliseSourceKey,
  PAGE_SHOWN,
  SOURCE_KINDS,
  type Query as Sql,
  type Row,
  type WorkerConnection,
} from "@ttasks/storage";
import { byOf } from "./errors.ts";
import {
  notesFrom,
  notesQueries,
  oneNoteFrom,
  oneNoteQuery,
  PAGE_HOLDER,
  readNodeNotes,
  type NodeNotesRead,
  type NotesAsk,
} from "./node-notes.ts";
import { knownFrom, knownQueries, SOURCE_HOLDER, sourceFacts, sourceOwner } from "./node-links.ts";
import { PARENT_OF_TASK } from "./task-rows.ts";
import { resolveGroup } from "./groups.ts";
import { treeTables } from "./tree.ts";
import { lookupProject, type TreeProject } from "./tree-groups.ts";
import { hasPageTable, spaceFacts, type GroupNames, type SpaceFacts } from "./read.ts";
import { anyWordsMatch, negativeMatch, wordsMatch } from "../search/plan.ts";
import { queryProblem, type FilterTerm, type Query, type TextTerm } from "../search/query.ts";

/** The rows of one list in one answer; a longer one goes on with the cursor. */
export const LIST = 25;
/** Characters of a body or a description in one answer; the cursor reads on. */
export const TEXT_CHARS = 4_000;

export type NodeKind = "space" | "area" | "project";
export interface Node {
  readonly kind: NodeKind;
  readonly id: string;
}

/** What a read or a write names: a page by its reference or ID, or a node. */
export type Target = { readonly page: string } | { readonly node: Node };

/** Who and when of a commit, as answers name them. */
const WHO =
  "k.at AS at, k.reason AS why, a.kind AS actor_kind, a.label AS label, k.origin AS origin";
const BY_SEQ = (seq: string) =>
  `JOIN commits k ON k.seq = ${seq} JOIN actors a ON a.id = k.author_id`;

const SQL = {
  space: "SELECT * FROM space WHERE one = 1",
  pageByRef: `SELECT p.*, ${PAGE_SHOWN} AS shown, ${WHO} FROM pages p ${BY_SEQ("p.version")} WHERE p.ref = $ref`,
  pageById: `SELECT p.*, ${PAGE_SHOWN} AS shown, ${WHO} FROM pages p ${BY_SEQ("p.version")} WHERE p.id = $id`,
  texts:
    `SELECT x.*, coalesce(json_extract(x.fp, '$.for_agents'), x.created_seq) AS instructed, ` +
    "(SELECT at FROM commits WHERE seq = coalesce(json_extract(x.fp, '$.for_agents'), " +
    "x.created_seq)) AS instructed_at FROM node_texts x WHERE x.owner_id = $id",
  textsWho: `SELECT ${WHO} FROM node_texts x ${BY_SEQ("x.version")} WHERE x.owner_id = $id`,
  area: "SELECT id, title, brief, deleted_at FROM areas WHERE id = $id",
  project: "SELECT id, title, brief, area_id, deleted_at FROM projects WHERE id = $id",
  task: "SELECT id, ref, title, area_id, project_id, deleted_at FROM tasks WHERE id = $id",
  ownPages:
    `SELECT p.ref, p.title, p.brief, ${WHO} FROM pages p ${BY_SEQ("p.version")} ` +
    "WHERE p.owner_id = $id AND p.deleted_at IS NULL ORDER BY p.title, p.ref " +
    "LIMIT $limit OFFSET $offset",
  ownCount: "SELECT count(*) AS n FROM pages WHERE owner_id = $id AND deleted_at IS NULL",
  taskPages:
    `SELECT p.ref, p.title, p.brief, t.ref AS task_ref, ${WHO} FROM pages p ` +
    `JOIN tasks t ON t.id = p.owner_id ${BY_SEQ("p.version")} ` +
    "WHERE p.owner_kind = 'task' AND p.deleted_at IS NULL AND t.deleted_at IS NULL " +
    "AND (t.project_id = $id OR t.area_id = $id) ORDER BY p.title, p.ref LIMIT $limit OFFSET $offset",
  taskCount:
    "SELECT count(*) AS n FROM pages p JOIN tasks t ON t.id = p.owner_id WHERE p.owner_kind = " +
    "'task' AND p.deleted_at IS NULL AND t.deleted_at IS NULL AND (t.project_id = $id OR t.area_id = $id)",
  versions:
    `SELECT c.seq, ${WHO}, json_extract(k.ops, '$[0].input.from_seq') AS restored_from, ` +
    "length(CASE c.action WHEN 'create' THEN json_extract(c.after, $path) " +
    "ELSE json_extract(c.after, '$') END) AS chars FROM changes c " +
    `${BY_SEQ("c.seq")} WHERE c.entity = $entity AND c.entity_id = $id ` +
    "AND (c.action = 'create' OR c.field = $field) AND c.seq < $before " +
    "ORDER BY c.seq DESC LIMIT $limit",
  version:
    `SELECT c.seq, ${WHO}, json_extract(k.ops, '$[0].input.from_seq') AS restored_from, ` +
    "CASE c.action WHEN 'create' THEN json_extract(c.after, $path) " +
    "ELSE json_extract(c.after, '$') END AS text FROM changes c " +
    `${BY_SEQ("c.seq")} WHERE c.entity = $entity AND c.entity_id = $id AND c.seq = $seq ` +
    "AND (c.action = 'create' OR c.field = $field)",
} as const;

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const iso = (at: unknown): string => new Date(Number(at)).toISOString();

/** The last change a row shows, from its WHO columns. */
function lastOf(row: Row): { by: string; at: string; why?: string } {
  const why = row["why"];
  return {
    by: byOf({
      kind: text(row["actor_kind"]),
      label: text(row["label"]),
      origin: text(row["origin"]),
    }),
    at: iso(row["at"]),
    ...(typeof why === "string" && why !== "" ? { why } : {}),
  };
}

const notFound = (field: string, what: string): AppError =>
  new AppError({
    code: "not_found",
    message: `The space has no ${what} there.`,
    hint: 'Name a page by its reference (M-180), a project as "Area/Project", or "space".',
    data: { field },
  });

/** A page by its reference or ID, or the space; undefined for anything else `given` names. */
export function pageOrSpace(given: string, refPrefix: string): Target | undefined {
  const whole = given.trim();
  if (new RegExp(`^${refPrefix}-[1-9][0-9]{0,9}$`, "u").test(whole) || /^pg_/u.test(whole)) {
    return { page: whole };
  }
  if (whole.toLowerCase() === "space") return { node: { kind: "space", id: "" } };
  return undefined;
}

/**
 * The node `given` names: "space", an area's or a project's ID, "Area", or "Area/Project". A page
 * reference is a page; undefined for one, so the caller reads it as a page.
 */
export function targetOf(
  given: string,
  names: GroupNames,
  refPrefix: string,
  field: string,
): Target {
  const whole = given.trim();
  const head = pageOrSpace(whole, refPrefix);
  if (head !== undefined) return head;
  // A group by its ID is what the space holds under it: a tree space's area has a project's ID.
  if (/^[ap]_/u.test(whole)) {
    const kind = names.areas.some((a) => a.id === whole)
      ? "area"
      : names.projects.some((p) => p.id === whole)
        ? "project"
        : whole.startsWith("a_")
          ? "area"
          : "project";
    return { node: { kind, id: whole } };
  }
  const [areaName = "", projectName, ...more] = whole.split("/").map((part) => part.trim());
  if (areaName === "" || more.length > 0 || projectName === "")
    throw notFound(field, "page or node");
  const area = resolveGroup(names, "area", areaName, field, { lookup: true }) ?? "";
  if (projectName === undefined) return { node: { kind: "area", id: area } };
  const project = resolveGroup(names, "project", projectName, field, { lookup: true, area }) ?? "";
  return { node: { kind: "project", id: project } };
}

/** A page row by its reference or ID, shown or not, with its last change; undefined for none. */
export async function readPageRow(
  reader: WorkerConnection,
  given: string,
  comments?: NotesAsk,
): Promise<{ space: SpaceFacts; row: Row | undefined; comments?: NodeNotesRead }> {
  const ref = /-([1-9][0-9]{0,9})$/u.exec(given)?.[1];
  // Its comments, when asked on a tree space, in the same snapshot as the page and the as_of.
  const noted =
    comments === undefined || reader.backend !== "tree"
      ? []
      : notesQueries(
          PAGE_HOLDER,
          { pid: given, pref: ref === undefined ? -1 : Number(ref) },
          comments,
        );
  const [spaceRow, row, noteRows, noteCount] = await reader.transaction("deferred", [
    { sql: SQL.space, mode: "get" },
    ref === undefined
      ? { sql: SQL.pageById, mode: "get", params: { id: given } }
      : { sql: SQL.pageByRef, mode: "get", params: { ref: Number(ref) } },
    ...noted,
  ]);
  return {
    space: spaceFacts(spaceRow),
    row: (row as Row | null) ?? undefined,
    ...(comments === undefined || noted.length === 0
      ? {}
      : { comments: notesFrom(noteRows, noteCount, comments) }),
  };
}

/** The headings of a Markdown text, in order, with their levels and where they stand. */
function headings(body: string): { level: number; text: string; at: number }[] {
  const found: { level: number; text: string; at: number }[] = [];
  let at = 0;
  for (const line of body.split("\n")) {
    const match = /^(#{1,6})\s+(.*?)\s*#*\s*$/u.exec(line);
    if (match !== null) found.push({ level: (match[1] ?? "").length, text: match[2] ?? "", at });
    at += line.length + 1;
  }
  return found;
}

/** The part of `body` under the heading `name`, up to the next heading at its level or higher. */
function sectionOf(body: string, name: string): string | undefined {
  const all = headings(body);
  const wanted = name.trim().toLowerCase();
  const i = all.findIndex((h) => h.text.toLowerCase() === wanted);
  const start = all[i];
  if (start === undefined) return undefined;
  const next = all.slice(i + 1).find((h) => h.level <= start.level);
  return body.slice(start.at, next?.at ?? body.length).replace(/\n+$/u, "");
}

/** A text read a part at a time: this answer's part, its slice, and the cursor for the rest. */
function paged(
  whole: string,
  cursor: string | undefined,
): {
  text: string;
  slice?: { from: number; to: number; of: number };
  cursor?: string;
} {
  const chars = Array.from(whole);
  const from = cursor?.startsWith("b") === true ? Number(cursor.slice(1)) || 0 : 0;
  if (from === 0 && chars.length <= TEXT_CHARS) return { text: whole };
  const to = Math.min(chars.length, from + TEXT_CHARS);
  return {
    text: chars.slice(from, to).join(""),
    slice: { from, to, of: chars.length },
    ...(to < chars.length ? { cursor: `b${String(to)}` } : {}),
  };
}

/** `read` of a page: its words whole, one heading's part, or a part at a time. */
export function pageView(
  space: SpaceFacts,
  row: Row,
  owner: { kind: string; id: string; title: string; read: string },
  section: string | undefined,
  cursor: string | undefined,
): Record<string, unknown> {
  const body = text(row["body"]);
  const base = {
    view: "page",
    as_of: space.asOf,
    id: row["id"],
    ref: formatTaskRef(space.refPrefix, Number(row["ref"])),
    title: text(row["title"]),
    brief: text(row["brief"]),
    owner,
    last: lastOf(row),
    version: Number(row["version"]),
  };
  if (section !== undefined) {
    const part = sectionOf(body, section);
    if (part === undefined)
      return {
        ...base,
        headings: headings(body)
          .map((h) => h.text)
          .slice(0, 200),
      };
    const { text: shown, slice, cursor: next } = paged(part, cursor);
    return {
      ...base,
      section,
      body: shown,
      ...(slice ? { slice } : {}),
      ...(next ? { cursor: next } : {}),
    };
  }
  const { text: shown, slice, cursor: next } = paged(body, cursor);
  return { ...base, body: shown, ...(slice ? { slice } : {}), ...(next ? { cursor: next } : {}) };
}

/** What holds a page, by name and with its own `read` target. */
export async function ownerOf(
  reader: WorkerConnection,
  space: SpaceFacts,
  row: Row,
): Promise<{ kind: string; id: string; title: string; read: string }> {
  const kind = text(row["owner_kind"]);
  const id = text(row["owner_id"]);
  if (kind === "space") return { kind, id, title: space.name, read: "space" };
  const sql = kind === "task" ? SQL.task : kind === "area" ? SQL.area : SQL.project;
  const [found] = await reader.transaction("deferred", [{ sql, mode: "get", params: { id } }]);
  const owner = (found as Row | null) ?? {};
  if (kind === "task") {
    const ref = formatTaskRef(space.refPrefix, Number(owner["ref"]));
    return { kind, id, title: text(owner["title"]), read: ref };
  }
  return { kind, id, title: text(owner["title"]), read: id };
}

/** One page in a list. */
export const pageRow = (prefix: string, row: Row) => ({
  ref: formatTaskRef(prefix, Number(row["ref"])),
  title: text(row["title"]),
  brief: text(row["brief"]),
  by: lastOf(row).by,
  at: lastOf(row).at,
});

/** A node as a level: what it is, its texts, and its first pages, nearest first in a trail. */
export async function levelOf(
  reader: WorkerConnection,
  space: SpaceFacts,
  node: Node,
  limit = LIST,
): Promise<Record<string, unknown>> {
  const id = node.kind === "space" ? space.id : node.id;
  const own =
    node.kind === "space"
      ? undefined
      : {
          sql: node.kind === "area" ? SQL.area : SQL.project,
          mode: "get" as const,
          params: { id },
        };
  const [texts, pages, count, row] = await reader.transaction("deferred", [
    { sql: SQL.texts, mode: "get", params: { id } },
    { sql: SQL.ownPages, mode: "all", params: { id, limit, offset: 0 } },
    { sql: SQL.ownCount, mode: "get", params: { id } },
    own ?? { sql: SQL.space, mode: "get" },
  ]);
  const t = (texts as Row | null) ?? undefined;
  const r = (row as Row | null) ?? {};
  const forAgents = text(t?.["for_agents"]);
  return {
    kind: node.kind,
    id,
    title: node.kind === "space" ? space.name : text(r["title"]),
    brief: node.kind === "space" ? text(t?.["brief"]) : text(r["brief"]),
    read: node.kind === "space" ? "space" : id,
    has_description: text(t?.["description"]) !== "",
    ...(forAgents === "" ? {} : { for_agents: { text: forAgents, at: iso(t?.["instructed_at"]) } }),
    pages: (pages as Row[]).map((p) => pageRow(space.refPrefix, p)),
    count: Number((count as Row | null)?.["n"] ?? 0),
  };
}

/**
 * On today's storage, the levels above a node or a task, nearest first: its project, its area,
 * the space.
 */
export async function levelsAbove(
  reader: WorkerConnection,
  space: SpaceFacts,
  groups: { readonly project?: string | null; readonly area?: string | null },
): Promise<Record<string, unknown>[]> {
  const nodes: Node[] = [];
  if (typeof groups.project === "string") nodes.push({ kind: "project", id: groups.project });
  if (typeof groups.area === "string") nodes.push({ kind: "area", id: groups.area });
  nodes.push({ kind: "space", id: space.id });
  return Promise.all(nodes.map((node) => levelOf(reader, space, node)));
}

/** What a read of a project on a tree says of where it stands, in the read's own snapshot. */
const PLACED = {
  /** The nearest archived level at or above `$id`: depth 0 is `$id` itself. */
  archived:
    "WITH RECURSIVE up(id, depth) AS (SELECT $id, 0 UNION ALL SELECT n.parent_id, depth + 1 " +
    "FROM main.nodes n JOIN up ON n.id = up.id WHERE n.parent_id IS NOT NULL) SELECT n.id, " +
    "up.depth FROM up JOIN main.nodes n ON n.id = up.id WHERE n.archived_at IS NOT NULL " +
    "ORDER BY up.depth LIMIT 1",
  /** The open tasks at any depth below `$id`, as search's `in:` finds them. */
  open:
    "WITH RECURSIVE down(id) AS (SELECT id FROM main.nodes WHERE parent_id = $id UNION ALL " +
    "SELECT n.id FROM main.nodes n JOIN down ON n.parent_id = down.id) SELECT count(*) AS n " +
    "FROM down JOIN main.nodes n ON n.id = down.id JOIN main.tasks t ON t.id = n.id " +
    "WHERE n.kind = 'task' AND n.deleted_at IS NULL AND t.lifecycle = 'active'",
} as const;

/** `read` of a node: its texts, the levels above it, and its pages and its tasks' pages. */
export async function nodeView(
  reader: WorkerConnection,
  node: Node,
  cursor: string | undefined,
): Promise<Record<string, unknown>> {
  const [spaceRow] = await reader.transaction("deferred", [{ sql: SQL.space, mode: "get" }]);
  const space = spaceFacts(spaceRow);
  const id = node.kind === "space" ? space.id : node.id;
  // `l25`: every list from its 25th row on; `lp25`: the pages alone (NODE_LISTS).
  const named = /^l([a-z])?([0-9]{1,7})$/u.exec(cursor ?? "");
  const only = named?.[1] === undefined ? undefined : NODE_LISTS[named[1]];
  const offset = named === null ? 0 : Number(named[2]);
  const own =
    node.kind === "space"
      ? { sql: SQL.space, mode: "get" as const }
      : {
          sql: node.kind === "area" ? SQL.area : SQL.project,
          mode: "get" as const,
          params: { id },
        };
  // Its notes, on a tree space, in the same snapshot as the as_of the answer gives.
  const ask = { which: "all", limit: LIST, offset } as const;
  const noted = reader.backend === "tree" ? notesQueries("$owner", { owner: id }, ask) : [];
  const knownAsk = { limit: LIST, offset, whole: true } as const;
  const known = reader.backend === "tree" ? knownQueries(id, knownAsk) : [];
  // The first answer gives the person's notes to agents on it apart, whatever their age; a later
  // page of the lists gives rows only.
  const first = offset === 0 && only === undefined;
  const instructed = { which: "instructions", limit: NODE_INSTRUCTIONS } as const;
  const asked =
    reader.backend === "tree" && first ? notesQueries("$owner", { owner: id }, instructed) : [];
  const placed =
    reader.backend === "tree" && node.kind !== "space"
      ? [
          { sql: PLACED.archived, mode: "get" as const, params: { id } },
          { sql: PLACED.open, mode: "get" as const, params: { id } },
        ]
      : [];
  const [now, row, texts, who, pages, count, taskPages, taskCount, ...rest] =
    await reader.transaction("deferred", [
      { sql: SQL.space, mode: "get" },
      own,
      { sql: SQL.texts, mode: "get", params: { id } },
      { sql: SQL.textsWho, mode: "get", params: { id } },
      { sql: SQL.ownPages, mode: "all", params: { id, limit: LIST, offset } },
      { sql: SQL.ownCount, mode: "get", params: { id } },
      { sql: SQL.taskPages, mode: "all", params: { id, limit: LIST, offset } },
      { sql: SQL.taskCount, mode: "get", params: { id } },
      ...noted,
      ...known,
      ...placed,
      ...asked,
    ]);
  // Each group of queries takes its own answers, in the order they were asked: a group that was not
  // asked takes none.
  const take = (group: readonly unknown[]) => rest.splice(0, group.length);
  const [noteRows, noteCount] = take(noted);
  const knownAnswers = take(known);
  const [archivedAt, open] = take(placed) as (Row | null | undefined)[];
  const [askedRows, askedCount] = take(asked);
  const r = (row as Row | null) ?? undefined;
  if (r === undefined || (node.kind !== "space" && r["deleted_at"] !== null)) {
    throw notFound("target", "project or area");
  }
  const t = (texts as Row | null) ?? undefined;
  const notes = noted.length === 0 ? { notes: [], total: 0 } : notesFrom(noteRows, noteCount, ask);
  const held =
    known.length === 0
      ? { sources: [], sourceTotal: 0, links: [], linkTotal: 0 }
      : knownFrom(space.refPrefix, knownAnswers, knownAsk);
  const instructions =
    asked.length === 0 ? undefined : notesFrom(askedRows, askedCount, instructed);
  const unshown = (instructions?.total ?? 0) - (instructions?.notes.length ?? 0);
  const above =
    node.kind === "space" || !first
      ? []
      : reader.backend === "tree"
        ? await treeLevelsAbove(reader, space, id)
        : await levelsAbove(reader, space, {
            area: node.kind === "project" ? (r["area_id"] as string | null) : null,
          });
  const forAgents = text(t?.["for_agents"]);
  // A later page of the lists holds their rows only: the description has a cursor of its own.
  const description = offset === 0 ? paged(text(t?.["description"]), undefined) : { text: "" };
  const ownTotal = Number((count as Row | null)?.["n"] ?? 0);
  const taskTotal = Number((taskCount as Row | null)?.["n"] ?? 0);
  const listed = (pages as Row[]).length;
  const tasksListed = (taskPages as Row[]).length;
  const notesListed = notes.notes.length;
  const further =
    offset + Math.max(listed, tasksListed, notesListed, held.sources.length, held.links.length);
  const more =
    further < Math.max(ownTotal, taskTotal, notes.total, held.sourceTotal, held.linkTotal);
  const notesLeft = notes.total - offset - notesListed;
  const sourcesLeft = held.sourceTotal - offset - held.sources.length;
  const linksLeft = held.linkTotal - offset - held.links.length;
  const view: Record<string, unknown> = {
    view: "node",
    as_of: spaceFacts(now).asOf,
    kind: node.kind,
    id,
    title: node.kind === "space" ? space.name : text(r["title"]),
    brief: node.kind === "space" ? text(t?.["brief"]) : text(r["brief"]),
    ...(forAgents === "" || !first
      ? {}
      : { for_agents: { text: forAgents, at: iso(t?.["instructed_at"]) } }),
    ...(instructions === undefined || instructions.notes.length === 0
      ? {}
      : { instructions: instructions.notes }),
    ...(unshown > 0 ? { instructions_more: unshown } : {}),
    ...(archivedAt === null || archivedAt === undefined
      ? {}
      : archivedAt["depth"] === 0
        ? { archived: true }
        : { archived_in: text(archivedAt["id"]) }),
    ...(placed.length === 0 ? {} : { open_tasks: Number(open?.["n"] ?? 0) }),
    description: description.text,
    ...(description.slice ? { slice: description.slice } : {}),
    ...(who === null || who === undefined ? {} : { last: lastOf(who as Row) }),
    ...(t === undefined ? {} : { version: Number(t["version"]) }),
    above,
    pages: (pages as Row[]).map((p) => pageRow(space.refPrefix, p)),
    task_pages: (taskPages as Row[]).map((p) => ({
      ...pageRow(space.refPrefix, p),
      task: formatTaskRef(space.refPrefix, Number(p["task_ref"])),
    })),
    ...(notesListed === 0 ? {} : { notes: notes.notes }),
    ...(held.sources.length === 0 ? {} : { sources: held.sources }),
    ...(held.links.length === 0 ? {} : { links: held.links }),
    more: {
      pages: Math.max(0, ownTotal - offset - listed),
      task_pages: Math.max(0, taskTotal - offset - tasksListed),
      ...(notesLeft > 0 ? { notes: notesLeft } : {}),
      ...(sourcesLeft > 0 ? { sources: sourcesLeft } : {}),
      ...(linksLeft > 0 ? { links: linksLeft } : {}),
    },
    ...(offset === 0 ? {} : { offset }),
    ...(more ? { cursor: `l${String(further)}` } : {}),
  };
  return only === undefined ? view : onlyList(view, only, offset);
}

/** A page of one list of a node: its rows alone, and the cursor that reads that list on. */
function onlyList(
  view: Record<string, unknown>,
  only: NodeList,
  offset: number,
): Record<string, unknown> {
  const more = view["more"] as Record<string, number>;
  const rows = (view[only] ?? []) as unknown[];
  const left = more[only] ?? 0;
  const letter = Object.entries(NODE_LISTS).find(([, list]) => list === only)?.[0] ?? "";
  // The other lists, and the cursor of every list at once, leave the answer.
  const rest = Object.fromEntries(
    Object.entries(view).filter(([key]) => !["notes", "sources", "links", "cursor"].includes(key)),
  );
  const kept = { notes: true, sources: true, links: true };
  return {
    ...rest,
    ...(only in kept && rows.length > 0 ? { [only]: rows } : {}),
    pages: only === "pages" ? rows : [],
    task_pages: only === "task_pages" ? rows : [],
    more: {
      pages: only === "pages" ? left : 0,
      task_pages: only === "task_pages" ? left : 0,
      ...(only in kept && left > 0 ? { [only]: left } : {}),
    },
    only,
    ...(left > 0 ? { cursor: `l${letter}${String(offset + rows.length)}` } : {}),
  };
}

/**
 * A cursor that reads one text of a node on from a character: its description (`b4000`), or one
 * of its notes or log entries (`n2@1500`).
 */
export const PART_CURSOR = /^(?:b([0-9]{1,6})|([nl])([1-9][0-9]{0,5})@([0-9]{1,6}))$/u;

/**
 * `read` of a node with a text's cursor: that text from the cursor's character on, a part at a
 * time, and the cursor for its next part only, so a text longer than one answer is read whole and
 * never leads back to the node's lists. A text shorter than the cursor changed since: the answer
 * says so, and its start reads it again.
 */
export async function nodePartView(
  reader: WorkerConnection,
  node: Node,
  cursor: string,
): Promise<Record<string, unknown>> {
  const [, inDescription, letter = "", ordinal = "0", inNote = "0"] =
    PART_CURSOR.exec(cursor) ?? [];
  const [spaceRow] = await reader.transaction("deferred", [{ sql: SQL.space, mode: "get" }]);
  const space = spaceFacts(spaceRow);
  const id = node.kind === "space" ? space.id : node.id;
  const own =
    node.kind === "space"
      ? { sql: SQL.space, mode: "get" as const }
      : {
          sql: node.kind === "area" ? SQL.area : SQL.project,
          mode: "get" as const,
          params: { id },
        };
  const [now, row, found] = await reader.transaction("deferred", [
    { sql: SQL.space, mode: "get" },
    own,
    inDescription === undefined
      ? reader.backend === "tree"
        ? oneNoteQuery("$owner", { owner: id }, Number(ordinal))
        : { sql: SQL.space, mode: "get" }
      : { sql: SQL.texts, mode: "get", params: { id } },
  ]);
  const r = (row as Row | null) ?? undefined;
  if (r === undefined || (node.kind !== "space" && r["deleted_at"] !== null)) {
    throw notFound("target", "project or area");
  }
  const note = inDescription === undefined ? oneNoteFrom(found) : undefined;
  if (
    inDescription === undefined &&
    (note === undefined || !String(note["ref"]).startsWith(letter))
  ) {
    throw notFound("cursor", "note there");
  }
  const whole =
    note === undefined ? text((found as Row | null)?.["description"]) : String(note["text"]);
  const chars = Array.from(whole);
  const at = Number(inDescription ?? inNote);
  const from = Math.min(at, chars.length);
  const to = Math.min(chars.length, from + TEXT_CHARS);
  const next = note === undefined ? `b${String(to)}` : `${String(note["ref"])}@${String(to)}`;
  return {
    view: "part",
    as_of: spaceFacts(now).asOf,
    kind: node.kind,
    id,
    ...(note === undefined
      ? {}
      : { note: Object.fromEntries(Object.entries(note).filter(([k]) => k !== "text")) }),
    text: chars.slice(from, to).join(""),
    slice: { from, to, of: chars.length },
    ...(at > 0 && at >= chars.length ? { changed: true } : {}),
    ...(to < chars.length ? { cursor: next } : {}),
  };
}

/** `page.history`: the versions of a page's body or a node's description, or one version's words. */
export async function readHistory(
  reader: WorkerConnection,
  target: { entity: "pages" | "node_texts"; id: string },
  input: { seq?: number | undefined; cursor?: string | undefined; limit: number },
): Promise<Record<string, unknown>> {
  const field = target.entity === "pages" ? "body" : "description";
  const params = { entity: target.entity, id: target.id, field, path: `$.${field}` };
  const [spaceRow, rows] = await reader.transaction("deferred", [
    { sql: SQL.space, mode: "get" },
    input.seq !== undefined
      ? { sql: SQL.version, mode: "get", params: { ...params, seq: input.seq } }
      : {
          sql: SQL.versions,
          mode: "all",
          params: {
            ...params,
            before: input.cursor === undefined ? Number.MAX_SAFE_INTEGER : Number(input.cursor),
            limit: input.limit + 1,
          },
        },
  ]);
  const space = spaceFacts(spaceRow);
  const version = (row: Row, chars: number) => {
    const from = row["restored_from"];
    return {
      seq: Number(row["seq"]),
      ...lastOf(row),
      ...(typeof from === "number" ? { restored_from: from } : {}),
      chars,
    };
  };
  if (input.seq !== undefined) {
    const row = (rows as Row | null) ?? undefined;
    if (row === undefined) throw notFound("seq", "version made by that change");
    const words = text(row["text"]);
    return {
      view: "version",
      as_of: space.asOf,
      version: version(row, Array.from(words).length),
      text: words,
    };
  }
  const list = rows as Row[];
  const shown = list.slice(0, input.limit);
  const last = shown.at(-1);
  return {
    view: "versions",
    as_of: space.asOf,
    versions: shown.map((row) => version(row, Number(row["chars"] ?? 0))),
    ...(list.length > input.limit && last !== undefined ? { cursor: String(last["seq"]) } : {}),
  };
}

/**
 * The feed's and the Trash's page row: everything but the body, with what holds it, and who made
 * the change `seq` names (an SQL expression).
 */
const compactSql = (seq: string, extra = ""): string =>
  "SELECT p.id, p.ref, p.title, p.brief, p.owner_kind, p.owner_id, p.version, p.deleted_at AS own_deleted, " +
  `${PAGE_SHOWN} AS shown, t.ref AS task_ref, t.title AS task_title, t.lifecycle AS task_lifecycle, ` +
  "coalesce(t.deleted_at, r.deleted_at, ar.deleted_at) AS owner_deleted, " +
  `CASE p.owner_kind WHEN 'task' THEN ${PARENT_OF_TASK} WHEN 'space' THEN ` +
  "(SELECT space_id FROM space WHERE one = 1) ELSE p.owner_id END AS under, " +
  "coalesce(t.title, r.title, ar.title) AS owner_title, " +
  `${WHO}${extra} FROM pages p LEFT JOIN tasks t ON p.owner_kind = 'task' AND t.id = p.owner_id ` +
  "LEFT JOIN projects r ON p.owner_kind = 'project' AND r.id = p.owner_id " +
  "LEFT JOIN areas ar ON p.owner_kind = 'area' AND ar.id = p.owner_id " +
  BY_SEQ(seq);
export const COMPACT_PAGE = compactSql("p.version");

/** A compact page row (contracts' CompactPage) from a COMPACT_PAGE row. */
export function compactPage(prefix: string, row: Row): Record<string, unknown> {
  const deleted = row["own_deleted"] ?? row["owner_deleted"];
  const why = row["why"];
  return {
    id: row["id"],
    ref: formatTaskRef(prefix, Number(row["ref"])),
    title: text(row["title"]),
    brief: text(row["brief"]),
    owner_id: row["owner_id"],
    ...(row["owner_kind"] === "task"
      ? {
          task: {
            ref: formatTaskRef(prefix, Number(row["task_ref"])),
            title: text(row["task_title"]),
            lifecycle: text(row["task_lifecycle"]),
          },
        }
      : {}),
    under: row["under"],
    version: Number(row["version"]),
    by: lastOf(row).by,
    at: Number(row["at"]),
    ...(typeof why === "string" && why !== "" ? { why } : {}),
    ...(typeof deleted === "number" ? { deleted_at: deleted } : {}),
  };
}

/** Every page the snapshot carries: those shown, without their bodies. */
export const LIVE_PAGES = `${COMPACT_PAGE} WHERE p.deleted_at IS NULL AND ${PAGE_SHOWN} ORDER BY p.ref`;

/** The pages a batch's commits touched, or whose holder they touched, as they stand. */
export const TOUCHED_PAGES =
  `${COMPACT_PAGE} WHERE p.id IN (SELECT value FROM json_each($pages)) ` +
  "OR p.owner_id IN (SELECT value FROM json_each($owners)) ORDER BY p.ref";

/** `page.trashed`: the pages someone moved to the Trash, newest first, each with its change. */
export async function readPageTrash(
  reader: WorkerConnection,
  input: { q?: string | undefined; limit: number; cursor?: string | undefined },
): Promise<Record<string, unknown>> {
  const [seq, ref] = (input.cursor ?? "").split(".").map(Number);
  const words = input.q?.trim().toLowerCase() ?? "";
  const [spaceRow, rows] = await reader.transaction("deferred", [
    { sql: SQL.space, mode: "get" },
    {
      sql:
        `${compactSql("json_extract(p.fp, '$.deleted')", ", k.id AS commit_id, k.seq AS commit_seq")} ` +
        "WHERE p.deleted_at IS NOT NULL AND " +
        `${PAGE_SHOWN} AND ($q = '' OR lower(p.title) LIKE '%' || $q || '%' OR $ref = p.ref) ` +
        "AND ($seq IS NULL OR k.seq < $seq OR (k.seq = $seq AND p.ref < $cref)) " +
        "ORDER BY k.seq DESC, p.ref DESC LIMIT $limit",
      mode: "all",
      params: {
        q: words,
        ref: Number(/-([0-9]+)$/u.exec(words)?.[1] ?? 0),
        seq: Number.isFinite(seq) && input.cursor !== undefined ? (seq ?? null) : null,
        cref: ref ?? 0,
        limit: input.limit + 1,
      },
    },
  ]);
  const space = spaceFacts(spaceRow);
  const list = rows as Row[];
  const shown = list.slice(0, input.limit);
  const last = shown.at(-1);
  return {
    rows: shown.map((row) => ({
      ...compactPage(space.refPrefix, row),
      on: row["owner_kind"] === "space" ? space.name : text(row["owner_title"]),
      removed: {
        id: row["commit_id"],
        at: iso(row["at"]),
        by: lastOf(row).by,
        ...(typeof row["why"] === "string" && row["why"] !== "" ? { reason: row["why"] } : {}),
        count: 1,
      },
    })),
    ...(list.length > input.limit && last !== undefined
      ? { cursor: `${String(last["commit_seq"])}.${String(last["ref"])}` }
      : {}),
  };
}

/** A task by its reference or ID, with its project and area; undefined for none. */
export async function taskGroups(
  reader: WorkerConnection,
  given: string,
): Promise<{ id: string; project: string | null; area: string | null } | undefined> {
  const ref = /^[A-Z]{1,6}-([1-9][0-9]{0,9})$/u.exec(given)?.[1];
  const [row] = await reader.transaction("deferred", [
    {
      sql: "SELECT id, project_id, area_id FROM tasks WHERE (id = $id OR ref = $ref) AND deleted_at IS NULL",
      mode: "get",
      params: { id: given, ref: ref === undefined ? 0 : Number(ref) },
    },
  ]);
  const found = (row as Row | null) ?? undefined;
  if (found === undefined) return undefined;
  return {
    id: text(found["id"]),
    project: typeof found["project_id"] === "string" ? found["project_id"] : null,
    area: typeof found["area_id"] === "string" ? found["area_id"] : null,
  };
}

/** What holds a page now: its kind, its name, and how a read names it. */
export async function holderNow(
  reader: WorkerConnection,
  owner: { kind: string; id: string },
): Promise<{ kind: string; title: string; read: string }> {
  const [spaceRow] = await reader.transaction("deferred", [{ sql: SQL.space, mode: "get" }]);
  const space = spaceFacts(spaceRow);
  return ownerOf(reader, space, { owner_kind: owner.kind, owner_id: owner.id });
}

/** A node as the writer's operations name it. */
export function textNode(
  node: Node,
): { kind: "space" } | { kind: "area"; area: string } | { kind: "project"; project: string } {
  if (node.kind === "space") return { kind: "space" };
  return node.kind === "area"
    ? { kind: "area", area: node.id }
    : { kind: "project", project: node.id };
}

/** A space at a revision before pages: it has no library until its migration runs. */
export const noLibrary = (): AppError =>
  new AppError({
    code: "not_found",
    message: "This space has no library yet: it opens at an older version.",
    hint: "Ask the user to open the space for writing, so it upgrades.",
  });

export const noPage = (field: string): AppError => notFound(field, "page");

/**
 * The library's documents with where they stand: pages, and the lessons of tasks finished before
 * pages existed. A page on a task stands in that task's project and area.
 */
const LIBRARY_ROWS =
  "SELECT 'page' AS kind, p.id AS entity_id, p.id AS id, p.ref AS ref, " +
  "p.owner_kind AS owner_kind, p.owner_id AS owner_id, " +
  "CASE p.owner_kind WHEN 'project' THEN p.owner_id WHEN 'task' THEN tk.project_id END " +
  "AS project_id, CASE p.owner_kind WHEN 'area' THEN p.owner_id WHEN 'project' THEN pr.area_id " +
  "WHEN 'task' THEN coalesce(tk.area_id, tp.area_id) END AS area_id, " +
  "p.version AS seq, 'all' AS audience, NULL AS source_kind, NULL AS source_key FROM pages p " +
  "LEFT JOIN tasks tk ON p.owner_kind = 'task' AND tk.id = p.owner_id " +
  "LEFT JOIN projects tp ON tp.id = tk.project_id " +
  "LEFT JOIN projects pr ON p.owner_kind = 'project' AND pr.id = p.owner_id " +
  `WHERE p.deleted_at IS NULL AND ${PAGE_SHOWN} ` +
  "UNION ALL SELECT 'learning', l.id, t.id, t.ref, 'task', t.id, t.project_id, " +
  "coalesce(t.area_id, lp.area_id), l.created_seq, coalesce(ld.audience, 'all'), NULL, NULL " +
  "FROM learnings l JOIN tasks t ON t.id = l.task_id " +
  "LEFT JOIN projects lp ON lp.id = t.project_id " +
  "LEFT JOIN search_docs ld ON ld.entity_id = l.id " +
  "WHERE l.deleted_at IS NULL AND t.deleted_at IS NULL";
/**
 * A tree space's sources as the library's rows, with what holds each as a page's holder stands:
 * shown only while that holder is out of the Trash. The index holds no source, so a source is found
 * by its title, its reference or its key.
 */
const SOURCE_ROWS =
  "SELECT 'source' AS kind, s.id AS entity_id, s.id AS id, s.ref AS ref, s.title AS title, " +
  `s.url AS url, s.owner_id AS owner_id, ${SOURCE_HOLDER}, ` +
  "CASE WHEN h.kind = 'project' AND a.kind <> 'space' THEN h.id WHEN h.kind = 'task' " +
  "THEN tk.project_id END AS project_id, CASE WHEN h.kind = 'project' AND a.kind = 'space' " +
  "THEN h.id WHEN h.kind = 'project' THEN pr.area_id WHEN h.kind = 'task' " +
  "THEN coalesce(tk.area_id, tp.area_id) END AS area_id, s.created_seq AS seq, " +
  "'all' AS audience, s.kind AS source_kind, s.source_key AS source_key " +
  "FROM main.sources s JOIN main.nodes h ON h.id = s.owner_id " +
  "LEFT JOIN main.nodes a ON a.id = h.parent_id LEFT JOIN tasks tk ON tk.id = h.id " +
  "LEFT JOIN projects tp ON tp.id = tk.project_id LEFT JOIN projects pr ON pr.id = h.id " +
  "WHERE s.deleted_at IS NULL AND h.deleted_at IS NULL";
/** A document on the bound task's trail: its own, its project's, its area's or the space's. */
const ON_TRAIL =
  "($task IS NOT NULL AND ((lib.kind = 'page' AND (lib.owner_kind = 'space' " +
  "OR lib.owner_id IN ($task, $project, $area))) " +
  "OR (lib.kind = 'learning' AND lib.project_id = $project)))";
const BOUND =
  "SELECT t.project_id AS project, coalesce(t.area_id, p.area_id) AS area FROM tasks t " +
  "LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = $task";
const GROUP_ROWS = {
  areas: "SELECT id, slug, title FROM areas WHERE deleted_at IS NULL",
  projects: "SELECT id, slug, title FROM projects WHERE deleted_at IS NULL",
} as const;
const LIBRARY_PAGE = `SELECT p.*, ${WHO} FROM pages p ${BY_SEQ("p.version")} WHERE p.id = $id`;
const LIBRARY_LEARNING =
  "SELECT l.id, l.body, l.created_at, t.ref, t.title, a.title AS area_title, r.title AS project_title " +
  "FROM learnings l JOIN tasks t ON t.id = l.task_id LEFT JOIN areas a ON a.id = t.area_id " +
  "LEFT JOIN projects r ON r.id = t.project_id WHERE l.id = $id";

interface GroupRow {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
}

/** A tree space's projects, which its `project:` and `area:` name as every tool does. */
interface LibraryTree {
  readonly projects: readonly TreeProject[];
  readonly space: string;
}

/**
 * A query's filters as conditions on the library's rows (`lib`), each applied before the limit. On
 * a tree, `project:` and `area:` take the documents on the project named and on everything under it.
 */
function libraryFilters(
  query: Query,
  refPrefix: string,
  groups: { readonly areas: readonly GroupRow[]; readonly projects: readonly GroupRow[] },
  params: Record<string, string | number | null>,
  tree: LibraryTree | undefined,
  /** A tree space keeps sources in its library: `source:` names them. */
  sources: boolean,
): string[] {
  let n = 0;
  const bind = (value: string | number): string => {
    const name = `f${String(n)}`;
    n += 1;
    params[name] = value;
    return `$${name}`;
  };
  const named = (term: FilterTerm, rows: readonly GroupRow[], what: string): string => {
    const want = term.value.trim().toLowerCase();
    const ids = rows
      .filter((r) => r.slug.toLowerCase() === want || r.title.toLowerCase() === want)
      .map((r) => bind(r.id));
    if (ids.length === 0) throw queryProblem(`Unknown ${what}`);
    return `(${ids.join(", ")})`;
  };
  const condition = (term: FilterTerm): string => {
    switch (term.key) {
      case "id": {
        const ref = /^([A-Za-z]{1,6})-([1-9][0-9]{0,9})$/u.exec(term.value);
        if (ref === null) return `lib.id = ${bind(term.value)}`;
        // Another space's prefix names nothing here.
        return ref[1]?.toUpperCase() === refPrefix ? `lib.ref = ${bind(Number(ref[2]))}` : "0";
      }
      case "project":
      case "area":
        if (tree !== undefined) {
          const id = lookupProject(tree.projects, tree.space, term.value, "q").id;
          return (
            "lib.owner_id IN (WITH RECURSIVE down(id) AS (SELECT " +
            `${bind(id)} UNION ALL SELECT n.id FROM main.nodes n JOIN down ON n.parent_id = down.id) ` +
            "SELECT id FROM down)"
          );
        }
        return term.key === "project"
          ? `lib.project_id IN ${named(term, groups.projects, "project")}`
          : `lib.area_id IN ${named(term, groups.areas, "area")}`;
      // As tasks' source: takes it, a kind or a whole key; here it names the sources themselves.
      case "source": {
        if (!sources) break;
        const value = term.value.toLowerCase();
        if ((SOURCE_KINDS as readonly string[]).includes(value)) {
          return `lib.source_kind = ${bind(value)}`;
        }
        const key = term.value.includes(":") ? normaliseSourceKey(term.value) : undefined;
        if (key === undefined) {
          throw queryProblem(
            "A source: value is a kind such as ticket, or a full key such as jira:LUM-212",
          );
        }
        return `lib.source_key = ${bind(key)}`;
      }
    }
    throw queryProblem(
      `A search in scope library takes words, id:, ${sources ? "source:, " : ""}project: and area:`,
      "Leave the other filters out, or search another scope.",
    );
  };
  return query.groups
    .filter((group) => group[0]?.type === "filter")
    .map((group) => {
      const parts = (group as FilterTerm[]).map((term) => {
        const held = `coalesce((${condition(term)}), 0)`;
        return term.negated ? `NOT ${held}` : held;
      });
      return parts.length === 1 ? (parts[0] ?? "1") : `(${parts.join(" OR ")})`;
    });
}

/**
 * The sources a library search on a tree lists, by the same filters as its pages, when its title
 * holds every word, or id: or source: names it; a search with neither lists none. They are a list
 * of their own beside the pages, so the pages' limit, order, total and cursor stay theirs: the
 * newest few, and how many match.
 */
function sourceSearch(
  query: Query,
  filters: readonly string[],
  named: Readonly<Record<string, string | number>>,
): { rows: Sql; count: Sql } | undefined {
  const params: Record<string, string | number> = { ...named };
  let n = 0;
  const holds = (term: TextTerm): string => {
    const name = `w${String(n)}`;
    n += 1;
    params[name] = term.text.toLowerCase();
    return `instr(lower(lib.title), $${name}) > 0`;
  };
  const words = query.groups.filter((group) => group[0]?.type === "text");
  const wanted = words.filter((group) => group.every((t) => t.type === "text" && !t.negated));
  const left = words
    .flat()
    .filter((t): t is TextTerm => t.type === "text" && t.negated)
    .map((t) => `NOT ${holds(t)}`);
  const each = wanted.map((group) => `(${(group as TextTerm[]).map(holds).join(" OR ")})`);
  const naming = query.groups.some((group) =>
    group.some((t) => t.type === "filter" && (t.key === "id" || t.key === "source")),
  );
  if (each.length === 0 && !naming) return undefined;
  const where = [...each, ...left, ...filters].join(" AND ") || "1";
  return {
    rows: {
      sql: `SELECT lib.* FROM (${SOURCE_ROWS}) lib WHERE ${where} ORDER BY lib.seq DESC LIMIT $limit`,
      mode: "all",
      params: { ...params, limit: SEARCH_SOURCES },
    },
    count: {
      sql: `SELECT count(*) AS n FROM (${SOURCE_ROWS}) lib WHERE ${where}`,
      mode: "get",
      params,
    },
  };
}

/**
 * `search` in scope `library`: pages and lessons together, those on the bound task's trail first,
 * then the best match, or with no words the changed last; one page of rows. Those that hold every
 * word, when any does; else those that hold some, more of them first. Every filter applies
 * before the limit. A page shows what holds it by name; a lesson its task.
 */
export async function searchLibrary(
  reader: WorkerConnection,
  input: {
    query: Query;
    limit: number;
    agent: boolean;
    parsed: string;
    task?: string | undefined;
    tree?: LibraryTree | undefined;
  },
): Promise<Record<string, unknown>> {
  const [spaceRow, areas, projects, bound] = await reader.transaction("deferred", [
    { sql: SQL.space, mode: "get" },
    { sql: GROUP_ROWS.areas, mode: "all" },
    { sql: GROUP_ROWS.projects, mode: "all" },
    { sql: BOUND, mode: "get", params: { task: input.task ?? null } },
  ]);
  const space = spaceFacts(spaceRow);
  const near = (bound as Row | null) ?? undefined;
  const params: Record<string, string | number | null> = {
    agent: input.agent ? 1 : 0,
    limit: input.limit,
    task: near === undefined ? null : (input.task ?? null),
    project: typeof near?.["project"] === "string" ? near["project"] : null,
    area: typeof near?.["area"] === "string" ? near["area"] : null,
  };
  const groups = {
    areas: areas as unknown as GroupRow[],
    projects: projects as unknown as GroupRow[],
  };
  const tree = reader.backend === "tree";
  const named: Record<string, string | number> = {};
  const filters = libraryFilters(input.query, space.refPrefix, groups, named, input.tree, tree);
  Object.assign(params, named);
  const sources = tree ? sourceSearch(input.query, filters, named) : undefined;
  // An agent names what it looks for in many words, some of them new: when no page holds every
  // word, any word finds one.
  const match = anyWordsMatch(input.query);
  const every = wordsMatch(input.query);
  const without = negativeMatch(input.query);
  if (match !== null) params["match"] = match;
  if (every !== null && every !== match) params["every"] = every;
  const holdsEvery =
    params["every"] === undefined
      ? "1"
      : "search_fts.rowid IN (SELECT rowid FROM search_fts WHERE search_fts MATCH $every)";
  if (without !== null) params["without"] = without;
  const where = [
    "($agent = 0 OR lib.audience = 'all')",
    ...(match === null ? [] : ["search_fts MATCH $match"]),
    ...(without === null
      ? []
      : [
          "lib.entity_id NOT IN (SELECT nd.entity_id FROM search_fts JOIN search_docs nd " +
            "ON nd.doc = search_fts.rowid WHERE search_fts MATCH $without)",
        ]),
    ...filters,
  ].join(" AND ");
  const sql =
    match === null
      ? `SELECT lib.kind, lib.entity_id, NULL AS snippet, 1 AS every FROM (${LIBRARY_ROWS}) lib ` +
        `WHERE ${where} ORDER BY ${ON_TRAIL} DESC, lib.seq DESC LIMIT $limit`
      : "SELECT lib.kind, lib.entity_id, snippet(search_fts, 1, '', '', '...', 12) AS snippet, " +
        `${holdsEvery} AS every FROM (${LIBRARY_ROWS}) lib ` +
        "JOIN search_docs d ON d.entity_id = lib.entity_id " +
        `JOIN search_fts ON search_fts.rowid = d.doc WHERE ${where} ` +
        `ORDER BY every DESC, ${ON_TRAIL} DESC, bm25(search_fts, 10.0, 3.0, 2.0) LIMIT $limit`;
  // How many match beyond the limit: those that hold every word, and those that hold any.
  const count =
    match === null
      ? `SELECT count(*) AS n, count(*) AS every FROM (${LIBRARY_ROWS}) lib WHERE ${where}`
      : "SELECT count(DISTINCT lib.entity_id) AS n, " +
        `count(DISTINCT CASE WHEN ${holdsEvery} THEN lib.entity_id END) AS every ` +
        `FROM (${LIBRARY_ROWS}) lib JOIN search_docs d ON d.entity_id = lib.entity_id ` +
        `JOIN search_fts ON search_fts.rowid = d.doc WHERE ${where}`;
  const counted = Object.fromEntries(
    Object.entries(params).filter(([key]) => !["limit", "task", "project", "area"].includes(key)),
  );
  const [found, matched, sourcesFound, sourcesCounted] = await reader.transaction("deferred", [
    { sql, mode: "all", params },
    { sql: count, mode: "get", params: counted },
    ...(sources === undefined ? [] : [sources.rows, sources.count]),
  ]);
  const matches = (matched ?? {}) as Row;
  const holding = Number(matches["every"] ?? 0);
  const total = holding > 0 ? holding : Number(matches["n"] ?? 0);
  // Beside a row that holds every word, one that holds only some is noise: it may share no more
  // than "and".
  const whole = (found as Row[]).some((hit) => hit["every"] === 1);
  const hits = whole ? (found as Row[]).filter((hit) => hit["every"] === 1) : (found as Row[]);
  const sourceHits = (sourcesFound ?? []) as Row[];
  const sourcesMore = Number((sourcesCounted as Row | undefined)?.["n"] ?? 0) - sourceHits.length;
  const reads = await reader.transaction(
    "deferred",
    hits.map((hit) => ({
      sql: hit["kind"] === "page" ? LIBRARY_PAGE : LIBRARY_LEARNING,
      mode: "get" as const,
      params: { id: text(hit["entity_id"]) },
    })),
  );
  const sourceRows = sourceHits.map((hit) => ({
    ref: formatTaskRef(space.refPrefix, Number(hit["ref"])),
    kind: text(hit["source_kind"]),
    title: text(hit["title"]),
    ...sourceFacts(hit),
    on: sourceOwner(space, hit).title,
    owner_id: text(hit["owner_id"]),
  }));
  const rows: Record<string, unknown>[] = [];
  for (const [i, hit] of hits.entries()) {
    const row = (reads[i] as Row | null) ?? undefined;
    if (row === undefined) continue;
    const snippet = text(hit["snippet"]);
    if (hit["kind"] === "page") {
      const owner = await ownerOf(reader, space, row);
      rows.push({
        kind: "page",
        ...pageRow(space.refPrefix, row),
        on: owner.title,
        ...(snippet === "" ? {} : { snippet: snippet.slice(0, 100) }),
      });
      continue;
    }
    rows.push({
      kind: "learning",
      id: row["id"],
      task: formatTaskRef(space.refPrefix, Number(row["ref"])),
      title: text(row["title"]).slice(0, 90),
      date: iso(row["created_at"]).slice(0, 10),
      ...(typeof row["area_title"] === "string" ? { area: row["area_title"] } : {}),
      ...(typeof row["project_title"] === "string" ? { project: row["project_title"] } : {}),
      text: text(row["body"]).slice(0, 200),
    });
  }
  return {
    as_of: space.asOf,
    scope: "library",
    parsed: input.parsed,
    total: total > SEARCH_IDS ? "10000+" : total,
    first: rows.length === 0 ? 0 : 1,
    rows,
    ...(sourceRows.length === 0 ? {} : { sources: sourceRows }),
    ...(sourcesMore > 0 ? { sources_more: sourcesMore } : {}),
    // A decision may stand only in a finished task's log or outcome, which scope all searches.
    ...(whole ? {} : { ...(rows.length === 0 ? {} : { some_words: true }), try_scope: "all" }),
  };
}

/**
 * The trail above a task, for get_task's digest: its project, its area and the space, nearest
 * first, each with its first pages, and the task's own pages. Undefined on a space before pages.
 */
export async function trailOf(
  reader: WorkerConnection,
  space: SpaceFacts,
  task: Row,
): Promise<Trail | undefined> {
  if (!(await hasPageTable(reader))) return undefined;
  const id = text(task["id"]);
  const [pages, count] = await reader.transaction("deferred", [
    { sql: SQL.ownPages, mode: "all", params: { id, limit: LIST, offset: 0 } },
    { sql: SQL.ownCount, mode: "get", params: { id } },
  ]);
  const trail = await levelsAbove(reader, space, {
    project: typeof task["project_id"] === "string" ? task["project_id"] : null,
    area: typeof task["area_id"] === "string" ? task["area_id"] : null,
  });
  return {
    trail,
    pages: (pages as Row[]).map((p) => pageRow(space.refPrefix, p)),
    count: Number((count as Row | null)?.["n"] ?? 0),
  };
}

/** A tree space's own tables, as `treeTables` reads them. */
/** The commit that moved node `n` to the Trash, as the writer's restore reads it. */
const TRASHED_BY = (n: string) => `coalesce(json_extract(${n}.fp, '$.deleted'), ${n}.created_seq)`;

const TREE_LEVELS = {
  /** Every node above `$id`, nearest first, up to the space. */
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
  /** The tasks `$id` is a step of, nearest first, each with how many pages it holds. */
  stepOf:
    "WITH RECURSIVE up(id, depth) AS (SELECT parent_id, 1 FROM nodes WHERE id = $id " +
    "UNION ALL SELECT n.parent_id, depth + 1 FROM nodes n JOIN up ON n.id = up.id " +
    "WHERE n.kind = 'task' AND n.parent_id IS NOT NULL) SELECT t.ref, n.title, " +
    "(SELECT count(*) FROM pages p WHERE p.owner_id = n.id AND p.deleted_at IS NULL) AS pages, " +
    `CASE WHEN n.deleted_at IS NULL THEN NULL WHEN ${TRASHED_BY("n")} = (SELECT ` +
    `${TRASHED_BY("s")} FROM nodes s WHERE s.id = $id) THEN 'together' ELSE 'apart' END AS trash ` +
    "FROM up JOIN nodes n ON n.id = up.id JOIN tasks t ON t.id = n.id ORDER BY up.depth " +
    "LIMIT $limit",
  instructedAt:
    "SELECT at FROM commits WHERE seq = coalesce(json_extract($fp, '$.for_agents'), $seq)",
} as const;

/**
 * On a tree, every project above the task or project `id`, nearest first, then the space: each by
 * its own title, with its texts, first pages, newest source and link, and the person's
 * instructions there. A task above a step is not a level. `addresses`: the source's and the link's
 * address too, for the person, whose page opens them; an agent reads the level for them.
 */
export async function treeLevelsAbove(
  served: WorkerConnection,
  space: SpaceFacts,
  id: string,
  addresses = false,
): Promise<Record<string, unknown>[]> {
  const reader = treeTables(served);
  const [levels] = await reader.transaction("deferred", [
    { sql: TREE_LEVELS.above, mode: "all", params: { id } },
  ]);
  const above = (levels as Row[]).filter((l) => l["kind"] !== "task");
  const top = above.filter((l) => l["kind"] === "project").at(-1);
  return Promise.all(
    above.map(async (level) => {
      const levelId = text(level["id"]);
      const known = { limit: TRAIL_KNOWN, whole: false, addresses } as const;
      const [own, total, instructed, ...knownRows] = await reader.transaction("deferred", [
        { sql: TREE_LEVELS.pages, mode: "all", params: { id: levelId, limit: LIST } },
        { sql: TREE_LEVELS.count, mode: "get", params: { id: levelId } },
        {
          sql: TREE_LEVELS.instructedAt,
          mode: "get",
          params: { fp: text(level["fp"]), seq: Number(level["created_seq"]) },
        },
        ...knownQueries(levelId, known),
      ]);
      const held = knownFrom(space.refPrefix, knownRows, known);
      const forAgents = text(level["for_agents"]);
      const atSpace = level["kind"] === "space";
      // The contract still names the project at the top an area.
      const kind = atSpace ? "space" : level === top ? "area" : "project";
      return {
        kind,
        id: atSpace ? space.id : levelId,
        title: atSpace ? space.name : text(level["title"]),
        brief: text(level["brief"]),
        read: atSpace ? "space" : levelId,
        has_description: text(level["description"]) !== "",
        ...(forAgents === ""
          ? {}
          : { for_agents: { text: forAgents, at: iso((instructed as Row | null)?.["at"]) } }),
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
}

/**
 * A level's notes as a trail shows them: the user's instructions whole, then one other, cut: the
 * newest decision, else the newest note. Progress lines are left for an agent that reads the level.
 */
async function levelNotes(served: WorkerConnection, id: string): Promise<Record<string, unknown>> {
  const [instructions, notes] = await Promise.all([
    readNodeNotes(served, id, { which: "instructions", limit: INSTRUCTIONS_SHOWN }),
    readNodeNotes(served, id, {
      which: "lead",
      limit: TRAIL_NOTES.notes,
      chars: TRAIL_NOTES.chars,
    }),
  ]);
  const more = notes.total - notes.notes.length;
  const unshown = instructions.total - instructions.notes.length;
  return {
    ...(instructions.notes.length === 0 ? {} : { instructions: instructions.notes }),
    ...(unshown > 0 ? { instructions_more: unshown } : {}),
    ...(notes.notes.length === 0 ? {} : { notes: notes.notes }),
    ...(more > 0 ? { notes_more: more } : {}),
  };
}

/**
 * The trail above a tree task, for get_task: every level above it, its own pages, and for a step
 * the tasks it is a step of. `addresses`: as `treeLevelsAbove` takes it.
 */
export async function treeTrail(
  served: WorkerConnection,
  space: SpaceFacts,
  task: Row,
  addresses = false,
): Promise<Trail> {
  const id = text(task["id"]);
  const [pages, count, above] = await treeTables(served).transaction("deferred", [
    { sql: TREE_LEVELS.pages, mode: "all", params: { id, limit: LIST } },
    { sql: TREE_LEVELS.count, mode: "get", params: { id } },
    { sql: TREE_LEVELS.stepOf, mode: "all", params: { id, limit: TRAIL_LEVELS } },
  ]);
  const stepOf = (above as Row[]).map((t) => ({
    ref: formatTaskRef(space.refPrefix, Number(t["ref"])),
    title: text(t["title"]),
    pages: Number(t["pages"]),
    ...(typeof t["trash"] === "string" ? { trash: t["trash"] as "together" | "apart" } : {}),
  }));
  return {
    trail: await treeLevelsAbove(served, space, id, addresses),
    pages: (pages as Row[]).map((p) => pageRow(space.refPrefix, p)),
    count: Number((count as Row | null)?.["n"] ?? 0),
    ...(stepOf.length === 0 ? {} : { stepOf }),
  };
}

/** What get_task reads above a task: the levels, its own pages and, for a step, its tasks. */
export interface Trail {
  readonly trail: Record<string, unknown>[];
  readonly pages: unknown[];
  readonly count: number;
  readonly stepOf?: {
    ref: string;
    title: string;
    pages: number;
    trash?: "together" | "apart";
  }[];
}

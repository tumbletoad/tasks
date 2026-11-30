// Search documents (A1 3.12): what each document holds, the index kept current inside every commit,
// and the rebuild.
//
//   task              title | summary, context, outcome | source titles, who, ref, key and link
//                                                          words (linkWords), labels,
//                                                          project and area titles, its reference
//   note, log entry   owning task's title | body | author label
//   learning          owning task's title | body | project title
//   project, area     title | brief, description (from 0.6) | slug
//   page (from 0.6)   title | brief, body | what holds it, by name, and its reference
//
// A document exists for every live row: a tombstoned task has none, and neither have its notes,
// log entries, learnings and pages, nor any deleted row; a page lives while what holds it lives.
// `lifecycle` is the owning task's (null for areas, projects and a page not on a task) and
// `audience` the note's (`all` for everything else).
//
// A database before schema 0.6 has no pages and no texts: its documents are read as that schema
// holds them (`withPages`), so a restore of an older backup by this build, the trial restore before
// a migration included, makes the index its own tables can fill.
//
// One function builds a document from the current state, and both paths use it: the write path
// re-derives the documents a commit touched and writes only those whose content differs (a
// document that did not change keeps its row and its seq), and the rebuild derives every one. So
// the index after any history equals a fresh rebuild, which `[A1.5.search.index]` checks.
//
// Every statement is a constant of this module and every value is bound.
import type { Connection, Row } from "../driver.ts";
import { misuse } from "../errors.ts";
import { formatTaskRef } from "../refs.ts";
import { decodeSpaceRow } from "../rows.ts";
import { hasSearchTables, type SearchDocKind } from "./tables.ts";

/** One document as A1 3.12 defines it, without its `doc` number and `seq`. */
export interface SearchDocument {
  kind: SearchDocKind;
  entityId: string;
  taskId: string | null;
  lifecycle: string | null;
  audience: string;
  title: string;
  body: string;
  extra: string;
}

// ---------------------------------------------------------------------------------------------
// Statements

const TASK_DOC =
  "SELECT t.id, t.ref, t.title, t.summary, t.context, t.outcome, t.lifecycle, " +
  "a.title AS area_title, p.title AS project_title FROM tasks t " +
  "LEFT JOIN areas a ON a.id = t.area_id LEFT JOIN projects p ON p.id = t.project_id " +
  "WHERE t.deleted_at IS NULL";
const TASK_SOURCES =
  "SELECT ts.task_id, s.title, s.who, s.ref, s.source_key, s.url FROM task_sources ts " +
  "JOIN sources s ON s.id = ts.source_id WHERE ts.removed_at IS NULL AND s.deleted_at IS NULL";
const TASK_LABELS =
  "SELECT tl.task_id, l.title FROM task_labels tl JOIN labels l ON l.id = tl.label_id " +
  "WHERE tl.removed_at IS NULL AND l.deleted_at IS NULL";
/** Who wrote entry `e`, as the reads label it (A3 3.10): an import, the user, else the actor. */
const AUTHOR =
  "CASE WHEN EXISTS (SELECT 1 FROM commits k WHERE k.seq = e.created_seq AND k.origin = 'import') " +
  "THEN 'import' WHEN x.kind = 'human' THEN 'user' ELSE x.label END";
const ENTRY_DOC = (table: string, audience: string): string =>
  `SELECT e.id, e.task_id, e.body, ${audience} AS audience, t.title AS task_title, t.lifecycle, ` +
  `${AUTHOR} AS author FROM ${table} e JOIN tasks t ON t.id = e.task_id ` +
  "JOIN actors x ON x.id = e.author_id WHERE e.deleted_at IS NULL AND t.deleted_at IS NULL";
const NOTE_DOC = ENTRY_DOC("notes", "e.audience");
const LOG_DOC = ENTRY_DOC("log_entries", "'all'");
const LEARNING_DOC =
  "SELECT e.id, e.task_id, e.body, t.title AS task_title, t.lifecycle, p.title AS project_title " +
  "FROM learnings e JOIN tasks t ON t.id = e.task_id LEFT JOIN projects p ON p.id = t.project_id " +
  "WHERE e.deleted_at IS NULL AND t.deleted_at IS NULL";
const GROUP_DOC = (table: string): string =>
  `SELECT id, title, brief, slug FROM ${table} WHERE deleted_at IS NULL`;
/** From 0.6, a group's document holds its description too. */
const GROUP_TEXT_DOC = (table: string): string =>
  `SELECT g.id, g.title, g.brief, g.slug, x.description FROM ${table} g ` +
  "LEFT JOIN node_texts x ON x.owner_id = g.id WHERE g.deleted_at IS NULL";
/** A live page whose holder lives, with the holder's name and, on a task, the task's facts. */
const PAGE_DOC =
  "SELECT p.id, p.ref, p.title, p.brief, p.body, t.id AS task_id, t.lifecycle, " +
  "COALESCE(t.title, r.title, a.title, s.name) AS owner_title FROM pages p " +
  "LEFT JOIN tasks t ON p.owner_kind = 'task' AND t.id = p.owner_id " +
  "LEFT JOIN projects r ON p.owner_kind = 'project' AND r.id = p.owner_id " +
  "LEFT JOIN areas a ON p.owner_kind = 'area' AND a.id = p.owner_id " +
  "LEFT JOIN space s ON p.owner_kind = 'space' AND s.one = 1 " +
  "WHERE p.deleted_at IS NULL AND t.deleted_at IS NULL AND r.deleted_at IS NULL " +
  "AND a.deleted_at IS NULL";

const SQL = {
  space: "SELECT * FROM space WHERE one = 1",
  allTasks: `${TASK_DOC} ORDER BY t.id`,
  oneTask: `${TASK_DOC} AND t.id = $id`,
  allSources: `${TASK_SOURCES} ORDER BY ts.task_id, ts.position, s.id`,
  taskSources: `${TASK_SOURCES} AND ts.task_id = $id ORDER BY ts.position, s.id`,
  allLabels: `${TASK_LABELS} ORDER BY tl.task_id, l.slug, l.id`,
  taskLabels: `${TASK_LABELS} AND tl.task_id = $id ORDER BY l.slug, l.id`,
  allNotes: `${NOTE_DOC} ORDER BY e.id`,
  oneNote: `${NOTE_DOC} AND e.id = $id`,
  taskNotes: `${NOTE_DOC} AND e.task_id = $id`,
  allLogs: `${LOG_DOC} ORDER BY e.id`,
  oneLog: `${LOG_DOC} AND e.id = $id`,
  taskLogs: `${LOG_DOC} AND e.task_id = $id`,
  allLearnings: `${LEARNING_DOC} ORDER BY e.id`,
  oneLearning: `${LEARNING_DOC} AND e.id = $id`,
  taskLearnings: `${LEARNING_DOC} AND e.task_id = $id`,
  allAreas: `${GROUP_DOC("areas")} ORDER BY id`,
  oneArea: `${GROUP_DOC("areas")} AND id = $id`,
  allProjects: `${GROUP_DOC("projects")} ORDER BY id`,
  oneProject: `${GROUP_DOC("projects")} AND id = $id`,
  allTextAreas: `${GROUP_TEXT_DOC("areas")} ORDER BY g.id`,
  oneTextArea: `${GROUP_TEXT_DOC("areas")} AND g.id = $id`,
  allTextProjects: `${GROUP_TEXT_DOC("projects")} ORDER BY g.id`,
  oneTextProject: `${GROUP_TEXT_DOC("projects")} AND g.id = $id`,
  allPages: `${PAGE_DOC} ORDER BY p.id`,
  onePage: `${PAGE_DOC} AND p.id = $id`,
  taskPages: `${PAGE_DOC} AND p.owner_kind = 'task' AND p.owner_id = $id`,
  pagesOf: "SELECT id FROM pages WHERE owner_id = $id",
  // The index side.
  stored:
    "SELECT d.doc, d.kind, d.entity_id, d.task_id, d.lifecycle, d.audience, f.title, f.body, " +
    "f.extra FROM search_docs d LEFT JOIN search_fts f ON f.rowid = d.doc WHERE d.entity_id = $id",
  storedChildren:
    "SELECT entity_id FROM search_docs WHERE task_id = $id " +
    "AND kind IN ('note', 'log', 'learning', 'page')",
  allStored:
    "SELECT d.doc, d.kind, d.entity_id, d.task_id, d.lifecycle, d.audience, f.title, f.body, " +
    "f.extra FROM search_docs d LEFT JOIN search_fts f ON f.rowid = d.doc ORDER BY d.entity_id",
  strayText:
    "SELECT count(*) AS n FROM search_fts WHERE rowid NOT IN (SELECT doc FROM search_docs)",
  insertDoc:
    "INSERT INTO search_docs (kind, entity_id, task_id, lifecycle, audience, seq) " +
    "VALUES ($kind, $entity, $task, $lifecycle, $audience, $seq) RETURNING doc",
  updateDoc:
    "UPDATE search_docs SET kind = $kind, task_id = $task, lifecycle = $lifecycle, " +
    "audience = $audience, seq = $seq WHERE doc = $doc",
  deleteDoc: "DELETE FROM search_docs WHERE doc = $doc",
  insertText:
    "INSERT INTO search_fts (rowid, title, body, extra) VALUES ($doc, $title, $body, $extra)",
  deleteText: "DELETE FROM search_fts WHERE rowid = $doc",
  clearDocs: "DELETE FROM search_docs",
  clearText: "DELETE FROM search_fts",
  // Whose documents a change to a shared row reaches.
  tasksOfSource: "SELECT DISTINCT task_id FROM task_sources WHERE source_id = $id",
  tasksOfLabel: "SELECT DISTINCT task_id FROM task_labels WHERE label_id = $id",
  tasksOfArea: "SELECT id AS task_id FROM tasks WHERE area_id = $id",
  tasksOfProject: "SELECT id AS task_id FROM tasks WHERE project_id = $id",
} as const;

// ---------------------------------------------------------------------------------------------
// Documents from rows

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const opt = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** The non-empty texts, one per line. */
export const lines = (values: readonly unknown[]): string =>
  values.filter((v): v is string => typeof v === "string" && v !== "").join("\n");

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** A link's scheme, its user and password, then its address and path up to a query or fragment. */
const LINK_PARTS = /^(?:[a-z][a-z\d+.-]*:)?(?:\/\/(?:[^/?#]*@)?)?(?<address>[^?#]*)/iu;

/**
 * What a person reads as a link's own words: its address as they typed it (a host in its own
 * script, with its port, without `www.`) and its path, decoded, for any link or text that only
 * looks like one. The scheme and `www` stand in nearly every link, so they would find every linked
 * task; a query and a fragment are mostly tracking and session values; a user and password are
 * not the page's words, and a password must never find a task.
 */
export function linkWords(url: unknown): string | null {
  if (typeof url !== "string" || url === "") return null;
  const address = LINK_PARTS.exec(url)?.groups?.["address"] ?? "";
  return decoded(address.replace(/^www\./iu, ""));
}

/** A source's words in the document of a task it is linked to: its title, who, ref, key and link. */
export const sourceWords = (s: {
  title: unknown;
  who: unknown;
  ref: unknown;
  key: unknown;
  url: unknown;
}): unknown[] => [s.title, s.who, s.ref, s.key, linkWords(s.url)];

function taskDocument(
  row: Row,
  prefix: string,
  sources: readonly Row[],
  labels: readonly Row[],
): SearchDocument {
  const id = str(row["id"]);
  return {
    kind: "task",
    entityId: id,
    taskId: id,
    lifecycle: opt(row["lifecycle"]),
    audience: "all",
    title: str(row["title"]),
    body: lines([row["summary"], row["context"], row["outcome"]]),
    extra: lines([
      ...sources.flatMap((s) =>
        sourceWords({
          title: s["title"],
          who: s["who"],
          ref: s["ref"],
          key: s["source_key"],
          url: s["url"],
        }),
      ),
      ...labels.map((l) => l["title"]),
      row["project_title"],
      row["area_title"],
      formatTaskRef(prefix, Number(row["ref"])),
    ]),
  };
}

function entryDocument(kind: "note" | "log", row: Row): SearchDocument {
  return {
    kind,
    entityId: str(row["id"]),
    taskId: str(row["task_id"]),
    lifecycle: opt(row["lifecycle"]),
    audience: str(row["audience"]),
    title: str(row["task_title"]),
    body: str(row["body"]),
    extra: str(row["author"]),
  };
}

function learningDocument(row: Row): SearchDocument {
  return {
    kind: "learning",
    entityId: str(row["id"]),
    taskId: str(row["task_id"]),
    lifecycle: opt(row["lifecycle"]),
    audience: "all",
    title: str(row["task_title"]),
    body: str(row["body"]),
    extra: str(row["project_title"]),
  };
}

function groupDocument(kind: "area" | "project", row: Row): SearchDocument {
  return {
    kind,
    entityId: str(row["id"]),
    taskId: null,
    lifecycle: null,
    audience: "all",
    title: str(row["title"]),
    body: lines([row["brief"], row["description"]]),
    extra: str(row["slug"]),
  };
}

function pageDocument(row: Row, prefix: string): SearchDocument {
  return {
    kind: "page",
    entityId: str(row["id"]),
    taskId: opt(row["task_id"]),
    lifecycle: opt(row["lifecycle"]),
    audience: "all",
    title: str(row["title"]),
    body: lines([row["brief"], row["body"]]),
    extra: lines([row["owner_title"], formatTaskRef(prefix, Number(row["ref"]))]),
  };
}

/** The schema revision whose tables first hold pages and a node's texts. */
const PAGES_SINCE = 6;

/** Whether the database's schema holds pages: an older backup's does not. */
const withPages = (conn: Connection): boolean => Number(conn.pragma("user_version")) >= PAGES_SINCE;

function refPrefix(conn: Connection): string {
  return decodeSpaceRow(conn.prepare(SQL.space).get()).refPrefix;
}

/** Rows grouped by their `task_id`. */
function byTask(rows: readonly Row[]): Map<string, Row[]> {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    const key = str(row["task_id"]);
    const list = grouped.get(key);
    if (list === undefined) grouped.set(key, [row]);
    else list.push(row);
  }
  return grouped;
}

/** Every document the current state defines, by entity ID: what a rebuild writes. */
export function expectedDocuments(conn: Connection): Map<string, SearchDocument> {
  const prefix = refPrefix(conn);
  const sources = byTask(conn.prepare(SQL.allSources).all());
  const labels = byTask(conn.prepare(SQL.allLabels).all());
  const pages = withPages(conn);
  const docs: SearchDocument[] = [
    ...conn
      .prepare(SQL.allTasks)
      .all()
      .map((row) => {
        const id = str(row["id"]);
        return taskDocument(row, prefix, sources.get(id) ?? [], labels.get(id) ?? []);
      }),
    ...conn
      .prepare(SQL.allNotes)
      .all()
      .map((row) => entryDocument("note", row)),
    ...conn
      .prepare(SQL.allLogs)
      .all()
      .map((row) => entryDocument("log", row)),
    ...conn.prepare(SQL.allLearnings).all().map(learningDocument),
    ...conn
      .prepare(pages ? SQL.allTextAreas : SQL.allAreas)
      .all()
      .map((row) => groupDocument("area", row)),
    ...conn
      .prepare(pages ? SQL.allTextProjects : SQL.allProjects)
      .all()
      .map((row) => groupDocument("project", row)),
    ...(pages
      ? conn
          .prepare(SQL.allPages)
          .all()
          .map((row) => pageDocument(row, prefix))
      : []),
  ];
  return new Map(docs.map((doc) => [doc.entityId, doc]));
}

// ---------------------------------------------------------------------------------------------
// Writing documents

/** A stored document, as `storedDocuments` returns it. */
export interface StoredDocument extends SearchDocument {
  doc: number;
}

function stored(row: Row): StoredDocument {
  return {
    doc: Number(row["doc"]),
    kind: row["kind"] as SearchDocKind,
    entityId: str(row["entity_id"]),
    taskId: opt(row["task_id"]),
    lifecycle: opt(row["lifecycle"]),
    audience: str(row["audience"]),
    title: str(row["title"]),
    body: str(row["body"]),
    extra: str(row["extra"]),
  };
}

function insertDocument(conn: Connection, seq: number, doc: SearchDocument): void {
  const row = conn.prepare(SQL.insertDoc).get({
    kind: doc.kind,
    entity: doc.entityId,
    task: doc.taskId,
    lifecycle: doc.lifecycle,
    audience: doc.audience,
    seq,
  });
  const number = row?.["doc"];
  if (typeof number !== "number") throw misuse("A search document got no number");
  conn
    .prepare(SQL.insertText)
    .run({ doc: number, title: doc.title, body: doc.body, extra: doc.extra });
}

/**
 * Empties both search tables and fills them from the current state, inside the caller's write
 * transaction: after a migration, and when a restore or an export makes the index again. Every
 * document gets the space's last seq. Returns the number of documents.
 */
export function rebuildSearchIndex(conn: Connection): number {
  if (!conn.inTransaction) throw misuse("The search index is rebuilt inside a write transaction");
  if (!hasSearchTables(conn)) throw misuse("This space has no search tables to rebuild");
  const seq = decodeSpaceRow(conn.prepare(SQL.space).get()).lastSeq;
  conn.prepare(SQL.clearText).run();
  conn.prepare(SQL.clearDocs).run();
  const docs = expectedDocuments(conn);
  for (const doc of docs.values()) insertDocument(conn, seq, doc);
  return docs.size;
}

/**
 * What the index holds, by entity ID, and the number of FTS rows no `search_docs` row names. A
 * check compares it with `expectedDocuments`: equal maps and no stray text mean the index equals a
 * fresh rebuild, document numbers and seqs aside.
 */
export function storedDocuments(conn: Connection): {
  docs: Map<string, StoredDocument>;
  stray: number;
} {
  const docs = new Map(
    conn
      .prepare(SQL.allStored)
      .all()
      .map((row) => {
        const doc = stored(row);
        return [doc.entityId, doc] as const;
      }),
  );
  const stray = Number(conn.prepare(SQL.strayText).get()?.["n"] ?? 0);
  return { docs, stray };
}

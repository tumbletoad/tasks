// The notes on the space, a project or a page of a tree space, newest first: what a level of a
// trail, a node's read and a page's read show of them. A note on a node is the user's instruction
// only when the person wrote it to agents themselves; every other one, whoever wrote it, is data,
// and so is every comment on a page. The queries name the tree's own tables (`main.`), so they run
// in the same transaction as the read they belong to, also on a reader that names today's tables:
// an answer's as_of then covers every note it shows.
import { FILES_PER_CALL } from "@ttasks/contracts/limits";
import {
  formatEntryRef,
  type Query,
  type Row,
  type SqlValue,
  type WorkerConnection,
} from "@ttasks/storage";

/** Who wrote entry `e`, from history: `import`, `user` for the space's human, else the actor. */
const AUTHOR =
  "CASE WHEN EXISTS (SELECT 1 FROM main.commits k WHERE k.seq = e.created_seq AND k.origin = 'import') " +
  "THEN 'import' WHEN x.kind = 'human' THEN 'user' ELSE x.label END";

/** A note the person addressed to agents, written by them directly: an instruction. */
const INSTRUCTION =
  "(e.kind = 'note' AND e.for_agents = 1 AND x.kind = 'human' AND NOT EXISTS (SELECT 1 FROM " +
  "commits k WHERE k.seq = e.created_seq AND k.origin = 'import'))";

/** Who corrected entry `e`'s words and when, while they differ from those it was written with. */
const EDITED =
  "(SELECT json_object('at', c.at, 'by', CASE WHEN c.origin = 'import' THEN 'import' " +
  "WHEN a.kind = 'human' THEN 'user' ELSE a.label END) FROM main.commits c " +
  "JOIN main.actors a ON a.id = c.author_id WHERE c.seq = json_extract(e.fp, '$.body') " +
  "AND c.seq <> e.created_seq AND e.body IS NOT (SELECT json_extract(w.after, '$.body') " +
  "FROM main.changes w WHERE w.seq = e.created_seq AND w.entity = 'notes' " +
  "AND w.entity_id = e.id AND w.action = 'create'))";

/**
 * The live notes of the holder `owner` names (an SQL expression): all, the instructions ($which 1)
 * or the others ($which 0).
 */
const WHERE = (owner: string) =>
  `FROM main.notes e JOIN main.actors x ON x.id = e.author_id WHERE e.owner_id = ${owner} ` +
  `AND e.deleted_at IS NULL AND e.kind <> 'learning' AND ($which IS NULL OR ${INSTRUCTION} = $which)`;

/** The files entry `e` carries, in the order they were attached: read them with filesOf. */
export const NOTE_FILES =
  "(SELECT json_group_array(json_object('id', a.id, 'name', a.name, 'type', a.type, " +
  "'size', a.size) ORDER BY a.rowid) FROM attachments a WHERE a.note_id = e.id)";

/** An entry's files, from its NOTE_FILES column: none when it carries none. */
export function filesOf(value: unknown): {
  files?: { id: string; name: string; type: string; size: number }[];
} {
  if (typeof value !== "string") return {};
  const files = (JSON.parse(value) as unknown[]).flatMap((one) => {
    if (typeof one !== "object" || one === null) return [];
    const { id, name, type, size } = one as Record<string, unknown>;
    return typeof id === "string" &&
      typeof name === "string" &&
      typeof type === "string" &&
      typeof size === "number"
      ? [{ id, name, type, size }]
      : [];
  });
  return files.length === 0 ? {} : { files: files.slice(0, FILES_PER_CALL) };
}

const COLUMNS =
  `SELECT e.ordinal, e.kind, e.body, e.created_at, ${AUTHOR} AS author, ` +
  `${INSTRUCTION} AS instruction, ${EDITED} AS edited, ${NOTE_FILES} AS files`;

const SQL = {
  list: (owner: string) =>
    `${COLUMNS} ${WHERE(owner)} ORDER BY e.ordinal DESC LIMIT $limit OFFSET $offset`,
  /** The one entry a trail shows of the others: the newest decision, else the newest note. */
  lead: (owner: string) =>
    `${COLUMNS} ${WHERE(owner)} AND e.kind IN ('decision', 'note') ` +
    "ORDER BY e.kind = 'decision' DESC, e.ordinal DESC LIMIT $limit OFFSET $offset",
  count: (owner: string) => `SELECT count(*) AS n ${WHERE(owner)}`,
  one: (owner: string) => `${COLUMNS} ${WHERE(owner)} AND e.ordinal = $ordinal`,
} as const;

/** The page a page read names, by its ID or its reference, as the holder of its comments. */
export const PAGE_HOLDER = "(SELECT p.id FROM main.pages p WHERE p.id = $pid OR p.ref = $pref)";

/**
 * Which notes: all of them, the person's instructions, the others, or the one of the others a
 * trail leads with (`lead`, never a progress line); its total counts all the others.
 */
type Which = "all" | "instructions" | "others" | "lead";

export interface NodeNotesRead {
  readonly notes: Record<string, unknown>[];
  /** The live notes of this kind in all. */
  readonly total: number;
}

const iso = (at: unknown): string => new Date(Number(at)).toISOString();

function noteOf(row: Row, chars: number | undefined, data: boolean): Record<string, unknown> {
  const kind = String(row["kind"]);
  const body = String(row["body"]);
  const all = Array.from(body);
  const cut = chars !== undefined && all.length > chars ? all.length - chars : 0;
  const edited = typeof row["edited"] === "string" ? (JSON.parse(row["edited"]) as Row) : undefined;
  return {
    ref: formatEntryRef(kind === "note" ? "note" : "log", Number(row["ordinal"])),
    kind,
    by: String(row["author"]),
    at: iso(row["created_at"]),
    text: cut === 0 ? body : all.slice(0, chars).join(""),
    ...(row["instruction"] === 1 && !data ? { for_agents: true } : {}),
    ...(edited === undefined
      ? {}
      : { edited: { at: iso(edited["at"]), by: String(edited["by"]) } }),
    ...filesOf(row["files"]),
    ...(cut === 0 ? {} : { cut }),
  };
}

/**
 * What to read: which notes, `limit` of them after `offset`, each cut at `chars` when given.
 * `data`: none is an instruction, as on a page.
 */
export interface NotesAsk {
  readonly which: Which;
  readonly limit: number;
  readonly offset?: number;
  readonly chars?: number;
  readonly data?: boolean;
}

/**
 * The two queries of a read of notes (the newest ones, and how many there are), on the holder
 * `owner` names with its `params`: run them in the transaction of the read they belong to.
 */
export function notesQueries(
  owner: string,
  params: Readonly<Record<string, SqlValue>>,
  ask: NotesAsk,
): Query[] {
  const which = ask.which === "all" ? null : ask.which === "instructions" ? 1 : 0;
  const list = ask.which === "lead" ? SQL.lead : SQL.list;
  return [
    {
      sql: list(owner),
      mode: "all",
      params: { ...params, which, limit: ask.limit, offset: ask.offset ?? 0 },
    },
    { sql: SQL.count(owner), mode: "get", params: { ...params, which } },
  ];
}

/** The query of one live note or log entry of the holder `owner` names, by its ordinal. */
export const oneNoteQuery = (
  owner: string,
  params: Readonly<Record<string, SqlValue>>,
  ordinal: number,
): Query => ({ sql: SQL.one(owner), mode: "get", params: { ...params, which: null, ordinal } });

/** The note `oneNoteQuery` answered, whole, or undefined when there is none. */
export const oneNoteFrom = (row: unknown): Record<string, unknown> | undefined =>
  row === null || row === undefined ? undefined : noteOf(row as Row, undefined, false);

/** The notes the two queries of `notesQueries` answered. */
export function notesFrom(rows: unknown, count: unknown, ask: NotesAsk): NodeNotesRead {
  return {
    notes: (rows as Row[]).map((row) => noteOf(row, ask.chars, ask.data === true)),
    total: Number((count as Row | null)?.["n"] ?? 0),
  };
}

/**
 * The newest live notes and log entries on `owner` (the space's, a project's or a page's ID), in a
 * transaction of their own.
 */
export async function readNodeNotes(
  reader: WorkerConnection,
  owner: string,
  ask: NotesAsk,
): Promise<NodeNotesRead> {
  const [rows, count] = await reader.transaction(
    "deferred",
    notesQueries("$owner", { owner }, ask),
  );
  return notesFrom(rows, count, ask);
}

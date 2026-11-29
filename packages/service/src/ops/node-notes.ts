// The notes on the space, a project or a page of a tree space, newest first: what a level of a
// trail, a node's read and a page's read show of them. A note on a node is the user's instruction
// only when the person wrote it to agents themselves; every other one, whoever wrote it, is data,
// and so is every comment on a page.
import { formatEntryRef, type Row, type WorkerConnection } from "@ttasks/storage";
import { treeTables } from "./tree.ts";

/** Who wrote entry `e`, from history: `import`, `user` for the space's human, else the actor. */
const AUTHOR =
  "CASE WHEN EXISTS (SELECT 1 FROM commits k WHERE k.seq = e.created_seq AND k.origin = 'import') " +
  "THEN 'import' WHEN x.kind = 'human' THEN 'user' ELSE x.label END";

/** A note the person addressed to agents, written by them directly: an instruction. */
const INSTRUCTION =
  "(e.kind = 'note' AND e.for_agents = 1 AND x.kind = 'human' AND NOT EXISTS (SELECT 1 FROM " +
  "commits k WHERE k.seq = e.created_seq AND k.origin = 'import'))";

/** Who corrected entry `e`'s words and when, while they differ from those it was written with. */
const EDITED =
  "(SELECT json_object('at', c.at, 'by', CASE WHEN c.origin = 'import' THEN 'import' " +
  "WHEN a.kind = 'human' THEN 'user' ELSE a.label END) FROM commits c " +
  "JOIN actors a ON a.id = c.author_id WHERE c.seq = json_extract(e.fp, '$.body') " +
  "AND c.seq <> e.created_seq AND e.body IS NOT (SELECT json_extract(w.after, '$.body') " +
  "FROM changes w WHERE w.seq = e.created_seq AND w.entity = 'notes' " +
  "AND w.entity_id = e.id AND w.action = 'create'))";

/** The live notes of `$owner`: all, the instructions ($which 1) or the others ($which 0). */
const WHERE =
  "FROM notes e JOIN actors x ON x.id = e.author_id WHERE e.owner_id = $owner " +
  `AND e.deleted_at IS NULL AND e.kind <> 'learning' AND ($which IS NULL OR ${INSTRUCTION} = $which)`;

const COLUMNS =
  `SELECT e.ordinal, e.kind, e.body, e.created_at, ${AUTHOR} AS author, ` +
  `${INSTRUCTION} AS instruction, ${EDITED} AS edited`;

const SQL = {
  list: `${COLUMNS} ${WHERE} ORDER BY e.ordinal DESC LIMIT $limit OFFSET $offset`,
  /** The one entry a trail shows of the others: the newest decision, else the newest note. */
  lead:
    `${COLUMNS} ${WHERE} AND e.kind IN ('decision', 'note') ` +
    "ORDER BY e.kind = 'decision' DESC, e.ordinal DESC LIMIT $limit OFFSET $offset",
  count: `SELECT count(*) AS n ${WHERE}`,
} as const;

/**
 * Which notes: all of them, the person's instructions, the others, or the one of the others a
 * trail leads with (`lead`, never a progress line); its total counts all the others.
 */
export type Which = "all" | "instructions" | "others" | "lead";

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
    ...(cut === 0 ? {} : { cut }),
  };
}

/**
 * The newest live notes and log entries on `owner` (the space's, a project's or a page's ID) of a
 * tree space, `offset` of them skipped, each cut at `chars` when given. `data`: none is an
 * instruction, as on a page. A space on today's storage holds none.
 */
export async function readNodeNotes(
  reader: WorkerConnection,
  owner: string,
  options: { which: Which; limit: number; offset?: number; chars?: number; data?: boolean },
): Promise<NodeNotesRead> {
  if (reader.backend !== "tree") return { notes: [], total: 0 };
  const which = options.which === "all" ? null : options.which === "instructions" ? 1 : 0;
  const list = options.which === "lead" ? SQL.lead : SQL.list;
  const [rows, count] = await treeTables(reader).transaction("deferred", [
    {
      sql: list,
      mode: "all",
      params: { owner, which, limit: options.limit, offset: options.offset ?? 0 },
    },
    { sql: SQL.count, mode: "get", params: { owner, which } },
  ]);
  return {
    notes: (rows as Row[]).map((row) => noteOf(row, options.chars, options.data === true)),
    total: Number((count as Row | null)?.["n"] ?? 0),
  };
}

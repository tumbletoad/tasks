// What a node of a tree space holds besides its pages and notes: the sources that live on it, and
// the pages and sources elsewhere in the tree that it links to. A link names its target by ID, so
// it follows the target wherever it moves. One whose target is in the Trash, removed, or under a
// task in the Trash is not shown, and shows again when that comes back. A link to what lives on the
// node itself is not listed: that is in the node's own lists already.
//
// The queries name the tree's own tables (`main.`), so they run in the transaction of the read
// they belong to, and its as_of covers what they show.
import {
  formatTaskRef,
  parseTaskRef,
  type Query,
  type Row,
  type WorkerConnection,
} from "@ttasks/storage";
import { pathOf, PROJECT_PATH } from "./tree-task.ts";

/** Where a row with home `h` lives, by name: the space's name, a project's title, a task's ref. */
const HOME =
  "CASE h.kind WHEN 'space' THEN (SELECT name FROM main.space WHERE one = 1) " +
  "WHEN 'task' THEN (SELECT (SELECT ref_prefix FROM main.space WHERE one = 1) || '-' || t.ref " +
  "FROM main.tasks t WHERE t.id = h.id) ELSE h.title END";

const SOURCES = "FROM main.sources s WHERE s.owner_id = $owner AND s.deleted_at IS NULL";

/** The live links of `$owner`, each with its target as a page or a source and where that lives. */
const LINKED =
  "SELECT l.created_seq AS seq, p.ref, p.title, p.brief, NULL AS kind, NULL AS url, " +
  "p.owner_id AS home FROM main.links l JOIN main.pages p ON p.id = l.target_id " +
  "WHERE l.owner_id = $owner AND l.removed_at IS NULL AND p.deleted_at IS NULL " +
  "AND p.owner_id <> l.owner_id UNION ALL " +
  "SELECT l.created_seq, s.ref, s.title, NULL, s.kind, s.url, s.owner_id FROM main.links l " +
  "JOIN main.sources s ON s.id = l.target_id WHERE l.owner_id = $owner " +
  "AND l.removed_at IS NULL AND s.deleted_at IS NULL AND s.owner_id <> l.owner_id";

/** Of `LINKED`, the ones whose home is shown: no task in the Trash holds them. */
const SHOWN = `FROM (${LINKED}) k JOIN main.nodes h ON h.id = k.home WHERE h.deleted_at IS NULL`;

const SQL = {
  sources:
    `SELECT s.ref, s.kind, s.title, s.url, s.who, s.at ${SOURCES} ` +
    "ORDER BY s.created_seq DESC, s.ref DESC LIMIT $limit OFFSET $offset",
  sourceCount: `SELECT count(*) AS n ${SOURCES}`,
  links:
    `SELECT k.ref, k.title, k.brief, k.kind, k.url, ${HOME} AS home_name ${SHOWN} ` +
    "ORDER BY k.seq DESC, k.ref DESC LIMIT $limit OFFSET $offset",
  linkCount: `SELECT count(*) AS n ${SHOWN}`,
} as const;

/** A source a key names, by its ID or its reference. */
const SOURCE_BY_KEY = "SELECT s.id FROM main.sources s WHERE s.id = $id OR s.ref = $ref";

/** What a source's or a link's write answers: its target's reference, and where that lives. */
const TARGET =
  `SELECT k.ref, ${HOME} AS home_name, ${PROJECT_PATH("h.id")} AS path FROM (SELECT p.ref, p.owner_id AS home FROM main.pages p ` +
  "WHERE p.id = $target UNION ALL SELECT s.ref, s.owner_id FROM main.sources s " +
  "WHERE s.id = $target) k JOIN main.nodes h ON h.id = k.home";

/** The source `key` names in the tree's space with references `prefix`, or undefined. */
export async function sourceNamed(
  reader: WorkerConnection,
  prefix: string,
  key: string,
): Promise<string | undefined> {
  const ref = parseTaskRef(key);
  const row = await reader.get(SOURCE_BY_KEY, {
    id: key,
    ref: ref !== undefined && ref.prefix === prefix ? ref.ref : -1,
  });
  return typeof row?.["id"] === "string" ? row["id"] : undefined;
}

/**
 * The reference and the home's name of what a source's write named (`s_`) or a link points at
 * (`lk_`), in the space with references `prefix`.
 */
export async function knownTarget(
  reader: WorkerConnection,
  prefix: string,
  id: string,
): Promise<{ ref: string; on: string; path?: string } | undefined> {
  const target = id.startsWith("lk_")
    ? (await reader.get("SELECT target_id FROM main.links WHERE id = $id", { id }))?.["target_id"]
    : id;
  const row = await reader.get(TARGET, { target: String(target) });
  if (row === undefined) return undefined;
  return {
    ref: formatTaskRef(prefix, Number(row["ref"])),
    on: String(row["home_name"]),
    ...pathOf(row),
  };
}

/**
 * What holds a source (`h`, its parent `a`), by its kind, with its title and, for a task, its
 * reference. A routine is a task that comes back: its sources are read as a task's.
 */
export const SOURCE_HOLDER =
  "CASE h.kind WHEN 'routine' THEN 'task' ELSE h.kind END AS owner_kind, " +
  `h.title AS owner_title, ${PROJECT_PATH("h.id")} AS owner_path, ` +
  "(SELECT t.ref FROM main.tasks t WHERE t.id = h.id) AS owner_ref";

/** A live source by its reference, shown only while what holds it is out of the Trash. */
const SOURCE_READ =
  "SELECT s.id, s.ref, s.kind, s.title, s.source_key, s.url, s.who, s.at, s.owner_id, " +
  `${SOURCE_HOLDER} FROM main.sources s JOIN main.nodes h ON h.id = s.owner_id ` +
  "LEFT JOIN main.nodes a ON a.id = h.parent_id " +
  "WHERE s.ref = $ref AND s.deleted_at IS NULL AND h.deleted_at IS NULL";

/** What holds a source that `SOURCE_HOLDER` read, as a read names it: a task by its reference. */
export function sourceOwner(
  space: { readonly name: string; readonly refPrefix: string },
  row: Row,
): { kind: string; id: string; title: string; path?: string; read: string } {
  const kind = String(row["owner_kind"]);
  const id = String(row["owner_id"]);
  if (kind === "space") return { kind, id, title: space.name, read: "space" };
  const read = kind === "task" ? formatTaskRef(space.refPrefix, Number(row["owner_ref"])) : id;
  return { kind, id, title: String(row["owner_title"]), ...pathOf(row, "owner_path"), read };
}

/** The source a tree space holds under reference `ref` (M-73), or undefined. */
export async function readSource(
  reader: WorkerConnection,
  prefix: string,
  ref: string,
): Promise<Row | undefined> {
  const parsed = parseTaskRef(ref);
  if (parsed === undefined || parsed.prefix !== prefix) return undefined;
  return reader.get(SOURCE_READ, { ref: parsed.ref });
}

/** A source's own fields as a read and a search give them: its key and address when it has them. */
export const sourceFacts = (row: Row): Record<string, string> => ({
  ...(typeof row["source_key"] === "string" ? { key: row["source_key"] } : {}),
  ...given(row, "url"),
});

/**
 * How many of each list to read, after `offset`; `whole`: with addresses and briefs, as a read
 * gives them; `addresses`: with addresses alone, as the person's trail gives them.
 */
export interface KnownAsk {
  readonly limit: number;
  readonly offset?: number;
  readonly whole: boolean;
  readonly addresses?: boolean;
}

/** The four queries of a node's sources and links: run them in the read's own transaction. */
export function knownQueries(owner: string, ask: KnownAsk): Query[] {
  const page = { owner, limit: ask.limit, offset: ask.offset ?? 0 };
  return [
    { sql: SQL.sources, mode: "all", params: page },
    { sql: SQL.sourceCount, mode: "get", params: { owner } },
    { sql: SQL.links, mode: "all", params: page },
    { sql: SQL.linkCount, mode: "get", params: { owner } },
  ];
}

export interface KnownRead {
  readonly sources: Record<string, unknown>[];
  readonly sourceTotal: number;
  readonly links: Record<string, unknown>[];
  readonly linkTotal: number;
}

const given = (row: Row, key: string): Record<string, string> =>
  typeof row[key] === "string" && row[key] !== "" ? { [key]: row[key] } : {};

/** The rows the four queries of `knownQueries` answered, in the space with references `prefix`. */
export function knownFrom(prefix: string, answers: readonly unknown[], ask: KnownAsk): KnownRead {
  const [sources, sourceCount, links, linkCount] = answers;
  const ref = (row: Row) => formatTaskRef(prefix, Number(row["ref"]));
  const url = (row: Row) => (ask.whole || ask.addresses === true ? given(row, "url") : {});
  return {
    sources: (sources as Row[]).map((row) => ({
      ref: ref(row),
      kind: String(row["kind"]),
      title: String(row["title"]),
      ...url(row),
      ...(ask.whole ? given(row, "who") : {}),
      ...(ask.whole && typeof row["at"] === "number"
        ? { at: new Date(row["at"]).toISOString() }
        : {}),
    })),
    sourceTotal: Number((sourceCount as Row | null)?.["n"] ?? 0),
    links: (links as Row[]).map((row) => ({
      ref: ref(row),
      title: String(row["title"]),
      on: String(row["home_name"]),
      ...given(row, "kind"),
      ...(ask.whole ? given(row, "brief") : {}),
      ...url(row),
    })),
    linkTotal: Number((linkCount as Row | null)?.["n"] ?? 0),
  };
}

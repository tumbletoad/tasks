// What is under a node of a tree, read once from the tree's own tables: the map of an agent's
// first read and the pages of list_tree. A node's open work comes before its finished work at
// every depth: a project, an open task or routine, or anything that holds one counts as open, so
// a row's parent always ranks before it. Archived projects and the Trash are counted where the
// walk meets them, and nothing under them is read.
import { MAP_PAGES, MAP_ROWS, MAP_TIERS, type OutputOf, TREE_PAGE } from "@ttasks/contracts";
import { FINISHED_AT_SQL, formatTaskRef, type Row, type WorkerConnection } from "@ttasks/storage";
import { spaceFacts, text, type SpaceFacts } from "./read.ts";
import { treeTables } from "./tree.ts";

type TreeMap = NonNullable<Extract<OutputOf<"task.get">, { view: "digest" }>["map"]>;
type MapRow = TreeMap["rows"][number];
type Counts = TreeMap["counts"];

/** Every node under `$root`, at every depth, down to what is archived or in the Trash. */
const SUBTREE =
  "WITH RECURSIVE sub(id, depth) AS (SELECT id, 1 FROM main.nodes WHERE parent_id = " +
  "coalesce($root, (SELECT id FROM main.nodes WHERE kind = 'space')) " +
  "UNION ALL SELECT n.id, s.depth + 1 FROM sub s JOIN main.nodes p ON p.id = s.id " +
  "JOIN main.nodes n ON n.parent_id = s.id " +
  "WHERE p.deleted_at IS NULL AND p.archived_at IS NULL) " +
  "SELECT n.id, n.kind, n.parent_id, s.depth, n.title, n.brief, n.archived_at, n.deleted_at, " +
  "n.touched, n.position, t.ref, t.lifecycle, t.status, t.inbox, t.due_date, t.due_at, t.due_tz, " +
  `t.waiting_on, CASE WHEN t.lifecycle <> 'active' THEN ${FINISHED_AT_SQL} END AS finished_at ` +
  "FROM sub s JOIN main.nodes n ON n.id = s.id LEFT JOIN main.tasks t ON t.id = n.id"; // nodes_children

const SPACE_ROW = "SELECT * FROM main.space WHERE one = 1";

/** The root, or the nearest node above it, that is archived or in the Trash. */
const HIDDEN =
  "WITH RECURSIVE up(id, depth) AS (SELECT $root, 0 UNION ALL SELECT n.parent_id, up.depth + 1 " +
  "FROM main.nodes n JOIN up ON n.id = up.id WHERE n.parent_id IS NOT NULL) " +
  "SELECT n.id, n.kind, t.ref, n.deleted_at IS NOT NULL AS trash FROM up " +
  "JOIN main.nodes n ON n.id = up.id LEFT JOIN main.tasks t ON t.id = n.id " +
  "WHERE n.deleted_at IS NOT NULL OR n.archived_at IS NOT NULL ORDER BY up.depth LIMIT 1";

/** The descriptions and first pages of the rows a map may show in full. */
const DESCRIPTIONS =
  "SELECT id, description FROM main.nodes WHERE id IN (SELECT value FROM json_each($ids))";
const PAGES =
  "SELECT owner_id, ref, title FROM main.pages WHERE deleted_at IS NULL " +
  "AND owner_id IN (SELECT value FROM json_each($ids)) ORDER BY owner_id, title, ref";

/** A live node under the root. */
interface Node {
  readonly row: Row;
  readonly id: string;
  readonly key: string;
  readonly kind: "project" | "task" | "routine";
  readonly depth: number;
  readonly parent: Node | undefined;
  readonly children: Node[];
  /** A project, or an open task or routine. */
  readonly own: boolean;
  /** Itself open, or it holds open work. */
  work: boolean;
  open: number;
  finished: number;
}

/** A node's subtree as one read gives it. */
export interface TreeRead {
  readonly space: SpaceFacts;
  /** The root's key: a task's reference, a project's ID, or "space". */
  readonly root: string;
  readonly counts: Counts;
  /** The root, or a node above it, is archived or in the Trash. */
  readonly hidden?: Hidden;
  /** Most useful first: open work before finished, then the nearest, then due, then changed. */
  readonly ranked: readonly Node[];
}

type Hidden = NonNullable<TreeMap["hidden"]>;

const isFinished = (row: Row): boolean =>
  typeof row["lifecycle"] === "string" && row["lifecycle"] !== "active";

/** A due date to sort by: a date, or a due time's UTC date; none sorts last. */
const dueKey = (row: Row): string =>
  typeof row["due_date"] === "string"
    ? row["due_date"]
    : typeof row["due_at"] === "number"
      ? new Date(row["due_at"]).toISOString().slice(0, 10)
      : "~";

/** By code unit, as the positions and IDs are made to sort. */
const byUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Open work first, then due work by its day, then the most recently changed, then the list's order. */
function siblingOrder(a: Node, b: Node): number {
  if (a.work !== b.work) return a.work ? -1 : 1;
  const due = byUnit(dueKey(a.row), dueKey(b.row));
  if (due !== 0) return due;
  const touched = Number(b.row["touched"]) - Number(a.row["touched"]);
  if (touched !== 0) return touched;
  return byUnit(text(a.row["position"]), text(b.row["position"])) || byUnit(a.id, b.id);
}

const rankOrder = (a: Node, b: Node): number =>
  a.work !== b.work ? (a.work ? -1 : 1) : a.depth - b.depth || siblingOrder(a, b);

/** The subtree under `rootId`, the space's when undefined, keyed `root`: one snapshot. */
export async function readTree(
  served: WorkerConnection,
  rootId: string | undefined,
  root: string,
): Promise<TreeRead> {
  const [space, rows, above] = await treeTables(served).transaction("deferred", [
    { sql: SPACE_ROW, mode: "get", params: {} },
    { sql: SUBTREE, mode: "all", params: { root: rootId ?? null } },
    { sql: HIDDEN, mode: "get", params: { root: rootId ?? null } },
  ]);
  const facts = spaceFacts(space);
  const tree = treeOf(facts, root, rows as Row[]);
  const at = above as Row | null | undefined;
  if (at === null || at === undefined) return tree;
  const hidden: Hidden = {
    state: at["trash"] === 1 ? "trash" : "archived",
    of:
      at["kind"] === "project" ? text(at["id"]) : formatTaskRef(facts.refPrefix, Number(at["ref"])),
  };
  return { ...tree, hidden };
}

function treeOf(space: SpaceFacts, root: string, rows: readonly Row[]): TreeRead {
  const counts = { open: 0, finished: 0, projects: 0, routines: 0, archived: 0, trash: 0 };
  const byId = new Map<string, Node>();
  const live: Node[] = [];
  // A parent is met before its children: the walk adds a level at a time.
  const ordered = [...rows].sort((a, b) => Number(a["depth"]) - Number(b["depth"]));
  for (const row of ordered) {
    const kind = row["kind"] as Node["kind"];
    if (row["deleted_at"] !== null && row["deleted_at"] !== undefined) {
      counts.trash += 1;
      continue;
    }
    if (kind === "project" && row["archived_at"] !== null && row["archived_at"] !== undefined) {
      counts.archived += 1;
      continue;
    }
    const depth = Number(row["depth"]);
    const parent = depth === 1 ? undefined : byId.get(text(row["parent_id"]));
    if (depth > 1 && parent === undefined) continue;
    const own = kind === "project" || !isFinished(row);
    const node: Node = {
      row,
      id: text(row["id"]),
      key:
        kind === "project" ? text(row["id"]) : formatTaskRef(space.refPrefix, Number(row["ref"])),
      kind,
      depth,
      parent,
      children: [],
      own,
      work: own,
      open: 0,
      finished: 0,
    };
    parent?.children.push(node);
    byId.set(node.id, node);
    live.push(node);
    if (kind === "project") counts.projects += 1;
    else if (kind === "routine") counts.routines += 1;
    else if (own) counts.open += 1;
    else counts.finished += 1;
  }
  // From the deepest up: what each holds, and whether it holds open work.
  for (const node of [...live].reverse()) {
    const parent = node.parent;
    if (parent === undefined) continue;
    if (node.kind === "task") {
      if (node.own) parent.open += 1;
      else parent.finished += 1;
    }
    parent.open += node.open;
    parent.finished += node.finished;
    if (node.work) parent.work = true;
  }
  return { space, root, counts, ranked: live.sort(rankOrder) };
}

/** A row's fields, without its description and pages. */
function rowOf(node: Node, root: string, brief: boolean): MapRow {
  const row = node.row;
  const finished = isFinished(row);
  const dueAt = row["due_at"];
  const due =
    typeof row["due_date"] === "string"
      ? { due: row["due_date"] }
      : typeof dueAt === "number" && typeof row["due_tz"] === "string"
        ? { due: { at: new Date(dueAt).toISOString(), tz: row["due_tz"] } }
        : {};
  const waiting = text(row["waiting_on"]);
  const summary = text(row["brief"]);
  return {
    key: node.key,
    kind: node.kind,
    parent: node.parent?.key ?? root,
    depth: node.depth,
    title: text(row["title"]),
    ...(node.kind === "project"
      ? {}
      : {
          lifecycle: row["lifecycle"] as MapRow["lifecycle"] & string,
          ...(finished
            ? typeof row["finished_at"] === "number"
              ? { finished: new Date(row["finished_at"]).toISOString() }
              : {}
            : {
                status: text(row["status"]),
                ...(row["inbox"] === 1 ? { inbox: true as const } : {}),
                ...due,
                ...(waiting === "" ? {} : { waiting_on: waiting }),
              }),
        }),
    ...(brief && summary !== "" ? { brief: summary } : {}),
    ...(node.kind === "project" || node.open + node.finished > 0
      ? { under: { open: node.open, finished: node.finished } }
      : {}),
  };
}

/** The tier a map aims for: by the open work under its root. */
function tierOf(counts: Counts): TreeMap["tier"] {
  const open = counts.open + counts.projects + counts.routines;
  return open <= MAP_TIERS.full ? "full" : open <= MAP_TIERS.brief ? "brief" : "titles";
}

/**
 * The map of a read: its first MAP_ROWS rows, the rest counted by the row directly under the root
 * they are in. Descriptions and pages are read only for the rows a full map may show whole.
 */
export async function mapOf(served: WorkerConnection, tree: TreeRead): Promise<TreeMap> {
  const tier = tierOf(tree.counts);
  const kept = tree.ranked.slice(0, MAP_ROWS);
  const rows = kept.map((node) => rowOf(node, tree.root, tier !== "titles"));
  if (tier === "full") await describe(served, kept, rows, tree.space.refPrefix);
  const beyond = new Map<string, { branch: string; open: number; finished: number }>();
  for (const node of tree.ranked.slice(MAP_ROWS)) {
    let top = node;
    while (top.parent !== undefined) top = top.parent;
    const branch = top.depth === node.depth ? tree.root : top.key;
    const group = beyond.get(branch) ?? { branch, open: 0, finished: 0 };
    if (node.own) group.open += 1;
    else group.finished += 1;
    beyond.set(branch, group);
  }
  return {
    counts: tree.counts,
    ...(tree.hidden === undefined ? {} : { hidden: tree.hidden }),
    tier,
    rows,
    ...(beyond.size === 0 ? {} : { beyond: [...beyond.values()] }),
  };
}

/** Adds the descriptions and first pages of the open rows, which a full map may show whole. */
async function describe(
  served: WorkerConnection,
  kept: readonly Node[],
  rows: MapRow[],
  prefix: string,
): Promise<void> {
  const ids = JSON.stringify(kept.filter((node) => node.own).map((node) => node.id));
  const [descriptions, pages] = await treeTables(served).transaction("deferred", [
    { sql: DESCRIPTIONS, mode: "all", params: { ids } },
    { sql: PAGES, mode: "all", params: { ids } },
  ]);
  const said = new Map((descriptions as Row[]).map((r) => [text(r["id"]), text(r["description"])]));
  const held = new Map<string, { ref: string; title: string }[]>();
  for (const page of pages as Row[]) {
    const owner = text(page["owner_id"]);
    const list = held.get(owner) ?? [];
    list.push({ ref: formatTaskRef(prefix, Number(page["ref"])), title: text(page["title"]) });
    held.set(owner, list);
  }
  kept.forEach((node, i) => {
    const row = rows[i];
    if (row === undefined || !node.own) return;
    const description = said.get(node.id) ?? "";
    const own = held.get(node.id) ?? [];
    rows[i] = {
      ...row,
      ...(description === "" ? {} : { description }),
      ...(own.length === 0 ? {} : { pages: own.slice(0, MAP_PAGES) }),
      ...(own.length > MAP_PAGES ? { pages_more: own.length - MAP_PAGES } : {}),
    };
  });
}

const ROOT_TASK =
  "SELECT n.id, n.kind, n.title, t.ref FROM main.tasks t JOIN main.nodes n ON n.id = t.id " +
  "WHERE t.id = $id OR t.ref = $ref";
const ROOT_NODE = "SELECT id, kind, title FROM main.nodes WHERE id = $id";

/** A root of list_tree: what it is, its ID, its key and its title. */
export interface TreeRoot {
  readonly id: string | undefined;
  readonly kind: "space" | "project" | "task" | "routine";
  readonly key: string;
  readonly title: string;
}

/** The task or routine an ID or a reference names, as a root; undefined for none. */
export async function taskRoot(
  served: WorkerConnection,
  given: { readonly id?: string; readonly ref?: number },
  prefix: string,
): Promise<TreeRoot | undefined> {
  const row = await treeTables(served).get(ROOT_TASK, {
    id: given.id ?? null,
    ref: given.ref ?? null,
  });
  if (row === undefined) return undefined;
  return {
    id: text(row["id"]),
    kind: row["kind"] === "routine" ? "routine" : "task",
    key: formatTaskRef(prefix, Number(row["ref"])),
    title: text(row["title"]),
  };
}

/** A project or the space as a root, by the node's ID; undefined for the space. */
export async function nodeRoot(
  served: WorkerConnection,
  id: string | undefined,
): Promise<TreeRoot> {
  const row = await treeTables(served).get(
    id === undefined ? "SELECT id, kind, title FROM main.nodes WHERE kind = 'space'" : ROOT_NODE,
    id === undefined ? {} : { id },
  );
  return id === undefined
    ? { id: undefined, kind: "space", key: "space", title: text(row?.["title"]) }
    : { id, kind: "project", key: id, title: text(row?.["title"]) };
}

/** A page of list_tree: the rows under the root in the tree's order, down to `depth`. */
export function treePage(
  tree: TreeRead,
  depth: number,
  from: number,
): {
  rows: MapRow[];
  continues: { key: string; title: string; depth: number }[];
  next?: number;
} {
  const children = new Map<Node | undefined, Node[]>();
  for (const node of tree.ranked) {
    const list = children.get(node.parent) ?? [];
    list.push(node);
    children.set(node.parent, list);
  }
  const listed: Node[] = [];
  const walk = (parent: Node | undefined): void => {
    for (const node of (children.get(parent) ?? []).sort(siblingOrder)) {
      if (node.depth > depth) continue;
      listed.push(node);
      walk(node);
    }
  };
  walk(undefined);
  const page = listed.slice(from, from + TREE_PAGE);
  // A page that starts under rows of a page before names them, so no row stands without its parent:
  // in the tree's order, every row's parents not on this page are the first row's.
  const continues: { key: string; title: string; depth: number }[] = [];
  for (let above = page[0]?.parent; above !== undefined; above = above.parent) {
    continues.unshift({ key: above.key, title: text(above.row["title"]), depth: above.depth });
  }
  return {
    rows: page.map((node) => rowOf(node, tree.root, true)),
    continues,
    ...(from + TREE_PAGE < listed.length ? { next: from + TREE_PAGE } : {}),
  };
}

// The Activity screen's lines: the commits of agents and routines, a page at a time by commit
// number. A line holds each thing its commit touched (a task, a project or an area) with what the
// commit did to that thing, so no thing borrows another's words. A note, a source, a log entry, a
// task's folder or run belongs to its task, a project's folder to its project. Commits only grow
// at the end and a commit never changes, so a page is the commits before or after a number, read
// by their key. Values travel only for fields that hold no free text, and a place by its name.
//
// The commit that ended a background run is a line too, the run's agent's: a run is written by the
// person who started it and the service, so what came of it would show nowhere else. It answered
// only when its agent gave a final answer, as the thread says. A stopped run has none: the person
// stopped it. A routine's run names the routine.
import { runAsked, type Row, type WorkerConnection } from "@ttasks/storage";
import {
  AS_GROUPING,
  CHANGE_JOINS,
  COMMIT_KIND,
  COUNTED,
  FIELD,
  OF_PROJECT,
  OF_TASK,
  TASK_OF,
  VALUE,
} from "./tree-changes.ts";

/** The actors whose changes the Activity screen lists: not the person, the system or an import. */
const ACTORS = "c.actor_kind IN ('agent', 'routine')";
/** The runs that ended other than by a stop, by the commit that ended them. */
const RUN_ENDS =
  `SELECT ${runAsked("r")} AS seq, r.instance_id AS instance, r.state, r.reason, ` +
  "json_extract(r.result, '$.text_final') AS answered FROM main.runs r " +
  "WHERE r.state IN ('succeeded', 'failed', 'timed_out')";
/** A task's fields of free text: a line says that they changed, not what they say. */
const TASK_TEXT = "('title', 'brief', 'description', 'wrap', 'owner', 'waiting_on')";
/** Stored as 0 or 1, read as a flag. */
const FLAGS: ReadonlySet<string> = new Set(["inbox"]);
/** The targets a line holds at most; `count` says how many there were. */
const TARGETS = 50;
/** The acts a target holds at most. */
const ACTS = 40;

const page = (order: "before" | "after") =>
  `SELECT c.seq, c.at, ${COMMIT_KIND("c")} AS kind, c.actor_kind, a.label FROM main.commits c ` +
  `JOIN actors a ON a.id = c.principal_id WHERE ${order === "before" ? "c.seq < $at" : "c.seq > $at"} AND ` +
  `(${ACTORS} OR c.seq IN (SELECT seq FROM (${RUN_ENDS}))) ` +
  `ORDER BY c.seq ${order === "before" ? "DESC" : "ASC"} LIMIT $limit`;
/** The ends of runs among the page's commits. */
const RUN_ENDS_IN = `SELECT * FROM (${RUN_ENDS}) WHERE seq IN (SELECT value FROM json_each($seqs))`;

/** How a run ended, as its line's act says it. */
const runEnd = (end: Row): "answered" | "finished" | "asked" | "failed" =>
  end["state"] === "succeeded"
    ? end["answered"] === 1
      ? "answered"
      : "finished"
    : end["reason"] === "needs_input"
      ? "asked"
      : "failed";

const SEQS = "SELECT value FROM json_each($seqs)";
const OPS =
  // One of a tree's own commands is recorded by its name.
  "SELECT c.seq, j.key AS i, coalesce(json_extract(j.value, '$.op'), " +
  "json_extract(j.value, '$.command')) AS op FROM main.commits c, " +
  `json_each(c.ops) j WHERE c.seq IN (${SEQS})`;
/**
 * A field set by a change whose value a line may show: of a task, one without free text; of a
 * project inside another, its place.
 */
const VALUED =
  `c.action = 'set' AND ((${OF_TASK} AND ${FIELD} NOT IN ${TASK_TEXT}) OR ` +
  `(${OF_PROJECT(false)} AND c.field = 'place'))`;
/** A note or a log entry, not a lesson. */
const NOTE = "(c.entity = 'notes' AND coalesce(nt.kind, '') <> 'learning')";
/**
 * What holds a note: a page (also one a task holds, whose change belongs to the task), else a
 * project at either level, else the task it is on.
 */
const NOTE_HOLDER = "nt.owner_id";
const ON_PAGE = `${NOTE} AND EXISTS (SELECT 1 FROM main.pages p WHERE p.id = ${NOTE_HOLDER})`;
/** A project the note is on: an area at the top, else a project. */
const HOLDER_KIND =
  "(SELECT CASE WHEN a.kind = 'space' THEN 'area' ELSE 'project' END FROM main.nodes h " +
  `JOIN main.nodes a ON a.id = h.parent_id WHERE h.id = ${NOTE_HOLDER} AND h.kind = 'project')`;
/** A node's own folder on a machine, by its owner's kind. */
const FOLDER =
  "(SELECT CASE o.kind WHEN 'task' THEN 'task' ELSE 'project' END FROM main.folders f " +
  "JOIN main.nodes o ON o.id = f.owner_id WHERE f.id = c.entity_id AND f.is_default = 1)";
const FOLDER_OWNER =
  "(SELECT f.owner_id FROM main.folders f WHERE f.id = c.entity_id AND f.is_default = 1)";
const RUN_TASK = "(SELECT r.node_id FROM main.runs r WHERE r.id = c.entity_id)";
/**
 * What a run works on, as a subject: a task (a routine is told apart later), a project as its
 * notes' holder is, or none for the space.
 */
const RUN_KIND =
  "(SELECT CASE WHEN n.kind IN ('task', 'routine') THEN 'task' WHEN n.kind = 'project' THEN " +
  "CASE WHEN a.kind = 'space' THEN 'area' ELSE 'project' END END FROM main.nodes n " +
  `LEFT JOIN main.nodes a ON a.id = n.parent_id WHERE n.id = ${RUN_TASK})`;

/** The thing a change belongs to: its kind and ID, and whether the change is of it itself. */
const SUBJECT =
  "CASE " +
  `WHEN ${ON_PAGE} THEN 'page' ` +
  `WHEN ${TASK_OF} IS NOT NULL THEN 'task' WHEN ${OF_PROJECT(true)} THEN 'area' ` +
  `WHEN ${OF_PROJECT(false)} THEN 'project' WHEN c.entity = 'pages' THEN 'page' ` +
  `WHEN ${NOTE} THEN ${HOLDER_KIND} ` +
  `WHEN c.entity = 'folders' THEN ${FOLDER} ` +
  `WHEN c.entity = 'runs' THEN ${RUN_KIND} ` +
  "END AS subject, CASE " +
  `WHEN ${ON_PAGE} THEN ${NOTE_HOLDER} ` +
  `WHEN ${TASK_OF} IS NOT NULL THEN ${TASK_OF} ` +
  `WHEN ${OF_PROJECT()} OR c.entity = 'pages' THEN c.entity_id ` +
  `WHEN ${NOTE} THEN ${NOTE_HOLDER} ` +
  `WHEN c.entity = 'folders' THEN ${FOLDER_OWNER} ` +
  `WHEN c.entity = 'runs' THEN ${RUN_TASK} ` +
  "END AS subject_id, " +
  `CASE WHEN ${ON_PAGE} THEN 0 WHEN ${TASK_OF} IS NOT NULL THEN ${OF_TASK} ` +
  `ELSE ${OF_PROJECT()} OR c.entity = 'pages' END AS itself`;
/** A log entry's kind, such as question or progress, when the change made one. */
const ENTRY_KIND =
  `CASE WHEN c.action = 'create' AND ${NOTE} AND nt.kind <> 'note' THEN nt.kind END ` +
  "AS entry_kind";
/**
 * The changes of the page's commits, without their values of free text: of a field that holds
 * none its value, of a created task or project inside another its place, of a log entry its kind.
 */
const CHANGES =
  `SELECT c.seq, c.op, c.entity, c.action, ${FIELD} AS field, ${SUBJECT}, ${ENTRY_KIND}, ` +
  `CASE WHEN ${VALUED} THEN ${VALUE("before")} END AS before, ` +
  `CASE WHEN ${VALUED} THEN ${VALUE("after")} ` +
  `WHEN c.action = 'create' AND (${OF_TASK} OR ${OF_PROJECT(false)}) THEN ${AS_GROUPING("after")} ` +
  `END AS after FROM main.changes c ${CHANGE_JOINS} WHERE ${COUNTED} AND c.seq IN (${SEQS}) ` +
  "ORDER BY c.seq, c.n";

/** The tasks and groups a page of lines touched: a project at the top of the space is an area. */
const NAMES =
  "SELECT 'task' AS kind, n.id, n.title AS name, t.ref, n.deleted_at FROM main.tasks t " +
  "JOIN main.nodes n ON n.id = t.id AND n.kind = 'task' WHERE t.id IN " +
  "(SELECT value FROM json_each($tasks)) UNION ALL SELECT CASE up.kind WHEN 'space' THEN " +
  "'area' ELSE 'project' END, g.id, g.title, NULL, g.deleted_at FROM main.nodes g " +
  "JOIN main.nodes up ON up.id = g.parent_id WHERE g.kind = 'project' AND g.id IN " +
  "(SELECT value FROM json_each($groups))";
/** From 0.6, the pages a page of lines touched, with their references. */
const PAGE_NAMES =
  " UNION ALL SELECT 'page', id, title, ref, deleted_at FROM main.pages WHERE id IN " +
  "(SELECT value FROM json_each($pages))";

/** The routines a page of lines touched: a routine's run names it. */
const ROUTINE_NAMES =
  " UNION ALL SELECT 'routine', n.id, n.title, t.ref, n.deleted_at FROM main.nodes n JOIN " +
  "main.tasks t ON t.id = n.id WHERE n.kind = 'routine' AND n.id IN " +
  "(SELECT value FROM json_each($tasks))";

/** A value a line shows. */
export type ActivityValue = string | number | boolean | null;

export interface ActivityAct {
  readonly op: string;
  readonly field?: string;
  readonly from?: ActivityValue;
  readonly to?: ActivityValue;
}

export interface ActivityTarget {
  readonly kind: "task" | "project" | "area" | "page" | "routine";
  readonly id: string;
  readonly name: string;
  readonly ref?: string;
  readonly trash?: true;
  readonly created?: true;
  readonly acts: ActivityAct[];
}

export interface ActivityLine {
  readonly seq: number;
  readonly at: number;
  readonly actor: "agent" | "routine";
  readonly by: string;
  readonly kind?: string;
  readonly targets: ActivityTarget[];
  readonly count: number;
  readonly acts: ActivityAct[];
}

export interface ActivityRequest {
  /** Lines before this commit number; with neither, the newest. */
  readonly before?: number | undefined;
  /** Lines after this commit number. */
  readonly after?: number | undefined;
  readonly limit: number;
}

const parse = (text: unknown): unknown => {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** What a change belongs to; a routine's run is found to be the routine's by its name. */
type Kind = Exclude<ActivityTarget["kind"], "routine">;
const isKind = (value: unknown): value is Kind =>
  value === "task" || value === "project" || value === "area" || value === "page";

interface RawAct {
  readonly op: string;
  readonly field?: string;
  readonly from?: unknown;
  readonly to?: unknown;
}

interface Draft {
  readonly kind: Kind;
  readonly id: string;
  created: boolean;
  readonly acts: RawAct[];
  readonly seen: Set<string>;
}

/**
 * A page of lines, newest first: up to `limit`, and whether more lie past it (older ones, or with
 * `after`, newer ones).
 */
export async function readActivity(
  reader: WorkerConnection,
  request: ActivityRequest,
): Promise<{ lines: ActivityLine[]; more: boolean }> {
  const newer = request.after !== undefined;
  const at = request.after ?? request.before ?? Number.MAX_SAFE_INTEGER;
  const [prefixRow, commitRows] = await reader.transaction("deferred", [
    { sql: "SELECT ref_prefix FROM space WHERE one = 1", mode: "get" },
    {
      sql: page(newer ? "after" : "before"),
      mode: "all",
      params: { at, limit: request.limit + 1 },
    },
  ]);
  const found = (commitRows as Row[]).slice(0, request.limit);
  const more = (commitRows as Row[]).length > request.limit;
  if (newer) found.reverse();
  if (found.length === 0) return { lines: [], more };
  const prefixValue = (prefixRow as Row | null)?.["ref_prefix"];
  const prefix = typeof prefixValue === "string" ? prefixValue : "";
  const seqs = JSON.stringify(found.map((c) => Number(c["seq"])));
  const [opRows, changeRows, endRows] = await reader.transaction("deferred", [
    { sql: OPS, mode: "all", params: { seqs } },
    { sql: CHANGES, mode: "all", params: { seqs } },
    { sql: RUN_ENDS_IN, mode: "all", params: { seqs } },
  ]);
  const ends = new Map((endRows as Row[]).map((row) => [Number(row["seq"]), row]));

  const opOf = new Map<string, string>();
  for (const row of opRows as Row[]) {
    const op = row["op"];
    opOf.set(`${String(row["seq"])}:${String(row["i"])}`, typeof op === "string" ? op : "");
  }
  const bySeq = new Map<number, Row[]>();
  for (const change of changeRows as Row[]) {
    const seq = Number(change["seq"]);
    const list = bySeq.get(seq) ?? [];
    list.push(change);
    bySeq.set(seq, list);
  }

  // Each commit's targets in the order it touched them, and the acts that touched none.
  const taskIds = new Set<string>();
  const groupIds = new Set<string>();
  const pageIds = new Set<string>();
  const drafts = found.map((commit) => {
    const seq = Number(commit["seq"]);
    const targets = new Map<string, Draft>();
    const loose: RawAct[] = [];
    const looseSeen = new Set<string>();
    for (const change of bySeq.get(seq) ?? []) {
      // One of a tree's own commands is the commit's one operation.
      const op = opOf.get(`${String(seq)}:${String(Number(change["op"] ?? 0))}`) || "change";
      const kind = change["subject"];
      const id = change["subject_id"];
      const own = isKind(kind) && typeof id === "string";
      const field =
        change["action"] === "set" && typeof change["field"] === "string"
          ? change["field"]
          : undefined;
      const before = parse(change["before"]);
      const entry = change["entry_kind"];
      const after = typeof entry === "string" ? entry : parse(change["after"]);
      for (const value of [before, after]) {
        for (const group of [record(value)["project_id"], record(value)["area_id"]]) {
          if (typeof group === "string") groupIds.add(group);
        }
      }
      const end = ends.get(seq);
      const act: RawAct = {
        op,
        ...(field === undefined ? {} : { field }),
        ...(before === undefined ? {} : { from: before }),
        ...(after === undefined ? {} : { to: after }),
      };
      if (!own) {
        // The space's own entry keeps its kind, as one on a task does.
        if (!looseSeen.has(op)) loose.push(typeof entry === "string" ? { op, to: entry } : { op });
        looseSeen.add(op);
        continue;
      }
      (kind === "task" ? taskIds : kind === "page" ? pageIds : groupIds).add(id);
      const key = `${kind}:${id}`;
      let target = targets.get(key);
      if (target === undefined) {
        target = { kind, id, created: false, acts: [], seen: new Set() };
        targets.set(key, target);
      }
      // A field of a child (a note's body) is no field of its target: the operation says it.
      const itself = change["itself"] === 1;
      const ownField = itself ? field : undefined;
      if (itself && change["action"] === "create") target.created = true;
      const seen = `${op}:${ownField ?? ""}`;
      if (target.seen.has(seen)) continue;
      target.seen.add(seen);
      target.acts.push(
        end !== undefined && change["entity"] === "runs"
          ? { op, to: runEnd(end) }
          : ownField === undefined
            ? { op, ...placeOf(act) }
            : act,
      );
    }
    return { commit, targets: [...targets.values()], loose };
  });

  const pages = pageIds.size > 0;
  const [nameRows] = await reader.transaction("deferred", [
    {
      sql: NAMES + (pages ? PAGE_NAMES : "") + ROUTINE_NAMES,
      mode: "all",
      params: {
        tasks: JSON.stringify([...taskIds]),
        groups: JSON.stringify([...groupIds]),
        ...(pages ? { pages: JSON.stringify([...pageIds]) } : {}),
      },
    },
  ]);
  const named = new Map(
    (nameRows as Row[]).map((r) => [`${String(r["kind"])}:${String(r["id"])}`, r]),
  );
  const groupName = (id: unknown): string | undefined => {
    if (typeof id !== "string") return undefined;
    const row = named.get(`project:${id}`) ?? named.get(`area:${id}`);
    return row === undefined ? undefined : String(row["name"]);
  };
  /** A place by its name: its project's, else its area's; null for neither. */
  const place = (value: unknown): ActivityValue => {
    const { project_id: project, area_id: area } = record(value);
    return groupName(project) ?? groupName(area) ?? null;
  };
  /** A field's value as a line shows it: a scalar, or none for a value of several parts. */
  const shown = (field: string | undefined, value: unknown): ActivityValue | undefined => {
    if (value === undefined) return undefined;
    // A log entry's kind is a word of its own; any other value without a field is a place.
    if (field === undefined && typeof value === "string") return value;
    if (field === undefined || field === "grouping") return place(value);
    if (FLAGS.has(field)) return value === null ? null : value === 1 || value === true;
    if (field === "due") {
      if (value === null) return null;
      const due = record(value);
      return typeof due["due_date"] === "string"
        ? due["due_date"]
        : typeof due["due_at"] === "number"
          ? due["due_at"]
          : null;
    }
    if (typeof value === "string") return value.length <= 300 ? value : undefined;
    return value === null || typeof value === "number" || typeof value === "boolean"
      ? value
      : undefined;
  };
  const actOf = (act: RawAct): ActivityAct => {
    const from = act.field === undefined ? undefined : shown(act.field, act.from);
    const to = shown(act.field, act.to);
    return {
      op: act.op,
      ...(act.field === undefined ? {} : { field: act.field }),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    };
  };

  const lines = drafts.map(({ commit, targets, loose }): ActivityLine => {
    const kind = String(commit["kind"]);
    const end = ends.get(Number(commit["seq"]));
    return {
      seq: Number(commit["seq"]),
      at: Number(commit["at"]),
      actor: commit["actor_kind"] === "routine" ? "routine" : "agent",
      // A run's end is its agent's, whoever wrote the record.
      by: end === undefined ? String(commit["label"]) : `agent:${String(end["instance"])}`,
      ...(kind === "ops" ? {} : { kind }),
      targets: targets.slice(0, TARGETS).map((target): ActivityTarget => {
        // A routine's run belongs to the routine, which the tree keeps beside its tasks.
        const row =
          named.get(`${target.kind}:${target.id}`) ??
          (target.kind === "task" ? named.get(`routine:${target.id}`) : undefined);
        const kind = row?.["kind"] === "routine" ? "routine" : target.kind;
        const deleted = row?.["deleted_at"];
        return {
          kind,
          id: target.id,
          name: row === undefined ? "" : String(row["name"]),
          ...(kind !== "project" && kind !== "area" && row !== undefined
            ? { ref: `${prefix}-${String(row["ref"])}` }
            : {}),
          ...(deleted === null || deleted === undefined ? {} : { trash: true as const }),
          ...(target.created ? { created: true as const } : {}),
          acts: target.acts.slice(0, ACTS).map(actOf),
        };
      }),
      count: targets.length,
      acts: loose.slice(0, ACTS).map(actOf),
    };
  });
  return { lines, more };
}

/** An act without a field of its target: only the place a create gave, if any. */
function placeOf(act: RawAct): Pick<RawAct, "to"> {
  return act.field === undefined && act.to !== undefined ? { to: act.to } : {};
}

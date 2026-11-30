// Today's operations on a task as the tree's own commands, for a tool's request of several
// (`Command.stands`): each takes its operation's input, is checked by that operation's rules under
// its slot (`ops[i]`), runs the tree's commands, and says its slot as the operation's result. The
// raw commands they run answer their other callers as before.
import type { Row } from "../driver.ts";
import type { Id } from "../ids.ts";
import { carriedTo, FOLDER_HELD, machineOs } from "../write/folders.ts";
import {
  checkOperation,
  type Fields,
  type InsideFolder,
  type Operation,
  type OpResult,
  WRITE_LIMITS,
} from "../write/request.ts";
import { problem, refText, taskByKey, type Input } from "./commands.ts";
import type { Command, Tx } from "./tx.ts";

const SQL = {
  node: "SELECT * FROM nodes WHERE id = $id",
  /** A group by its slug: an area at the top, a project in an area or at the top. */
  groupBySlug:
    "SELECT n.id FROM nodes n JOIN nodes p ON p.id = n.parent_id WHERE n.kind = 'project' " +
    "AND n.slug = $slug AND n.deleted_at IS NULL ORDER BY (p.kind = $above) DESC LIMIT 1",
  /** Where a task is: its parent's kind, and its grandparent's. */
  groups:
    "SELECT p.id AS parent, p.kind AS kind, g.id AS grand, g.kind AS above FROM nodes n " +
    "JOIN nodes p ON p.id = n.parent_id LEFT JOIN nodes g ON g.id = p.parent_id WHERE n.id = $id",
  /** An owner's folder on a machine: its default one. */
  folder:
    "SELECT * FROM folders WHERE owner_id = $owner AND machine_id = $machine AND is_default = 1 " +
    "AND deleted_at IS NULL",
  /** Every live default folder on a machine, with what its owner is. */
  foldersOn:
    "SELECT f.*, o.kind AS owner_kind, t.ref AS task_ref FROM folders f " +
    "JOIN nodes o ON o.id = f.owner_id LEFT JOIN tasks t ON t.id = o.id " +
    "WHERE f.machine_id = $machine AND f.is_default = 1 AND f.deleted_at IS NULL",
} as const;

/** A task's texts by the tree's names: a summary is its brief, a context its description. */
const TREE_FIELD: Readonly<Record<string, string>> = { summary: "brief", context: "description" };
/** A task's fields by today's names. */
const TODAY: Readonly<Record<string, string>> = { brief: "summary", description: "context" };

/**
 * A command for today's operation `kind`: checked by that operation's rules, its refusal named
 * under its slot as today's request names an operation's.
 */
function tool(
  kind: Operation["kind"],
  run: (tx: Tx, op: Input) => unknown,
  more: Partial<Pick<Command, "orders">> = {},
): Command {
  return {
    check: (f: Fields) => {
      const op = { ...checkOperation({ ...f.whole(), kind }, f.op ?? 0) } as Input;
      delete op["kind"];
      return op;
    },
    run,
    stands: () => [kind],
    task: (input) => (typeof input["task"] === "string" ? input["task"] : undefined),
    ...more,
  };
}

/** A slot on a task: the task by its ID and reference, and what it changed of it. */
function taskSlot(tx: Tx, task: Row, more: Partial<OpResult> = {}): void {
  const id = String(task["id"]);
  tx.say({ id, ref: refText(tx, task["ref"]), ...more, row: { entity: "task", id } });
}

/** The fields a slot names, when it names any. */
const fieldsOf = (fields: readonly string[]): Partial<OpResult> =>
  fields.length === 0 ? {} : { fields: [...fields] };

/** An area or a project by today's key: its ID or its slug. */
function groupNode(tx: Tx, key: string, kind: "area" | "project", field: string): string {
  if (tx.get(SQL.node, { id: key })?.["kind"] === "project") return key;
  const above = kind === "area" ? "space" : "project";
  const bySlug = tx.get(SQL.groupBySlug, { slug: key, above })?.["id"];
  if (typeof bySlug === "string") return bySlug;
  return problem("NOT_FOUND", `No ${kind} has this ID or slug`, field);
}

/** Where a task is by today's names: its area and project, the tree's two levels above it. */
function groupsOf(tx: Tx, id: string): { area: string | null; project: string | null } {
  const at = tx.get(SQL.groups, { id });
  if (at?.["kind"] !== "project") return { area: null, project: null };
  return at["above"] === "project"
    ? { area: String(at["grand"]), project: String(at["parent"]) }
    : { area: String(at["parent"]), project: null };
}

/** Whether node `id`, or the project it is in, was made by this request. */
function madeNow(tx: Tx, id: string | undefined): boolean {
  const node = id === undefined ? undefined : tx.get(SQL.node, { id });
  if (node === undefined) return false;
  if (node["created_seq"] === tx.seq) return true;
  const above = tx.get(SQL.node, { id: String(node["parent_id"]) });
  return above?.["kind"] === "project" && above["created_seq"] === tx.seq;
}

/** A patch: the task's fields set and cleared, by the tree's update. */
const patch = tool(
  "task.patch",
  (tx, op) => {
    const task = taskByKey(tx, op["task"]);
    const set: Input = {};
    for (const [key, value] of Object.entries((op["set"] ?? {}) as Input)) {
      set[TREE_FIELD[key] ?? key] = value;
    }
    // A text cleared is empty; another field, none.
    for (const key of (op["unset"] ?? []) as string[]) {
      set[TREE_FIELD[key] ?? key] = key in TREE_FIELD ? "" : null;
    }
    const said = tx.call("task.update", { task: String(task["id"]), set }) as { fields: string[] };
    taskSlot(tx, task, fieldsOf(said.fields.map((f) => TODAY[f] ?? f)));
    return said;
  },
  // Its conflicts in its fields' order: those it sets, then those it clears.
  {
    orders: (op) => [[...Object.keys(op["set"] ?? {}), ...((op["unset"] ?? []) as string[])]],
  },
);

/**
 * Text added to a task's context, without a base: two appends both land, and the field's version
 * still moves.
 */
const append = tool("task.context_append", (tx, op) => {
  const task = taskByKey(tx, op["task"]);
  const id = String(task["id"]);
  const text = String(op["text"]);
  const current = typeof task["description"] === "string" ? task["description"] : "";
  const description = current === "" ? text : `${current}\n\n${text}`;
  if (Buffer.byteLength(description, "utf8") > WRITE_LIMITS.context) {
    problem("TOO_LARGE", "The context would be larger than 64 KiB", "text");
  }
  tx.set("nodes", id, id, { description }, false);
  taskSlot(tx, task, { fields: ["context"] });
  return { task: { id } };
});

/**
 * A task filed into an area or a project, held to the base whether or not it moves. Its slot
 * names the area and project it changed; one into a group the request made says it created, as
 * the move that made it said.
 */
const move = tool("task.move", (tx, op) => {
  const task = taskByKey(tx, op["task"]);
  const id = String(task["id"]);
  const before = groupsOf(tx, id);
  tx.held("nodes", id, id, ["place"]);
  const under =
    typeof op["project"] === "string"
      ? groupNode(tx, op["project"], "project", "project")
      : typeof op["area"] === "string"
        ? groupNode(tx, op["area"], "area", "area")
        : undefined;
  const said = tx.call("task.move", { task: id, ...(under === undefined ? {} : { under }) });
  const now = groupsOf(tx, id);
  taskSlot(tx, task, {
    ...fieldsOf((["area", "project"] as const).filter((f) => before[f] !== now[f])),
    ...(madeNow(tx, under) ? { status: "created" as const } : {}),
  });
  return said;
});

/** A project made for a name, under the area the request names; its slot names it by its ID. */
const group = tool("project.create", (tx, op) => {
  const area =
    typeof op["area"] === "string" ? groupNode(tx, op["area"], "area", "area") : undefined;
  const said = tx.call("project.create", {
    ...(op["id"] === undefined ? {} : { id: op["id"] }),
    title: op["title"],
    ...(area === undefined ? {} : { under: area }),
  }) as { project: { id: string } };
  tx.say({ id: said.project.id, row: { entity: "node", id: said.project.id } });
  return said;
});

/** What a command on a task's source says: the source, and the link it made or moved. */
interface Linked {
  readonly source: { readonly id: string };
  readonly link?: { readonly id: string };
  readonly differs?: string[];
  readonly shared_with?: string[];
  readonly held_by?: string;
}

/** A command on a task's source: its slot names the source and the link's version. */
const onSource = (
  kind: "source.add" | "source.unlink" | "source.relink",
  command: string,
): Command =>
  tool(kind, (tx, op) => {
    const task = taskByKey(tx, op["task"]);
    const id = String(task["id"]);
    const said = tx.call(command, {
      on: id,
      source: op["source"],
      ...(op["link_version"] === undefined ? {} : { version: op["link_version"] }),
    }) as Linked;
    const source = said.source.id;
    tx.say({
      id: source,
      ...(said.differs === undefined ? {} : { differs: said.differs }),
      ...(said.held_by === undefined ? {} : { held_by: said.held_by }),
      ...(said.shared_with === undefined ? {} : { shared_with: said.shared_with }),
      row:
        said.link === undefined
          ? { entity: "source", id: source }
          : { entity: "link", id: said.link.id },
      task: id as Id<"t">,
      ref: refText(tx, task["ref"]),
    });
    return said;
  });

/** Whose folder an operation changes: a task, or a project by today's key. */
function folderOwner(tx: Tx, op: Input): { id: string; task?: { task: Id<"t">; ref: string } } {
  if (typeof op["task"] === "string") {
    const task = taskByKey(tx, op["task"]);
    const id = String(task["id"]);
    return { id, task: { task: id as Id<"t">, ref: refText(tx, task["ref"]) } };
  }
  return { id: groupNode(tx, String(op["project"]), "project", "project") };
}

/**
 * The owner's folder on this machine, and the folders inside the old one that move along
 * (`carry`, their owners), the rest of each path as it is. The others inside it stay, and the slot
 * says which did which.
 */
const folderSet = (kind: "task.folder_set" | "project.folder_set"): Command =>
  tool(kind, (tx, op) => {
    const owner = folderOwner(tx, op);
    const path = String(op["path"]);
    const machine = tx.request.actor.machine_id;
    const old = tx.get(SQL.folder, { owner: owner.id, machine });
    const carried = new Set((op["carry"] as string[] | undefined) ?? []);
    const os = machineOs(tx.conn, machine);
    const others =
      old === undefined || os === undefined
        ? []
        : tx.all(SQL.foldersOn, { machine }).flatMap((row) => {
            if (row["id"] === old["id"]) return [];
            const to = carriedTo(String(row["path"]), String(old["path"]), path, os);
            return to === undefined || to === row["path"] ? [] : [{ row, to }];
          });
    // The base covers every folder that moves along, so one set since is not moved unseen.
    for (const { row } of others) {
      if (carried.has(String(row["owner_id"]))) {
        tx.held("folders", String(row["id"]), String(row["owner_id"]), [...FOLDER_HELD]);
      }
    }
    const said = tx.call("folder.set", { node: owner.id, path }) as {
      folder: { id: string } | null;
    };
    const was = old?.["id"];
    const id = said.folder?.id ?? (typeof was === "string" ? was : owner.id);
    const along: InsideFolder[] = [];
    const left: InsideFolder[] = [];
    if (old !== undefined && old["path"] !== path && tx.conflicts.length === 0) {
      for (const { row, to } of others) {
        const task = row["owner_kind"] === "task";
        const named = {
          kind: task ? ("task" as const) : ("project" as const),
          owner: String(row["owner_id"]),
          ...(task ? { ref: refText(tx, row["task_ref"]) } : {}),
          from: String(row["path"]),
        };
        if (!carried.has(named.owner)) {
          left.push({ ...named, to: named.from });
          continue;
        }
        tx.set("folders", String(row["id"]), named.owner, { path: to }, false);
        along.push({ ...named, to });
      }
    }
    tx.say({
      id,
      ...owner.task,
      ...(along.length > 0 || left.length > 0
        ? { inside: { moved: along.length, along, stayed: left.length, left } }
        : {}),
      row: { entity: "folder", id },
    });
    return said;
  });

/** The owner's folder on this machine cleared: the slot names it, or the owner where none was. */
const folderClear = (kind: "task.folder_clear" | "project.folder_clear"): Command =>
  tool(kind, (tx, op) => {
    const owner = folderOwner(tx, op);
    const held = tx.get(SQL.folder, { owner: owner.id, machine: tx.request.actor.machine_id });
    const said = tx.call("folder.clear", { node: owner.id });
    const id = held === undefined ? owner.id : String(held["id"]);
    tx.say({
      id,
      ...owner.task,
      row:
        held !== undefined
          ? { entity: "folder", id }
          : owner.task === undefined
            ? { entity: "node", id }
            : { entity: "task", id },
    });
    return said;
  });

/**
 * By the names a tool's request sends them: today's operation's name, else one of its own where
 * the tree has a raw command of that name.
 */
export const TOOLS: Readonly<Record<string, Command>> = {
  "task.patch": patch,
  "task.context_append": append,
  "task.file": move,
  "project.make": group,
  "source.link": onSource("source.add", "source.add"),
  "source.unlink": onSource("source.unlink", "source.detach"),
  "source.relink": onSource("source.relink", "source.attach"),
  "task.folder_set": folderSet("task.folder_set"),
  "project.folder_set": folderSet("project.folder_set"),
  "task.folder_clear": folderClear("task.folder_clear"),
  "project.folder_clear": folderClear("project.folder_clear"),
};

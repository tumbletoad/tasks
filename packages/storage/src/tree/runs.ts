// What Open and Run record on the tree, by today's rules (write/moves.ts, write/request.ts): a
// launch and a run point at a task, start in the folder they name, and move only by an edge of
// their state machine, one compare-and-set on what the caller saw, with evidence that only grows.
// A second click on a task and an instance while a launch of it still opens gets that launch, and a
// second Run of an agent's routine while a run of it is queued or working gets that run. Their
// moves take no base: the compare-and-set guards them. A folder is a node's default one on the
// request's machine, as that machine spells it.
import type { Row } from "../driver.ts";
import type { Id } from "../ids.ts";
import { OPEN_RUN } from "../questions.ts";
import {
  carriedTo,
  FOLDER_HELD,
  FOLDER_PATH_MAX,
  folderProblem,
  machineOs,
} from "../write/folders.ts";
import {
  decodeLaunch,
  detailText,
  LAUNCH_SQL,
  newLaunchRef,
  NO_MACHINE,
  NO_REQUEST_NOTE,
  requestOrdinal,
  resumesOf,
  whereProblem,
} from "../write/launches.ts";
import {
  launchAfter,
  launchMoveProblem,
  movesElsewhere,
  runAfter,
  runMoveProblem,
} from "../write/moves.ts";
import {
  launchCreateFields,
  launchTransitionFields,
  NO_SUCH_TASK,
  runCreateFields,
  runTransitionFields,
  TASK_DELETED,
  Fields,
  type InsideFolder,
  type OpResult,
} from "../write/request.ts";
import { decodeRun, runDetailText, sortedJson } from "../write/runs.ts";
import { TREE_REPLIED_SQL } from "../questions.ts";
import {
  findNode,
  problem,
  read,
  refText,
  required,
  str,
  type Check,
  type Input,
} from "./commands.ts";
import type { Command, Tx } from "./tx.ts";

type Run = Command["run"];

const SQL = {
  machine: "SELECT 1 FROM machines WHERE id = $id",
  /** An owner's folder on a machine: its default one. */
  ownFolder:
    "SELECT * FROM folders WHERE owner_id = $owner AND machine_id = $machine AND is_default = 1 " +
    "AND deleted_at IS NULL",
  /** Every live default folder on a machine, with what its owner is. */
  foldersOn:
    "SELECT f.*, o.kind AS owner_kind, t.ref AS task_ref FROM folders f " +
    "JOIN nodes o ON o.id = f.owner_id LEFT JOIN tasks t ON t.id = o.id " +
    "WHERE f.machine_id = $machine AND f.is_default = 1 AND f.deleted_at IS NULL",
  ref: "SELECT ref FROM tasks WHERE id = $id",
  task: "SELECT n.id, n.deleted_at FROM nodes n JOIN tasks t ON t.id = n.id WHERE n.id = $id",
  /** A node a launch opens on: a task or routine, a project, or the space. */
  node: "SELECT id, deleted_at FROM nodes WHERE id = $id",
  folder: "SELECT * FROM folders WHERE id = $id",
  defaultFolder:
    "SELECT * FROM folders WHERE owner_id = $owner AND machine_id = $machine AND is_default = 1 " +
    "AND deleted_at IS NULL",
  removedFolders:
    "SELECT id FROM folders WHERE owner_id = $owner AND machine_id = $machine AND is_default = 1 " +
    "AND deleted_at IS NOT NULL",
  /** The note a launch names as its request: one of its node's, not removed. */
  request:
    "SELECT 1 FROM notes WHERE owner_id = $node AND ordinal = $ordinal AND deleted_at IS NULL",
  launch: "SELECT * FROM launches WHERE id = $id",
  run: "SELECT * FROM runs WHERE id = $id",
  authoritySince: "SELECT authority_since FROM space WHERE one = 1",
  attempts:
    "SELECT count(*) AS n FROM runs WHERE node_id = $task AND json_extract(spec, '$.due_at') = $due",
  /** The run of an agent's routine that is queued or working. */
  routineRun:
    "SELECT r.id FROM runs r JOIN routines o ON o.id = r.node_id WHERE r.node_id = $task " +
    `AND o.instance IS NOT NULL AND ${OPEN_RUN} ORDER BY r.queued_at DESC LIMIT 1`,
  /** An agent's routine's open time, once it has come, while the routine is on. */
  passed:
    "SELECT due_at FROM routines WHERE id = $task AND instance IS NOT NULL AND paused = 0 " +
    "AND due_at <= $now",
} as const;

/** The request's machine, which must have its record in the space. */
function machineOf(tx: Tx): string {
  const machine = tx.request.actor.machine_id;
  if (tx.get(SQL.machine, { id: machine }) === undefined) {
    problem(NO_MACHINE.code, NO_MACHINE.message, NO_MACHINE.field);
  }
  return machine;
}

/** The node a launch opens on, there and out of the Trash. */
function liveNode(tx: Tx, id: unknown): string {
  const node = tx.get(SQL.node, { id: String(id) });
  if (node === undefined) return problem("NOT_FOUND", NO_SUCH_TASK, "task");
  if (node["deleted_at"] !== null) problem("DELETED", TASK_DELETED, "task");
  return String(node["id"]);
}

function liveTask(tx: Tx, id: unknown): string {
  const task = tx.get(SQL.task, { id: String(id) });
  if (task === undefined) return problem("NOT_FOUND", NO_SUCH_TASK, "task");
  if (task["deleted_at"] !== null) problem("DELETED", TASK_DELETED, "task");
  return String(task["id"]);
}

/** A folder a launch or a run names: there, not removed, and on the request's machine. */
function folderOn(tx: Tx, id: unknown, machine: string): string | null {
  if (typeof id !== "string") return null;
  const wrong = whereProblem(tx.get(SQL.folder, { id }), machine, "folder");
  if (wrong !== undefined) problem(wrong.code, wrong.message, wrong.field);
  return id;
}

/** A launch or a run row as today's decoders read one: the tree names a folder, not a place. */
export const asToday = (row: Row): Row => ({ ...row, place_id: null });

// The operation keeps its input names, so a request sent again across the change of the table
// still replays: `task` names the node and `task_version` its version.
const launchCreate: Run = (tx, input) => {
  const node = liveNode(tx, input["task"]);
  const machine = machineOf(tx);
  const folder = folderOn(tx, input["folder"], machine);
  const evidence = (input["evidence"] ?? {}) as Record<string, unknown>;
  const asked = evidence["request"];
  if (asked !== undefined) {
    const ordinal = requestOrdinal(asked);
    const found = ordinal === undefined ? undefined : tx.get(SQL.request, { node, ordinal });
    if (found === undefined) {
      problem(NO_REQUEST_NOTE.code, NO_REQUEST_NOTE.message, NO_REQUEST_NOTE.field);
    }
  }
  // A second click on the same node and instance while a launch of it still opens gets that one,
  // when both continue the same agent conversation or neither does.
  const instance = String(input["instance"]);
  const resumes = resumesOf(evidence);
  const focus = tx.get(LAUNCH_SQL.focus, { node, instance, machine, resumes })?.["id"];
  if (typeof focus === "string") return { launch: { id: focus, existing: true } };
  const id = tx.newId("la");
  const reference = newLaunchRef(tx.conn, new Set(), tx.random);
  tx.create(
    "launches",
    {
      id,
      reference,
      node_id: node,
      session_id: str(input, "session") ?? null,
      instance_id: instance,
      machine_id: machine,
      route: String(input["route"]),
      folder_id: folder,
      node_version: Number(input["task_version"]),
      brief_hash: String(input["brief_hash"]),
      state: "prepared",
      reason: null,
      detail: detailText({ evidence: evidence as never, at: { prepared: tx.at } }),
      created_at: tx.at,
      updated_at: tx.at,
    },
    null,
  );
  return { launch: { id, reference } };
};

const launchTransition: Run = (tx, input) => {
  const id = String(input["launch"]);
  const row = tx.get(SQL.launch, { id }) ?? problem("NOT_FOUND", "No launch has this ID", "launch");
  const op = input as unknown as Parameters<typeof launchAfter>[1];
  const since = tx.get(SQL.authoritySince)?.["authority_since"];
  if (
    row["machine_id"] !== tx.request.actor.machine_id &&
    !movesElsewhere(row["created_seq"], since, { launch: op })
  ) {
    problem("VALIDATION_FAILED", "A launch moves only on the machine that dispatched it", "launch");
  }
  const refused = launchMoveProblem(op);
  if (refused !== undefined) problem(refused.code, refused.message, refused.field);
  const after = launchAfter(decodeLaunch(asToday(row)), op, tx.at);
  if (after === undefined) return { launch: { id } };
  if ("problem" in after)
    return problem(after.problem.code, after.problem.message, after.problem.field);
  tx.set("launches", id, null, { state: { ...after.write, updated_at: tx.at } }, false);
  return { launch: { id, state: after.write.state } };
};

const runCreate: Run = (tx, input) => {
  const task = liveTask(tx, input["task"]);
  const working = tx.get(SQL.routineRun, { task });
  if (working !== undefined) return { run: { id: String(working["id"]) } };
  const machine = machineOf(tx);
  const folder = folderOn(tx, input["folder"], machine);
  const id = tx.newId("ru");
  // A run for a routine's time carries its due time, and its attempt counts the runs for that time.
  // A run the person starts on an agent's routine is for its open time once that has come and the
  // routine is on, else an extra run, whose done is an entry of its own.
  const passed = tx.get(SQL.passed, { task, now: tx.at })?.["due_at"];
  const due =
    typeof input["due_at"] === "number"
      ? input["due_at"]
      : typeof passed === "number"
        ? passed
        : undefined;
  const attempt =
    due === undefined ? 1 : Number(tx.get(SQL.attempts, { task, due })?.["n"] ?? 0) + 1;
  // A run queued while a question waits is the reply to it: its brief quotes the question.
  const replies = tx.all(TREE_REPLIED_SQL, { task }).map((row) => String(row["id"]));
  tx.create(
    "runs",
    {
      id,
      node_id: task,
      session_id: str(input, "session") ?? null,
      instance_id: String(input["instance"]),
      machine_id: machine,
      adapter: String(input["adapter"]),
      folder_id: folder,
      request: String(input["request"]),
      spec: sortedJson({
        brief_hash: input["brief_hash"],
        permission: input["permission"],
        limits: input["limits"],
        ...(due === undefined ? {} : { due_at: due }),
        ...(replies.length === 0 ? {} : { replies }),
      }),
      attempt,
      state: "queued",
      reason: null,
      detail: runDetailText({ evidence: {}, at: { queued: tx.at } }),
      result: "{}",
      started_at: null,
      ended_at: null,
      queued_at: tx.at,
    },
    null,
  );
  return { run: { id } };
};

const runTransition: Run = (tx, input) => {
  const id = String(input["run"]);
  const row = tx.get(SQL.run, { id }) ?? problem("NOT_FOUND", "No run has this ID", "run");
  const op = input as unknown as Parameters<typeof runAfter>[1];
  const since = tx.get(SQL.authoritySince)?.["authority_since"];
  if (
    row["machine_id"] !== tx.request.actor.machine_id &&
    !movesElsewhere(row["created_seq"], since, { run: op })
  ) {
    problem("VALIDATION_FAILED", "A run moves only on the machine that runs it", "run");
  }
  const refused = runMoveProblem(op);
  if (refused !== undefined) problem(refused.code, refused.message, refused.field);
  const after = runAfter(decodeRun(asToday(row)), op, tx.at);
  if (after === undefined) return { run: { id } };
  if ("problem" in after)
    return problem(after.problem.code, after.problem.message, after.problem.field);
  tx.set("runs", id, null, { state: { ...after.write } }, false);
  return { run: { id, state: after.write.state } };
};

/** A node's default folder on the request's machine: set, or changed, as that machine spells it. */
const folderSet: Run = (tx, input) => {
  const node = findNode(tx, input["node"]);
  if (node === undefined) return problem("NOT_FOUND", "The space has nothing of that name", "node");
  if (node["deleted_at"] !== null) problem("DELETED", "That task is in the Trash", "node");
  const machine = machineOf(tx);
  const os = machineOs(tx.conn, machine);
  const path = String(input["path"]);
  const wrong = os === undefined ? "The machine's system is not known" : folderProblem(path, os);
  if (wrong !== undefined) problem("VALIDATION_FAILED", wrong, "path");
  const owner = String(node["id"]);
  const held = tx.get(SQL.defaultFolder, { owner, machine });
  if (held === undefined) {
    // A folder cleared since the caller's base is a change it has not seen.
    if (tx.request.base !== undefined) {
      for (const gone of tx.all(SQL.removedFolders, { owner, machine })) {
        if (tx.held("folders", String(gone["id"]), owner, ["deleted"])) return { folder: null };
      }
    }
    const id = tx.newId("fo");
    tx.create(
      "folders",
      { id, owner_id: owner, machine_id: machine, path, is_default: 1, created_at: tx.at },
      owner,
    );
    return { folder: { id } };
  }
  const id = String(held["id"]);
  if (tx.held("folders", id, owner, FOLDER_HELD)) return { folder: { id } };
  if (held["path"] !== path) tx.set("folders", id, owner, { path }, false);
  return { folder: { id } };
};

const folderClear: Run = (tx, input) => {
  const node = findNode(tx, input["node"]);
  if (node === undefined) return problem("NOT_FOUND", "The space has nothing of that name", "node");
  // A task in the Trash keeps its folder for its restore, as today's writer refuses the clear.
  if (node["deleted_at"] !== null) problem("DELETED", "That task is in the Trash", "node");
  const owner = String(node["id"]);
  const held = tx.get(SQL.defaultFolder, { owner, machine: tx.request.actor.machine_id });
  if (held === undefined) return { folder: null };
  const id = String(held["id"]);
  if (!tx.held("folders", id, owner, FOLDER_HELD)) {
    tx.set("folders", id, owner, { deleted: tx.at }, false);
  }
  return { folder: { id } };
};

// The checks: today's readers for a launch and a run (write/request.ts), with the folder they name
// read here; the tree names a folder where today's writer names a place.

const folderOf = (f: Fields) =>
  !f.has("folder") || f.raw("folder") === null ? null : f.id("folder", "fo");

function withFolder(
  f: Fields,
  read: (f: Fields, where: typeof folderOf) => { place: string | null },
): Input {
  const { place, ...rest } = read(f, folderOf);
  f.done();
  return { ...rest, folder: place };
}

const checkFolderSet: Check = (f) => {
  required(f, "node");
  required(f, "path");
  return read(f, {
    node: (k) => f.name(k),
    path: (k) => f.folder(k, FOLDER_PATH_MAX),
    // The owners whose folders inside the old one move along with it: the service lists every one.
    carry: (k) => {
      const list = f.raw(k);
      if (!Array.isArray(list)) {
        return f.fail("VALIDATION_FAILED", "Expected a list of owners", k);
      }
      const owners = new Fields(Object.fromEntries(list.map((v, i) => [String(i), v])), k);
      return list.map((_, i) => owners.name(String(i)));
    },
  });
};

const checkFolderClear: Check = (f) => {
  required(f, "node");
  return read(f, { node: (k) => f.name(k) });
};

/**
 * A launch's or a run's record as the service's stores write it: one slot, the record it made or
 * moved (a second click's launch still opening, `existing`). A store's request is known by the
 * operation it sent before the tree had its own commands (its fingerprint's `"plan"` and `{ops}`),
 * so one decided then and sent again is the same request; the tree names a folder where that
 * operation named a place.
 */
const recorded = (
  kind: "launch.create" | "launch.transition" | "run.create" | "run.transition",
  run: Command["run"],
): Pick<Command, "run" | "stands" | "identity"> => ({
  run: (tx, input) => {
    const said = run(tx, input) as {
      launch?: { id: string; existing?: true };
      run?: { id: string };
    };
    const entity = kind.startsWith("launch.") ? "launch" : "run";
    const id = String((said.launch ?? said.run)?.id);
    tx.say({
      id,
      row: { entity, id },
      ...(said.launch?.existing === true ? { status: "existing" as const } : {}),
    });
    return said;
  },
  stands: () => [kind],
  identity: (input) => {
    const { folder, ...rest } = input;
    const op = kind.endsWith(".create")
      ? { kind, ...rest, place: folder ?? null }
      : { kind, ...rest };
    return { entry: "plan", input: { ops: [op] } };
  },
});

export const RUNS: Readonly<Record<string, Command>> = {
  "launch.create": {
    check: (f) => withFolder(f, launchCreateFields),
    ...recorded("launch.create", launchCreate),
  },
  "launch.transition": {
    check: (f) => {
      const out = { ...launchTransitionFields(f) };
      f.done();
      return out;
    },
    ...recorded("launch.transition", launchTransition),
  },
  "run.create": {
    check: (f) => {
      const due = f.has("due_at") ? f.instant("due_at") : undefined;
      return { ...withFolder(f, runCreateFields), ...(due === undefined ? {} : { due_at: due }) };
    },
    ...recorded("run.create", runCreate),
  },
  "run.transition": {
    check: (f) => {
      const out = { ...runTransitionFields(f) };
      f.done();
      return out;
    },
    ...recorded("run.transition", runTransition),
  },
  "folder.set": { check: checkFolderSet, run: folderSet },
  "folder.clear": { check: checkFolderClear, run: folderClear },
  // A tool's request of today's operations on a node's folder, a slot each.
  "task.folder_set": { check: checkFolderSet, run: folderSetTool, ...ofFolder("task.folder_set") },
  "project.folder_set": {
    check: checkFolderSet,
    run: folderSetTool,
    ...ofFolder("project.folder_set"),
  },
  "task.folder_clear": {
    check: checkFolderClear,
    run: folderClearTool,
    ...ofFolder("task.folder_clear"),
  },
  "project.folder_clear": {
    check: checkFolderClear,
    run: folderClearTool,
    ...ofFolder("project.folder_clear"),
  },
};

/** A node's folder as a tool's request names it: a task's, or a project's. */
function ofFolder(op: string): Pick<Command, "stands" | "task"> {
  return {
    stands: () => [op],
    task: (input) => (op.startsWith("task.") ? String(input["node"]) : undefined),
  };
}

/** The node a tool's folder command names: its task, or a project, by its ID. */
function ownerId(tx: Tx, key: unknown): string {
  const node = findNode(tx, key);
  return node === undefined ? String(key) : String(node["id"]);
}

function isTask(node: unknown): node is Id<"t"> {
  return typeof node === "string" && node.startsWith("t_");
}

/** The owner a folder's slot names: a task with its reference, or a project. */
function ownerOf(tx: Tx, node: string): { task?: Id<"t">; ref?: string } {
  if (!isTask(node)) return {};
  return { task: node, ref: refText(tx, tx.get(SQL.ref, { id: node })?.["ref"]) };
}

/**
 * A node's folder on this machine set, and the folders inside the old one that move along
 * (`carry`, their owners), the rest of each path as it is; the others inside it stay. What moved
 * and what stayed, as today's result of a folder's change says it.
 */
export function setFolder(
  tx: Tx,
  owner: string,
  path: string,
  carry: readonly string[] = [],
): { id: string; inside?: NonNullable<OpResult["inside"]> } {
  const machine = tx.request.actor.machine_id;
  const old = tx.get(SQL.ownFolder, { owner, machine });
  const carried = new Set(carry);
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
  const said = tx.call("folder.set", { node: owner, path }) as { folder: { id: string } | null };
  const was = old?.["id"];
  const id = said.folder?.id ?? (typeof was === "string" ? was : owner);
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
  return {
    id,
    ...(along.length > 0 || left.length > 0
      ? { inside: { moved: along.length, along, stayed: left.length, left } }
      : {}),
  };
}

/** A folder set by a tool, as today's operation: its slot says what moved along and what stayed. */
function folderSetTool(tx: Tx, input: Input): unknown {
  const owner = ownerId(tx, input["node"]);
  const set = setFolder(
    tx,
    owner,
    String(input["path"]),
    (input["carry"] as string[] | undefined) ?? [],
  );
  const { id, inside } = set;
  tx.say({
    id,
    ...ownerOf(tx, owner),
    ...(inside === undefined ? {} : { inside }),
    row: { entity: "folder", id },
  });
  return { folder: { id: set.id } };
}

/** A folder cleared by a tool: its slot names the folder, or the owner where none was here. */
function folderClearTool(tx: Tx, input: Input): unknown {
  const owner = ownerId(tx, input["node"]);
  const held = tx.get(SQL.ownFolder, { owner, machine: tx.request.actor.machine_id });
  const said = folderClear(tx, input);
  const id = held === undefined ? owner : String(held["id"]);
  tx.say({
    id,
    ...ownerOf(tx, owner),
    row:
      held !== undefined
        ? { entity: "folder", id }
        : isTask(owner)
          ? { entity: "task", id }
          : { entity: "node", id },
  });
  return said;
}

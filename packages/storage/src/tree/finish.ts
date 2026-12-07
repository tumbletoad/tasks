// A task finished, wrapped up, reopened, moved to the Trash or brought back, each by a tool's
// command that says its slot (`TASK_LIFE`).
import type { Row, SqlValue } from "../driver.ts";
import type { Id } from "../ids.ts";
import { formatTaskRef } from "../refs.ts";
import { UNDER_PATH } from "../search/rows.ts";
import { NOT_NOW, WRITE_LIMITS, type OpResult } from "../write/request.ts";
import {
  nodesRestore,
  nodesTrash,
  problem,
  read,
  refText,
  required,
  taskByKey,
  taskReopen,
  type Check,
  type Input,
} from "./commands.ts";
import type { Command, RowEntity, Tx } from "./tx.ts";

/** What an operation's slot says, before its status and version are known. */
export type Said = Omit<OpResult, "i" | "status" | "version"> & {
  readonly status?: OpResult["status"];
  readonly after?: () => Partial<OpResult>;
  readonly row: { readonly entity: RowEntity; readonly id: string };
};

const SQL = {
  task:
    "SELECT n.id, n.title, n.parent_id, n.deleted_at, t.* FROM nodes n JOIN tasks t ON t.id = n.id " +
    "WHERE n.id = $id",
  /** Where a task is: the task it is a step of, by its reference, or its project's path. */
  under:
    "SELECT (SELECT pt.ref FROM tasks pt WHERE pt.id = n.parent_id) AS step_of, " +
    `s.ref_prefix AS prefix, ${UNDER_PATH("n.parent_id")} AS path FROM nodes n, space s ` +
    "WHERE n.id = $id",
} as const;

/** A task's row's fields in their order, as a move to the Trash holds each to the base. */
const GUARDED: readonly (readonly ["nodes" | "tasks", string])[] = [
  ["nodes", "title"],
  ["nodes", "brief"],
  ["nodes", "description"],
  ["tasks", "status"],
  ["tasks", "inbox"],
  ["tasks", "priority"],
  ["tasks", "effort"],
  ["tasks", "planned_for"],
  ["tasks", "focus"],
  ["tasks", "waiting_on"],
  ["tasks", "source_at"],
  ["tasks", "reviewed_at"],
  ["tasks", "due"],
  ["nodes", "place"],
  ["tasks", "lifecycle"],
  ["tasks", "wrap"],
  ["nodes", "deleted"],
];

/** A task by its ID and reference. */
const named = (tx: Tx, task: Row): Said => ({
  id: String(task["id"]),
  ref: refText(tx, task["ref"]),
  row: { entity: "task", id: String(task["id"]) },
});

/** The task as the whole request left it, which a finish's or a reopen's slot says. */
function finished(tx: Tx, id: string, reopened: boolean): Said {
  const now = () => tx.get(SQL.task, { id }) as Row;
  return {
    ...named(tx, now()),
    after: () => {
      const task = now();
      const wrap = task["wrap_state"];
      return {
        lifecycle: task["lifecycle"] as NonNullable<OpResult["lifecycle"]>,
        ...(reopened ? { status_key: String(task["status"]) } : {}),
        ...(!reopened && (wrap === "pending" || wrap === "wrapped") ? { wrap_state: wrap } : {}),
      };
    },
  };
}

/**
 * A task completed, or archived when `dropped`. Held to the base first: a finish from a stale
 * read is a conflict. A task finished already is left as it is with `if_active`.
 */
function finishTask(tx: Tx, op: Input, dropped: boolean): Said {
  const task = taskByKey(tx, op["task"]);
  const id = String(task["id"]);
  const fields = dropped ? ["lifecycle"] : ["lifecycle", "wrap"];
  const leftAsItIs = task["lifecycle"] !== "active" && op["if_active"] === true;
  // Read when it was a routine, a finish would end the whole task: it is answered as changed.
  if (!leftAsItIs && (tx.held("nodes", id, id, ["kind"]) || tx.held("tasks", id, id, fields)))
    return finished(tx, id, false);
  if (task["lifecycle"] !== "active" && op["if_active"] !== true) {
    problem("INVALID_TRANSITION", NOT_NOW[dropped ? "archive" : "complete"], "task");
  }
  tx.call("task.finish", {
    task: id,
    ...(dropped ? { status: "dropped" } : {}),
    ...(!dropped && op["at"] !== undefined ? { at: op["at"] } : {}),
    ...(dropped && op["reason"] !== undefined ? { reason: op["reason"] } : {}),
    ...(op["subtasks"] === undefined ? {} : { subtasks: op["subtasks"] }),
  });
  return finished(tx, id, false);
}

/**
 * A finished task's wrap-up: its outcome, and the task marked wrapped. `once`: a task wrapped
 * already is left as it is when the outcome is the same, and a conflict on its wrap-up otherwise,
 * whatever the base.
 */
function wrapUpTask(tx: Tx, op: Input): Said {
  const task = taskByKey(tx, op["task"]);
  const id = String(task["id"]);
  const outcome = typeof op["outcome"] === "string" ? op["outcome"] : undefined;
  const once = op["once"] === true;
  tx.done.add(id);
  // A finish a base held back leaves the task open: the request is a conflict, its wrap-up's too.
  if (tx.conflicts.length > 0) {
    tx.held("tasks", id, id, ["wrap"]);
    return named(tx, task);
  }
  if (task["lifecycle"] === "active") problem("INVALID_TRANSITION", NOT_NOW.wrapUp, "task");
  const wrapped = task["wrap_state"] === "wrapped";
  const same = outcome === undefined || outcome === task["outcome"];
  if (once && wrapped && !same) tx.clash("tasks", id, id, "wrap");
  else if (!(once && wrapped)) {
    const wrap: Record<string, SqlValue> = {
      wrap_state: "wrapped",
      wrapped_at: tx.at,
      wrapped_by: tx.author,
    };
    if (outcome !== undefined) wrap["outcome"] = outcome;
    tx.set("tasks", id, id, { wrap });
  }
  return named(tx, task);
}

/**
 * A finished task open again, held to the base. Undo finds one in the Trash too, so the reopen
 * itself says why it keeps the step.
 */
function reopenTask(tx: Tx, op: Input): Said {
  const task = taskByKey(tx, op["task"], "task", tx.history);
  const id = String(task["id"]);
  if (tx.held("tasks", id, id, ["lifecycle", "wrap"])) return finished(tx, id, true);
  if (task["lifecycle"] === "active") problem("INVALID_TRANSITION", NOT_NOW.reopen, "task");
  taskReopen(tx, { task: id });
  return finished(tx, id, true);
}

/** Where a restored task is back: under a task, in a project by its path, or neither. */
function backOf(tx: Tx, id: string): NonNullable<OpResult["back"]> {
  const task = tx.get(SQL.task, { id }) as Row;
  const at = tx.get(SQL.under, { id });
  const step = at?.["step_of"];
  const path = at?.["path"];
  const under =
    typeof step === "number"
      ? formatTaskRef(String(at?.["prefix"]), step)
      : typeof path === "string"
        ? path
        : undefined;
  return {
    lifecycle: task["lifecycle"] as NonNullable<OpResult["back"]>["lifecycle"],
    status: String(task["status"]),
    inbox: task["inbox"] === 1,
    ...(under === undefined ? {} : { under }),
  };
}

/**
 * A task moved to the Trash, as the person saw it: every field of its row held to the base, in
 * its order. Or brought back, by itself or by the change that moved it there, with what that
 * change took below it and above it: each of those is back by this request, whichever of them an
 * operation named.
 */
function trashTask(tx: Tx, op: Input, restore: boolean): Said {
  const task = taskByKey(tx, op["task"], "task", true);
  const id = String(task["id"]);
  if (!restore && task["deleted_at"] === null) {
    for (const [entity, field] of GUARDED) tx.held(entity, id, id, [field]);
  }
  if (restore && tx.restored.has(id)) {
    return { ...named(tx, task), task: id as Id<"t">, status: "updated", back: backOf(tx, id) };
  }
  const change = restore && typeof op["change"] === "string" ? op["change"] : undefined;
  const said = (restore ? nodesRestore : nodesTrash)(tx, {
    task: id,
    ...(change === undefined ? {} : { change }),
    ...(restore && op["paused"] === false ? { paused: false } : {}),
  }) as {
    tasks: number;
    restored?: string[];
    later?: true;
    held_links?: { source: Id<"s">; by: string }[];
    along?: { steps: number; pages: number };
  };
  const back = restore && said.tasks > 0;
  if (change !== undefined) for (const one of said.restored ?? []) tx.restored.add(one);
  return {
    ...named(tx, task),
    task: id as Id<"t">,
    ...(back ? { status: "updated" as const } : {}),
    ...(said.later === true ? { later: true as const } : {}),
    ...(said.held_links === undefined ? {} : { held_links: said.held_links }),
    ...(said.tasks > 0 && said.along !== undefined ? { along: said.along } : {}),
    ...(back ? { back: backOf(tx, id) } : {}),
  };
}

/** A tool's command for operation `op`: it says its slot, and names the task it is on. */
function onTask(
  op: string,
  run: (tx: Tx, input: Input) => Said,
  check: Check,
  trashed = false,
): Command {
  return {
    check,
    run: (tx, input) => {
      const said = run(tx, input);
      tx.say(said);
      return said;
    },
    stands: () => [op],
    task: (input) => (typeof input["task"] === "string" ? input["task"] : undefined),
    ...(trashed ? { trashed: true } : {}),
  };
}

const TEXT = { chars: 60_000 } as const;

const checkFinish: Check = (f) => {
  required(f, "task");
  return read(f, {
    task: (k) => f.name(k),
    at: (k) => f.instant(k),
    reason: (k) => f.text(k, TEXT),
    subtasks: (k) => f.oneOf(k, ["only", "all"]),
    if_active: (k) => f.boolean(k),
  });
};

/** A restore's: Undo of the Trash brings a routine back as it was, not paused (`paused: false`). */
const checkRestore: Check = (f) => {
  required(f, "task");
  return read(f, {
    task: (k) => f.name(k),
    reason: (k) => f.text(k, TEXT),
    change: (k) => f.id(k, "op"),
    paused: (k) => f.boolean(k),
  });
};

const checkWrapUp: Check = (f) => {
  required(f, "task");
  return read(f, {
    task: (k) => f.name(k),
    outcome: (k) => f.text(k, { bytes: WRITE_LIMITS.outcome }),
    once: (k) => f.boolean(k),
  });
};

const checkTask: Check = (f) => {
  required(f, "task");
  return read(f, {
    task: (k) => f.name(k),
    reason: (k) => f.text(k, TEXT),
    change: (k) => f.id(k, "op"),
  });
};

/** A tool's commands, each named as the operation it stands for, a slot each. */
export const TASK_LIFE: Readonly<Record<string, Command>> = {
  "task.complete": onTask("task.complete", (tx, op) => finishTask(tx, op, false), checkFinish),
  "task.archive": onTask("task.archive", (tx, op) => finishTask(tx, op, true), checkFinish),
  "task.wrap_up": onTask("task.wrap_up", wrapUpTask, checkWrapUp),
  "task.reopen": onTask("task.reopen", reopenTask, checkTask),
  "task.delete": onTask("task.delete", (tx, op) => trashTask(tx, op, false), checkTask, true),
  "task.restore": onTask("task.restore", (tx, op) => trashTask(tx, op, true), checkRestore, true),
};

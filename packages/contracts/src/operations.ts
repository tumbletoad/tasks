// The storage operation kinds an entry may declare in `ops`, who may emit each one and the
// grant scopes an entry that emits it may require. The registry
// check reads this table: an unknown kind fails, and an agent-allowed entry can never declare a
// kind that is the user's alone or that its exposure keeps for the user.
import type { Scope } from "./define.ts";

/**
 * Who may emit an operation kind.
 * - `agent`: agents and the user.
 * - `user`: the user only.
 * - `system`: the service itself, never through an entry.
 */
type OpClass = "agent" | "user" | "system";

export interface OpSpec {
  readonly class: OpClass;
  /** The scopes an entry that emits it may require. Empty for `system`. */
  readonly scopes: readonly Scope[];
  /**
   * The writer always requires `base`: the operation changes existing fields. False when
   * the precondition is conditional, such as a link version or a base, or a base only when a
   * place exists. The handler checks those.
   */
  readonly base: boolean;
  /** Launching agents, runs and routines belong to the user. */
  readonly r7?: true;
  /**
   * Never a step on Undo, whatever rows it writes: a setting, an Undo or a Redo, a launch or a run.
   * Storage does not mark its commit, and an entry that emits only such kinds answers no `step`.
   */
  readonly outsideUndo?: true;
}

const WRITE: readonly Scope[] = ["space:write"];

const agent = (base: boolean): OpSpec => ({ class: "agent", scopes: WRITE, base });
const user = (): OpSpec => ({ class: "user", scopes: WRITE, base: false });
const r7 = (...scopes: Scope[]): OpSpec => ({
  class: "user",
  scopes,
  base: false,
  r7: true,
  outsideUndo: true,
});

/**
 * Every operation kind, by exact name. A key ending in `.*` is a family that launching owns: every
 * kind under it has the family's spec. A later step that adds a kind adds it here.
 */
const OPERATIONS: Readonly<Record<string, OpSpec>> = {
  "task.create": agent(false),
  "task.patch": agent(true),
  "task.context_append": agent(false),
  "task.move": agent(true),
  "task.complete": agent(true),
  "task.wrap_up": agent(true),
  "task.reopen": agent(true),
  "task.archive": agent(true),
  "task.delete": agent(true),
  // A base, or the change it restores, whose tombstone the task must still hold.
  "task.restore": agent(false),
  "note.add": agent(false),
  // The person corrects, retracts and puts back a note, and corrects a log entry: agents never
  // rewrite or take back what someone else wrote.
  "note.patch": { class: "user", scopes: WRITE, base: true },
  "note.delete": { class: "user", scopes: WRITE, base: true },
  "note.restore": { class: "user", scopes: WRITE, base: true },
  // The same on a space on the new storage, also on a project, the space or a page: the tree's own.
  "note.edit": { class: "user", scopes: WRITE, base: true },
  "note.remove": { class: "user", scopes: WRITE, base: true },
  "note.put_back": { class: "user", scopes: WRITE, base: true },
  "log.add": agent(false),
  "log.patch": { class: "user", scopes: WRITE, base: true },
  // A link version for a revival.
  "source.add": agent(false),
  // A link version or a base.
  "source.unlink": agent(false),
  "source.relink": agent(false),
  // A base only when the owner already has a folder on the request's machine.
  "project.folder_set": agent(false),
  "project.folder_clear": agent(false),
  "task.folder_set": agent(false),
  "task.folder_clear": agent(false),
  "area.patch": agent(true),
  "area.move": agent(true),
  "area.archive": agent(true),
  "area.unarchive": agent(true),
  "project.create": agent(false),
  "project.patch": agent(true),
  "project.move": agent(true),
  "project.archive": agent(true),
  "project.unarchive": agent(true),
  // Subtasks on a space on the new storage: the tree's own commands.
  "tasks.add": agent(false),
  // A project's name on a space on the new storage.
  "project.set": agent(true),
  // Pages and a node's texts (step 1). An edit, an append, a move and the Trash need no base:
  // an edit applies while its old words stand. A set replaces a text whole, against a base.
  "page.create": agent(false),
  "page.edit": agent(false),
  "page.append": agent(false),
  "page.set": agent(true),
  "page.move": agent(false),
  "page.trash": agent(false),
  "page.restore": agent(false),
  // On a space on the new storage, the tree's own: a link from a node to a page or a source
  // elsewhere, and a source moved to the node it belongs on. The person removes a source nothing
  // else holds, and puts it back; write_page refuses both to an agent, which takes a source off
  // where it is held.
  "link.add": agent(false),
  "link.remove": agent(false),
  "source.move": agent(false),
  "source.remove": agent(true),
  "source.put_back": agent(true),
  "node.set": agent(true),
  // The person's standing instruction for every task below: the writer refuses it from others too.
  "node.instruct": { class: "user", scopes: WRITE, base: true },
  // A routine you do: agents set it and pause it by `repeat`; its times and its end are the
  // person's. An agent marks the time of its own run of an agent's routine: the writer holds it
  // to that.
  "routine.set": agent(false),
  "routine.pause": agent(false),
  "routine.resume": user(),
  "routine.done": agent(false),
  "routine.skip": user(),
  "routine.finish": user(),
  "routine.reopen": user(),
  "routine.to_task": user(),
  // Agents write only keys whose declaration lists them.
  "pref.set": { class: "agent", scopes: ["space:write"], base: true, outsideUndo: true },
  undo: { ...user(), outsideUndo: true },
  redo: { ...user(), outsideUndo: true },
  // The user's alone.
  "launch.*": r7("launch:open", "launch:run"),
  // The run record, written only through the execution store, as a launch's is.
  "run.create": r7("launch:run"),
  "run.transition": r7("launch:run"),
  "machine.register": { class: "system", scopes: [], base: false },
  // An agent actor joins a space on its first act: the writer's own commit.
  "actor.register": { class: "system", scopes: [], base: false },
};

/** The spec of an operation kind, by exact name, then by its family. */
export function opSpec(kind: string): OpSpec | undefined {
  if (kind.includes("*")) return undefined;
  if (Object.hasOwn(OPERATIONS, kind)) return OPERATIONS[kind];
  const dot = kind.indexOf(".");
  if (dot <= 0) return undefined;
  const family = `${kind.slice(0, dot)}.*`;
  return Object.hasOwn(OPERATIONS, family) ? OPERATIONS[family] : undefined;
}

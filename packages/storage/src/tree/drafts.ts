// New tasks from drafts, as today's `task.create` with its own log and sources made them: a draft
// that finds a task by its sources' keys takes nothing but what that rule allows, and the groups it
// would go in are made only for a draft that is added. `createDraft` is one draft of the tree's
// command for a block of drafts (`tasks.draft`), which reserves every slot from its input before
// anything runs.
import type { Row } from "../driver.ts";
import type { Id } from "../ids.ts";
import { formatEntryRef } from "../refs.ts";
import { Fields, RequestProblem, type TaskLifecycle } from "../write/request.ts";
import { FOLDER_PATH_MAX } from "../write/folders.ts";
import {
  draftFields,
  keysOf,
  matchOf,
  read,
  refText,
  required,
  taskByKey,
  TITLE,
  type Check,
  type Input,
} from "./commands.ts";
import { TreeProblem } from "./fields.ts";
import type { Said } from "./finish.ts";
import { setFolder } from "./runs.ts";
import type { Command, Tx } from "./tx.ts";

const SQL = {
  task:
    "SELECT n.id, n.title, n.parent_id, n.deleted_at, t.* FROM nodes n JOIN tasks t ON t.id = n.id " +
    "WHERE n.id = $id",
  newestLog:
    "SELECT id, ordinal FROM notes WHERE owner_id = $owner AND body = $body AND deleted_at IS NULL " +
    "ORDER BY ordinal DESC LIMIT 1",
} as const;

/** What the tree's `source.add` says of a source a draft took. */
interface Added {
  readonly source: { readonly id: string };
  readonly link?: { readonly id: string };
  readonly differs?: string[];
  readonly shared_with?: string[];
  readonly held_by?: string;
}

/** A draft: its own fields in the tree's names, with its log entry and its sources. */
interface Draft {
  /** The draft for `tasks.add`: an ID, a title, `under` its group, its fields, `on_existing`. */
  readonly draft: Input;
  readonly log?: string;
  readonly sources: readonly Input[];
}

/** The slots one draft's parts answer in: its create, its log, each source. */
interface DraftSlots {
  readonly create: number;
  readonly log?: number;
  readonly sources: readonly number[];
}

/** What one draft says in its slots, and the task it found when it matched one. */
interface DraftSaid {
  readonly create: Said;
  readonly log?: Said;
  readonly sources: readonly Said[];
  readonly matched?: { readonly task: string; readonly follows: boolean };
}

const named = (tx: Tx, task: Row): Said => ({
  id: String(task["id"]),
  ref: refText(tx, task["ref"]),
  row: { entity: "task", id: String(task["id"]) },
});

/**
 * One draft: its groups made (`make`) only when it does not find its task by its sources' keys,
 * then the tree's `tasks.add`. A match takes the draft's log while it is open and has none the
 * same, and its sources when the draft says so; each part is its own slot's change. A refusal
 * names the draft's field, without the list it came in.
 */
function createDraft(
  tx: Tx,
  { draft, log, sources }: Draft,
  slots: DraftSlots,
  make: () => void,
): DraftSaid {
  const found = matchOf(tx, keysOf(sources), draft["on_existing"]).match;
  if (found === undefined) make();
  const now = tx.op;
  tx.op = slots.create;
  let said: { tasks: Row[] };
  try {
    said = tx.call("tasks.add", {
      tasks: [
        {
          ...draft,
          ...(log === undefined ? {} : { log }),
          ...(sources.length > 0 ? { sources } : {}),
        },
      ],
    }) as { tasks: Row[] };
  } catch (error) {
    // A refusal is the draft's own: its create's slot, whatever slot the block began in, and its
    // field without the list it came in, whether its check or its run refused it.
    if (error instanceof RequestProblem) {
      const { problem } = error;
      const field =
        problem.field?.startsWith("tasks.0.") === true ? problem.field.slice(8) : problem.field;
      throw new RequestProblem(
        { ...problem, ...(field === undefined ? {} : { field }), op: problem.op ?? slots.create },
        error.conflicts,
      );
    }
    if (error instanceof TreeProblem) error.op ??= slots.create;
    if (error instanceof TreeProblem && error.field?.startsWith("tasks.0.") === true) {
      const moved = new TreeProblem(
        error.code,
        error.message,
        error.field.slice("tasks.0.".length),
      );
      Object.assign(moved, { data: error.data, op: error.op });
      throw moved;
    }
    throw error;
  } finally {
    tx.op = now;
  }
  const made = said.tasks[0] as Row;
  const task = tx.get(SQL.task, { id: String(made["id"]) }) as Row;
  const exists = made["status"] === "exists";
  const base = named(tx, task);
  const ref = refText(tx, task["ref"]);
  const on = String(task["id"]) as Id<"t">;
  let logSaid: Said | undefined;
  if (log !== undefined && slots.log !== undefined) {
    const status =
      made["log_added"] === true
        ? "created"
        : !exists || found?.follows === true
          ? "unchanged"
          : "existing";
    const entry = tx.get(SQL.newestLog, { owner: on, body: log });
    // The draft's log is its own slot's change, as today's rows say it.
    if (entry !== undefined) tx.retag("notes", String(entry["id"]), slots.log);
    logSaid = {
      id: typeof entry?.["id"] === "string" ? entry["id"] : on,
      task: on,
      ref,
      ...(entry === undefined ? {} : { entry: formatEntryRef("log", Number(entry["ordinal"])) }),
      row: entry === undefined ? base.row : { entity: "note", id: String(entry["id"]) },
      status,
    };
  }
  // Each source is its own slot's change. One a match did not take is left out.
  const added = (made["sources"] as Added[] | undefined) ?? [];
  const sourcesSaid = slots.sources.map((at, k): Said => {
    const one = added[k];
    if (one === undefined) return { id: on, task: on, ref, row: base.row, status: "existing" };
    tx.retag("sources", one.source.id, at);
    if (one.link !== undefined) tx.retag("links", one.link.id, at);
    return {
      id: one.source.id,
      ...(one.differs === undefined ? {} : { differs: one.differs }),
      ...(one.held_by === undefined ? {} : { held_by: one.held_by }),
      ...(one.shared_with === undefined ? {} : { shared_with: one.shared_with }),
      row:
        one.link === undefined
          ? { entity: "source", id: one.source.id }
          : { entity: "link", id: one.link.id },
      task: on,
      ref,
    };
  });
  const create: Said = exists
    ? {
        ...base,
        status: "existing",
        task: on,
        matched_by: "source_key",
        lifecycle: task["lifecycle"] as TaskLifecycle,
        ...(found?.ambiguous === undefined ? {} : { ambiguous: made["ambiguous"] as string[] }),
      }
    : base;
  return {
    create,
    ...(logSaid === undefined ? {} : { log: logSaid }),
    sources: sourcesSaid,
    ...(exists ? { matched: { task: on, follows: found?.follows === true } } : {}),
  };
}

/** A new group of a block: its slot, its title and the group it is in, made when a draft needs it. */
interface Group {
  readonly slot: number;
  readonly title: string;
  readonly under: string | undefined;
  made: boolean;
}

/** Makes group `key` of the block and the new groups above it, each as its own slot's change. */
function makeGroup(tx: Tx, groups: ReadonlyMap<string, Group>, key: unknown): void {
  const group = typeof key === "string" ? groups.get(key) : undefined;
  if (group === undefined || group.made) return;
  makeGroup(tx, groups, group.under);
  const now = tx.op;
  tx.op = group.slot;
  tx.call("project.create", {
    id: key,
    title: group.title,
    ...(group.under === undefined ? {} : { under: group.under }),
  });
  group.made = true;
  tx.op = now;
}

const listOf = (input: Input, key: string): Input[] =>
  Array.isArray(input[key]) ? (input[key] as Input[]) : [];

/** The draft block's parts, in their slots' order: groups, each draft's, then folders. */
function stands(input: Input): string[] {
  return [
    ...listOf(input, "groups").map(() => "project.create"),
    ...listOf(input, "drafts").flatMap((d) => [
      "task.create",
      ...(typeof d["log"] === "string" ? ["log.add"] : []),
      ...listOf(d, "sources").map(() => "source.add"),
    ]),
    ...listOf(input, "folders").map(() => "task.folder_set"),
  ];
}

/**
 * A block of drafts as a tool's request sends it: every slot reserved from its input. A group is
 * made when a draft that is added needs it, else by itself when no draft or group names it; a
 * draft that matched leaves its groups unmade, takes what its rule allows, and its folder is left
 * as it is.
 */
const draftBlock: Command["run"] = (tx, input) => {
  // The block's slots follow those of the commands before it in the request.
  let slot = tx.op ?? 0;
  const groups = new Map<string, Group>();
  for (const g of listOf(input, "groups")) {
    const under = typeof g["under"] === "string" ? g["under"] : undefined;
    groups.set(String(g["id"]), { slot: slot++, title: String(g["title"]), under, made: false });
  }
  // The groups a draft or another group names: one named by a draft that matched stays unmade.
  const naming = new Set<string>(
    [...groups.values()].flatMap((g) => (g.under === undefined ? [] : [g.under])),
  );
  const matched = new Map<string, string>();
  for (const d of listOf(input, "drafts")) {
    const draft = (d["draft"] ?? {}) as Input;
    if (typeof draft["under"] === "string") naming.add(draft["under"]);
    const log = typeof d["log"] === "string" ? d["log"] : undefined;
    const sources = listOf(d, "sources");
    const slots: DraftSlots = {
      create: slot++,
      ...(log === undefined ? {} : { log: slot++ }),
      sources: sources.map(() => slot++),
    };
    const said = createDraft(
      tx,
      { draft, ...(log === undefined ? {} : { log }), sources },
      slots,
      () => {
        makeGroup(tx, groups, draft["under"]);
      },
    );
    if (said.matched !== undefined && typeof draft["id"] === "string") {
      matched.set(draft["id"], said.matched.task);
    }
    sayAt(tx, slots.create, said.create);
    if (slots.log !== undefined && said.log !== undefined) sayAt(tx, slots.log, said.log);
    slots.sources.forEach((at, k) => {
      const one = said.sources[k];
      if (one !== undefined) sayAt(tx, at, one);
    });
  }
  for (const f of listOf(input, "folders")) {
    const at = slot++;
    const now = tx.op;
    tx.op = at;
    const on = matched.get(String(f["task"]));
    const task = taskByKey(tx, on ?? f["task"]);
    const id = String(task["id"]);
    if (on !== undefined) {
      // A draft that matched leaves the found task's folder as it is.
      tx.say({ ...named(tx, task), task: id as Id<"t">, status: "existing" });
    } else {
      const { id: folder, inside } = setFolder(tx, id, String(f["path"]), []);
      tx.say({
        id: folder,
        task: id as Id<"t">,
        ref: refText(tx, task["ref"]),
        ...(inside === undefined ? {} : { inside }),
        row: { entity: "folder", id: folder },
      });
    }
    tx.op = now;
  }
  // A group no draft or group names was asked for itself.
  for (const [key, group] of groups) {
    if (!group.made && !naming.has(key)) makeGroup(tx, groups, key);
  }
  for (const [key, group] of groups) {
    sayAt(tx, group.slot, {
      id: key,
      row: { entity: "node", id: key },
      status: group.made ? "created" : "unchanged",
    });
  }
  return { drafts: matched.size };
};

/** Says `said` in slot `at`. */
function sayAt(tx: Tx, at: number, said: Said): void {
  const now = tx.op;
  tx.op = at;
  tx.say(said);
  tx.op = now;
}

/**
 * One draft of a block, held to the one reader of a draft (`tasks.add`'s) at its create's slot, so
 * a refusal names the draft's own field, and its sources' keys are normalised before the block
 * decides anything by them.
 */
function checkedDraft(d: Fields, slot: number): Draft {
  required(d, "draft");
  const parts = read(d, {
    draft: (x) => {
      d.sub(x);
      return d.raw(x);
    },
    log: (x) => d.raw(x),
    sources: (x) => d.raw(x),
  });
  const whole: Input = {
    ...(parts["draft"] as Input),
    ...(parts["log"] === undefined ? {} : { log: parts["log"] }),
    ...(parts["sources"] === undefined ? {} : { sources: parts["sources"] }),
  };
  const { log, sources, ...draft } = draftFields(new Fields(whole, "", slot));
  return {
    draft,
    ...(typeof log === "string" ? { log } : {}),
    sources: Array.isArray(sources) ? (sources as Input[]) : [],
  };
}

/**
 * A block's parts: its new projects, 1 to 25 drafts, and the folders of those that keep one. Each
 * draft is checked at its own slot, which follows the new projects' and the drafts' before it.
 */
const checkBlock: Check = (f) => {
  required(f, "drafts");
  const groups = f.has("groups")
    ? f.each("groups", 25).map((g) => {
        required(g, "id");
        required(g, "title");
        return read(g, {
          id: (x) => g.id(x, "p"),
          title: (x) => g.text(x, TITLE),
          under: (x) => g.name(x),
        });
      })
    : [];
  const list = f.each("drafts", 25);
  if (list.length === 0) f.fail("VALIDATION_FAILED", "Expected 1 to 25 drafts", "drafts");
  let slot = (f.op ?? 0) + groups.length;
  const drafts = list.map((d) => {
    const one = checkedDraft(d, slot);
    slot += 1 + (one.log === undefined ? 0 : 1) + one.sources.length;
    return one;
  });
  const folders = f.has("folders")
    ? f.each("folders", 25).map((o) => {
        required(o, "task");
        required(o, "path");
        return read(o, {
          task: (x) => o.name(x),
          path: (x) => o.folder(x, FOLDER_PATH_MAX),
        });
      })
    : [];
  f.done();
  return { groups, drafts, folders };
};

export const DRAFTS: Readonly<Record<string, Command>> = {
  "tasks.draft": { check: checkBlock, run: draftBlock, stands },
};

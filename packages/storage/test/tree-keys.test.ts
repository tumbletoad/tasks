// Every command of the tree reads a key that names a row exactly as given: a reference pasted with
// a control character in it, or a line break at its end, names no row, never the row its cleaned
// form would name. The test walks the registry: each command checks a working sample, every key
// its check reads is found, and that key is sent again spoiled, on a space where the cleaned key
// names a real row, which stays untouched. Fixture text only.
import { afterAll, describe, expect, test } from "vitest";
import { COMMANDS } from "../src/tree/registry.ts";
import { Fields } from "../src/write/request.ts";
import { checkedDriver, tempFolders } from "./space-helpers.ts";
import { openTree, type TreeFixture } from "./tree-helpers.ts";

const temp = tempFolders("tree-keys");
afterAll(temp.cleanup);

const HASH = "a1b2c3d4".repeat(8);
const ZONE = "Europe/Amsterdam";
const LIMITS = { max_turns: 50, wall_ms: 1_800_000, idle_ms: 600_000 };
const RUN = {
  instance: "codex-work",
  adapter: "codex",
  folder: null,
  request: "Check the export",
  brief_hash: HASH,
  permission: "full-access",
  limits: LIMITS,
};

/** The rows a sample names, made on a new space. */
interface Rows {
  task: string;
  ref: string;
  other: string;
  done: string;
  trashed: string;
  home: string;
  garden: string;
  page: string;
  source: string;
  routine: string;
  agentRoutine: string;
  occurrence: string;
  held: string;
  launch: string;
  run: string;
  runVersion: number;
  /** A folder as the space's machine spells one. */
  folder: (name: string) => string;
}

type Input = Record<string, unknown>;

function made(fx: TreeFixture, command: string, input: Input): Input {
  const result = fx.send(command, input);
  if (result.status !== "applied") {
    throw new Error(`${command} for the fixture: ${JSON.stringify(result.error)}`);
  }
  return result.result as Input;
}

/** The ID of the row a command's answer names under `key`. */
const idOf = (said: Input, key: string): string => {
  const id = (said[key] as Input | undefined)?.["id"];
  return typeof id === "string" ? id : "";
};

function seed(fx: TreeFixture): Rows {
  const tasks = made(fx, "tasks.add", {
    tasks: [{ title: "Fix the gate" }, { title: "Paint the fence" }, { title: "Plant bulbs" }],
  }).tasks as { id: string; ref: string }[];
  const [task, other, done] = tasks.map((t) => t.id) as [string, string, string];
  const trashed =
    (made(fx, "tasks.add", { tasks: [{ title: "Old plan" }] }).tasks as { id: string }[])[0]?.id ??
    "";
  made(fx, "task.delete", { task: trashed });
  made(fx, "task.finish", { task: done });
  const home = idOf(made(fx, "project.create", { title: "Home" }), "project");
  const garden = idOf(made(fx, "project.create", { title: "Garden", under: home }), "project");
  const page = idOf(
    made(fx, "page.create", { on: home, title: "Passport", body: "Bring a photo." }),
    "page",
  );
  made(fx, "note.add", { task, body: "Ask about paint" });
  const source = idOf(
    made(fx, "source.add", {
      on: task,
      source: { key: "fixture:s1", kind: "ticket", title: "Ticket" },
    }),
    "source",
  );
  const held = idOf(
    made(fx, "source.add", {
      on: home,
      source: { key: "fixture:h1", kind: "ticket", title: "Deed" },
    }),
    "source",
  );
  const routine = idOf(
    made(fx, "routine.set", { title: "Water the plants", rule: "FREQ=WEEKLY;BYDAY=SA", tz: ZONE }),
    "routine",
  );
  made(fx, "routine.done", { routine });
  const occurrence = String(
    fx.conn.prepare("SELECT id FROM occurrences ORDER BY rowid LIMIT 1").get()?.["id"],
  );
  const agentRoutine = idOf(
    made(fx, "routine.set", {
      title: "Read the mail",
      rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      instance: "codex-work",
      instruction: "Read the new mail into tasks.",
    }),
    "routine",
  );
  const launch = idOf(
    made(fx, "launch.create", {
      task,
      instance: "codex-work",
      route: "terminal",
      folder: null,
      task_version: 3,
      brief_hash: HASH,
    }),
    "launch",
  );
  const run = idOf(made(fx, "run.create", { ...RUN, task }), "run");
  const runVersion = Number(
    fx.conn.prepare("SELECT version FROM runs WHERE id = $id").get({ id: run })?.["version"],
  );
  const ref = tasks[0]?.ref ?? "";
  return {
    task,
    ref,
    other,
    done,
    trashed,
    home,
    garden,
    page,
    source,
    routine,
    agentRoutine,
    occurrence,
    held,
    launch,
    run,
    runVersion,
    folder: (name) =>
      fx.conn.prepare("SELECT os FROM machines LIMIT 1").get()?.["os"] === "windows"
        ? `C:${String.fromCharCode(92)}srv${String.fromCharCode(92)}${name}`
        : `/srv/${name}`,
  };
}

/**
 * A working input of each registered command, by the rows of a new space. A command that names
 * no row by a key still has one, so a key it comes to read is found.
 */
const SAMPLES: Readonly<Record<string, (r: Rows) => Input>> = {
  "tasks.add": (r) => ({ tasks: [{ title: "Oil the hinge", under: r.task }] }),
  "tasks.draft": (r) => ({
    drafts: [{ draft: { title: "Oil the hinge", under: r.garden }, sources: [] }],
  }),
  "task.patch": (r) => ({ task: r.ref, set: { title: "Mend the gate" } }),
  "task.move": (r) => ({ task: r.task, under: r.home }),
  "task.file": (r) => ({ task: r.task, under: r.garden }),
  "task.context_append": (r) => ({ task: r.ref, text: "Two coats" }),
  "task.finish": (r) => ({ task: r.task }),
  "task.complete": (r) => ({ task: r.ref }),
  "task.archive": (r) => ({ task: r.ref }),
  "task.wrap_up": (r) => ({ task: r.done, outcome: "Planted" }),
  "task.reopen": (r) => ({ task: r.done }),
  "task.delete": (r) => ({ task: r.ref }),
  "task.restore": (r) => ({ task: r.trashed }),
  "note.add": (r) => ({ task: r.ref, body: "Bring nails" }),
  "note.edit": (r) => ({ task: r.ref, ordinal: 1, body: "Ask about the colour" }),
  "note.remove": (r) => ({ task: r.ref, ordinal: 1 }),
  "note.put_back": (r) => ({ task: r.ref, ordinal: 1 }),
  "project.create": (r) => ({ title: "Shed", under: r.home }),
  "project.make": (r) => ({ title: "Shed", under: r.home }),
  "project.set": (r) => ({ project: r.garden, title: "Yard" }),
  "project.move": (r) => ({ project: r.garden }),
  "project.archive": (r) => ({ project: r.garden }),
  "project.unarchive": (r) => ({ project: r.garden }),
  "projects.refresh_names": () => ({}),
  "page.create": (r) => ({ on: r.garden, title: "Seeds", body: "Sow in spring." }),
  "page.edit": (r) => ({ page: r.page, old: "a photo", new: "two photos" }),
  "page.append": (r) => ({ page: r.page, text: "Ask for a receipt." }),
  "page.set": (r) => ({ page: r.page, title: "Passports" }),
  "page.move": (r) => ({ page: r.page, on: r.garden }),
  "page.trash": (r) => ({ page: r.page }),
  "page.restore": (r) => ({ page: r.page }),
  "node.set": (r) => ({ node: r.home, description: "The house." }),
  "node.instruct": (r) => ({ node: r.home, text: "Never mail the council." }),
  "source.add": (r) => ({ on: r.other, source: { key: "fixture:s2", kind: "ticket", title: "T" } }),
  "source.link": (r) => ({ on: r.ref, source: { key: "fixture:s2", kind: "ticket", title: "T" } }),
  "source.unlink": (r) => ({ on: r.ref, source: r.source }),
  "source.relink": (r) => ({ on: r.ref, source: r.source }),
  "source.move": (r) => ({ source: r.source, on: r.home }),
  "source.remove": (r) => ({ source: r.held, on: r.home }),
  "source.put_back": (r) => ({ source: r.source }),
  "link.add": (r) => ({ on: r.task, target: r.page }),
  "link.remove": (r) => ({ on: r.task, target: r.source }),
  "pref.set": () => ({ key: "tasks.dedupe_window_days", value: 7 }),
  "launch.create": (r) => ({
    task: r.other,
    instance: "codex-work",
    route: "terminal",
    folder: null,
    task_version: 3,
    brief_hash: HASH,
  }),
  "launch.transition": (r) => ({ launch: r.launch, expect: "prepared", next: "dispatching" }),
  "run.create": (r) => ({ ...RUN, task: r.other }),
  "run.transition": (r) => ({
    run: r.run,
    expect: "queued",
    expect_version: r.runVersion,
    next: "cancelled",
  }),
  "task.folder_set": (r) => ({ node: r.ref, path: r.folder("gate") }),
  "task.folder_clear": (r) => ({ node: r.ref }),
  "project.folder_set": (r) => ({ node: r.home, path: r.folder("home") }),
  "project.folder_clear": (r) => ({ node: r.home }),
  "routine.set": (r) => ({ routine: r.routine, title: "Water the lawn" }),
  "routine.pause": (r) => ({ routine: r.routine }),
  "routine.resume": (r) => ({ routine: r.routine }),
  "routine.done": (r) => ({ routine: r.routine }),
  "routine.skip": (r) => ({ routine: r.routine }),
  "routine.finish": (r) => ({ routine: r.routine }),
  "routine.reopen": (r) => ({ routine: r.routine }),
  "routine.to_task": (r) => ({ routine: r.routine }),
  "routine.back": (r) => ({ node: r.routine, kind: "routine" }),
  "row.back": (r) => ({ rows: [{ entity: "sources", id: r.source, set: { owner: r.home } }] }),
  "routine.entry": (r) => ({ entry: r.occurrence, removed: true }),
  "routine.claim": (r) => ({ routine: r.agentRoutine, run: RUN }),
};

/** Commands only Undo and Redo send: a request of its own is refused as no such command. */
const HISTORY_ONLY = new Set(["routine.back", "row.back"]);

/** How a sample is sent: a routine's time is claimed by the service, with no base. */
const more = (fx: TreeFixture, command: string) =>
  command === "routine.claim"
    ? { who: { ...fx.human, scope_id: "service:clock", origin: "system" as const }, base: null }
    : {};

/** The keys a command's check reads as names of rows, from its sample. */
function keysRead(command: string, input: Input): string[] {
  const read: string[] = [];
  const proto = Fields.prototype as unknown as Record<string, (key: string) => unknown>;
  const name = proto["name"];
  const reference = proto["reference"];
  if (name === undefined || reference === undefined) throw new Error("No readers of a key");
  proto["name"] = function (this: Fields, key: string, ...rest: unknown[]) {
    const value = (name as (...a: unknown[]) => unknown).call(this, key, ...rest);
    if (typeof value === "string") read.push(value);
    return value;
  };
  proto["reference"] = function (this: Fields, key: string) {
    const value = reference.call(this, key);
    if (typeof value === "string") read.push(value);
    return value;
  };
  try {
    COMMANDS[command]?.check(new Fields(input, ""));
  } catch {
    // A sample the check refuses is caught below, where it is sent.
  } finally {
    proto["name"] = name;
    proto["reference"] = reference;
  }
  return [...new Set(read)];
}

/** The input with every occurrence of `from` as a whole value replaced. */
function replaced(value: unknown, from: string, to: string): unknown {
  if (value === from) return to;
  if (Array.isArray(value)) return value.map((v) => replaced(v, from, to));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaced(v, from, to)]));
  }
  return value;
}

const spoiled = (key: string): string[] => [`${key.slice(0, 1)}\u0007${key.slice(1)}`, `${key}\n`];

describe("[S2.tree.keys] a key that names a row is read exactly as given, by every command", () => {
  test("every registered command has a sample", () => {
    expect(Object.keys(COMMANDS).filter((c) => SAMPLES[c] === undefined)).toEqual([]);
  });

  for (const command of Object.keys(SAMPLES)) {
    test(command, async () => {
      const fx = openTree(await checkedDriver(), temp.make(), true);
      try {
        const rows = seed(fx);
        const input = SAMPLES[command]?.(rows) ?? {};
        const keys = keysRead(command, input);
        const seq = () => Number(fx.conn.prepare("SELECT last_seq FROM space").get()?.["last_seq"]);
        for (const key of keys) {
          for (const bad of spoiled(key)) {
            const before = seq();
            const sent = fx.send(command, replaced(input, key, bad) as Input, more(fx, command));
            expect(sent.status, `${command} with ${JSON.stringify(bad)}`).not.toBe("applied");
            expect(seq(), `${command} with ${JSON.stringify(bad)} wrote`).toBe(before);
          }
        }
        // The clean key names its row and the command takes it: the spoiled one would have been
        // taken, once cleaned.
        const clean = fx.send(command, input, more(fx, command));
        if (HISTORY_ONLY.has(command)) expect(clean.error?.message).toBe("No command of that name");
        else {
          expect(["applied", "unchanged"], `${command}: ${JSON.stringify(clean.error)}`).toContain(
            clean.status,
          );
        }
      } finally {
        fx.close();
      }
    });
  }
});

describe("[S2.tree.keys] a project's path is found in the canonical form names are stored in", () => {
  test("a path typed with a decomposed accent finds its project; one with a control character or a line break finds none", async () => {
    const fx = openTree(await checkedDriver(), temp.make(), true);
    try {
      made(fx, "project.create", { title: "Caf\u00e9" });
      const seq = () => Number(fx.conn.prepare("SELECT last_seq FROM space").get()?.["last_seq"]);
      for (const bad of ["Caf\u0007\u00e9", "Caf\u00e9\n", "Cafe\u0007\u0301"]) {
        const before = seq();
        const sent = fx.send("node.set", { node: bad, description: "Coffee" });
        expect(sent.error?.code, JSON.stringify(bad)).toBe("NOT_FOUND");
        expect(seq()).toBe(before);
      }
      // The same name in NFD, as a macOS file name or a late-composing input method gives it.
      expect(fx.send("node.set", { node: "Cafe\u0301", description: "Coffee" }).status).toBe(
        "applied",
      );
    } finally {
      fx.close();
    }
  });
});

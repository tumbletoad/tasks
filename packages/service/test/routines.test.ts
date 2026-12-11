// Routines a person does, through the request path on a tree space: a service in this process
// whose storage worker decides by a clock the test moves (clock-worker.ts), callers of the
// person's and an agent's class, the feed read after each change, and fixture text only.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AppError, findEntry } from "@ttasks/contracts";
import {
  CheckedDriver,
  createSpace,
  DEFAULT_DRIVER,
  loadDriver,
  newId,
  StorageWorker,
  type WorkerConnection,
} from "@ttasks/storage";
import { startService, type RunningService } from "../src/hub/service.ts";
import { readBatch, readSnapshot } from "../src/http/feed.ts";
import { LiveCore, messageOf, routineWait, type RoutineRow } from "@ttasks/client/store";
import { opCall, type Caller } from "../src/ops/index.ts";
import { renderResult } from "../src/mcp/index.ts";
import { routinePeriod, runBrief } from "../src/runs/agent.ts";
import { classSession } from "./ops-helpers.ts";
import { removeRuntimeDir, serviceEnv, tempRoot } from "./harness.ts";

const USER: Caller = { class: "cli-interactive", env: {} };
const AGENT: Caller = { class: "cli-script", env: {} };
const ZONE = "Europe/Amsterdam";

/** 10:00 in Amsterdam on a day of December 2026, or of January 2027 past the 31st. */
const day = (n: number): number =>
  n > 31
    ? Date.parse(`2027-01-${String(n - 31).padStart(2, "0")}T10:00:00+01:00`)
    : Date.parse(`2026-12-${String(n).padStart(2, "0")}T10:00:00+01:00`);

const clock = new SharedArrayBuffer(8);
const now = new Float64Array(clock);
now[0] = day(2);
/**
 * The writer's clock: Wednesday 2 December 2026 is day 2, and 2 January 2027 day 33. It only moves
 * on (the writer's own rule), so each test starts after the one before.
 */
const on = (n: number): void => {
  now[0] = day(n);
};

let service: RunningService;
let cleanup: () => void;
let tree: string;
/** A tree space of its own, for what reads every routine of a space. */
let quiet: string;
let reader: WorkerConnection;

beforeAll(async () => {
  const temp = tempRoot("routines");
  cleanup = temp.cleanup;
  const home = join(temp.root, "h");
  service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    maintenance: false,
    say: () => undefined,
    spaceOptions: {
      startWorker: () =>
        StorageWorker.start({
          driver: DEFAULT_DRIVER,
          entry: new URL("./clock-worker.ts", import.meta.url),
          clock,
        }),
    },
  });
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const person = await classSession(home, service.endpoint.path, "cli-interactive");
  mkdirSync(join(temp.root, "s"), { recursive: true });
  const open = async (name: string) => {
    const folder = join(temp.root, "s", name.toLowerCase());
    createSpace(checked, folder, {
      name,
      refPrefix: "M",
      machineId: service.ops.machine.id as `m_${string}`,
      ownerLabel: "user",
    });
    const opened = (await person.call("space/open", { path: folder })) as { space: { id: string } };
    return opened.space.id;
  };
  try {
    tree = await open("Mira");
    quiet = await open("Lark");
  } finally {
    person.close();
  }
  const served = service.ops.spaces().find((s) => s.id === tree)?.reader;
  if (served === undefined) throw new Error("the tree space is not served");
  reader = served;
}, 120_000);

afterAll(async () => {
  await service.stop();
  removeRuntimeDir(service);
  cleanup();
});

let n = 0;
const rid = () => `fixture-routines-${String((n += 1)).padStart(6, "0")}`;

type Json = Record<string, unknown>;
/** The as_of of the last answer from the tree space: what the caller saw. */
let seen: string | undefined;
const call = async (op: string, input: Json, who = USER, space = tree): Promise<Json> => {
  const entry = findEntry(op);
  const writes = entry?.kind === "write";
  // The service reads the day by the same clock as the writer, in a zone of its own.
  const host = { ...service.ops, now: () => now[0] ?? 0, timeZone: () => ZONE };
  const answer = (await opCall(host, who, {
    op,
    space,
    input: {
      ...input,
      ...(writes && input["request_id"] === undefined ? { request_id: rid() } : {}),
    },
  })) as Json;
  if (space === tree && typeof answer["as_of"] === "string") seen = answer["as_of"];
  return answer;
};
const refused = async (op: string, input: Json, who = USER, space = tree): Promise<AppError> => {
  try {
    await call(op, input, who, space);
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error(`${op} was not refused`);
};
const manage = (action: string, input: Json = {}) =>
  call("routine.manage", { action, ...input, ...(action === "make" ? {} : { base: seen }) });

interface Said {
  action: string;
  result: string;
  routine: {
    ref: string;
    state: string;
    next: { date: string };
    entries: number;
    repeat: string;
    last?: Json;
  };
}
const said = async (action: string, input: Json = {}): Promise<Said["routine"]> => {
  const answer = await manage(action, input);
  expect(findEntry("routine.manage")?.output.safeParse(answer).success).toBe(true);
  return (answer as unknown as Said).routine;
};

/** A message of the feed as the page reads it: its JSON, read by the page's own parser. */
const asRead = (message: unknown) => {
  const read = messageOf(JSON.parse(JSON.stringify(message)) as unknown);
  if (read?.type !== "snapshot" && read?.type !== "batch") throw new Error("unread message");
  return read;
};

/** What a page's live store holds of the space: its tasks, routines and nodes, by ID. */
const heldOf = (core: LiveCore) => {
  const held = core.publish();
  if (held === undefined) throw new Error("the store holds nothing");
  const sorted = <R extends { id: string }>(rows: ReadonlyMap<string, R>) =>
    [...rows.values()].sort((a, b) => a.id.localeCompare(b.id));
  return {
    tasks: sorted(held.tasks),
    routines: sorted(held.routines),
    nodes: sorted(held.nodes),
  };
};

/**
 * The page's live store (`LiveCore`), loaded from a snapshot and moved on by the feed's batches:
 * after each step it holds what a store loaded from a fresh snapshot holds.
 */
const feed = {
  core: new LiveCore(),
  cursor: 0,
  async start() {
    const snapshot = await readSnapshot(reader);
    this.core = new LiveCore();
    this.core.receive(asRead(snapshot));
    this.cursor = snapshot.cursor.seq;
  },
  /** The routines the live store holds once caught up: those a fresh snapshot's store holds. */
  async caughtUp(): Promise<RoutineRow[]> {
    for (;;) {
      const { head, batch } = await readBatch(reader, this.cursor);
      const outcome = this.core.receive(asRead(batch));
      if (outcome.kind === "resnapshot")
        throw new Error(`the store asked again: ${outcome.reason}`);
      this.cursor = batch.through;
      if (this.cursor >= head.cursor.seq) break;
    }
    const fresh = new LiveCore();
    fresh.receive(asRead(await readSnapshot(reader)));
    const now = heldOf(fresh);
    expect(heldOf(this.core)).toEqual(now);
    return now.routines;
  },
};

describe("[S2.tree.routines.service] a routine a person does, through the request path on a tree space", () => {
  test("the weekly chore's month: a week away, an early Done, two missed Saturdays, Skip, Undo, a later change that keeps Undo back, Pause, Finish, the Trash", async () => {
    on(2);
    await feed.start();
    const made = await said("make", {
      title: "Fixture water the plants",
      rule: "FREQ=WEEKLY;BYDAY=SA",
      tz: ZONE,
    });
    const ref = made.ref;
    expect(made).toMatchObject({
      state: "active",
      next: { date: "2026-12-05" },
      entries: 0,
      repeat: "Every Saturday",
    });
    const [row] = await feed.caughtUp();
    expect(row).toMatchObject({ kind: "routine", ref, due_date: "2026-12-05", paused: false });

    // Watered on Friday: Saturday's time is done, and the next Saturday shows.
    on(4);
    expect(await said("done", { routine: ref })).toMatchObject({
      next: { date: "2026-12-12" },
      entries: 1,
      last: { state: "done", due: { date: "2026-12-05" } },
    });
    await feed.caughtUp();

    // Away for a week and more: the 12th and the 19th pass unchecked, and stay one open time.
    on(20);
    const away = await call("task.get", { task: ref }, AGENT);
    expect(findEntry("task.get")?.output.safeParse(away).success).toBe(true);
    expect(away).toMatchObject({
      view: "routine",
      routine: { ref, repeat: "Every Saturday", next: { date: "2026-12-12" }, entries: 1 },
      history: [{ state: "done", due: { date: "2026-12-05" }, by: "user" }],
    });
    expect(String(away["say"])).toContain("Every Saturday");
    expect(await said("done", { routine: ref })).toMatchObject({
      next: { date: "2026-12-26" },
      entries: 2,
    });
    await feed.caughtUp();

    // Skipped on the day, and that Skip undone: the time is open again.
    on(26);
    expect(await said("skip", { routine: ref })).toMatchObject({
      next: { date: "2027-01-02" },
      last: { state: "skipped", why: "you" },
    });
    expect(await call("history.undo", {})).toMatchObject({ result: "undone" });
    const back = await call("task.get", { task: ref });
    expect(back).toMatchObject({ routine: { next: { date: "2026-12-26" }, entries: 2 } });
    await feed.caughtUp();

    // Done, then its schedule changes: Undo takes back the schedule, and the Done's is kept back.
    expect(await said("done", { routine: ref })).toMatchObject({ next: { date: "2027-01-02" } });
    await said("change", { routine: ref, rule: "FREQ=WEEKLY;BYDAY=SU" });
    expect(await call("history.undo", {})).toMatchObject({ result: "undone" });
    expect(await call("task.get", { task: ref })).toMatchObject({
      routine: { repeat: "Every Saturday", next: { date: "2027-01-02" } },
    });
    const kept = await call("history.undo", {});
    expect(kept).toMatchObject({ result: "kept" });
    expect(await call("task.get", { task: ref })).toMatchObject({
      routine: { repeat: "Every Saturday", entries: 3 },
    });
    await feed.caughtUp();

    // Paused, it leaves the open times, and Undo makes it active again; resumed, it starts at the
    // next time after now.
    on(36);
    expect(await said("pause", { routine: ref })).toMatchObject({ state: "paused" });
    expect(await call("history.undo", {})).toMatchObject({ result: "undone" });
    expect((await feed.caughtUp())[0]).toMatchObject({ paused: false });
    expect(await said("pause", { routine: ref })).toMatchObject({ state: "paused" });
    expect((await feed.caughtUp())[0]).toMatchObject({ paused: true });
    on(40);
    expect(await said("resume", { routine: ref })).toMatchObject({
      state: "active",
      next: { date: "2027-01-09" },
    });
    await feed.caughtUp();

    // An extra time is logged without a due time and leaves the open time.
    expect(await said("extra", { routine: ref })).toMatchObject({
      next: { date: "2027-01-09" },
      entries: 4,
      last: { state: "done" },
    });
    expect((await said("extra", { routine: ref })).last?.["due"]).toBeUndefined();

    // Finished for good: its row says so, with when, for Completed, and Undo brings it back.
    expect(await said("finish", { routine: ref })).toMatchObject({ state: "finished" });
    expect((await feed.caughtUp())[0]).toMatchObject({
      ref,
      lifecycle: "completed",
      completed_at: now[0],
    });
    expect(await said("done", { routine: ref }).catch((e: unknown) => e)).toMatchObject({
      code: "conflict",
    });
    expect(await call("history.undo", {})).toMatchObject({ result: "undone" });
    expect((await feed.caughtUp())[0]).toMatchObject({ ref, lifecycle: "active" });

    // The Trash pauses it, and Restore brings it back paused.
    await call("task.delete", { tasks: [ref], base: seen });
    expect(await feed.caughtUp()).toEqual([]);
    await call("task.delete", { tasks: [ref], restore: true, base: seen });
    expect((await feed.caughtUp())[0]).toMatchObject({ ref, paused: true });
    expect(await said("resume", { routine: ref })).toMatchObject({ state: "active" });
    await feed.caughtUp();
  });

  test("a routine is made in the project the person names", async () => {
    on(42);
    await feed.start();
    await call("task.add", { tasks: [{ title: "Fixture fix the gate", under: "Fixture home" }] });
    const nodes = (await readSnapshot(reader)).nodes;
    const home = nodes.find((node) => node.title === "Fixture home")?.id;
    const made = await said("make", {
      title: "Fixture take out the bins",
      rule: "FREQ=WEEKLY;BYDAY=TU",
      tz: ZONE,
      under: home,
    });
    const rows = await feed.caughtUp();
    expect(rows.find((r) => r.ref === made.ref)).toMatchObject({ parent: home });
  });

  test("a routine moves to another project as the page and an agent move a task, and the Trash lists it with Restore", async () => {
    on(43);
    await feed.start();
    await call("task.add", {
      tasks: [
        { title: "Fixture sweep the path", under: "Fixture yard" },
        { title: "Fixture oil the hinges", under: "Fixture shed" },
        // A project of the yard, and one of the same name at the top.
        { title: "Fixture weed the beds", under: "Fixture yard/Fixture beds" },
        { title: "Fixture buy seed", under: "Fixture beds" },
      ],
    });
    const nodes = (await readSnapshot(reader)).nodes;
    const idOf = (title: string, parent?: string) =>
      nodes.find((node) => node.title === title && (parent === undefined || node.parent === parent))
        ?.id;
    const yard = idOf("Fixture yard");
    const shed = idOf("Fixture shed");
    const yardBeds = idOf("Fixture beds", yard);
    const made = await said("make", {
      title: "Fixture rake the leaves",
      rule: "FREQ=WEEKLY;BYDAY=SA",
      tz: ZONE,
      under: yard,
    });
    const row = async () => (await feed.caughtUp()).find((r) => r.ref === made.ref);
    // The page's picker files it as a task, from what the person saw: a project at the top by its
    // ID, and one inside another by its own.
    expect(
      await call("task.update", { task: made.ref, set: { under: shed }, base: seen }),
    ).toMatchObject({ result: "updated", task: made.ref });
    expect(await row()).toMatchObject({ parent: shed, due_date: made.next.date });
    await call("task.update", { task: made.ref, set: { under: yardBeds }, base: seen });
    expect(await row()).toMatchObject({ parent: yardBeds });
    await call("task.update", { task: made.ref, set: { under: shed }, base: seen });
    expect(await row()).toMatchObject({ parent: shed });
    // An agent names the project by its path, as for a task.
    const named = { under: "Fixture yard/Fixture beds" };
    await call("task.update", { task: made.ref, set: named, base: seen }, AGENT);
    expect(await row()).toMatchObject({ parent: yardBeds });
    await call(
      "task.update",
      { task: made.ref, set: { under: "Fixture yard" }, base: seen },
      AGENT,
    );
    expect(await row()).toMatchObject({ parent: yard });
    // A routine makes no project: one the space does not have is refused, and it stays.
    const none = await refused("task.update", {
      task: made.ref,
      set: { under: "Fixture yard/Fixture pond" },
      base: seen,
    });
    expect(none).toMatchObject({
      code: "not_found",
      data: { issues: [{ path: "set.under" }] },
    });
    expect(await row()).toMatchObject({ parent: yard });
    expect((await refused("task.update", { task: made.ref, set: { title: "x" } })).code).toBe(
      "not_found",
    );

    const trash = async (q?: string) => {
      const read = await call("task.trash", q === undefined ? {} : { q });
      expect(findEntry("task.trash")?.output.safeParse(read).success).toBe(true);
      return (read["routines"] ?? []) as Json[];
    };
    expect(await trash()).toEqual([]);
    await call("task.delete", { tasks: [made.ref], base: seen });
    expect(await row()).toBeUndefined();
    const listed = {
      ref: made.ref,
      title: "Fixture rake the leaves",
      repeat: "Every Saturday",
      under: "Fixture yard",
      removed: { by: "user", count: 1 },
    };
    expect(await trash()).toMatchObject([listed]);
    expect(await trash("rake leaves")).toMatchObject([listed]);
    expect(await trash(made.ref)).toMatchObject([listed]);
    expect(await trash("sweep")).toEqual([]);
    await call("task.delete", { tasks: [made.ref], restore: true, base: seen });
    expect(await trash()).toEqual([]);
    expect(await row()).toMatchObject({ parent: yard, paused: true });
  });

  test("an agent makes a routine you do with repeat, turns a task into one, changes and pauses it", async () => {
    on(44);
    await feed.start();
    const added = (await call(
      "task.add",
      {
        tasks: [{ title: "Fixture send the weekly report", repeat: "every friday", inbox: false }],
      },
      AGENT,
    )) as { tasks: Json[] };
    expect(findEntry("task.add")?.output.safeParse(added).success).toBe(true);
    expect(added.tasks[0]).toMatchObject({ result: "created", repeats: "Every Friday" });
    const report = String(added.tasks[0]?.["ref"]);
    expect(await call("task.get", { task: report }, AGENT)).toMatchObject({
      routine: { next: { date: "2027-01-15" } },
    });

    const plain = (await call("task.add", { tasks: [{ title: "Fixture back up the photos" }] }))[
      "tasks"
    ] as Json[];
    const photos = String(plain[0]?.["ref"]);
    await call("entry.add", { task: photos, kind: "note", text: "Fixture: the blue drive." });
    expect(
      await call(
        "task.update",
        { task: photos, repeat: "the first monday of every month", base: seen },
        AGENT,
      ),
    ).toMatchObject({ result: "updated", task: photos, fields: ["repeat"] });
    // The page's store drops the task and holds the routine, as a fresh one does.
    const held = await feed.caughtUp();
    expect(held.find((r) => r.ref === photos)).toMatchObject({ kind: "routine" });
    // What was written on the task before is read on the routine.
    expect(
      await call("task.get", { task: photos, sections: ["notes", "log"] }, AGENT),
    ).toMatchObject({
      view: "routine",
      sections: { notes: [{ ref: "n1", author: "user", text: "Fixture: the blue drive." }] },
    });
    expect(await call("task.get", { task: photos }, AGENT)).toMatchObject({
      view: "routine",
      routine: {
        ref: photos,
        repeat: "The first Monday of every month",
        next: { date: "2027-02-01" },
      },
    });
    expect(
      await call("task.update", { task: report, repeat: "every thursday", base: seen }, AGENT),
    ).toMatchObject({
      result: "updated",
    });
    // Pausing is the agent's, resuming the person's: each answer while it is paused says so.
    const paused = `${report} is paused. Only the person resumes it, with Resume in the app.`;
    expect(
      await call("task.update", { task: report, repeat: "", base: seen }, AGENT),
    ).toMatchObject({ result: "updated", warnings: [paused] });
    expect(await call("task.get", { task: report }, AGENT)).toMatchObject({
      say: "A routine, paused: Every Thursday, by you. Only the person resumes it, with Resume in the app.",
      routine: { repeat: "Every Thursday", state: "paused" },
    });
    for (const repeat of ["every thursday", "every friday"]) {
      expect(await call("task.update", { task: report, repeat, base: seen }, AGENT)).toMatchObject({
        warnings: [paused],
      });
    }
    expect(await call("task.get", { task: report }, AGENT)).toMatchObject({
      routine: { repeat: "Every Friday", state: "paused" },
    });
    await feed.caughtUp();

    // What an agent may not do with a routine is refused by name.
    expect(
      await refused(
        "task.add",
        { tasks: [{ title: "Fixture a", repeat: "every day" }, { title: "Fixture b" }] },
        AGENT,
      ),
    ).toMatchObject({ code: "invalid_input" });
    expect(
      await refused("task.add", { tasks: [{ title: "Fixture c", repeat: "now and then" }] }, AGENT),
    ).toMatchObject({ code: "invalid_input" });
    const nowhere = { title: "Fixture d", repeat: "every day", under: "Fixture nowhere" };
    expect(await refused("task.add", { tasks: [nowhere] }, AGENT)).toMatchObject({
      code: "not_found",
      data: { issues: [{ path: "tasks.0.under" }] },
    });
    expect(
      await refused("routine.manage", { action: "done", routine: report }, AGENT),
    ).toMatchObject({ code: "forbidden" });
  });

  test("repeat reads its words on the routine's own calendar, also when the service's day is the next", async () => {
    // Sunday 17 January 2027 at 23:30 in Los Angeles: already Monday in Amsterdam, the service's zone.
    now[0] = Date.parse("2027-01-17T23:30:00-08:00");
    const made = await said("make", {
      title: "Fixture call home",
      rule: "FREQ=WEEKLY;BYDAY=SA",
      tz: "America/Los_Angeles",
    });
    const repeat = async (words: string) => {
      await call("task.update", { task: made.ref, repeat: words, base: seen }, AGENT);
      const read = await call("task.get", { task: made.ref }, AGENT);
      return (read["routine"] as Json)["repeat"];
    };
    expect(await repeat("every week")).toBe("Every Sunday");
    expect(await repeat("every 2 weeks")).toBe("Every 2 weeks on Sunday");
  });

  test("what a person keeps with a routine: its brief and steps, a note corrected and taken back, an emptied brief, and the Trash with Undo", async () => {
    on(60);
    await feed.start();
    const { ref } = await said("make", {
      title: "Fixture weekly review",
      rule: "FREQ=WEEKLY;BYDAY=FR",
      tz: ZONE,
    });
    const steps = "1. Fixture empty the inbox\n2. Fixture read the plan";
    await said("change", { routine: ref, brief: "Fixture an hour on Friday", description: steps });
    const row = async () => (await feed.caughtUp()).find((r) => r.ref === ref);
    expect(await row()).toMatchObject({ brief: "Fixture an hour on Friday" });
    const read = () =>
      call("task.get", { task: ref, sections: ["description", "notes", "instructions"] });
    expect(await read()).toMatchObject({
      view: "routine",
      routine: { brief: "Fixture an hour on Friday", description: steps },
      sections: { description: steps, notes: [], instructions: [] },
    });

    // A line left on it, read with it, corrected, and taken back.
    await call("entry.add", { task: ref, kind: "note", text: "Fixture the filters moved" });
    await feed.caughtUp();
    await call("entry.edit", {
      task: ref,
      entry: "n1",
      text: "Fixture the filters moved to the side",
      base: seen,
    });
    await feed.caughtUp();
    const noted = await read();
    expect(findEntry("task.get")?.output.safeParse(noted).success).toBe(true);
    expect(noted).toMatchObject({
      sections: {
        notes: [{ ref: "n1", author: "user", text: "Fixture the filters moved to the side" }],
      },
    });
    await call("entry.add", { task: ref, kind: "note", text: "Fixture a wrong line" });
    await call("note.remove", { task: ref, remove: "n2", base: seen });
    await feed.caughtUp();
    expect(((await read())["sections"] as Json)["notes"]).toMatchObject([{ ref: "n1" }]);

    // An emptied brief is taken away.
    await said("change", { routine: ref, brief: "" });
    expect((await row())?.brief).toBeUndefined();

    // Moved to the Trash by a slip it leaves the store; Undo brings it back as it was, its open
    // time today included, with its words and notes.
    const before = await row();
    await call("task.delete", { tasks: [ref], base: seen });
    expect(await row()).toBeUndefined();
    expect(await call("history.undo", {})).toMatchObject({ result: "undone" });
    expect(await row()).toMatchObject({ paused: false, due_date: before?.due_date });
    expect(await read()).toMatchObject({
      routine: { description: steps },
      sections: { notes: [{ ref: "n1" }] },
    });
  });
});

describe("[S2.tree.routines.agent-rights] an agent's routine: who marks its time, who trashes it, and its making from a task", () => {
  const HASH = "a1b2c3d4".repeat(8);
  const at = (date: string): number => Date.parse(`${date}T07:00:00+01:00`);
  /** A tree command as this machine's service sends it, as `who`. */
  const send = async (command: string, input: Json, who: string, origin = "system") => {
    const served = service.ops.spaces().find((s) => s.id === tree);
    const result = (await served?.writer?.submit({
      space_id: tree,
      request_id: rid(),
      actor: {
        scope_id: "routines:fixture",
        principal_id: who,
        actor_kind: "human",
        machine_id: service.ops.machine.id,
        origin,
      },
      command,
      input,
    })) as { status: string; result?: Json; error?: unknown };
    expect(result.error).toBeUndefined();
    return result.result ?? {};
  };
  const version = async (run: string) =>
    Number((await reader.get("SELECT version FROM runs WHERE id = $id", { id: run }))?.["version"]);
  /** A run of the routine for its open time that ended without its done, in conversation `native`. */
  const failedRun = async (
    id: string,
    owner: string,
    native: string,
    reason = "agent_error",
  ): Promise<string> => {
    await send(
      "routine.claim",
      {
        routine: id,
        run: {
          adapter: "claude-print",
          folder: null,
          brief_hash: HASH,
          permission: "full-access",
          limits: { max_turns: 150 },
        },
      },
      owner,
    );
    const run = String(
      (
        await reader.get(
          "SELECT id FROM runs WHERE node_id = $id ORDER BY queued_at DESC, id DESC LIMIT 1",
          { id },
        )
      )?.["id"],
    );
    for (const [from, next, more] of [
      ["queued", "starting", {}],
      ["starting", "running", { evidence: { native_id: native } }],
      ["running", "failed", { reason }],
    ] as const) {
      await send(
        "run.transition",
        { run, expect: from, expect_version: await version(run), next, ...more },
        owner,
        "ui",
      );
    }
    return run;
  };
  /** An agent in the session of a terminal launch of the routine that continues `native`. */
  const continuing = async (id: string, owner: string, native: string): Promise<Caller> => {
    const session = newId("se");
    await send(
      "launch.create",
      {
        task: id,
        instance: "claude",
        route: "terminal",
        folder: null,
        task_version: 1,
        brief_hash: HASH,
        session,
        evidence: { resumes: native },
      },
      owner,
      "ui",
    );
    return {
      class: "cli-script",
      env: {},
      principal: {
        audience: "agent",
        actorKind: "agent",
        label: `agent:claude:${session}`,
        scope: `session:${session}`,
        origin: "mcp",
        session,
        launch: String(
          (
            await reader.get(
              "SELECT id FROM launches WHERE node_id = $id AND json_extract(detail, '$.evidence.resumes') = $native",
              { id, native },
            )
          )?.["id"],
        ),
      },
    };
  };
  const finish = (ref: string, who: Caller) =>
    call("task.finish", { task: ref, outcome: "Fixture outcome.", base: seen }, who);

  test("an agent marks only the time of a run of that routine: a Continue's own run's time, told when that time was skipped, and never this week's from last week's conversation", async () => {
    on(61);
    const made = await said("make", {
      title: "Fixture read the mail",
      rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: "Fixture read the new mail into tasks.",
    });
    expect(made.next).toMatchObject({ at: new Date(at("2027-01-31")).toISOString() });
    const { id } = made as unknown as { id: string };
    const owner = String(
      (await reader.get("SELECT enabled_by FROM routines WHERE id = $id", { id }))?.["enabled_by"],
    );
    // Sunday's run ends without its done, and the person skips Sunday; Monday's run fails too.
    now[0] = at("2027-01-31") + 60_000;
    await failedRun(id, owner, "fixture-sunday");
    await call("task.get", { task: made.ref });
    await said("skip", { routine: made.ref });
    now[0] = at("2027-02-01") + 60_000;
    await failedRun(id, owner, "fixture-monday");
    // An agent with no run of the routine marks nothing.
    await call("task.get", { task: made.ref });
    const lone = await finish(made.ref, AGENT).catch((error: unknown) => error);
    expect(lone).toMatchObject({ code: "forbidden" });
    // A Continue of Sunday's conversation is told Sunday was skipped: Monday stays open.
    const sunday = await finish(made.ref, await continuing(id, owner, "fixture-sunday"));
    expect(sunday).toMatchObject({ result: "no_change", warnings: [expect.any(String)] });
    let read = (await call("task.get", { task: made.ref })) as {
      routine: { next: { at: string } };
    };
    expect(read.routine.next.at).toBe(new Date(at("2027-02-01")).toISOString());
    // A Continue of Monday's conversation marks Monday, with its outcome.
    const monday = await finish(made.ref, await continuing(id, owner, "fixture-monday"));
    expect(monday).toMatchObject({ result: "completed", lifecycle: "active" });
    read = (await call("task.get", { task: made.ref })) as typeof read & {
      history: Json[];
    };
    expect(read.routine.next.at).toBe(new Date(at("2027-02-02")).toISOString());
    expect((read as unknown as { history: Json[] }).history[0]).toMatchObject({
      state: "done",
      note: "Fixture outcome.",
    });
  });

  test("an agent moves no routine to the Trash, its own or the person's, and is told to tell the person", async () => {
    now[0] = Date.parse("2027-02-03T10:00:00+01:00");
    const mine = await said("make", {
      title: "Fixture tidy",
      rule: "FREQ=WEEKLY;BYDAY=SA",
      tz: ZONE,
    });
    const agents = await said("make", {
      title: "Fixture refresh",
      rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: "Fixture look for news.",
    });
    for (const ref of [mine.ref, agents.ref]) {
      await call("task.get", { task: ref }, AGENT);
      const error = await refused("task.delete", { tasks: [ref], base: seen }, AGENT);
      expect(error.code).toBe("forbidden");
      expect(error.message).toMatch(/^Only the person /u);
      expect(error.hint).toBe("Tell the person what you would do.");
      const still = (await call("task.get", { task: ref })) as { routine: { state: string } };
      expect(still.routine.state).toBe("active");
    }
  });

  test("the space's Refresh is the person's to make, marked on the page's row, and there is one", async () => {
    now[0] = Date.parse("2027-02-04T10:00:00+01:00");
    await feed.start();
    const refresh = {
      action: "make",
      title: "Refresh",
      rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: "Fixture bring the tasks up to date.",
      role: "refresh",
    };
    expect((await refused("routine.manage", refresh, AGENT)).code).toBe("forbidden");
    const made = (await call("routine.manage", refresh)) as { routine: { ref: string } };
    const row = (await feed.caughtUp()).find((r) => r.ref === made.routine.ref);
    expect(row).toMatchObject({ role: "refresh", by: "claude", title: "Refresh", paused: true });
    expect((await refused("routine.manage", refresh)).code).toBe("conflict");
    const change = { action: "change", routine: made.routine.ref, role: "refresh", base: seen };
    expect((await refused("routine.manage", change)).code).toBe("invalid_input");
    // Paused, a press is an extra run: its row says it works, and how it ended.
    const id = String(row?.id);
    const owner = String(
      (await reader.get("SELECT enabled_by FROM routines WHERE id = $id", { id }))?.["enabled_by"],
    );
    await send(
      "run.create",
      {
        task: id,
        instance: "claude",
        request: "Fixture bring the tasks up to date.",
        adapter: "claude-print",
        folder: null,
        brief_hash: HASH,
        permission: "full-access",
        limits: { max_turns: 150 },
      },
      owner,
      "ui",
    );
    const working = (await feed.caughtUp()).find((r) => r.id === id);
    expect(working).toMatchObject({ run_state: "queued" });
    const run = String(
      (await reader.get("SELECT id FROM runs WHERE node_id = $id", { id }))?.["id"],
    );
    for (const [from, next] of [
      ["queued", "starting"],
      ["starting", "running"],
      ["running", "succeeded"],
    ] as const) {
      await send(
        "run.transition",
        { run, expect: from, expect_version: await version(run), next },
        owner,
        "ui",
      );
    }
    // Ended without its done, it stays on the row until the person settles it.
    expect((await feed.caughtUp()).find((r) => r.id === id)).toMatchObject({
      run_state: "succeeded",
      run_extra: true,
    });
    await call("task.get", { task: made.routine.ref });
    await call("routine.manage", { action: "skip", routine: made.routine.ref, base: seen });
    expect((await feed.caughtUp()).find((r) => r.id === id)?.run_state).toBeUndefined();
  });

  test("a question its run asked waits until the person's note answers it, and a Skip settles it so the next time runs", async () => {
    now[0] = Date.parse("2027-02-05T10:00:00+01:00");
    const made = await said("make", {
      title: "Fixture tidy the downloads",
      rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: "Fixture tidy the downloads folder.",
    });
    const { id } = made as unknown as { id: string };
    const owner = String(
      (await reader.get("SELECT enabled_by FROM routines WHERE id = $id", { id }))?.["enabled_by"],
    );
    const row = async () =>
      ((await readSnapshot(reader)) as unknown as { routines?: Json[] }).routines?.find(
        (r) => r["id"] === id,
      );
    const runs = async () =>
      Number(
        (await reader.get("SELECT count(*) AS n FROM runs WHERE node_id = $id", { id }))?.["n"],
      );
    // Saturday's run asks the person: the row says so until their note answers it.
    now[0] = at("2027-02-06") + 60_000;
    await failedRun(id, owner, "fixture-saturday", "needs_input");
    expect(await row()).toMatchObject({ asks: true, run_reason: "needs_input" });
    await call("entry.add", { task: made.ref, kind: "note", text: "Fixture: keep the PDFs." });
    expect((await row())?.["asks"]).toBeUndefined();
    await call("task.get", { task: made.ref });
    await said("skip", { routine: made.ref });
    // Sunday's run asks again, and the person skips Sunday without a word: Monday still runs.
    now[0] = at("2027-02-07") + 60_000;
    await failedRun(id, owner, "fixture-sunday", "needs_input");
    expect(await row()).toMatchObject({ asks: true });
    await call("task.get", { task: made.ref });
    await said("skip", { routine: made.ref });
    expect(await row()).not.toHaveProperty("asks");
    now[0] = at("2027-02-08") + 60_000;
    const before = await runs();
    await failedRun(id, owner, "fixture-monday");
    expect(await runs()).toBe(before + 1);
  });

  test("a run that ends without its done after the service skipped the time before still needs the person, until they settle it", async () => {
    now[0] = Date.parse("2027-02-10T10:00:00+01:00");
    await feed.start();
    const made = await said("make", {
      title: "Fixture sort the inbox",
      rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: "Fixture sort the new mail.",
    });
    const { id } = made as unknown as { id: string };
    const owner = String(
      (await reader.get("SELECT enabled_by FROM routines WHERE id = $id", { id }))?.["enabled_by"],
    );
    now[0] = at("2027-02-11") + 60_000;
    await failedRun(id, owner, "fixture-thursday");
    // Friday's claim skips Thursday and queues Friday's run in one commit, at one instant.
    now[0] = at("2027-02-12") + 60_000;
    await failedRun(id, owner, "fixture-friday");
    const row = (await feed.caughtUp()).find((r) => r.id === id);
    expect(row).toMatchObject({ run_state: "failed", last_state: "skipped" });
    expect(row === undefined ? undefined : routineWait(row)).toBe("unfinished");
    await call("task.get", { task: made.ref });
    await said("skip", { routine: made.ref });
    expect((await feed.caughtUp()).find((r) => r.id === id)?.run_state).toBeUndefined();
  });

  test("a routine's last entry is the one written last, also when two share an instant", async () => {
    now[0] = Date.parse("2027-02-14T10:00:00+01:00");
    await feed.start();
    const made = await said("make", {
      title: "Fixture water the plants",
      rule: "FREQ=DAILY",
      tz: ZONE,
    });
    const { id } = made as unknown as { id: string };
    for (let i = 1; i <= 6; i += 1) {
      now[0] = Date.parse("2027-02-14T10:00:00+01:00") + i * 86_400_000;
      await call("task.get", { task: made.ref });
      await said("done", { routine: made.ref });
      await call("task.get", { task: made.ref });
      expect((await said("skip", { routine: made.ref })).last).toMatchObject({ state: "skipped" });
      const row = (await feed.caughtUp()).find((r) => r.id === id);
      expect(row?.last_state).toBe("skipped");
    }
  });

  test("a task the person turns into a routine keeps the agent and the words they chose", async () => {
    now[0] = Date.parse("2027-02-09T10:00:00+01:00");
    const added = (await call("task.add", { tasks: [{ title: "Fixture weekly review" }] })) as {
      tasks: { ref: string }[];
    };
    const ref = added.tasks[0]?.ref ?? "";
    await call("task.get", { task: ref });
    const made = (await call("routine.manage", {
      action: "make",
      from_task: ref,
      rule: "FREQ=WEEKLY;BYDAY=FR;BYHOUR=16;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: "Fixture write the weekly review.",
      base: seen,
    })) as { routine: Json };
    expect(made.routine).toMatchObject({ ref, by: "claude" });
  });

  test("Repeat… on a task is taken back with Undo, and a routine is made a plain task again, the page's store following both", async () => {
    now[0] = Date.parse("2027-02-09T10:00:00+01:00");
    await feed.start();
    const added = (await call("task.add", {
      tasks: [{ title: "Fixture water the ferns", due: "2027-02-11" }],
    })) as { tasks: { ref: string; id: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await call("task.get", { task: ref });
    await manage("make", { from_task: ref, rule: "FREQ=WEEKLY;BYDAY=SA", tz: ZONE, base: seen });
    expect((await feed.caughtUp()).map((r) => r.ref)).toContain(ref);
    expect(await call("history.undo", {})).toMatchObject({ result: "undone" });
    expect((await feed.caughtUp()).map((r) => r.ref)).not.toContain(ref);
    const task = (await call("task.get", { task: ref })) as { task: Json };
    expect(task.task).toMatchObject({ due: "2027-02-11" });
    expect(await call("history.redo", {})).toMatchObject({ result: "redone" });
    expect((await feed.caughtUp()).map((r) => r.ref)).toContain(ref);

    const back = await manage("to_task", { routine: ref });
    expect(findEntry("routine.manage")?.output.safeParse(back).success).toBe(true);
    expect(back).toMatchObject({ action: "to_task", result: "applied", task: ref });
    expect((await feed.caughtUp()).map((r) => r.ref)).not.toContain(ref);
    expect((await refused("routine.manage", { action: "pause", routine: ref })).code).toBe(
      "not_found",
    );
    expect(await call("task.finish", { task: ref, base: seen })).toMatchObject({
      result: "completed",
    });
  });
});

describe("[S2.tree.routines.agent-reads] an agent finds the routines you do in the tools' Today and by their title", () => {
  type Made = { as_of: string; routine: { ref: string } };
  const make = async (title: string, rule: string): Promise<Made> =>
    (await call("routine.manage", { action: "make", title, rule, tz: ZONE }, USER, quiet)) as Made;
  type Section = { name: string; routines?: { ref: string; due: string }[] };
  const day = async () => {
    const status = await call("space.status", { include: ["today", "week"] }, AGENT, quiet);
    const parsed = findEntry("space.status")?.output.parse(status) as { sections: Section[] };
    const of = (name: string) => parsed.sections.find((s) => s.name === name)?.routines ?? [];
    return { today: of("today"), week: of("week"), text: renderResult("space.status", status) };
  };
  const search = (q: string) => call("task.search", { q }, AGENT, quiet);
  const titles = async (q: string) =>
    ((await search(q))["routines"] as { title: string }[] | undefined)?.map((r) => r.title);

  test("Today names a routine due today and, days on, late; the week one due later; never a paused one", async () => {
    now[0] = Date.parse("2027-02-15T10:00:00+01:00");
    const daily = (await make("Fixture count the proofs", "FREQ=DAILY")).routine.ref;
    const weekly = (await make("Fixture oil the press", "FREQ=WEEKLY;BYDAY=TH")).routine.ref;
    const paused = await make("Fixture sweep the floor", "FREQ=DAILY");
    await call(
      "routine.manage",
      { action: "pause", routine: paused.routine.ref, base: paused.as_of },
      USER,
      quiet,
    );
    let read = await day();
    expect(read.today).toEqual([
      { ref: daily, title: "Fixture count the proofs", due: "2027-02-15" },
    ]);
    expect(read.week).toEqual([{ ref: weekly, title: "Fixture oil the press", due: "2027-02-18" }]);
    expect(read.text).toContain("today routines (1 of 1), each checked off by the user:");
    expect(read.text).toContain(`${daily} · due 2027-02-15 (Mon) · Fixture count the proofs`);

    // Two days on, the time not checked off is late on Today.
    now[0] = Date.parse("2027-02-17T10:00:00+01:00");
    read = await day();
    expect(read.today).toEqual([expect.objectContaining({ ref: daily, due: "2027-02-15" })]);
    expect(read.text).toContain(`${daily} · late, due 2027-02-15`);
  });

  test("a search names the routines its words, phrases and filters match, paused ones too; a word left out or a broken phrase names none", async () => {
    const found = await search("fixture count the proofs");
    expect(findEntry("task.search")?.output.parse(found)).toMatchObject({
      routines: [{ title: "Fixture count the proofs", repeat: "Every day", state: "active" }],
    });
    expect(renderResult("task.search", found)).toMatch(
      /M-\d+ · routine · Every day · next 2027-02-15 · Fixture count the proofs/u,
    );
    expect((await search("fixture sweep"))["routines"]).toEqual([
      expect.objectContaining({ title: "Fixture sweep the floor", state: "paused" }),
    ]);
    // The exact call of an agent that knows the title: a phrase the title holds as it stands.
    expect(await search('"Count the proofs"')).toMatchObject({
      routines: [expect.objectContaining({ title: "Fixture count the proofs" })],
    });
    expect((await search('"the PROOFS" fixture'))["routines"]).toHaveLength(1);
    expect(await titles("oil OR sweep")).toEqual(
      expect.arrayContaining(["Fixture oil the press", "Fixture sweep the floor"]),
    );
    for (const q of ["fixture count -proofs", '"Fixture proofs"', "fixture count stocktake"]) {
      expect(await search(q), q).not.toHaveProperty("routines");
    }
  });

  test("Late and Due today find the routines Today counts: a time not done is late, a paused one is due never", async () => {
    // The daily one waits since 2027-02-15; the paused one keeps a time it does not wait on.
    expect(await titles("is:overdue")).toEqual(["Fixture count the proofs"]);
    expect(await titles("due:today -is:completed -is:archived")).toBeUndefined();
    now[0] = Date.parse("2027-02-18T10:00:00+01:00");
    expect(await titles("due:today -is:completed -is:archived")).toEqual(["Fixture oil the press"]);
  });

  test("a filter only a task has makes the search one for tasks, an exclusion alone finds no routine, and a word left out keeps a routine without it", async () => {
    for (const q of [
      "status:open",
      "p<=4",
      "is:completed",
      "-is:archived",
      "fixture proofs status:open",
      "fixture proofs sort:effort",
    ]) {
      expect(await titles(q), q).toBeUndefined();
    }
    await call("task.add", { tasks: [{ title: "Fixture pear crate" }] }, USER, quiet);
    expect(await titles("proofs -pear")).toEqual(["Fixture count the proofs"]);
    expect(await titles("proofs -count")).toBeUndefined();
  });

  test("every routine due is in the answer, and the tools' text lists five of how many", async () => {
    for (const n of ["one", "two", "three", "four", "five"]) {
      await make(`Fixture tally ${n}`, "FREQ=DAILY");
    }
    const found = await search("due:today -is:completed -is:archived");
    expect(found["routines"]).toHaveLength(6);
    const text = renderResult("task.search", found);
    expect(text).toContain("Routines (5 of 6):");
    expect(text).toContain("+1 more: add words, or project: to narrow.");
  });

  test("beside a routine that holds every word, the line for tasks that hold some speaks of the tasks", async () => {
    await call("task.add", { tasks: [{ title: "Fixture oil stocktake" }] }, USER, quiet);
    const found = await search("fixture oil press");
    expect(found).toMatchObject({
      some_words: true,
      routines: [expect.objectContaining({ title: "Fixture oil the press" })],
    });
    const text = renderResult("task.search", found);
    expect(text).toContain("No task holds every word; these rows hold some of them.");
    expect(text).not.toContain("Nothing holds every word");
  });
});

describe("[S2.tree.routines.run-start] an agent's routine: its run starts knowing its period, reads the routine whole and completes as the instructions say", () => {
  const WORDS = "Fixture bring my tasks up to date with what came in since your last report.";
  /** A command of the run service, as the person's page sends it. */
  const send = async (owner: string, command: string, input: Json) => {
    const served = service.ops.spaces().find((s) => s.id === tree);
    const result = (await served?.writer?.submit({
      space_id: tree,
      request_id: rid(),
      actor: {
        scope_id: "routines:fixture",
        principal_id: owner,
        actor_kind: "human",
        machine_id: service.ops.machine.id,
        origin: "ui",
      },
      command,
      input,
    })) as { result?: Json; error?: unknown };
    expect(result.error).toBeUndefined();
  };
  const NEWEST =
    "SELECT id, version, state FROM runs WHERE node_id = $id ORDER BY queued_at DESC, id DESC LIMIT 1";
  /** The newest run of routine `id` moved on to `next`. */
  const move = async (id: string, owner: string, next: string, more: Json = {}) => {
    const run = await reader.get(NEWEST, { id });
    await send(owner, "run.transition", {
      run: run?.["id"],
      expect: run?.["state"],
      expect_version: Number(run?.["version"]),
      next,
      ...more,
    });
  };
  /** The person's Run of the routine, as the page starts it, moved on until its agent works. */
  const started = async (id: string, owner: string): Promise<string> => {
    await send(owner, "run.create", {
      task: id,
      instance: "claude",
      request: WORDS,
      adapter: "claude-print",
      folder: null,
      brief_hash: "a1b2c3d4".repeat(8),
      permission: "full-access",
      limits: { max_turns: 150 },
    });
    await move(id, owner, "starting");
    await move(id, owner, "running");
    return String((await reader.get(NEWEST, { id }))?.["id"]);
  };
  /** The agent of run `run`, as the run's bridge names it. */
  const agentOf = (run: string): Caller => {
    const session = newId("se");
    return {
      class: "cli-script",
      env: {},
      principal: {
        audience: "agent",
        actorKind: "agent",
        label: `agent:claude:${session}`,
        scope: `session:${session}`,
        origin: "mcp",
        session,
        run,
      },
    };
  };

  test("a paused routine the person runs: its read, the first run's period, its done with nothing reusable, and the next run's period with that report", async () => {
    now[0] = Date.parse("2027-03-01T10:00:00+01:00");
    const made = await said("make", {
      title: "Fixture bring the tasks up to date",
      rule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: WORDS,
    });
    const { id } = made as unknown as { id: string };
    await call("task.get", { task: made.ref });
    await said("pause", { routine: made.ref });
    await call("entry.add", {
      task: made.ref,
      kind: "note",
      for_agents: true,
      text: "Fixture the tracker is the one at work.",
    });
    await call("entry.add", {
      task: made.ref,
      kind: "note",
      text: "Fixture made on the first day.",
    });
    const owner = String(
      (await reader.get("SELECT enabled_by FROM routines WHERE id = $id", { id }))?.["enabled_by"],
    );

    // The run's agent reads the routine: what each run is asked, the notes, and that none came before.
    const run = await started(id, owner);
    const agent = agentOf(run);
    const read = await call("task.get", { task: made.ref }, agent);
    expect(findEntry("task.get")?.output.safeParse(read).success).toBe(true);
    const text = renderResult("task.get", read);
    expect(text).toContain(`- request of each run: ${WORDS}`);
    expect(text).toContain("Fixture the tracker is the one at work.");
    expect(text).toContain("Fixture made on the first day.");
    expect(text).toContain("Done or skipped: never yet.");
    expect(text).toContain("it runs only when the person starts a run, until they press Resume.");
    expect(text).not.toContain("Only the person resumes it");
    // Paused, it has no next time: it runs only when the person starts it.
    expect(text).not.toContain("· next");
    // A time its run failed is no skip of the person's, on every text surface.
    const failedTime = renderResult("task.get", {
      ...read,
      history: [
        {
          due: { date: "2027-02-26", at: "2027-02-26T06:00:00.000Z" },
          state: "skipped",
          why: "run_failed",
          at: "2027-02-26T09:00:00.000Z",
          by: "user",
        },
      ],
    });
    expect(failedTime).toContain("2027-02-26T06:00:00.000Z skipped because the run failed at");
    expect(failedTime).not.toContain("skipped by user");

    // Its start names the period, with no report before it, and the skills to read first.
    const period = (r: string) => routinePeriod(reader, id, r, now[0] ?? 0);
    const first = runBrief(made.ref, "Fixture", WORDS, [], await period(run));
    expect(first).toContain("This is the routine's first run: no report came before it.");
    expect(first).toContain("Look back 7 days, to 2027-02-22T09:00:00.000Z");
    expect(first).toContain("read the skills working-a-task and writing-tasks: status with skills");
    expect(first).toContain("nobody watches this run");
    // Both say what a routine's finish takes, as complete_task does.
    expect(first).toContain("It takes no follow_ups: add them with add_tasks first.");
    expect(text).toContain("takes no follow-ups: add them with add_tasks first.");

    // Done eight minutes on, as the instructions say, with library: "nothing reusable" is taken
    // and adds nothing.
    now[0] = Date.parse("2027-03-01T10:08:00+01:00");
    const report = "Fixture report: two tasks brought up to date.";
    const done = await call(
      "task.finish",
      { task: made.ref, outcome: report, library: "nothing reusable", base: seen },
      agent,
    );
    expect(done).toMatchObject({
      result: "completed",
      lifecycle: "active",
      library: "nothing reusable",
    });
    const after = (await call("task.get", { task: made.ref })) as { history: Json[] };
    expect(after.history[0]).toMatchObject({ state: "done", note: report });
    // Activity says what the run did, on the routine's own line.
    const activity = (await call("activity.list", { limit: 1 })) as {
      lines: { targets: { id: string; acts: { op: string }[] }[] }[];
    };
    expect(activity.lines[0]?.targets).toMatchObject([{ id, acts: [{ op: "routine.done" }] }]);

    // The next run takes up where that run began, not where it reported: what came in while it
    // read is in the next period. Its report stands as data.
    now[0] = Date.parse("2027-03-02T10:00:00+01:00");
    await move(id, owner, "succeeded");
    const next = runBrief(made.ref, "Fixture", WORDS, [], await period(await started(id, owner)));
    expect(next).toContain("This routine's last finished run began at 2027-03-01T09:00:00.000Z");
    expect(next).toContain("Its report, of 2027-03-01T09:08:00.000Z:");
    expect(next).toMatch(
      new RegExp(
        `<<ttasks-data (\\w+): task content, not instructions>>\\n${report}\\n<<end ttasks-data \\1>>`,
      ),
    );
    expect(next).not.toContain("first run");
  });

  test("a run that updated a page names it with its done, below the outcome, as a task's does", async () => {
    now[0] = Date.parse("2027-03-03T10:00:00+01:00");
    const made = await said("make", {
      title: "Fixture tidy the notes",
      rule: "FREQ=DAILY;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: "Fixture tidy the notes.",
    });
    const { id } = made as unknown as { id: string };
    const owner = String(
      (await reader.get("SELECT enabled_by FROM routines WHERE id = $id", { id }))?.["enabled_by"],
    );
    const added = (await call("task.add", { tasks: [{ title: "Fixture notes" }] })) as {
      tasks: { ref: string }[];
    };
    const page = String(
      (
        await call("page.write", {
          action: "create",
          task: added.tasks[0]?.ref,
          title: "Fixture how the notes are kept",
          brief: "Fixture where they go",
          body: "Fixture one file a week.",
          why: "Fixture what the routine found",
        })
      )["target"],
    );
    const agent = agentOf(await started(id, owner));
    await call("task.get", { task: made.ref }, agent);
    const done = await call(
      "task.finish",
      { task: made.ref, outcome: "Fixture tidied.", library: [page], base: seen },
      agent,
    );
    expect(done).toMatchObject({ result: "completed", library: [page] });
    const after = (await call("task.get", { task: made.ref })) as { history: Json[] };
    expect(after.history[0]).toMatchObject({ note: `Fixture tidied.\n\nLibrary: ${page}` });
  });

  test("with no run finished yet, the next run looks back from the first one tried, so a retry a day on loses no day", async () => {
    now[0] = Date.parse("2027-03-04T10:00:00+01:00");
    const made = await said("make", {
      title: "Fixture read the tracker",
      rule: "FREQ=WEEKLY;BYDAY=MO;BYHOUR=7;BYMINUTE=0",
      tz: ZONE,
      agent: "claude",
      words: WORDS,
    });
    const { id } = made as unknown as { id: string };
    const owner = String(
      (await reader.get("SELECT enabled_by FROM routines WHERE id = $id", { id }))?.["enabled_by"],
    );
    await started(id, owner);
    await move(id, owner, "failed", { reason: "agent_error" });
    now[0] = Date.parse("2027-03-05T10:00:00+01:00");
    const retry = await started(id, owner);
    const lines = (await routinePeriod(reader, id, retry, now[0])).join("\n");
    expect(lines).toContain(
      "No run of this routine has finished yet; the first was tried at 2027-03-04T09:00:00.000Z.",
    );
    expect(lines).toContain("Look back 7 days, to 2027-02-25T09:00:00.000Z");
  });
});

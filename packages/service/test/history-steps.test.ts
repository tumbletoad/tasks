// Reads a page makes all day cost the same in a space with years of history: the steps SQLite takes,
// counted in the service's storage worker (steps.ts). Three spaces hold the same recent work; `wide`
// also holds many tasks finished long ago, and `long` many old changes to the same tasks.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  CheckedDriver,
  createSpace,
  DEFAULT_DRIVER,
  formatAsOf,
  loadDriver,
  newId,
  openSpace,
  TreeSpaceWriter,
  type Credential,
  type Id,
  type WorkerConnection,
} from "@ttasks/storage";
import { startService, type RunningService } from "../src/hub/service.ts";
import { readBatch, readHead, readSnapshot } from "../src/http/feed.ts";
import { opCall, type Caller } from "../src/ops/index.ts";
import { classSession } from "./ops-helpers.ts";
import { removeRuntimeDir, serviceEnv, tempRoot } from "./harness.ts";
import { countingWorker, stepsSoFar } from "./steps.ts";

const USER: Caller = { class: "cli-interactive", env: {} };
const DAY = 86_400_000;
/** What `wide` and `long` hold beyond the recent work, all over a month old. */
const MORE = 500;
type Size = "small" | "wide" | "long";
type Json = Record<string, unknown>;
type Command = { command: string; input: Json };

let service: RunningService;
let cleanup: () => void;
const spaces: Record<Size, { id: string; reader: WorkerConnection }> = {} as never;

/** A space of `size` written through the tree's writer, its history dated as it would have been. */
function write(checked: CheckedDriver, folder: string, size: Size): void {
  const machine = service.ops.machine.id as Id<"m">;
  let now = Date.now() - 40 * DAY;
  const created = createSpace(checked, folder, {
    name: "Fixture",
    refPrefix: "M",
    machineId: machine,
    ownerLabel: "user",
    now: () => now,
  });
  const { conn, space } = openSpace(checked, created.folder, { role: "writer" });
  const writer = new TreeSpaceWriter(
    conn,
    { id: machine, name: "fixture", os: "linux" },
    () => now,
  );
  const credential = (principal: Id<"ac">, kind: "human" | "agent"): Credential => ({
    scope_id: `fixture:${kind}`,
    principal_id: principal,
    actor_kind: kind,
    machine_id: machine,
    origin: kind === "human" ? "cli" : "mcp",
  });
  const human = credential(created.actors.human, "human");
  const agent = credential(writer.actor("agent", "agent:fixture"), "agent");
  const submit = (actor: Credential, commands: Command[]): void => {
    const row = conn
      .prepare("SELECT authority_epoch, last_seq, authority_incarnation FROM space")
      .get();
    const base = formatAsOf({
      epoch: Number(row?.["authority_epoch"]),
      seq: Number(row?.["last_seq"]),
      incarnation: String(row?.["authority_incarnation"]) as Id<"ai">,
    });
    const result = writer.submit({
      space_id: space.spaceId,
      request_id: newId("op").slice(3),
      actor,
      base,
      commands,
    });
    if (result.status !== "applied")
      throw new Error(`${commands[0]?.command ?? ""}: ${result.status}`);
  };
  const draft = (titles: string[], under: string): Command[] =>
    Array.from({ length: Math.ceil(titles.length / 25) }, (_, k) => ({
      command: "tasks.draft",
      input: {
        groups: [],
        folders: [],
        drafts: titles
          .slice(k * 25, k * 25 + 25)
          .map((title) => ({ draft: { id: newId("t"), title, under }, sources: [] })),
      },
    }));
  const ids = (): string[] =>
    conn
      .prepare("SELECT id FROM tasks ORDER BY id")
      .all()
      .map((r) => String(r["id"]));
  try {
    writer.registerMachine();
    const project = newId("p");
    submit(human, [{ command: "project.make", input: { id: project, title: "Fixture work" } }]);
    const titles = Array.from({ length: 10 }, (_, k) => `Fixture plan the move ${String(k)}`);
    titles[3] = "Fixture feed the quokka";
    submit(human, draft(titles, project));
    const recent = ids();
    if (size === "wide") {
      const old = Array.from({ length: MORE }, (_, k) => `Fixture sort the shelf ${String(k)}`);
      for (const block of draft(old, project)) submit(agent, [block]);
      const finished = ids().filter((id) => !recent.includes(id));
      for (let k = 0; k < finished.length; k += 25) {
        submit(
          agent,
          finished.slice(k, k + 25).map((task) => ({ command: "task.complete", input: { task } })),
        );
      }
    }
    if (size === "long") {
      for (let k = 0; k < MORE; k += 1) {
        now += 60_000;
        const task = recent[k % recent.length] as string;
        submit(agent, [{ command: "task.patch", input: { task, set: { priority: 1 + (k % 3) } } }]);
      }
    }
    // The week's work, the same in every space: an agent changed three of the tasks.
    now = Date.now() - DAY;
    for (const task of recent.slice(0, 3)) {
      submit(agent, [
        { command: "task.patch", input: { task, set: { priority: 2, brief: "Fixture brief" } } },
      ]);
    }
  } finally {
    conn.close();
  }
}

beforeAll(async () => {
  const temp = tempRoot("history-steps");
  cleanup = temp.cleanup;
  const home = join(temp.root, "h");
  service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    maintenance: false,
    say: () => undefined,
    spaceOptions: { startWorker: countingWorker },
  });
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const person = await classSession(home, service.endpoint.path, "cli-interactive");
  mkdirSync(join(temp.root, "s"), { recursive: true });
  try {
    for (const size of ["small", "wide", "long"] as const) {
      const folder = join(temp.root, "s", size);
      write(checked, folder, size);
      const opened = (await person.call("space/open", { path: folder })) as {
        space: { id: string };
      };
      const reader = service.ops.spaces().find((s) => s.id === opened.space.id)?.reader;
      if (reader === undefined) throw new Error(`the ${size} space is not served`);
      spaces[size] = { id: opened.space.id, reader };
    }
  } finally {
    person.close();
  }
}, 120_000);

afterAll(async () => {
  await service.stop();
  removeRuntimeDir(service);
  cleanup();
});

/**
 * The fewest steps of three runs of `read` in the space of `size`, with what it returned: work the
 * service does beside it, such as a maintenance read, only ever adds to one of them.
 */
async function stepsOf<T>(
  size: Size,
  read: (space: { id: string; reader: WorkerConnection }) => Promise<T>,
) {
  let fewest = Number.POSITIVE_INFINITY;
  let answer: T | undefined;
  for (let k = 0; k < 3; k += 1) {
    const before = await stepsSoFar(size);
    answer = await read(spaces[size]);
    fewest = Math.min(fewest, (await stepsSoFar(size)) - before);
  }
  return { steps: fewest, answer: answer as T };
}

describe("[A5.tree.http.feed.steps] the page's feed costs the same in a space with years of history", () => {
  test("a batch with nothing new, read after every request a page makes", async () => {
    const quiet = async (space: { reader: WorkerConnection }) =>
      (await readBatch(space.reader, (await readHead(space.reader)).cursor.seq)).batch.events;
    const small = await stepsOf("small", quiet);
    const wide = await stepsOf("wide", quiet);
    expect(wide.answer).toEqual([]);
    expect(small.steps).toBeGreaterThan(0);
    expect(wide.steps).toBeLessThan(small.steps * 1.1);
  });

  test("a snapshot with the tasks agents changed this week", async () => {
    const changed = async (space: { reader: WorkerConnection }) =>
      (await readSnapshot(space.reader)).agent_changes.length;
    const small = await stepsOf("small", changed);
    const long = await stepsOf("long", changed);
    expect(small.answer).toBe(3);
    expect(long.answer).toBe(3);
    expect(long.steps).toBeLessThan(small.steps * 1.1);
  });
});

describe("[A3.5.search.steps] Search costs the same in a space with years of finished tasks", () => {
  test("a word only one task holds", async () => {
    const find = async (space: { id: string }) =>
      (await opCall(service.ops, USER, {
        op: "task.search",
        space: space.id,
        input: { q: "quokka", scope: "all" },
      })) as { rows: { title: string }[] };
    const small = await stepsOf("small", find);
    const wide = await stepsOf("wide", find);
    expect(wide.answer.rows.map((i) => i.title)).toEqual(["Fixture feed the quokka"]);
    expect(wide.steps).toBeLessThan(small.steps * 1.1);
  });
});

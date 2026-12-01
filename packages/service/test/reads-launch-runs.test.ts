// What the launch path reads of a task's T3 Code threads and of the questions a run replies to,
// on a tree space: launches and runs recorded by the tree's own commands, one of a routine, one
// of a task in the Trash, one the service found lost. Every answer is held to the transcript the
// repository keeps. Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readBatch, readSnapshot } from "../src/http/feed.ts";
import { readPersonsNote, readReplied, readT3Threads } from "../src/ops/read.ts";
import { Normaliser, Transcript } from "../../testkit/src/transcript.ts";
import { tempRoot } from "./harness.ts";
import { TREE_MACHINE, treeHost, type TreeHost } from "./tree-host.ts";

type Json = Record<string, unknown>;
let temp: { root: string; cleanup: () => void };
let space: TreeHost;
let now = Date.parse("2026-12-03T09:00:00Z");

beforeAll(async () => {
  temp = tempRoot("reads-launch-runs");
  space = await treeHost(join(temp.root, "space"), () => now);
}, 120_000);
afterAll(() => {
  space.close();
  temp.cleanup();
});

/** One of the tree's commands as the person, a minute after the one before: the rows it named. */
function send(command: string, input: Json): string[] {
  now += 60_000;
  const said = space.send(command, input);
  if (said.status !== "applied") throw new Error(JSON.stringify(said.error));
  return said.results.map((r) => r.id);
}

const HASH = "a1b2c3d4".repeat(8);

/** A T3 Code launch of `task` with `instance`, taken as far as `to`, its thread recorded. */
function launch(task: string, instance: string, to: string, evidence: Json = {}): string {
  const id =
    send("launch.create", {
      task,
      instance,
      route: "t3-mcp",
      folder: null,
      task_version: 1,
      brief_hash: HASH,
    })[0] ?? "";
  const steps = ["dispatching", "dispatched", "confirmed"];
  let at = "prepared";
  for (const next of steps.slice(0, steps.indexOf(to) + 1)) {
    send("launch.transition", {
      launch: id,
      expect: at,
      next,
      ...(next === "confirmed" ? { evidence } : {}),
    });
    at = next;
  }
  return id;
}

/** A background run of `task`, taken through `steps`, each a next state and what it brings. */
function run(task: string, steps: readonly [string, Json?][]): string {
  const id =
    send("run.create", {
      task,
      instance: "codex-work",
      adapter: "codex",
      folder: null,
      request: "Fixture work on it.",
      brief_hash: HASH,
      permission: "full-access",
      limits: { max_turns: 50 },
    })[0] ?? "";
  for (const [next, more] of steps) {
    const row = space.conn.prepare("SELECT state, version FROM runs WHERE id = $id").get({ id });
    send("run.transition", {
      run: id,
      expect: row?.["state"],
      expect_version: Number(row?.["version"]),
      next,
      ...more,
    });
  }
  return id;
}

const asked = (text: string) => ({
  reason: "needs_input",
  result: {
    ok: false,
    outcome: "needs_input",
    exit_code: 0,
    signal: null,
    native_id: null,
    text,
    error: null,
    usage: null,
    app_tools: null,
    declined: 0,
    permission_denials: 0,
    duration_ms: 1,
  },
});

describe("[S2.replay.reads-launch-runs] a task's T3 Code threads and the questions a run replies to, read as recorded", () => {
  test("the newest confirmed thread per task and instance, of one task and of the space; a lost one, a routine's and one in the Trash; a run's replies in their order", async () => {
    const transcript = new Transcript(
      join(import.meta.dirname, "transcripts", "replay", "reads-launch-runs.jsonl"),
      true,
    );
    const named = new Normaliser({ root: temp.root });
    const [tiles, door, shed] = send("tasks.add", {
      tasks: [{ title: "Fixture tiles" }, { title: "Fixture door" }, { title: "Fixture shed" }],
    });
    if (tiles === undefined || door === undefined || shed === undefined)
      throw new Error("no tasks");
    const routine =
      send("routine.set", { title: "Fixture ferns", rule: "FREQ=DAILY", tz: "UTC" })[0] ?? "";
    launch(tiles, "t3-personal", "confirmed", { thread: "fixture-thread-1" });
    launch(tiles, "t3-personal", "confirmed", { thread: "fixture-thread-2" });
    launch(tiles, "t3-work", "confirmed", { thread: "fixture-thread-3" });
    launch(tiles, "t3-work", "dispatched");
    launch(door, "t3-personal", "confirmed", { thread: "fixture-thread-4" });
    launch(door, "t3-work", "confirmed", { thread: "fixture-thread-5", lost_at: now });
    launch(shed, "t3-personal", "confirmed", { thread: "fixture-thread-6" });
    launch(routine, "t3-personal", "confirmed", { thread: "fixture-thread-7" });
    send("task.delete", { task: shed });
    for (const task of [undefined, tiles, door, shed, routine]) {
      const query = { machine: TREE_MACHINE.id, ...(task === undefined ? {} : { task }) };
      transcript.add(
        named.value({ t3: task ?? "space", threads: await readT3Threads(space.reader, query) }),
      );
    }

    const started: [string, Json?][] = [["starting"], ["running"]];
    const first = run(tiles, [...started, ["failed", asked("Fixture which grey?")]]);
    const second = run(tiles, [...started, ["failed", asked("Fixture matt or gloss?")]]);
    const reply = run(tiles, []);
    for (const one of [first, second, reply]) {
      transcript.add(
        named.value({ replied: one, questions: await readReplied(space.reader, one) }),
      );
    }

    // The person's note a request names is on the launch's node, a task or a project: a routine's is
    // none.
    const [project] = send("project.create", { title: "Fixture yard" });
    if (project === undefined) throw new Error("no project");
    for (const on of [door, routine, project]) {
      send("note.add", { on, body: `Fixture note on ${on}` });
      transcript.add(
        named.value({ note: on, read: (await readPersonsNote(space.reader, on, "n1")) ?? null }),
      );
    }

    // The feed's batch after a launch on a project, which is no task's.
    const head = Number(space.conn.prepare("SELECT last_seq FROM space").get()?.["last_seq"]);
    launch(project, "t3-personal", "confirmed", { thread: "fixture-thread-8" });
    transcript.add(named.value({ batch: (await readBatch(space.reader, head)).batch }));
    // A finished task whose run's question still waits is among the snapshot's asking rows.
    run(door, [...started, ["failed", asked("Fixture which handle?")]]);
    send("task.finish", { task: door, outcome: "Fixture door hung." });
    const snapshot = await readSnapshot(space.reader, undefined, now);
    transcript.add(named.value({ asking: snapshot.asking }));
    transcript.close();
    expect(snapshot.asking.length).toBeGreaterThan(0);
    expect(first).not.toBe(reply);
  }, 120_000);
});

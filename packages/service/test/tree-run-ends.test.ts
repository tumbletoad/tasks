// What came of a background run on a space on the new storage, which the run's own records say and
// no change of an agent does: the task's row tells how its newest run ended, also live, and
// Activity has a line for a run that answered, finished, asked or failed, its agent's, but none for
// one the person stopped. A run answered only when its agent gave a final answer. Fixture text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ActivityListResult } from "@ttasks/contracts";
import { treeWorld, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
const ids: Record<string, string> = {};
const refs: Record<string, string> = {};

beforeAll(async () => {
  world = await treeWorld("tree-run-ends");
  w = await world.space("tree", (send) => {
    for (const name of ["answered", "finished", "asked", "failed", "stopped"]) {
      const made = send("tasks.add", { tasks: [{ title: `Fixture ${name} task` }] });
      const one = (made["tasks"] as Json[])[0] ?? {};
      ids[name] = String(one["id"]);
      refs[name] = String(one["ref"]);
    }
  });
}, 120_000);
afterAll(async () => {
  await world.close();
});

let n = 0;
/** One of the tree's own commands, as the service sends it for the person who pressed Run. */
async function send(command: string, input: Json): Promise<void> {
  const served = world.service.ops.spaces().find((s) => s.id === w.id);
  const reader = served?.reader;
  if (served?.writer === undefined || reader === undefined) throw new Error("not served");
  const person = await reader.get("SELECT id FROM actors WHERE kind = 'human' ORDER BY id LIMIT 1");
  n += 1;
  const said = (await served.writer.submit({
    space_id: w.id,
    request_id: `fixture-run-ends-${String(n).padStart(6, "0")}`,
    actor: {
      scope_id: "ui:test",
      principal_id: String(person?.["id"]),
      actor_kind: "human",
      machine_id: world.service.ops.machine.id,
      origin: "ui",
    },
    command,
    input,
  })) as { error?: unknown };
  expect(said.error).toBeUndefined();
}

const result = (outcome: string, text: string | null, error: string | null, final = false) => ({
  ok: outcome === "success",
  outcome,
  exit_code: 0,
  signal: null,
  native_id: null,
  text,
  ...(final ? { text_final: true } : {}),
  error,
  usage: null,
  app_tools: null,
  declined: 0,
  permission_denials: 0,
  duration_ms: 1,
});

/** A run of the task by Codex that goes through `steps`, each a next state and what it brings. */
async function run(task: string, steps: readonly [string, Json?][]): Promise<void> {
  await send("run.create", {
    task,
    instance: "codex-work",
    adapter: "codex",
    folder: null,
    request: "Fixture work on it.",
    brief_hash: "a1b2c3d4".repeat(8),
    permission: "full-access",
    limits: { max_turns: 50 },
  });
  const reader = world.service.ops.spaces().find((s) => s.id === w.id)?.reader;
  const id = String(
    (await reader?.get("SELECT id FROM runs WHERE node_id = $task", { task }))?.["id"],
  );
  for (const [next, more] of steps) {
    const now = await reader?.get("SELECT state, version FROM runs WHERE id = $id", { id });
    await send("run.transition", {
      run: id,
      expect: now?.["state"],
      expect_version: Number(now?.["version"]),
      next,
      ...more,
    });
  }
}

const STARTED: [string, Json?][] = [["starting"], ["running"]];
const SIGNED_OUT = "401 Unauthorized:\n  fixture not signed in.\n\nSign in with: codex login";

describe("[S2.tree.run-ends] what came of a background run, on its task's row and in Activity", () => {
  test("a run that answered, finished, asked, failed or was stopped: the row says how and when; Activity has its agent's line for all but the stop", async () => {
    await run(ids["answered"] ?? "", [
      ...STARTED,
      ["succeeded", { result: result("success", "Fixture the dates match.", null, true) }],
    ]);
    // A turn that ended after the agent's commentary alone: it finished, with no final answer.
    await run(ids["finished"] ?? "", [
      ...STARTED,
      ["succeeded", { result: result("success", "Fixture looking at the dates.", null) }],
    ]);
    await run(ids["asked"] ?? "", [
      ...STARTED,
      [
        "failed",
        { reason: "needs_input", result: result("needs_input", "Fixture which month?", null) },
      ],
    ]);
    await run(ids["failed"] ?? "", [
      ...STARTED,
      ["failed", { reason: "agent_error", result: result("agent_error", null, SIGNED_OUT) }],
    ]);
    await run(ids["stopped"] ?? "", [...STARTED, ["cancelling"], ["cancelled"]]);
    // The feed brings each row as a fresh snapshot has it.
    expect(await w.problems()).toEqual([]);

    const ran = (name: string) => w.row(refs[name] ?? "")?.["ran"] as Json | undefined;
    expect(ran("answered")).toMatchObject({
      state: "succeeded",
      instance: "codex-work",
      answered: true,
    });
    expect(ran("answered")).not.toHaveProperty("error");
    expect(ran("finished")).toMatchObject({ state: "succeeded" });
    expect(ran("finished")).not.toHaveProperty("answered");
    // The newest run also names the agent the task last ran with, which Run offers again.
    expect(w.row(refs["finished"] ?? "")?.["last"]).toEqual({
      run: "codex-work",
      permission: "full-access",
    });
    expect(ran("asked")).toMatchObject({ state: "failed", reason: "needs_input" });
    // The agent's error on one line, its end too: a driver says there what to do.
    expect(ran("failed")).toMatchObject({
      state: "failed",
      reason: "agent_error",
      error: "401 Unauthorized: fixture not signed in. Sign in with: codex login",
    });
    expect(ran("stopped")).toMatchObject({ state: "cancelled" });
    expect(typeof ran("stopped")?.["at"]).toBe("number");

    const { lines } = ActivityListResult.parse(await w.call("activity.list", {}));
    const ends = lines.flatMap((line) =>
      line.targets.flatMap((t) =>
        t.acts.filter((a) => a.op === "run.transition").map((a) => [t.ref, a.to, line.by]),
      ),
    );
    expect(ends).toEqual([
      [refs["failed"], "failed", "agent:codex-work"],
      [refs["asked"], "asked", "agent:codex-work"],
      [refs["finished"], "finished", "agent:codex-work"],
      [refs["answered"], "answered", "agent:codex-work"],
    ]);
    // Only the end is a line: the run's start and its other steps are not.
    expect(lines).toHaveLength(4);
    expect(lines.every((line) => line.actor === "agent")).toBe(true);
  });
});

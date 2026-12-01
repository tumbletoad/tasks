// A commit's record names what it did in one of three shapes: by its operations alone (a space
// written before the tree's own commands), by its operations with the first one's command (a
// tool's request now), or by its command alone (a command that stands for no operation). A task's
// history reads the operations and Activity falls back to the command. Each action a person takes
// back is written, read, undone, read, redone and read, once as this build records it and once
// with its record in the older shape, every answer held to the transcript the repository keeps.
// Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AppError } from "@ttasks/contracts";
import { opCall, type Caller, type OpsHost } from "../src/ops/index.ts";
import { Normaliser, Transcript } from "../../testkit/src/transcript.ts";
import { tempRoot } from "./harness.ts";
import { treeHost, type TreeHost } from "./tree-host.ts";

let temp: { root: string; cleanup: () => void };
let space: TreeHost;
/** The writer's and the service's clock: each call moves it on a minute. */
let now = Date.parse("2026-12-02T10:00:00Z");
let pinned: OpsHost;

const USER: Caller = { class: "cli-interactive", env: {} };
const AGENT_CALLER: Caller = { class: "cli-script", env: {} };

beforeAll(async () => {
  temp = tempRoot("commit-shapes");
  space = await treeHost(join(temp.root, "space"), () => now);
  pinned = space.host({ now: () => now, timeZone: () => "UTC" });
}, 120_000);
afterAll(() => {
  space.close();
  temp.cleanup();
});

let n = 0;
/** An entry's answer, or its refusal's body, a minute after the call before it. */
async function said(
  op: string,
  input: Record<string, unknown>,
  caller: Caller = USER,
): Promise<unknown> {
  now += 60_000;
  n += 1;
  const reads = /^(task\.get|activity\.list|space\.status)$/u.test(op);
  const request_id = `fixture-shapes-${String(n).padStart(6, "0")}`;
  try {
    return await opCall(pinned, caller, {
      op,
      input: { ...input, ...(reads ? {} : { request_id }) },
    });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { error: error.toBody() };
  }
}

const asOf = async () => ((await said("space.status", {})) as { as_of: string }).as_of;

/**
 * The newest commit's record as a space written before the tree's own commands holds it: each
 * operation without the command that stood for it. A command that stood for none keeps its name.
 */
function opsOnly(): void {
  space.conn.exec(
    "UPDATE commits SET ops = (SELECT json_group_array(json(CASE WHEN json_type(j.value, '$.op') " +
      "IS NULL THEN j.value ELSE json_remove(j.value, '$.command') END)) " +
      "FROM json_each(commits.ops) j) WHERE seq = (SELECT max(seq) FROM commits)",
  );
}

interface Refs {
  readonly gate: string;
  readonly fence: string;
  readonly yard: string;
}
type Step = readonly [op: string, input: (refs: Refs) => Record<string, unknown>];

/** A ticket on the gate, by a key of the round's own. */
const ticket = (r: Refs) => `fixture:${r.yard}`;

/** What a person writes and takes back, step by step, on the two tasks of a round. */
const STEPS: readonly Step[] = [
  ["task.update", (r) => ({ task: r.gate, set: { title: `${r.gate} new gate` } })],
  ["task.update", (r) => ({ task: r.gate, set: { under: r.yard } })],
  ["task.finish", (r) => ({ task: r.gate, outcome: "Fixture hung" })],
  ["task.reopen", (r) => ({ task: r.gate })],
  ["task.finish", (r) => ({ task: r.gate, status: "dropped" })],
  ["task.reopen", (r) => ({ task: r.gate })],
  ["task.update", (r) => ({ task: r.fence, set: { under: r.gate } })],
  ["task.delete", (r) => ({ tasks: [r.gate] })],
  ["task.delete", (r) => ({ tasks: [r.gate], restore: true })],
  ["group.manage", (r) => ({ action: "create", path: `${r.yard}/Fixture shed` })],
];

/** What a person writes that Undo does not take back: a task's sources. */
const WRITES: readonly Step[] = [
  [
    "task.update",
    (r) => ({
      task: r.gate,
      add_sources: [{ key: ticket(r), kind: "ticket", title: "Fixture ticket" }],
    }),
  ],
  ["task.update", (r) => ({ task: r.gate, remove_sources: [ticket(r)] })],
  ["task.update", (r) => ({ task: r.gate, put_back_sources: [ticket(r)] })],
];

/** What an agent writes, which Activity lists. */
const AGENT: readonly Step[] = [
  ["task.update", (r) => ({ task: r.gate, set: { title: `${r.gate} gate by an agent` } })],
  ["task.update", (r) => ({ task: r.fence, set: { under: `${r.yard} agent` } })],
  ["task.update", (r) => ({ task: r.gate, remove_sources: [ticket(r)] })],
  ["task.finish", (r) => ({ task: r.fence, outcome: "Fixture painted by an agent" })],
  ["task.reopen", (r) => ({ task: r.fence, reason: "Fixture second coat" })],
  ["task.update", (r) => ({ task: r.fence, set: { under: r.gate } })],
  ["group.manage", (r) => ({ action: "create", path: `${r.yard} agent/Fixture coop` })],
];

describe("[S2.replay.shapes] a commit's record in each shape reads, undoes and redoes as recorded", () => {
  test("each action, as this build records it and as a build before the tree's own commands did: its answer, Undo and Redo, the tasks' histories and Activity", async () => {
    const transcript = new Transcript(
      join(import.meta.dirname, "transcripts", "replay", "commit-shapes.jsonl"),
      true,
    );
    const named = new Normaliser({ root: temp.root });
    for (const shape of ["now", "ops"] as const) {
      const added = (await said("task.add", {
        tasks: [{ title: `Fixture gate ${shape}` }, { title: `Fixture fence ${shape}` }],
      })) as { tasks?: { ref: string }[] };
      const [gate, fence] = (added.tasks ?? []).map((t) => t.ref);
      if (gate === undefined || fence === undefined) throw new Error(JSON.stringify(added));
      const refs = { gate, fence, yard: `Fixture yard ${shape}` };
      // The projects the moves go in: a move makes none.
      for (const path of [refs.yard, `${refs.yard} agent`]) {
        await said("group.manage", { action: "create", path });
      }
      const read = async () => ({
        gate: await said("task.get", { task: gate, sections: ["sources", "history"] }),
        fence: await said("task.get", { task: fence, sections: ["sources", "history"] }),
      });
      const write = async (op: string, given: Record<string, unknown>, caller = USER) => {
        const answer = await said(op, { ...given, base: await asOf() }, caller);
        if (shape === "ops") opsOnly();
        return answer;
      };
      for (const [op, input] of STEPS) {
        const given = input(refs);
        const answer = await write(op, given);
        const written = await read();
        const undone = await said("history.undo", {});
        const back = await read();
        const redone = await said("history.redo", {});
        const after = await read();
        transcript.add(
          named.value({ shape, op, input: given, answer, written, undone, back, redone, after }),
        );
      }
      for (const [op, input] of WRITES) {
        const given = input(refs);
        const answer = await write(op, given);
        transcript.add(named.value({ shape, op, input: given, answer, written: await read() }));
      }
      for (const [op, input] of AGENT) {
        const given = input(refs);
        const answer = await write(op, given, AGENT_CALLER);
        transcript.add(named.value({ shape, agent: op, input: given, answer }));
      }
      transcript.add(
        named.value({
          shape,
          read: await read(),
          activity: await said("activity.list", { limit: 50 }),
        }),
      );
    }
    // A finish an agent's Trash came after: Undo keeps it, and says why.
    const made = (await said("task.add", { tasks: [{ title: "Fixture latch" }] })) as {
      tasks?: { ref: string }[];
    };
    const latch = made.tasks?.[0]?.ref;
    if (latch === undefined) throw new Error(JSON.stringify(made));
    const finished = await said("task.finish", { task: latch, base: await asOf() });
    const trashed = await said("task.delete", { tasks: [latch], base: await asOf() }, AGENT_CALLER);
    const undone = await said("history.undo", {});
    transcript.add(named.value({ kept: latch, finished, trashed, undone }));
    transcript.close();
    expect(n).toBeGreaterThan(0);
  }, 120_000);
});

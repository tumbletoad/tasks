// A tree space a build of before this one made (`fixtures/older-tree`, made at b9441a88f), with the
// receipts of one decided request of each write entry (one a refusal the writer kept, one ID sent
// again with other input) and of the launch store's own requests through its createIntent (one
// applied, one the writer refused). This build opens it and writes on, then each request is sent
// again under its own request ID, as a client whose reply was lost sends it, the launch store's
// through the store; one of those again with other input. Every answer, then what a reader sees and
// the feed's batch, is held to the transcript the repository keeps: what this build answered when
// it was recorded. The launch store's requests are refused again as reused request IDs: that build
// fingerprinted them otherwise, and a new click works. Fixture text only.
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AppError } from "@ttasks/contracts";
import {
  ExecutionRefused,
  RunRefused,
  seen,
  seenRun,
  SpaceExecutionStore,
  type LaunchIntent,
  type NewIntent,
  type SpaceCredential,
} from "@ttasks/launch";
import type { RunRecord } from "@ttasks/contracts";
import { decodeReceipt } from "@ttasks/storage";
import { readBatch, readSnapshot } from "../src/http/feed.ts";
import { opCall, type Caller, type OpsHost } from "../src/ops/index.ts";
import { Normaliser, Transcript } from "../../testkit/src/transcript.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { THIS_BUILD_TEXT } from "../../storage/test/stand-in-steps.ts";
import { classSession } from "./ops-helpers.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "older-tree");

type Sent =
  | {
      readonly caller: "user" | "agent";
      readonly op: string;
      readonly input: Record<string, unknown>;
    }
  | {
      readonly store: {
        readonly value: NewIntent;
        readonly request_id: string;
        readonly credential: SpaceCredential;
      };
    };

interface Fixture {
  readonly made_at: string;
  readonly machine: { readonly id: string; readonly name: string };
  readonly space: string;
  readonly sent: readonly Sent[];
}

const fixture = JSON.parse(readFileSync(join(FIXTURE, "requests.json"), "utf8")) as Fixture;
const CALLERS: Readonly<Record<"user" | "agent", Caller>> = {
  user: { class: "cli-interactive", env: {} },
  agent: { class: "cli-script", env: {} },
};

const clock = new SharedArrayBuffer(8);
const now = new Float64Array(clock);
now[0] = Date.parse("2026-12-02T10:00:00Z");
let w: ContractWorld & { root: string };
let pinned: OpsHost;

beforeAll(async () => {
  w = await contractWorld("older-tree", { clock, machine: fixture.machine });
  pinned = { ...w.service.ops, now: () => now[0] ?? 0, timeZone: () => "UTC" };
  const folder = join(w.root, "s", "older");
  cpSync(join(FIXTURE, "space"), folder, { recursive: true });
  const person = await classSession(w.home, w.path, "cli-interactive");
  try {
    await person.call("space/open", { path: folder });
  } finally {
    person.close();
  }
}, 120_000);
afterAll(async () => {
  await w.close();
});

/** An entry's answer, or its refusal's body, a minute after the call before it. */
async function said(caller: Caller, op: string, input: Record<string, unknown>): Promise<unknown> {
  now[0] = (now[0] ?? 0) + 60_000;
  try {
    return await opCall(pinned, caller, { op, input, space: fixture.space });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { error: error.toBody() };
  }
}

describe("[S2.older-tree.receipts] a tree space made by an earlier build answers its requests sent again as recorded", () => {
  test("written on, then each entry's request and the launch store's, applied and refused, sent again; one again with other input; then read", async () => {
    const transcript = new Transcript(
      join(import.meta.dirname, "transcripts", "older-tree.jsonl"),
      true,
    );
    const named = new Normaliser({ root: w.root });
    // This build's open migrates the space: every later sequence number, and the feed, hold one
    // commit per schema step after the fixture's.
    transcript.add(
      { schema: THIS_BUILD_TEXT },
      "a schema step was added since it was recorded. Record it again with " +
        "TTASKS_RECORD=1 pnpm exec vitest run packages/service/test/older-tree.test.ts",
    );
    const served = w.service.ops.spaces().find((s) => s.id === fixture.space);
    expect(served?.state).toBe("open");
    const writer = served?.writer;
    const reader = served?.reader;
    if (writer === undefined || reader === undefined) throw new Error("The space is not served");
    const user = CALLERS.user;

    // Written on first, so each request below is sent again on a later state.
    const trashed = (await said(user, "task.trash", {})) as { rows: { ref?: string }[] };
    const writes: [Caller, string, Record<string, unknown>][] = [
      [
        CALLERS.agent,
        "task.add",
        { tasks: [{ title: "Sweep the yard", under: "Yard", log: "Leaves" }] },
      ],
      [CALLERS.agent, "entry.add", { on: "Garden/Fence", kind: "note", text: "New posts ordered" }],
      [user, "history.undo", {}],
      [user, "history.redo", {}],
      [user, "task.delete", { tasks: trashed.rows.map((row) => row.ref), restore: true }],
    ];
    let base: string | undefined;
    for (const [k, [caller, op, input]] of writes.entries()) {
      const request_id = `older-after-request-${String(k + 1).padStart(4, "0")}`;
      const guarded = op === "task.delete" && base !== undefined;
      const answer = await said(caller, op, { ...input, request_id, ...(guarded ? { base } : {}) });
      const asOf = (answer as { as_of?: unknown }).as_of;
      if (typeof asOf === "string") base = asOf;
      transcript.add(named.value({ write: op, input, answer }));
    }

    // Each request again under its own ID: an entry's as its caller sends it, the launch store's
    // through the store, as the launch path sends it.
    const answers: unknown[] = [];
    const store = (credential: SpaceCredential) =>
      new SpaceExecutionStore({ writer, spaceId: fixture.space, credential });
    const intent = (s: SpaceExecutionStore, value: NewIntent, request: string) =>
      s.createIntent(value, request).then(
        (made) => ({ intent: made }),
        (error: unknown) => {
          if (!(error instanceof ExecutionRefused)) throw error;
          return { refused: { code: error.code, message: error.message, field: error.field } };
        },
      );
    for (const one of fixture.sent) {
      if ("store" in one) {
        const { value, request_id, credential } = one.store;
        now[0] = (now[0] ?? 0) + 60_000;
        const answer = await intent(store(credential), value, request_id);
        transcript.add(named.value({ again: request_id, store: "createIntent", answer }));
        continue;
      }
      const answer = await said(CALLERS[one.caller], one.op, one.input);
      // A click hosts the space's launches, and recovery then settles them in the background:
      // both end at this step, before the clock moves on.
      if (one.op === "launch.open") {
        await w.recovered(fixture.space);
        await w.service.launches.tick();
      }
      answers.push(answer);
      transcript.add(named.value({ again: one.input["request_id"], op: one.op, answer }));
    }
    // A launch's ID with another input: the click is another one.
    const applied = fixture.sent.find(
      (one): one is Extract<Sent, { store: unknown }> =>
        "store" in one && one.store.request_id.endsWith("applied"),
    );
    if (applied === undefined) throw new Error("The fixture has no applied launch");
    const other = { ...applied.store.value, taskVersion: applied.store.value.taskVersion + 1 };
    transcript.add(
      named.value({
        reused: applied.store.request_id,
        store: "createIntent",
        answer: await intent(store(applied.store.credential), other, applied.store.request_id),
      }),
    );

    // The space as this build reads it now: every task an answer named, in full.
    const refs = [...new Set(JSON.stringify(answers).match(/\bM-\d+\b/gu))].sort();
    const reads: [string, Record<string, unknown>][] = [
      ["task.search", { q: "gate OR shed OR bank OR wood OR plants" }],
      ["task.trash", {}],
      ["task.finished", {}],
      ["group.manage", { action: "list" }],
      ["activity.list", { limit: 100 }],
      ["space.status", {}],
      ...refs.map((task): [string, Record<string, unknown>] => [
        "task.get",
        { task, sections: ["description", "notes", "log", "sources", "outcome", "history"] },
      ]),
    ];
    for (const [op, input] of reads) {
      transcript.add(named.value({ read: op, input, answer: await said(user, op, input) }));
    }
    // The migration this open made is dated by the machine's clock, not the test's.
    const feed = JSON.parse(
      JSON.stringify(await readBatch(reader, 0, { limit: 1_000_000 }), (_key, value: unknown) =>
        typeof value === "object" &&
        value !== null &&
        String((value as { request_id?: unknown }).request_id).startsWith("migrate-")
          ? { ...value, at: "<the open's>" }
          : value,
      ),
    ) as unknown;
    transcript.add(named.value({ feed }));
    // The tasks agents changed lately, as the Agents page's Recent lists them.
    const recent = (await readSnapshot(reader, undefined, now[0])).agent_changes;
    transcript.add(
      named.value({ recent: recent.map(({ task, actor, at }) => ({ task, actor, at })) }),
    );
    // The stores' other requests on this build: a click that moves on, then a move from a state it
    // has left; a run queued, then cancelled.
    const stores = store(applied.store.credential);
    // The clock moves before the call is made, never while one is under way.
    const kept = async (make: () => Promise<unknown>): Promise<unknown> => {
      now[0] = (now[0] ?? 0) + 60_000;
      return make().then(
        (value) => ({ ok: value }),
        (error: unknown) => {
          if (!(error instanceof ExecutionRefused) && !(error instanceof RunRefused)) throw error;
          return { refused: { code: error.code, message: error.message, field: error.field } };
        },
      );
    };
    const click = { ...applied.store.value, taskVersion: applied.store.value.taskVersion + 2 };
    const opened = await kept(() => stores.createIntent(click, "older-after-launch-0001"));
    transcript.add(named.value({ store: "createIntent", answer: opened }));
    const launch = (opened as { ok?: LaunchIntent }).ok;
    if (launch !== undefined) {
      const move = () => stores.transitionIntent(launch.id, seen(launch), "dispatching");
      transcript.add(named.value({ store: "transitionIntent", answer: await kept(move) }));
      transcript.add(named.value({ store: "transitionIntent", answer: await kept(move) }));
    }
    const queued = await kept(() =>
      stores.createRun(
        {
          task: click.task,
          machine: fixture.machine.id,
          instance: "codex-work",
          adapter: "codex",
          place: null,
          request: "Bring my tasks up to date.",
          briefHash: "a1b2c3d4".repeat(8),
          permission: "full-access",
          limits: { maxTurns: 50, wallMs: 1_800_000, idleMs: 600_000 },
        },
        "older-after-run-0001",
      ),
    );
    transcript.add(named.value({ store: "createRun", answer: queued }));
    const run = (queued as { ok?: RunRecord }).ok;
    if (run !== undefined) {
      const cancel = () => stores.transitionRun(run.id, seenRun(run), "cancelled");
      transcript.add(named.value({ store: "transitionRun", answer: await kept(cancel) }));
    }
    // What the writer keeps of the stores' requests whose input is fixed: their fingerprints, the
    // identity a retry is found by, and their results. A transition names a launch the writer
    // gave a new ID, so its fingerprint is the run's own.
    const receipts = await reader.all(
      "SELECT * FROM receipts WHERE request_id IN ('older-request-launch-applied', " +
        "'older-request-launch-refused', 'older-after-launch-0001', 'older-after-run-0001') " +
        "ORDER BY request_id",
    );
    transcript.add(named.value({ receipts: receipts.map(decodeReceipt) }));
    transcript.close();
  }, 120_000);
});

// A tree space a build of before this one made (`fixtures/older-tree`, made at b9441a88f), with the
// receipts of one decided request of each write entry and of two of the launch store's own requests
// (one applied, one the writer refused). Opened by this build, each request is sent again under its
// own request ID, as a client whose reply was lost sends it, and the space is then read and written
// as a person would. Every answer is held to the transcript the repository keeps: what this build
// answered when it was recorded. Fixture text only.
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AppError } from "@ttasks/contracts";
import type { WriteRequest } from "@ttasks/storage";
import { readBatch } from "../src/http/feed.ts";
import { opCall, type Caller, type OpsHost } from "../src/ops/index.ts";
import { Normaliser, Transcript } from "../../testkit/src/transcript.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { classSession } from "./ops-helpers.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "older-tree");

interface Fixture {
  readonly made_at: string;
  readonly machine: { readonly id: string; readonly name: string };
  readonly space: string;
  readonly sent: readonly (
    | {
        readonly caller: "user" | "agent";
        readonly op: string;
        readonly input: Record<string, unknown>;
      }
    | { readonly writer: WriteRequest }
  )[];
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

/** An entry's answer, or its refusal's body. */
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
  test("each entry's request and the launch store's, applied and refused, sent again; then read and written", async () => {
    const transcript = new Transcript(
      join(import.meta.dirname, "transcripts", "older-tree.jsonl"),
      true,
    );
    const named = new Normaliser({ root: w.root });
    const served = w.service.ops.spaces().find((s) => s.id === fixture.space);
    expect(served?.state).toBe("open");
    const answers: unknown[] = [];
    for (const one of fixture.sent) {
      if ("writer" in one) {
        const writer = served?.writer;
        if (writer === undefined) throw new Error("The space has no writer");
        const result = await writer.submit(one.writer);
        transcript.add(named.value({ again: one.writer.request_id, result }));
        continue;
      }
      const answer = await said(CALLERS[one.caller], one.op, one.input);
      answers.push(answer);
      transcript.add(named.value({ again: one.input["request_id"], op: one.op, answer }));
    }
    // The space as this build reads and writes it on: every task an answer named, in full.
    const user = CALLERS.user;
    const refs = [...new Set(JSON.stringify(answers).match(/\bM-\d+\b/gu))].sort();
    const reads: [string, Record<string, unknown>][] = [
      ["task.search", { q: "gate OR shed OR bank OR wood" }],
      ["task.trash", {}],
      ["task.finished", {}],
      ["group.manage", { action: "list" }],
      ["activity.list", { limit: 100 }],
      ["space.status", {}],
      ...refs.map((task): [string, Record<string, unknown>] => [
        "task.get",
        { task, sections: ["context", "notes", "log", "sources", "outcome", "history"] },
      ]),
    ];
    for (const [op, input] of reads) {
      transcript.add(named.value({ read: op, input, answer: await said(user, op, input) }));
    }
    const writes: [Caller, string, Record<string, unknown>][] = [
      [
        CALLERS.agent,
        "task.add",
        { tasks: [{ title: "Sweep the yard", area: "Yard", log: "Leaves" }] },
      ],
      [CALLERS.agent, "entry.add", { on: "Garden/Fence", kind: "note", text: "New posts ordered" }],
      [user, "history.undo", {}],
      [user, "history.redo", {}],
      [user, "task.delete", { tasks: ["M-6"], restore: true }],
    ];
    let base: string | undefined;
    for (const [k, [caller, op, input]] of writes.entries()) {
      const request_id = `older-after-request-${String(k + 1).padStart(4, "0")}`;
      const guarded = op === "task.delete" && base !== undefined;
      const sent = { ...input, request_id, ...(guarded ? { base } : {}) };
      const answer = await said(caller, op, sent);
      const asOf = (answer as { as_of?: unknown }).as_of;
      if (typeof asOf === "string") base = asOf;
      transcript.add(named.value({ write: op, input, answer }));
    }
    // The launch's click sent again once its task is back from the Trash, and the store's own
    // requests again on that later state.
    for (const one of fixture.sent) {
      if ("writer" in one) {
        const result = await served?.writer?.submit(one.writer);
        transcript.add(named.value({ later: one.writer.request_id, result }));
      } else if (one.op === "launch.open") {
        const answer = await said(CALLERS[one.caller], one.op, one.input);
        transcript.add(named.value({ later: one.input["request_id"], op: one.op, answer }));
      }
    }
    const reader = served?.reader;
    if (reader === undefined) throw new Error("The space has no reader");
    transcript.add(
      named.value({ feed: (await readBatch(reader, 0, { limit: 1_000_000 })).batch.events }),
    );
    transcript.close();
  }, 120_000);
});

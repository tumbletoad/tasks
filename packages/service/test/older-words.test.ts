// A space an earlier build made (`fixtures/older-words`, made at bc318944c), when a task's brief was
// sent as `summary` and its description as `context`: each of its writes is sent again under its own
// request ID, as a client whose reply was lost sends it. The retry changes nothing and is answered
// from its receipt as it was stored, older names and all; a new request under them is refused.
// Fixture text only.
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { AppError } from "@ttasks/contracts";
import { opCall, type Caller, type OpsHost } from "../src/ops/index.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { classSession } from "./ops-helpers.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "older-words");

interface Fixture {
  readonly machine: { readonly id: string; readonly name: string };
  readonly space: string;
  readonly sent: readonly {
    readonly caller: "user" | "agent";
    readonly op: string;
    readonly input: Record<string, unknown>;
    readonly first: Record<string, unknown>;
  }[];
}

const fixture = JSON.parse(readFileSync(join(FIXTURE, "requests.json"), "utf8")) as Fixture;
const CALLERS: Readonly<Record<"user" | "agent", Caller>> = {
  user: { class: "cli-interactive", env: {} },
  agent: { class: "cli-script", env: {} },
};

let w: ContractWorld & { root: string };
let host: OpsHost;

beforeAll(async () => {
  w = await contractWorld("older-words", { machine: fixture.machine });
  host = { ...w.service.ops, timeZone: () => "UTC" };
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

async function said(caller: Caller, op: string, input: Record<string, unknown>): Promise<unknown> {
  try {
    return await opCall(host, caller, { op, input, space: fixture.space });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { error: error.toBody() };
  }
}

const asOf = async (): Promise<unknown> =>
  ((await said(CALLERS.user, "task.get", { task: "M-1" })) as { as_of?: unknown }).as_of;

describe("[S2.older-words.receipts] a write sent under the older field names, sent again", () => {
  test("changes nothing and is answered from its receipt; a new request under those names is refused", async () => {
    const before = await asOf();
    expect(typeof before).toBe("string");
    for (const one of fixture.sent) {
      const again = (await said(CALLERS[one.caller], one.op, one.input)) as Record<string, unknown>;
      const id = String(one.input["request_id"]);
      expect(again["error"], id).toBeUndefined();
      expect(again["replayed"], id).toBe(true);
      expect(again["as_of"], id).toBe(one.first["as_of"]);
      expect(again["result"], id).toBe(one.first["result"]);
      // The same tasks, each by its reference and what happened to it; where one is is read now.
      const tasks = (answer: unknown) =>
        Array.isArray(answer)
          ? (answer as Record<string, unknown>[]).map(({ result, ref }) => ({ result, ref }))
          : answer;
      expect(tasks(again["tasks"]), id).toEqual(tasks(one.first["tasks"]));
    }
    expect(await asOf()).toBe(before);

    const added = (await said(CALLERS.agent, "task.update", {
      task: "M-1",
      set: { summary: "Fixture one coat" },
      request_id: "older-words-new-0001",
    })) as { error?: { code?: string } };
    expect(added.error?.code).toBe("invalid_input");
    expect(await asOf()).toBe(before);
  });
});

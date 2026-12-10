// What the references in a text name, as the page asks the service: a task in any state, a page
// and a routine link; another prefix, a number never given out, a source and a routine in the
// Trash stay text.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { opCall } from "../src/ops/index.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";

let w: ContractWorld & { root: string };
let requests = 0;
const rid = (): string => `ref-list-test-${String((requests += 1)).padStart(6, "0")}`;

const call = (entry: string, input: Record<string, unknown>): Promise<Record<string, unknown>> =>
  opCall(
    w.service.ops,
    { class: "cli-interactive", env: {} },
    { op: entry, input, space: w.space },
  ) as Promise<Record<string, unknown>>;

const base = async (): Promise<string> => String((await call("space.status", {}))["as_of"]);

const refOf = (answer: Record<string, unknown>, index = 0): string =>
  String((answer["tasks"] as { ref: string }[])[index]?.ref);

beforeAll(async () => {
  w = await contractWorld("refs");
}, 120_000);
afterAll(async () => {
  await w.close();
});

describe("[A5.3.26.service.refs] the page learns what the references in a text name", () => {
  test("a task in any state, a page and a routine are held; anything else is left out", async () => {
    const added = await call("task.add", {
      tasks: [{ title: "Open one" }, { title: "Finished one" }, { title: "Trashed one" }],
      request_id: rid(),
    });
    const [open, finished, trashed] = [refOf(added, 0), refOf(added, 1), refOf(added, 2)];
    await call("task.finish", { task: finished, base: await base(), request_id: rid() });
    await call("task.delete", { tasks: [trashed], base: await base(), request_id: rid() });
    const page = await call("page.write", {
      action: "create",
      on: "space",
      title: "Release notes",
      request_id: rid(),
    });
    const pageRef = String(page["target"]);
    const routine = async (title: string): Promise<string> => {
      const made = await call("routine.manage", {
        action: "make",
        title,
        rule: "FREQ=WEEKLY;BYDAY=SA",
        tz: "Europe/Amsterdam",
        request_id: rid(),
      });
      return (made["routine"] as { ref: string }).ref;
    };
    const kept = await routine("Water the plants");
    const gone = await routine("Feed the cat");
    await call("task.delete", { tasks: [gone], base: await base(), request_id: rid() });
    const prefix = open.split("-")[0] ?? "";
    const other = prefix === "Q" ? "R-14" : "Q-14";

    const listed = await call("ref.list", {
      refs: [open, finished, trashed, pageRef, kept, gone, other, `${prefix}-999999`],
    });
    expect(listed["refs"]).toEqual(
      expect.arrayContaining([
        { ref: open, kind: "task", title: "Open one" },
        { ref: finished, kind: "task", title: "Finished one" },
        { ref: trashed, kind: "task", title: "Trashed one" },
        { ref: pageRef, kind: "page", title: "Release notes" },
        { ref: kept, kind: "routine", title: "Water the plants" },
      ]),
    );
    expect(listed["refs"]).toHaveLength(5);
  });
});

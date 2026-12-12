// A write's answer names its commit as `step` exactly when that commit became the person's newest
// step on Undo: the next Undo takes back that commit, and a write without `step` leaves the step
// before it where it was. Each write starts from a known step, so a write that makes none shows in
// what Undo then takes back. A retry and the receipt say the same as the first answer. Fixture
// text only.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { findEntry } from "@ttasks/contracts";
import type { Caller } from "../src/ops/index.ts";
import { AGENT, treeWorld, USER, type Json, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;
let work = "";
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "tree-step-"));
  world = await treeWorld("tree-step");
  w = await world.space("tree");
}, 120_000);
afterAll(async () => {
  await world.close();
  rmSync(work, { recursive: true, force: true });
});

let garden = "";
let weed = "";
/** The task whose priority makes each known step, which nothing else changes. */
let mark = "";
let n = 0;
let priority = 1;

/** A step of the person's own, made now: a priority, flipped. */
const known = async (): Promise<string> => {
  priority = priority === 1 ? 2 : 1;
  const said = await w.call("task.update", { task: mark, set: { priority }, base: w.seen() });
  expect(said["step"]).toMatch(/^op_/u);
  return String(said["step"]);
};

/**
 * Sends a write after a known step, then its retry and its receipt, and Undo and Redo: the answer
 * holds to its contract, the retry and the receipt name the same step, and Undo takes back the
 * answer's step, or the known one when the answer names none; Redo brings it back and makes none.
 */
const stepOf = async (op: string, input: Json, who: Caller = USER): Promise<string | undefined> => {
  const before = await known();
  n += 1;
  const based = "base" in ((findEntry(op)?.input as { shape?: object } | undefined)?.shape ?? {});
  const sent = {
    ...input,
    ...(based ? { base: w.seen() } : {}),
    request_id: `fixture-step-${String(n).padStart(4, "0")}`,
  };
  const said = await w.call(op, sent, who);
  expect(findEntry(op)?.output.safeParse(said).error).toBeUndefined();
  const step = said["step"] as string | undefined;
  const again = await w.call(op, sent, who);
  expect(again["replayed"]).toBe(true);
  expect(again["step"]).toEqual(step);
  const receipt = await w.call("receipt.get", { request: sent.request_id });
  expect(receipt["step"]).toEqual(step);
  const undone = await w.call("history.undo", {});
  expect(undone["commit"]).toBe(step ?? before);
  expect(undone["step"]).toBeUndefined();
  const redone = await w.call("history.redo", {});
  expect(redone["commit"]).toBe(step ?? before);
  expect(redone["step"]).toBeUndefined();
  return step;
};

describe("[S2.tree.step] a write's answer names its commit when it is the person's newest Undo step", () => {
  test("the space's own fixture", async () => {
    const made = await w.call("group.manage", { action: "create", path: "Garden" });
    garden = String((made["project"] as Json)["id"]);
    const added = await w.call("task.add", {
      tasks: [
        { title: "Fixture weed the beds", under: garden },
        { title: "Fixture mend the fence", under: garden },
      ],
    });
    weed = String((added["tasks"] as Json[])[0]?.["ref"]);
    mark = String((added["tasks"] as Json[])[1]?.["ref"]);
    expect(added["step"]).toMatch(/^op_/u);
  });

  test("every write a person makes on the page is a step", async () => {
    const write = async (op: string, input: Json) => {
      expect(await stepOf(op, input), op).toMatch(/^op_/u);
    };
    await write("task.add", { tasks: [{ title: "Fixture rake the leaves", under: garden }] });
    await write("task.update", { task: weed, set: { title: "Fixture weed the raised beds" } });
    await write("entry.add", { on: weed, kind: "note", text: "Start at the gate." });
    await write("entry.edit", { on: weed, entry: "n1", text: "Start at the shed." });
    await write("note.remove", { on: weed, remove: "n1" });
    await write("node.instruct", { target: garden, text: "Leave the roses alone." });
    const created = await w.call("page.write", {
      action: "create",
      on: garden,
      title: "Soil",
      body: "Loam with compost.",
    });
    await write("page.write", { action: "set", target: created["target"], body: "Loam and sand." });
    mkdirSync(join(work, "garden"));
    await write("folder.manage", { action: "set", project: garden, folder: join(work, "garden") });
    await write("group.manage", { action: "create", path: "Garden/Beds" });
    await write("routine.manage", {
      action: "make",
      title: "Fixture water the beds",
      rule: "FREQ=WEEKLY;BYDAY=SA",
      tz: "Europe/Amsterdam",
    });
    await write("task.finish", { task: weed });
    await write("task.reopen", { task: weed });
    await write("task.delete", { tasks: [weed] });
    await write("task.delete", { restore: true, tasks: [weed] });
  });

  test("a write that changes nothing, a setting and an agent's write name no step", async () => {
    // The known step before it sets the priority it asks for.
    expect(
      await stepOf("task.update", { task: mark, set: { priority: priority === 1 ? 2 : 1 } }),
    ).toBe(undefined);
    expect(
      await stepOf("prefs.manage", {
        action: "set",
        set: [{ key: "tasks.effort_scale", value: ["S", "M", "L"] }],
      }),
    ).toBe(undefined);
    expect(
      await stepOf(
        "entry.add",
        { on: weed, kind: "note", text: "Fixture checked the hose." },
        AGENT,
      ),
    ).toBe(undefined);
  });

  test("Open's Copy keeps its own record: no step, and the step before stays newest", async () => {
    const before = await known();
    const opened = await w.call("launch.open", { task: weed });
    expect(opened["step"]).toBeUndefined();
    expect((await w.call("history.undo", {}))["commit"]).toBe(before);
    await w.call("history.redo", {});
  });
});

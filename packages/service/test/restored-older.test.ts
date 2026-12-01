// A backup of a space an earlier build made (`fixtures/older-tree`), restored into a new folder:
// the read-only copy is at this build's schema, so the service reads it as it reads any space.
// Fixture text only.
import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { backupSpace, restoreBackup } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { readSnapshot } from "../src/http/feed.ts";
import { opCall } from "../src/ops/index.ts";
import { contractWorld, type ContractWorld } from "./contract/suite.ts";
import { classSession } from "./ops-helpers.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "older-tree");
const SPACE = "sp_4w0pn1cggvehvt8566krj16vf7";
let w: ContractWorld & { root: string };

beforeAll(async () => {
  w = await contractWorld("restored-older", {});
  const older = join(w.root, "older");
  cpSync(join(FIXTURE, "space"), older, { recursive: true });
  const backupDir = join(w.root, "backups");
  mkdirSync(backupDir);
  const checked = await checkedDriver();
  const backup = await backupSpace(checked, older, { backupDir, kind: "manual" });
  const folder = join(w.root, "s", "restored");
  mkdirSync(join(w.root, "s"), { recursive: true });
  await restoreBackup(checked, backup.file, folder);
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

describe("[A1.5.restore.older-backup] a backup an earlier build made, restored into a new folder", () => {
  test("opens as a read-only copy that the feed and a task's read serve", async () => {
    const served = w.service.ops.spaces().find((s) => s.id === SPACE);
    expect(served?.state).toBe("read_only");
    const reader = served?.reader;
    if (reader === undefined) throw new Error("The space is not served");
    const snapshot = await readSnapshot(reader);
    expect(snapshot.tasks.length).toBeGreaterThan(0);
    const task = (await opCall(
      w.service.ops,
      { class: "cli-interactive", env: {} },
      { op: "task.get", input: { task: "M-1", sections: ["notes", "history"] }, space: SPACE },
    )) as { task?: { ref?: string } };
    expect(task.task?.ref).toBe("M-1");
  });
});

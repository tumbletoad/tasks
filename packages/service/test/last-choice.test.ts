// The agent choice the page's Run starts from when a task names none of its own: the one the person
// last ran with on this computer. The demo space, made on a weekday morning after its mail routine
// ran; fixture spaces only.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { newId, openSpace } from "@ttasks/storage";
import { DEMO_MODELS, seedDemo } from "@ttasks/sample";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { UiLaunches } from "../src/http/launches.ts";
import type { ServedSpace } from "../src/ops/index.ts";
import { tempRoot } from "./harness.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("[M6.page.run-last] Run starts from the person's last choice here", () => {
  test("a routine's run since then leaves it: its agent, model, effort and access stay the person's", async () => {
    const { root, cleanup } = tempRoot("last-choice");
    cleanups.push(cleanup);
    const machine = newId("m");
    // A Wednesday at 10:00: the mail routine ran at 07:01, after the person's last run on Tuesday.
    const now = new Date(2026, 11, 16, 10, 0).getTime();
    mkdirSync(join(root, "spaces"));
    const seeded = await seedDemo(join(root, "spaces"), { now, machine: { id: machine } });
    const opened = openSpace(await checkedDriver(), seeded.folder, { role: "reader" });
    cleanups.unshift(() => {
      opened.conn.close();
    });
    const id = opened.space.spaceId;
    const space = {
      id,
      name: opened.space.name,
      state: "open",
      folder: seeded.folder,
      copy: "a".repeat(24),
      writer: undefined,
      reader: {
        all: (sql: string, params: Record<string, unknown>) =>
          Promise.resolve(opened.conn.prepare(sql).all(params as never)),
      },
    } as unknown as ServedSpace;
    const launches = new UiLaunches({
      host: { machine: { id: machine }, spaces: () => [space] },
      port: undefined,
      log: () => undefined,
      changed: () => undefined,
    });
    expect(await launches.last(id)).toMatchObject({
      run: "claude",
      model: DEMO_MODELS.claude,
      effort: "high",
      permission: "full-access",
    });
  });
});

// `ttasks uninstall --delete-settings` keeps the spaces, and a new install on the same data folder
// works in them again: the identity the spaces name as their writer stays. Fixture spaces only.
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createSpace } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { loadOrCreateMachine } from "../src/hub/machine.ts";
import { resolveLayout } from "../src/hub/paths.ts";
import { startService, type RunningService } from "../src/hub/service.ts";
import { deleteBookkeeping, deleteData, planDeletion } from "../src/version/delete.ts";
import { registerSpaces, removeRuntimeDir, serviceEnv, tempRoot } from "./harness.ts";

const running: RunningService[] = [];
const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const service of running.splice(0)) {
    await service.stop();
    removeRuntimeDir(service);
  }
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("[A2.uninstall.delete-settings] a new install after --delete-settings", () => {
  test("a kept space opens for writing, not read-only", async () => {
    const { root, cleanup } = tempRoot("delete-settings-identity");
    cleanups.push(cleanup);
    const home = join(root, "h");
    const layout = resolveLayout({
      platform: process.platform,
      env: { TTASKS_HOME: home },
      accountHome: home,
      uid: undefined,
    });
    mkdirSync(layout.state, { recursive: true, mode: 0o700 });
    const { machine } = loadOrCreateMachine(layout.state, layout.platform);
    mkdirSync(layout.spaces, { recursive: true });
    const folder = join(layout.spaces, "work");
    createSpace(await checkedDriver(), folder, {
      name: "Work",
      ownerLabel: "Fixture",
      machineId: machine.id,
    });
    registerSpaces(home, [folder]);

    const plan = planDeletion(layout, "settings", new Set(["."]), []);
    expect((await deleteData(plan, layout)).failed).toBeUndefined();
    expect(deleteBookkeeping(plan, layout).failed).toBeUndefined();
    expect(existsSync(layout.config)).toBe(false);

    const service = await startService({
      env: serviceEnv(home),
      identity: () => ({ root: false, elevated: false, package: null }),
      say: () => undefined,
      maintenance: false,
    });
    running.push(service);
    await service.spacesSettled;
    expect(service.spaces()).toEqual([]);
    const entry = await service.spaceManager.open(folder);
    expect(service.spaces()[entry]?.state).toBe("open");
  }, 120_000);
});

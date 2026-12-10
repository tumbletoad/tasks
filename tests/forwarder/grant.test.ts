// The grant gate through real processes: the real hub (`ttasks serve` with its
// UI listener, so the grants table is service.sqlite's) and real bridges started with the
// arguments setup writes. A registered home works in the default space; a bridge keeps the space
// it bound across a restart of the service, and a new bridge takes the default of then: the rows
// outlive the process and still decide. Fixture text and temporary folders only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { hubGrant, hubSpace, spaceOpen } from "../../packages/service/test/mcp-hub.ts";
import { classSession } from "../../packages/service/test/ops-helpers.ts";
import {
  Procs,
  isObject,
  makeHome,
  sleep,
  textOf,
  waitFor,
  type Bridge,
  type Home,
  type Json,
  type Proc,
} from "./harness.ts";

const procs = new Procs();
const homes: Home[] = [];
afterEach(async () => {
  await procs.stopAll();
  for (const home of homes.splice(0)) home.remove();
});

/** The text form of the refusal for a bridge whose default space moved to Life since it bound. */
const MOVED =
  "error forbidden: This agent works in the default space, which is now another one. It may use the space Life now: ask the user to restart the agent app to work there.";

async function startHub(home: Home): Promise<{ hub: Proc; path: string }> {
  const hub = procs.hub(home);
  const path = await waitFor(
    () => {
      try {
        const json = JSON.parse(readFileSync(join(home.state, "service.json"), "utf8")) as Json;
        const endpoint = json["endpoint"];
        return json["state"] === "ready" && json["pid"] === hub.pid && isObject(endpoint)
          ? String(endpoint["path"])
          : undefined;
      } catch {
        return undefined;
      }
    },
    60_000,
    "hub ready",
  );
  return { hub, path };
}

const ARGS = ["--instance", "grant-agent", "--app", "test"];

/** The status call's text once the service answers it (a reconnecting bridge holds it a while). */
async function status(bridge: Bridge, ready: (text: string) => boolean): Promise<string> {
  const deadline = Date.now() + 60_000;
  let text = "";
  while (Date.now() < deadline) {
    text = textOf(await bridge.call("status")) ?? "";
    if (ready(text)) return text;
    await sleep(200);
  }
  return text;
}

const answered = (text: string) => !text.startsWith("error service_unavailable");

describe("[A3.3.7.grant.space] the rows decide across a restart of the real service", () => {
  test(
    "a registered home works in the default space; once the default moves, a bridge keeps the space it bound, refused, across a restart of the service, and a new bridge works in the new default",
    { timeout: 300_000 },
    async () => {
      const home = makeHome("grant");
      homes.push(home);
      const mira = (await hubSpace(home.root)).id;
      const first = await startHub(home);
      await spaceOpen(home.root);
      const user = await classSession(home.root, first.path, "cli-interactive");
      let life: string;
      try {
        const created = (await user.call(
          "space/create",
          { name: "Life", path: join(home.root, "spaces", "life"), ref_prefix: "L" },
          { timeoutMs: 120_000 },
        )) as { space: { id: string } };
        life = created.space.id;
        await user.call("space/use", { space: mira }, { timeoutMs: 60_000 });
      } finally {
        user.close();
      }
      await hubGrant(home.root, "grant-agent");

      const own = procs.bridge(home, { args: ARGS });
      await own.initialize();
      expect(await status(own, answered)).toContain("Space: Mira (M)");
      const mover = await classSession(home.root, first.path, "cli-interactive");
      try {
        await mover.call("space/use", { space: life }, { timeoutMs: 60_000 });
      } finally {
        mover.close();
      }
      expect(await status(own, answered)).toBe(MOVED);

      // A graceful stop, then a new start of the same install: the rows are service.sqlite's.
      first.hub.child.stdin?.write("stop\n");
      await first.hub.exit;
      await startHub(home);
      expect(await status(own, (text) => text === MOVED)).toBe(MOVED);
      const fresh = procs.bridge(home, { args: ARGS });
      await fresh.initialize();
      expect(await status(fresh, answered)).toContain("Space: Life (L)");
      for (const bridge of [own, fresh]) {
        expect(bridge.stray).toEqual([]);
        bridge.end();
      }
    },
  );
});

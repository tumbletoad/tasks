// A project's folder that does not answer, in a call that binds it: the look is bounded, so the
// call is refused once a drive would have woken and the space's other calls that decide on names
// go on. A folder that is only slow is bound, and a list does not call a folder missing because its
// look is late. A real service in this process, real sessions, fixture text only; the folder that
// does not answer is a stand-in for node:fs/promises that waits at one folder's stat until the test
// lets it go, and says when that late look has come back. The looks' clock is the test's, moved
// by hand: nothing waits real seconds.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { GroupListResult } from "@ttasks/contracts";
import type { RpcSession } from "@ttasks/bridge/protocol";

const gate = vi.hoisted(() => ({
  /** The folder whose stat waits, once. */
  path: undefined as string | undefined,
  entered: undefined as (() => void) | undefined,
  release: undefined as Promise<void> | undefined,
  /** Told once the late stat has come back and what awaited it has run. */
  finished: undefined as (() => void) | undefined,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    stat: async (...args: Parameters<typeof real.stat>) => {
      if (gate.path === undefined || resolve(String(args[0])) !== gate.path) {
        return real.stat(...args);
      }
      gate.path = undefined;
      gate.entered?.();
      await gate.release;
      try {
        return await real.stat(...args);
      } finally {
        setTimeout(() => gate.finished?.(), 0);
      }
    },
  };
});

const { startService } = await import("../src/hub/service.ts");
const { GLANCE_MS, LOOK_MS, lookClock } = await import("../src/ops/folders.ts");
const { classSession, errorOf, ownSpace } = await import("./ops-helpers.ts");
const { removeRuntimeDir, serviceEnv, tempRoot } = await import("./harness.ts");

/** The looks' clock: each look's limit, by the time it falls due, fired as the test moves it. */
let now = 0;
const limits = new Set<{ readonly at: number; readonly late: () => void }>();
/** Moves the looks' clock on by `ms`: every look whose limit has come is given up. */
function advance(ms: number): void {
  now += ms;
  for (const limit of [...limits]) {
    if (limit.at > now) continue;
    limits.delete(limit);
    limit.late();
  }
}

/** Holds the next stat of `path` until the returned release; `entered` once it was asked. */
function hold(path: string) {
  let release = (): void => undefined;
  const entered = new Promise<void>((done) => {
    gate.entered = done;
  });
  const finished = new Promise<void>((done) => {
    gate.finished = done;
  });
  gate.release = new Promise<void>((done) => {
    release = done;
  });
  gate.path = resolve(path);
  return {
    entered,
    finished,
    release: () => {
      release();
    },
  };
}

let service: Awaited<ReturnType<typeof startService>>;
let home: string;
let work: string;
let cleanup: () => void;
const sessions: RpcSession[] = [];

beforeAll(async () => {
  lookClock((ms, late) => {
    const limit = { at: now + ms, late };
    limits.add(limit);
    return () => limits.delete(limit);
  });
  const temp = tempRoot("folders-late");
  cleanup = temp.cleanup;
  home = join(temp.root, "h");
  work = join(temp.root, "work");
  mkdirSync(join(work, "repo"), { recursive: true });
  mkdirSync(join(work, "slow"), { recursive: true });
  service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    maintenance: false,
    say: () => undefined,
  });
  const user = await classSession(home, service.endpoint.path, "cli-interactive");
  sessions.push(user);
  await ownSpace(user, { name: "Fixture", path: join(temp.root, "space"), ref_prefix: "F" });
}, 120_000);

afterAll(async () => {
  lookClock();
  for (const s of sessions) s.close();
  await service.stop();
  removeRuntimeDir(service);
  cleanup();
});

describe("[A1.3.15.folders.request-path] a project's folder that does not answer", () => {
  test("is refused once a drive would have woken, holds up only the space's naming calls until then, and its late answer writes nothing", async () => {
    const first = await classSession(home, service.endpoint.path, "cli-script");
    const second = await classSession(home, service.endpoint.path, "cli-script");
    sessions.push(first, second);
    const { entered, finished, release } = hold(join(work, "repo"));
    try {
      const stuck = first
        .call(
          "op/call",
          {
            op: "group.manage",
            input: {
              action: "create",
              path: "Stuck/Fixture repo",
              folder: join(work, "repo"),
              request_id: "fixture-folder-late-0000001",
            },
          },
          { timeoutMs: 60_000 },
        )
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      await entered;
      // A call that decides nothing by name answers while the folder still does not answer.
      const read = GroupListResult.parse(
        await second.call("op/call", { op: "group.manage", input: { action: "list" } }),
      );
      expect(read.action).toBe("list");
      // One that decides on names takes its turn after the bind: once the look is given up.
      const other = second.call(
        "op/call",
        {
          op: "group.manage",
          input: { action: "create", path: "Errands", request_id: "fixture-folder-late-0000002" },
        },
        { timeoutMs: 60_000 },
      );
      // A drive that wakes answers well within LOOK_MS; this one has not.
      advance(LOOK_MS);
      expect(errorOf(await stuck)).toMatchObject({
        code: "invalid_input",
        data: { reason: "not_answering" },
      });
      expect(GroupListResult.parse(await other).action).toBe("create");
    } finally {
      release();
    }
    // The late look has come back: the refused call still wrote nothing.
    await finished;
    const listed = GroupListResult.parse(
      await second.call("op/call", { op: "group.manage", input: { action: "list" } }),
    );
    expect(JSON.stringify(listed)).not.toContain("Stuck");
    expect(JSON.stringify(listed)).toContain("Errands");
  }, 60_000);

  test("that is only slow is bound, and a list does not call it missing while its look is late", async () => {
    const user = await classSession(home, service.endpoint.path, "cli-interactive");
    sessions.push(user);
    // The folder answers after three seconds: later than a glance, well within a person's wait.
    let held = hold(join(work, "slow"));
    const binding = user.call(
      "op/call",
      {
        op: "group.manage",
        input: {
          action: "create",
          path: "Slow/Fixture slow",
          folder: join(work, "slow"),
          request_id: "fixture-folder-late-0000003",
        },
      },
      { timeoutMs: 60_000 },
    );
    await held.entered;
    advance(GLANCE_MS + 1_000);
    held.release();
    expect(GroupListResult.parse(await binding).action).toBe("create");
    await held.finished;

    const added = (await user.call("op/call", {
      op: "task.add",
      input: {
        tasks: [{ title: "Fixture slow task", area: "Slow", project: "Fixture slow" }],
        request_id: "fixture-folder-late-0000004",
      },
    })) as { tasks: { ref: string }[] };
    const task = added.tasks[0]?.ref ?? "";
    // Its digest looks at the folder only briefly: a late look leaves "missing" unsaid.
    held = hold(join(work, "slow"));
    const reading = user.call("op/call", { op: "task.get", input: { task } });
    await held.entered;
    advance(GLANCE_MS);
    const digest = (await reading) as { task: { folder?: Record<string, unknown> } };
    held.release();
    await held.finished;
    expect(digest.task.folder).toMatchObject({ path: expect.stringContaining("slow") as string });
    expect(digest.task.folder).not.toHaveProperty("missing");
  }, 60_000);
});

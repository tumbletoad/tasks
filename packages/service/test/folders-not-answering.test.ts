// A project's folder that does not answer, in a call that binds it: the look is bounded, so the
// call is refused once a drive would have woken, and the space's writes that arrived behind it go
// on, in the order they came. A folder that is only slow is bound, and a list does not call a folder missing because its
// look is late. A real service in this process, real sessions, fixture text only; the folder that
// does not answer is a stand-in for node:fs/promises that waits at one folder's stat until the test
// lets it go, and says when that late look has come back. The looks' clock is the test's, moved
// by hand: nothing waits real seconds.
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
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
const { deepestProject, GLANCE_MS, LOOK_MS, storedForm } = await import("../src/ops/folders.ts");
const { hereOf } = await import("../src/ops/here.ts");
const { holdLookClock, settled } = await import("./look-clock.ts");
const { classSession, errorOf, ownSpace } = await import("./ops-helpers.ts");
const { removeRuntimeDir, serviceEnv, tempRoot } = await import("./harness.ts");

const clock = holdLookClock();
/** Moves the looks' clock once the held look is the only one still waiting. */
const advance = async (ms: number) => {
  await clock.waiting(1);
  clock.advance(ms);
};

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
  clock.restore();
  for (const s of sessions) s.close();
  await service.stop();
  removeRuntimeDir(service);
  cleanup();
});

describe("[A1.3.15.folders.request-path] a project's folder that does not answer", () => {
  test("is refused once a drive would have woken, holds up the space's writes until then, which then go through in the order they came, and its late answer writes nothing", async () => {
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
      // A read answers while the folder still does not answer.
      const read = GroupListResult.parse(
        await second.call("op/call", { op: "group.manage", input: { action: "list" } }),
      );
      expect(read.action).toBe("list");
      // Every write takes its turn after the bind, once the look is given up: one that names a
      // project, and a capture that names none.
      const other = second.call(
        "op/call",
        {
          op: "group.manage",
          input: { action: "create", path: "Errands", request_id: "fixture-folder-late-0000002" },
        },
        { timeoutMs: 60_000 },
      );
      const capture = second.call(
        "op/call",
        {
          op: "task.add",
          input: {
            tasks: [{ title: "Fixture errand" }],
            request_id: "fixture-folder-late-0000005",
          },
        },
        { timeoutMs: 60_000 },
      );
      // A read sent after them on the same connection answers, so both have arrived: they wait.
      await second.call("op/call", { op: "group.manage", input: { action: "list" } });
      expect(await settled(other)).toBe(false);
      expect(await settled(capture)).toBe(false);
      // A drive that wakes answers well within LOOK_MS; this one has not.
      await advance(LOOK_MS);
      expect(errorOf(await stuck)).toMatchObject({
        code: "invalid_input",
        data: { reason: "not_answering" },
      });
      const made = GroupListResult.parse(await other);
      expect(made.action).toBe("create");
      const added = (await capture) as { as_of: string };
      // Committed in the order they came: the capture's position is after the create's.
      const position = (asOf: string) => Number(asOf.split(".")[1]);
      expect(position(added.as_of)).toBeGreaterThan(position(made.as_of));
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
    await advance(GLANCE_MS + 1_000);
    held.release();
    expect(GroupListResult.parse(await binding).action).toBe("create");
    await held.finished;

    const added = (await user.call("op/call", {
      op: "task.add",
      input: {
        tasks: [{ title: "Fixture slow task", under: "Slow/Fixture slow" }],
        request_id: "fixture-folder-late-0000004",
      },
    })) as { tasks: { ref: string }[] };
    const task = added.tasks[0]?.ref ?? "";
    // Its digest looks at the folder only briefly: a late look leaves "missing" unsaid.
    held = hold(join(work, "slow"));
    const reading = user.call("op/call", { op: "task.get", input: { task } });
    await held.entered;
    await advance(GLANCE_MS);
    const digest = (await reading) as { task: { folder?: Record<string, unknown> } };
    held.release();
    await held.finished;
    expect(digest.task.folder).toMatchObject({ path: expect.stringContaining("slow") as string });
    expect(digest.task.folder).not.toHaveProperty("missing");
  }, 60_000);

  test("a call's own working folder is matched while another project's folder does not answer", async () => {
    mkdirSync(join(work, "gone"), { recursive: true });
    const held = hold(join(work, "gone"));
    const found = hereOf(
      join(work, "repo"),
      {
        projects: [
          { project: "p_repo", path: join(work, "repo") },
          { project: "p_gone", path: join(work, "gone") },
        ],
        tasks: [],
      },
      { home, platform: process.platform },
    );
    await held.entered;
    // The other project's folder is only glanced at.
    await advance(GLANCE_MS);
    const here = await found;
    held.release();
    await held.finished;
    expect(here?.projects.get("p_repo")).toBe("exact");
    expect(here?.projects.has("p_gone")).toBe(false);
  }, 20_000);

  test("a capture through a link to a project's folder keeps that project while its folder answers slowly", async () => {
    mkdirSync(join(work, "linked"), { recursive: true });
    symlinkSync(join(work, "linked"), join(work, "link"), "junction");
    const platform = process.platform;
    const folder = storedForm(join(work, "link"), home, platform);
    const project = storedForm(join(work, "linked"), home, platform);
    if (typeof folder === "string" || typeof project === "string") throw new Error("no folder");
    // The link's own folder decides where the capture goes: it is waited for, past a glance.
    const held = hold(realpathSync(join(work, "linked")));
    const found = deepestProject(
      folder,
      [{ project: "p_linked", name: "Fixture", stored: project.stored }],
      {
        home,
        platform,
      },
    );
    await held.entered;
    await advance(GLANCE_MS + 1_000);
    held.release();
    expect(await found).toMatchObject({ exact: true, projects: [{ project: "p_linked" }] });
    await held.finished;
  }, 20_000);
});

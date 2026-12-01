// Adding a task to a tree space does the same work in a space of a few tasks as in one of many: the
// steps SQLite takes for the whole add (the project's lookup, the duplicate check, the commit and
// the answer read back), counted in the service's storage worker (steps.ts). The two spaces hold
// the same projects, and the same tasks where the new one goes; the larger one has more elsewhere.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { CheckedDriver, createSpace, DEFAULT_DRIVER, loadDriver } from "@ttasks/storage";
import { startService, type RunningService } from "../src/hub/service.ts";
import { opCall, type Caller } from "../src/ops/index.ts";
import { classSession } from "./ops-helpers.ts";
import { removeRuntimeDir, serviceEnv, tempRoot } from "./harness.ts";
import { countingWorker, stepsSoFar } from "./steps.ts";

const USER: Caller = { class: "cli-interactive", env: {} };
const HERE = "Home/Kitchen/Shelves";
/** The tasks only the larger space holds, all in another project. */
const ELSEWHERE = 600;

let service: RunningService;
let cleanup: () => void;
const spaces: Record<"small" | "large", string> = { small: "", large: "" };

let n = 0;
const rid = () => `fixture-add-steps-${String((n += 1)).padStart(6, "0")}`;
type Json = Record<string, unknown>;
const call = (space: string, op: string, input: Json): Promise<Json> =>
  opCall(service.ops, USER, { op, space, input: { ...input, request_id: rid() } }) as Promise<Json>;

const add = (space: string, count: number, title: string, place: Json): Promise<Json> =>
  call(space, "task.add", {
    tasks: Array.from({ length: count }, (_, k) => ({ title: `${title} ${String(k)}`, ...place })),
  });

beforeAll(async () => {
  const temp = tempRoot("tree-add-steps");
  cleanup = temp.cleanup;
  const home = join(temp.root, "h");
  service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    maintenance: false,
    say: () => undefined,
    spaceOptions: { startWorker: countingWorker },
  });
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const person = await classSession(home, service.endpoint.path, "cli-interactive");
  mkdirSync(join(temp.root, "s"), { recursive: true });
  try {
    for (const size of ["small", "large"] as const) {
      const folder = join(temp.root, "s", size);
      createSpace(checked, folder, {
        name: "Fixture",
        refPrefix: "M",
        machineId: service.ops.machine.id as `m_${string}`,
        ownerLabel: "user",
      });
      const opened = (await person.call("space/open", { path: folder })) as {
        space: { id: string };
      };
      const space = opened.space.id;
      spaces[size] = space;
      for (const path of [HERE, "Work/Reports"]) {
        await call(space, "group.manage", { action: "create", path });
      }
      await add(space, 10, "Fixture shelf task", { under: HERE });
      await add(space, 5, "Fixture inbox task", { inbox: true });
      if (size === "large") {
        for (let k = 0; k < ELSEWHERE; k += 25) {
          await add(space, 25, `Fixture report ${String(k)}`, { under: "Work/Reports" });
        }
      }
    }
  } finally {
    person.close();
  }
}, 120_000);

afterAll(async () => {
  await service.stop();
  removeRuntimeDir(service);
  cleanup();
});

/**
 * The fewest steps of three adds of `draft`: work the service does beside the add, such as a page's
 * read, only ever adds to one of them.
 */
async function stepsOfAdd(
  size: "small" | "large",
  draft: Json,
): Promise<{ steps: number; answer: Json }> {
  const space = spaces[size];
  let fewest = Number.POSITIVE_INFINITY;
  let answer: Json = {};
  for (let k = 0; k < 3; k += 1) {
    const before = await stepsSoFar(size);
    answer = await call(space, "task.add", { tasks: [draft] });
    fewest = Math.min(fewest, (await stepsSoFar(size)) - before);
  }
  return { steps: fewest, answer };
}

describe("[S2.tree.add.steps] adding a task on a tree space costs the same in a larger space", () => {
  test("into a project by its path, with the duplicate check finding its neighbour", async () => {
    const draft = { title: "Fixture shelf task 3", under: HERE };
    const small = await stepsOfAdd("small", draft);
    const large = await stepsOfAdd("large", draft);
    // The check read the project's tasks: the new one is close to one of them.
    expect(large.answer["warnings"]).toEqual([
      expect.stringMatching(/^tasks\.0: possible duplicate of M-\d+.*\(same project/u),
    ]);
    expect(small.steps).toBeGreaterThan(0);
    expect(large.steps).toBeLessThan(small.steps * 1.1);
  });

  test("to the Inbox", async () => {
    const draft = { title: "Fixture inbox task 2", inbox: true };
    const small = await stepsOfAdd("small", draft);
    const large = await stepsOfAdd("large", draft);
    expect(large.answer["warnings"]).toEqual([
      expect.stringMatching(/^tasks\.0: possible duplicate of M-\d+.*\(both in the Inbox/u),
    ]);
    expect(large.steps).toBeLessThan(small.steps * 1.1);
  });
});

describe("[S2.tree.add.duplicates] a tree's duplicate check compares where the tasks land", () => {
  test("two drafts of one call that name one project two ways each see its tasks once", async () => {
    const space = spaces.small;
    await call(space, "task.add", { tasks: [{ title: "Fixture renew passport", under: "Home" }] });
    const listed = await call(space, "group.manage", { action: "list", path: "Home" });
    const home = String(((listed["projects"] as Json[])[0] ?? {})["id"]);
    const added = await call(space, "task.add", {
      tasks: [
        { title: "Fixture renew passport", under: home },
        { title: "Fixture renew passport now", under: "Home" },
      ],
    });
    expect(added["warnings"]).toEqual([
      expect.stringMatching(
        /^tasks\.0: possible duplicate of M-\d+ \(same project, similar title\)$/u,
      ),
      expect.stringMatching(
        /^tasks\.1: possible duplicate of M-\d+, tasks\.0 \(same project, similar title\)$/u,
      ),
    ]);
  });
});

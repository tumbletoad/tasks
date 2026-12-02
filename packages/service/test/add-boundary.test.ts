// New tasks as a caller sends them, refused by the caller's own field names, and the projects a
// draft's path makes: named from the top, at most its last level, under levels that exist or that
// an earlier draft of the same call made; a missing level higher up is refused at that draft's
// `under` with the nearest paths, and nothing is made. The same for a finish's follow-ups. Fixture
// text only.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { treeWorld, type Space, type TreeWorld } from "./tree-world.ts";

let world: TreeWorld;
let w: Space;

beforeAll(async () => {
  world = await treeWorld("add-boundary");
  w = await world.space("tree");
  await w.call("group.manage", { action: "create", path: "Home/Renovation" });
  await w.call("group.manage", { action: "create", path: "Home/Garden" });
}, 120_000);
afterAll(async () => {
  await world.close();
});

/** The paths organize lists. */
const paths = async (): Promise<string[]> =>
  (
    (await w.call("group.manage", { action: "list" })) as { projects: { path: string }[] }
  ).projects.map((p) => p.path);

/** A refusal's first path and its suggestions. */
const issue = (body: { data?: unknown }): { path?: string; suggestions?: string[] } => {
  const data = body.data as { issues?: { path: string }[]; suggestions?: string[] } | undefined;
  return {
    ...(data?.issues?.[0] === undefined ? {} : { path: data.issues[0].path }),
    ...(data?.suggestions === undefined ? {} : { suggestions: data.suggestions }),
  };
};

describe("[S3.add.service] new tasks and the projects their paths make", () => {
  test("a missing level above the last is refused at that draft's under, and nothing is made", async () => {
    const before = await paths();
    // A typo higher up: refused as close to the level that is there.
    const refused = await w.refused("task.add", {
      tasks: [
        { title: "Fixture order the tiles", under: "Home/Renovation" },
        { title: "Fixture fit the worktop", under: "Home/Rennovation/Kitchen" },
      ],
    });
    expect(refused.code).toBe("invalid_input");
    expect(issue(refused.toBody())).toEqual({
      path: "tasks.1.under",
      suggestions: ["Home/Renovation"],
    });
    // A level that is no typo of another is refused too: only the last level is made.
    const missing = await w.refused("task.add", {
      tasks: [{ title: "Fixture grout the tiles", under: "Home/Bathroom/Tiles" }],
    });
    expect(missing.code).toBe("not_found");
    expect(issue(missing.toBody())).toEqual({ path: "tasks.0.under" });
    expect(await paths()).toEqual(before);
  });

  test("a call makes a new branch top down: each draft its last level, a later one below it", async () => {
    const added = (await w.call("task.add", {
      tasks: [
        { title: "Fixture clear the garage", under: "Garage" },
        { title: "Fixture hang the shelves", under: "Garage/Shelves" },
      ],
    })) as { tasks: { under?: string }[]; warnings: string[] };
    expect(added.tasks.map((t) => t.under)).toEqual(["Garage", "Garage/Shelves"]);
    expect(added.warnings.join()).toContain("Made 2 new projects");
    expect(await paths()).toEqual(expect.arrayContaining(["Garage", "Garage/Shelves"]));
  });

  test("a new project is named from the top: a nested project's name above it is refused with its path", async () => {
    const before = await paths();
    const refused = await w.refused("task.add", {
      tasks: [{ title: "Fixture dig the beds", under: "Garden/Beds" }],
    });
    expect(issue(refused.toBody())).toEqual({
      path: "tasks.0.under",
      suggestions: ["Home/Garden"],
    });
    expect(await paths()).toEqual(before);
    // Its name alone finds it, as an existing project's.
    const found = (await w.call("task.add", {
      tasks: [{ title: "Fixture weed the beds", under: "Garden" }],
    })) as { tasks: { under?: string }[] };
    expect(found.tasks[0]?.under).toBe("Home/Garden");
  });

  test("a draft's refused field is named at that draft", async () => {
    const status = await w.refused("task.add", {
      tasks: [{ title: "Fixture one" }, { title: "Fixture two", status: "fixture-unknown" }],
    });
    expect(issue(status.toBody()).path).toBe("tasks.1.status");
    const key = await w.refused("task.add", {
      tasks: [
        {
          title: "Fixture three",
          sources: [
            { key: "fixture:three-1", kind: "ticket", title: "Fixture ticket" },
            { key: "nocolon", kind: "ticket", title: "Fixture ticket" },
          ],
        },
      ],
    });
    expect(issue(key.toBody()).path).toBe("tasks.0.sources.1.key");
  });

  test("a finish's follow-up makes its last level only, and is refused at its own field", async () => {
    const added = (await w.call("task.add", { tasks: [{ title: "Fixture paint the fence" }] })) as {
      tasks: { ref: string }[];
    };
    const task = added.tasks[0]?.ref ?? "";
    await w.call("task.get", { task });
    const before = await paths();
    const refused = await w.refused("task.finish", {
      task,
      outcome: "Fixture painted.",
      follow_ups: [{ title: "Fixture second coat", under: "Home/Fense/Posts" }],
      base: w.seen(),
    });
    expect(issue(refused.toBody()).path).toBe("follow_ups.0.under");
    expect(await paths()).toEqual(before);
    const status = await w.refused("task.finish", {
      task,
      outcome: "Fixture painted.",
      follow_ups: [{ title: "Fixture second coat", status: "fixture-unknown" }],
      base: w.seen(),
    });
    expect(issue(status.toBody()).path).toBe("follow_ups.0.status");
  });

  test("a re-import with a key in another case finds its task and makes no project; two are ambiguous either way", async () => {
    const ticket = (key: string) => ({ key, kind: "ticket", title: "Fixture ticket" });
    const first = (await w.call("task.add", {
      tasks: [{ title: "Fixture fix the latch", sources: [ticket("jira:42")] }],
    })) as { tasks: { ref: string }[] };
    const before = await paths();
    const again = (await w.call("task.add", {
      tasks: [
        { title: "Fixture fix the latch", under: "Fixture Latches", sources: [ticket("JIRA:42")] },
      ],
    })) as { tasks: { result: string; ref?: string }[] };
    expect(again.tasks[0]).toMatchObject({ result: "exists", ref: first.tasks[0]?.ref });
    expect(await paths()).toEqual(before);
    await w.call("task.add", {
      tasks: [
        { title: "Fixture seven", sources: [ticket("jira:7")] },
        { title: "Fixture eight", sources: [ticket("jira:8")] },
      ],
    });
    const ambiguous = async (keys: readonly string[]) =>
      (
        (await w.call("task.add", {
          tasks: [{ title: "Fixture seven and eight", sources: keys.map(ticket) }],
        })) as { tasks: { ambiguous?: string[] }[] }
      ).tasks[0]?.ambiguous?.length;
    expect(await ambiguous(["JIRA:7", "JIRA:8"])).toBe(2);
    expect(await ambiguous(["jira:7", "jira:8"])).toBe(2);
  });

  test("a pasted under with spaces around a task's reference is a step of that task", async () => {
    const added = (await w.call("task.add", { tasks: [{ title: "Fixture build the shed" }] })) as {
      tasks: { ref: string }[];
    };
    const ref = added.tasks[0]?.ref ?? "";
    const before = await paths();
    const step = (await w.call("task.add", {
      tasks: [{ title: "Fixture pour the base", under: ` ${ref} ` }],
    })) as { tasks: { under?: string }[] };
    expect(step.tasks[0]?.under).toBe(ref);
    expect(await paths()).toEqual(before);
  });
});

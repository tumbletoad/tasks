// A space another computer used last, claimed here: the projects' and tasks' folders that are
// folders on this computer too come along, and the readable files that computer wrote are taken as
// this one's, so only a file a person edited is rescued. Services run in this process on temporary
// homes; fixture data only.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { createSpace, newId, WRITE_LIMITS, type Id } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { MARKS_FILE } from "../src/ops/marker.ts";
import { keepClaimedFolders } from "../src/hub/claimed-folders.ts";
import { startService, type RunningService } from "../src/hub/service.ts";
import type { OpeningSpace } from "../src/hub/spaces.ts";
import {
  registerSpaces,
  removeRuntimeDir,
  serviceEnv,
  stateOf,
  tempRoot,
  waitFor,
} from "./harness.ts";
import { classSession } from "./ops-helpers.ts";

const CALL = { timeoutMs: 60_000 };
const running: RunningService[] = [];
const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const service of running.splice(0)) {
    await service.stop();
    removeRuntimeDir(service);
  }
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A home of its own, as a machine with `machine` as its ID. */
function homeOf(root: string, name: string, machine: Id<"m">): string {
  const home = join(root, name);
  mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(stateOf(home), "machine.json"),
    JSON.stringify({
      machine_id: machine,
      name: `fixture-${name}`,
      created_at: "2026-12-01T08:00:00.000Z",
    }),
    { mode: 0o600 },
  );
  return home;
}

async function serve(home: string, folder: string): Promise<RunningService> {
  registerSpaces(home, [folder]);
  const service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    say: () => undefined,
  });
  running.push(service);
  await service.spacesSettled;
  return service;
}

/** Every file under `dir`, relative to it. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

interface FolderRow {
  owner: string;
  machine: string;
  path: string;
}

async function lastSeq(folder: string): Promise<number> {
  const { driver } = await checkedDriver();
  const conn = driver.open(join(folder, "space.db"), { readOnly: true, busyTimeoutMs: 5000 });
  try {
    return Number(conn.prepare("SELECT last_seq FROM space").get()?.["last_seq"]);
  } finally {
    conn.close();
  }
}

async function folderRows(folder: string): Promise<FolderRow[]> {
  const { driver } = await checkedDriver();
  const conn = driver.open(join(folder, "space.db"), { readOnly: true, busyTimeoutMs: 5000 });
  try {
    return conn
      .prepare(
        "SELECT owner_id, machine_id, path FROM folders WHERE deleted_at IS NULL ORDER BY path, machine_id",
      )
      .all()
      .map((row) => ({
        owner: String(row["owner_id"]),
        machine: String(row["machine_id"]),
        path: String(row["path"]),
      }));
  } finally {
    conn.close();
  }
}

describe("[A2.3.1.hub.claimed-folders] a claim brings the former owner's folders along where they are folders here", () => {
  test.each([
    {
      what: "a line added to a project's file",
      file: ["harbour", "_index.md"],
      edit: (text: string) => `${text}\nA line of the person's.\n`,
    },
    {
      what: "only the README's commit number changed",
      file: ["README.md"],
      edit: (text: string) =>
        text.replace(
          /As of commit (\d+),/u,
          (_, n: string) => `As of commit ${String(Number(n) + 1000)},`,
        ),
    },
  ])(
    "the projects' and tasks' folders that are here come along, with their markers; the readable files keep their folder lines, and only a person's edit is rescued ($what); the former owner's rows stay",
    async ({ file, edit }) => {
      const { root, cleanup } = tempRoot("claimed-folders");
      cleanups.push(cleanup);
      const before = newId("m");
      const here = newId("m");
      const work = (name: string) => join(root, "work", name);
      for (const name of ["harbour", "gone", "garden"]) mkdirSync(work(name), { recursive: true });
      mkdirSync(join(root, "spaces"));
      const folder = join(root, "spaces", "mira");
      createSpace(await checkedDriver(), folder, {
        name: "Mira",
        refPrefix: "M",
        machineId: before,
        ownerLabel: "user",
      });

      // The computer that used the space last binds two projects' folders and a task's.
      const homeA = homeOf(root, "a", before);
      const first = await serve(homeA, folder);
      const a = await classSession(homeA, first.endpoint.path, "cli-interactive");
      const call = (op: string, input: Record<string, unknown>) =>
        a.call("op/call", { op, input }, CALL) as Promise<Record<string, unknown>>;
      await call("folder.manage", {
        action: "add_project",
        project: "Harbour",
        folder: work("harbour"),
        request_id: "claimed-folders-01",
      });
      await call("folder.manage", {
        action: "add_project",
        project: "Gone",
        folder: work("gone"),
        request_id: "claimed-folders-02",
      });
      await call("task.add", {
        tasks: [{ title: "Garden bench", folder: work("garden") }],
        request_id: "claimed-folders-03",
      });
      a.close();
      const view = join(folder, "view");
      const taskFile = await waitFor(
        () =>
          (existsSync(view) ? readdirSync(view) : []).find((name) =>
            name.endsWith("-garden-bench.md"),
          ),
        30_000,
        "the task's file",
      );
      const lineOf = (text: string) => text.split("\n").find((line) => line.startsWith("folder:"));
      const line = await waitFor(
        () => lineOf(readFileSync(join(view, taskFile), "utf8")),
        30_000,
        "the task's folder line",
      );
      expect(line).toContain("garden");
      await first.stop();
      running.splice(running.indexOf(first), 1);
      removeRuntimeDir(first);
      const formerRows = await folderRows(folder);
      expect(formerRows.map((row) => row.machine)).toEqual([before, before, before]);

      // On this computer one of the folders is not there.
      rmSync(work("gone"), { recursive: true });
      // A person edited one of the readable files after the former owner's last pass.
      const edited = join(view, ...file);
      chmodSync(edited, 0o644);
      const editedText = edit(readFileSync(edited, "utf8"));
      writeFileSync(edited, editedText);
      const homeB = homeOf(root, "b", here);
      const second = await serve(homeB, folder);
      const b = await classSession(homeB, second.endpoint.path, "cli-interactive");
      const claimed = (await b.call("space/claim", { space: folder }, CALL)) as Record<
        string,
        unknown
      >;
      b.close();
      expect(claimed).toMatchObject({
        space: { state: "open" },
        folders: { kept: 2, not_here: 1 },
      });

      // The passes here show the space as it is now: each file of the former owner's is replaced
      // as one of ours, the folder that is not here is shown as none, and only the edit is rescued.
      const last = await lastSeq(folder);
      // A pass places the README last, so between passes there may be none.
      const readme = join(view, "README.md");
      await waitFor(
        () =>
          existsSync(readme) &&
          readFileSync(readme, "utf8").includes(`As of commit ${String(last)},`)
            ? true
            : undefined,
        30_000,
        "the pass of the claim's folders",
      );
      expect(lineOf(readFileSync(join(view, taskFile), "utf8"))).toBe(line);
      expect(lineOf(readFileSync(join(view, "gone", "_index.md"), "utf8"))).toBe("folder:");
      const rescued = filesUnder(join(folder, "rescued"));
      expect(rescued).toHaveLength(1);
      expect(readFileSync(join(folder, "rescued", rescued[0] ?? ""), "utf8")).toBe(editedText);

      // Each folder that came along is marked by this machine as a bind marks it.
      const marks = JSON.parse(readFileSync(join(stateOf(homeB), MARKS_FILE), "utf8")) as {
        marked: string[];
      };
      expect(marks.marked).toHaveLength(2);

      await second.stop();
      running.splice(running.indexOf(second), 1);
      removeRuntimeDir(second);
      const rows = await folderRows(folder);
      const of = (machine: string) =>
        rows.filter((row) => row.machine === machine).map(({ owner, path }) => ({ owner, path }));
      expect(of(before)).toEqual(formerRows.map(({ owner, path }) => ({ owner, path })));
      expect(of(here)).toEqual(
        formerRows
          .filter((row) => !row.path.includes("gone"))
          .map(({ owner, path }) => ({ owner, path })),
      );
    },
    180_000,
  );
});

/** A space claimed from `former`, whose reader answers `rounds` of candidates, one per read. */
function stubSpace(
  former: Id<"m">,
  here: Id<"m">,
  rounds: readonly (readonly { owner: string; path: string }[])[],
  refuse?: string,
) {
  const parent = newId("ai");
  const now = newId("ai");
  const lineage = JSON.stringify({
    forked_from: null,
    incarnations: [
      { incarnation: parent, epoch: 1, kind: "create", parent: null, machine_id: former, at: 1 },
      {
        incarnation: now,
        epoch: 2,
        kind: "claim",
        parent: { incarnation: parent, through_seq: 5 },
        machine_id: here,
        at: 2,
      },
    ],
  });
  let reads = 0;
  const requests: { request_id: string; commands: unknown[] }[] = [];
  const space = {
    id: newId("sp"),
    reader: {
      get: () => Promise.resolve({ lineage, authority_incarnation: now }),
      all: () => {
        const round = rounds[Math.min(reads, rounds.length - 1)] ?? [];
        reads += 1;
        return Promise.resolve(round.map((c) => ({ ...c, kind: "project" })));
      },
    },
    writer: {
      spaceId: newId("sp"),
      authority: { incarnation: now },
      actor: () => Promise.resolve("a_fixture"),
      submit: (request: { request_id: string; commands: unknown[] }) => {
        requests.push(request);
        return Promise.resolve(
          refuse === undefined
            ? { status: "applied" }
            : { status: "rejected", error: { code: refuse } },
        );
      },
    },
  } as unknown as OpeningSpace;
  return { space, requests, reads: () => reads };
}

describe("[A2.3.1.hub.claimed-folders.writes] the folders a claim brings along are written as the writer takes them", () => {
  const former = newId("m");
  const here = newId("m");
  const host = (home: string | undefined) => ({
    machine: here,
    home,
    platform: process.platform,
    reserved: () => [],
  });

  test("more folders than one request takes are written in several; a bind made meanwhile keeps its own folder; a missing folder is not here", async () => {
    const { root, cleanup } = tempRoot("claimed-writes");
    cleanups.push(cleanup);
    const shared = join(root, "shared");
    mkdirSync(shared);
    const many = Array.from({ length: WRITE_LIMITS.commands + 1 }, (_, i) => ({
      owner: `n_${String(i).padStart(4, "0")}`,
      path: shared,
    }));
    const missing = { owner: "n_missing", path: join(root, "missing") };
    const bound = { owner: "n_bound", path: shared };
    const { space, requests } = stubSpace(former, here, [
      [...many, missing, bound],
      [...many, missing],
    ]);
    const kept = await keepClaimedFolders(space, host(root), 30_000);
    expect(kept).toEqual({ kept: many.length, notHere: 1 });
    expect(requests.map((r) => r.commands.length)).toEqual([WRITE_LIMITS.commands, 1]);
    expect(new Set(requests.map((r) => r.request_id)).size).toBe(2);
    expect(JSON.stringify(requests)).not.toContain("n_bound");
  });

  test("a write the writer refuses is no count, and without a home nothing comes along", async () => {
    const { root, cleanup } = tempRoot("claimed-refused");
    cleanups.push(cleanup);
    const one = [{ owner: "n_one", path: root }];
    const refused = stubSpace(former, here, [one], "SPACE_BUSY");
    await expect(keepClaimedFolders(refused.space, host(root), 30_000)).rejects.toMatchObject({
      code: "SPACE_BUSY",
    });
    const homeless = stubSpace(former, here, [one]);
    expect(await keepClaimedFolders(homeless.space, host(undefined), 30_000)).toEqual({
      kept: 0,
      notHere: 0,
    });
    expect(homeless.requests).toEqual([]);
  });
});

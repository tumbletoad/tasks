// A tree space's backups through a running service, the way a person meets them: the daily backup
// the upkeep makes when the space opens on a day that has none, a backup by hand, a restore in
// place and into a new folder, and a claim. After a restore the space is whole: every table's
// rows as the backup held them, its search index as a rebuild makes it, and its readable files as
// the backup's state renders them. The service runs in this process on a temporary home with a
// clock the test moves; fixture text only.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { RpcSession } from "@ttasks/bridge/protocol";
import { createSpace, listBackups, newId, type Id } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { openReader } from "../../storage/src/open.ts";
import { treeHistoryProblems } from "../../storage/test/tree-helpers.ts";
import { startService, type RunningService } from "../src/hub/service.ts";
import {
  backupsOf,
  readLog,
  registerSpaces,
  removeRuntimeDir,
  serviceEnv,
  stateOf,
  tempRoot,
  waitFor,
} from "./harness.ts";
import { classSession, errorOf } from "./ops-helpers.ts";

const SLOW = 180_000;
const DAY = 86_400_000;
const running: RunningService[] = [];
const sessions: RpcSession[] = [];
const cleanups: (() => void)[] = [];

afterEach(async () => {
  for (const s of sessions.splice(0)) s.close();
  for (const service of running.splice(0)) {
    await service.stop();
    removeRuntimeDir(service);
  }
  for (const cleanup of cleanups.splice(0)) cleanup();
});

type Json = Record<string, unknown>;
type Rows = Record<string, string[]>;

/** Every row of every table but the search index's, each table's rows in a fixed order. */
async function rowsOf(folder: string): Promise<Rows> {
  const conn = openReader(await checkedDriver(), join(folder, "space.db"));
  try {
    return conn.transaction("deferred", () => {
      const out: Rows = {};
      const tables = conn
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' " +
            "AND name NOT LIKE 'search_%' ORDER BY name",
        )
        .all()
        .map((row) => String(row["name"]));
      for (const table of tables) {
        out[table] = conn
          .prepare(`SELECT * FROM "${table}"`)
          .all()
          .map((row) => JSON.stringify(row))
          .sort();
      }
      return out;
    });
  } finally {
    conn.close();
  }
}

/** What is wrong with the space's rows against its history, and its index against a rebuild. */
async function problemsOf(folder: string): Promise<string[]> {
  const conn = openReader(await checkedDriver(), join(folder, "space.db"));
  try {
    return conn.transaction("deferred", () => treeHistoryProblems(conn));
  } finally {
    conn.close();
  }
}

/**
 * Every file under the space's `view/`, by path, with its content's hash, or undefined while the
 * service is writing them (a file went away between the listing and its read). The README's line
 * that names the commit the files are as of is left out: a claim is a commit of its own. The
 * writer's own temporary files (`.<name>.<hash>.<tag>.tmp`) are not the space's files.
 */
function viewOf(folder: string): Record<string, string> | undefined {
  const view = join(folder, "view");
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") && entry.name.endsWith(".tmp")) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else {
        const name = relative(view, path).replaceAll("\\", "/");
        const text = readFileSync(path, "utf8");
        out[name] = createHash("sha256")
          .update(name === "README.md" ? text.replace(/^As of commit .*$/mu, "") : text)
          .digest("hex");
      }
    }
  };
  try {
    if (existsSync(view)) walk(view);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return undefined;
    throw error;
  }
  return out;
}

describe("[A1.5.restore.tree-whole] a tree space is backed up daily and by hand through the service, and restores whole", () => {
  test(
    "the daily backup comes by itself each day and a backup by hand is verified; a restore in place brings back every row, a search index equal to a rebuild and the readable files the backup's state renders; a restored copy is read-only until it is claimed",
    async () => {
      const { root, cleanup } = tempRoot("tree-backups");
      cleanups.push(cleanup);
      const machine = newId("m");
      const home = join(root, "h");
      mkdirSync(stateOf(home), { recursive: true, mode: 0o700 });
      writeFileSync(
        join(stateOf(home), "machine.json"),
        JSON.stringify({
          machine_id: machine,
          name: "fixture-machine",
          created_at: "2026-11-28T08:00:00.000Z",
        }),
        { mode: 0o600 },
      );
      mkdirSync(join(root, "spaces"));
      const folder = join(root, "spaces", "mira");
      const created = createSpace(await checkedDriver(), folder, {
        name: "Mira",
        refPrefix: "M",
        machineId: machine,
        ownerLabel: "user",
        tree: true,
      });
      const spaceId: Id<"sp"> = created.space.spaceId;
      const backups = backupsOf(home, spaceId);
      const project = join(root, "work", "fence");
      mkdirSync(project, { recursive: true });
      registerSpaces(home, [folder]);
      // The service's clock, by which the upkeep decides and dates its daily backups: today's local
      // noon as the test starts, moved on by whole days, so no 03:00 falls between two of its reads.
      const noon = new Date();
      noon.setHours(12, 0, 0, 0);
      let ahead = noon.getTime() - Date.now();
      const service = await startService({
        env: serviceEnv(home),
        identity: () => ({ root: false, elevated: false, package: null }),
        say: () => undefined,
        spaceOptions: { now: () => new Date(Date.now() + ahead) },
      });
      running.push(service);
      await service.spacesSettled;
      const user = await classSession(home, service.endpoint.path, "cli-interactive");
      sessions.push(user);
      const call = (method: string, params: Json) =>
        user.call(method, params, { timeoutMs: 120_000 }) as Promise<Json>;
      let request = 0;
      // The as_of of the last answer: what a change that names its base is based on.
      let base: unknown;
      const op = async (name: string, input: Json) => {
        const answer = await call("op/call", {
          op: name,
          input: {
            ...input,
            request_id: `tree-backups-${String((request += 1)).padStart(6, "0")}`,
          },
        });
        base = answer["as_of"] ?? base;
        return answer;
      };
      const runs = () => readLog(home).filter((line) => line["ev"] === "space.maintained");
      const upkeep = async (count: number) => {
        await waitFor(() => (runs().length >= count ? true : undefined), 60_000, "the upkeep");
        return runs()[count - 1];
      };
      const listed = () => listBackups(backups).backups;

      // The space opens: its first daily backup is due, made, and trial restored.
      expect(await upkeep(1)).toMatchObject({ backup: "taken", unverified: 0 });
      expect(listed().map((b) => [b.sidecar?.kind, b.state])).toEqual([["daily", "ok"]]);
      expect(service.spaces()[0]?.backup).toBeUndefined();

      // Tasks in a project with a folder, a note, a page, a routine, a finished task.
      await op("folder.manage", {
        action: "add_project",
        project: "Fence",
        area: "Garden",
        folder: project,
      });
      const added = await op("task.add", {
        tasks: [
          { title: "Fix the gate", area: "Garden", project: "Fence" },
          { title: "Order the paint" },
        ],
      });
      const [gate, paint] = (added["tasks"] as { id: string }[]).map((t) => t.id);
      await op("entry.add", { task: gate, kind: "note", text: "The hinge is loose" });
      await op("page.write", {
        action: "create",
        task: gate,
        title: "Gate",
        brief: "What the gate needs",
        body: "A new hinge and two screws.",
        why: "what to buy",
      });
      await op("routine.manage", {
        action: "make",
        title: "Water the beds",
        rule: "FREQ=WEEKLY;BYDAY=SA",
        tz: "Europe/Amsterdam",
      });
      await op("task.finish", { task: paint, outcome: "Ordered", base });

      // A backup by hand holds exactly the space as it is, and passed its trial restore.
      const kept = await rowsOf(folder);
      const made = (await call("space/backup", { space: folder }))["backup"] as Json;
      expect(made).toMatchObject({ kind: "manual", folder: backups });
      expect(await rowsOf(folder)).toEqual(kept);
      await call("view/rebuild", { space: folder });
      const view = await waitFor(() => viewOf(folder), 60_000, "the readable files");
      expect(Object.keys(view).some((file) => file.endsWith("-fix-the-gate.md"))).toBe(true);

      // The same day's next open makes no daily backup. Work after the backup, which a restore of
      // it takes back; the next day's open makes that day's daily backup.
      await call("space/close", { space: folder });
      await call("space/open", { path: folder });
      expect(await upkeep(2)).toMatchObject({ backup: "not_due", unverified: 0 });
      await op("task.add", { tasks: [{ title: "After the backup" }] });
      ahead += DAY;
      await call("space/close", { space: folder });
      await call("space/open", { path: folder });
      // Each day keeps its daily, and the backup by hand stays.
      expect(await upkeep(3)).toMatchObject({ backup: "taken", unverified: 0, removed: 0 });
      const all = listed();
      expect(all.map((b) => [b.sidecar?.kind, b.state])).toEqual([
        ["daily", "ok"],
        ["manual", "ok"],
        ["daily", "ok"],
      ]);
      const daily = all[0];
      expect(daily?.sidecar?.seq).toBeGreaterThan(Number(made["seq"]));
      expect(service.spaces()[0]?.backup).toBeUndefined();

      // A restore in place of the backup by hand: every row as it held them, with the claim's
      // commit and new authority on top; the index equal to a rebuild; the same readable files.
      const restored = await call("space/restore", { backup: made["name"], space: folder });
      // The space as it was before is kept beside it.
      expect(restored).toMatchObject({ epoch: 2, space: { state: "open" } });
      const replaced = (restored["space"] as { leftovers: string[] }).leftovers;
      expect(replaced.map((path) => existsSync(join(path, "space.db")))).toEqual([true]);
      const back = await rowsOf(folder);
      for (const table of Object.keys(kept)) {
        if (table === "space" || table === "commits") continue;
        expect(back[table], table).toEqual(kept[table]);
      }
      expect(back["commits"]?.length).toBe((kept["commits"]?.length ?? 0) + 1);
      for (const commit of kept["commits"] ?? []) expect(back["commits"]).toContain(commit);
      expect(back["commits"]?.find((c) => !kept["commits"]?.includes(c))).toContain("space.claim");
      expect(await problemsOf(folder)).toEqual([]);
      // The service writes the restored space's files by itself, and a rebuild finds nothing to fix.
      await waitFor(
        () => (JSON.stringify(viewOf(folder)) === JSON.stringify(view) ? true : undefined),
        60_000,
        "the restored space's readable files",
      );
      expect(await call("view/rebuild", { space: folder })).toMatchObject({
        renamed: 0,
        written: 0,
      });
      const found = await call("op/call", { op: "task.search", input: { q: "gate" } });
      expect(found["rows"]).toMatchObject([{ id: gate }]);

      // The next day's daily backup, restored into a new folder: a read-only copy, opened only
      // once the space is closed, and writable once claimed.
      const copy = join(root, "spaces", "mira-copy");
      const copied = await call("space/restore", { backup: daily?.name, of: folder, to: copy });
      expect(copied).toMatchObject({ read_only_copy: true, folder: copy });
      expect(String(copied["not_opened"])).toContain("two copies of one space are never open");
      expect(await problemsOf(copy)).toEqual([]);
      await call("space/close", { space: folder });
      await call("space/open", { path: copy });
      const refused = await op("task.add", { tasks: [{ title: "In the copy" }] }).then(
        () => undefined,
        errorOf,
      );
      expect(refused).toMatchObject({ code: "read_only", data: { reason: "read_only_copy" } });
      await call("space/claim", { space: copy });
      expect(
        (await op("task.add", { tasks: [{ title: "In the claimed copy" }] }))["tasks"],
      ).toMatchObject([{ result: "created" }]);
      expect(await problemsOf(copy)).toEqual([]);
    },
    SLOW,
  );
});

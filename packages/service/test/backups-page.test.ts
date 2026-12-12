// Settings > Backups over the page's routes, with a real service and one open space: a change of
// folder is proved by a backup there before it is kept, a refused one keeps the folder, a delete
// removes only what was listed, and only the signed-in page reaches any of it.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, sep } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type {
  BackupsChanged,
  BackupsDeleted,
  BackupsRead,
  BackupsView,
} from "@ttasks/contracts/backups";
import { listBackups, newId } from "@ttasks/storage";
import { AdminFailed } from "../src/hub/space-admin.ts";
import { backupFailure } from "../src/hub/space-verbs.ts";
import { configOf } from "./harness.ts";
import { post } from "./http-client.ts";
import { httpWorld, signIn, type HttpWorld } from "./http-world.ts";

const SLOW = { timeout: 240_000 };
const worlds: HttpWorld[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.close();
});

interface Answer {
  readonly status: number;
  readonly result: unknown;
  readonly error?: { code: string; message: string; data?: Record<string, unknown> };
}

describe("[A1.5.backup.page] Settings > Backups: where backups go, and deleting them", () => {
  test(
    "a folder change is proved by a backup there and says where the earlier backups stay; a refusal keeps the folder; a delete takes only what was listed",
    SLOW,
    async () => {
      const w = await httpWorld("backups-page");
      worlds.push(w);
      const { token } = await signIn(w);
      const port = w.port();
      const page = async (action: string, body: unknown): Promise<Answer> => {
        const reply = await post(port, `/api/v1/machine/${action}`, body, { token });
        return { status: reply.status, ...(JSON.parse(reply.body) as Omit<Answer, "status">) };
      };
      const toml = () => {
        const file = join(configOf(w.home), "machine.toml");
        return existsSync(file) ? readFileSync(file, "utf8") : "";
      };

      // Only the signed-in page.
      for (const action of ["backups", "backups_folder", "backups_delete"]) {
        expect((await post(port, `/api/v1/machine/${action}`, {})).status, action).toBe(401);
      }
      const first = (await page("backups", {})).result as BackupsView;
      expect(first.chosen).toBeUndefined();
      expect(first.folders).toHaveLength(1);
      const id = first.spaces[0]?.id ?? "";
      expect(id).toMatch(/^sp_/u);

      // A folder that is not there, or inside the space, is refused, and backups go where they went.
      const before = toml();
      for (const [folder, reason] of [
        [join(w.root, "nowhere"), "not_there"],
        [join(w.root, "s", "mira"), "inside_space"],
      ] as const) {
        const refused = await page("backups_folder", { folder });
        expect(refused.status, reason).toBe(400);
        expect(refused.error?.data?.["reason"]).toBe(reason);
        expect(refused.error?.message).toContain("so backups go where they went");
      }
      expect(toml()).toBe(before);

      // A folder on a drive: a backup is made there first, and the earlier ones stay listed.
      const drive = join(w.root, "drive");
      mkdirSync(drive);
      const changed = await page("backups_folder", { folder: drive });
      expect(changed.status, JSON.stringify(changed.error)).toBe(200);
      const done = changed.result as BackupsChanged;
      expect(done).toMatchObject({ proved: 1, earlier: { listed: true } });
      expect(done.view.chosen).toBeDefined();
      expect(done.view.folders).toHaveLength(2);
      expect(toml()).toContain("[backups]");
      expect(listBackups(join(drive, id)).backups.map((b) => b.state)).toEqual(["ok"]);

      // The drive's backups, read by the folder's key.
      const key = done.view.folders.find((f) => f.path === done.view.chosen)?.key ?? "";
      const read = (await page("backups_read", { key })).result as BackupsRead;
      if (read.state !== "read") throw new Error(`the drive read ${read.state}`);
      const row = read.spaces.find((s) => s.space === id)?.backups[0];
      if (row === undefined) throw new Error("no backup listed on the drive");
      expect(row).toMatchObject({ kind: "manual", state: "ok" });

      // A delete is bound to the backup as listed: another identity removes nothing.
      const other = `${row.id.slice(0, row.id.lastIndexOf("/"))}/${"A".repeat(22)}`;
      const kept = (await page("backups_delete", { backups: [other] })).result as BackupsDeleted;
      expect(kept).toEqual({ removed: 0, freed: 0, kept: [row.name] });
      // The attached files of the folder a space's backups go to now never go with them.
      expect(
        (await page("backups_delete", { backups: [row.id], files: `${key}/${id}` })).status,
      ).toBe(400);
      const deleted = (await page("backups_delete", { backups: [row.id] }))
        .result as BackupsDeleted;
      expect(deleted).toMatchObject({ removed: 1, kept: [] });
      expect(deleted.freed).toBeGreaterThan(0);
      expect(listBackups(join(drive, id)).backups).toEqual([]);

      // Back to TTasks' own folder: the drive is no longer one the list looks in, and is left as it is.
      const back = (await page("backups_folder", { folder: null })).result as BackupsChanged;
      expect(back.earlier).toMatchObject({ listed: false });
      expect(back.view.chosen).toBeUndefined();
      expect(back.view.folders).toHaveLength(1);
      expect(existsSync(join(drive, id))).toBe(true);
    },
  );

  test(
    "a space set back to the default loses its own setting also when the two are one folder; a link to a listed folder is that folder; attached files with no backup left list and go with Delete all",
    SLOW,
    async () => {
      const w = await httpWorld("backups-page-folders");
      worlds.push(w);
      const { token } = await signIn(w);
      const port = w.port();
      const page = async (action: string, body: unknown): Promise<Answer> => {
        const reply = await post(port, `/api/v1/machine/${action}`, body, { token });
        return { status: reply.status, ...(JSON.parse(reply.body) as Omit<Answer, "status">) };
      };
      const change = async (body: unknown): Promise<BackupsChanged> => {
        const answer = await page("backups_folder", body);
        expect(answer.status, JSON.stringify(answer.error)).toBe(200);
        return answer.result as BackupsChanged;
      };
      const toml = () => readFileSync(join(configOf(w.home), "machine.toml"), "utf8");
      const id = ((await page("backups", {})).result as BackupsView).spaces[0]?.id ?? "";
      const drive = join(w.root, "drive");
      const other = join(w.root, "other");
      mkdirSync(drive);
      mkdirSync(other);

      // The default on the drive, then the space a folder of its own: it left one backup there.
      await change({ folder: drive });
      const left = await change({ folder: other, space: id });
      const key = left.view.folders.find((f) => f.path === left.view.chosen)?.key ?? "";
      const read = async () => {
        const r = (await page("backups_read", { key })).result as BackupsRead;
        if (r.state !== "read") throw new Error(`the drive read ${r.state}`);
        return r.spaces.find((s) => s.space === id);
      };
      const [proof] = (await read())?.backups ?? [];
      if (proof === undefined) throw new Error("no backup left on the drive");

      // Its attached files stay after its last backup there goes, and still list with their room.
      const hash = "ab".padEnd(64, "0");
      mkdirSync(join(drive, id, "attachments", "sha256", "ab"), { recursive: true });
      writeFileSync(join(drive, id, "attachments", "sha256", "ab", hash), "12345");
      expect((await page("backups_delete", { backups: [proof.id] })).result).toMatchObject({
        removed: 1,
        kept: [],
      });
      expect(await read()).toMatchObject({ backups: [], files_size: 5 });
      const all = (await page("backups_delete", { backups: [], files: `${key}/${id}` }))
        .result as BackupsDeleted;
      expect(all).toMatchObject({ removed: 0, freed: 5, files: true });
      expect(existsSync(join(drive, id))).toBe(false);
      // Asked again, with the folder gone: the answer says so and claims nothing.
      const gone = await page("backups_delete", { backups: [], files: `${key}/${id}` });
      expect(gone.status).toBe(400);
      expect(gone.error?.data?.["reason"]).toBe("not_there");
      expect(gone.error?.message).toContain("nothing was deleted");

      // A space's folder in it that cannot be read leaves the read incomplete, the rest listed.
      if (process.platform !== "win32" && process.getuid?.() !== 0) {
        const locked = join(drive, newId("sp"));
        mkdirSync(locked);
        chmodSync(locked, 0o000);
        try {
          const partial = (await page("backups_read", { key })).result as BackupsRead;
          expect(partial).toMatchObject({ state: "read", incomplete: true });
        } finally {
          chmodSync(locked, 0o700);
        }
      }

      // The default becomes the space's own folder; the space set back to the default follows it,
      // its own setting gone, so a later change of the default takes it along.
      await change({ folder: other });
      const back = await change({ folder: null, space: id });
      expect(back.proved).toBe(0);
      expect(back.view.spaces[0]?.folder).toBeUndefined();

      // A link to the default is the default: no folder of the space's own, none listed twice.
      const link = join(w.root, "link");
      // A junction on Windows, which needs no privilege.
      symlinkSync(other, link, process.platform === "win32" ? "junction" : "dir");
      const linked = await change({ folder: link, space: id });
      expect(linked.view.spaces[0]?.folder).toBeUndefined();
      expect(linked.view.folders).toHaveLength(2);
      // The page finds the folder in use by its key: the space's is the default's.
      expect(linked.view.spaces[0]?.key).toBe(linked.view.key);

      // A link chosen is kept as the folder it leads to, and shown so.
      const toDrive = join(w.root, "to-drive");
      symlinkSync(drive, toDrive, process.platform === "win32" ? "junction" : "dir");
      const real = await change({ folder: toDrive });
      expect(real.view.chosen?.endsWith(`${sep}drive`)).toBe(true);
      expect(toml()).not.toContain("to-drive");
      expect(real.view.spaces[0]?.key).toBe(real.view.key);
    },
  );
});

describe("[A1.5.backup.page-now] Back up now on Settings > Backups is the backup space backup makes", () => {
  test(
    "a backup of the open space lands in its folder, marked by its trial restore; a folder that is away is said as such; only the signed-in page asks",
    SLOW,
    async () => {
      const w = await httpWorld("backups-page-now");
      worlds.push(w);
      const { token } = await signIn(w);
      const port = w.port();
      const ask = async (path: string, body: unknown): Promise<Answer> => {
        const reply = await post(port, path, body, { token });
        return { status: reply.status, ...(JSON.parse(reply.body) as Omit<Answer, "status">) };
      };
      const view = async () => (await ask("/api/v1/machine/backups", {})).result as BackupsView;
      const first = await view();
      const space = first.spaces[0];
      if (space === undefined) throw new Error("no space");
      expect(space.open).toBe(true);
      const manual = async (key: string) => {
        const read = (await ask("/api/v1/machine/backups_read", { key })).result as BackupsRead;
        if (read.state !== "read") throw new Error(`the folder read ${read.state}`);
        return (read.spaces.find((s) => s.space === space.id)?.backups ?? []).filter(
          (b) => b.kind === "manual",
        );
      };
      expect((await post(port, "/api/v1/space/backup", { space: space.id })).status).toBe(401);
      const before = await manual(space.key);

      const made = await ask("/api/v1/space/backup", { space: space.id });
      expect(made.status, JSON.stringify(made.error)).toBe(200);
      expect(made.result).toEqual({ id: space.id });
      const after = await manual(space.key);
      expect(after).toHaveLength(before.length + 1);
      const newest = after.find((b) => !before.some((o) => o.id === b.id));
      expect(newest).toMatchObject({ kind: "manual", state: "ok" });
      // Its trial restore passed: the list marks it as the one checked.
      expect((await view()).spaces[0]?.checked).toBe(newest?.created_at);

      // A space this computer does not list is not asked about.
      const unknown = await ask("/api/v1/space/backup", { space: newId("sp") });
      expect(unknown.error?.data?.["reason"]).toBe("replaced");

      // Its backups folder on a drive that is not connected: said as such, and nothing is made.
      const drive = join(w.root, "drive");
      mkdirSync(drive);
      const moved = await ask("/api/v1/machine/backups_folder", { folder: drive });
      expect(moved.status, JSON.stringify(moved.error)).toBe(200);
      renameSync(drive, `${drive}-away`);
      const away = await ask("/api/v1/space/backup", { space: space.id });
      expect(away.status).toBe(404);
      expect(away.error?.data?.["reason"]).toBe("backups_folder_missing");
      expect(away.error?.message).toContain("The backups folder for this space is not there");
      expect(existsSync(drive)).toBe(false);
    },
  );
});

describe("[A1.5.backup.failed-words] a backup made now that failed says whether one was made", () => {
  const said = (error: AdminFailed) => {
    const { message, hint } = backupFailure(error);
    return `${message} ${hint ?? ""}`.trim();
  };
  test("one made and kept that failed its trial restore is named; one not made says so", () => {
    const name = "manual-20261212T101500.000Z-e1-s9";
    expect(said(new AdminFailed("BACKUP_FAILED", name))).toBe(
      `The backup ${name} was made, but it does not pass a trial restore. Make a new one.`,
    );
    expect(said(new AdminFailed("BUNDLE_LIMIT_EXCEEDED", name, "the free disk space"))).toBe(
      `The backup ${name} was made, but the disk lacks the free space for its trial restore. Free some space, then make a new one.`,
    );
    expect(said(new AdminFailed("BACKUP_FAILED"))).toBe(
      "No backup was made. Check that the disk has free space and that the backups folder can be written, then try again.",
    );
    expect(said(new AdminFailed("BUNDLE_LIMIT_EXCEEDED", undefined, "the free disk space"))).toBe(
      "No backup was made: the disk is nearly full. Free some space, then back up again.",
    );
    // A bundle's size limit keeps the service's own words.
    expect(said(new AdminFailed("BUNDLE_LIMIT_EXCEEDED", undefined, "space.db"))).toBe(
      "It is over a limit of a bundle: the space's database is over 16 GB.",
    );
  });
});

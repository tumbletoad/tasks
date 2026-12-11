// Settings > Backups over the page's routes, with a real service and one open space: a change of
// folder is proved by a backup there before it is kept, a refused one keeps the folder, a delete
// removes only what was listed, and only the signed-in page reaches any of it.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type {
  BackupsChanged,
  BackupsDeleted,
  BackupsRead,
  BackupsView,
} from "@ttasks/contracts/backups";
import { listBackups } from "@ttasks/storage";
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
      expect((await page("backups_delete", { backups: [row.id], files: true })).status).toBe(400);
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
});

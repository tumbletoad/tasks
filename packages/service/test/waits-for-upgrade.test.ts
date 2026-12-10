// A space an earlier build made, whose upgrade cannot make its backup because its backups folder
// is on a drive that is not connected: it is not open, the page names it with why and Try the
// upgrade again, and a call on it gets one plain refusal, never a query this build's format names.
// The space is a real file of format 1.2 (`fixtures/older-waiting`, see blocked-since.test.ts).
// Services run in this process on temporary homes; fixture data only.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StorageWorker } from "@ttasks/storage";
import { afterEach, describe, expect, test } from "vitest";
import { SPACES_FOLDER } from "../src/hub/space-settings.ts";
import { stateOf } from "./harness.ts";
import { post } from "./http-client.ts";
import { httpWorld, signIn, type HttpWorld } from "./http-world.ts";
import { errorOf } from "./ops-helpers.ts";

const SLOW = { timeout: 240_000 };
const CALL = { timeoutMs: 120_000 };
const OLDER = join(import.meta.dirname, "fixtures", "older-waiting", "space");
const worlds: HttpWorld[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.close();
});

interface Row {
  id?: string;
  name?: string;
  state: string;
  reason?: string;
  message?: string;
  folder?: string;
  action?: string;
  copy?: string;
}

describe("[A2.3.1.hub.waits-for-upgrade] a space whose upgrade waits is not open, and says why and the one step", () => {
  test(
    "a space of format 1.2 whose backups drive is away: named with why and Try the upgrade again, every call refused plainly, and open with its tasks once the drive is back",
    SLOW,
    async () => {
      const w = await httpWorld(
        "waits-for-upgrade",
        {},
        {
          space: false,
          spaceOptions: { startWorker: () => StorageWorker.start({ driver: "node:sqlite" }) },
        },
      );
      worlds.push(w);
      // This machine is the one that made the space, so its upgrade is this machine's to run.
      const manifest = JSON.parse(readFileSync(join(OLDER, "space.json"), "utf8")) as {
        space_id: string;
        authority: { machine_id: string };
      };
      await w.stop();
      writeFileSync(
        join(stateOf(w.home), "machine.json"),
        JSON.stringify({
          machine_id: manifest.authority.machine_id,
          name: "fixture-machine",
          created_at: "2026-11-14T08:00:00.000Z",
        }),
        { mode: 0o600 },
      );
      await w.restart();
      const id = manifest.space_id;
      const folder = join(w.root, "s", "mira");
      cpSync(OLDER, folder, { recursive: true });
      // Its backups folder is set on a drive that is not connected.
      const drive = join(w.root, "drive");
      mkdirSync(join(stateOf(w.home), SPACES_FOLDER), { recursive: true, mode: 0o700 });
      writeFileSync(
        join(stateOf(w.home), SPACES_FOLDER, `${id}.json`),
        JSON.stringify({ format: 1, backup: { dir: join(drive, "backups") } }),
        { mode: 0o600 },
      );

      const user = await w.user();
      const opened = (await user.call("space/open", { path: folder }, CALL)) as { space: Row };
      expect(opened.space).toMatchObject({ state: "unavailable", reason: "migration_failed" });

      // The page: its name, why, and the one button.
      const { token } = await signIn(w);
      const page = async (path: string, body: unknown) =>
        JSON.parse((await post(w.port(), `/api/v1/space/${path}`, body, { token })).body) as {
          result?: Record<string, unknown>;
          error?: { code: string; message: string };
        };
      const list = async () => ((await page("list", {})).result as { spaces: Row[] }).spaces[0];
      const row = await list();
      expect(row).toMatchObject({
        id,
        name: "Mira",
        state: "unavailable",
        reason: "migration_failed",
        action: "upgrade",
      });
      // The words name the backups folder, as the person reads it.
      expect(row?.message).toMatch(
        /^This space waits for its upgrade, which makes a backup first, and its backups folder \((~|\/|[A-Z]:\\).+\) is missing\. Reconnect the drive it is on\.$/u,
      );
      expect(row?.message).toContain(`${join("drive", "backups")}) is missing`);

      // A person's call and an agent's get one refusal with the words, never a query error.
      const search = (s: typeof user) =>
        s.call(
          "op/call",
          { op: "task.search", input: { q: "fixture", scope: "all", limit: 50 }, space: id },
          CALL,
        );
      const error = errorOf(
        await search(user).then(
          () => undefined,
          (e: unknown) => e,
        ),
      );
      expect(error.code).toBe("space_unavailable");
      expect(error.data).toMatchObject({ reason: "not_served", state: "migration_failed" });
      expect(error.hint).toContain("Reconnect the drive it is on.");
      expect(error.hint).toContain("--retry-migration");

      // Close in the switcher names the copy the list showed, and closes it.
      expect(row?.copy).toBeDefined();
      const closed = await page("close", { space: id, copy: row?.copy });
      expect(closed.error).toBeUndefined();
      expect(closed.result).toMatchObject({ id });
      expect(await list()).toBeUndefined();
      await user.call("space/open", { path: folder }, CALL);

      // The drive is back: Try the upgrade again opens it, upgraded, with its tasks.
      mkdirSync(join(drive, "backups"), { recursive: true });
      const upgraded = await page("again", { space: id, folder: row?.folder, action: "upgrade" });
      expect(upgraded.error).toBeUndefined();
      expect(upgraded.result).toMatchObject({ id, state: "open" });
      const found = (await search(user)) as { rows: { title: string }[] };
      expect(found.rows.map((r) => r.title)).toContain("Fixture stays waiting");
    },
  );
});

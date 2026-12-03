// A space another computer or an earlier install wrote, made this machine's where it is: from the
// page (bound to the copy the tab shows) and over the socket, behind its backup, then upgraded as
// this machine's when it is older. Services run in this process on temporary homes; fixture data
// only.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createSpace, listBackups, newId, type Id } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { workerWithSteps } from "../../storage/test/worker-helpers.ts";
import { backupsOf, stateOf } from "./harness.ts";
import { post } from "./http-client.ts";
import { httpWorld, signIn, type HttpWorld } from "./http-world.ts";
import { errorOf } from "./ops-helpers.ts";

const SLOW = { timeout: 300_000 };
const CALL = { timeoutMs: 120_000 };
const worlds: HttpWorld[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.close();
});

/** A space another machine wrote, in `folder`. */
async function theirs(folder: string) {
  mkdirSync(dirname(folder), { recursive: true });
  return createSpace(await checkedDriver(), folder, {
    name: "Studio",
    ownerLabel: "Mira Okafor",
    machineId: newId("m"),
  });
}

interface Row {
  id: string;
  state: string;
  reason?: string;
  message?: string;
  folder?: string;
  copy?: string;
}

describe("[A2.3.1.hub.use-here] a space another computer used last is made this machine's where it is", () => {
  test(
    "the page's Use it on this computer claims the copy the tab shows, behind a backup, and the space opens",
    SLOW,
    async () => {
      const w = await httpWorld("use-here", {}, { space: false });
      worlds.push(w);
      const { token } = await signIn(w);
      const page = async (path: string, body: unknown) =>
        JSON.parse((await post(w.port(), path, body, { token })).body) as {
          result?: Record<string, unknown>;
          error?: { code: string; message: string };
        };
      const made = await theirs(join(w.root, "s", "studio"));
      const opened = (await page("/api/v1/space/open", { folder: made.folder })).result;
      const rows = async () =>
        ((await page("/api/v1/space/list", {})).result?.["spaces"] ?? []) as Row[];
      const [row] = await rows();
      // The page reads why, in the service's words with the folder in them, and the copy it shows.
      expect(row).toMatchObject({
        id: made.space.spaceId,
        state: "read_only",
        reason: "not_authority",
        copy: opened?.["copy"],
      });
      expect(row?.message).toContain("used this space last");
      expect(row?.message).not.toContain("<folder>");

      // A tab that shows another copy than the one served now claims nothing.
      const stale = await page("/api/v1/space/claim", {
        space: made.space.spaceId,
        copy: "0".repeat(24),
      });
      expect(stale.error?.code).toBe("space_unavailable");
      expect((await rows())[0]).toMatchObject({ state: "read_only", reason: "not_authority" });

      const claimed = await page("/api/v1/space/claim", {
        space: made.space.spaceId,
        copy: row?.copy,
      });
      expect(claimed.error).toBeUndefined();
      const answer = claimed.result ?? {};
      expect(answer).toMatchObject({ id: made.space.spaceId, name: "Studio" });
      // A new copy for the tab to load, and the backup of the space as it was.
      expect(answer["copy"]).toMatch(/^[0-9a-f]{24}$/u);
      expect(answer["copy"]).not.toBe(row?.copy);
      const backups = listBackups(backupsOf(w.home, made.space.spaceId)).backups;
      expect(backups.map((b) => [b.name, b.sidecar?.kind])).toEqual([
        [answer["backup"], "pre-claim"],
      ]);
      expect(backups[0]?.sidecar?.incarnation).toBe(made.space.authority.incarnation);
      expect((await rows())[0]).toMatchObject({ state: "open", copy: answer["copy"] });
      const user = await w.user();
      const added = (await user.call(
        "op/call",
        {
          op: "task.add",
          input: { tasks: [{ title: "Here now" }], request_id: "use-here-add-0001" },
          space: made.space.spaceId,
        },
        CALL,
      )) as { tasks: { ref: string }[] };
      expect(added.tasks).toHaveLength(1);
    },
  );

  test(
    "an older space is claimed, then upgraded as this machine's; a backup that cannot be made changes nothing; an upgrade that fails after the claim leaves the space this machine's",
    SLOW,
    async () => {
      // A build one step on: every space this test makes is at an older revision for it.
      let steps: "1.2" | "midway" = "1.2";
      const w = await httpWorld(
        "use-here-older",
        {},
        { space: false, spaceOptions: { startWorker: () => workerWithSteps(steps) } },
      );
      worlds.push(w);
      const user = await w.user();
      const studio = await theirs(join(w.root, "s", "studio"));
      const opened = (await user.call("space/open", { path: studio.folder }, CALL)) as {
        space: Row;
      };
      expect(opened.space).toMatchObject({ state: "read_only", reason: "not_authority" });

      // Its backups folder is set to one that is not there: nothing is claimed.
      const away = join(w.root, "away");
      writeSettings(w.home, studio.space.spaceId, { format: 1, backup: { dir: away } });
      const refused = await user.call("space/claim", { space: studio.folder }, CALL).then(
        () => undefined,
        (error: unknown) => errorOf(error),
      );
      expect(refused?.data?.["reason"]).toBe("backups_folder_missing");
      const still = (await user.call("space/list", {}, CALL)) as { spaces: Row[] };
      expect(still.spaces[0]).toMatchObject({ state: "read_only", reason: "not_authority" });

      writeSettings(w.home, studio.space.spaceId, { format: 1 });
      const claimed = (await user.call("space/claim", { space: studio.folder }, CALL)) as {
        space: Row;
        backup: string;
      };
      expect(claimed.space).toMatchObject({ state: "open" });
      expect(
        listBackups(backupsOf(w.home, studio.space.spaceId))
          .backups.map((b) => b.sidecar?.kind)
          .sort(),
      ).toEqual(["pre-claim", "pre-migrate"]);

      // A build whose upgrade fails midway: the claim is still the result, and the space is this
      // machine's at its revision, with the upgrade's own words.
      steps = "midway";
      const lab = await theirs(join(w.root, "s", "lab"));
      await user.call("space/open", { path: lab.folder }, CALL);
      const failed = (await user.call("space/claim", { space: lab.folder }, CALL)) as {
        space: Row;
        backup: string;
      };
      expect(failed.space).toMatchObject({ state: "read_only", reason: "migration_failed" });
      expect(failed.space.message).toContain("Your data is unchanged");
      expect(failed.backup).toMatch(/^pre-claim-/u);
    },
  );
});

/** This machine's settings for a space (space-settings.ts), as a person's `backup.dir` sets them. */
function writeSettings(home: string, spaceId: Id<"sp">, value: object): void {
  mkdirSync(join(stateOf(home), "spaces"), { recursive: true, mode: 0o700 });
  writeFileSync(join(stateOf(home), "spaces", `${spaceId}.json`), JSON.stringify(value), {
    mode: 0o600,
  });
}

// The page's own way out of a space that is not open: Try again (`space/open` of the folder the
// page shows), Try the upgrade again (the same with the retry) and Recover (`space/recover`), each
// bound to the space's ID and its folder, on real spaces in temporary homes. Fixture data only.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { CLI_NAME } from "@ttasks/brand";
import { createSpace, type Id } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { workerWithSteps } from "../../storage/test/worker-helpers.ts";
import { stateOf, waitFor } from "./harness.ts";
import { post } from "./http-client.ts";
import { httpWorld, openFeed, signIn, type HttpWorld } from "./http-world.ts";

const SLOW = { timeout: 300_000 };
const CALL = { timeoutMs: 120_000 };
const worlds: HttpWorld[] = [];
afterEach(async () => {
  for (const w of worlds.splice(0)) await w.close();
});

interface Row {
  id?: string;
  state: string;
  reason?: string;
  message?: string;
  folder?: string;
  action?: string;
  copy?: string;
}

interface Answer {
  result?: Record<string, unknown>;
  error?: { code: string; message: string };
}

/** The page's calls, as a signed-in tab makes them, on the service running now. */
async function pageOf(w: HttpWorld) {
  const { token } = await signIn(w);
  const call = async (path: string, body: unknown) =>
    JSON.parse((await post(w.port(), `/api/v1/space/${path}`, body, { token })).body) as Answer;
  /** The row of `id` as the page lists it, once its open has settled. */
  const row = (id: string) =>
    waitFor(
      async () => {
        const { result } = await call("list", {});
        const { spaces, unopened } = result as { spaces: Row[]; unopened: Row[] };
        const found = [...spaces, ...unopened].find((s) => s.id === id);
        return found === undefined || found.state === "opening" ? undefined : found;
      },
      60_000,
      `the row of ${id}`,
    );
  return { call, row };
}

describe("[A2.3.1.hub.ways-out] the page gets a space out of a state that is not open, where one press does", () => {
  test(
    "Try again opens a space whose folder is back, Recover plays back a crash's change; each acts only on the folder the page shows",
    SLOW,
    async () => {
      const w = await httpWorld("ways-out", {}, { space: false });
      worlds.push(w);
      const folder = join(w.root, "s", "studio");
      mkdirSync(dirname(folder), { recursive: true });
      const user = await w.user();
      const made = (await user.call("space/create", { name: "Studio", path: folder }, CALL)) as {
        space: { id: string };
      };
      const id = made.space.id;

      // Its folder away at a start: the page says why without a command, and offers Try again.
      await w.stop();
      renameSync(folder, `${folder}-away`);
      await w.restart();
      let page = await pageOf(w);
      const away = await page.row(id);
      expect(away).toMatchObject({ state: "unavailable", reason: "missing", action: "again" });
      // It names the folder: the page has no column for it.
      expect(away.message).toMatch(/^There is no space in \S+studio now\. /u);
      expect(away.message).toContain(`${away.folder ?? "-"} now.`);
      expect(away.message).toContain("connect it, then try again");
      expect(away.message).not.toContain(`${CLI_NAME} space open`);
      // The command line keeps its own words, with the command.
      const cli = (await (await w.user()).call("space/list", {}, CALL)) as { spaces: Row[] };
      expect(cli.spaces[0]?.message).toContain(`${CLI_NAME} space open <folder>`);

      // Still away: nothing opens, and the answer says so in the service's words.
      const still = await page.call("again", { space: id, folder: away.folder, action: "again" });
      expect(still.error?.message).toBe("No space folder is there.");
      // A folder the page did not show is not acted on.
      const other = await page.call("again", {
        space: id,
        folder: "~/elsewhere",
        action: "again",
      });
      expect(other.error?.code).toBe("space_unavailable");
      // Nor is a button the page did not show for this state, such as an upgrade.
      const upgrade = await page.call("again", {
        space: id,
        folder: away.folder,
        action: "upgrade",
      });
      expect(upgrade.error?.code).toBe("space_unavailable");

      renameSync(`${folder}-away`, folder);
      const opened = await page.call("again", { space: id, folder: away.folder, action: "again" });
      expect(opened.error).toBeUndefined();
      expect(opened.result).toMatchObject({ id, state: "open" });
      expect(opened.result?.["copy"]).toMatch(/^[0-9a-f]{24}$/u);
      // Open now: the button's state is gone, so a second press acts on nothing.
      const twice = await page.call("again", { space: id, folder: away.folder, action: "again" });
      expect(twice.error?.code).toBe("space_unavailable");

      // A crash's unfinished change beside the database: Recover, and the folder as it was stays.
      const session = await w.user();
      await session.call("space/close", { space: folder }, CALL);
      writeFileSync(join(folder, "space.db-journal"), "");
      await session.call("space/open", { path: folder }, CALL);
      page = await pageOf(w);
      const crashed = await page.row(id);
      expect(crashed).toMatchObject({ reason: "needs_recovery", action: "recover" });
      expect(crashed.message).toContain("The folder as it was is kept beside it.");
      expect(crashed.message).not.toContain(`${CLI_NAME} space recover`);
      const pressed = (route: string, action: string) =>
        page.call(route, { space: id, folder: crashed.folder, action });
      expect((await pressed("again", "again")).error?.code).toBe("space_unavailable");
      expect((await pressed("recover", "again")).error?.code).toBe("space_unavailable");
      const recovered = await pressed("recover", "recover");
      expect(recovered.error).toBeUndefined();
      expect(recovered.result).toMatchObject({ id, state: "open" });
      expect(readdirSync(dirname(folder)).some((n) => n.startsWith("studio.replaced-"))).toBe(true);
      expect(existsSync(join(folder, "space.db-journal"))).toBe(false);
    },
  );

  test(
    "Try the upgrade again retries a failed upgrade, behind its backup, and the space opens",
    SLOW,
    async () => {
      // A build whose upgrade fails midway, then one whose upgrade works.
      let steps: "midway" | "1.4" = "midway";
      const w = await httpWorld(
        "ways-out-upgrade",
        {},
        { space: false, spaceOptions: { startWorker: () => workerWithSteps(steps) } },
      );
      worlds.push(w);
      const machine = (
        JSON.parse(readFileSync(join(stateOf(w.home), "machine.json"), "utf8")) as {
          machine_id: Id<"m">;
        }
      ).machine_id;
      const folder = join(w.root, "s", "work");
      mkdirSync(dirname(folder), { recursive: true });
      const made = createSpace(await checkedDriver(), folder, {
        name: "Work",
        ownerLabel: "Fixture owner",
        machineId: machine,
      });
      const id = made.space.spaceId;
      const user = await w.user();
      await user.call("space/open", { path: folder }, CALL);
      const page = await pageOf(w);
      const failed = await page.row(id);
      expect(failed).toMatchObject({
        state: "read_only",
        reason: "migration_failed",
        action: "upgrade",
      });
      expect(failed.message).toContain("Your data is unchanged");
      expect(failed.message).not.toContain("--retry-migration");
      const cli = (await user.call("space/list", {}, CALL)) as { spaces: Row[] };
      expect(cli.spaces[0]?.message).toContain("--retry-migration");

      // Served read-only at its old revision: the tab's feed carries the page's words, the button
      // and the folder the button is bound to.
      const { token } = await signIn(w);
      const feed = await openFeed(w.port(), token);
      try {
        feed.send({ type: "subscribe", space: id });
        const snapshot = await feed.next((m) => m["type"] === "snapshot", 60_000);
        const head = snapshot["space"] as {
          folder?: string;
          read_only?: { reason: string; message?: string; action?: string };
        };
        expect(head.folder).toBe(failed.folder);
        expect(head.read_only).toMatchObject({ reason: "migration_failed", action: "upgrade" });
        expect(head.read_only?.message).toContain("It is tried again after an update.");
        expect(head.read_only?.message).not.toContain("--retry-migration");
      } finally {
        feed.ws.close();
      }

      steps = "1.4";
      const upgraded = await page.call("again", {
        space: id,
        folder: failed.folder,
        action: "upgrade",
      });
      expect(upgraded.error).toBeUndefined();
      expect(upgraded.result).toMatchObject({ id, state: "open" });
    },
  );
});

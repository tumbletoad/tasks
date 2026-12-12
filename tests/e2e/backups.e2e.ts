// Settings > Backups end to end against the real service: backups made days apart read as the
// lists read a time; a space's pill opens the folder window, where a folder of its own is proved
// by a backup into it; a folder that is away says so; a delete asks first and says what went; and
// the pill's menu takes the space back to the backups folder. Scratch folders of this run only.
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { backupSpace } from "../../packages/storage/src/index.ts";
import { checkedDriver } from "../../packages/testkit/src/index.ts";
import { test } from "./fixture.ts";
import { atRest, axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

const section = (page: Page) => page.locator('[data-part="backups"]');
const space = (page: Page, name: string) => section(page).getByRole("region", { name });
const pill = (scope: Locator) => scope.locator('[data-part="place"]').first();
const toast = (page: Page) => page.locator('[data-part="toast-text"]');

/** Backups of `id` dated `days` ago by the test's clock, into TTasks's own backups folder. */
async function madeBefore(
  world: World,
  id: string,
  backups: readonly (readonly [days: number, kind: Parameters<typeof backupSpace>[2]["kind"]])[],
): Promise<void> {
  const listed = (await world.space("list", {})) as { spaces: { id?: string; folder: string }[] };
  const folder = listed.spaces.find((s) => s.id === id)?.folder;
  if (folder === undefined) throw new Error(`no space ${id}`);
  const backupDir = join(`${world.home}-backups`, id);
  mkdirSync(backupDir, { recursive: true });
  const checked = await checkedDriver();
  const now = Date.now();
  for (const [days, kind] of backups) {
    await backupSpace(checked, folder, { kind, backupDir, now: () => now - days * DAY_MS });
  }
}

/** Pictures of the page as it stands, in Washi and Sumi, at a desk's width and a phone's. */
async function pictures(
  page: Page,
  world: World,
  name: string,
  home: string,
  open?: () => Promise<void>,
): Promise<void> {
  await eachTheme(world, async (theme) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      // Nothing under the pointer: the page at rest, or the menu `open` opens.
      await page.mouse.move(1, 1);
      await open?.();
      await atRest(page);
      await picture(page, `backups-${name}-${theme}-${String(width)}.png`, { home });
      if (open !== undefined) await page.keyboard.press("Escape");
    }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("[A1.5.backup.page-e2e] Settings > Backups shows each space's folder, lists the backups and deletes one", () => {
  test("backups days apart read as dates, a space's pill gives it a folder of its own, one that is away says so, one backup is deleted after the confirmation, and the menu takes the space back @one-browser", async ({
    page,
    world,
  }) => {
    // In the world's own folder, which the pictures show as the home: no folder of this machine.
    const home = dirname(world.home);
    const drive = join(home, "drive");
    const away = join(home, "drive-away");
    mkdirSync(drive);
    try {
      await signIn(page, world, `/s/${world.mira.id}/settings/backups`);
      await showsSpace(page, world.mira.name);
      const found = section(page).locator('[data-part="chosen"]');
      await expect(found).toHaveText("Backups found");
      // Before the first backups: the service made one of each space at its start, so the folders
      // answer with none here, as on a computer where none was made yet.
      const reads = "**/api/v1/machine/backups_read";
      await page.route(reads, async (route) => {
        const { key } = route.request().postDataJSON() as { key: string };
        await route.fulfill({ json: { result: { key, state: "read", spaces: [] } } });
      });
      await page.reload();
      await expect(space(page, world.mira.name)).toContainText("No backups here yet");
      await pictures(page, world, "empty", home);
      await page.unroute(reads);

      await madeBefore(world, world.mira.id, [
        [0, "manual"],
        [1, "daily"],
        [2, "daily"],
        [6, "pre-migrate"],
      ]);
      await madeBefore(world, world.studio.id, [
        [3, "daily"],
        [4, "daily"],
      ]);
      await page.reload();
      const mira = space(page, world.mira.name);
      const lines = mira.locator('[data-part="backup"]');
      // With the daily backup the service made at its start.
      await expect(lines).toHaveCount(5, { timeout: SLOW_MS });
      // Today's reads as a time, another day's with its date, as the lists read a time.
      await expect(lines.nth(0)).toHaveText(/^\d{2}:\d{2}Made by you/);
      await expect(lines.nth(4)).toHaveText(/^\d{1,2} \w{3}, \d{2}:\d{2}Before an upgrade/);
      // A space that follows the backups folder has a quiet pill that says so.
      await expect(pill(mira)).toHaveText("Backups folder");

      // Studio's pill opens the folder window; the folder is proved by a backup into it.
      const studio = space(page, world.studio.name);
      await pill(studio).click();
      const dialog = page.getByRole("dialog", { name: `Backups folder of ${world.studio.name}` });
      await dialog.getByRole("combobox", { name: "Folder" }).fill(drive);
      await pictures(page, world, "window", home);
      await dialog.getByRole("button", { name: "Use this folder" }).click();
      await expect(dialog).toHaveCount(0, { timeout: SLOW_MS });
      await expect(section(page).getByRole("status")).toContainText("are listed below");
      await expect(pill(studio)).toContainText("drive");
      // The proof in the drive, then the three left in TTasks's own folder under its path.
      await expect(studio.locator('[data-part="backup"]')).toHaveCount(4, { timeout: SLOW_MS });
      await expect(studio.locator('[data-part="delete-all"]')).toHaveCount(1);
      expect(await axeFound(page, ['[data-part="backups"]'])).toEqual([]);
      await pictures(page, world, "rest", home);

      await pictures(page, world, "menu", home, async () => {
        await pill(studio).click({ button: "right" });
        await expect(page.getByRole("menuitem", { name: "Use the backups folder" })).toBeVisible();
      });

      await lines.nth(1).click();
      await lines.nth(2).click();
      await expect(found).toContainText("2 backups chosen");
      await pictures(page, world, "chosen", home);
      await lines.nth(2).click();
      await expect(found).toContainText("1 backup chosen");
      await found.getByRole("button", { name: "Delete", exact: true }).click();
      const confirm = page.getByRole("alertdialog", { name: "Delete this backup?" });
      await expect(confirm).toContainText(world.mira.name);
      expect(await axeFound(page, ['[role="alertdialog"]'])).toEqual([]);
      await pictures(page, world, "confirm", home);
      await confirm.getByRole("button", { name: "Delete backup" }).click();
      await expect(toast(page)).toContainText("1 backup deleted");
      await expect(lines).toHaveCount(4);
      await expect(found).toHaveText("Backups found");

      // A folder that is away keeps its place and says so.
      renameSync(drive, away);
      await page.reload();
      await expect(studio).toContainText("Not connected", { timeout: SLOW_MS });
      await pictures(page, world, "away", home);
      renameSync(away, drive);
      await page.reload();
      await expect(studio.locator('[data-part="backup"]')).toHaveCount(4, { timeout: SLOW_MS });

      // Back to the backups folder from the pill's menu: the drive keeps its backup, and no space
      // uses it now, so it is no longer listed.
      await pill(studio).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Use the backups folder" }).click();
      await expect(section(page).getByRole("status")).toContainText("no longer listed", {
        timeout: SLOW_MS,
      });
      await expect(pill(studio)).toHaveText("Backups folder");
    } finally {
      for (const folder of [drive, away]) {
        rmSync(folder, { recursive: true, force: true, maxRetries: 60, retryDelay: 250 });
      }
    }
  });
});

/** The two pictures of a state: Washi at a desk's width, Sumi at a phone's. */
async function twoPictures(page: Page, world: World, name: string, home: string): Promise<void> {
  for (const [theme, width] of [
    ["washi", 1440],
    ["sumi", 390],
  ] as const) {
    await eachTheme(world, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.mouse.move(1, 1);
      await atRest(page);
      await picture(page, `backup-now-${name}-${theme}-${String(width)}.png`, { home });
    }, [theme]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("[A1.5.backup.page-now-e2e] Back up now makes a backup from Settings > Backups", () => {
  test("a press says it is backing up while the page stays in use, the backup then stands in the list checked by its restore, and a refusal says why @one-browser", async ({
    page,
    world,
  }) => {
    const home = dirname(world.home);
    await signIn(page, world, `/s/${world.mira.id}/settings/backups`);
    await showsSpace(page, world.mira.name);
    const mira = space(page, world.mira.name);
    const lines = mira.locator('[data-part="backup"]');
    await expect(lines).not.toHaveCount(0, { timeout: SLOW_MS });
    const count = await lines.count();
    const now = mira.getByRole("button", { name: `Back up ${world.mira.name} now` });
    await expect(now).toHaveText("Back up now");
    await twoPictures(page, world, "rest", home);

    // Held on its way: it says so, cannot start a second, and the rest of the page stays in use.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/space/backup", async (route) => {
      await held;
      await route.continue();
    });
    await now.click();
    const making = mira.locator('[data-part="backup-now"]');
    await expect(making).toHaveText("Backing up…");
    await expect(making).toBeDisabled();
    await twoPictures(page, world, "making", home);
    const studio = space(page, world.studio.name);
    await expect(studio.getByRole("button", { name: /^Back up/u })).toBeEnabled();
    await lines.first().click();
    await expect(section(page).locator('[data-part="chosen"]')).toContainText("1 backup chosen");
    await section(page).getByRole("button", { name: "Clear" }).click();
    release();

    // Done: one more, made by you, and its trial restore passed.
    await expect(lines).toHaveCount(count + 1, { timeout: SLOW_MS });
    await expect(now).toHaveText("Back up now");
    await expect(lines.first()).toHaveText(/^\d{2}:\d{2}Made by youChecked by a restore/u);
    await twoPictures(page, world, "done", home);
    await page.unroute("**/api/v1/space/backup");

    // A backup made whose trial restore failed: said in the service's words, and the list is read
    // again, as the backup stays.
    const kept = "manual-20261212T101500.000Z-e1-s9";
    await page.route("**/api/v1/space/backup", (route) =>
      route.fulfill({
        status: 503,
        json: {
          error: {
            code: "storage_failed",
            message: `The backup ${kept} was made, but it does not pass a trial restore.`,
            hint: "Make a new one.",
            data: { cause: "BACKUP_FAILED" },
          },
        },
      }),
    );
    const readAgain = page.waitForRequest("**/api/v1/machine/backups_read");
    await now.click();
    const said = mira.locator('[data-part="backup-said"]');
    await expect(said).toHaveText(
      `The backup ${kept} was made, but it does not pass a trial restore. Make a new one.`,
    );
    await readAgain;
    await expect(now).toHaveText("Back up now");
    expect(await axeFound(page, ['[data-part="backups"]'])).toEqual([]);
    await twoPictures(page, world, "refused", home);
    await page.unroute("**/api/v1/space/backup");

    // A backup that leaves out a file the space lost names it, as the command does.
    await page.route("**/api/v1/space/backup", (route) =>
      route.fulfill({ json: { result: { id: world.mira.id, missing: ["receipt.txt"] } } }),
    );
    await now.click();
    await expect(said).toHaveText(
      "The backup leaves out this file, which no copy held whole: receipt.txt",
    );
    await expect(now).toHaveText("Back up now");
    await twoPictures(page, world, "lost", home);
    await page.unroute("**/api/v1/space/backup");
  });
});

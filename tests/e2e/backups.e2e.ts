// Settings > Backups end to end against the real service: a backups folder chosen in the folder
// window is proved by a backup of each open space there, the list shows each space's backups, a
// delete asks first and says what went, and the way back to TTasks's own folder says the chosen one
// is no longer listed. Scratch folders of this run only.
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

const section = (page: Page) => page.locator('[data-part="backups"]');
const change = (page: Page) =>
  section(page).locator('[data-setting="folder"]').getByRole("button", { name: "Change…" });
const folderField = (scope: Locator) => scope.getByRole("combobox", { name: "Folder" });
const toast = (page: Page) => page.locator('[data-part="toast-text"]');

test.describe("[A1.5.backup.page-e2e] Settings > Backups chooses a folder, lists the backups and deletes one", () => {
  test("a chosen folder holds a backup of each open space, one is deleted after the confirmation, and TTasks's own folder comes back @one-browser", async ({
    page,
    world,
  }) => {
    // In the world's own folder, which the pictures show as the home: no folder of this machine.
    const home = dirname(world.home);
    const drive = join(home, "drive");
    mkdirSync(drive);
    try {
      await signIn(page, world, `/s/${world.mira.id}/settings/backups`);
      await showsSpace(page, world.mira.name);
      await expect(section(page).getByText("Backups found")).toBeVisible();

      await change(page).click();
      const dialog = page.getByRole("dialog", { name: "Backups folder" });
      await folderField(dialog).fill(drive);
      await dialog.getByRole("button", { name: "Use this folder" }).click();
      await expect(dialog).toHaveCount(0, { timeout: SLOW_MS });
      await expect(section(page).getByRole("status")).toContainText("are listed below");

      const mira = section(page).getByRole("region", { name: world.mira.name });
      const lines = mira.locator('[data-part="backup"]');
      await expect(lines.first()).toContainText("Made by you", { timeout: SLOW_MS });
      const before = await lines.count();
      await eachTheme(world, async (theme) => {
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await picture(page, `backups-${theme}-${String(width)}.png`, { home });
        }
      });
      await page.setViewportSize({ width: 1440, height: 900 });

      await lines.first().click();
      await expect(section(page).locator('[data-part="chosen"]')).toContainText("1 backup chosen");
      await section(page).getByRole("button", { name: "Delete", exact: true }).click();
      const confirm = page.getByRole("alertdialog", { name: "Delete this backup?" });
      await expect(confirm).toContainText(world.mira.name);
      expect(await axeFound(page, ['[role="alertdialog"]'])).toEqual([]);
      await picture(page, "backups-confirm.png", { home });
      await confirm.getByRole("button", { name: "Delete backup" }).click();
      await expect(toast(page)).toContainText("1 backup deleted");
      await expect(lines).toHaveCount(before - 1);

      // Back to TTasks's own folder: the drive keeps its backups and is no longer listed.
      await change(page).click();
      await dialog.getByRole("button", { name: "Use TTasks's own folder" }).click();
      await expect(section(page).getByRole("status")).toContainText("no longer listed", {
        timeout: SLOW_MS,
      });
    } finally {
      rmSync(drive, { recursive: true, force: true, maxRetries: 60, retryDelay: 250 });
    }
  });
});

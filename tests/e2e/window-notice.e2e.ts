// A tab that `ttasks open` opened because TTasks's window did not start (`w=` in its sign-in
// fragment) says why once, above every screen (also one outside a space, such as the space
// chooser), with the administrator's AppArmor commands and their scope, and the person's own
// choice; dismissed, it stays away in this browser. A browser's offline bar offers no Reconnect:
// that is the window's. Pictures at 1,440 and 390 px for review. Fixture data only.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { picture, showsSpace } from "./page.ts";

const notice = (page: Page) => page.locator('[data-part="window-notice"]');

async function namesBothWaysOut(page: Page): Promise<void> {
  await expect(notice(page)).toContainText("does not let its window use Chromium's sandbox");
  await expect(notice(page)).toContainText("ttasks open --no-sandbox");
  await expect(notice(page).locator("pre")).toContainText(
    "apparmor_parser -r /etc/apparmor.d/ttasks",
  );
  await expect(notice(page)).toContainText("every account's TTasks install under /home");
}

test.describe("[A5.web.window-notice] the tab says why the window did not start", () => {
  test("the notice names both ways out once, on every screen, and stays away once dismissed", async ({
    page,
    world,
  }) => {
    // Outside a space: a link to a space this machine does not have lands on the chooser.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${await world.signInUrl("/s/no-such-space")}&w=apparmor`);
    await expect(page.locator('[data-part="unknown-space"]')).toBeVisible();
    await namesBothWaysOut(page);

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const url = await world.signInUrl(`/s/${world.mira.id}/inbox`);
      await page.goto(`${url}&w=apparmor`);
      if (width >= 1024) await showsSpace(page, world.mira.name);
      await namesBothWaysOut(page);
      // The fragment is gone from the address at once: the reason is in no link or history entry.
      expect(page.url()).not.toContain("w=");
      await picture(page, `window-notice-${String(width)}.png`);
      if (width === 390) {
        await notice(page).getByRole("button", { name: "Got it" }).click();
        await expect(notice(page)).toHaveCount(0);
        await page.goto(`${await world.signInUrl(`/s/${world.mira.id}/inbox`)}&w=apparmor`);
        await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
        await expect(notice(page)).toHaveCount(0);
      }
    }
    await expect(page.getByRole("button", { name: "Reconnect" })).toHaveCount(0);
  });
});

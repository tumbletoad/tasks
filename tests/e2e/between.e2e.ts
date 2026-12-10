// The page between spaces: a tab of a space closed on this computer names it and opens it again
// where the tab was, and a new tab on a computer with several spaces of the person's and no default
// asks which, with Make default beside each so the question does not come back. Neither shows
// anything that needs an open space. Pictures in both themes at 1,440 and 390 px. Fixture data only.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { answerOf, eachTheme, linkTab, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

/** Nothing of a space: no side menu, no search, no quick add, no New project. */
async function offersNoSpace(page: Page): Promise<void> {
  await expect(page.getByRole("navigation", { name: "Views and projects" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Search" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);
  await expect(page.getByText("New project")).toHaveCount(0);
}

async function pictures(page: Page, name: string, theme: string): Promise<void> {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await picture(page, `${name}-${theme}-${String(width)}.png`, { fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("[A7.3.12.e2e.between] The page between spaces", () => {
  test("a tab of a closed space names it, offers nothing of it, and Open again brings it back in place", async ({
    page,
    world,
  }) => {
    const { mira, studio, quiet } = world;
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, world, `/s/${studio.id}/inbox`);
    await showsSpace(page, studio.name);
    await world.space("close", { space: studio.id });

    const open = page.getByRole("button", { name: "Open again" });
    await eachTheme(world, async (theme) => {
      await page.reload();
      await expect(
        page.getByRole("heading", { name: `${studio.name} is closed on this computer` }),
      ).toBeVisible({ timeout: SLOW_MS });
      await pictures(page, "closed", theme);
    });
    // The way back has the focus, and the other spaces are there to go to.
    await expect(open).toBeFocused();
    await offersNoSpace(page);
    for (const other of [mira, quiet]) {
      await expect(page.getByRole("link", { name: other.name })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: studio.name })).toHaveCount(0);

    await page.keyboard.press("Enter");
    await showsSpace(page, studio.name);
    await expect(page).toHaveURL(`${world.origin}/s/${studio.id}/inbox`);
  });

  test("several spaces and no default: the choice goes to that space, and Make default ends the question", async ({
    page,
    world,
  }) => {
    const { mira, studio, quiet } = world;
    // The world's spaces as a computer whose default was never chosen lists them, until one is.
    let chosen = false;
    await page.route("**/api/v1/space/list", async (route) => {
      const response = await answerOf(route);
      const body = (await response.json()) as { result: Record<string, unknown> };
      await route.fulfill({
        response,
        json: chosen ? body : { ...body, result: { ...body.result, default: null } },
      });
    });
    await page.route("**/api/v1/space/default", async (route) => {
      chosen = true;
      await route.continue();
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const choose = page.getByRole("heading", { name: "Choose a space" });
    await signIn(page, world, "/");
    await eachTheme(world, async (theme) => {
      await page.reload();
      await expect(choose).toBeVisible({ timeout: SLOW_MS });
      await pictures(page, "choose", theme);
    });
    await offersNoSpace(page);
    const spaces = page.getByRole("region", { name: "Choose a space" }).getByRole("link");
    await expect(spaces).toHaveText([mira.name, studio.name, quiet.name]);
    await expect(spaces.first()).toBeFocused();

    // The keyboard reaches the next space and goes to it.
    await page.keyboard.press(linkTab(page));
    await expect(
      page.getByRole("button", { name: `Make ${mira.name} the default space` }),
    ).toBeFocused();
    await page.keyboard.press(linkTab(page));
    await expect(spaces.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await showsSpace(page, studio.name);

    await signIn(page, world, "/");
    await page.getByRole("button", { name: `Make ${quiet.name} the default space` }).click();
    await expect(page.getByRole("status")).toHaveText(`New tabs open ${quiet.name}.`);
    await expect(page.getByRole("button", { name: /^Make .* the default space$/u })).toHaveCount(0);
    await expect(page.getByRole("listitem").filter({ hasText: quiet.name })).toContainText(
      "Default",
    );
    await expect(spaces.nth(2)).toBeFocused();
    await pictures(page, "made-default", "washi");
    await page.reload();
    await showsSpace(page, quiet.name);
  });
});

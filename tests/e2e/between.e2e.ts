// The page between spaces: a tab of a space closed on this computer names it and opens it again
// where the tab was (a tab that had it loaded keeps its rows, with Open again above them), a new
// tab with every space closed leads with the closed default, and a new tab on a computer with
// several spaces of the person's and no default asks which, with Make default beside each so the
// question does not come back. None shows anything that needs an open space. Pictures in both
// themes at 1,440 and 390 px. Fixture data only.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { answerOf, eachTheme, linkTab, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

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

/**
 * Each theme, in a tab whose space was closed: it has no feed to learn the theme from, so it is set
 * as the feed would set it.
 */
async function inEachTheme(
  page: Page,
  world: World,
  run: (theme: string) => Promise<void>,
): Promise<void> {
  await eachTheme(world, async (theme) => {
    await page.evaluate((choice) => {
      document.documentElement.dataset["theme"] = choice;
    }, theme);
    await run(theme);
  });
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
    const inbox = `${world.origin}/s/${studio.id}/inbox`;

    // Closed while the tab shows it: the rows stay, under a line that says so, with Open again.
    await world.space("close", { space: studio.id });
    const banner = page.locator('[data-part="gone"]');
    await expect(banner).toContainText(`${studio.name} was closed since this page loaded it.`, {
      timeout: SLOW_MS,
    });
    await expect(banner.getByRole("button")).toHaveText(["Open again"]);
    await inEachTheme(page, world, async (theme) => {
      await pictures(page, "closed-loaded", theme);
    });
    // Open again loads the tab afresh.
    const loaded = page.waitForEvent("load", { timeout: SLOW_MS });
    await banner.getByRole("button", { name: "Open again" }).click();
    await loaded;
    await showsSpace(page, studio.name);
    await expect(page).toHaveURL(inbox);
    await expect(banner).toHaveCount(0);

    // Closed again, and the tab loaded afresh: the page between spaces.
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
    await expect(page).toHaveURL(inbox);
  });

  test("a new tab with every space closed leads with the closed default and opens it again, never with the welcome", async ({
    page,
    world,
  }) => {
    const { mira, studio, quiet } = world;
    const listed = (await world.space("list", {})) as {
      spaces: { id?: string; folder: string }[];
    };
    const folderOf = (id: string) => listed.spaces.find((s) => s.id === id)?.folder ?? "";
    for (const space of [mira, studio, quiet]) await world.space("close", { space: space.id });
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await signIn(page, world, "/");
      const lead = page.getByRole("heading", { name: `${mira.name} is closed on this computer` });
      await eachTheme(world, async (theme) => {
        await page.reload();
        await expect(lead).toBeVisible({ timeout: SLOW_MS });
        await pictures(page, "closed-default", theme);
      });
      await expect(page.getByText("Welcome to")).toHaveCount(0);
      await offersNoSpace(page);
      const open = page.getByRole("button", { name: "Open again" });
      await expect(open).toBeFocused();
      await open.click();
      await showsSpace(page, mira.name);
    } finally {
      for (const space of [studio, quiet]) {
        await world.space("open", { path: folderOf(space.id) });
      }
    }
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

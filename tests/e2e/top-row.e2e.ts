// The top row in Chromium, Firefox and WebKit: the side menu's button and Ctrl+B (Cmd+B on a Mac)
// hide and show the menu on a wide window, also from a text field, and it stays as it was left
// after a reload; below 1,024 px the same button and key open and close the drawer. In the app's
// window Back and Forward move through the page's history, a task's window closing on Back, and are
// dimmed where there is nowhere to go; a browser tab has its own.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { eachTheme, openRow, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const sideMenu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const menuButton = (page: Page) => page.getByRole("button", { name: "Side menu" });
const back = (page: Page) => page.getByRole("button", { name: "Back", exact: true });
const forward = (page: Page) => page.getByRole("button", { name: "Forward", exact: true });

/** The app's window as the page meets it: a bridge that does nothing asked of it here. */
function inWindow(): void {
  Object.assign(globalThis, {
    ttasksDesktop: {
      signIn: () => undefined,
      restart: () => undefined,
      onOpen: () => undefined,
      onSettings: () => undefined,
      onNotOpened: () => () => undefined,
      scale: { steps: [1], now: () => 1, set: () => undefined, onChange: () => () => undefined },
      build: null,
    },
  });
}

async function open(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
}

test.describe("[A5.3.3.e2e.top-row] the top row: the side menu's button and key, Back and Forward", () => {
  test("the button and Ctrl+B hide and show the side menu, also from the top field, and a reload keeps it hidden", async ({
    page,
    world,
  }) => {
    await open(page, world);
    await expect(sideMenu(page)).toBeVisible();
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "true");
    // A browser tab has its own Back and Forward.
    await expect(back(page)).toHaveCount(0);

    await menuButton(page).click();
    await expect(sideMenu(page)).toBeHidden();
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
    // The view takes the room, and the field stays clear of the button.
    const button = await menuButton(page).boundingBox();
    const field = await page.getByRole("textbox", { name: "New task" }).boundingBox();
    expect(button !== null && field !== null && field.x > button.x + button.width).toBe(true);
    await eachTheme(world, async (theme) => {
      await picture(page, `top-row-menu-hidden-${theme}.png`);
    });

    await page.reload();
    await expect(page.getByRole("textbox", { name: "New task" })).toBeEnabled({ timeout: SLOW_MS });
    await expect(sideMenu(page)).toBeHidden();

    await page.getByRole("textbox", { name: "New task" }).click();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(sideMenu(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(sideMenu(page)).toBeHidden();
    await menuButton(page).click();
    await expect(sideMenu(page)).toBeVisible();
  });

  test("below 1,024 px the button opens the drawer, and Ctrl+B closes it", async ({
    page,
    world,
  }) => {
    await open(page, world);
    await page.setViewportSize({ width: 900, height: 700 });
    await expect(sideMenu(page)).toBeHidden();
    await menuButton(page).click();
    const drawer = page.locator("[data-drawer]");
    await expect(drawer).toBeVisible();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(drawer).toBeHidden();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(drawer).toBeVisible();
  });

  test("in the app's window Back and Forward move through the page's history, and Back closes a task's window", async ({
    page,
    world,
  }) => {
    await page.addInitScript(inWindow);
    await open(page, world);
    await expect(back(page)).toBeDisabled();
    await expect(forward(page)).toBeDisabled();

    await sideMenu(page)
      .getByRole("link", { name: /^Inbox/ })
      .click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(back(page)).toBeEnabled();
    await back(page).click();
    await expect(page).toHaveURL(/\/today$/);
    await expect(forward(page)).toBeEnabled();
    await forward(page).click();
    await expect(page).toHaveURL(/\/inbox$/);

    await sideMenu(page)
      .getByRole("link", { name: /^Today/ })
      .click();
    await expect(page).toHaveURL(/\/today$/);
    const ref = await page.locator("main li[data-task]").first().getAttribute("data-task");
    if (ref === null) throw new Error("Today shows no task.");
    const window = await openRow(page, ref);
    await eachTheme(world, async (theme) => {
      await picture(page, `top-row-window-${theme}.png`);
    });
    // The key a browser on the page's system goes back with, also from the window's text field.
    const mac = await page.evaluate(() =>
      /mac/i.test(
        (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
          ?.platform ?? navigator.platform,
      ),
    );
    await page.keyboard.press(mac ? "Meta+[" : "Alt+ArrowLeft");
    await expect(window).toBeHidden({ timeout: SLOW_MS });
  });
});

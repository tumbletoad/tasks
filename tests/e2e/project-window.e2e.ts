// A project's window: opened from where a project is mentioned (the path in a task's window), in a
// task's shape: renamed in place, moved from the end of its path, archived from its menu and brought
// back from its chips, and "Open the project" to its screen; Escape and Back return to where the
// person was. The tree still goes to the screen. Made-up text.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, pathOf, picture, signIn, taskWindow } from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

function treeOf(world: World): Tree {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

const projectWindow = (page: Page, id: string) =>
  page.locator(`[data-part="window-dialog"][data-ref="${id}"]`);
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("[A7.3.12.project-window.e2e] A project opens in a small window from where it is named", () => {
  test("from a task's path: its name renamed in place, Archive from its menu and Unarchive from its chips, Escape and Back to the task, the project above it from its path with Back and Forward a window at a time, Open the project to its screen; the side menu still goes to the screen", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${tree.id}/task/${tree.rivers.ref}`);
    const task = taskWindow(page, tree.rivers.ref);
    await expect(task).toBeVisible({ timeout: SLOW_MS });
    await task
      .locator('[data-part="window-path"]')
      .getByRole("link", { name: tree.essays.title })
      .click();
    const opened = projectWindow(page, tree.essays.id);
    await expect(opened).toBeVisible();
    await expect(task).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`\\?project=${tree.essays.id}$`, "u"));
    await expect(opened.locator('[data-part="window-heading"]')).toContainText(tree.essays.title);
    // Its path: the project it is in, then itself, the end that moves it.
    await expect(pathOf(opened)).toHaveText([tree.writing.title]);
    await expect(opened.locator('[data-part="window-path"] [data-part="in"]')).toHaveText(
      tree.essays.title,
    );
    await expect(opened.locator('[data-part="project-status"]')).toBeVisible();

    // Escape, and the task's window is back with the focus on the link it came from; Forward, and
    // the project's again.
    await page.keyboard.press("Escape");
    await expect(opened).toHaveCount(0);
    await expect(
      task.locator('[data-part="window-path"]').getByRole("link", { name: tree.essays.title }),
    ).toBeFocused();
    await page.goForward();
    await expect(opened).toBeVisible();

    // The project it is in, from its path, is a new place: Back returns to Essays, then the task;
    // Forward goes the same way again.
    await opened
      .locator('[data-part="window-path"]')
      .getByRole("link", { name: tree.writing.title })
      .click();
    const parent = projectWindow(page, tree.writing.id);
    await expect(parent).toBeVisible();
    await page.goBack();
    await expect(opened).toBeVisible();
    await page.goBack();
    await expect(task).toBeVisible();
    await page.goForward();
    await expect(opened).toBeVisible();
    await page.goForward();
    await expect(parent).toBeVisible();
    await page.goBack();
    await expect(opened).toBeVisible();

    // Renamed in place: the side menu names it so too.
    await opened.locator('[data-part="window-heading"] [data-part="pen"]').click();
    const box = page.locator('[data-part="text-edit"]');
    await box.fill(`${tree.essays.title} and notes`);
    await box.press("Enter");
    await expect(opened.locator('[data-part="window-heading"]')).toContainText(
      `${tree.essays.title} and notes`,
      { timeout: SLOW_MS },
    );
    const nav = page.getByRole("navigation", { name: "Views and projects" });
    await expect(
      nav.getByRole("link", { name: new RegExp(`^${tree.essays.title} and notes`, "u") }),
    ).toBeVisible();

    // Archived from its menu, and brought back from the chip beside the one that says so.
    await opened.locator('[data-part="window-menu"]').click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await expect(opened.locator('[data-part="archived"]')).toBeVisible({ timeout: SLOW_MS });
    await expect(opened.locator('[data-part="window-menu"]')).toHaveCount(0);
    await opened.locator('[data-part="unarchive"]').click();
    await expect(opened.locator('[data-part="window-menu"]')).toBeVisible({ timeout: SLOW_MS });
    await expect(opened.locator('[data-part="archived"]')).toHaveCount(0);

    // Open the project: its screen, no window.
    await opened.locator('[data-part="project-screen"]').click();
    await expect(page).toHaveURL(
      (url) => url.pathname === `/s/${tree.id}/project/${tree.essays.id}` && url.search === "",
    );
    await expect(opened).toHaveCount(0);

    // The side menu's tree goes to a project's screen, as before.
    await nav.getByRole("link", { name: new RegExp(`^${tree.writing.title}`, "u") }).click();
    await expect(page).toHaveURL(new RegExp(`/project/${tree.writing.id}$`, "u"));
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);

    // A link to the window opened directly stands on its page: Back closes it there.
    await page.goto(`${world.origin}/s/${tree.id}/today?project=${tree.kitchen.id}`);
    await expect(projectWindow(page, tree.kitchen.id)).toBeVisible({ timeout: SLOW_MS });
    await page.goBack();
    await expect(projectWindow(page, tree.kitchen.id)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/s/${tree.id}/today$`, "u"));
  });

  test("the window at 1,440 and 390 px in both themes: axe clean, nothing sideways", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await signIn(page, world, `/s/${tree.id}/today`);
        await page.goto(`${world.origin}/s/${tree.id}/today?project=${tree.kitchen.id}`);
        const opened = projectWindow(page, tree.kitchen.id);
        await expect(opened).toBeVisible({ timeout: SLOW_MS });
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
        expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
        expect(await sideways(page)).toBeLessThanOrEqual(0);
        await picture(page, `project-window-${theme}-${String(width)}.png`);
      }
    });
  });

  test("an address naming a project the space does not have opens no window and leaves the address, so the new task's window opens", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${tree.id}/today`);
    await page.goto(`${world.origin}/s/${tree.id}/today?project=p_nosuchproject`);
    await expect(page).toHaveURL(new RegExp(`/s/${tree.id}/today$`, "u"), { timeout: SLOW_MS });
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(page.locator('[data-part="window-dialog"][data-ref="new"]')).toBeVisible();
  });
});

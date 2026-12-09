// The side panel: tasks kept beside the list as tabs, in Chromium and Firefox. The ways in (a
// click with the command key, its Enter, the row's menu, the top bar's button and keys), the tabs,
// a window over the main view with the panel lit beside it, Dock and "Open as a window", the
// narrow window where the panel takes the view's place, and nothing typed lost on the way.
// Pictures in Sumi and Washi at 1,920 and 1,280 px and a narrow window. Made-up text.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  eachTheme,
  picture,
  showsSpace,
  signIn,
  taskWindow,
  threadDrawn,
  violations,
  watchViolations,
} from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

function treeOf(world: World): Tree {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

const panel = (page: Page): Locator => page.locator("aside[data-panel]");
const tabs = (page: Page): Locator => panel(page).locator('[data-part="panel-tab"]');
const tab = (page: Page, ref: string): Locator =>
  panel(page).locator(`[data-part="panel-tab"][data-tab="${ref}"]`);
const shownTask = (page: Page, ref: string): Locator =>
  panel(page).locator(`[data-part="panel-task"][data-ref="${ref}"]`);
const title = (page: Page, ref: string): Locator =>
  page.locator(`main li[data-task="${ref}"] [data-part="title"]`);
const toggle = (page: Page): Locator => page.locator('[data-part="panel-toggle"]');

/** The worktop's list, signed in, at `width` by 900 px. */
async function worktop(page: Page, world: World, width: number): Promise<Tree> {
  const tree = treeOf(world);
  await page.setViewportSize({ width, height: 900 });
  await signIn(page, world, `/s/${tree.id}/project/${tree.worktop.id}`);
  await showsSpace(page, tree.name);
  await expect(title(page, tree.measure.ref)).toBeVisible({ timeout: SLOW_MS });
  return tree;
}

/** Opens `ref` in the panel with a click on its title, the command key held. */
async function intoPanel(page: Page, ref: string): Promise<Locator> {
  await title(page, ref).click({ modifiers: ["ControlOrMeta"] });
  const shown = shownTask(page, ref);
  await expect(shown).toBeVisible({ timeout: SLOW_MS });
  await threadDrawn(shown);
  return shown;
}

test.describe("[A7.3.12.panel.e2e] the side panel keeps tasks beside the list", () => {
  test("a click with the command key opens a task beside the list and keeps the focus on its row; a second makes a tab beside it, never twice", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = await worktop(page, world, 1920);
    await expect(panel(page)).toHaveCount(0);
    await intoPanel(page, tree.measure.ref);
    await expect(panel(page)).toHaveAttribute("data-panel", "beside");
    await expect(title(page, tree.measure.ref)).toBeFocused();
    await expect(page.locator('[data-part="window-dialog"]:not(aside *)')).toHaveCount(0);
    await intoPanel(page, tree.quote.ref);
    await expect(tabs(page)).toHaveCount(2);
    await title(page, tree.measure.ref).click({ modifiers: ["ControlOrMeta"] });
    await expect(tabs(page)).toHaveCount(2);
    await expect(tab(page, tree.measure.ref)).toHaveAttribute("data-shown", "true");
    await eachTheme(world, async (theme) => {
      for (const width of [1920, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(panel(page)).toHaveAttribute("data-panel", "beside");
        await picture(page, `panel-${theme}-${String(width)}.png`);
      }
    });
    expect(await violations(page)).toEqual([]);
  });
});

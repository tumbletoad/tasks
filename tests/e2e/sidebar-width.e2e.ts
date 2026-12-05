// The side menu's width, dragged at its right edge in Chromium and Firefox: it follows the pointer
// within its bounds, stays after a reload, comes back to the usual width on a double click, moves by
// the keys, gives way when the window narrows, and has no handle where the menu is a drawer.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { eachTheme, picture, showsSpace, signIn, violations, watchViolations } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const LEAST = 208;
const USUAL = 260;
const MOST = 440;

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const edge = (page: Page) => page.getByRole("separator", { name: "Side menu width" });

async function open(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
  await expect(edge(page)).toBeVisible({ timeout: SLOW_MS });
}

/** The menu's width as it is drawn, and as the handle says it. */
async function widthIs(page: Page, width: number): Promise<void> {
  await expect(edge(page)).toHaveAttribute("aria-valuenow", String(width));
  await expect
    .poll(async () => Math.round((await sidebar(page).boundingBox())?.width ?? 0))
    .toBe(width);
}

/** Holds the handle and moves the pointer by `dx`, then lets go at `end` (the window by default). */
async function drag(page: Page, dx: number, end?: { readonly x: number; readonly y: number }) {
  const box = await edge(page).boundingBox();
  if (box === null) throw new Error("The handle is not drawn.");
  const x = box.x + box.width / 2;
  const y = box.y + 300;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // In steps, as a hand moves: the width follows on the way.
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  if (end !== undefined) await page.mouse.move(end.x, end.y);
  await page.mouse.up();
}

test.describe("[A5.3.3.e2e.sidebar-width] the side menu's width is dragged at its edge", () => {
  test("a drag moves the edge with the pointer, stops at both bounds, stays after a reload, and a double click brings back the usual width", async ({
    page,
    world,
  }) => {
    await watchViolations(page);
    await open(page, world);
    await widthIs(page, USUAL);

    await drag(page, 60);
    await widthIs(page, USUAL + 60);
    // No text was selected on the way.
    expect(await page.evaluate(() => document.getSelection()?.toString() ?? "")).toBe("");

    await drag(page, -400);
    await widthIs(page, LEAST);
    // Let go outside the window, the drag is over: the pointer back past where it started leaves the
    // width where it was let go.
    await drag(page, 600, { x: 1500, y: 300 });
    await page.mouse.move(100, 300);
    await widthIs(page, MOST);

    await page.reload();
    await showsSpace(page, world.mira.name);
    await widthIs(page, MOST);

    await edge(page).dblclick();
    await widthIs(page, USUAL);
    await page.reload();
    await showsSpace(page, world.mira.name);
    await widthIs(page, USUAL);
    expect(await violations(page)).toEqual([]);
  });

  test("the keys move the edge in steps and Home and End go to the bounds; a narrower window gives the list its room, and the kept width comes back, also after a click on the handle", async ({
    page,
    world,
  }) => {
    await open(page, world);
    const handle = edge(page);
    await handle.focus();
    await page.keyboard.press("ArrowRight");
    await widthIs(page, USUAL + 16);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await widthIs(page, USUAL - 16);
    await page.keyboard.press("Home");
    await widthIs(page, LEAST);
    await page.keyboard.press("End");
    await widthIs(page, MOST);
    await expect(handle).toHaveAttribute("aria-valuemin", String(LEAST));
    await expect(handle).toHaveAttribute("aria-valuemax", String(MOST));

    // At 1,024 px the list keeps 640 px: the menu gives way, and takes its width back after.
    await page.setViewportSize({ width: 1024, height: 900 });
    await widthIs(page, 1024 - 640);
    await expect(handle).toHaveAttribute("aria-valuemax", String(1024 - 640));
    // A click that does not move the edge keeps nothing, and leaves the handle to the keys.
    await page.getByRole("textbox", { name: "New task" }).focus();
    await handle.click();
    await expect(handle).toBeFocused();
    await page.setViewportSize({ width: 1440, height: 900 });
    await widthIs(page, MOST);
    await page.keyboard.press("ArrowLeft");
    await widthIs(page, MOST - 16);
  });

  test("where the menu is a drawer there is no handle, and the drawer keeps its own width", async ({
    page,
    world,
  }) => {
    await open(page, world);
    await drag(page, 120);
    await widthIs(page, USUAL + 120);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(edge(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Views and projects" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("separator")).toHaveCount(0);
    // The drawer's own width (at most 280 px), not the column's 380.
    expect((await drawer.boundingBox())?.width ?? 0).toBeLessThanOrEqual(280);
  });

  test("the menu at its narrowest, usual and widest, and the drawer, in both themes", async ({
    page,
    world,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, world);
    const handle = edge(page);
    for (const [key, name] of [
      ["Home", "least"],
      ["End", "most"],
    ] as const) {
      await handle.focus();
      await page.keyboard.press(key);
      await handle.blur();
      await page.mouse.move(1439, 300);
      await eachTheme(world, async (theme) => {
        await picture(page, `sidebar-width-${name}-${theme}-1440.png`);
      });
    }
    await handle.dblclick();
    await widthIs(page, USUAL);
    // The handle as a pointer finds it: the quiet line on the edge.
    await handle.hover();
    await eachTheme(world, async (theme) => {
      await picture(page, `sidebar-width-usual-${theme}-1440.png`);
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.mouse.move(389, 300);
    await eachTheme(world, async (theme) => {
      await picture(page, `sidebar-width-${theme}-390.png`);
    });
  });
});

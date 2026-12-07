// A day with the keyboard alone: j, k and the arrows reach the list from wherever the focus is
// outside a field and a window, "Skip to the list" lands on a row, and a task's window closed by
// Escape, its picker used and left, gives the focus back to its row. Made-up text.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { linkTab, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

const titles = (page: Page) => page.locator('main [data-row-line] [data-part="title"]');
const focusedTitle = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return at?.getAttribute("data-part") === "title" && at.closest("main") !== null
      ? at.textContent
      : `not a row: ${at?.tagName ?? "none"} ${at?.getAttribute("aria-label") ?? ""}`;
  });

test.describe("[A7.keys.reach-list.e2e] The keyboard reaches the list from anywhere", () => {
  test("j on a page just loaded focuses the first row and the next j the second; after a view chosen in the side menu, ↓ goes to its list", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).nth(1)).toBeVisible({ timeout: SLOW_MS });
    const first = (await titles(page).first().textContent()) ?? "";
    const second = (await titles(page).nth(1).textContent()) ?? "";

    await page.keyboard.press("j");
    expect(await focusedTitle(page)).toBe(first);
    await page.keyboard.press("j");
    expect(await focusedTitle(page)).toBe(second);
    await picture(page, "j-reaches-the-list.png");

    // A view chosen in the side menu by Enter keeps the focus there; Down goes to the view's list.
    const open = page
      .getByRole("navigation", { name: "Views and projects" })
      .locator('a[data-view="open"]');
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/open$/u);
    await expect(open).toBeFocused();
    await page.keyboard.press("ArrowDown");
    expect(await focusedTitle(page)).toBe((await titles(page).first().textContent()) ?? "");
  });

  test("Skip to the list lands on a row, where j moves on", async ({ page, world }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).nth(1)).toBeVisible({ timeout: SLOW_MS });
    await page.keyboard.press(linkTab(page));
    await expect(page.getByRole("link", { name: "Skip to the list" })).toBeFocused();
    await page.keyboard.press("Enter");
    expect(await focusedTitle(page)).toBe((await titles(page).first().textContent()) ?? "");
    await page.keyboard.press("j");
    expect(await focusedTitle(page)).toBe((await titles(page).nth(1).textContent()) ?? "");
  });

  test("a task's window opened from its row by Enter, its place picker used and left, then closed by Escape, gives the focus back to the row", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).first()).toBeVisible({ timeout: SLOW_MS });
    const first = (await titles(page).first().textContent()) ?? "";
    await page.keyboard.press("j");
    await page.keyboard.press("Enter");
    const window = page.locator('[data-part="window-dialog"]');
    await expect(window).toBeVisible();
    await window.locator('[data-part="area"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("searchbox", { name: "Find a project" })).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await expect.poll(() => focusedTitle(page)).toBe(first);
    await page.keyboard.press("j");
    expect(await focusedTitle(page)).toBe((await titles(page).nth(1).textContent()) ?? "");
  });
});

// A routine's window over the page: opened from its row, at an address of its own that a reload, Back,
// Forward and a fresh tab keep, and closed by Escape or a click outside unless a field holds the
// keys. Made-up text only.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const routineWindow = (page: Page) => page.locator('[data-part="window-dialog"]');

function treeOf(world: World) {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

test.describe("[A5.routines.e2e.window] A routine opens in a window over the page", () => {
  test("from its row, with its address: a reload, Back, Forward and a fresh tab keep it; the list stays put; Escape and a click outside close it unless a field holds the keys", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const title = `Sweep the porch (${test.info().project.name})`;
    const added = (await world.op(tree.id, "task.add", {
      tasks: [{ title, repeat: "every saturday" }],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${tree.id}/routines`);
    const row = page.getByRole("main").locator(`[data-part="routine"][data-ref="${ref}"]`);
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    const before = await row.boundingBox();

    await row.locator('[data-part="routine-open"]').click();
    const opened = routineWindow(page);
    await expect(opened).toHaveAttribute("data-ref", ref);
    await expect(page).toHaveURL(new RegExp(`/routines\\?routine=${ref}$`, "u"));
    await expect(opened.locator('[data-part="routine-title"]')).toHaveValue(title);
    await expect(opened.locator('[data-part="routine-schedule"]')).toHaveValue("Every Saturday");
    await expect(opened.locator('[data-part="routine-when"]')).toContainText(/\S/u);
    // The list under it stays where it was.
    expect(await row.boundingBox()).toEqual(before);

    await page.reload();
    await expect(opened).toHaveAttribute("data-ref", ref, { timeout: SLOW_MS });
    await page.goBack();
    await expect(opened).toHaveCount(0);
    await page.goForward();
    await expect(opened).toHaveAttribute("data-ref", ref, { timeout: SLOW_MS });
    const fresh = await page.context().newPage();
    await fresh.goto(page.url());
    await expect(routineWindow(fresh)).toHaveAttribute("data-ref", ref, { timeout: SLOW_MS });
    await fresh.close();

    // A click outside while the schedule holds the keys keeps it; with no field, it closes.
    const schedule = opened.locator('[data-part="routine-schedule"]');
    await schedule.click();
    await page.mouse.click(80, 700);
    await expect(opened).toBeVisible();
    await opened.locator('[data-part="window-heading"]').focus();
    await page.mouse.click(80, 700);
    await expect(opened).toHaveCount(0);
    expect(await row.boundingBox()).toEqual(before);

    // Escape closes it too.
    await row.locator('[data-part="routine-open"]').click();
    await expect(opened).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(opened).toHaveCount(0);
  });
});

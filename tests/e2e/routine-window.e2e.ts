// A routine's window over the page: opened from its row, at an address of its own that a reload, Back,
// Forward and a fresh tab keep, and closed by Escape or a click outside unless a field holds the
// keys. Made-up text only.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { chip, choose, signIn } from "./page.ts";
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

  test("what is typed in its title and schedule is back after a reload before it was left; paused, it says so; a link opened directly closes to its page with Back; an address with a task and a routine shows one window", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const added = (await world.op(tree.id, "task.add", {
      tasks: [{ title: `Rake the leaves (${tag})`, repeat: "every sunday" }],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    const task = (
      (await world.op(tree.id, "task.add", { tasks: [{ title: `Buy a rake (${tag})` }] })) as {
        tasks: { ref: string }[];
      }
    ).tasks[0]?.ref;
    await page.setViewportSize({ width: 1440, height: 900 });
    // Opened from a link: its page stands beneath it, and Back closes it to the list.
    await signIn(page, world, `/s/${tree.id}/routines`);
    await page.goto(`${world.origin}/s/${tree.id}/routines?routine=${ref}`);
    const opened = routineWindow(page);
    await expect(opened).toHaveAttribute("data-ref", ref, { timeout: SLOW_MS });
    await page.goBack();
    await expect(opened).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/s/${tree.id}/routines$`, "u"));
    await expect(page.getByRole("main").locator('[data-part="routines-coming"]')).toBeVisible();
    await page.goForward();
    await expect(opened).toHaveAttribute("data-ref", ref, { timeout: SLOW_MS });

    // Typed and not yet left, then a reload: the words are back in their fields.
    const title = opened.locator('[data-part="routine-title"]');
    await title.fill(`Rake the leaves (${tag}) by the shed`);
    const schedule = opened.locator('[data-part="routine-schedule"]');
    await schedule.fill("every monday");
    await page.reload();
    await expect(title).toHaveValue(`Rake the leaves (${tag}) by the shed`, { timeout: SLOW_MS });
    await expect(schedule).toHaveValue("every monday");
    await schedule.press("Enter");
    await expect(opened.locator('[data-part="routine-when"]')).not.toContainText("Sun", {
      timeout: SLOW_MS,
    });

    // Paused from its status chip, it has no day.
    await choose(opened, "routine-status", "Paused");
    await expect(chip(opened, "routine-status")).toHaveText("Paused", { timeout: SLOW_MS });
    await expect(opened.locator('[data-part="routine-when"]')).toHaveCount(0);

    // An address that names a task and a routine shows one window: the routine's.
    await page.goto(`${world.origin}/s/${tree.id}/today?task=${task ?? ""}&routine=${ref}`);
    await expect(opened).toHaveAttribute("data-ref", ref, { timeout: SLOW_MS });
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(1);
  });
});

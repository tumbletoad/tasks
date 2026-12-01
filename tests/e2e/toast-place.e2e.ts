// The toast's one shape and its place: one line, at the foot of the side menu's column when wide,
// over neither the row just acted on nor an open window's body; at the foot of the screen when
// narrow. Pictures in Sumi and Washi. Made-up text.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

const toast = (page: Page) => page.locator('[role="status"][aria-label="Notifications"]');
const row = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);

/** Whether two boxes on screen share any point. */
async function overlap(a: Locator, b: Locator): Promise<boolean> {
  const one = await a.boundingBox();
  const two = await b.boundingBox();
  if (one === null || two === null) return false;
  return (
    one.x < two.x + two.width &&
    two.x < one.x + one.width &&
    one.y < two.y + two.height &&
    two.y < one.y + one.height
  );
}

/** One line: the toast is no taller than its tallest part. */
async function oneLine(page: Page): Promise<void> {
  const height = (await toast(page).boundingBox())?.height ?? 0;
  expect(height).toBeLessThanOrEqual(44);
}

test.describe("[A7.toast.place.e2e] The toast stands on one line where it covers no work", () => {
  test("a check-off's toast over a full list, a toast while a window is open and one without an action, at 1,440 px; a check-off's at 390 px; in Sumi and Washi", async ({
    page,
    world,
  }) => {
    test.setTimeout(240_000);
    const tag = test.info().project.name;
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: Array.from({ length: 18 }, (_, i) => ({
        title: `Sort the winter coats, box ${String(i + 1)} (${tag})`,
        area: "home",
      })),
    })) as Added;
    const refs = added.tasks.map((task) => task.ref);
    await signIn(page, world, `/s/${world.mira.id}/open`);
    await showsSpace(page, world.mira.name);
    await expect(row(page, refs[0] ?? "")).toBeVisible({ timeout: SLOW_MS });

    await eachTheme(
      world,
      async (theme) => {
        for (const width of [1440, 390] as const) {
          await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
          // The row nearest the foot of the screen: where a toast at the main column's foot stood.
          const low = await page.evaluate(() => {
            const rows = [...document.querySelectorAll<HTMLElement>("main li[data-task]")];
            const seen = rows.filter((r) => r.getBoundingClientRect().bottom < innerHeight - 8);
            return seen.at(-1)?.dataset["task"] ?? "";
          });
          const acted = row(page, low);
          await acted.getByRole("checkbox").first().click();
          await expect(toast(page)).toContainText("Checked off: ");
          await oneLine(page);
          if (width === 1440) expect(await overlap(toast(page), acted)).toBe(false);
          await picture(page, `toast-undo-${String(width)}-${theme}.png`);
          await toast(page).getByRole("button", { name: "Undo" }).click();
          await expect(acted.getByRole("checkbox").first()).not.toBeChecked({ timeout: SLOW_MS });
        }
        await page.setViewportSize({ width: 1440, height: 900 });

        // A change in a task's window: the toast stays off the window's body.
        await row(page, refs[theme === "sumi" ? 2 : 3] ?? "")
          .locator('[data-part="title"]')
          .click();
        const window = page.locator('[data-part="window-dialog"]');
        await expect(window).toBeVisible();
        await window.getByRole("button", { name: "Add a brief" }).click();
        await page.keyboard.type(`For the charity shop (${theme})`);
        await page.keyboard.press("Enter");
        await expect(toast(page)).toContainText("Brief changed: ");
        await oneLine(page);
        for (const part of ['[data-part="composer"]', '[data-part="window-heading"]']) {
          expect(await overlap(toast(page), window.locator(part).first())).toBe(false);
        }
        await picture(page, `toast-window-1440-${theme}.png`);
        await page.keyboard.press("Escape");
        await expect(window).toHaveCount(0);

        // A toast with nothing to take back.
        const field = page.getByRole("textbox", { name: "New task" });
        await field.fill(`Buy stamps (${tag} ${theme})`);
        await field.press("Enter");
        await expect(toast(page)).toContainText("Added to");
        await expect(toast(page).getByRole("button")).toHaveCount(0);
        await oneLine(page);
        await picture(page, `toast-plain-1440-${theme}.png`);
      },
      ["sumi", "washi"],
    );
  });
});

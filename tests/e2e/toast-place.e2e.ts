// The toast's one shape and its place: what happened, and under it the name of what it happened
// to; at the foot of the side menu's column when wide, over neither the row just acted on nor, in
// the window's corner while one is open, its composer or main column; at the foot of the screen when
// narrow. Pictures in Sumi and Washi. Made-up text.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { atRest, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

const toast = (page: Page) => page.locator('[role="status"][aria-label="Notifications"]');
const row = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);

type Box = NonNullable<Awaited<ReturnType<Locator["boundingBox"]>>>;

/** Where `what` stands on the screen now; one that is not there fails the test in words. */
async function box(target: Locator, what: string): Promise<Box> {
  const found = await target.boundingBox({ timeout: SLOW_MS }).catch(() => null);
  if (found === null) throw new Error(`${what} is not on the screen to measure`);
  return found;
}

/** Whether two boxes share any point. */
function overlap(one: Box, two: Box): boolean {
  return (
    one.x < two.x + two.width &&
    two.x < one.x + one.width &&
    one.y < two.y + two.height &&
    two.y < one.y + one.height
  );
}

const said = (page: Page) => page.locator('[data-part="toast-text"]');
const named = (page: Page) => page.locator('[data-part="toast-thing"]');

/**
 * What happened is said whole, wrapping if it must: nothing of it is cut. The name under it is one
 * line, cut where it does not fit.
 */
async function readable(page: Page): Promise<void> {
  expect(await said(page).evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
  if ((await named(page).count()) === 0) return;
  const line = await named(page).evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
  expect((await box(named(page), "the toast's name line")).height).toBeLessThanOrEqual(line + 1);
}

/**
 * Its actions stand centred on the toast's height. Measured once it stands still: the toast and its
 * action are read one after the other, so a rise still playing would move between the two.
 */
async function centred(page: Page): Promise<void> {
  await atRest(page);
  const whole = await box(toast(page), "the toast");
  const action = await box(toast(page).getByRole("button").first(), "the toast's action");
  expect(Math.abs(whole.y + whole.height / 2 - (action.y + action.height / 2))).toBeLessThanOrEqual(
    2,
  );
}

test.describe("[A7.toast.place.e2e] The toast says what happened and to what, where it covers no work", () => {
  test("a check-off's toast over a full list, a toast while a window is open and one without an action, at 1,440 px; a check-off's at 390 px; in Sumi and Washi", async ({
    page,
    world,
  }) => {
    test.setTimeout(240_000);
    const tag = test.info().project.name;
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: Array.from({ length: 18 }, (_, i) => ({
        title: `Sort the winter coats, box ${String(i + 1)} (${tag})`,
        under: "home",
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
          // Measured before the check-off, where the person's eyes are: the row leaves the list
          // after its short hold.
          const title = (await acted.locator('[data-part="title"]').textContent()) ?? "";
          const where = await box(acted, "the row to check off");
          await acted.getByRole("checkbox").first().click();
          await expect(said(page)).toHaveText("Checked off");
          await expect(named(page)).toHaveText(title);
          await readable(page);
          await centred(page);
          if (width === 1440)
            expect(overlap(await box(toast(page), "the toast"), where)).toBe(false);
          await picture(page, `toast-undo-${String(width)}-${theme}.png`);
          await toast(page).getByRole("button", { name: "Undo" }).click();
          await expect(acted.getByRole("checkbox").first()).not.toBeChecked({ timeout: SLOW_MS });
        }
        await page.setViewportSize({ width: 1440, height: 900 });

        // A change in a task's window, at every width the window has beside the side menu: the toast
        // stays off its composer, its foot's buttons and its main column.
        await row(page, refs[theme === "sumi" ? 2 : 3] ?? "")
          .locator('[data-part="title"]')
          .click();
        const window = page.locator('[data-part="window-dialog"]');
        await expect(window).toBeVisible();
        for (const [width, height] of [
          [1440, 900],
          [1280, 900],
          [1280, 720],
          [1024, 900],
        ] as const) {
          await page.setViewportSize({ width, height });
          const pen = window
            .getByRole("button", { name: "Add a brief" })
            .or(window.getByRole("button", { name: "Edit the brief" }));
          await pen.click();
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.type(
            `For the charity shop (${theme}, ${String(width)}x${String(height)})`,
          );
          await page.keyboard.press("Enter");
          await expect(said(page)).toHaveText("Brief changed");
          // Saved: the box closes once the service answered, and the focus is back on its pen.
          // Until then the box takes Escape, so the window's Escape below waits for this.
          await expect(window.locator('[data-part="text-edit"]')).toHaveCount(0);
          await expect(window.getByRole("button", { name: "Edit the brief" })).toBeFocused();
          await readable(page);
          await atRest(page);
          const shown = await box(toast(page), "the toast");
          for (const part of [
            '[data-part="composer"]',
            '[data-part="note"]',
            '[data-part="window-heading"]',
          ]) {
            expect(overlap(shown, await box(window.locator(part).first(), part))).toBe(false);
          }
          if (width !== 1280) await picture(page, `toast-window-${String(width)}-${theme}.png`);
          if (height === 720) await picture(page, `toast-window-1280x720-${theme}.png`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.keyboard.press("Escape");
        await expect(window).toHaveCount(0);

        // A toast with nothing to take back.
        const field = page.getByRole("textbox", { name: "New task" });
        await field.fill(`Buy stamps (${tag} ${theme})`);
        await field.press("Enter");
        await expect(said(page)).toContainText("Added to");
        await expect(named(page)).toHaveCount(0);
        await expect(toast(page).getByRole("button")).toHaveCount(0);
        await readable(page);
        await picture(page, `toast-plain-1440-${theme}.png`);
        // Another view leaves it behind: nothing to take back, and no add that opens what it made.
        await page
          .getByRole("navigation", { name: "Views and projects" })
          .locator('a[data-view="inbox"]')
          .click();
        await expect(said(page)).toHaveCount(0);
        await page
          .getByRole("navigation", { name: "Views and projects" })
          .locator('a[data-view="open"]')
          .click();
      },
      ["sumi", "washi"],
    );
  });

  test("a discarded new task's toast is plain, kept until closed, and its Undo brings the words back", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await page.locator('[data-part="top-new"]').click();
    const window = page.locator('[data-part="window-dialog"]');
    await page.keyboard.type(`Sweep the porch (${tag})`);
    await window.locator('[data-part="new-discard"]').click();
    await expect(said(page)).toHaveText("The new task's words were discarded.");
    await expect(toast(page)).toHaveAttribute("data-kind", "info");
    await expect(toast(page).locator('[data-part="toast-dismiss"]')).toBeVisible();
    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect(window.locator('[data-part="new-title"]')).toHaveValue(`Sweep the porch (${tag})`);
    await page.keyboard.press("Escape");
  });
  test("a toast is said once: a sentence and a name that fit carry no tip, and a name cut short shows whole in a tip where the pointer rests", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const long = `Sort the letters in the attic by year, the tax ones and the bank's on top, the rest in the brown boxes by the window (${tag})`;
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [
        { title: `Oil the gate (${tag})`, under: "home" },
        { title: long, under: "home" },
      ],
    })) as Added;
    const [short, cut] = added.tasks.map((task) => task.ref);
    await signIn(page, world, `/s/${world.mira.id}/open`);
    await showsSpace(page, world.mira.name);
    const tipped = toast(page).locator("[data-tip]");
    const tip = page.getByRole("tooltip", { includeHidden: true });

    // What fits is said once: resting the pointer on it draws no second copy.
    await row(page, short ?? "")
      .getByRole("checkbox")
      .first()
      .click({ timeout: SLOW_MS });
    await expect(said(page)).toHaveText("Checked off");
    expect(await tipped.count()).toBe(0);
    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect(
      row(page, short ?? "")
        .getByRole("checkbox")
        .first(),
    ).not.toBeChecked({
      timeout: SLOW_MS,
    });

    // A name cut to one line is read whole in a tip.
    await row(page, cut ?? "")
      .getByRole("checkbox")
      .first()
      .click({ timeout: SLOW_MS });
    await expect(named(page)).toHaveText(long);
    expect(await named(page).evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
    await expect(tipped).toHaveAttribute("data-tip", `Checked off: ${long}`);
    await tipped.hover();
    await expect(tip).toHaveText(`Checked off: ${long}`);
  });
});

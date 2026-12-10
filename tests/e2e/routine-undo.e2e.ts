// A routine's choices taken back with Undo, from its window: a pause by the toast's Undo, a resume
// by Ctrl+Z, a new schedule, and another agent with its words. Made-up text only.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { chip, choose, picture, signIn } from "./page.ts";
import { CODEX_INSTANCE, CODEX_OTHER, SLOW_MS, type World } from "./world.ts";

const routineWindow = (page: Page) => page.locator('[data-part="window-dialog"]');
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');

/** Makes a routine through the service, and opens its window from its row on the Routines page. */
async function opened(page: Page, world: World, input: Record<string, unknown>) {
  const tree = world.tree;
  if (tree === undefined) throw new Error("the world has no tree space");
  const made = (await world.op(tree.id, "routine.manage", {
    action: "make",
    // Its first time far ahead: nothing of it runs while the test does.
    start: "2030-01-05",
    tz: "UTC",
    ...input,
  })) as { routine: { ref: string } };
  const ref = made.routine.ref;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, world, `/s/${tree.id}/routines`);
  const row = page.getByRole("main").locator(`[data-part="routine"][data-ref="${ref}"]`);
  await row.locator('[data-part="routine-open"]').click({ timeout: SLOW_MS });
  const window = routineWindow(page);
  await expect(window).toHaveAttribute("data-ref", ref);
  return window;
}

test.describe("[A5.routines.e2e.undo] Undo takes back what a person chose for a routine", () => {
  test("paused by mistake, the toast's Undo makes it Active again; resumed, Ctrl+Z pauses it again", async ({
    page,
    agentRoutines: world,
  }) => {
    const tag = test.info().project.name;
    // Its pictures show the toast settled, not between two of its words.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const window = await opened(page, world, {
      title: `Sweep the porch (${tag})`,
      rule: "FREQ=WEEKLY;BYDAY=SA",
    });
    const when = window.locator('[data-part="routine-when"]');
    const day = await when.textContent();

    await choose(window, "routine-status", "Paused");
    await expect(toast(page)).toHaveText("Paused", { timeout: SLOW_MS });
    await expect(when).toHaveCount(0);
    await toastAction(page).click();
    await expect(chip(window, "routine-status")).toHaveText("Active", { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("Undone");
    await expect(when).toHaveText(day ?? "");
    await expect(toastAction(page)).toHaveText(["Undo", "Redo"]);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await picture(page, `pause-undone-${String(width)}.png`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    await choose(window, "routine-status", "Paused");
    await expect(chip(window, "routine-status")).toHaveText("Paused", { timeout: SLOW_MS });
    await choose(window, "routine-status", "Active");
    await expect(toast(page)).toHaveText("Comes back again", { timeout: SLOW_MS });
    await window.locator('[data-part="window-heading"]').focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(chip(window, "routine-status")).toHaveText("Paused", { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("Undone");
  });

  test("a new schedule, and Undo puts the one before back; two new schedules, and two Ctrl+Z put back the first", async ({
    page,
    agentRoutines: world,
  }) => {
    const tag = test.info().project.name;
    const window = await opened(page, world, {
      title: `Rake the leaves (${tag})`,
      rule: "FREQ=WEEKLY;BYDAY=SU",
    });
    const schedule = window.locator('[data-part="routine-schedule"]');
    const reschedule = async (words: string, shown: string) => {
      await schedule.fill(words);
      await schedule.press("Enter");
      await expect(schedule).toHaveValue(shown, { timeout: SLOW_MS });
      await expect(toast(page)).toHaveText("Changed");
    };
    await expect(schedule).toHaveValue("Every Sunday");
    await reschedule("every monday", "Every Monday");
    await toastAction(page).click();
    await expect(schedule).toHaveValue("Every Sunday", { timeout: SLOW_MS });

    await reschedule("every monday", "Every Monday");
    await reschedule("every tuesday", "Every Tuesday");
    await window.locator('[data-part="window-heading"]').focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(schedule).toHaveValue("Every Monday", { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("Undone");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(schedule).toHaveValue("Every Sunday", { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("Undone");
  });

  test("an agent's routine handed to another agent, and Undo gives it back to the first", async ({
    page,
    agentRoutines: world,
  }) => {
    const tag = test.info().project.name;
    const window = await opened(page, world, {
      title: `Read the mail (${tag})`,
      rule: "FREQ=WEEKLY;BYDAY=MO;BYHOUR=7;BYMINUTE=0",
      agent: CODEX_INSTANCE.key,
      words: "Read the new mail and add a task for what needs me.",
    });
    await expect(chip(window, "agent")).toHaveText(CODEX_INSTANCE.label, { timeout: SLOW_MS });
    // The prompt bar's picker: another agent, then the menu closed.
    await chip(window, "agent").click();
    await page
      .locator('[data-part="agent-accounts"]')
      .getByRole("option", { name: "other", exact: true })
      .click();
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-part="agent-menu"]')).toHaveCount(0);
    await expect(chip(window, "agent")).toHaveText(CODEX_OTHER.label, { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("Changed");
    await toastAction(page).click();
    await expect(chip(window, "agent")).toHaveText(CODEX_INSTANCE.label, { timeout: SLOW_MS });
  });
});

// A text box that opens has the keys and keeps them: a box that closes after its save gives the
// focus back to its pen only if no other box opened meanwhile. The next box is opened in the same
// tick as the first one closes, before a frame is drawn, in a task's window and in a routine's; the
// words typed then go into it and nowhere else. Made-up text.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { showsSpace, signIn, taskWindow, threadDrawn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

/** Clicks `next` the moment no text box is open: in the tick the box closed, before a frame. */
async function openOnClose(page: Page, next: string): Promise<void> {
  await page.evaluate((selector) => {
    const watch = new MutationObserver(() => {
      if (document.querySelector('[data-part="text-editor"]') !== null) return;
      watch.disconnect();
      document.querySelector<HTMLElement>(selector)?.click();
    });
    watch.observe(document.body, { childList: true, subtree: true });
  }, next);
}

/** Two frames drawn: a focus move a closing box put off has had its turn. */
const twoFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            done();
          });
        });
      }),
  );

/**
 * The brief, opened with `pen`, is typed and saved with Enter, which `saved` then shows; the
 * description opens with `description` as the brief's box closes, and takes the steps typed next
 * and Ctrl+Enter. The brief keeps its own words.
 */
async function briefThenDescription(
  page: Page,
  window: Locator,
  pen: Locator,
  saved: Locator,
  description: string,
): Promise<void> {
  await pen.click();
  await page.keyboard.type("An hour, with coffee");
  await openOnClose(page, description);
  await page.keyboard.press("Enter");
  await expect(saved).toHaveText("An hour, with coffee", { timeout: SLOW_MS });
  await twoFrames(page);
  await expect(window.locator('[data-part="text-edit"]')).toBeFocused();
  await page.keyboard.type("1. Empty the inbox\n2. Clear the desk");
  await page.keyboard.press("Control+Enter");
  await expect(window.locator('[data-part="context"] li')).toHaveText(
    ["Empty the inbox", "Clear the desk"],
    { timeout: SLOW_MS },
  );
  await expect(saved).toHaveText("An hour, with coffee");
}

function treeOf(world: World) {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

test.describe("[A5.text.focus.e2e] A text box that opens keeps the keys from one that just closed", () => {
  test("in a task's window: the brief saved with Enter, the description opened as it closes takes every key typed", async ({
    page,
    world,
  }) => {
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Plan the week (${test.info().project.name})`, under: "lumen" }],
    })) as { tasks: readonly { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    await threadDrawn(window);
    await briefThenDescription(
      page,
      window,
      window.locator('[data-part="add-summary"]'),
      window.locator('[data-part="summary"]'),
      '[data-part="window-dialog"] [data-part="add-context"]',
    );
  });

  test("in a routine's window: the brief saved with Enter, the description opened as it closes takes every key typed", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const title = `Weekly review (${test.info().project.name})`;
    await world.op(
      tree.id,
      "routine.manage",
      {
        action: "make",
        title,
        rule: "FREQ=DAILY",
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      "user",
    );
    await signIn(page, world, `/s/${tree.id}/routines`);
    const row = page.getByRole("main").locator('[data-part="routine"]').filter({ hasText: title });
    await row.locator('[data-part="routine-open"]').click({ timeout: SLOW_MS });
    const window = page.locator('[data-part="window-dialog"]');
    await briefThenDescription(
      page,
      window,
      window.locator('[data-part="routine-brief"] [data-part="pen"]'),
      window.locator('[data-part="routine-brief"]'),
      '[data-part="window-dialog"] [data-part="add-context"]',
    );
  });
});

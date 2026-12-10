// What a person goes to has the keys and keeps them: a text box that closes after its save gives the
// focus back to its pen only while nothing else has taken it. The next place is gone to in the
// same tick as the box closes, before a frame is drawn: the description's box, in a task's window
// and in a routine's, the note field, and a picker; the words typed then go there and nowhere else.
// A page's key pressed in that moment (a new task, Search) waits for the window as it always does.
// Made-up text.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  taskWindow,
  threadDrawn,
  PROMPT_FIELD,
  promptField,
  showsSpace,
  signIn,
  expectWords,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

/** What the person goes to as the box closes: a control pressed, or a field given the focus. */
interface Next {
  readonly selector: string;
  readonly by: "click" | "focus";
}

/**
 * Goes to `next` the moment no text box is open: in the tick the box closed, before a frame. What
 * it found then is kept on the page for `wentTo`.
 */
async function goOnClose(page: Page, next: Next): Promise<void> {
  await page.evaluate(({ selector, by }) => {
    const kept = window as unknown as { wentTo?: string };
    kept.wentTo = "waiting";
    const watch = new MutationObserver(() => {
      if (document.querySelector('[data-part="text-editor"]') !== null) return;
      watch.disconnect();
      const target = document.querySelector<HTMLElement>(selector);
      kept.wentTo = target === null ? "missing" : "there";
      if (by === "click") target?.click();
      else target?.focus();
    });
    watch.observe(document.body, { childList: true, subtree: true });
  }, next);
}

/** What `goOnClose` found as the box closed: "there", "missing", or still "waiting". */
const wentTo = (page: Page) =>
  page.evaluate(() => (window as unknown as { wentTo?: string }).wentTo);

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
 * The brief, opened with `pen`, is typed and saved with Enter, which `saved` then shows; the person
 * goes to `next` as the brief's box closes, and two frames later `there` still has the keys.
 */
async function briefThen(
  page: Page,
  pen: Locator,
  saved: Locator,
  next: Next,
  there: Locator,
): Promise<void> {
  // The place gone to is drawn before the brief opens: the close finds it in its own tick.
  await expect(page.locator(next.selector)).toBeVisible({ timeout: SLOW_MS });
  await pen.click();
  await page.keyboard.type("An hour, with coffee");
  await goOnClose(page, next);
  await page.keyboard.press("Enter");
  await expect(saved).toHaveText("An hour, with coffee", { timeout: SLOW_MS });
  await expect
    .poll(() => wentTo(page), { message: `${next.selector} was on the page as the box closed` })
    .toBe("there");
  await twoFrames(page);
  await expect(there).toBeFocused();
}

const DESCRIPTION: Next = {
  selector: '[data-part="window-dialog"] [data-part="add-context"]',
  by: "click",
};

/** The description takes the steps typed and Ctrl+Enter; the brief keeps its own words. */
async function stepsSaved(page: Page, window: Locator, saved: Locator): Promise<void> {
  await page.keyboard.type("1. Empty the inbox\n2. Clear the desk");
  await page.keyboard.press("ControlOrMeta+Enter");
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

/** A new task's window, open and read. */
async function taskOpen(page: Page, world: World, title: string): Promise<Locator> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [{ title: `${title} (${test.info().project.name})`, under: "lumen" }],
  })) as { tasks: readonly { ref: string }[] };
  const ref = added.tasks[0]?.ref ?? "";
  await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
  await showsSpace(page, world.mira.name);
  const window = taskWindow(page, ref);
  await threadDrawn(window);
  return window;
}

test.describe("[A5.text.focus.e2e] What a person goes to keeps the keys from a text box that just closed", () => {
  test("in a task's window: the brief saved with Enter, the description opened as it closes takes every key typed", async ({
    page,
    world,
  }) => {
    const window = await taskOpen(page, world, "Plan the week");
    const saved = window.locator('[data-part="summary"]');
    await briefThen(
      page,
      window.locator('[data-part="add-summary"]'),
      saved,
      DESCRIPTION,
      window.locator('[data-part="text-edit"]'),
    );
    await stepsSaved(page, window, saved);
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
    const saved = window.locator('[data-part="routine-brief"]');
    await briefThen(
      page,
      window.locator('[data-part="routine-brief"] [data-part="pen"]'),
      saved,
      DESCRIPTION,
      window.locator('[data-part="text-edit"]'),
    );
    await stepsSaved(page, window, saved);
  });

  test("in a task's window: the brief saved with Enter, the note field gone to as it closes takes every key typed", async ({
    page,
    world,
  }) => {
    const window = await taskOpen(page, world, "Sort the receipts");
    const saved = window.locator('[data-part="summary"]');
    const note = promptField(window);
    await briefThen(
      page,
      window.locator('[data-part="add-summary"]'),
      saved,
      { selector: `[data-part="window-dialog"] ${PROMPT_FIELD}`, by: "focus" },
      note,
    );
    await page.keyboard.type("Measure twice");
    await expectWords(note, "Measure twice");
    await expect(saved).toHaveText("An hour, with coffee");
  });

  test("in a task's window: the brief saved with Enter, the project picker opened as it closes takes every key typed", async ({
    page,
    world,
  }) => {
    const window = await taskOpen(page, world, "File the warranty");
    const saved = window.locator('[data-part="summary"]');
    const find = page.getByRole("searchbox", { name: "Find a project" });
    await briefThen(
      page,
      window.locator('[data-part="add-summary"]'),
      saved,
      { selector: '[data-part="window-dialog"] [data-part="area"]', by: "click" },
      find,
    );
    await page.keyboard.type("Lumen");
    await expect(find).toHaveValue("Lumen");
    await expect(saved).toHaveText("An hour, with coffee");
  });

  test("in a task's window: n or Ctrl+K pressed as the brief's box closes leaves the window open and the focus on the brief's pen", async ({
    page,
    world,
  }) => {
    const window = await taskOpen(page, world, "Book the venue");
    const pen = window.locator('[data-part="add-summary"]');
    for (const press of [{ key: "n" }, { key: "k", ctrlKey: true }, { key: "k", metaKey: true }]) {
      await pen.click();
      await page.keyboard.type("Two rooms");
      // The key goes where the focus is in the tick the box closes, before a frame.
      await page.evaluate((init) => {
        const kept = window as unknown as { pressedOn?: string };
        kept.pressedOn = "waiting";
        const watch = new MutationObserver(() => {
          if (document.querySelector('[data-part="text-editor"]') !== null) return;
          watch.disconnect();
          const at = document.activeElement ?? document.body;
          kept.pressedOn = at.tagName;
          at.dispatchEvent(
            new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }),
          );
        });
        watch.observe(document.body, { childList: true, subtree: true });
      }, press);
      await page.keyboard.press("Escape");
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { pressedOn?: string }).pressedOn))
        .not.toBe("waiting");
      await twoFrames(page);
      await expect(window, JSON.stringify(press)).toBeVisible();
      await expect(pen, JSON.stringify(press)).toBeFocused();
      await expect(page.getByRole("textbox", { name: "Search" })).not.toBeFocused();
      await expect(page.locator('[data-part="window-dialog"][data-ref="new"]')).toHaveCount(0);
    }
  });
});

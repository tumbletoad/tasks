// The new task's window: written there, added in one write, and then the task's own window. Its
// words keep across Close, Back and a reload. Made-up text only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  quickAdd,
  axeFound,
  chip,
  choose,
  eachTheme,
  taskWindow,
  hold,
  picture,
  LINE_END,
  promptField,
  showsSpace,
  signIn,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const newWindow = (page: Page): Locator =>
  page.locator('[data-part="window-dialog"][data-ref="new"]');
/** The top field once it has given its words away: empty, and searching again. */
const search = (page: Page): Locator => page.getByRole("textbox", { name: "Search" });

/** The Home project's screen, from the side menu. */
async function home(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: /^Home, / })
    .click();
  await expect(page).toHaveURL(/\/project\/[a-z0-9_]+$/u);
}

const refIn = (page: Page): string => new URL(page.url()).searchParams.get("task") ?? "";

async function read(world: World, ref: string) {
  return (
    (await world.op(world.mira.id, "task.get", { task: ref })) as {
      task: {
        title: string;
        brief?: string;
        description?: string;
        priority: number;
        effort: string;
        status: string;
        lifecycle: string;
      };
    }
  ).task;
}

test.describe("[A7.3.12.new-task.e2e.add] A new task written in its window", () => {
  test("New task opens it in the screen's project with focus in the title; Enter adds it all in one write and the window becomes the task's", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const adds: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/task.add")) adds.push(request.url());
    });
    await home(page, world);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    await expect(win.locator('[data-part="new-title"]')).toBeFocused();
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Home");
    await expect(win.locator('[data-part="new-add"]')).toBeDisabled();
    const title = `Paint the shed (${tag})`;
    await win.locator('[data-part="new-brief"]').fill("Two coats, the door first");
    await win.locator('[data-part="new-description"]').fill("Sand it.\n\nThen prime it.");
    await choose(win, "priority", "P1");
    await choose(win, "effort", "M");
    await win.locator('[data-part="new-title"]').fill(title);
    const small = await win.boundingBox();
    await win.locator('[data-part="new-title"]').press("Enter");

    await expect(newWindow(page)).toHaveCount(0, { timeout: SLOW_MS });
    await expect(page).toHaveURL(/\?task=/u);
    const ref = refIn(page);
    const shown = taskWindow(page, ref);
    await expect(shown.locator('[data-part="window-title"]')).toHaveText(title);
    // As tall as it held, it grows downward into the task's window: the same top, side and width.
    const grown = await shown.boundingBox();
    expect(grown?.y).toBe(small?.y);
    expect(grown?.x).toBe(small?.x);
    expect(grown?.width).toBe(small?.width);
    expect(small?.height ?? 0).toBeLessThan(grown?.height ?? 0);
    await expect(promptField(shown)).toBeVisible();
    expect(adds).toHaveLength(1);
    expect(await read(world, ref)).toMatchObject({
      title,
      brief: "Two coats, the door first",
      description: "Sand it.\n\nThen prime it.",
      priority: 1,
      effort: "M",
      lifecycle: "active",
    });
    // Back closes the task's window to the screen it was written on.
    await page.goBack();
    await expect(shown).toHaveCount(0);
    await expect(page.locator(`main li[data-task="${ref}"]`)).toBeVisible();
    // Its address opens it in a fresh tab too.
    const fresh = await page.context().newPage();
    await fresh.goto(`${world.origin}/s/${world.mira.id}/task/${ref}`);
    await expect(taskWindow(fresh, ref)).toBeVisible({ timeout: SLOW_MS });
    await fresh.close();
  });

  test("Ctrl+Enter in the top field carries its words: the shortcuts are set properties, the rest the title, and the field is empty", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    await field.fill(`Call the plumber (${tag}) p2 #home`);
    await field.press("ControlOrMeta+Enter");
    const win = newWindow(page);
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(`Call the plumber (${tag})`);
    await expect(chip(win, "priority")).toHaveText("P2");
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Home");
    await expect(search(page)).toHaveValue("");
    // The words keep across Close, Back and a reload.
    await win.locator('[data-part="window-close"]').click();
    await expect(win).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(`Call the plumber (${tag})`);
    await page.goBack();
    await expect(win).toHaveCount(0);
    await page.goForward();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(`Call the plumber (${tag})`);
    await page.reload();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(`Call the plumber (${tag})`, {
      timeout: SLOW_MS,
    });
    // A click on the dimmed view while the title holds the keys keeps the window.
    await win.locator('[data-part="new-title"]').click();
    await page.mouse.click(80, 700);
    await expect(win).toBeVisible();
    // Discard lets the words go, and the window stays to write another.
    await win.locator('[data-part="new-discard"]').click();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue("");
    await expect(win.locator('[data-part="new-discard"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
  });

  test("New task takes the quick add's words into the window and ends the quick add, as Ctrl+Enter does", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    await field.fill("Sweep the porch");
    await page.keyboard.press("Tab");
    await expect(page.locator('[data-part="top-new"]')).toBeFocused();
    await page.keyboard.press("Enter");
    const win = newWindow(page);
    await expect(win.locator('[data-part="new-title"]')).toHaveValue("Sweep the porch");
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await expect(search(page)).toHaveValue("");
  });

  test("a task checked off in the window it was written in leaves the list once the window closes", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await home(page, world);
    await page.locator('[data-part="top-new"]').click();
    const title = `Oil the hinges (${tag})`;
    await newWindow(page).locator('[data-part="new-title"]').fill(title);
    await newWindow(page).locator('[data-part="new-add"]').click();
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    const ref = refIn(page);
    const shown = taskWindow(page, ref);
    await expect(page.locator(`main li[data-task="${ref}"]`)).toBeVisible({ timeout: SLOW_MS });
    await shown.locator('[data-part="check"]').first().click();
    await page.keyboard.press("Escape");
    await expect(shown).toHaveCount(0);
    await expect(page.locator(`main li[data-task="${ref}"]`)).toHaveCount(0, { timeout: SLOW_MS });
  });
});

test.describe("[A7.3.12.new-task.e2e.draft] What a person typed or set in the new task's window is theirs", () => {
  test("fields are held while an add is on its way, and only the draft that was sent goes", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await home(page, world);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    const brief = win.locator('[data-part="new-brief"]');
    await win.locator('[data-part="new-title"]').fill(`Sweep the yard (${tag})`);
    await brief.fill("Leaves first");
    const release = await hold(page, "task.add");
    await win.locator('[data-part="new-title"]').press("Enter");
    await brief.press(LINE_END);
    await page.keyboard.type(", then the path");
    await expect(brief).toHaveValue("Leaves first");
    await release();
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    expect((await read(world, refIn(page))).brief).toBe("Leaves first");
    await expect(taskWindow(page, refIn(page))).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator('[data-part="top-new"]').click();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue("");
  });

  test("a property set before any title is kept; what the top field understood is carried with no title left; the star and schedule words too", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const win = newWindow(page);
    await page.locator('[data-part="top-new"]').click();
    await choose(win, "status", "Blocked");
    await win.locator('[data-part="new-blocked"]').fill("Ana");
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(chip(win, "status")).toHaveText("Blocked");
    await expect(win.locator('[data-part="new-blocked"]')).toHaveValue("Ana");
    // Discard has an Undo.
    await win.locator('[data-part="new-discard"]').click();
    await expect(win.locator('[data-part="new-blocked"]')).toHaveCount(0);
    await page.locator('[data-part="toast-action"]').click();
    await expect(win.locator('[data-part="new-blocked"]')).toHaveValue("Ana");
    await win.locator('[data-part="new-discard"]').click();
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);

    // Shortcuts alone, with no title left.
    const field = await quickAdd(page);
    await field.fill("p1 tomorrow");
    await field.press("ControlOrMeta+Enter");
    await expect(chip(win, "priority")).toHaveText("P1");
    await expect(win.locator('[data-part="due"]')).not.toHaveAccessibleName(/No date/u);
    await expect(search(page)).toHaveValue("");
    await win.locator('[data-part="new-discard"]').click();
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);

    // The star is carried, and schedule words stay in the title as typed.
    await quickAdd(page);
    await field.fill("Water the ferns every Saturday *");
    await field.press("ControlOrMeta+Enter");
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(
      "Water the ferns every Saturday",
    );
    await expect(win.locator('[data-part="new-star"]')).toHaveAttribute("aria-pressed", "true");
  });

  test("Ctrl+Enter held down in the top field opens the window and adds nothing", async ({
    page,
    world,
  }) => {
    const adds: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/task.add")) adds.push(request.url());
    });
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await (await quickAdd(page)).fill("Hold the key down");
    await page.keyboard.down("ControlOrMeta");
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.keyboard.up("ControlOrMeta");
    const win = newWindow(page);
    await expect(win.locator('[data-part="new-title"]')).toHaveValue("Hold the key down");
    await expect(win.locator('[data-part="new-title"]')).toBeFocused();
    expect(adds).toEqual([]);
  });
});

test.describe("[A7.3.12.new-task.e2e.screens] The new task's window in both themes", () => {
  test("empty and written, at 1,440 and 390 px: axe clean, nothing sideways", async ({
    page,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await home(page, world);
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
        await page.locator('[data-part="top-new"]').click();
        const win = newWindow(page);
        await expect(win.locator('[data-part="new-title"]')).toBeFocused();
        await picture(page, `new-task-${theme}-${String(width)}.png`);
        await win.locator('[data-part="new-title"]').fill("Plan the garden beds");
        await win.locator('[data-part="new-brief"]').fill("Beans by the fence");
        await win.locator('[data-part="new-description"]').fill("Measure the beds first.");
        await choose(win, "priority", "P2");
        expect(await axeFound(page)).toEqual([]);
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(sideways, `sideways at ${String(width)} px`).toBeLessThanOrEqual(0);
        await picture(page, `new-task-written-${theme}-${String(width)}.png`);
        await win.locator('[data-part="new-discard"]').click();
        await page.keyboard.press("Escape");
        await expect(win).toHaveCount(0);
      }
    });
  });
});

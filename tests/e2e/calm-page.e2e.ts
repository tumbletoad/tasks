// A page that does not move under the person: an undone check-off comes back where a reload puts
// it, from its row and from its window, and above the row the focus moved on to; archiving a
// project keeps its heading where it stood; a new subtask's field is a field, not a dark bar; a
// project's window says its folder whole. Made-up text.
import { expect, type Page } from "@playwright/test";
import { day } from "./days.ts";
import { test } from "./fixture.ts";
import { picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const order = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main li[data-task]")].map(
      (e) => e.querySelector('[data-part="title"]')?.textContent ?? "",
    ),
  );

function treeOf(world: World) {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

test.describe("[A7.calm.page.e2e] The page does not move under the person", () => {
  test("an undone check-off, from its row and from its window, comes back where a reload puts it", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const due = day(0).iso;
    await world.op(tree.id, "task.add", {
      tasks: [
        { title: `Pay the plumber (${tag})`, under: tree.home.id, due, priority: 1 },
        { title: `Water the ferns (${tag})`, under: tree.home.id, focus: true },
        { title: `Post the forms (${tag})`, under: tree.home.id, due, priority: 3 },
      ],
    });
    await signIn(page, world, `/s/${tree.id}/today`);
    await showsSpace(page, tree.name);
    const first = page
      .locator("main li[data-task]")
      .filter({ hasText: `Pay the plumber (${tag})` });
    await expect(first).toBeVisible({ timeout: SLOW_MS });
    const before = await order(page);

    // From its row, and Ctrl+Z.
    await first.getByRole("checkbox").click();
    await expect(first).toHaveCount(0, { timeout: SLOW_MS });
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => order(page), { timeout: SLOW_MS }).toEqual(before);

    // From its window, closed by Escape, and Ctrl+Z.
    await first.locator('[data-part="title"]').click();
    const window = page.locator('[data-part="window-dialog"]');
    await window.getByRole("checkbox").first().click();
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    // A focused row holds its place until the focus leaves it.
    await page.locator("main").focus();
    await expect(first).toHaveCount(0, { timeout: SLOW_MS });
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => order(page), { timeout: SLOW_MS }).toEqual(before);

    await page.reload();
    await showsSpace(page, tree.name);
    await expect.poll(() => order(page), { timeout: SLOW_MS }).toEqual(before);
  });

  test("an undone check-off comes back above the row the focus moved on to, not below it", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const due = day(0).iso;
    await world.op(tree.id, "task.add", {
      tasks: [
        { title: `Book the dentist (${tag})`, under: tree.home.id, due, priority: 1 },
        { title: `Return the library books (${tag})`, under: tree.home.id, due, priority: 3 },
      ],
    });
    await signIn(page, world, `/s/${tree.id}/today`);
    await showsSpace(page, tree.name);
    const row = (title: string) =>
      page.locator("main li[data-task]").filter({ hasText: `${title} (${tag})` });
    const dentist = row("Book the dentist");
    await expect(dentist).toBeVisible({ timeout: SLOW_MS });
    const before = await order(page);

    // Checked off by keyboard; once it has left, the focus on a row below it, and Ctrl+Z there.
    await dentist.getByRole("checkbox").focus();
    await page.keyboard.press("Space");
    await page.locator("main").focus();
    await expect(dentist).toHaveCount(0, { timeout: SLOW_MS });
    const next = row("Return the library books").locator('[data-part="title"]');
    await next.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => order(page), { timeout: SLOW_MS }).toEqual(before);
    await expect(dentist.locator('[data-part="title"]')).toBeFocused();
  });

  test("Archive keeps the project's heading where it stood: the way back stands where its actions were", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await signIn(page, world, `/s/${tree.id}/project/${tree.essays.id}`);
    await showsSpace(page, tree.name);
    // The project's name, in its crumbs: what the eye holds on.
    const heading = page.getByRole("navigation", { name: "Where this project is" });
    await expect(heading).toBeVisible({ timeout: SLOW_MS });
    const y = async () => {
      const found = await heading.boundingBox({ timeout: SLOW_MS }).catch(() => null);
      if (found === null) throw new Error("the project's crumbs are not on the screen to measure");
      return found.y;
    };
    const top = await y();
    await page
      .getByRole("main")
      .getByRole("button", { name: /^Archive/u })
      .first()
      .click();
    const line = page.locator('[data-part="archived-line"]');
    await expect(line).toBeVisible({ timeout: SLOW_MS });
    expect(await y()).toBe(top);
    await picture(page, "archived-in-place.png");
    await line.getByRole("button").click();
    await expect(line).toHaveCount(0, { timeout: SLOW_MS });
    expect(await y()).toBe(top);
  });

  test("a subtask's next field is a field on the window's own fill; a project's window says its folder whole", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await signIn(page, world, `/s/${tree.id}/task/${tree.handles.ref}`);
    await showsSpace(page, tree.name);
    const window = page.locator('[data-part="window-dialog"]');
    await window.getByRole("button", { name: "Subtask" }).click();
    await page.keyboard.type(`Order the samples (${test.info().project.name})`);
    await page.keyboard.press("Enter");
    const field = window.locator('[data-part="steps"] input[type="text"]');
    await expect(field).toHaveValue("");
    const fills = await field.evaluate((input) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--k-control)";
      document.body.append(probe);
      const control = getComputedStyle(probe).color;
      probe.remove();
      return { field: getComputedStyle(input).backgroundColor, control };
    });
    expect(fills.field).not.toBe(fills.control);
    await picture(page, "subtask-field.png");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    await page.goto(`${world.origin}/s/${tree.id}/today?project=${tree.essays.id}`);
    const words = page.locator('[data-part="window-dialog"] [data-part="place"]');
    await expect(words).toBeVisible({ timeout: SLOW_MS });
    expect(await words.evaluate((w) => w.scrollWidth <= w.clientWidth)).toBe(true);
    await picture(page, "project-window-folder.png");
  });

  test("a routine made in its window, due today, offers Skip in its window", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const title = `Water the ferns (${test.info().project.name})`;
    await signIn(page, world, `/s/${tree.id}/routines`);
    await showsSpace(page, tree.name);
    const main = page.getByRole("main");
    await main.locator('[data-part="routine-new"]').click();
    const made = page.locator('[data-part="window-dialog"][data-ref="new-routine"]');
    await made.locator('[data-part="new-routine-title"]').fill(title);
    await made.locator('[data-part="new-routine-schedule"]').fill("every day");
    await picture(page, "routine-new.png");
    await made.locator('[data-part="new-routine-add"]').click();
    // Made, the window is the routine's.
    const window = page.locator('[data-part="window-dialog"]');
    await expect(window.locator('[data-part="routine-title"]')).toHaveValue(title, {
      timeout: SLOW_MS,
    });
    const skip = window.locator('[data-part="routine-skip"]');
    await expect(skip).toBeVisible();
    await picture(page, "routine-window-skip.png");
    await skip.click();
    await expect(skip).toHaveCount(0, { timeout: SLOW_MS });
  });
});

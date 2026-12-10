// A move taken back: a task filed from one project into another, and a project moved into another,
// each come back under their former parent at their place among its children, by the toast's Undo
// and by Ctrl+Z; Redo moves them again. Made-up text.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

interface Made {
  readonly project: { readonly id: string };
}

const toast = (page: Page) => page.locator('[role="status"][aria-label="Notifications"]');
const said = (page: Page) => page.locator('[data-part="toast-text"]');
const crumbs = (page: Page) => page.locator('[data-part="crumbs"]').getByRole("listitem");
const menu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });

/** The titles of the list's rows, in their order. */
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

test.describe("[A7.undo.move.e2e] A move is taken back to where it stood", () => {
  test("a task filed into another project comes back between its siblings by the toast's Undo; a project moved into another comes back to its place by Ctrl+Z, and Redo moves it again", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const make = async (path: string) =>
      ((await world.op(tree.id, "group.manage", { action: "create", path })) as Made).project.id;
    const top = `Moves ${tag}`;
    const topId = await make(top);
    const shelf = await make(`${top}/Shelf`);
    const desk = await make(`${top}/Desk`);
    const attic = await make(`${top}/Attic`);
    const titles = ["Dust the books", "Sort the letters", "Mend the lamp"].map(
      (title) => `${title} (${tag})`,
    );
    await world.op(tree.id, "task.add", {
      tasks: titles.map((title) => ({ title, under: shelf })),
    });

    // A task filed from Shelf into Desk, and back by the toast's Undo: between its siblings again.
    await signIn(page, world, `/s/${tree.id}/project/${shelf}`);
    await showsSpace(page, tree.name);
    await expect.poll(() => order(page), { timeout: SLOW_MS }).toEqual(titles);
    await page
      .locator("main li[data-task]")
      .filter({ hasText: titles[1] ?? "" })
      .locator('[data-part="title"]')
      .click();
    const window = page.locator('[data-part="window-dialog"]');
    await window.locator('[data-part="area"]').click();
    await page.keyboard.type("Desk");
    await expect(page.getByRole("option").first()).toContainText("Desk");
    await page.keyboard.press("Enter");
    await expect(said(page)).toContainText("Moved to");
    await expect(window.locator('[data-part="window-path"]')).toContainText("Desk");
    await picture(page, "undo-move-task.png");
    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect(window.locator('[data-part="window-path"]')).toContainText("Shelf", {
      timeout: SLOW_MS,
    });
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await expect.poll(() => order(page), { timeout: SLOW_MS }).toEqual(titles);

    // Shelf moved into Attic, and back by Ctrl+Z: first among its siblings again. Redo moves it.
    const siblings = () =>
      menu(page)
        .locator(`li[data-node="${topId}"] li[data-node]`)
        .evaluateAll((items) => items.map((item) => item.getAttribute("data-node")));
    await expect.poll(siblings, { timeout: SLOW_MS }).toEqual([shelf, desk, attic]);
    await page
      .getByRole("main")
      .getByRole("button", { name: "Move Shelf to another place" })
      .click();
    await page.keyboard.type("Attic");
    await expect(page.getByRole("option").first()).toContainText("Attic");
    await page.keyboard.press("Enter");
    await expect(said(page)).toContainText("Moved to");
    await expect(page.locator('[data-part="toast-thing"]')).toHaveText("Shelf");
    await expect(crumbs(page)).toHaveText([top, "Attic", "Shelf"], { timeout: SLOW_MS });
    await expect(toast(page).getByRole("button", { name: "Undo" })).toBeVisible();
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(crumbs(page)).toHaveText([top, "Shelf"], { timeout: SLOW_MS });
    await expect.poll(siblings, { timeout: SLOW_MS }).toEqual([shelf, desk, attic]);
    await picture(page, "undo-move-project.png");
    await toast(page).getByRole("button", { name: "Redo" }).click();
    await expect(crumbs(page)).toHaveText([top, "Attic", "Shelf"], { timeout: SLOW_MS });
  });
});

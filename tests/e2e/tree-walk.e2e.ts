// What a walk of a tree space as a person found the page hiding: the lists name each project a task
// is in at any depth, a finished step stays on its task's card and names that task in Completed,
// and at 390 px a tap on the view on screen closes the menu and the window's Open shows its
// agent's mark whole. Made-up text only.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { picture, signIn, taskWindow } from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

const main = (page: Page) => page.getByRole("main");
const row = (page: Page, title: string) =>
  main(page).locator("li[data-task]").filter({ hasText: title });

function treeOf(world: World): Tree {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

async function open(page: Page, world: World, path: string): Promise<void> {
  const tree = treeOf(world);
  await signIn(page, world, `/s/${tree.id}${path}`);
  await expect(
    page.getByRole("button", { name: new RegExp(`^Space ${tree.name}[.] `) }).first(),
  ).toBeVisible({ timeout: SLOW_MS });
}

test.describe("[S2.tree.web.walk] a tree space tells a person where each task is and what is done", () => {
  test("Open names each project a task is in at any depth; a finished step stays in its task's window, after a reload too, and names its task in Completed", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await open(page, world, "/open");
    // Kitchen (3) and Worktop (4) each under their own path, not together under Renovation.
    await expect(main(page).getByText("Renovation › Kitchen", { exact: true })).toBeVisible({
      timeout: SLOW_MS,
    });
    await expect(
      main(page).getByText("Renovation › Kitchen › Worktop", { exact: true }),
    ).toBeVisible();
    await picture(page, "walk-open-1440.png");

    await page.goto(`${world.origin}/s/${tree.id}/task/${tree.rivers.ref}`);
    const card = taskWindow(page, tree.rivers.ref);
    const steps = card.locator('[data-part="steps"]');
    await steps.locator('[data-part="step-add"]').click({ timeout: SLOW_MS });
    const box = steps.getByRole("textbox", { name: `New subtask of ${tree.rivers.title}` });
    for (const title of ["Find three sources", "Write the outline"]) {
      await box.fill(title);
      await box.press("Enter");
      await expect(steps.getByRole("checkbox", { name: title })).toBeVisible({ timeout: SLOW_MS });
    }
    await box.press("Escape");
    const found = steps.getByRole("checkbox", { name: "Find three sources" });
    await found.click();
    // Checked and quiet, under the one still open.
    await expect(found).toBeChecked({ timeout: SLOW_MS });
    await expect(found).toBeDisabled({ timeout: SLOW_MS });
    // Finished, its name says so as a row's check does.
    await expect(found).toHaveAccessibleName("Done: Find three sources");
    await expect(steps.getByRole("checkbox")).toHaveCount(2);
    await expect(steps.getByRole("checkbox").first()).toHaveAccessibleName(
      "Done: Write the outline",
    );
    await page.reload();
    await expect(steps.getByRole("checkbox", { name: "Find three sources" })).toBeChecked({
      timeout: SLOW_MS,
    });
    // An agent drops the other: it stays, named as Completed names it, its box empty.
    const outline = await steps
      .locator("li[data-step]")
      .filter({ hasText: "Write the outline" })
      .getAttribute("data-step");
    const { as_of } = (await world.op(tree.id, "task.get", { task: outline })) as {
      as_of: string;
    };
    await world.op(
      tree.id,
      "task.finish",
      { task: outline, status: "dropped", outcome: "Not needed", base: as_of },
      "agent",
    );
    const dropped = steps.getByRole("checkbox", { name: "Dropped: Write the outline" });
    await expect(dropped).not.toBeChecked({ timeout: SLOW_MS });
    await expect(dropped).toBeDisabled();
    await expect(steps.getByRole("checkbox", { name: "Find three sources" })).toBeChecked();
    await picture(page, "walk-steps-1440.png");

    await page.goto(`${world.origin}/s/${tree.id}/completed`);
    await expect(row(page, "Find three sources")).toContainText(`Essays › ${tree.rivers.title}`, {
      timeout: SLOW_MS,
    });
    await picture(page, "walk-completed-1440.png");
  });

  test("at 390 px a tap on the view on screen closes the menu, and the window's Open shows its agent's mark whole", async ({
    browser,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const context = await browser.newContext({
      bypassCSP: true,
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      await signIn(page, world, `/s/${tree.id}/today`);
      await page.getByRole("button", { name: "Menu" }).click({ timeout: SLOW_MS });
      const drawer = page.getByRole("dialog", { name: "Views and projects" });
      await expect(drawer).toBeVisible();
      await drawer.getByRole("link", { name: "Today" }).click();
      await expect(drawer).toHaveCount(0);

      await page.goto(`${world.origin}/s/${tree.id}/open`);
      await expect(
        main(page).getByText("Renovation › Kitchen › Worktop", { exact: true }),
      ).toBeVisible({ timeout: SLOW_MS });
      await picture(page, "walk-open-390.png");

      await page.goto(`${world.origin}/s/${tree.id}/task/${tree.handles.ref}`);
      const openButton = taskWindow(page, tree.handles.ref).locator('[data-part="open"]');
      await expect(openButton).toHaveAccessibleName(/^Open in /u, { timeout: SLOW_MS });
      // Narrow, the button shows its agent's mark alone, whole and inside the window; its name
      // is in its label and its tip.
      const shown = await openButton.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const mark = button.querySelector("[data-mark]")?.getBoundingClientRect();
        const words = [...button.querySelectorAll("span:not([data-mark])")].filter(
          (span) => span.getClientRects().length > 0 && span.children.length === 0,
        );
        return {
          words: words.length,
          inside: box.left >= 0 && box.right <= window.innerWidth,
          mark:
            mark !== undefined &&
            mark.width > 0 &&
            mark.left >= box.left &&
            mark.right <= box.right &&
            mark.top >= box.top &&
            mark.bottom <= box.bottom,
        };
      });
      expect(shown).toEqual({ words: 0, inside: true, mark: true });
      await picture(page, "walk-open-button-390.png");
    } finally {
      await context.close();
    }
  });
});

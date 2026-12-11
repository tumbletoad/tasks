// The windows as one family: a task's, a routine's and a project's brief read alike, at a desk and on
// a phone; a new task's, a new routine's and a new project's Add show the key that adds. Made-up
// text only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const windowOf = (page: Page): Locator => page.locator('[data-part="window-dialog"]');

/** Long enough to take two lines in a window on a phone. */
const BRIEF = "Two coats on the door and the frame, sanded between them, before the handles go on";

function treeOf(world: World) {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

/**
 * The brief under the window's heading as a person reads it: its size, its line, how far under the
 * heading it starts, how many lines its words take, and whether the pen stands on the last of them.
 */
const briefOf = (window: Locator) =>
  window.evaluate((dialog) => {
    const brief = dialog.querySelector(
      '[data-part="summary"], [data-part="routine-brief"], [data-part="project-brief"]',
    );
    const heading = dialog.querySelector('[data-part="window-heading"]');
    const words = brief?.querySelector('[dir="auto"]');
    const pen = brief?.querySelector("button");
    if (brief === null || heading === null || !words || !pen) {
      throw new Error("the window shows no brief with its pen");
    }
    const style = getComputedStyle(brief);
    const line = parseFloat(style.lineHeight);
    const text = words.getBoundingClientRect();
    const at = pen.getBoundingClientRect();
    const middle = (at.top + at.bottom) / 2;
    return {
      size: style.fontSize,
      line: style.lineHeight,
      under: Math.round(brief.getBoundingClientRect().top - heading.getBoundingClientRect().bottom),
      lines: Math.round(text.height / line),
      penOnLastLine: middle > text.bottom - line && middle < text.bottom,
    };
  });

test.describe("[A7.windows.e2e.family] The windows are one family", () => {
  test("a task's, a routine's and a project's brief read alike under the heading, and the pen follows the last word, at a desk and on a phone", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const add = async (draft: Record<string, string>): Promise<string> =>
      (
        (await world.op(tree.id, "task.add", { tasks: [{ ...draft, brief: BRIEF }] })) as {
          tasks: { ref: string }[];
        }
      ).tasks[0]?.ref ?? "";
    const task = await add({ title: `Paint the back door (${tag})` });
    const routine = await add({ title: `Oil the hinges (${tag})`, repeat: "every saturday" });
    const made = (await world.op(tree.id, "group.manage", {
      action: "create",
      path: `Back door (${tag})`,
    })) as { project: { id: string } };
    const { as_of: base } = (await world.op(tree.id, "space.status", {})) as { as_of: string };
    await world.op(tree.id, "page.write", {
      action: "set",
      target: made.project.id,
      brief: BRIEF,
      base,
    });
    await signIn(page, world, `/s/${tree.id}/today`);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const shown = [];
      for (const query of [`task=${task}`, `routine=${routine}`, `project=${made.project.id}`]) {
        await page.goto(`${world.origin}/s/${tree.id}/today?${query}`);
        const window = windowOf(page);
        await expect(window.locator('[data-part="window-heading"]')).toBeVisible({
          timeout: SLOW_MS,
        });
        await expect(window).toContainText(BRIEF);
        shown.push({ query: query.split("=")[0], ...(await briefOf(window)) });
      }
      const [first] = shown;
      if (first === undefined) throw new Error("no brief measured");
      for (const brief of shown) {
        const where = `${String(brief.query)} at ${String(width)} px`;
        expect({ size: brief.size, line: brief.line }, where).toEqual({
          size: first.size,
          line: first.line,
        });
        // A heading that is a field stands a pixel shorter: no person sees that.
        expect(Math.abs(brief.under - first.under), where).toBeLessThanOrEqual(1);
        expect(brief.penOnLastLine, where).toBe(true);
        if (width === 390) expect(brief.lines, where).toBeGreaterThan(1);
      }
    }
  });

  test("a new task's, a new routine's and a new project's Add show Enter, and the new project's folder starts where its name does", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${tree.id}/routines`);
    const window = windowOf(page);
    const add = window.locator('[data-part$="-add"][data-default]');

    await page.locator('[data-part="top-new"]').click();
    await expect(add).toHaveText(/^Add task\s*Enter$/u);
    await page.keyboard.press("Escape");

    await page.locator('main [data-part="routine-new"]').click();
    await expect(add).toHaveText(/^Add routine\s*Enter$/u, { timeout: SLOW_MS });
    await page.keyboard.press("Escape");

    await page
      .getByRole("navigation", { name: "Views and projects" })
      .getByRole("button", { name: "New project", exact: true })
      .click();
    await expect(add).toHaveText(/^Add project\s*Enter$/u);
    const name = window.getByRole("textbox", { name: "Name" });
    await name.fill("Shed");
    // The folder's way and the name's words start at one edge, as the main column's text does.
    const edges = await window.evaluate((dialog) => {
      const textStart = (element: Element | null): number => {
        if (element === null) throw new Error("not drawn");
        const range = document.createRange();
        range.selectNodeContents(element);
        return Math.round(range.getBoundingClientRect().left);
      };
      const field = dialog.querySelector<HTMLInputElement>('[data-part="new-project-name"]');
      if (field === null) throw new Error("no name field");
      const style = getComputedStyle(field);
      const name =
        field.getBoundingClientRect().left +
        parseFloat(style.borderLeftWidth) +
        parseFloat(style.paddingLeft);
      return {
        name: Math.round(name),
        folder: textStart(
          [...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("folder")) ??
            null,
        ),
      };
    });
    expect(edges.folder).toBe(edges.name);
    await name.press("Enter");
    await expect(page.getByRole("navigation", { name: "Views and projects" })).toContainText(
      "Shed",
      { timeout: SLOW_MS },
    );
  });
});

// What the person just did stays true on a tree space, against the real service: a task in the
// Inbox given a status leaves it with that status at once; a task finished with all its steps takes
// every step off its project's list at once, after a finish of the task alone, its Undo, Redo and
// Undo; and Undo and Redo name what they did and to which task. Made-up text only.
import { expect, type Page } from "@playwright/test";
import { day } from "./days.ts";
import { test } from "./fixture.ts";
import { chip, choose, picture, showMore, signIn } from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

const menu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const main = (page: Page) => page.getByRole("main");
const row = (page: Page, title: string) =>
  main(page).locator("li[data-task]").filter({ hasText: title });
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const thing = (page: Page) => page.locator('[data-part="toast-thing"]');
const dialog = (page: Page) => page.getByRole("alertdialog", { name: /^Finish / });

function treeOf(world: World): Tree {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

async function open(page: Page, world: World, path: string): Promise<void> {
  const tree = treeOf(world);
  await signIn(page, world, `/s/${tree.id}${path}`);
  await expect(
    menu(page).getByRole("button", { name: new RegExp(`^Space ${tree.name}[.] `) }),
  ).toBeVisible({ timeout: SLOW_MS });
}

/** Adds tasks as the person at a terminal; returns their references. */
async function add(world: World, tasks: Record<string, unknown>[]): Promise<string[]> {
  const made = (await world.op(treeOf(world).id, "task.add", { tasks })) as {
    tasks: { ref: string }[];
  };
  return made.tasks.map((task) => task.ref);
}

/** Both widths, for the pull request's pictures. */
async function pictures(page: Page, name: string): Promise<void> {
  await picture(page, `${name}-1440.png`);
  await page.setViewportSize({ width: 390, height: 844 });
  await picture(page, `${name}-390.png`);
  await page.setViewportSize({ width: 1440, height: 1000 });
}

test.describe("[P1.tree.e2e] what the person just did stays true on a tree space", () => {
  test("a task in the Inbox given a status leaves the Inbox with it in one step, which Undo takes back", async ({
    page,
    tree: world,
  }) => {
    const tag = test.info().project.name;
    const title = `Confirm the delivery slot (${tag})`;
    const [ref] = await add(world, [{ title, inbox: true }]);
    if (ref === undefined) throw new Error("the task was not added");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open(page, world, "/inbox");
    await row(page, title).locator('[data-part="title"]').click();
    const task = page.locator('[data-part="window-dialog"]');
    await expect(chip(task, "status")).toHaveText("New", { timeout: SLOW_MS });
    const held = async () =>
      (
        (await world.op(treeOf(world).id, "task.get", { task: ref })) as {
          task: { status: string; inbox: boolean };
        }
      ).task;
    // Choosing Open ends New in one step, which Undo takes back.
    await choose(task, "status", "Open");
    await expect(chip(task, "status")).toHaveText("Open", { timeout: SLOW_MS });
    await expect.poll(held, { timeout: SLOW_MS }).toMatchObject({ status: "open", inbox: false });
    await page.keyboard.press("ControlOrMeta+z");
    await expect(chip(task, "status")).toHaveText("New", { timeout: SLOW_MS });
    await expect.poll(held, { timeout: SLOW_MS }).toMatchObject({ status: "open", inbox: true });
    await choose(task, "status", "Blocked");
    await expect(chip(task, "status")).toHaveText("Blocked", { timeout: SLOW_MS });
    await expect(task.locator('[data-part="triage"]')).toHaveCount(0);
    await pictures(page, "inbox-exit-blocked");
    // The chip shows as the page sends the change: the service holds it a moment later.
    await expect
      .poll(held, { timeout: SLOW_MS })
      .toMatchObject({ status: "blocked", inbox: false });
    await task.locator('[data-part="window-close"]').click();
    await expect(task).toHaveCount(0);
    await showMore(menu(page));
    await menu(page)
      .getByRole("link", { name: /^Blocked, / })
      .click();
    await expect(row(page, title)).toBeVisible({ timeout: SLOW_MS });
  });

  test("a task finished with all its steps, after Undo and Redo of its finish alone, takes every step off its project's list; Undo and Redo name the task", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const parent = `Fit the prototype (${tag})`;
    const [ref] = await add(world, [{ title: parent, under: tree.essays.id }]);
    if (ref === undefined) throw new Error("the task was not added");
    const steps = [`Cut the base (${tag})`, `Sand the edges (${tag})`];
    const [dated] = await add(world, [
      { title: steps[0], under: ref },
      { title: steps[1], under: ref },
    ]);
    // A step takes its date once it is there, as the tester's first step had one.
    const { as_of: base } = (await world.op(tree.id, "task.get", { task: dated })) as {
      as_of: string;
    };
    await world.op(tree.id, "task.update", { task: dated, set: { due: day(3).iso }, base });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open(page, world, `/project/${tree.essays.id}`);
    for (const title of [parent, ...steps]) {
      await expect(row(page, title)).toBeVisible({ timeout: SLOW_MS });
    }
    const check = () => row(page, parent).locator('[data-part="check"]').first();
    const titleOf = (title: string) => row(page, title).locator('[data-part="title"]');
    /** The dialog is open and holds focus on its default answer, as a person sees it. */
    const asks = async () => {
      await expect(
        dialog(page).getByRole("button", { name: "This task and all its subtasks" }),
      ).toBeFocused();
    };

    // By keyboard. Escape changes nothing and leaves focus on the box.
    await check().focus();
    await page.keyboard.press("Space");
    await asks();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(check()).toBeFocused();
    await expect(check()).not.toBeChecked();

    // The task alone: focus goes on to its first step, which stays open.
    await page.keyboard.press("Space");
    await asks();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog(page).getByRole("button", { name: "This task only" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(toast(page)).toHaveText("Checked off");
    await expect(titleOf(steps[0] ?? "")).toBeFocused();

    // Undo, Redo and Undo: each names the task and what it did.
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast(page)).toHaveText("Reopened", { timeout: SLOW_MS });
    await expect(thing(page)).toHaveText(parent);
    await expect(row(page, parent)).toBeVisible({ timeout: SLOW_MS });
    await pictures(page, "undo-names-task");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(toast(page)).toHaveText("Checked off", { timeout: SLOW_MS });
    await expect(thing(page)).toHaveText(parent);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast(page)).toHaveText("Reopened", { timeout: SLOW_MS });
    await expect(thing(page)).toHaveText(parent);

    // Then all of it: the task and both steps leave the list, with no reload.
    await expect(check()).toBeVisible({ timeout: SLOW_MS });
    await check().focus();
    await page.keyboard.press("Space");
    await asks();
    await expect(dialog(page)).toContainText(steps[0] ?? "");
    await expect(dialog(page)).toContainText(steps[1] ?? "");
    await page.keyboard.press("Enter");
    await expect(toast(page)).toHaveText("Checked off");
    for (const title of [parent, ...steps]) {
      await expect(row(page, title)).toHaveCount(0, { timeout: SLOW_MS });
    }
    // Focus went past the steps to a row that stays.
    await expect(main(page).locator('li[data-task] [data-part="title"]:focus')).toHaveCount(1);
    await pictures(page, "finish-all-steps-gone");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast(page)).toHaveText("Reopened", { timeout: SLOW_MS });
    await expect(thing(page)).toHaveText(`${parent} and 2 more`);
    for (const title of [parent, ...steps]) {
      await expect(row(page, title)).toBeVisible({ timeout: SLOW_MS });
    }
  });

  test("Delete on a finished task in Completed takes its finished step along, and no row of either stays", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const parent = `Glue the drawer front (${tag})`;
    const step = `Clamp it overnight (${tag})`;
    const [ref] = await add(world, [{ title: parent, under: tree.essays.id }]);
    if (ref === undefined) throw new Error("the task was not added");
    await add(world, [{ title: step, under: ref }]);
    const { as_of: base } = (await world.op(tree.id, "task.get", { task: ref })) as {
      as_of: string;
    };
    await world.op(tree.id, "task.finish", { task: ref, subtasks: "all", base });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open(page, world, "/completed");
    await expect(row(page, step)).toBeVisible({ timeout: SLOW_MS });
    await row(page, parent).locator('[data-part="title"]').focus();
    await page.keyboard.press("Delete");
    for (const title of [parent, step]) {
      await expect(row(page, title)).toHaveCount(0, { timeout: SLOW_MS });
    }
  });
});

// A space on the new storage, one tree four levels of projects deep (tree.ts), walked as a person
// against the real service: the side menu with its folds and counts, a project's screen at each
// depth with its crumbs, brief, status line and groups, Today and the lists, a task's card with its
// notes and Knowledge, a capture on a screen at the first and the third level, a move to the fourth,
// a check-off and its Undo, search, the Library and a page, a project's brief changed with its pen,
// Open and Copy on a row and a card, a project's folder pill, Activity, the Trash and the effort
// levels. Then the screens at 1,440 and 390 px. Made-up text only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  quickAdd,
  atRest,
  axeFound,
  drawnNow,
  eachTheme,
  hold,
  openRow,
  pathOf,
  picture,
  showMore,
  signIn,
  taskWindow,
} from "./page.ts";
import type { TreeProject, TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

const menu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const entry = (page: Page, name: string) =>
  menu(page).getByRole("link", { name: new RegExp(`^${name}, `) });
const crumbs = (page: Page) => page.locator('[data-part="crumbs"]');
const brief = (page: Page) => page.locator('[data-part="project-brief"]');
const status = (page: Page) => page.locator('[data-part="project-status"]');
const main = (page: Page) => page.getByRole("main");
const row = (page: Page, title: string) =>
  main(page).locator("li[data-task]").filter({ hasText: title });
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

function treeOf(world: World): Tree {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

/**
 * The tab shows the tree space, live, with its faces loaded. Its switcher may say its backups need
 * attention: a tree space's daily backup is not made yet.
 */
async function showsTree(page: Page, tree: Tree): Promise<void> {
  await expect(
    menu(page).getByRole("button", { name: new RegExp(`^Space ${tree.name}[.] `) }),
  ).toBeVisible({ timeout: SLOW_MS });
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((face) => face.load()));
  });
}

async function open(page: Page, world: World, path: string): Promise<void> {
  const tree = treeOf(world);
  await signIn(page, world, `/s/${tree.id}${path}`);
  await showsTree(page, tree);
}

const at = (tree: Tree, project: TreeProject) => `/s/${tree.id}/project/${project.id}`;

/** The project's screen, opened from the side menu as a person does. */
async function goTo(page: Page, project: TreeProject): Promise<void> {
  await entry(page, project.title).click();
  await expect(crumbs(page).getByRole("listitem").last()).toHaveText(project.title);
}

test.describe("[S2.tree.e2e] a space on the new storage, four levels deep, as a person uses it", () => {
  test("the side menu, a project's screen at each depth, Today, the lists and a task's card", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await open(page, world, "/today");

    // The side menu: each project with what it holds open, the third level folded.
    await expect(entry(page, "Home")).toHaveAccessibleName("Home, 5 tasks");
    await expect(entry(page, "Renovation")).toHaveAccessibleName("Renovation, 4 tasks");
    await expect(entry(page, "Kitchen")).toHaveAccessibleName("Kitchen, 3 tasks");
    await expect(entry(page, "Worktop")).toHaveCount(0);
    await menu(page).getByRole("button", { name: "Unfold Kitchen" }).click();
    await expect(entry(page, "Worktop")).toHaveAccessibleName("Worktop, 2 tasks");

    // Today: the focused task, named by its own project at the fourth level.
    await menu(page).getByRole("link", { name: "Today" }).click();
    await expect(row(page, tree.measure.title)).toContainText("Worktop");
    // Each row offers its Open tile.
    await expect(main(page).locator('[data-part="tile"]')).toHaveCount(3);

    // A project's screen at each depth: its crumbs, its brief, its status and the groups below.
    await goTo(page, tree.home);
    await expect(brief(page)).toHaveText(tree.home.brief);
    await expect(status(page)).toContainText("5 open");
    await expect(
      main(page).getByRole("group", { name: tree.renovation.title, exact: true }),
    ).toBeVisible();
    await goTo(page, tree.renovation);
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Home", "Renovation"]);
    await goTo(page, tree.kitchen);
    await expect(crumbs(page).getByRole("listitem")).toHaveText(["Home", "Renovation", "Kitchen"]);
    await expect(brief(page)).toHaveText(tree.kitchen.brief);
    await expect(
      main(page).getByRole("group", { name: tree.worktop.title, exact: true }),
    ).toBeVisible();
    await goTo(page, tree.worktop);
    await expect(crumbs(page).getByRole("listitem")).toHaveText([
      "Home",
      "Renovation",
      "Kitchen",
      "Worktop",
    ]);
    await expect(brief(page)).toHaveText(tree.worktop.brief);
    await expect(status(page)).toContainText("2 open");
    await expect(status(page)).toContainText("1 blocked");
    // A crumb opens the level above.
    await crumbs(page).getByRole("link", { name: "Renovation" }).click();
    await expect(page).toHaveURL((url) => url.pathname === at(tree, tree.renovation));

    // The lists, each with its task.
    await showMore(menu(page));
    for (const [view, title] of [
      ["Open", tree.handles.title],
      ["Blocked", tree.quote.title],
      ["Review", tree.electrician.title],
      ["Backlog", tree.rivers.title],
      ["Completed", tree.tiles.title],
    ] as const) {
      await menu(page)
        .getByRole("link", { name: new RegExp(`^${view}`) })
        .click();
      await expect(row(page, title)).toBeVisible();
    }

    // A task's card at the fourth level: its notes and its Knowledge, its place by its own
    // project, and Copy, Open and where it opens.
    await page.goto(`${world.origin}/s/${tree.id}/task/${tree.measure.ref}`);
    const card = taskWindow(page, tree.measure.ref);
    await expect(card.getByText("The corner is not square")).toBeVisible({ timeout: SLOW_MS });
    await expect(card.getByText("Measured twice, both walls.")).toBeVisible();
    await expect(card.getByRole("link", { name: /Corner measurements/ })).toBeVisible();
    await expect(pathOf(card)).toHaveText(["Home", "Renovation", "Kitchen", "Worktop"]);
    await expect(card.locator('[data-part="copy"]')).toBeVisible();
    await expect(card.getByRole("button", { name: /^Open in / }).first()).toBeVisible();
    await expect(card.locator('[data-part="place"]')).toBeVisible();
    await expect(card).not.toContainText("could not be read");
  });

  test("a capture lands in the screen's own project, at the top and at the third level; a move to the fourth; a check-off and its Undo", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await open(page, world, at(tree, tree.kitchen).slice(`/s/${tree.id}`.length));
    await menu(page).getByRole("button", { name: "Unfold Kitchen" }).click();

    // At the third level: the task lands in Kitchen itself, named as the screen names it.
    const field = await quickAdd(page);
    await field.fill("Order oak samples");
    await field.press("Enter");
    await expect(toast(page)).toHaveText("Added to Kitchen");
    await expect(row(page, "Order oak samples")).toBeVisible();
    await expect(entry(page, "Kitchen")).toHaveAccessibleName("Kitchen, 4 tasks");

    // At the top: the task lands in Home, and no second Home is made.
    await goTo(page, tree.home);
    await quickAdd(page);
    await field.fill("Check the boiler pressure");
    await field.press("Enter");
    await expect(toast(page)).toHaveText("Added to Home");
    await expect(entry(page, "Home")).toHaveAccessibleName("Home, 7 tasks");
    await expect(menu(page).getByRole("link", { name: /^Home\b/ })).toHaveCount(1);

    // A move to the fourth level, from the card's place.
    await page.goto(`${world.origin}/s/${tree.id}/task/${tree.handles.ref}`);
    const card = taskWindow(page, tree.handles.ref);
    await expect(pathOf(card)).toHaveText(["Home", "Renovation", "Kitchen"]);
    const pill = card.locator('[data-part="area"]');
    await pill.click();
    await page.keyboard.type("Worktop");
    await expect(page.getByRole("option").first()).toHaveText(
      "Home › Renovation › Kitchen › Worktop",
    );
    await page.keyboard.press("Enter");
    await expect(pathOf(card)).toHaveText(["Home", "Renovation", "Kitchen", "Worktop"]);
    await card.locator('[data-part="window-close"]').click();
    await expect(card).toHaveCount(0);
    await expect(entry(page, "Worktop")).toHaveAccessibleName("Worktop, 3 tasks", {
      timeout: SLOW_MS,
    });

    // A check-off on the fourth level's screen, and its Undo.
    await goTo(page, tree.worktop);
    const measured = row(page, tree.measure.title);
    await measured.locator('[data-part="check"]').click();
    await expect(toast(page)).toHaveText("Checked off");
    await expect(measured).toHaveCount(0);
    await expect(entry(page, "Worktop")).toHaveAccessibleName("Worktop, 2 tasks");
    await toastAction(page).click();
    await expect(measured).toBeVisible();
    await expect(entry(page, "Worktop")).toHaveAccessibleName("Worktop, 3 tasks");
  });

  test("search, the Library and a page; a project's brief changed in its head; Activity, the Trash and the effort levels", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await open(page, world, "/today");

    // Search finds a task at the fourth level.
    await page.goto(`${world.origin}/s/${tree.id}/search?q=${encodeURIComponent("corner")}`);
    await expect(row(page, tree.measure.title)).toBeVisible({ timeout: SLOW_MS });
    // And a page by its title, with the project that holds it.
    await page.goto(`${world.origin}/s/${tree.id}/search?q=${encodeURIComponent(tree.page)}`);
    const found = page.locator('[data-part="found-pages"] [data-part="page-row"]');
    await expect(found.filter({ hasText: tree.page })).toContainText(tree.kitchen.title, {
      timeout: SLOW_MS,
    });

    // The Library of the third level, and its page.
    // Its texts held as a slow connection holds them: nothing drawn meanwhile moves when they
    // arrive, so a click on a page lands whenever it comes.
    const release = await hold(page, "page.read");
    await page.goto(`${world.origin}${at(tree, tree.kitchen)}/library`);
    await expect(crumbs(page)).toContainText(tree.kitchen.title, { timeout: SLOW_MS });
    const moved = await drawnNow(main(page));
    await release();
    await expect(page.locator('[data-part="details"]')).toBeVisible({ timeout: SLOW_MS });
    expect(await moved()).toEqual([]);
    await page.getByRole("link", { name: new RegExp(tree.page) }).click();
    await expect(page.getByRole("heading", { name: tree.page })).toBeVisible();
    await expect(page.locator('[data-part="page-brief"]')).toContainText(
      "What oak and stone each ask",
    );

    // The brief in the head, changed with its pen.
    await page.goto(`${world.origin}${at(tree, tree.worktop)}`);
    await expect(brief(page)).toHaveText(tree.worktop.brief, { timeout: SLOW_MS });
    await brief(page).getByRole("button", { name: "Edit the brief" }).click();
    const box = page.getByRole("textbox", { name: "Brief" });
    await box.fill("Oak, oiled, fitted by March");
    await box.press("Enter");
    await expect(toast(page)).toHaveText("Brief changed");
    await expect(brief(page)).toHaveText("Oak, oiled, fitted by March");
    await expect(page.locator('[data-part="not-saved"]')).toHaveCount(0);
    // The project's folder pill is there to set one, at every level, the top included.
    await expect(main(page).locator('[data-part="place"]')).toBeVisible();
    await page.goto(`${world.origin}${at(tree, tree.home)}`);
    await expect(main(page).locator('[data-part="place"]')).toBeVisible({
      timeout: SLOW_MS,
    });

    // Activity reads the space: no agent worked in it, and it says so.
    await menu(page).getByRole("link", { name: "Activity" }).click();
    await expect(main(page)).toContainText("Nothing yet.", { timeout: SLOW_MS });
    await expect(main(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
    // The Trash reads it too.
    await showMore(menu(page));
    await menu(page).getByRole("link", { name: "Trash" }).click();
    await expect(main(page)).toContainText("Tasks stay here until you restore them.", {
      timeout: SLOW_MS,
    });
    // Its effort levels are its own to change: one more is offered, with how many it has.
    await page.goto(`${world.origin}/s/${tree.id}/settings/levels`);
    await expect(page.locator('[data-part="level-add"]')).toBeEnabled({ timeout: SLOW_MS });
    await expect(page.locator('[data-part="level-count"]')).toContainText("5");
    await expect(page.locator('[data-part="levels-fixed"]')).toHaveCount(0);
  });

  test("a page corrected with the pen, its earlier version shown and restored, and the words keep across a reload", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await open(page, world, `/project/${tree.kitchen.id}/library`);
    await page.getByRole("link", { name: new RegExp(tree.page) }).click();
    const body = page.locator('[data-part="page-body"]');
    await expect(body).toContainText("Oak wants oil twice a year.", { timeout: SLOW_MS });
    await body.locator('[data-part="pen"]').click();
    const box = page.locator('[data-part="text-edit"]');
    await box.fill("Oak wants oil once a year.");
    await box.press("ControlOrMeta+Enter");
    await expect(body).toContainText("Oak wants oil once a year.", { timeout: SLOW_MS });

    await page.locator('[data-part="versions-toggle"]').click();
    await expect(page.locator('[data-part="version"]')).toHaveCount(2, { timeout: SLOW_MS });
    await page.locator('[data-part="version-show"]').first().click();
    await expect(page.locator('[data-part="page-version"]')).toContainText("twice a year");
    await page.locator('[data-part="restore-shown"]').click();
    await expect(body).toContainText("Oak wants oil twice a year.", { timeout: SLOW_MS });
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await page.reload();
    await expect(body).toContainText("Oak wants oil twice a year.", { timeout: SLOW_MS });
  });

  test("the side menu, the fourth level's screen and Today at 1,440 and 390 px: nothing sideways, no violation", async ({
    browser,
    tree: world,
  }) => {
    test.setTimeout(300_000);
    const tree = treeOf(world);
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          const name = (what: string) => `tree-${what}-${theme}-${String(width)}.png`;
          await signIn(page, world, at(tree, tree.worktop));
          await expect(brief(page)).toBeVisible({ timeout: SLOW_MS });
          await expect(status(page)).toBeVisible();
          await picture(page, name("worktop"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          await page.goto(`${world.origin}${at(tree, tree.home)}`);
          await expect(main(page).locator('[data-part="group-status"]').first()).toBeVisible();
          await picture(page, name("home"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          await page.goto(`${world.origin}/s/${tree.id}/today`);
          await expect(row(page, tree.measure.title)).toBeVisible();
          await picture(page, name("today"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          if (width === 1440) {
            await picture(menu(page), name("menu"));
          } else {
            await page.getByRole("button", { name: "Menu" }).click();
            const drawer = page.getByRole("dialog", { name: "Views and projects" });
            await expect(drawer.getByRole("link", { name: /^Home, / })).toBeVisible();
            await picture(page, name("menu"));
          }
        } finally {
          await context.close();
        }
      }
    });
  });

  test("New project in a project's screen at the third level opens the new one, in the side menu under its project", async ({
    browser,
    page,
    tree: world,
  }) => {
    test.setTimeout(300_000);
    const tree = treeOf(world);
    const newIn = (p: Page, project: TreeProject) =>
      main(p).getByRole("button", { name: `New project in ${project.title}` });
    const dialog = (p: Page) => p.getByRole("dialog", { name: "New project" });

    // The head with New project, and its dialog, at both widths in both themes.
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const p = await context.newPage();
          const name = (what: string) => `tree-${what}-${theme}-${String(width)}.png`;
          await signIn(p, world, at(tree, tree.kitchen));
          await expect(newIn(p, tree.kitchen)).toBeVisible({ timeout: SLOW_MS });
          expect(await sideways(p)).toBe(0);
          await picture(p, name("kitchen-head"));
          await newIn(p, tree.kitchen).click();
          await expect(dialog(p).getByRole("textbox", { name: "Name" })).toBeFocused();
          expect(await axeFound(p)).toEqual([]);
          await picture(p, name("new-project-in"));
          await p.keyboard.press("Escape");
          await expect(dialog(p)).toHaveCount(0);
        } finally {
          await context.close();
        }
      }
    });

    await open(page, world, `/project/${tree.kitchen.id}`);
    await newIn(page, tree.kitchen).click();
    await dialog(page).getByRole("textbox", { name: "Name" }).fill("Pantry");
    await dialog(page).getByRole("button", { name: "Add project" }).click();
    await expect(crumbs(page).getByRole("listitem")).toHaveText(
      ["Home", "Renovation", "Kitchen", "Pantry"],
      { timeout: SLOW_MS },
    );
    await expect(toast(page)).toContainText("Project Pantry added");
    // Empty, it says so.
    const none = main(page).getByText("No open tasks", { exact: true });
    await expect(none).toBeVisible();
    // An agent adds the first task while the folder chooser is open: it stays, with what was typed.
    // The pill opens the chooser once the project's folder is read: it has none.
    const place = main(page).locator('[data-part="place"]');
    await expect(place).toHaveAttribute("data-state", "none");
    await place.click();
    const chooser = page.getByRole("dialog", { name: "Folder for Pantry" });
    const typed = chooser.getByRole("combobox", { name: "Folder" });
    await typed.fill("~/pantry-notes");
    const pantry = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    await world.op(tree.id, "task.add", { tasks: [{ title: "Label the jars", under: pantry }] });
    await expect(row(page, "Label the jars")).toBeVisible({ timeout: SLOW_MS });
    await expect(none).toHaveCount(0);
    await expect(chooser).toBeVisible();
    await expect(typed).toHaveValue("~/pantry-notes");
    await chooser.getByRole("button", { name: "Cancel" }).click();
    await menu(page).getByRole("button", { name: "Unfold Kitchen" }).click();
    await expect(
      menu(page)
        .locator(`li[data-node="${tree.kitchen.id}"]`)
        .getByRole("link", { name: "Pantry" }),
    ).toBeVisible();
  });
  test("a task broken into steps in its window; checking it off asks, all of it is done in one step and one Undo brings it back", async ({
    browser,
    page,
    tree: world,
  }) => {
    test.setTimeout(300_000);
    const tree = treeOf(world);
    await open(page, world, `/task/${tree.rivers.ref}`);
    const card = taskWindow(page, tree.rivers.ref);
    const steps = card.locator('[data-part="steps"]');
    // One click opens the field; each Enter adds a step and keeps it open for the next.
    await steps.locator('[data-part="step-add"]').click();
    const box = steps.getByRole("textbox", { name: `New subtask of ${tree.rivers.title}` });
    for (const title of ["Find three sources", "Write the outline"]) {
      await box.fill(title);
      await box.press("Enter");
      await expect(steps.getByRole("checkbox", { name: title })).toBeVisible({ timeout: SLOW_MS });
    }
    await box.press("Escape");
    await card.locator('[data-part="window-close"]').click();
    await expect(card).toHaveCount(0);
    // In the project's list each step sits one level in, under its task.
    await expect(main(page).locator('li[data-task][data-depth="1"]')).toHaveCount(2);
    await expect(entry(page, "Essays")).toHaveAccessibleName("Essays, 3 tasks");

    // The card's steps and the dialog, at both widths in both themes.
    const dialog = (p: Page) => p.getByRole("alertdialog", { name: /^Finish / });
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const p = await context.newPage();
          const name = (what: string) => `tree-${what}-${theme}-${String(width)}.png`;
          await signIn(p, world, `/s/${tree.id}/task/${tree.rivers.ref}`);
          const own = taskWindow(p, tree.rivers.ref);
          await expect(own.locator('[data-part="steps"]').getByRole("checkbox")).toHaveCount(2, {
            timeout: SLOW_MS,
          });
          await picture(p, name("steps"), { fullPage: true });
          await own.locator('[data-part="check"]').first().click();
          await expect(dialog(p)).toBeVisible();
          expect(await sideways(p)).toBe(0);
          expect(await axeFound(p)).toEqual([]);
          // Its three buttons stand in one row where they fit.
          if (width === 1440) {
            const tops = await dialog(p)
              .getByRole("button")
              .evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().top));
            expect(new Set(tops).size).toBe(1);
          }
          await picture(p, name("finish-dialog"));
          await p.keyboard.press("Escape");
          await expect(dialog(p)).toHaveCount(0);
        } finally {
          await context.close();
        }
      }
    });

    // Checking the task off in its window, opened again from its row, asks, naming its open
    // steps; Enter takes all of it.
    await openRow(page, tree.rivers.ref);
    await card.locator('[data-part="check"]').first().click();
    await expect(dialog(page)).toContainText("2 subtasks are still open:");
    await expect(dialog(page)).toContainText("Find three sources");
    await expect(dialog(page)).toContainText("Write the outline");
    await page.keyboard.press("Enter");
    await expect(toast(page)).toHaveText("Checked off");
    await expect(entry(page, "Essays")).toHaveAccessibleName(/^Essays, no tasks|^Essays$/u, {
      timeout: SLOW_MS,
    });
    await toastAction(page).click();
    await expect(entry(page, "Essays")).toHaveAccessibleName("Essays, 3 tasks", {
      timeout: SLOW_MS,
    });
    // Neither a task with steps nor a step is offered Repeat….
    await expect(card.getByRole("button", { name: "Repeat…" })).toHaveCount(0);
    const refOf = async (title: string) =>
      String(
        await main(page)
          .locator("li[data-task]")
          .filter({ hasText: title })
          .last()
          .getAttribute("data-task"),
      );
    const sources = await refOf("Find three sources");
    await page.goto(`${world.origin}/s/${tree.id}/task/${sources}`);
    const middle = taskWindow(page, sources);
    await expect(middle.locator('[data-part="steps"]')).toBeVisible({ timeout: SLOW_MS });
    await expect(middle.getByRole("button", { name: "Repeat…" })).toHaveCount(0);

    // A step of a step, then the middle one finished alone and the other step done.
    await middle.locator('[data-part="step-add"]').click();
    const deeper = middle.getByRole("textbox", { name: "New subtask of Find three sources" });
    await deeper.fill("Ask the library");
    await deeper.press("Enter");
    await expect(middle.getByRole("checkbox", { name: "Ask the library" })).toBeVisible({
      timeout: SLOW_MS,
    });
    await deeper.press("Escape");
    await middle.locator('[data-part="check"]').first().click();
    await expect(dialog(page)).toContainText("Ask the library");
    await dialog(page).getByRole("button", { name: "This task only" }).click();
    await expect(toast(page)).toHaveText("Checked off");
    await middle.locator('[data-part="window-close"]').click();
    await expect(middle).toHaveCount(0);
    // The step finished in the window leaves the list: the focus coming back does not hold it
    // there to leave under the next click.
    await expect(
      main(page).locator("li[data-task]").filter({ hasText: "Find three sources" }),
    ).toHaveCount(0, { timeout: SLOW_MS });
    // The rows under it slide into its place: the press waits until they stand.
    await atRest(page);
    const outline = main(page).locator("li[data-task]").filter({ hasText: "Write the outline" });
    // The row leaves the list before its write is answered, and the reload below must find the
    // step finished.
    await Promise.all([
      page.waitForResponse("**/api/v1/op/task.finish", { timeout: SLOW_MS }),
      outline.locator('[data-part="check"]').first().click(),
    ]);
    await expect(outline).toHaveCount(0, { timeout: SLOW_MS });

    // After a reload the page holds no open step under the task: the service names the one
    // under the finished step, and the dialog asks.
    await page.goto(`${world.origin}/s/${tree.id}/task/${tree.rivers.ref}`);
    const top = taskWindow(page, tree.rivers.ref);
    await top.locator('[data-part="check"]').first().click();
    await expect(dialog(page)).toContainText("1 subtask is still open:", { timeout: SLOW_MS });
    await expect(dialog(page)).toContainText("Ask the library");
    await dialog(page).getByRole("button", { name: "This task and all its subtasks" }).click();
    await expect(toast(page)).toHaveText("Checked off");
    await top.locator('[data-part="window-close"]').click();
    await expect(top).toHaveCount(0);

    // Completed reads the finished steps as any finished task.
    await showMore(menu(page));
    await menu(page).getByRole("link", { name: "Completed" }).click();
    await expect(
      main(page).locator("li[data-task]").filter({ hasText: "Ask the library" }),
    ).toBeVisible({
      timeout: SLOW_MS,
    });
  });
});

test.describe("[S3.files.settings] Settings refreshes a tree space's readable files", () => {
  test("the row says where the files are; Refresh says it runs, then what it did, and a lost answer that it could not be confirmed, at 1,440 and 390 px", async ({
    browser,
    tree: world,
  }) => {
    test.setTimeout(300_000);
    const tree = treeOf(world);
    const files = (p: Page) => p.locator('[data-part="readable-files"]');
    const button = (p: Page) => files(p).getByRole("button");
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          const name = (what: string) => `files-${what}-${theme}-${String(width)}.png`;
          await signIn(page, world, `/s/${tree.id}/settings/files`);
          await expect(page.getByRole("heading", { name: "Readable files" })).toBeVisible({
            timeout: SLOW_MS,
          });
          await expect(files(page)).toContainText("view");
          await expect(button(page)).toHaveText("Refresh the readable files");
          await files(page).scrollIntoViewIfNeeded();
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ['[data-part="readable-files"]'])).toEqual([]);
          await picture(files(page), name("idle"));

          // While the service works on it, the button says so.
          let release!: () => void;
          const gate = new Promise<void>((resolve) => {
            release = resolve;
          });
          const held: Promise<void>[] = [];
          await page.route("**/api/v1/space/refresh", (route) => {
            held.push(gate.then(() => route.continue()));
          });
          await button(page).click();
          await expect(button(page)).toHaveText("Refreshing…");
          await picture(files(page), name("running"));
          release();
          await Promise.all(held);
          await page.unroute("**/api/v1/space/refresh");
          await expect(files(page).getByRole("status")).toHaveText(
            /^(Everything was already up to date\.|.* renamed, .* written\.)$/u,
            { timeout: SLOW_MS },
          );
          await expect(button(page)).toHaveText("Refresh the readable files");
          await expect(files(page)).toContainText("Last checked");
          await picture(files(page), name("done"));

          // A refresh whose answer is lost says so, and how to see where it stands.
          await page.route("**/api/v1/space/refresh", (route) =>
            route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({ error: { code: "service_unavailable" } }),
            }),
          );
          await button(page).click();
          await expect(files(page).getByRole("status")).toContainText("could not be confirmed");
          await picture(files(page), name("failed"));
          await page.unroute("**/api/v1/space/refresh");
        } finally {
          await context.close();
        }
      }
    });
  });
});

test.describe("[S2.tree.e2e.move-lands] a task moved into a project shows at once where the move puts it, so the rows there stay under a press when the move lands", () => {
  test("a press on a row's check circle, held while the move of another task into its project lands, checks that row's task off", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const [first, second, moved, later] = [
      "Outline the essay on bridges",
      "Find a title for the bridges essay",
      "Collect the bridge photographs",
      "Ask the editor about the deadline",
    ];
    // The feed's messages wait while `held` is set, and then come in their order.
    let held: string[] | undefined;
    let toPage: (message: string) => void = () => undefined;
    await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
      const server = ws.connectToServer();
      toPage = (message) => {
        ws.send(message);
      };
      server.onMessage((message) => {
        if (held === undefined) ws.send(message);
        else held.push(String(message));
      });
    });
    const still = (p: Page) =>
      p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => a))));
    const capture = async (p: Page, title: string, where: string) => {
      const field = await quickAdd(p);
      await field.fill(title);
      await field.press("Enter");
      await expect(toast(p)).toHaveText(`Added to ${where}`);
    };
    await open(page, world, at(tree, tree.essays).slice(`/s/${tree.id}`.length));
    await capture(page, first, "Essays");
    await capture(page, second, "Essays");
    // The first task of Writing itself: its place there sorts before every task in Essays.
    await goTo(page, tree.writing);
    await capture(page, moved, "Writing");
    const ref = await row(page, moved).getAttribute("data-task");
    if (ref === null) throw new Error("the captured task's row names no task");

    // The service makes the move into Essays and answers; its change in the feed is still on its
    // way while the person goes there.
    const card = await openRow(page, ref);
    held = [];
    const answered = page.waitForResponse("**/api/v1/op/task.update");
    await card.locator('[data-part="area"]').click();
    await page.keyboard.type("Essays");
    await expect(page.getByRole("option").first()).toHaveText("Writing › Essays");
    await page.keyboard.press("Enter");
    expect((await answered).status()).toBe(200);
    await card.locator('[data-part="window-close"]').click();
    await expect(card).toHaveCount(0);
    await goTo(page, tree.essays);
    const titles = main(page).locator('li[data-task] [data-part="title"]');
    const bridges = titles.filter({ hasText: /bridge|editor/ });
    // At once where the service puts it: after every task already there.
    await expect(bridges).toHaveText([first, second, moved]);
    await still(page);
    await picture(page, "tree-move-lands-1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await still(page);
    await picture(page, "tree-move-lands-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    // The press goes down on the first row's check circle, the move lands, and the press comes up.
    await row(page, first).locator('[data-part="check"]').hover();
    const counted = await status(page).textContent();
    await page.mouse.down();
    // A task added after the move answered: the feed brings it after the move's own change.
    await world.op(tree.id, "task.add", { tasks: [{ title: later, under: tree.essays.id }] });
    const waiting = held;
    held = undefined;
    for (const message of waiting) toPage(message);
    // The project counts it at once; the list holds still under the press until it has acted.
    await expect(status(page)).not.toHaveText(counted ?? "");
    await expect(row(page, later)).toHaveCount(0);
    await page.mouse.up();

    await expect(toast(page)).toHaveText("Checked off");
    await expect(bridges).toHaveText([second, moved, later]);
  });
});

test.describe("[S2.tree.e2e.routines-under] a routine names its project on the Routines page, and a project's screen shows the routines of the projects in it", () => {
  test("two routines of one title tell apart by their projects, and Writing shows Essays' routine after its own, named", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const title = "Sharpen the pencils";
    for (const project of [tree.writing, tree.essays]) {
      await world.op(
        tree.id,
        "routine.manage",
        { action: "make", title, rule: "FREQ=WEEKLY;BYDAY=SA", tz, under: project.id },
        "user",
      );
    }
    const routines = (p: Page) =>
      main(p).locator('[data-part="routine"]').filter({ hasText: title });
    const places = (p: Page) => routines(p).locator('[data-part="routine-place"]');

    await open(page, world, "/routines");
    await expect(routines(page)).toHaveCount(2, { timeout: SLOW_MS });
    await expect(places(page)).toHaveText([tree.writing.title, tree.essays.title]);
    await picture(page, "routines-places-1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(places(page)).toHaveText([tree.writing.title, tree.essays.title]);
    await picture(page, "routines-places-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    // Writing's screen: its own routine, then the one filed in Essays, which names it.
    await goTo(page, tree.writing);
    const section = main(page).locator('[data-part="project-routines"]');
    await expect(section.locator('[data-part="routine"]').filter({ hasText: title })).toHaveCount(
      2,
    );
    await expect(section.locator('[data-part="routine-place"]')).toHaveText([tree.essays.title]);
    // Its routines stand in the tasks' column, as on Today: a routine's box where a task's check is.
    const left = async (part: Locator) => (await part.boundingBox())?.x ?? Number.NaN;
    const box = await left(section.locator('[data-part="routine-check"]').first());
    const check = await left(main(page).locator('li [data-part="check"]').first());
    expect(Math.abs(box - check)).toBeLessThanOrEqual(4);
    await section.scrollIntoViewIfNeeded();
    await picture(page, "project-routines-under-1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await section.scrollIntoViewIfNeeded();
    await picture(page, "project-routines-under-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });
    // Essays' own screen names nothing: its routine is its own.
    await goTo(page, tree.essays);
    await expect(section.locator('[data-part="routine"]').filter({ hasText: title })).toHaveCount(
      1,
    );
    await expect(section.locator('[data-part="routine-place"]')).toHaveCount(0);
  });
});

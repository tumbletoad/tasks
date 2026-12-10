// An archived area or project on the page, in Chromium and Firefox against the real service: it
// leaves the sidebar's areas for Archived the moment it is archived and after a reload, keeps its
// open tasks in sight, takes no new work, says so on its own page, and Unarchive there brings it
// back with an Undo. Pictures of the sidebar before and after, and of Archived open, at 1,440 and
// 390 px in both themes. The file's other tests share Mira, so the groups here are this test's.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { quickAdd, axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const areasList = (page: Page) => sidebar(page).locator('[data-group="projects"]');
const shelf = (scope: Page | Locator) => scope.getByRole("button", { name: "Archived" });
const linkTo = (scope: Locator, name: string) =>
  scope.getByRole("link", { name: new RegExp(`^${name}, `) });
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const thing = (page: Page) => page.locator('[data-part="toast-thing"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const capture = (page: Page) => page.locator("#top-capture");

/** Colours and the drawer move in transitions: a picture and axe take them once they are there. */
const settled = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );

/**
 * Each theme of this browser at both widths, axe clean in the menu, no sideways scroll. `menu`: at
 * 390 px the drawer opens, with Archived opened in it for `shelf`; `page`: the page itself.
 */
async function shots(
  page: Page,
  world: World,
  name: string,
  menu: "drawer" | "shelf" | "page" = "drawer",
): Promise<void> {
  await eachTheme(world, async (theme) => {
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme, { timeout: SLOW_MS });
    await settled(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await picture(page, `archived-${name}-${theme}-1440.png`);
    const part = menu === "page" ? "main" : "nav";
    expect(await axeFound(page, [part]), `axe in ${theme}`).toEqual([]);
    await page.setViewportSize({ width: 390, height: 900 });
    const scroll = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(scroll, "sideways scroll at 390 px").toBe(0);
    if (menu === "page") {
      await settled(page);
      await picture(page, `archived-${name}-${theme}-390.png`);
      expect(await axeFound(page, [part]), `axe in ${theme}`).toEqual([]);
      return;
    }
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Views and projects" });
    // Archived is the page's: opened in the side menu, it is open in the drawer, every time.
    if (menu === "shelf") await expect(shelf(drawer)).toHaveAttribute("aria-expanded", "true");
    await settled(page);
    await picture(page, `archived-${name}-${theme}-390.png`);
    expect(await axeFound(page, ['[role="dialog"]']), `axe in ${theme}`).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function archive(world: World, path: string): Promise<void> {
  const { as_of: base } = (await world.op(world.mira.id, "group.manage", { action: "list" })) as {
    as_of: string;
  };
  await world.op(world.mira.id, "group.manage", { action: "archive", path, base });
}

test.describe("[A5.archived.e2e.sidebar] an archived area or project is out of the way on the page, findable, and comes back", () => {
  const flow = async (page: Page, world: World): Promise<void> => {
    const tag = test.info().project.name;
    const attic = `Attic ${tag}`;
    const garage = `Garage ${tag}`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: `${attic}/Boxes` });
    await world.op(world.mira.id, "group.manage", { action: "create", path: `${garage}/Bikes` });
    const sort = `Sort the boxes (${tag})`;
    await world.op(world.mira.id, "task.add", {
      tasks: [
        { title: sort, under: attic },
        { title: `Label the boxes (${tag})`, under: `${attic}/Boxes` },
        { title: `Oil the chain (${tag})`, under: `${garage}/Bikes` },
      ],
    });
    await signIn(page, world, `/s/${world.mira.id}/today`);
    await showsSpace(page, world.mira.name);
    const areas = areasList(page);
    await expect(linkTo(areas, attic)).toBeVisible({ timeout: SLOW_MS });
    await expect(linkTo(areas, "Bikes")).toBeVisible();
    await shots(page, world, "before");

    // Archived while the page is open: both leave the areas at once, a live area stays.
    await archive(world, attic);
    await archive(world, `${garage}/Bikes`);
    await expect(linkTo(areas, attic)).toHaveCount(0);
    await expect(linkTo(areas, "Bikes")).toHaveCount(0);
    await expect(
      sidebar(page).getByRole("button", { name: `New project in ${attic}` }),
    ).toHaveCount(0);
    await expect(linkTo(areas, garage)).toBeVisible();
    await expect(shelf(sidebar(page))).toHaveAttribute("aria-expanded", "false");
    await shots(page, world, "after");

    // After a reload too, and Archived opens on them with their open tasks counted.
    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(linkTo(areas, garage)).toBeVisible({ timeout: SLOW_MS });
    await expect(linkTo(areas, attic)).toHaveCount(0);
    await shelf(sidebar(page)).click();
    await expect(shelf(sidebar(page))).toHaveAttribute("aria-expanded", "true");
    const archived = sidebar(page).locator(
      `#${(await shelf(sidebar(page)).getAttribute("aria-controls")) ?? ""}`,
    );
    await expect(archived.getByRole("link", { name: `${attic}, 2 tasks` })).toBeVisible();
    await expect(archived.getByRole("link", { name: "Boxes, 1 task" })).toBeVisible();
    await expect(archived.getByRole("link", { name: `${garage} › Bikes, 1 task` })).toBeVisible();
    await shots(page, world, "shelf", "shelf");

    // Its open tasks are still in Open.
    await sidebar(page)
      .getByRole("link", { name: /^Open, / })
      .click();
    await expect(page.locator("main").getByText(sort)).toBeVisible();

    // Its page says so and takes no new work: the top field adds to no area there, and New project
    // does not offer it.
    await archived.getByRole("link", { name: `${attic}, 2 tasks` }).click();
    const line = page.locator('[data-part="archived-line"]');
    await expect(line).toContainText("Archived. Its open tasks stay in your views.");
    const field = await quickAdd(page);
    await field.fill(`Fold the blankets #garage-${tag}`);
    await expect(capture(page).getByRole("listitem")).toHaveText([garage]);
    await field.fill(`Fold the blankets #attic-${tag}`);
    await expect(capture(page).getByRole("listitem")).toHaveText([`${attic} is archived`]);
    // Its words go to the new task's window, which files the task in the Inbox, as the field would.
    await field.fill(`Fold the blankets (${tag})`);
    await field.press("ControlOrMeta+Enter");
    const made = page.locator('[data-part="window-dialog"][data-ref="new"]');
    await expect(made.locator('[data-part="window-path"]')).toHaveText("Inbox");
    await made.locator('[data-part="new-title"]').press("Enter");
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    const madeRef = new URL(page.url()).searchParams.get("task") ?? "";
    const added = (await world.op(world.mira.id, "task.get", { task: madeRef })) as {
      task: { inbox: boolean };
    };
    expect(added.task.inbox).toBe(true);
    await page.keyboard.press("Escape");
    await expect(made).toHaveCount(0);

    // The task's window says its area is archived.
    const row = page.locator("main li[data-task]").filter({ hasText: sort });
    await row.locator('[data-part="title"]').click();
    const window = page.locator('[data-part="window-dialog"]');
    await expect(window.locator('[data-part="window-path"]')).toHaveText(
      new RegExp(`${attic}archived`, "u"),
    );
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await shots(page, world, "page", "page");

    // Unarchive brings it back into the areas, in its place; Undo puts it away again.
    await line.getByRole("button", { name: "Unarchive" }).click();
    await expect(toast(page)).toHaveText("Back in the sidebar");
    await expect(thing(page)).toHaveText(attic);
    await expect(linkTo(areas, attic)).toBeVisible();
    await expect(line).toHaveCount(0);
    await toastAction(page).click();
    await expect(linkTo(areas, attic)).toHaveCount(0);
    await expect(line).toBeVisible();

    // An old link to the archived project's page shows it, archived, and Archived folded shows the
    // way to it.
    const bikes = await projectAt(world, `${garage}/Bikes`);
    await signIn(page, world, `/s/${world.mira.id}/project/${bikes}`);
    await showsSpace(page, world.mira.name);
    await expect(line).toContainText("Archived.");
    await expect(shelf(sidebar(page))).toHaveAttribute("data-within", "true");
  };

  test("archived while the page is open and after a reload: Archived holds it with its count, its page says so and takes no new work, Unarchive brings it back and Undo puts it away again", async ({
    page,
    world,
  }) => {
    await flow(page, world);
  });

  /** A project at the top, and one brought back inside an archived one. */
  const inside = async (page: Page, world: World): Promise<void> => {
    const tag = test.info().project.name;
    const kiln = `Kiln ${tag}`;
    const fire = `Fire the pots (${tag})`;
    await world.op(world.mira.id, "task.add", { tasks: [{ title: fire, under: kiln }] });
    const kilnId = await projectAt(world, kiln);
    expect(kilnId).not.toBe("");
    const loft = `Loft ${tag}`;
    const trays = `Trays ${tag}`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: `${loft}/${trays}` });
    await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Stack the trays (${tag})`, under: `${loft}/${trays}` }],
    });
    await signIn(page, world, `/s/${world.mira.id}/today`);
    await showsSpace(page, world.mira.name);
    const areas = areasList(page);
    await expect(linkTo(areas, kiln)).toBeVisible({ timeout: SLOW_MS });
    await shots(page, world, "loose");

    // Archived, it leaves the areas for Archived, and its page and its task's card say so.
    await archive(world, kilnId);
    await expect(linkTo(areas, kiln)).toHaveCount(0);
    await shelf(sidebar(page)).click();
    const archived = sidebar(page).locator(
      `#${(await shelf(sidebar(page)).getAttribute("aria-controls")) ?? ""}`,
    );
    await archived.getByRole("link", { name: `${kiln}, 1 task` }).click();
    const line = page.locator('[data-part="archived-line"]');
    await expect(line).toContainText("Archived. Its open tasks stay in your views.");
    const row = page.locator("main li[data-task]").filter({ hasText: fire });
    await row.locator('[data-part="title"]').click();
    const window = page.locator('[data-part="window-dialog"]');
    await expect(window.locator('[data-part="window-path"]')).toHaveText(
      new RegExp(`${kiln}archived`, "u"),
    );
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await line.getByRole("button", { name: "Unarchive" }).click();
    await expect(toast(page)).toHaveText("Back in the sidebar");
    await expect(thing(page)).toHaveText(kiln);
    await expect(linkTo(areas, kiln)).toBeVisible();
    await expect(line).toHaveCount(0);

    // A project brought back while the one above it stays archived stays under Archived, and says
    // so.
    const above = "the project it is in";
    await archive(world, `${loft}/${trays}`);
    await archive(world, loft);
    await archived.getByRole("link", { name: `${trays}, 1 task` }).click();
    await expect(line).toContainText("Archived. Its open tasks stay in your views.");
    await line.getByRole("button", { name: "Unarchive", exact: true }).click();
    await expect(toast(page)).toHaveText(
      `Unarchived. It stays under Archived with the project it is in, ${loft}.`,
    );
    await expect(thing(page)).toHaveText(trays);
    await expect(toastAction(page)).toHaveText("Undo");
    await expect(line).toContainText(`Archived with ${above}, ${loft}.`);
    await expect(linkTo(areas, trays)).toHaveCount(0);
    await shots(page, world, "in-area", "page");
    // It is still to be found under Archived, in the narrow drawer too.
    await expect(archived.getByRole("link", { name: `${trays}, 1 task` })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 900 });
    await page.getByRole("button", { name: "Menu" }).click();
    const narrow = page.getByRole("dialog", { name: "Views and projects" });
    await expect(narrow.getByRole("link", { name: `${trays}, 1 task` })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(narrow).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await line.getByRole("button", { name: `Unarchive ${loft}` }).click();
    await expect(toast(page)).toHaveText("Back in the sidebar");
    await expect(thing(page)).toHaveText(loft);
    await expect(linkTo(areas, trays)).toBeVisible();
    await expect(line).toHaveCount(0);

    // At 390 px, Archived open or folded is the page's: closing the drawer keeps it.
    await archive(world, kilnId);
    await page.setViewportSize({ width: 390, height: 900 });
    const menu = page.getByRole("button", { name: "Menu" });
    const drawer = page.getByRole("dialog", { name: "Views and projects" });
    for (const open of ["false", "true"]) {
      await menu.click();
      await shelf(drawer).click();
      await expect(shelf(drawer)).toHaveAttribute("aria-expanded", open);
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await menu.click();
      await expect(shelf(drawer)).toHaveAttribute("aria-expanded", open);
      await page.keyboard.press("Escape");
    }
  };

  test("a project at the top is listed, archived and brought back like any other; a project brought back inside an archived one says it stays there, is found under Archived in the narrow drawer and offers that one's Unarchive; at 390 px the drawer keeps Archived open or folded", async ({
    page,
    world,
  }) => {
    await inside(page, world);
  });
});

test.describe("[A5.archived.e2e.address] a project's screen keeps its one address wherever the project moves", () => {
  test("a project moved into an area: its screen keeps its address and its open task without a step for Back, its crumbs follow it, and the top field files where the project is now", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const hut = `Hut ${tag}`;
    const yard = `Yard ${tag}`;
    const paint = `Paint the hut (${tag})`;
    await world.op(world.mira.id, "task.add", { tasks: [{ title: paint, under: hut }] });
    await world.op(world.mira.id, "group.manage", { action: "create", path: yard });
    const hutId = await projectAt(world, hut);
    const address = `/s/${world.mira.id}/project/${hutId}`;
    const listedTask = page.locator("main li[data-task]").filter({ hasText: paint });
    const chips = capture(page).getByRole("listitem");
    const steps = () => page.evaluate(() => history.length);
    const at = (path: string) => expect(page).toHaveURL((url) => url.pathname === path);
    const move = async () => {
      const { as_of: base } = (await world.op(world.mira.id, "group.manage", {
        action: "list",
      })) as { as_of: string };
      await world.op(world.mira.id, "group.manage", {
        action: "move",
        path: hutId,
        to: yard,
        base,
      });
    };

    // Made without an area, it is a project at the top, and a capture goes to it.
    await signIn(page, world, address);
    await showsSpace(page, world.mira.name);
    await at(address);
    await expect(listedTask).toBeVisible({ timeout: SLOW_MS });
    const field = await quickAdd(page);
    await field.fill(`Sweep the hut (${tag})`);
    await expect(chips).toHaveText([hut]);
    await shots(page, world, "loose-capture", "page");
    await field.fill("");

    // Moved into an area while the screen is open: the address stays, the crumbs follow it.
    const before = await steps();
    await move();
    await expect(page.locator('[data-part="crumbs"]')).toHaveText(new RegExp(`${yard}.*${hut}`));
    await at(address);
    expect(await steps()).toBe(before);
    await expect(listedTask).toBeVisible();

    // After a reload too, and a capture goes into it where it is now.
    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(listedTask).toBeVisible({ timeout: SLOW_MS });
    const door = `Fix the door (${tag})`;
    await quickAdd(page);
    await field.fill(door);
    await expect(chips).toHaveText([hut]);
    await field.press("Enter");
    await expect(toast(page)).toHaveText(`Added to ${hut}`);
    expect(await taskOf(world, door)).toMatchObject({ under: `${yard}/${hut}` });
    await expect(page.locator("main li[data-task]").filter({ hasText: door })).toBeVisible();
  });
});

/** The task titled `title`, as task.get gives it. */
async function taskOf(world: World, title: string): Promise<{ inbox: boolean; under?: string }> {
  const found = (await world.op(world.mira.id, "task.search", {
    q: title.split(" ")[0] ?? "",
    scope: "all",
  })) as { rows: { ref: string; title: string }[] };
  const ref = found.rows.find((r) => r.title === title)?.ref ?? "";
  const { task } = (await world.op(world.mira.id, "task.get", { task: ref })) as {
    task: { inbox: boolean; under?: string };
  };
  return task;
}

/** A tree space's project by its path, with archived ones. */
async function projectAt(world: World, path: string): Promise<string> {
  const { projects } = (await world.op(world.mira.id, "group.manage", {
    action: "list",
    archived: true,
  })) as { projects: { id: string; path: string }[] };
  const found = projects.find((p) => p.path === path);
  if (found === undefined) throw new Error(`no project ${path}`);
  return found.id;
}

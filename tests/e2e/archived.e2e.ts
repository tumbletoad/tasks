// An archived area or project on the page, in Chromium and Firefox against the real service: it
// leaves the sidebar's areas for Archived the moment it is archived and after a reload, keeps its
// open tasks in sight, takes no new work, says so on its own page, and Unarchive there brings it
// back with an Undo. Pictures of the sidebar before and after, and of Archived open, at 1,440 and
// 390 px in both themes. The file's other tests share Mira, so the groups here are this test's.
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const areasList = (page: Page) => sidebar(page).locator('[data-group="projects"]');
const shelf = (scope: Page | Locator) => scope.getByRole("button", { name: "Archived" });
const linkTo = (scope: Locator, name: string) =>
  scope.getByRole("link", { name: new RegExp(`^${name}, `) });
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const adding = (page: Page) => page.getByRole("textbox", { name: "New task" });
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
  /**
   * The flow on a space of either storage. `old`: on today's storage, where the task's card says
   * Area and today's New project dialog is asked too.
   */
  const flow = async (page: Page, world: World, old: boolean): Promise<void> => {
    const tag = test.info().project.name;
    const attic = `Attic ${tag}`;
    const garage = `Garage ${tag}`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: `${attic}/Boxes` });
    await world.op(world.mira.id, "group.manage", { action: "create", path: `${garage}/Bikes` });
    const sort = `Sort the boxes (${tag})`;
    await world.op(world.mira.id, "task.add", {
      tasks: [
        { title: sort, area: attic },
        { title: `Label the boxes (${tag})`, area: attic, project: "Boxes" },
        { title: `Oil the chain (${tag})`, area: garage, project: "Bikes" },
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
    await adding(page).fill(`Fold the blankets #garage-${tag}`);
    await expect(capture(page).getByRole("listitem")).toHaveText([garage]);
    await adding(page).fill(`Fold the blankets #attic-${tag}`);
    await expect(capture(page).getByRole("listitem")).toHaveText([`${attic} is archived`]);
    await adding(page).fill("");
    if (old) {
      // Today's New project dialog does not offer it.
      await sidebar(page).getByRole("button", { name: "New project", exact: true }).click();
      const areaChoice = page.getByRole("dialog").getByLabel("Area", { exact: true });
      expect(await areaChoice.inputValue()).not.toBe(await areaIdOf(world, attic));
      expect(await areaChoice.locator("option").allTextContents()).not.toContain(attic);
      await page.keyboard.press("Escape");
    }

    // The task's card says its area is archived.
    const row = page.locator("main li[data-task]").filter({ hasText: sort });
    await row.locator('[data-part="title"]').click();
    await expect(row.locator('[data-part="area"]')).toHaveAccessibleName(
      `${old ? "Area" : "Project"}, ${attic}, archived`,
    );
    await shots(page, world, "page", "page");

    // Unarchive brings it back into the areas, in its place; Undo puts it away again.
    await line.getByRole("button", { name: "Unarchive" }).click();
    await expect(toast(page)).toHaveText(`${attic} is back in the sidebar`);
    await expect(linkTo(areas, attic)).toBeVisible();
    await expect(line).toHaveCount(0);
    await toastAction(page).click();
    await expect(linkTo(areas, attic)).toHaveCount(0);
    await expect(line).toBeVisible();

    // An old link to the archived project's page shows it, archived, and Archived folded shows the
    // way to it.
    const bikes = old
      ? await projectIdOf(world, garage, "Bikes")
      : await projectAt(world, `${garage}/Bikes`);
    await signIn(page, world, `/s/${world.mira.id}/project/${bikes}`);
    await showsSpace(page, world.mira.name);
    await expect(line).toContainText("Archived.");
    await expect(shelf(sidebar(page))).toHaveAttribute("data-within", "true");
  };

  test("archived while the page is open and after a reload: Archived holds it with its count, its page says so and takes no new work, Unarchive brings it back and Undo puts it away again", async ({
    page,
    world,
  }) => {
    await flow(page, world, false);
  });

  // Today's storage by name, with today's New project dialog: it goes with it.
  test("the same on today's storage, where New project does not offer the archived area", async ({
    page,
    today,
  }) => {
    await flow(page, today, true);
  });

  /**
   * A project at the top, and one brought back inside an archived one, on a space of either
   * storage. `old`: on today's storage, where the one above is an area and the words say so.
   */
  const inside = async (page: Page, world: World, old: boolean): Promise<void> => {
    const tag = test.info().project.name;
    const kiln = `Kiln ${tag}`;
    const fire = `Fire the pots (${tag})`;
    await world.op(world.mira.id, "task.add", { tasks: [{ title: fire, project: kiln }] });
    const kilnId = old
      ? ((await listed(world)).projects.find((p) => p.name === kiln)?.id ?? "")
      : await projectAt(world, kiln);
    expect(kilnId).not.toBe("");
    const loft = `Loft ${tag}`;
    const trays = `Trays ${tag}`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: `${loft}/${trays}` });
    await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Stack the trays (${tag})`, area: loft, project: trays }],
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
    await expect(row.locator('[data-part="area"]')).toHaveAccessibleName(
      `${old ? "Area" : "Project"}, ${kiln}, archived`,
    );
    await line.getByRole("button", { name: "Unarchive" }).click();
    await expect(toast(page)).toHaveText(`${kiln} is back in the sidebar`);
    await expect(linkTo(areas, kiln)).toBeVisible();
    await expect(line).toHaveCount(0);

    // A project brought back while the one above it stays archived stays under Archived, and says
    // so.
    const above = old ? "its area" : "the project it is in";
    await archive(world, `${loft}/${trays}`);
    await archive(world, loft);
    await archived.getByRole("link", { name: `${trays}, 1 task` }).click();
    await expect(line).toContainText("Archived. Its open tasks stay in your views.");
    await line.getByRole("button", { name: "Unarchive", exact: true }).click();
    await expect(toast(page)).toHaveText(
      `${trays} is unarchived. It stays under Archived with ${above}, ${loft}.`,
    );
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
    await expect(toast(page)).toHaveText(`${loft} is back in the sidebar`);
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
    await inside(page, world, false);
  });

  // Today's storage by name, where the one above is an area: it goes with it.
  test("the same on today's storage, for a project without an area and one inside an archived area", async ({
    page,
    today,
  }) => {
    await inside(page, today, true);
  });
});

test.describe("[A5.archived.e2e.new-work] new work never lands in an archived group unless the screen says so", () => {
  test("New project sends the area it shows, also after that area is archived meanwhile; a new area's name that an archived area has offers its Unarchive and adds nothing before; a submitted #name of an archived area files to the Inbox, not to a live project of that name", async ({
    page,
    today: world,
  }) => {
    const tag = test.info().project.name;
    const loft = `Loft room ${tag}`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: loft });
    await world.op(world.mira.id, "group.manage", { action: "create", path: `Workshop ${tag}` });
    const loftId = await areaIdOf(world, loft);
    await signIn(page, world, `/s/${world.mira.id}/project/${loftId}`);
    await showsSpace(page, world.mira.name);

    // Archived while the dialog is open: the list moves on, and the project goes where it shows.
    const newProject = sidebar(page).getByRole("button", { name: "New project", exact: true });
    await newProject.click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    const areaChoice = dialog.getByLabel("Area", { exact: true });
    await expect(areaChoice).toHaveValue(loftId, { timeout: SLOW_MS });
    await archive(world, loft);
    await expect(areaChoice).not.toHaveValue(loftId);
    const shown = (await areaChoice.locator("option:checked").textContent()) ?? "";
    const racks = `Racks ${tag}`;
    await dialog.getByLabel("Name", { exact: true }).fill(racks);
    await dialog.getByRole("button", { name: "Without a folder" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await areaOfProject(world, racks)).toBe(shown);

    // A new area named as the archived one: the dialog says so and adds nothing until it is back.
    await newProject.click();
    await areaChoice.selectOption({ label: "New area" });
    await dialog.getByLabel("New area's name").fill(loft.toUpperCase());
    const note = dialog.locator('[data-part="area-archived"]');
    await expect(note).toContainText(`An archived area is named ${loft}.`);
    await expect(dialog.getByRole("button", { name: "Without a folder" })).toBeDisabled();
    // The area field and its note only: the dialog's folder list names this machine's folders.
    await eachTheme(world, async (theme) => {
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme, { timeout: SLOW_MS });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        await picture(note.locator(".."), `archived-new-area-${theme}-${String(width)}.png`);
      }
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    const crates = `Crates ${tag}`;
    await dialog.getByLabel("Name", { exact: true }).fill(crates);
    await note.getByRole("button", { name: `Unarchive ${loft}` }).click();
    await expect(areaChoice).toHaveValue(loftId);
    await expect(note).toHaveCount(0);
    await expect(linkTo(areasList(page), loft)).toBeVisible();
    await dialog.getByRole("button", { name: "Without a folder" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await areaOfProject(world, crates)).toBe(loft);
    expect((await listed(world)).areas.filter((a) => a.name === loft)).toHaveLength(1);

    // An archived area's name in the top field files nothing there, nor in a live project of the
    // same name: the field says why, and Enter adds to the Inbox with the words in the title.
    const garden = `Garden ${tag}`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: garden });
    await world.op(world.mira.id, "group.manage", {
      action: "create",
      path: `House ${tag}/${garden}`,
    });
    await archive(world, garden);
    await sidebar(page)
      .getByRole("link", { name: /^Today/ })
      .click();
    const title = `Weed the beds #garden-${tag}`;
    await adding(page).fill(title);
    await expect(capture(page).getByRole("listitem")).toHaveText([`${garden} is archived`]);
    await shots(page, world, "capture", "page");
    await adding(page).press("Enter");
    await expect(toast(page)).toHaveText("Added to Inbox");
    const found = (await world.op(world.mira.id, "task.search", { q: "Weed", scope: "all" })) as {
      rows: { ref: string; title: string }[];
    };
    const ref = found.rows.find((r) => r.title === title)?.ref ?? "";
    const { task } = (await world.op(world.mira.id, "task.get", { task: ref })) as {
      task: { inbox: boolean; area?: string; project?: string };
    };
    expect(task).toMatchObject({ inbox: true });
    expect(task.area).toBeUndefined();
    expect(task.project).toBeUndefined();
  });
});

test.describe("[A5.archived.e2e.added-where] New project says where the project is, from the service's answer", () => {
  test("a slug of an archived area, and an area archived between the press and the write: the toast names the archived area, and its Unarchive brings the area back with the project", async ({
    page,
    today: world,
  }) => {
    const tag = test.info().project.name;
    const amber = `Amber Deck ${tag}`;
    const bay = `Bay ${tag}`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: amber });
    await world.op(world.mira.id, "group.manage", { action: "create", path: bay });
    await archive(world, amber);
    const bayId = await areaIdOf(world, bay);
    await signIn(page, world, `/s/${world.mira.id}/project/${bayId}`);
    await showsSpace(page, world.mira.name);
    const areas = areasList(page);
    const newProject = sidebar(page).getByRole("button", { name: "New project", exact: true });
    const dialog = page.getByRole("dialog", { name: "New project" });
    const areaChoice = dialog.getByLabel("Area", { exact: true });

    // The archived area's slug: the service resolves it, and the toast says where the project is.
    await newProject.click();
    await areaChoice.selectOption({ label: "New area" });
    await dialog.getByLabel("New area's name").fill(`amber-deck-${tag}`);
    const planks = `Planks ${tag}`;
    await dialog.getByLabel("Name", { exact: true }).fill(planks);
    await dialog.getByRole("button", { name: "Without a folder" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(toast(page)).toHaveText(`Project ${planks} added in ${amber}, which is archived`);
    await expect(toastAction(page)).toHaveText(`Unarchive ${amber}`);
    await shots(page, world, "added-in-archived", "page");
    await toastAction(page).click();
    await expect(linkTo(areas, amber)).toBeVisible();
    await expect(linkTo(areas, planks)).toBeVisible();
    expect(await areaOfProject(world, planks)).toBe(amber);

    // Archived after the press, before the write: the answer says so all the same.
    await newProject.click();
    await areaChoice.selectOption({ label: bay });
    const joists = `Joists ${tag}`;
    await dialog.getByLabel("Name", { exact: true }).fill(joists);
    const held = new Promise<Route>((resolve) => {
      void page.route("**/api/v1/op/group.manage", async (route) => {
        const body = route.request().postDataJSON() as { action?: string };
        if (body.action === "create") resolve(route);
        else await route.continue();
      });
    });
    await dialog.getByRole("button", { name: "Without a folder" }).click();
    const create = await held;
    await archive(world, bay);
    await create.continue();
    await page.unroute("**/api/v1/op/group.manage");
    await expect(toast(page)).toHaveText(`Project ${joists} added in ${bay}, which is archived`);
    await toastAction(page).click();
    await expect(linkTo(areas, bay)).toBeVisible();
    await expect(linkTo(areas, joists)).toBeVisible();
    expect(await areaOfProject(world, joists)).toBe(bay);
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
    await world.op(world.mira.id, "task.add", { tasks: [{ title: paint, project: hut }] });
    await world.op(world.mira.id, "group.manage", { action: "create", path: yard });
    const hutId = (await listed(world)).projects.find((p) => p.name === hut)?.id ?? "";
    expect(hutId).not.toBe("");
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
    await adding(page).fill(`Sweep the hut (${tag})`);
    await expect(chips).toHaveText([hut]);
    await shots(page, world, "loose-capture", "page");
    await adding(page).fill("");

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
    await adding(page).fill(door);
    await expect(chips).toHaveText([`${yard} › ${hut}`]);
    await adding(page).press("Enter");
    await expect(toast(page)).toHaveText(`Added to ${yard} › ${hut}`);
    expect(await taskOf(world, door)).toMatchObject({ area: yard, project: hut });
    await expect(page.locator("main li[data-task]").filter({ hasText: door })).toBeVisible();
  });
});

/** The task titled `title`, as task.get gives it. */
async function taskOf(
  world: World,
  title: string,
): Promise<{ inbox: boolean; area?: string; project?: string }> {
  const found = (await world.op(world.mira.id, "task.search", {
    q: title.split(" ")[0] ?? "",
    scope: "all",
  })) as { rows: { ref: string; title: string }[] };
  const ref = found.rows.find((r) => r.title === title)?.ref ?? "";
  const { task } = (await world.op(world.mira.id, "task.get", { task: ref })) as {
    task: { inbox: boolean; area?: string; project?: string };
  };
  return task;
}

interface Listed {
  areas: { id: string; name: string; projects: { id: string; name: string }[] }[];
  /** The projects without an area. */
  projects: { id: string; name: string }[];
}

async function listed(world: World): Promise<Listed> {
  return (await world.op(world.mira.id, "group.manage", {
    action: "list",
    archived: true,
  })) as Listed;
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

async function areaIdOf(world: World, name: string): Promise<string> {
  const area = (await listed(world)).areas.find((a) => a.name === name);
  if (area === undefined) throw new Error(`no area ${name}`);
  return area.id;
}

/** The name of the area that holds the project named `name`. */
async function areaOfProject(world: World, name: string): Promise<string | undefined> {
  return (await listed(world)).areas.find((a) => a.projects.some((p) => p.name === name))?.name;
}

async function projectIdOf(world: World, area: string, name: string): Promise<string> {
  const found = (await listed(world)).areas
    .find((a) => a.name === area)
    ?.projects.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no project ${name}`);
  return found.id;
}

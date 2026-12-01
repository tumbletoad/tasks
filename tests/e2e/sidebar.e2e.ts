// The side menu's areas end to end, in Chromium and Firefox against the real service process: an
// area folds and unfolds by a click and by the keyboard, stays folded after a reload, counts what
// its view lists as tasks come and go, and nothing but the person's own fold moves an entry. The
// world's other tests add tasks of their own, so the counts are read before and after.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  axeFound,
  eachTheme,
  picture,
  showsSpace,
  signIn,
  violations,
  watchViolations,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });

async function open(page: Page, world: World, path: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/${path}`);
  await showsSpace(page, world.mira.name);
}

/** The count in a link's name ("Lumen, 4 tasks"), 0 for "no tasks". */
async function countOf(page: Page, name: string): Promise<number> {
  const link = sidebar(page).getByRole("link", { name: new RegExp(`^${name}, `) });
  const label = (await link.getAttribute("aria-label")) ?? "";
  return /, no tasks$/.test(label) ? 0 : Number(/, (\d+) tasks?$/.exec(label)?.[1]);
}

/** Where each entry of the sidebar is, by its label. */
async function places(page: Page): Promise<Record<string, number>> {
  return sidebar(page)
    .locator("a")
    .evaluateAll((links) =>
      Object.fromEntries(
        links.map((link) => [
          link.querySelector("[data-label]")?.textContent ??
            link.querySelector("span:not([aria-hidden])")?.textContent ??
            link.textContent,
          Math.round(link.getBoundingClientRect().top),
        ]),
      ),
    );
}

test.describe("[A5.3.3.e2e.sidebar-folds] an area folds in the side menu and counts its tasks", () => {
  test("an area folds by a click and by the keyboard, stays folded after a reload, and keeps its count", async ({
    page,
    world,
  }) => {
    await watchViolations(page);
    await open(page, world, "today");
    const portal = sidebar(page).getByRole("link", { name: /^Lumen portal, / });
    await expect(portal).toBeVisible({ timeout: SLOW_MS });
    const fold = sidebar(page).getByRole("button", { name: "Fold Lumen" });
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    const lumen = await countOf(page, "Lumen");
    expect(lumen).toBeGreaterThan(0);

    await fold.click();
    const unfold = sidebar(page).getByRole("button", { name: "Unfold Lumen" });
    await expect(unfold).toHaveAttribute("aria-expanded", "false");
    await expect(portal).toHaveCount(0);
    // Folded, the area still says how many tasks it holds.
    expect(await countOf(page, "Lumen")).toBe(lumen);
    await picture(page, "sidebar-folded.png");

    // This browser remembers it.
    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(unfold).toBeVisible({ timeout: SLOW_MS });
    await expect(portal).toHaveCount(0);

    // The keyboard: Enter unfolds, Space folds, focus stays on the button.
    await unfold.focus();
    await page.keyboard.press("Enter");
    await expect(portal).toBeVisible();
    await expect(fold).toBeFocused();
    await page.keyboard.press(" ");
    await expect(portal).toHaveCount(0);
    await expect(unfold).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(portal).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });

  test("the counts follow a task that is added and one that is finished; opening a view or a project moves no entry", async ({
    page,
    world,
  }) => {
    await open(page, world, "today");
    await expect(sidebar(page).getByRole("link", { name: /^Lumen portal, / })).toBeVisible({
      timeout: SLOW_MS,
    });
    const area = await countOf(page, "Lumen");
    const project = await countOf(page, "Lumen portal");
    const before = await places(page);

    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [
        {
          title: `Count me in the portal (${test.info().project.name})`,
          area: "lumen",
          project: "lumen-portal",
        },
      ],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    const named = (name: string, n: number) =>
      sidebar(page).getByRole("link", {
        name: `${name}, ${String(n)} ${n === 1 ? "task" : "tasks"}`,
        exact: true,
      });
    await expect(named("Lumen", area + 1)).toBeVisible({ timeout: SLOW_MS });
    await expect(named("Lumen portal", project + 1)).toBeVisible();
    expect(await places(page)).toEqual(before);

    const base = ((await world.op(world.mira.id, "task.get", { task: ref })) as { as_of: string })
      .as_of;
    await world.op(world.mira.id, "task.finish", { task: ref, base });
    await expect(named("Lumen", area)).toBeVisible({ timeout: SLOW_MS });
    await expect(named("Lumen portal", project)).toBeVisible();

    // Opening an area, a project and a view moves nothing in the menu.
    await sidebar(page)
      .getByRole("link", { name: /^Home, / })
      .click();
    await expect(page).toHaveURL(/\/project\//);
    expect(await places(page)).toEqual(before);
    await sidebar(page)
      .getByRole("link", { name: /^Lumen portal, / })
      .click();
    await expect(page).toHaveURL(/\/project\//);
    expect(await places(page)).toEqual(before);
    await sidebar(page).locator('a[data-view="backlog"]').click();
    await expect(page).toHaveURL(/\/backlog$/);
    expect(await places(page)).toEqual(before);
  });

  test("a folded area that holds the project on screen shows the way to it; a cut name shows whole in a tip", async ({
    page,
    world,
  }) => {
    await open(page, world, "today");
    const portal = sidebar(page).getByRole("link", { name: /^Lumen portal, / });
    await portal.click();
    await expect(portal).toHaveAttribute("aria-current", "page");
    await sidebar(page).getByRole("button", { name: "Fold Lumen" }).click();
    await expect(sidebar(page).getByRole("link", { name: /^Lumen, / })).toHaveAttribute(
      "data-within",
      "true",
    );
    await sidebar(page).getByRole("button", { name: "Unfold Lumen" }).click();

    // A long project name is cut in the menu, and its tip shows all of it.
    const long = `A project whose name is far too long for the menu (${test.info().project.name})`;
    const base = (
      (await world.op(world.mira.id, "task.get", { task: world.task.ref })) as { as_of: string }
    ).as_of;
    await world.op(world.mira.id, "group.manage", { action: "create", path: `Home/${long}`, base });
    const item = sidebar(page).getByRole("link", {
      name: new RegExp(`^${long.replace(/[()]/g, "\\$&")}`),
    });
    await expect(item).toBeVisible({ timeout: SLOW_MS });
    await item.hover();
    await expect(page.getByRole("tooltip", { includeHidden: true })).toHaveText(long, {
      timeout: SLOW_MS,
    });
  });
});

test.describe("[A5.3.3.e2e.sidebar-foot] Settings and New project stay in sight below a long tree", () => {
  test("with a tree longer than the window the foot is in sight and works, and the last project scrolls fully into sight above it, also in the drawer at 390 px", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const names = Array.from({ length: 30 }, (_, i) => `Shelf ${String(i + 1)} ${tag}`);
    for (const path of names) {
      await world.op(world.mira.id, "group.manage", { action: "create", path });
    }
    await watchViolations(page);
    // Still pictures: no fade or colour change caught halfway.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, world, "today");

    const holds = async (menu: Locator, width: number): Promise<void> => {
      const settings = menu.getByRole("link", { name: "Settings" });
      const add = menu.getByRole("button", { name: "New project" });
      await expect(
        menu.getByRole("link", { name: new RegExp(`^${names.at(-1) ?? ""},`) }),
      ).toBeAttached({ timeout: SLOW_MS });
      const last = menu.locator('ul[data-group="projects"] a').last();
      await expect(last).not.toBeInViewport();
      await expect(settings).toBeInViewport({ ratio: 1 });
      await expect(add).toBeInViewport({ ratio: 1 });
      await page.mouse.move(width - 1, 300);
      await eachTheme(world, async (theme) => {
        await picture(page, `sidebar-long-tree-${theme}-${String(width)}.png`);
      });

      // Read in order, the tree comes before the foot.
      await last.focus();
      await expect(last).toBeInViewport({ ratio: 1 });
      const lastBox = await last.boundingBox();
      const gearBox = await settings.boundingBox();
      expect((lastBox?.y ?? 0) + (lastBox?.height ?? 0)).toBeLessThanOrEqual(gearBox?.y ?? 0);
      await page.keyboard.press("Tab");
      await expect(settings).toBeFocused();
      await expect(settings).toBeInViewport({ ratio: 1 });
    };

    const side = sidebar(page);
    await holds(side, 1440);
    await side.getByRole("button", { name: "New project" }).click();
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "New project" })).toHaveCount(0);
    await side.getByRole("link", { name: "Settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Views and projects" });
    await holds(drawer, 390);
    await drawer.getByRole("button", { name: "New project" }).click();
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });

  test("in a project the menu marks it as the place on screen, in both themes and in the drawer, axe clean", async ({
    page,
    world,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, world, `project/${world.task.area}`);
    const current = sidebar(page).locator('[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveAttribute("href", new RegExp(`/project/${world.task.area}$`));
    await page.mouse.move(1439, 300);
    await eachTheme(world, async (theme) => {
      await picture(page, `sidebar-in-project-${theme}-1440.png`);
      expect(await axeFound(page, ['nav[aria-label="Views and projects"]'])).toEqual([]);
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Views and projects" });
    await expect(drawer.locator('[aria-current="page"]')).toHaveCount(1);
    await page.mouse.move(389, 300);
    await eachTheme(world, async (theme) => {
      await picture(page, `sidebar-in-project-${theme}-390.png`);
    });
  });
});

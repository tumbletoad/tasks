// A project's screen end to end, in Chromium and Firefox against the real service process, which
// holds two levels today: one address for a project at the top and one under it, its breadcrumbs,
// its status line, its Tasks and Library tabs, a crumb to the project above, and a project below
// as a headed group that folds; at 1,440 and 390 px in both themes, with nothing sideways. Fixture
// text only.
import { expect, type Page } from "@playwright/test";
import { PRODUCT_NAME } from "../../packages/brand/src/index.ts";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, topProjects, type World } from "./world.ts";

/** The fixture's Lumen and its portal project. */
async function lumen(world: World) {
  const areas = await topProjects(world);
  const area = areas.find((a) => a.name === "Lumen");
  const project = area?.projects.find((p) => p.name === "Lumen portal");
  if (area === undefined || project === undefined) throw new Error("the fixture has no portal");
  return { area, project };
}

const crumbs = (page: Page) => page.locator('[data-part="crumbs"]');
const status = (page: Page) => page.locator('[data-part="project-status"]');
const tab = (page: Page, name: string) =>
  page.locator('[data-part="node-tabs"]').getByRole("link", { name: new RegExp(`^${name}`) });
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("[S2.nav.e2e] a project's one screen at any depth", () => {
  test("a project's address, its crumbs, status line and tabs; a crumb opens the project above; a project below folds", async ({
    page,
    world,
  }) => {
    const { area, project } = await lumen(world);
    const at = (id: string, rest = "") => `/s/${world.mira.id}/project/${id}${rest}`;
    await signIn(page, world, at(project.id));
    await showsSpace(page, world.mira.name);

    await expect(crumbs(page).getByRole("listitem")).toHaveText([area.name, project.name], {
      timeout: SLOW_MS,
    });
    await expect(status(page)).toContainText(/\d+ open/);
    await expect(tab(page, "Tasks")).toHaveAttribute("aria-current", "page");

    // The Library is a tab of the same screen, at the project's address.
    await tab(page, "Library").click();
    await expect(page).toHaveURL((url) => url.pathname === at(project.id, "/library"));
    await expect(page.locator('[data-part="library"]')).toBeVisible();
    await expect(crumbs(page).getByRole("listitem")).toHaveText([area.name, project.name]);

    // A crumb opens the project above, on the same tab.
    await crumbs(page).getByRole("link", { name: area.name }).click();
    await expect(page).toHaveURL((url) => url.pathname === at(area.id, "/library"));
    await tab(page, "Tasks").click();
    await expect(page).toHaveURL((url) => url.pathname === at(area.id));

    // The project below is a group with its own line; folded, its tasks step aside.
    const group = page.getByRole("main").getByRole("group", { name: project.name, exact: true });
    await expect(group.locator('[data-part="group-status"]')).toContainText(/\d+ open/, {
      timeout: SLOW_MS,
    });
    await expect(group.locator("li[data-task]").first()).toBeVisible();
    await group.getByRole("button", { name: `Fold ${project.name}` }).click();
    await expect(group.locator("li[data-task]")).toHaveCount(0);
    await group.getByRole("button", { name: `Unfold ${project.name}` }).click();
    await expect(group.locator("li[data-task]").first()).toBeVisible();

    // Its heading opens its window, and the window its screen.
    await group.getByRole("link", { name: project.name }).click();
    const opened = page.locator(`[data-part="window-dialog"][data-ref="${project.id}"]`);
    await expect(opened).toBeVisible();
    await opened.locator('[data-part="project-screen"]').click();
    await expect(page).toHaveURL((url) => url.pathname === at(project.id) && url.search === "");
  });

  test("a project's brief stands under its crumbs; changed with its pen, it reaches another tab on the screen at once", async ({
    page,
    context,
    world,
  }) => {
    const { project } = await lumen(world);
    const to = `/s/${world.mira.id}/project/${project.id}`;
    const brief = (on: Page) => on.locator('[data-part="project-brief"]');
    const other = await context.newPage();
    try {
      await signIn(other, world, to);
      await expect(crumbs(other)).toContainText(project.name, { timeout: SLOW_MS });
      await signIn(page, world, to);
      await showsSpace(page, world.mira.name);
      await brief(page).getByRole("button", { name: "Edit the brief" }).click();
      const box = page.getByRole("textbox", { name: "Brief" });
      await box.fill("The patients' portal, booking first");
      await box.press("Enter");
      await expect(page.locator('[data-part="toast-text"]')).toHaveText("Brief changed");
      await expect(brief(page)).toHaveText("The patients' portal, booking first");
      await expect(brief(other)).toHaveText("The patients' portal, booking first");
    } finally {
      await other.close();
    }
  });

  test("the side menu and a project's screen at 1,440 and 390 px in both themes: no violation, nothing sideways", async ({
    browser,
    world,
  }) => {
    test.setTimeout(300_000);
    const { area, project } = await lumen(world);
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          await signIn(page, world, `/s/${world.mira.id}/project/${project.id}`);
          await expect(crumbs(page)).toContainText(project.name, { timeout: SLOW_MS });
          await expect(status(page)).toBeVisible();
          await picture(page, `project-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          // The project above: its own line, and the projects below it as groups.
          await crumbs(page).getByRole("link", { name: area.name }).click();
          await expect(page.locator('[data-part="group-status"]').first()).toBeVisible();
          await picture(page, `above-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          if (width === 1440) {
            await showsSpace(page, world.mira.name);
            await picture(
              page.getByRole("navigation", { name: "Views and projects" }),
              `menu-${theme}-1440.png`,
            );
          } else {
            await page.getByRole("button", { name: "Menu" }).click();
            const drawer = page.getByRole("dialog", { name: "Views and projects" });
            await expect(
              drawer.getByRole("link", { name: new RegExp(`^${area.name}, `) }),
            ).toBeVisible();
            await picture(page, `menu-${theme}-390.png`);
          }
        } finally {
          await context.close();
        }
      }
    });
  });
});

test.describe("[S2.nav.e2e] Open and Copy on a project and on the space", () => {
  test("Copy beside a project's heading, and at the top of the space's page, copies a prompt that opens it @one-browser", async ({
    page,
    world,
  }) => {
    const { project } = await lumen(world);
    await signIn(page, world, `/s/${world.mira.id}/project/${project.id}`);
    await showsSpace(page, world.mira.name);
    // What the page writes to the clipboard, kept in the page: no clipboard permission needed.
    const copied = async (): Promise<string[]> =>
      page.evaluate(() => (window as unknown as { copied?: string[] }).copied ?? []);
    const catchClipboard = () =>
      page.evaluate(() => {
        const into: string[] = [];
        (window as unknown as { copied: string[] }).copied = into;
        navigator.clipboard.writeText = (text: string) => {
          into.push(text);
          return Promise.resolve();
        };
      });
    await catchClipboard();
    await page.locator('[data-part="node-copy"]').click();
    await expect.poll(async () => (await copied()).length, { timeout: SLOW_MS }).toBe(1);
    expect((await copied())[0]?.split("\n")[0]).toMatch(
      new RegExp(`^${PRODUCT_NAME} project ${project.id} "${project.name}" [(]launch L`, "u"),
    );

    await signIn(page, world, `/s/${world.mira.id}/library`);
    await catchClipboard();
    await page.locator('[data-part="space-open"] [data-part="node-copy"]').click();
    await expect.poll(async () => (await copied()).length, { timeout: SLOW_MS }).toBe(1);
    expect((await copied())[0]?.split("\n")[0]).toMatch(
      new RegExp(`^${PRODUCT_NAME} space "${world.mira.name}" [(]launch L`, "u"),
    );
    // The space's page with them, wide and narrow: nothing sideways.
    for (const width of [1_440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.locator('[data-part="space-open"]')).toBeVisible();
      await picture(page, `space-open-${String(width)}.png`);
      expect(await sideways(page)).toBe(0);
    }
  });
});

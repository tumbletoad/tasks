// The top field's search on a tree space finds each kind of thing by its title, against the real
// service: a routine, opening its card on the Routines page; a page, alone beside pages that share
// only "and" with it; a source with an address, opening it in a new tab, and one without, opening
// the Library that holds it. Back focuses the row followed. Then the screen at 1,440 and 390 px in
// both themes. Fixture text only.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, topProjects, type World } from "./world.ts";

const main = (page: Page) => page.getByRole("main");
const status = (page: Page) => main(page).locator('p[role="status"]').first();
const routines = (page: Page) => main(page).locator('[data-part="found-routines"]');
const pages = (page: Page) =>
  main(page).locator('[data-part="found-pages"] [data-part="page-row"]');
const sources = (page: Page) => main(page).locator('[data-part="found-sources"] li');

const op = (world: World, name: string, input: Record<string, unknown>) =>
  world.op(world.mira.id, name, input, "agent") as Promise<Record<string, unknown>>;

type Project = { readonly id: string; readonly name: string };

/** The tests of a file share its world: it is filled once. */
const filled = new WeakMap<World, Promise<Project>>();

/** A routine, a task, two pages and two sources, all but one page with the word "lantern". */
function seeded(world: World): Promise<Project> {
  let made = filled.get(world);
  if (made === undefined) {
    made = seed(world);
    filled.set(world, made);
  }
  return made;
}

async function seed(world: World): Promise<Project> {
  const project = (await topProjects(world))[0];
  if (project === undefined) throw new Error("the fixture has no project");
  // A draft that repeats is added alone.
  for (const task of [
    { title: "Fixture lantern check", repeat: "every friday", inbox: false },
    { title: "Fixture buy lantern bulbs", inbox: false },
  ]) {
    await op(world, "task.add", { tasks: [task] });
  }
  const why = "fixture";
  await op(world, "page.write", {
    action: "create",
    on: project.id,
    title: "Fixture lantern wiring and fuses",
    brief: "Fixture which fuse goes where",
    body: "Fixture body.",
    why,
  });
  await op(world, "page.write", {
    action: "create",
    on: project.id,
    title: "Fixture hedge and fence",
    brief: "Fixture shares only a word",
    body: "Fixture body.",
    why,
  });
  for (const source of [
    { kind: "doc", title: "Fixture lantern manual", url: "https://example.com/lantern.pdf" },
    { kind: "doc", title: "Fixture lantern receipt" },
  ]) {
    await op(world, "page.write", { action: "create", on: project.id, source, why });
  }
  return { id: project.id, name: project.name };
}

/** A search's own address, as a link opens it: the sign-in's route holds no query. */
async function openSearch(page: Page, world: World, q: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
  await page.goto(`${world.origin}/s/${world.mira.id}/search?q=${encodeURIComponent(q)}`);
}

test.describe("[A5.3.13.e2e.search-kinds] the search finds a routine, a page and a source by its title", () => {
  test("each kind shows as what it is, counted, opens where it lives, and Back focuses its row", async ({
    page,
    world,
  }) => {
    const project = await seeded(world);
    await openSearch(page, world, "lantern");
    await expect(status(page)).toHaveText("1 routine, 1 to do, 0 completed, 1 page, 2 sources", {
      timeout: SLOW_MS,
    });
    // A routine is no task: no check-off here, and its title opens its card.
    const routine = routines(page).locator('[data-part="routine"]');
    await expect(routine).toHaveCount(1);
    await expect(routine.locator('[data-part="routine-check"]')).toHaveCount(0);
    await expect(pages(page)).toContainText("Fixture lantern wiring and fuses");
    const manual = sources(page).filter({ hasText: "Fixture lantern manual" });
    await expect(manual.getByRole("link")).toHaveAttribute(
      "href",
      "https://example.com/lantern.pdf",
    );
    await expect(manual.getByRole("link")).toHaveAttribute("target", "_blank");
    await expect(manual).toContainText(`on ${project.name}`);

    const opens = routine.locator('[data-part="routine-open"]');
    await opens.click();
    await expect(main(page).locator('[data-part="routine-card"]')).toBeVisible({
      timeout: SLOW_MS,
    });
    await page.goBack();
    await expect(routines(page).locator('[data-part="routine-open"]')).toBeFocused({
      timeout: SLOW_MS,
    });

    const receipt = sources(page).filter({ hasText: "Fixture lantern receipt" }).getByRole("link");
    await receipt.click();
    await expect(page).toHaveURL(new RegExp(`/project/${project.id}/library$`, "u"));
    await expect(main(page).locator('[data-part="node-sources"]')).toContainText(
      "Fixture lantern receipt",
      { timeout: SLOW_MS },
    );
    await page.goBack();
    await expect(
      sources(page).filter({ hasText: "Fixture lantern receipt" }).getByRole("link"),
    ).toBeFocused({ timeout: SLOW_MS });
  });

  test("a page's exact title lists that page alone, not the pages that share only a word", async ({
    page,
    world,
  }) => {
    await seeded(world);
    await openSearch(page, world, "lantern wiring and fuses");
    await expect(pages(page)).toHaveCount(1, { timeout: SLOW_MS });
    await expect(pages(page)).toContainText("Fixture lantern wiring and fuses");
    await expect(status(page)).toHaveText("0 to do, 0 completed, 1 page");
    await expect(routines(page)).toHaveCount(0);
  });

  test("the search with a routine, a task, a page and sources at 1,440 and 390 px, in both themes", async ({
    browser,
    world,
  }) => {
    const sideways = (page: Page) =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    await seeded(world);
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width: 1440, height: 1000 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          await openSearch(page, world, "lantern");
          if (width !== 1440) await page.setViewportSize({ width, height: 844 });
          await expect(sources(page)).toHaveCount(2, { timeout: SLOW_MS });
          await picture(page, `search-kinds-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
        } finally {
          await context.close();
        }
      }
    });
  });
});

// Every view of the side menu two keys away: `g`, then the view's letter, which the side menu shows
// while `g` waits. The focus lands on the view's first task, or on the view when it has none, so j
// and Tab go on from there; `g p` lands on the side menu's projects. Nothing goes anywhere while a
// person types. Made-up text.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

const titles = (page: Page) => page.locator('main [data-row-line] [data-part="title"]');
const menu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Keyboard shortcuts" });

/** Where the focus is: a row's title in the list, the view itself, or something else, named. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    if (at?.id === "main") return "the view";
    return at?.getAttribute("data-part") === "title" && at.closest("main") !== null
      ? `row: ${at.textContent}`
      : `${at?.tagName ?? "none"} ${at?.getAttribute("aria-label") ?? ""}`;
  });

/** Where a view reached by its keys puts the focus: its first task, or the view when it has none. */
async function landedIn(page: Page, view: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/${view}$`, "u"));
  await expect(menu(page).locator(`a[data-view="${view}"]`)).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect
    .poll(async () => {
      const wanted =
        (await titles(page).count()) === 0
          ? "the view"
          : `row: ${(await titles(page).first().textContent()) ?? ""}`;
      const now = await focused(page);
      return now === wanted ? "landed" : `${now}, not ${wanted}`;
    })
    .toBe("landed");
}

test.describe("[A7.keys.views.e2e] g and a view's letter go to that view", () => {
  test("g shows each view's letter in the side menu; the letter goes there with the focus on its first task, j moves on, and any other key after g is itself", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).first()).toBeVisible({ timeout: SLOW_MS });
    const hint = (view: string) => menu(page).locator(`a[data-view="${view}"] kbd`);
    await expect(hint("open")).toBeHidden();

    await page.keyboard.press("g");
    await expect(hint("open")).toHaveText("o");
    await expect(hint("today")).toHaveText("t");
    await expect(hint("trash")).toHaveText("x");
    await eachTheme(world, async (theme) => {
      await picture(menu(page), `view-keys-hint-${theme}.png`);
    });
    await page.keyboard.press("o");
    await landedIn(page, "open");
    await expect(hint("open")).toBeHidden();
    if ((await titles(page).count()) > 1) {
      await page.keyboard.press("j");
      expect(await focused(page)).toBe(`row: ${(await titles(page).nth(1).textContent()) ?? ""}`);
    }

    // From a link in the side menu, as from a row.
    await menu(page).locator('a[data-view="library"]').focus();
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await landedIn(page, "inbox");
    for (const [letter, view] of [
      ["t", "today"],
      ["x", "trash"],
      ["c", "completed"],
    ] as const) {
      await page.keyboard.press("g");
      await page.keyboard.press(letter);
      await landedIn(page, view);
    }

    // A key after g that is no view's is what it always is: n is a new task.
    await page.keyboard.press("g");
    await page.keyboard.press("n");
    await expect(page.getByRole("textbox", { name: "New task" })).toBeFocused();
    await expect(page).toHaveURL(/\/completed$/u);
    await expect(hint("open")).toBeHidden();
  });

  test("g p puts the focus on the side menu's projects, the current one or the first; ↑ and ↓ move between them, Enter opens one; in the narrow layout the drawer opens on them", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const projects = menu(page).locator('[data-group="projects"] li[data-node] > div > a');
    await expect(projects.nth(2)).toBeVisible({ timeout: SLOW_MS });
    const first = (await projects.first().textContent()) ?? "";
    const second = (await projects.nth(1).textContent()) ?? "";

    await page.keyboard.press("g");
    await expect(projects.first().locator("kbd")).toHaveText("p");
    await expect(projects.nth(1).locator("kbd")).toBeHidden();
    await page.keyboard.press("p");
    await expect(projects.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(projects.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await expect(projects.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/project\/[^/?]+$/u);
    await expect(menu(page).locator('a[aria-current="page"]')).toHaveText(second);

    // On a project's page, g p starts at that project.
    await page.locator("main").focus();
    await page.keyboard.press("g");
    await expect(projects.nth(1).locator("kbd")).toHaveText("p");
    await expect(projects.first().locator("kbd")).toBeHidden();
    await page.keyboard.press("p");
    await expect(projects.nth(1)).toBeFocused();

    // Narrow, the side menu is the drawer's.
    await page.setViewportSize({ width: 900, height: 800 });
    await page.locator("main").focus();
    await page.keyboard.press("g");
    await page.keyboard.press("p");
    const drawer = page.getByRole("dialog", { name: "Views and projects" });
    await expect(drawer.locator('[data-group="projects"] a[aria-current="page"]')).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(drawer).toHaveCount(0);
    await expect(page).toHaveURL(/\/project\/[^/?]+$/u);
    await expect(page.locator('nav [data-group="projects"] a[aria-current="page"]')).toHaveText(
      first,
    );
  });

  test("nothing goes anywhere while a person types: g and a letter in the top field are words", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await page.keyboard.press("n");
    const field = page.getByRole("textbox", { name: "New task" });
    await expect(field).toBeFocused();
    await page.keyboard.type("go to the bank");
    await expect(field).toHaveValue("go to the bank");
    await expect(page).toHaveURL(/\/inbox$/u);
    await expect(menu(page).locator("kbd:visible")).toHaveCount(0);
  });

  test("the sheet lists every view's keys, the projects' and the words a new task understands", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await page.keyboard.press("?");
    await expect(sheet(page)).toBeVisible();
    const go = sheet(page).getByRole("group", { name: "Go to" });
    await expect(go.locator('[data-action="go-today"]')).toHaveText("gthent");
    await expect(go.locator('[data-action="go-trash"]')).toHaveText("gthenx");
    await expect(go.locator('[data-action="go-projects"]')).toHaveText("gthenp");
    await expect(go.locator("dd")).toHaveCount(13);
    const words = sheet(page).getByRole("group", { name: "Typed in a new task" });
    for (const word of ["tomorrow", "p1", "#project", "@name", "*", "every friday"]) {
      await expect(words.locator("code", { hasText: word }).first()).toBeVisible();
    }
    // The sheet as it stands, after it faded in.
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map((animation) => animation.finished)),
    );
    await eachTheme(world, async (theme) => {
      await picture(page, `view-keys-sheet-${theme}.png`);
      await words.scrollIntoViewIfNeeded();
      await picture(page, `view-keys-sheet-words-${theme}.png`);
      await go.scrollIntoViewIfNeeded();
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await picture(page, "view-keys-sheet-390.png");
  });
});

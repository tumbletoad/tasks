// Every view of the side menu two keys away: `g`, then the view's letter, which the side menu shows
// while `g` waits. The focus lands on the view's first task, or on its empty line when it has none;
// on a page without tasks, on its first row, or else its empty line or its heading, and j and k
// walk its rows. The ring says where it is, so j and Tab go on from there. `g p` lands on the side
// menu's projects. Nothing goes anywhere while a person types. Made-up text.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { quickAdd, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

const titles = (page: Page) => page.locator('main [data-row-line] [data-part="title"]');
const menu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Keyboard shortcuts" });

/**
 * Where the focus is: a row's title in the list, the empty line with its ring, the view itself, or
 * something else, named.
 */
const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    if (at?.id === "main") return "the view";
    if (at?.hasAttribute("data-empty-line") === true) {
      return at.matches(":focus-visible") ? "the empty line" : "the empty line, with no ring";
    }
    return at?.getAttribute("data-part") === "title" && at.closest("main") !== null
      ? `row: ${at.textContent}`
      : `${at?.tagName ?? "none"} ${at?.getAttribute("aria-label") ?? ""}`;
  });

/**
 * Where a view reached by its keys puts the focus: its first task, or its empty line when it has
 * none.
 */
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
          ? "the empty line"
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

    // The pictures, each with a g of its own that Escape ends: apart from the keys tested below.
    await eachTheme(world, async (theme) => {
      await page.keyboard.press("g");
      await expect(hint("open")).toBeVisible();
      await picture(menu(page), `view-keys-hint-${theme}.png`);
      await page.keyboard.press("Escape");
      await expect(hint("open")).toBeHidden();
    });

    // A view's link holds its name alone while nothing waits; a screen reader hears the same name
    // while g waits.
    const open = menu(page).locator('a[data-view="open"]');
    const today = menu(page).locator('a[data-view="today"]');
    await expect(today).toHaveText("Today");
    const openName = (await open.getAttribute("aria-label")) ?? "Open";
    await expect(today).toHaveAccessibleName("Today");
    await page.keyboard.press("g");
    await expect(hint("open")).toBeVisible();
    await expect(open).toHaveAccessibleName(openName);
    await expect(today).toHaveAccessibleName("Today");
    await page.keyboard.press("Escape");
    await expect(hint("open")).toHaveCount(0);

    await page.keyboard.press("g");
    for (const [view, letter] of [
      ["open", "o"],
      ["today", "t"],
      ["library", "l"],
    ] as const) {
      await expect(hint(view)).toBeVisible();
      await expect(hint(view)).toHaveText(letter);
    }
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
    // A list under More: More opens on it, and shows its letters from then on.
    for (const [letter, view] of [
      ["t", "today"],
      ["x", "trash"],
      ["c", "completed"],
      ["z", "all"],
      ["e", "new"],
    ] as const) {
      await page.keyboard.press("g");
      await page.keyboard.press(letter);
      await landedIn(page, view);
    }
    await page.keyboard.press("g");
    await expect(hint("all")).toHaveText("z");
    await expect(hint("new")).toHaveText("e");
    await page.keyboard.press("Escape");

    // A key after g that is no view's is what it always is: n is a new task.
    await page.keyboard.press("g");
    await page.keyboard.press("n");
    await expect(page.locator('[data-ref="new"] [data-part="new-title"]')).toBeFocused();
    await expect(page).toHaveURL(/\/new$/u);
    await expect(hint("open")).toBeHidden();
  });

  test("after the last task left a list by the keys, and on an empty view, the focus is on the empty line with its ring", async ({
    page,
    world,
  }) => {
    const space = world.mira.id;
    const title = `Sort the old invoices (${test.info().project.name})`;
    const added = (await world.op(space, "task.add", { tasks: [{ title }] })) as {
      tasks: { ref: string }[];
    };
    const task = added.tasks[0]?.ref ?? "";
    const { as_of: base } = (await world.op(space, "task.get", { task })) as { as_of: string };
    await world.op(space, "task.update", { task, base, set: { status: "backlog" } });
    await signIn(page, world, `/s/${space}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).first()).toBeVisible({ timeout: SLOW_MS });

    // Every task of the Backlog to the Trash with Delete: the focus walks on, then rests on the line.
    await page.keyboard.press("g");
    await page.keyboard.press("b");
    await landedIn(page, "backlog");
    for (let left = await titles(page).count(); left > 0; left -= 1) {
      await page.keyboard.press("Delete");
      await expect(titles(page)).toHaveCount(left - 1, { timeout: SLOW_MS });
    }
    await expect(page.locator("main [data-empty-line]")).toHaveText("Backlog is empty.");
    await expect.poll(() => focused(page)).toBe("the empty line");

    // Reached by its keys, the empty view puts the focus there too.
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await landedIn(page, "inbox");
    await page.keyboard.press("g");
    await page.keyboard.press("b");
    await landedIn(page, "backlog");
  });

  test("on Routines, Activity and the Library the focus lands on the first row's title, or else the empty line or the page's heading, with its ring; j and k walk the rows across the page's sections and stay at either end", async ({
    page,
    world,
  }) => {
    const space = world.mira.id;
    const own = test.info().project.name;
    const greenhouse = `Greenhouse (${own})`;
    await world.op(space, "group.manage", { action: "create", path: greenhouse });
    const routine = (title: string, under?: string) =>
      world.op(space, "routine.manage", {
        action: "make",
        title,
        rule: "FREQ=WEEKLY;BYDAY=MO",
        // Its first time far ahead: nothing of it is due while the test runs.
        start: "2030-01-07",
        tz: "UTC",
        ...(under === undefined ? {} : { under }),
      }) as Promise<{ routine: { ref: string } }>;
    await routine(`Water the ferns (${own})`);
    // Paused, it stands in the page's last section; it is the greenhouse's only work.
    const paused = await routine(`Air the greenhouse (${own})`, greenhouse);
    const { as_of: base } = (await world.op(space, "space.status", {})) as { as_of: string };
    await world.op(space, "routine.manage", {
      action: "pause",
      routine: paused.routine.ref,
      base,
    });
    for (const title of [`Fern care (${own})`, `Moss care (${own})`]) {
      await world.op(
        space,
        "page.write",
        {
          action: "create",
          on: "space",
          title,
          brief: "Fixture brief of a page",
          body: "Fixture words of a page.",
          why: "fixture page",
        },
        "agent",
      );
    }
    await signIn(page, world, `/s/${space}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).first()).toBeVisible({ timeout: SLOW_MS });

    /** The focus is on the `nth` of `selector` in the main view (the last when -1), with its ring. */
    const on = (selector: string, nth: number) =>
      expect
        .poll(
          () =>
            page.evaluate(
              ([selector, nth]) => {
                const at = document.activeElement;
                const wanted = [...document.querySelectorAll(`main ${selector}`)].at(nth);
                if (at === null || at !== wanted)
                  return `${at?.tagName ?? "none"} ${at?.textContent ?? ""}`;
                return at.matches(":focus-visible") ? "there" : "there, with no ring";
              },
              [selector, nth] as const,
            ),
          { timeout: SLOW_MS },
        )
        .toBe("there");
    const lands = async (letter: string, wanted: string) => {
      await page.keyboard.press("g");
      await page.keyboard.press(letter);
      await on(wanted, 0);
    };
    const routines = '[data-part="routine-open"]';
    await eachTheme(world, async (theme) => {
      for (const [letter, wanted, view] of [
        ["u", routines, "routines"],
        // The pages above were an agent's: the log has their lines.
        ["v", 'ol[aria-label="What agents did"] > li', "activity"],
        ["l", '[data-part="page-row"]', "library"],
      ] as const) {
        await lands(letter, wanted);
        await page.keyboard.press("k");
        await on(wanted, 0);
        await page.keyboard.press("j");
        await on(wanted, 1);
        // The side menu's mark of the view moves over: the picture waits for it, or its cancel.
        await page.evaluate(() =>
          Promise.all(
            document.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
          ),
        );
        await picture(page, `view-keys-${view}-${theme}.png`);
        await page.keyboard.press("ArrowUp");
        await on(wanted, 0);
      }
    });

    // Routines: the arrows walk from the coming routines into the paused ones, and stop at the last.
    await lands("u", routines);
    const count = await page.locator(`main ${routines}`).count();
    for (let at = 1; at < count; at += 1) await page.keyboard.press("ArrowDown");
    await expect(page.locator(`main [data-part="routines-paused"] ${routines}`)).toBeFocused();
    await page.keyboard.press("j");
    await on(routines, -1);
    await page.keyboard.press("k");
    await on(routines, -2);

    // A project that holds only routines: opened from the side menu, j goes to its first.
    const project = menu(page).locator("li[data-node] > div > a", { hasText: greenhouse });
    await project.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/project\/[^/?]+$/u);
    await expect(project).toBeFocused();
    await page.keyboard.press("j");
    await on(routines, 0);

    // A Library with no page: its heading. Routines with none: the line that says what they are.
    await signIn(page, world, `/s/${world.quiet.id}/inbox`);
    await showsSpace(page, world.quiet.name);
    await lands("l", "h1");
    await lands("u", "[data-empty-line]");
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
    await expect(projects.first().locator("kbd")).toBeVisible();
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
    await expect(projects.nth(1).locator("kbd")).toBeVisible();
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

    // Archived, unfolded, is the side menu's too: g p starts at an archived project open there,
    // and ↑ goes on to the projects above it.
    await page.setViewportSize({ width: 1440, height: 900 });
    const shed = `Shed (${test.info().project.name})`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: shed });
    const { as_of: base } = (await world.op(world.mira.id, "group.manage", {
      action: "list",
    })) as { as_of: string };
    await world.op(world.mira.id, "group.manage", { action: "archive", path: shed, base });
    await menu(page).locator('[data-part="archived"]').click();
    const archived = menu(page).locator("li[data-node] > div > a", { hasText: shed });
    await archived.click();
    await expect(menu(page).locator('a[aria-current="page"]')).toContainText(shed);
    await page.locator("main").focus();
    await page.keyboard.press("g");
    await expect(archived.locator("kbd")).toBeVisible();
    await expect(projects.first().locator("kbd")).toBeHidden();
    await page.keyboard.press("p");
    await expect(archived).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(projects.last()).toBeFocused();
  });

  test("with every project folded away g p lands on the header's fold, which ↓ does not leave; unfolded, it is the stop above the first project", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const projects = menu(page).locator('[data-group="projects"] li[data-node] > div > a');
    await expect(projects.first()).toBeVisible({ timeout: SLOW_MS });
    const fold = menu(page).locator('[data-part="projects-fold"]');
    await fold.click();
    await expect(projects).toHaveCount(0);

    await page.locator("main").focus();
    await page.keyboard.press("g");
    await page.keyboard.press("p");
    await expect(fold).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(fold).toBeFocused();
    // g p leaves the person's fold as it is; Enter opens it, and ↓ goes in.
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(projects.first()).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(projects.first()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(fold).toBeFocused();
  });

  test("a press of the pointer ends g's wait: the letters go, and a letter typed after is only a letter", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const hint = menu(page).locator('a[data-view="open"] kbd');
    await page.keyboard.press("g");
    await expect(hint).toBeVisible();
    await page.getByRole("textbox", { name: "Search" }).click();
    await expect(hint).toBeHidden();
    await page.locator("main").focus();
    await page.keyboard.press("o");
    await expect(page).toHaveURL(/\/inbox$/u);
  });

  test("nothing goes anywhere while a person types: g and a letter in the top field are words", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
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
    await expect(go.locator("dd")).toHaveCount(15);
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

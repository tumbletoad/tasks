// A day with the keyboard alone: j, k and the arrows reach the list from wherever the focus is
// outside a field and a window, "Skip to the list" lands on a row, and a task's window closed by
// Escape, its picker used and left, gives the focus back to its row. In a window the focus stays
// near what the keys changed, and every choice in a menu and the composer show where it is.
// Made-up text.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { linkTab, picture, showsSpace, signIn, spaceSwitcher, taskWindow } from "./page.ts";
import { SLOW_MS, topProjects } from "./world.ts";

const titles = (page: Page) => page.locator('main [data-row-line] [data-part="title"]');
const focusedTitle = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return at?.getAttribute("data-part") === "title" && at.closest("main") !== null
      ? at.textContent
      : `not a row: ${at?.tagName ?? "none"} ${at?.getAttribute("aria-label") ?? ""}`;
  });

test.describe("[A7.keys.reach-list.e2e] The keyboard reaches the list from anywhere", () => {
  test("j on a page just loaded focuses the first row and the next j the second; after a view chosen in the side menu, ↓ goes to its list", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).nth(1)).toBeVisible({ timeout: SLOW_MS });
    const first = (await titles(page).first().textContent()) ?? "";
    const second = (await titles(page).nth(1).textContent()) ?? "";

    await page.keyboard.press("j");
    expect(await focusedTitle(page)).toBe(first);
    await page.keyboard.press("j");
    expect(await focusedTitle(page)).toBe(second);
    await picture(page, "j-reaches-the-list.png");

    // A view chosen in the side menu by Enter keeps the focus there; Down goes to the view's list.
    const open = page
      .getByRole("navigation", { name: "Views and projects" })
      .locator('a[data-view="open"]');
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/open$/u);
    await expect(open).toBeFocused();
    await page.keyboard.press("ArrowDown");
    expect(await focusedTitle(page)).toBe((await titles(page).first().textContent()) ?? "");
  });

  test("Skip to the list lands on a row, where j moves on", async ({ page, world }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).nth(1)).toBeVisible({ timeout: SLOW_MS });
    await page.keyboard.press(linkTab(page));
    await expect(page.getByRole("link", { name: "Skip to the list" })).toBeFocused();
    await page.keyboard.press("Enter");
    expect(await focusedTitle(page)).toBe((await titles(page).first().textContent()) ?? "");
    await page.keyboard.press("j");
    expect(await focusedTitle(page)).toBe((await titles(page).nth(1).textContent()) ?? "");
  });

  test("a task's window opened from its row by Enter, its place picker used and left, then closed by Escape, gives the focus back to the row", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).first()).toBeVisible({ timeout: SLOW_MS });
    const first = (await titles(page).first().textContent()) ?? "";
    await page.keyboard.press("j");
    await page.keyboard.press("Enter");
    const window = page.locator('[data-part="window-dialog"]');
    await expect(window).toBeVisible();
    await window.locator('[data-part="area"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("searchbox", { name: "Find a project" })).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await expect.poll(() => focusedTitle(page)).toBe(first);
    await page.keyboard.press("j");
    expect(await focusedTitle(page)).toBe((await titles(page).nth(1).textContent()) ?? "");
  });
});

test.describe("[A7.keys.focus-kept.e2e] The focus stays where the keys leave it", () => {
  test("in a task's window: Escape from a new subtask goes back to + Subtask, Move to Open to the status, and a move into a project keeps the move button", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Repot the fern (${tag})`, inbox: true }],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    const [project] = await topProjects(world);
    if (project === undefined) throw new Error("Mira has no project");
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });

    const addStep = window.locator('[data-part="step-add"]');
    await addStep.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Buy a pot");
    await page.keyboard.press("Escape");
    await expect(addStep).toBeFocused();
    await expect(window).toBeVisible();

    await window.locator('[data-part="triage"]').focus();
    await page.keyboard.press("Enter");
    await expect(window.locator('[data-part="triage"]')).toHaveCount(0);
    await expect(window.locator('[data-part="status"]')).toBeFocused();

    const mover = window.locator('[data-part="area"]');
    await mover.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.type(project.name);
    await page.keyboard.press("Enter");
    await expect(window.getByRole("link", { name: project.name })).toBeVisible();
    await expect(mover).toBeFocused();
  });

  test("Escape in the top field ends a search, and with no search goes to the list", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/open`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).first()).toBeVisible({ timeout: SLOW_MS });
    const first = (await titles(page).first().textContent()) ?? "";
    const search = page.getByRole("textbox", { name: "Search", exact: true });
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await page.keyboard.type("lamp");
    await expect(page).toHaveURL(/\/search/u);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/open$/u);
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect.poll(() => focusedTitle(page)).toBe(first);
  });
});

test.describe("[A7.keys.focus-mark.e2e] Where the keys are is drawn", () => {
  test("a choice in a menu and the composer's field carry the focus ring", async ({
    page,
    world,
  }) => {
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Sweep the porch (${test.info().project.name})`, inbox: true }],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    const ring = (selector: string) =>
      page.evaluate((s) => {
        const element = document.querySelector(s);
        return element === null ? "missing" : getComputedStyle(element).outlineStyle;
      }, selector);

    await window.locator('[data-part="window-menu"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    expect(await ring('[role="menuitem"]:focus')).toBe("solid");
    await page.keyboard.press("Escape");

    await window.locator('[data-part="prompt-bar"] [contenteditable]').focus();
    expect(await ring('[data-window] [data-part="prompt-bar"]')).toBe("solid");
  });

  test("the focus ring of a window's reference stands whole inside its path", async ({
    page,
    world,
  }) => {
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Oil the hinges (${test.info().project.name})`, inbox: true }],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    const end = window.locator('[data-part="area"]');
    await end.focus();
    // The path cuts what overflows it: the ring around its end has to stand inside it.
    const room = await end.evaluate((button) => {
      const style = getComputedStyle(button);
      const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const own = button.getBoundingClientRect();
      const clip = button.closest('[data-part="window-path"]')?.getBoundingClientRect();
      if (clip === undefined) return -1;
      return Math.min(
        own.left - ring - clip.left,
        own.top - ring - clip.top,
        clip.bottom - (own.bottom + ring),
      );
    });
    expect(room).toBeGreaterThanOrEqual(0);
  });
});

test.describe("[A7.keys.compose.e2e] c in a window goes to the composer", () => {
  test("c puts the focus in the composer, and in a field it stays a letter", async ({
    page,
    world,
  }) => {
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Mend the fence (${test.info().project.name})`, inbox: true }],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const window = taskWindow(page, ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    const composer = window.locator('[data-part="composer"]');

    await window.locator('[data-part="step-add"]').focus();
    await page.keyboard.press("Enter");
    await page.keyboard.type("cut");
    await expect(window.locator('[data-part="steps"] input')).toHaveValue("cut");
    await page.keyboard.press("Escape");

    await page.keyboard.press("c");
    await expect(composer).toBeFocused();
    await page.keyboard.type("Posts ordered");
    await expect(composer).toHaveText("Posts ordered");
  });
});

test.describe("[A7.keys.opens-on-choice.e2e] A menu opens on what is chosen", () => {
  test("the space menu opens on the current space and ↓ goes to the next; the agent picker on the chosen agent", async ({
    page,
    world,
  }) => {
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Paint the shed (${test.info().project.name})`, inbox: true }],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await signIn(page, world, `/s/${world.mira.id}/open`);
    await showsSpace(page, world.mira.name);

    await spaceSwitcher(page, world.mira.name).focus();
    await page.keyboard.press("Enter");
    const spaces = page.getByRole("dialog", { name: "Spaces on this computer" }).getByRole("link");
    await expect(spaces.first()).toBeVisible();
    await expect(page.getByRole("link", { name: world.mira.name, exact: true })).toBeFocused();
    const at = await spaces.evaluateAll((links) => links.indexOf(document.activeElement as never));
    await page.keyboard.press("ArrowDown");
    await expect(spaces.nth((at + 1) % (await spaces.count()))).toBeFocused();
    await page.keyboard.press("Escape");

    await page.goto(`${world.origin}/s/${world.mira.id}/task/${ref}`);
    const window = taskWindow(page, ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await window.locator('[data-part="agent"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-part="agent-accounts"] [aria-selected="true"]')).toBeFocused();
  });
});

test.describe("[A7.keys.focus-follows.e2e] The focus goes where the change went", () => {
  test("a new project's name takes the focus on its screen", async ({ page, world }) => {
    await signIn(page, world, `/s/${world.mira.id}/open`);
    await showsSpace(page, world.mira.name);
    await page.getByRole("button", { name: "New project", exact: true }).focus();
    await page.keyboard.press("Enter");
    const name = `Hedges (${test.info().project.name})`;
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await expect(page.locator('#main [data-part="crumbs"] [aria-current="page"]')).toHaveText(
      name,
      {
        timeout: SLOW_MS,
      },
    );
    await expect(page.locator('#main [data-part="crumbs"] [aria-current="page"]')).toBeFocused();
  });

  test("Undo of a delete puts the focus on the row that came back", async ({ page, world }) => {
    await signIn(page, world, `/s/${world.mira.id}/open`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).first()).toBeVisible({ timeout: SLOW_MS });
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    const gone = await focusedTitle(page);
    await page.keyboard.press("Delete");
    await expect(titles(page).filter({ hasText: gone })).toHaveCount(0);
    expect(await focusedTitle(page)).not.toBe(gone);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => focusedTitle(page)).toBe(gone);
  });

  test("Undo of a row out of sight leaves the focus where it is, and the view stays", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    // Ten at a time: an add takes no more.
    for (const ten of [0, 10, 20, 30]) {
      await world.op(world.mira.id, "task.add", {
        tasks: Array.from({ length: 10 }, (_, i) => ({
          title: `Rake leaf pile ${String(ten + i + 1)} (${tag})`,
          inbox: true,
        })),
      });
    }
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page).nth(39)).toBeVisible({ timeout: SLOW_MS });
    await page.keyboard.press("j");
    const gone = await focusedTitle(page);
    await page.keyboard.press("Delete");
    await expect(titles(page).filter({ hasText: gone })).toHaveCount(0);
    await page.keyboard.press("End");
    const last = await focusedTitle(page);
    await expect(page.locator(":focus")).toBeInViewport();
    // The list keeps its reader's place: the focused row stands where it stood on the screen.
    const y = () => page.evaluate(() => document.activeElement?.getBoundingClientRect().top);
    const stood = await y();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(titles(page).filter({ hasText: gone })).toHaveCount(1);
    expect(await focusedTitle(page)).toBe(last);
    expect(await y()).toBe(stood);
  });

  test("Undo of the only row in a view puts the focus on it", async ({ page, world }) => {
    const tag = test.info().project.name;
    const shed = `Shed ${tag}`;
    await world.op(world.mira.id, "group.manage", { action: "create", path: shed });
    await world.op(world.mira.id, "task.add", {
      tasks: [{ title: `Sweep the shed (${tag})`, under: shed }],
    });
    const { projects } = (await world.op(world.mira.id, "group.manage", { action: "list" })) as {
      projects: { id: string; path: string }[];
    };
    const project = projects.find((p) => p.path === shed)?.id ?? "";
    await signIn(page, world, `/s/${world.mira.id}/project/${project}`);
    await showsSpace(page, world.mira.name);
    await expect(titles(page)).toHaveCount(1, { timeout: SLOW_MS });
    await page.keyboard.press("j");
    const gone = await focusedTitle(page);
    await page.keyboard.press("Delete");
    await expect(titles(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => focusedTitle(page)).toBe(gone);
  });

  test("a task added from New task, its window closed, gives the focus to its row when the list shows it, and else back to New task", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const add = async (title: string) => {
      await page.locator('[data-part="top-new"]').focus();
      await page.keyboard.press("Enter");
      const made = page.locator('[data-part="window-dialog"][data-ref="new"]');
      await expect(made.locator('[data-part="new-title"]')).toBeFocused();
      await page.keyboard.type(title);
      await page.keyboard.press("Enter");
      await expect(made).toHaveCount(0, { timeout: SLOW_MS });
      const shown = page.locator('[data-part="window-dialog"]');
      await expect(shown).toHaveCount(1);
      // What takes the focus from here on: it moves once, to where it ends.
      await page.evaluate(() => {
        const took: string[] = [];
        (window as { took?: string[] }).took = took;
        document.addEventListener("focusin", (event) => {
          if (event.target instanceof Element)
            took.push(event.target.getAttribute("data-part") ?? "");
        });
      });
      // Escape until the window closes: the first may leave a field the window put the focus in.
      await expect(async () => {
        await page.keyboard.press("Escape");
        await expect(shown).toHaveCount(0, { timeout: 500 });
      }).toPass({ timeout: SLOW_MS });
    };

    const here = `Wash the windows (${tag})`;
    await add(here);
    await expect.poll(() => focusedTitle(page)).toBe(here);
    expect(await page.evaluate(() => (window as { took?: string[] }).took)).not.toContain(
      "top-new",
    );

    await add(`Weed the beds (${tag}) #home`);
    await expect(page.locator('[data-part="top-new"]')).toBeFocused();
  });
});

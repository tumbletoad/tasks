// The frame as three columns: the side menu, the main view centred in the room the menu and the
// side panel leave, and the panel. The top field spans the main view and follows it; the panel's
// tabs stand in the title bar, where they take a press and the room beside them moves the app's
// window. Measured at 1,280, 1,920 and 3,440 px, with pictures in Sumi and Washi. Made-up text.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { atRest, controlsAt, eachTheme, inWindow, picture, showsSpace, signIn } from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

const panel = (page: Page): Locator => page.locator("aside[data-panel]");
const tabs = (page: Page): Locator => page.locator('[data-part="panel-tab"]');
const toggle = (page: Page): Locator => page.locator('[data-part="panel-toggle"]');
const menuButton = (page: Page): Locator => page.getByRole("button", { name: "Side menu" });
const sideMenu = (page: Page): Locator =>
  page.getByRole("navigation", { name: "Views and projects" });
const title = (page: Page, ref: string): Locator =>
  page.locator(`main li[data-task="${ref}"] [data-part="title"]`);

/**
 * Where the main view, the field's bar and the room between the side menu and the panel stand, and
 * how far the start group and the end group reach into the row.
 */
async function measure(page: Page) {
  return page.evaluate(() => {
    const span = (element: Element | null): { left: number; right: number } => {
      if (element === null) throw new Error("not drawn");
      const { left, right } = element.getBoundingClientRect();
      return { left, right };
    };
    const menu = document.querySelector("nav[aria-label]");
    const aside = document.querySelector('aside[data-panel="beside"]');
    return {
      room: {
        left: menu === null || !menu.checkVisibility() ? 0 : span(menu).right,
        right: aside === null ? document.documentElement.clientWidth : span(aside).left,
      },
      main: span(document.querySelector("main")),
      bar: span(document.querySelector("header > div")),
      start: span(document.querySelector('[data-part="side-menu"]')).right,
      end: span(document.querySelector('[data-slot="top-end"]')).left,
    };
  });
}

/**
 * The main view centred in its room, to the pixel, and the bar on its edges, but where the start
 * group or the end group stands over an edge: there the bar keeps 8 px from the group, no more.
 */
async function expectCentred(page: Page, at: string): Promise<void> {
  const { room, main, bar, start, end } = await measure(page);
  const say = `${at}: ${JSON.stringify({ room, main, bar, start, end })}`;
  expect(Math.abs(main.left - room.left - (room.right - main.right)), say).toBeLessThanOrEqual(1);
  expect(main.right - main.left, say).toBeGreaterThan(0);
  expect(Math.abs(bar.left - Math.max(main.left, start + 8)), say).toBeLessThanOrEqual(0.5);
  // Over the panel the end group is no bar's neighbour.
  const clear = end < room.right ? end - 8 : Infinity;
  expect(Math.abs(bar.right - Math.min(main.right, clear)), say).toBeLessThanOrEqual(0.5);
}

/** The page in `theme`, its colours done moving: what a picture shows. */
async function inTheme(page: Page, theme: string): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await atRest(page);
}

/**
 * Whether a press at `x`, `y` is the page's in the app's window, not a drag of the window. The window
 * takes each `no-drag` box whole, also where a scrolled row hides part of it.
 */
async function pressableAt(page: Page, x: number, y: number): Promise<boolean> {
  return page.evaluate(
    ({ px, py }) =>
      [...document.querySelectorAll("*")].some((element) => {
        if (getComputedStyle(element).getPropertyValue("-webkit-app-region") !== "no-drag") {
          return false;
        }
        const rect = element.getBoundingClientRect();
        return px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom;
      }),
    { px: x, py: y },
  );
}

/** Opens each of `refs` in the panel with a click on its title, the command key held. */
async function intoPanel(page: Page, refs: readonly string[]): Promise<void> {
  for (const ref of refs) {
    await title(page, ref).click({ modifiers: ["ControlOrMeta"] });
    await expect(tabs(page).and(page.locator(`[data-tab="${ref}"][data-shown]`))).toBeVisible({
      timeout: SLOW_MS,
    });
  }
}

/**
 * The worktop's list at `width` by 900 px, with tasks of the test's own in it, added before the page
 * opens: a row that arrives while the list shows moves those below it.
 */
async function worktop(
  page: Page,
  world: World,
  width: number,
  names: readonly string[],
): Promise<{ readonly tree: Tree; readonly refs: readonly string[] }> {
  const tree = world.tree;
  if (tree === undefined) throw new Error("the world has no tree space");
  const added =
    names.length === 0
      ? { tasks: [] }
      : ((await world.op(tree.id, "task.add", {
          tasks: names.map((name) => ({ title: name, under: tree.worktop.id })),
        })) as { tasks: readonly { ref: string }[] });
  const refs = added.tasks.map((task) => task.ref);
  await page.setViewportSize({ width, height: 900 });
  await signIn(page, world, `/s/${tree.id}/project/${tree.worktop.id}`);
  await showsSpace(page, tree.name);
  for (const ref of [tree.measure.ref, ...refs]) {
    await expect(title(page, ref)).toBeVisible({ timeout: SLOW_MS });
  }
  return { tree, refs };
}

test.describe("[A7.frame.e2e] the main view centred, the field over it, the panel's tabs in the title bar", () => {
  test("the main view stands centred in its room and the field spans it, with the panel open (half the room where both halves fit) and closed and the side menu shown and hidden, at every width and after a drag of the panel's edge", async ({
    page,
    tree: world,
  }) => {
    const { refs } = await worktop(page, world, 1920, ["Sand the oak edge"]);
    await intoPanel(page, refs);
    for (const width of [1280, 1920, 3440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const menu of ["shown", "hidden"] as const) {
        if ((await sideMenu(page).isVisible()) !== (menu === "shown"))
          await menuButton(page).click();
        await expect(sideMenu(page)).toBeVisible({ visible: menu === "shown" });
        for (const open of [true, false]) {
          if ((await panel(page).count()) > 0 !== open) await toggle(page).click();
          await expect(panel(page)).toHaveCount(open ? 1 : 0);
          if (open) await expect(panel(page)).toHaveAttribute("data-panel", "beside");
          // Where both halves fit, the panel takes half the room the side menu leaves.
          if (open && width >= 1920) {
            const { room } = await measure(page);
            expect(Math.abs(width - room.right - (width - room.left) / 2)).toBeLessThanOrEqual(1);
          }
          await expectCentred(page, `${String(width)}, menu ${menu}, panel ${String(open)}`);
        }
      }
    }
    await menuButton(page).click();
    await expect(sideMenu(page)).toBeVisible();

    await eachTheme(world, async (theme) => {
      for (const width of [3440, 1920, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        for (const open of [true, false]) {
          if ((await panel(page).count()) > 0 !== open) await toggle(page).click();
          await inTheme(page, theme);
          await picture(
            page,
            `frame-${theme}-${String(width)}-panel-${open ? "open" : "closed"}.png`,
          );
        }
      }
      await menuButton(page).click();
      await inTheme(page, theme);
      await picture(page, `frame-${theme}-1280-menu-hidden.png`);
      await menuButton(page).click();
    });

    // The panel's edge dragged wider, then narrower: the view and the field follow at each step.
    await page.setViewportSize({ width: 1920, height: 900 });
    await toggle(page).click();
    const edge = panel(page).locator('[role="separator"][data-side="start"]');
    const box = await edge.boundingBox();
    if (box === null) throw new Error("not drawn");
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    for (const dx of [-120, -240, 80]) {
      await page.mouse.move(box.x + box.width / 2 + dx, y);
      await expectCentred(page, `dragged ${String(dx)}`);
    }
    await page.mouse.up();
    await expectCentred(page, "let go");
  });

  test("the panel's tabs stand in the title bar, take a press there in the app's window, scroll when many, and leave room that moves the window and room for the system's controls", async ({
    page,
    tree: world,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only Chromium draws the app's window");
    await page.addInitScript(inWindow);
    const doors = Array.from({ length: 9 }, (_, n) => `Fit the cabinet door ${String(n + 1)}`);
    const { refs } = await worktop(page, world, 1920, ["Oil the worktop", ...doors]);
    const [first, ...many] = refs;
    if (first === undefined) throw new Error("no task");
    await intoPanel(page, [first]);
    // Windows' caption buttons at the row's end, 138 px.
    await controlsAt(page, { x: 0, width: 1920 - 138 });

    const strip = page.locator('[data-part="panel-tabs"]');
    const head = await strip.boundingBox();
    const field = await page.locator("header input").first().boundingBox();
    const body = await panel(page).locator('[data-part="panel-body"]').boundingBox();
    const end = await page.locator('[data-slot="top-end"]').boundingBox();
    if (head === null || field === null || body === null || end === null) {
      throw new Error("not drawn");
    }
    // In the field's row, and the panel's body right under it.
    expect(head.y).toBe(0);
    expect(Math.abs(head.y + head.height / 2 - (field.y + field.height / 2))).toBeLessThanOrEqual(
      1,
    );
    expect(body.y).toBeLessThanOrEqual(49);
    // The tabs, the end group, then the system's controls.
    expect(end.x + end.width).toBeLessThanOrEqual(1920 - 138 + 0.5);
    expect(head.x + head.width).toBeLessThanOrEqual(end.x);
    const tab = tabs(page).and(page.locator(`[data-tab="${first}"]`));
    const at = await tab.boundingBox();
    if (at === null) throw new Error("not drawn");
    expect(await pressableAt(page, at.x + 4, at.y + at.height / 2)).toBe(true);
    expect(await pressableAt(page, at.x + at.width / 2, at.y + at.height / 2)).toBe(true);
    // The rest of the row moves the window.
    expect(await pressableAt(page, (at.x + at.width + end.x) / 2, 24)).toBe(false);
    // A middle click on the tab closes it, as a browser's tab does.
    await tab.click({ button: "middle" });
    await expect(tab).toHaveCount(0);

    // Many tabs: the row scrolls, and room that moves the window stays before the end group.
    await intoPanel(page, many);
    expect(await strip.evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true);
    // The shown tab, the last, scrolled into sight.
    await expect
      .poll(() =>
        strip.evaluate(
          (row) =>
            (row.querySelector("[data-shown]")?.getBoundingClientRect().right ?? Infinity) <=
            row.getBoundingClientRect().right + 0.5,
        ),
      )
      .toBe(true);
    const full = await strip.boundingBox();
    const ending = await page.locator('[data-slot="top-end"]').boundingBox();
    if (full === null || ending === null) throw new Error("not drawn");
    expect(full.x + full.width).toBeLessThan(ending.x - 24);
    // Wherever the row is scrolled: a tab out of sight takes no room from the window.
    for (const part of [0, 0.5, 1]) {
      await strip.evaluate((row, at) => {
        row.scrollLeft = (row.scrollWidth - row.clientWidth) * at;
      }, part);
      expect(await pressableAt(page, ending.x - 12, 24), `scrolled ${String(part)}`).toBe(false);
    }
    await eachTheme(world, async (theme) => {
      await inTheme(page, theme);
      await picture(page, `frame-${theme}-tabs-windows-controls.png`);
    });
  });

  test("Tab from the field's last button reaches the panel's shown tab, and Shift+Tab comes back", async ({
    page,
    tree: world,
  }) => {
    const { refs } = await worktop(page, world, 1920, ["Glue the end grain"]);
    await intoPanel(page, refs);
    const last = page
      .locator("header", { has: page.locator('[data-part="top-new"]') })
      .getByRole("button")
      .last();
    await last.focus();
    await page.keyboard.press("Tab");
    await expect(tabs(page).and(page.locator("[data-shown]")).getByRole("tab")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(last).toBeFocused();
  });

  test("in a narrow window the panel takes the view's place with its tabs in the title bar, clear of the side menu's button; its search key gives the view back with the field", async ({
    page,
    tree: world,
  }) => {
    const { refs } = await worktop(page, world, 1920, ["Seal the sink cut-out"]);
    await intoPanel(page, refs);
    await page.setViewportSize({ width: 900, height: 900 });
    await expect(panel(page)).toHaveAttribute("data-panel", "cover");
    const button = await menuButton(page).boundingBox();
    const first = await tabs(page).first().boundingBox();
    const field = page.locator("header input").first();
    if (button === null || first === null) throw new Error("not drawn");
    expect(first.y + first.height).toBeLessThanOrEqual(48);
    expect(first.x).toBeGreaterThanOrEqual(button.x + button.width);
    // The field is the main view's, covered with it and out of reach.
    const shown = await field.boundingBox();
    if (shown === null) throw new Error("not drawn");
    expect(
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x ?? 0, y ?? 0)?.closest("header") === null,
        [shown.x + shown.width / 2, shown.y + shown.height / 2],
      ),
    ).toBe(true);
    // Its room moves the app's window.
    expect(await pressableAt(page, shown.x + shown.width / 2, shown.y + shown.height / 2)).toBe(
      false,
    );
    await eachTheme(world, async (theme) => {
      await inTheme(page, theme);
      await picture(page, `frame-${theme}-900-cover.png`);
    });
    // `/` searches in the main view: the panel goes, the field has the focus.
    await page.keyboard.press("/");
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator("header input").first()).toBeFocused();
  });

  test("a page's column to read stands in the middle of the main view, and the Library shares the view's width", async ({
    page,
    tree: world,
  }) => {
    const { tree } = await worktop(page, world, 1920, []);
    await signIn(page, world, `/s/${tree.id}/project/${tree.kitchen.id}/library`);
    const library = page.locator('main [data-part="library"]');
    await expect(library).toBeVisible({ timeout: SLOW_MS });
    const main = await page.locator("main").boundingBox();
    const shared = await library.boundingBox();
    if (main === null || shared === null) throw new Error("not drawn");
    expect(Math.abs(shared.x - main.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(shared.width - main.width)).toBeLessThanOrEqual(0.5);
    await library.getByRole("link", { name: tree.page }).first().click();
    const read = page.locator('main article[data-part="page"]');
    await expect(read).toBeVisible({ timeout: SLOW_MS });
    const column = await read.boundingBox();
    if (column === null) throw new Error("not drawn");
    expect(column.width).toBeLessThan(main.width);
    expect(
      Math.abs(column.x - main.x - (main.x + main.width - column.x - column.width)),
    ).toBeLessThanOrEqual(1);
  });
});

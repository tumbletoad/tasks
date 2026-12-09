// The top row in Chromium, Firefox and WebKit: the side menu's button, first after the skip link,
// and Ctrl+B (Cmd+B on a Mac) hide and show the menu on a wide window, also from a text field,
// whose text and caret the key leaves, and it stays as it was left after a reload; below 1,024 px
// the same button and key open and close the drawer. In the app's window Back and Forward move
// through the page's history, are dimmed where there is nowhere to go, and stay in reach over a
// task's window, which Back closes with what was typed in it kept, and the row keeps clear of the
// system's controls wherever they stand, with room for a title in the window's least width; a
// browser tab has its own.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  atRest,
  eachTheme,
  openRow,
  picture,
  expectWords,
  promptField,
  showsSpace,
  signIn,
  spaceSwitcher,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";
import { SCALES } from "../../apps/desktop/src/scale.ts";
import { leastWidth } from "../../apps/desktop/src/title-bar.ts";

const sideMenu = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const menuButton = (page: Page) => page.getByRole("button", { name: "Side menu" });
const back = (page: Page) => page.getByRole("button", { name: "Back", exact: true });
const forward = (page: Page) => page.getByRole("button", { name: "Forward", exact: true });

/** The app's window as the page meets it: a bridge that does nothing asked of it here. */
function inWindow(): void {
  Object.assign(globalThis, {
    ttasksDesktop: {
      signIn: () => undefined,
      restart: () => undefined,
      onOpen: () => undefined,
      onSettings: () => undefined,
      onNotOpened: () => () => undefined,
      scale: { steps: [1], now: () => 1, set: () => undefined, onChange: () => () => undefined },
      build: null,
    },
  });
}

/** The page in `theme`, its colours done moving: what a picture shows. */
async function shown(page: Page, theme: string): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await atRest(page);
}

/**
 * The system's controls where `area` says, in CSS pixels: the room the root's rule gives each end of
 * the row, with these values where the system's `titlebar-area-*` would stand.
 */
async function controlsAt(page: Page, area: { x: number; width: number }): Promise<void> {
  await page.evaluate((made) => {
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
    for (const name of ["--k-room-start", "--k-room-end"]) {
      const declared = rules
        .map((rule) => (rule instanceof CSSStyleRule ? rule.style.getPropertyValue(name) : ""))
        .find((value) => value.includes("titlebar-area"));
      if (declared === undefined) throw new Error(`no ${name} from titlebar-area-*`);
      const value = declared
        .replaceAll(/env\(titlebar-area-x[^)]*\)/g, `${String(made.x)}px`)
        .replaceAll(/env\(titlebar-area-width[^)]*\)/g, `${String(made.width)}px`);
      document.documentElement.style.setProperty(name, value);
    }
  }, area);
}

async function open(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
}

test.describe("[A5.3.3.e2e.top-row] the top row: the side menu's button and key, Back and Forward", () => {
  test("the button and Ctrl+B hide and show the side menu, also from the top field, and a reload keeps it hidden", async ({
    page,
    world,
  }) => {
    await open(page, world);
    await expect(sideMenu(page)).toBeVisible();
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "true");
    // A browser tab has its own Back and Forward.
    await expect(back(page)).toHaveCount(0);

    await menuButton(page).click();
    await expect(sideMenu(page)).toBeHidden();
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
    // The view takes the room, and the field stays clear of the button.
    const button = await menuButton(page).boundingBox();
    const field = await page.getByRole("textbox", { name: "New task" }).boundingBox();
    expect(button !== null && field !== null && field.x > button.x + button.width).toBe(true);
    await eachTheme(world, async (theme) => {
      await shown(page, theme);
      await picture(page, `top-row-menu-hidden-${theme}.png`);
    });

    await page.reload();
    await expect(page.getByRole("textbox", { name: "New task" })).toBeEnabled({ timeout: SLOW_MS });
    await expect(sideMenu(page)).toBeHidden();

    // The key is the page's in a text field: it neither types nor moves the caret.
    const top = page.getByRole("textbox", { name: "New task" });
    await top.fill("Water the plants");
    await top.evaluate((input: HTMLInputElement) => {
      input.setSelectionRange(5, 5);
      addEventListener("keydown", (event) => {
        if (event.key === "b") input.dataset.cancelled = String(event.defaultPrevented);
      });
    });
    await page.keyboard.press("ControlOrMeta+b");
    await expect(sideMenu(page)).toBeVisible();
    await expect(top).toHaveAttribute("data-cancelled", "true");
    await expect(top).toBeFocused();
    await expect(top).toHaveValue("Water the plants");
    expect(await top.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(5);
    await page.keyboard.press("ControlOrMeta+b");
    await expect(sideMenu(page)).toBeHidden();
    await menuButton(page).click();
    await expect(sideMenu(page)).toBeVisible();
  });

  test("the side menu's button comes right after the skip link, at every width", async ({
    page,
    world,
  }) => {
    await open(page, world);
    for (const width of [1440, 900, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.getByRole("link", { name: "Skip to the list" }).focus();
      await page.keyboard.press("Tab");
      await expect(menuButton(page)).toBeFocused();
    }
  });

  test("the tip of what the keyboard focuses comes, also when the page moves under a resting mouse", async ({
    page,
    world,
  }) => {
    await open(page, world);
    const tooltip = page.getByRole("tooltip", { includeHidden: true });
    await page.getByRole("link", { name: "Skip to the list" }).focus();
    await page.keyboard.press("Tab");
    await expect(tooltip).toContainText("Side menu");
    // The keyboard brings the focus to the button again, and before its tip comes the page moves
    // under the mouse, which tells of that with a `pointerover` on what is now under it (a menu
    // opening does that in Firefox).
    await page.evaluate(() => {
      const skip = document.querySelector<HTMLElement>("a[href='#main']");
      const button = document.querySelector<HTMLElement>('[data-part="side-menu"]');
      if (skip === null || button === null) throw new Error("no skip link or side menu button");
      skip.focus();
      button.focus();
      document
        .querySelector("main")
        ?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    });
    await expect(menuButton(page)).toBeFocused();
    await expect(tooltip).toContainText("Side menu");
  });

  test("below 1,024 px the button opens the drawer and, at the same place, closes it, and Ctrl+B does both", async ({
    page,
    world,
  }) => {
    await open(page, world);
    await page.setViewportSize({ width: 900, height: 700 });
    await expect(sideMenu(page)).toBeHidden();
    const box = await menuButton(page).boundingBox();
    if (box === null) throw new Error("The side menu's button is not on screen.");
    const drawer = page.locator("[data-drawer]");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(drawer).toBeVisible();
    await eachTheme(world, async (theme) => {
      await shown(page, theme);
      await picture(page, `top-row-drawer-${theme}.png`);
    });
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(drawer).toBeHidden();
    await menuButton(page).click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(drawer).toBeHidden();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(drawer).toBeVisible();
  });

  test("the button's tip, back with the focus after the drawer closes, never takes the click meant for the space switcher under it", async ({
    page,
    world,
  }) => {
    await open(page, world);
    await page.setViewportSize({ width: 900, height: 700 });
    await menuButton(page).click();
    await expect(page.locator("[data-drawer]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menuButton(page)).toBeFocused();
    await page.setViewportSize({ width: 1440, height: 900 });
    const tip = page.getByRole("tooltip", { includeHidden: true });
    await expect(tip).toHaveText(/^Side menu/);
    const switcher = spaceSwitcher(page, world.mira.name);
    const covered = await tip.boundingBox();
    const under = await switcher.boundingBox();
    expect(
      covered !== null && under !== null && covered.y + covered.height > under.y,
      "the tip stands over the switcher",
    ).toBe(true);
    await switcher.click();
    await expect(page.getByRole("link", { name: world.studio.name })).toBeVisible();
    await expect(tip).toBeHidden();
  });

  test("in the app's window Back and Forward move through the page's history, and Back closes a task's window", async ({
    page,
    world,
  }) => {
    await page.addInitScript(inWindow);
    await open(page, world);
    await expect(back(page)).toBeDisabled();
    await expect(forward(page)).toBeDisabled();

    await sideMenu(page)
      .getByRole("link", { name: /^Inbox/ })
      .click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(back(page)).toBeEnabled();
    await back(page).click();
    await expect(page).toHaveURL(/\/today$/);
    await expect(forward(page)).toBeEnabled();
    await forward(page).click();
    await expect(page).toHaveURL(/\/inbox$/);

    await sideMenu(page)
      .getByRole("link", { name: /^Today/ })
      .click();
    await expect(page).toHaveURL(/\/today$/);
    const ref = await page.locator("main li[data-task]").first().getAttribute("data-task");
    if (ref === null) throw new Error("Today shows no task.");
    const window = await openRow(page, ref);
    await eachTheme(world, async (theme) => {
      await shown(page, theme);
      await picture(page, `top-row-window-${theme}.png`);
    });
    // The key a browser on the page's system goes back with, also from the window's text field.
    const mac = await page.evaluate(() =>
      /mac/i.test(
        (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
          ?.platform ?? navigator.platform,
      ),
    );
    await page.keyboard.press(mac ? "Meta+[" : "Alt+ArrowLeft");
    await expect(window).toBeHidden({ timeout: SLOW_MS });

    // The buttons over the window do what the keys do, while the person types in it.
    await forward(page).click();
    await expect(window).toBeVisible();
    await promptField(window).click();
    await page.keyboard.type("Ask about the parking");
    await back(page).click();
    await expect(window).toBeHidden({ timeout: SLOW_MS });
    await forward(page).click();
    await expectWords(promptField(window), "Ask about the parking");
    await back(page).click();
    await expect(window).toBeHidden({ timeout: SLOW_MS });
    await expect(page).toHaveURL(/\/today$/);
  });

  test("in the app's window the row keeps clear of the system's controls, at either end or both", async ({
    page,
    world,
  }) => {
    await page.addInitScript(inWindow);
    await open(page, world);
    const width = 1200;
    await page.setViewportSize({ width, height: 800 });
    // Where each system puts its controls: a Mac's lights at the start, Windows' buttons at the
    // end, and a Linux desktop's at both.
    const systems = [
      { x: 92, width: width - 92 },
      { x: 0, width: width - 138 },
      { x: 70, width: width - 70 - 100 },
    ];
    for (const area of systems) {
      await controlsAt(page, area);
      const row = await page.evaluate(() => {
        const parts = [
          ...document.querySelectorAll(
            'header button, header input, [data-part="side-menu"], [data-part="back"], [data-part="forward"]',
          ),
        ]
          .map((part) => part.getBoundingClientRect())
          .filter((rect) => rect.width > 0);
        return {
          left: Math.min(...parts.map((rect) => rect.left)),
          right: Math.max(...parts.map((rect) => rect.right)),
        };
      });
      expect(row.left, JSON.stringify(area)).toBeGreaterThanOrEqual(area.x);
      expect(row.right, JSON.stringify(area)).toBeLessThanOrEqual(area.x + area.width);
    }
  });

  test("in the window's least width a title typed in the top field shows whole, at every scale", async ({
    page,
    world,
  }) => {
    await page.addInitScript(inWindow);
    await open(page, world);
    const field = page.getByRole("textbox", { name: "New task" });
    for (const scale of SCALES) {
      // The page's width in the least window at this scale, with Windows' caption buttons (138
      // points) at its end.
      const width = Math.floor(leastWidth(scale) / scale);
      await page.setViewportSize({ width, height: 600 });
      const area = { x: 0, width: width - 138 / scale };
      await controlsAt(page, area);
      await field.fill("Pay the rent");
      // The title's width in the field's font, and the room the field shows text in.
      const shows = await field.evaluate((input: HTMLInputElement) => {
        const style = getComputedStyle(input);
        const context = document.createElement("canvas").getContext("2d");
        if (context === null) throw new Error("no canvas");
        context.font = style.font;
        const px = (value: string) => parseFloat(value);
        return {
          title: Math.ceil(context.measureText(input.value).width),
          room: Math.floor(
            input.getBoundingClientRect().width -
              px(style.paddingInlineStart) -
              px(style.paddingInlineEnd) -
              px(style.borderInlineStartWidth) -
              px(style.borderInlineEndWidth),
          ),
        };
      });
      const at = `${String(scale)}: ${JSON.stringify(shows)}`;
      expect(shows.room, at).toBeGreaterThanOrEqual(100);
      expect(shows.title, at).toBeLessThanOrEqual(shows.room);
      await expect(page.getByRole("button", { name: "New task" })).toBeInViewport();
      const add = await page.getByRole("button", { name: "New task" }).boundingBox();
      // To the half pixel: the controls' width is a fraction at most scales.
      expect((add?.x ?? Infinity) + (add?.width ?? 0), at).toBeLessThanOrEqual(area.width + 0.5);
      await field.fill("");
    }
  });
});

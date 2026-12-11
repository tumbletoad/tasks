// Settings' search, Restore defaults and the window's scale, end to end in Chromium and Firefox
// against the real service: a word finds its setting on any page and leads to it, marked, its
// control in focus; no match says so and Escape clears; a page that differs from its defaults
// offers Restore, which puts the page back with Undo after it, and a page of things a person made
// never offers it; in TTasks's window (a stand-in for its bridge) the scale is a setting the keys
// change too, and in a browser the page says the browser's zoom is the scale.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, showsSpace, signIn, violations, watchViolations } from "./page.ts";
import type { World } from "./world.ts";

async function open(page: Page, world: World, section: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/settings/${section}`);
  await showsSpace(page, world.mira.name);
}

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
/** Where Settings is: the page named at the path's end, a heading. */
const where = (page: Page) =>
  settings(page).getByRole("navigation", { name: "Where it is" }).getByRole("heading");
const find = (page: Page) => page.getByRole("combobox", { name: "Search settings" });
const found = (page: Page) => page.getByRole("listbox", { name: "Settings found" });
const told = (page: Page) => settings(page).getByRole("status").first();
const restore = (page: Page) => settings(page).getByRole("button", { name: "Restore defaults" });
const keysSwitch = (page: Page) => page.getByRole("switch", { name: "Single-letter keys" });
const terminal = (page: Page) => page.getByRole("radiogroup", { name: "Open a task in" });
const scale = (page: Page) => page.getByRole("radiogroup", { name: "Scale" });
const toast = (page: Page) => page.getByRole("status", { name: "Notifications" });

/** Chooses a radio the way a person does: a press on its label (the radio itself is hidden). */
async function choose(group: ReturnType<Page["locator"]>, name: string): Promise<void> {
  await group.locator("label", { hasText: name }).click();
  await expect(group.getByRole("radio", { name: new RegExp(`^${name}`, "u") })).toBeChecked();
}

/**
 * TTasks's window as the page meets it: its bridge, with a scale the test reads and sets as the
 * window's keys would.
 */
function windowBridge(): void {
  const listeners = new Set<(scale: number) => void>();
  const asked = new Set<() => void>();
  const kept = { now: 1, set: [] as number[] };
  Object.assign(globalThis, {
    ttasksDesktop: {
      signIn: () => undefined,
      restart: () => undefined,
      onOpen: () => undefined,
      onSettings: (listener: () => void) => {
        asked.add(listener);
      },
      onNotOpened: () => () => undefined,
      scale: {
        steps: [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2],
        now: () => kept.now,
        set: (scale: number) => {
          kept.now = scale;
          kept.set.push(scale);
        },
        onChange: (listener: (scale: number) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    // The app menu's Settings…, or Command-comma.
    windowSettings: () => {
      for (const listener of asked) listener();
    },
    windowScale: {
      kept,
      key: (scale: number) => {
        kept.now = scale;
        for (const listener of listeners) listener(scale);
      },
    },
  });
}

interface WindowScale {
  readonly kept: { readonly now: number; readonly set: number[] };
  readonly key: (scale: number) => void;
}
const kept = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { windowScale: WindowScale }).windowScale.kept.now);

test.describe("[A7.3.12.settings.e2e.find] A word finds its setting on any page and leads to it", () => {
  test("words a person uses find the setting; Enter or a click goes there, marked and in focus", async ({
    page,
    world,
  }) => {
    await watchViolations(page);
    await open(page, world, "appearance");
    await expect(where(page)).toHaveText("Appearance");

    // `/` comes to the search while Settings is open, not to the view's search behind it.
    await page.keyboard.press("/");
    await expect(find(page)).toBeFocused();
    await page.keyboard.type("screen reader");
    // One match: the setting, and the page it is on.
    const option = found(page).getByRole("option");
    await expect(option).toHaveCount(1);
    await expect(option).toContainText("Single-letter keys");
    await expect(option).toContainText("Keyboard");
    await expect(told(page)).toHaveText("1 setting found.");
    await page.keyboard.press("Enter");

    await expect(where(page)).toHaveText("Keyboard");
    await expect(keysSwitch(page)).toBeFocused();
    const single = settings(page).locator('[data-setting="single-keys"]');
    await expect(single).toHaveAttribute("data-found", "");
    // The query is gone and the sections are back.
    await expect(find(page)).toHaveValue("");
    await expect(settings(page).getByRole("navigation", { name: "Settings" })).toBeVisible();
    expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
    // The mark stays until the person does something.
    await page.keyboard.press("Tab");
    await expect(single).not.toHaveAttribute("data-found");

    // The arrows choose among several; a click goes to one too.
    await find(page).fill("key");
    await expect(found(page).getByRole("option")).toHaveCount(2);
    await page.keyboard.press("ArrowDown");
    await expect(find(page)).toHaveAttribute(
      "aria-activedescendant",
      (await found(page).getByRole("option").nth(1).getAttribute("id")) ?? "",
    );
    await find(page).fill("dark");
    await found(page)
      .getByRole("option", { name: /^Theme/u })
      .click();
    await expect(where(page)).toHaveText("Appearance");
    await expect(page.getByRole("radio", { name: /^System/u })).toBeFocused();
    expect(await violations(page)).toEqual([]);
  });

  test("no match says so calmly; Escape clears the query, and a second Escape closes Settings", async ({
    page,
    world,
  }) => {
    await open(page, world, "terminal");
    await find(page).fill("zzz");
    await expect(settings(page)).toContainText("No setting matches “zzz”.");
    await expect(told(page)).toHaveText("No setting matches.");
    await expect(find(page)).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await expect(find(page)).toHaveValue("");
    await expect(settings(page)).toBeVisible();
    await expect(settings(page).getByRole("navigation", { name: "Settings" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings(page)).toHaveCount(0);
  });
});

test.describe("[A7.3.12.settings.e2e.restore] Restore puts a changed page back, Undo returns the change, and a page of things made has none", () => {
  test("Keyboard: Restore shows only while the setting differs, puts it back, and Undo returns it", async ({
    page,
    world,
  }) => {
    try {
      await open(page, world, "keyboard");
      await expect(keysSwitch(page)).toBeChecked();
      await expect(restore(page)).toHaveCount(0);
      await keysSwitch(page).click({ force: true });
      await expect(keysSwitch(page)).not.toBeChecked();

      await restore(page).click();
      await expect(keysSwitch(page)).toBeChecked();
      await expect(restore(page)).toHaveCount(0);
      // Focus stays in Settings, on the page's name.
      await expect(where(page)).toBeFocused();
      await expect(toast(page)).toContainText("Keyboard: defaults restored");
      await toast(page).getByRole("button", { name: "Undo" }).click();
      await expect(keysSwitch(page)).not.toBeChecked();
      await expect(restore(page)).toBeVisible();
      // Kept by the service: a reload shows it.
      await page.reload();
      await showsSpace(page, world.mira.name);
      await expect(keysSwitch(page)).not.toBeChecked();
      await expect(restore(page)).toBeVisible();
    } finally {
      await world.machine("ui.single_keys", null);
    }
  });

  test("Terminal: a chosen terminal goes back to this machine's default, and Undo chooses it again", async ({
    page,
    world,
  }) => {
    await open(page, world, "terminal");
    await expect(restore(page)).toHaveCount(0);
    try {
      await choose(terminal(page), "kitty");
      await restore(page).click();
      await expect(
        terminal(page).getByRole("radio", { name: "This computer's default" }),
      ).toBeChecked();
      await expect(restore(page)).toHaveCount(0);
      await toast(page).getByRole("button", { name: "Undo" }).click();
      await expect(terminal(page).getByRole("radio", { name: "kitty" })).toBeChecked();
    } finally {
      await choose(terminal(page), "This computer's default");
    }
  });

  test("on a phone the list of pages offers no Restore: the page it would restore is not in sight", async ({
    page,
    world,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await world.machine("ui.single_keys", false);
      await signIn(page, world, `/s/${world.mira.id}/settings/keyboard`);
      await expect(restore(page)).toBeVisible();
      await settings(page).getByRole("button", { name: "Settings" }).click();
      await expect(settings(page).getByRole("link", { name: "Keyboard" })).toBeVisible();
      await expect(restore(page)).toBeHidden();
    } finally {
      await world.machine("ui.single_keys", null);
    }
  });

  test("agent apps, phones, effort levels, readable files and backups never offer it", async ({
    page,
    world,
  }) => {
    await open(page, world, "apps");
    for (const name of ["Agent apps", "Phones", "Effort levels", "Readable files", "Backups"]) {
      await settings(page).getByRole("link", { name }).click();
      await expect(where(page)).toHaveText(name);
      await expect(settings(page).locator('[data-part="window-main"]')).not.toBeEmpty();
      await expect(restore(page)).toHaveCount(0);
    }
  });
});

test.describe("[A7.3.12.settings.e2e.restore] Undo returns only what Restore changed", () => {
  test("Restore with only the theme changed, a scale chosen after it: Undo brings the theme back and keeps the scale", async ({
    browser,
    world,
  }) => {
    const context = await browser.newContext();
    await context.addInitScript(windowBridge);
    const page = await context.newPage();
    try {
      await open(page, world, "appearance");
      await choose(page.getByRole("radiogroup", { name: "Theme" }), "Washi");
      await restore(page).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
      await choose(scale(page), "125%");
      await toast(page).getByRole("button", { name: "Undo" }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "washi");
      await expect(scale(page).getByRole("radio", { name: "125%" })).toBeChecked();
      expect(await kept(page)).toBe(1.25);
    } finally {
      await world.machine("ui.theme", null);
      await context.close();
    }
  });
});

test.describe("[A7.3.12.settings.e2e.scale] The scale: a setting in TTasks's window, the browser's own zoom in a browser", () => {
  test("in a browser, Appearance says the browser's zoom is the scale and offers no control; its words find it", async ({
    page,
    world,
  }) => {
    await open(page, world, "terminal");
    await find(page).fill("browser zoom");
    await page.keyboard.press("Enter");
    await expect(where(page)).toHaveText("Appearance");
    const explained = settings(page).getByRole("group", { name: "Scale" });
    await expect(explained).toContainText("In a browser its own zoom scales the page");
    await expect(explained).toBeFocused();
    await expect(scale(page)).toHaveCount(0);
  });

  test("in the window: the control and the keys set one scale, Restore puts it and the theme back, and Undo returns both", async ({
    browser,
    world,
  }) => {
    const context = await browser.newContext();
    await context.addInitScript(windowBridge);
    const page = await context.newPage();
    try {
      await open(page, world, "appearance");
      await expect(scale(page).getByRole("radio", { name: "100%" })).toBeChecked();
      await expect(restore(page)).toHaveCount(0);

      await choose(scale(page), "125%");
      expect(await kept(page)).toBe(1.25);
      await choose(page.getByRole("radiogroup", { name: "Theme" }), "Washi");

      // The window's keys: the control follows, and the percent shows briefly.
      await page.evaluate(() => {
        (globalThis as unknown as { windowScale: WindowScale }).windowScale.key(1.5);
      });
      await expect(scale(page).getByRole("radio", { name: "150%" })).toBeChecked();
      await expect(toast(page)).toContainText("Scale 150%");

      await restore(page).click();
      await expect(scale(page).getByRole("radio", { name: "100%" })).toBeChecked();
      expect(await kept(page)).toBe(1);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
      await expect(restore(page)).toHaveCount(0);
      await toast(page).getByRole("button", { name: "Undo" }).click();
      await expect(scale(page).getByRole("radio", { name: "150%" })).toBeChecked();
      expect(await kept(page)).toBe(1.5);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "washi");

      // A key after a Restore leaves its Undo in place: the window shows the scale anyway.
      await restore(page).click();
      await expect(toast(page).getByRole("button", { name: "Undo" })).toBeVisible();
      await page.evaluate(() => {
        (globalThis as unknown as { windowScale: WindowScale }).windowScale.key(1.25);
      });
      await expect(scale(page).getByRole("radio", { name: "125%" })).toBeChecked();
      await expect(toast(page).getByRole("button", { name: "Undo" })).toBeVisible();
    } finally {
      await world.machine("ui.theme", null);
      await context.close();
    }
  });
});

test.describe("[A7.3.12.settings.e2e.menu] The window's Settings… opens Settings over the view", () => {
  test("from a view it opens Settings over it; again while open it stays where it is; closed, the view is as it was", async ({
    browser,
    world,
  }) => {
    const context = await browser.newContext();
    await context.addInitScript(windowBridge);
    const page = await context.newPage();
    const menu = () =>
      page.evaluate(() => {
        (globalThis as unknown as { windowSettings: () => void }).windowSettings();
      });
    try {
      await signIn(page, world, `/s/${world.mira.id}/open`);
      await showsSpace(page, world.mira.name);
      await expect(settings(page)).toHaveCount(0);

      await menu();
      await expect(settings(page)).toBeVisible();
      await expect(where(page)).toHaveText("Appearance");
      await expect(page).toHaveURL(/\/open\?settings=$/);
      await settings(page).getByRole("link", { name: "Keyboard" }).click();
      await expect(where(page)).toHaveText("Keyboard");

      await menu();
      await expect(where(page)).toHaveText("Keyboard");

      await page.keyboard.press("Escape");
      await expect(settings(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/open$/);
    } finally {
      await context.close();
    }
  });
});

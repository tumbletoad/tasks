// Settings and the keyboard end to end, in Chromium and Firefox, against the real
// service process: the theme is this machine's, so a second tab and a fresh browser profile
// follow it; Open's terminal is chosen among those found and goes back to the default; the keys
// work where they should and never where a person types; the sheet lists what works; the
// single-letter setting takes the single keys away; the tooltip shows on hover and on keyboard
// focus; Settings is a window over the view with an address of its own. The service's detection
// sees the same two terminals on every OS (serve-entry.ts).
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  quickAdd,
  answerOf,
  axeFound,
  eachTheme,
  insetFromHeader,
  picture,
  showsSpace,
  signIn,
  violations,
  watchViolations,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

async function open(page: Page, world: World, path: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}${path}`);
  await showsSpace(page, world.mira.name);
}

const html = (page: Page) => page.locator("html");
const theme = (page: Page) => page.getByRole("radiogroup", { name: "Theme" });
const terminal = (page: Page) => page.getByRole("radiogroup", { name: "Open a task in" });
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const sections = (page: Page) =>
  settings(page).getByRole("navigation", { name: "Settings" }).getByRole("link");
/** The page Settings shows: its name at the path's end, a heading. */
const heading = (page: Page) =>
  settings(page).getByRole("navigation", { name: "Where it is" }).getByRole("heading");
const keysSwitch = (page: Page) => page.getByRole("switch", { name: "Single-letter keys" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Keyboard shortcuts" });
const newTitle = (page: Page) =>
  page.locator('[data-part="window-dialog"][data-ref="new"] [data-part="new-title"]');
const searchField = (page: Page) => page.getByRole("textbox", { name: "Search" });

/** Chooses a radio the way a person does: a press on its label (the radio itself is hidden). */
async function choose(group: ReturnType<Page["locator"]>, name: string): Promise<void> {
  await group.locator("label", { hasText: name }).click();
  await expect(group.getByRole("radio", { name: new RegExp(`^${name}`, "u") })).toBeChecked();
}

/** Focus on the page itself, outside every field. */
async function rest(page: Page): Promise<void> {
  await page.locator("main").focus();
}

test.describe("[A7.3.12.m5-11.e2e.theme] The theme is this machine's: every tab and browser here follows it", () => {
  test("a choice shows at once, a second tab follows live, and a fresh profile paints it first", async ({
    page,
    browser,
    world,
  }) => {
    try {
      await watchViolations(page);
      // The theme is the machine's: this test starts from the default, whatever ran before it.
      await world.machine("ui.theme", null);
      await open(page, world, "/settings");
      await expect(html(page)).toHaveAttribute("data-theme", "system");
      const second = await page.context().newPage();
      await second.goto(`${world.origin}/s/${world.mira.id}/today`);
      await showsSpace(second, world.mira.name);

      await choose(theme(page), "Washi");
      await expect(html(page)).toHaveAttribute("data-theme", "washi");
      // The other tab follows without a reload.
      await expect(html(second)).toHaveAttribute("data-theme", "washi", { timeout: SLOW_MS });

      // A fresh browser profile: its first paint is already Washi, before any script ran.
      const fresh = await browser.newContext();
      try {
        const other = await fresh.newPage();
        const response = await signIn(other, world, `/s/${world.mira.id}/today`);
        expect(await response?.text()).toContain('data-theme="washi"');
        await showsSpace(other, world.mira.name);
        await expect(html(other)).toHaveAttribute("data-theme", "washi");
        await choose(theme(page), "System");
        await expect(html(other)).toHaveAttribute("data-theme", "system", { timeout: SLOW_MS });
        await expect(html(second)).toHaveAttribute("data-theme", "system", { timeout: SLOW_MS });
      } finally {
        await fresh.close();
      }
      await choose(theme(page), "Sumi");
      await expect(html(second)).toHaveAttribute("data-theme", "sumi", { timeout: SLOW_MS });
      expect(await violations(page)).toEqual([]);
    } finally {
      await world.machine("ui.theme", null);
    }
  });
});

test.describe("[A7.3.12.m5-11.e2e.terminal] Open's terminal: which one and why, another one found here, and back to the default", () => {
  test("Settings says which terminal Open uses and why, takes another found here, and goes back to the default", async ({
    page,
    world,
  }) => {
    await open(page, world, "/settings/terminal");
    const group = terminal(page);
    await expect(group.getByRole("radio")).toHaveCount(3);
    await expect(group.getByRole("radio", { name: "This computer's default" })).toBeChecked();
    await expect(group).toContainText("Open uses Ghostty: the first one found.");
    try {
      await choose(group, "kitty");
      await expect(group).toContainText("Open uses kitty: chosen here.");
      // Kept by the service: a reload, and another tab, show it.
      await page.reload();
      await showsSpace(page, world.mira.name);
      await expect(terminal(page).getByRole("radio", { name: "kitty" })).toBeChecked();
      await picture(page, "terminal-kitty-1440.png");
    } finally {
      await choose(terminal(page), "This computer's default");
    }
    await expect(terminal(page)).toContainText("Open uses Ghostty: the first one found.");
  });

  test("the page reads the terminal again on focus; that answer, older than kitty's, leaves kitty chosen", async ({
    page,
    world,
  }) => {
    await open(page, world, "/settings/terminal");
    const group = terminal(page);
    await expect(group.getByRole("radio", { name: "This computer's default" })).toBeChecked();
    // The next read reaches the service before the choice, and its answer comes after it.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let read: () => void = () => undefined;
    const reached = new Promise<void>((resolve) => {
      read = resolve;
    });
    await page.route("**/api/v1/machine/terminal", async (route) => {
      if (route.request().postData()?.includes('"app"') === true) {
        await route.continue();
        return;
      }
      const response = await answerOf(route);
      read();
      await held;
      await route.fulfill({ response }).catch(() => undefined);
    });
    try {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await reached;
      await choose(group, "kitty");
      await expect(group).toContainText("Open uses kitty: chosen here.");
      const late = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/machine/terminal") &&
          r.request().postData()?.includes('"app"') !== true,
      );
      release();
      await late;
      await expect(group.getByRole("radio", { name: "kitty" })).toBeChecked();
      await expect(group).toContainText("Open uses kitty: chosen here.");
    } finally {
      release();
      await page.unrouteAll({ behavior: "wait" });
      await choose(terminal(page), "This computer's default");
    }
  });
});

test.describe("[A7.3.12.m5-11.e2e.keys] The keys: each where it works, never where a person types", () => {
  test("n opens the new task's window, / and Ctrl+K reach the search, ? the sheet, and none fires while typing, composing or with Alt", async ({
    page,
    world,
  }) => {
    await open(page, world, "/inbox");
    const mod = process.platform === "darwin" ? "Meta" : "Control";

    // n: a new task's window, from anywhere outside a field.
    await rest(page);
    await page.keyboard.press("n");
    await expect(newTitle(page)).toBeFocused();
    // Typed into a field, n, / and ? are text.
    await page.keyboard.type("n/?");
    await expect(newTitle(page)).toHaveValue("n/?");
    await expect(page).toHaveURL(/\/inbox$/u);
    await expect(sheet(page)).toHaveCount(0);
    await newTitle(page).fill("");
    await page.keyboard.press("Escape");
    await expect(newTitle(page)).toHaveCount(0);

    // Ctrl+K searches from inside the quick add; its draft waits there.
    const field = await quickAdd(page);
    await field.fill("n/?");
    await page.keyboard.press(`${mod}+k`);
    await expect(searchField(page)).toBeFocused();
    await page.keyboard.type("lease");
    await expect(page).toHaveURL(/\/search$/u);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/inbox$/u);
    await quickAdd(page);
    await expect(field).toHaveValue("n/?");
    await field.fill("");

    // / from the page goes to the search.
    await rest(page);
    await page.keyboard.press("/");
    await expect(searchField(page)).toBeFocused();
    await expect(page).toHaveURL(/\/inbox$/u);

    // A composition, or Alt held: nothing.
    await rest(page);
    for (const init of [
      { key: "n", isComposing: true },
      { key: "n", keyCode: 229 },
      { key: "n", altKey: true },
      { key: "?", altKey: true },
    ]) {
      await page.evaluate((event) => {
        document
          .getElementById("main")
          ?.dispatchEvent(
            new KeyboardEvent("keydown", { ...event, bubbles: true, cancelable: true }),
          );
      }, init);
    }
    await expect(page.locator("main")).toBeFocused();
    await expect(sheet(page)).toHaveCount(0);

    // ?: the sheet, with what works in this view; Escape closes it.
    await page.keyboard.press("?");
    await expect(sheet(page)).toBeVisible();
    for (const heading of ["Anywhere", "On a task", "In the top field"]) {
      await expect(sheet(page).getByRole("heading", { name: heading })).toBeVisible();
    }
    await expect(sheet(page).locator('[data-action="new"]')).toHaveText("n");
    await expect(sheet(page).locator('[data-action="search"]')).toContainText("/");
    // Inside the sheet, the page's keys wait.
    await page.keyboard.press("n");
    await expect(newTitle(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
  });

  test("with single-letter keys off, no single key fires, chords still do, and the sheet says so", async ({
    page,
    world,
  }) => {
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    try {
      await open(page, world, "/settings/keyboard");
      await expect(keysSwitch(page)).toBeChecked();
      await page.locator("label", { hasText: "Single-letter keys" }).click();
      await expect(keysSwitch(page)).not.toBeChecked();
      await page.goto(`${world.origin}/s/${world.mira.id}/inbox`);
      await showsSpace(page, world.mira.name);
      // The field's hint names the key that searches now.
      await expect(page.locator("header kbd")).toHaveText(/Ctrl K|⌘ K/u);
      await expect(searchField(page)).toHaveAttribute("aria-keyshortcuts", /^(Control|Meta)\+K$/u);
      await rest(page);
      // g and a view's letter first: after "/", Firefox's quick find takes the keys.
      for (const key of ["g", "o", "n", "/", "?", "j"]) await page.keyboard.press(key);
      // Nothing of the page's took a key: no field, no row, no sheet. Where the focus is now is the
      // browser's: "/" is its own again, and Firefox's quick find moves to a link that matches.
      await expect(page.locator("header :focus, main :focus")).toHaveCount(0);
      await expect(page).toHaveURL(/\/inbox$/u);
      await expect(sheet(page)).toHaveCount(0);
      await page.keyboard.press(`${mod}+k`);
      await expect(searchField(page)).toBeFocused();
      await page.keyboard.press("Escape");

      // The sheet, from Settings: no single key on it, and where to turn them on.
      await page.goto(`${world.origin}/s/${world.mira.id}/settings/keyboard`);
      await showsSpace(page, world.mira.name);
      await page.getByRole("button", { name: "Show every key" }).click();
      await expect(sheet(page)).toContainText("Single-letter keys are off.");
      await expect(sheet(page).locator('[data-action="new"]')).toHaveCount(0);
      await expect(sheet(page).locator('[data-action="search"]')).not.toContainText("/");
      await expect(sheet(page).locator('[data-action="go-open"]')).toHaveCount(0);
      await expect(sheet(page).getByRole("group", { name: "Go to" })).toHaveCount(0);
      await picture(page, "sheet-keys-off-1440.png");
      await sheet(page).getByRole("link", { name: "Turn them on in Settings" }).click();
      await expect(sheet(page)).toHaveCount(0);
      await expect(heading(page)).toHaveText("Keyboard");
      await page.locator("label", { hasText: "Single-letter keys" }).click();
      await expect(keysSwitch(page)).toBeChecked();
      await page.keyboard.press("Escape");
      await expect(settings(page)).toHaveCount(0);
      await rest(page);
      await page.keyboard.press("n");
      await expect(newTitle(page)).toBeFocused();
    } finally {
      await world.machine("ui.single_keys", null);
    }
  });

  test("the tooltip shows after the mouse rests and at once on keyboard focus, and Escape closes it", async ({
    page,
    world,
  }) => {
    await watchViolations(page);
    await open(page, world, "/inbox");
    const gear = page.getByRole("link", { name: "Settings" });
    const tip = page.getByRole("tooltip", { includeHidden: true });
    await gear.hover();
    await expect(tip).toHaveText("Settings");
    // Escape closes a label the mouse brought, and nothing else.
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await expect(page).toHaveURL(/\/inbox$/u);
    await page.mouse.move(600, 600);
    await gear.hover();
    await expect(tip).toHaveText("Settings");
    await page.mouse.move(600, 600);
    await expect(tip).toHaveCount(0);
    // By keyboard: the field's mode button carries a label too.
    await searchField(page).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Quick add" })).toBeFocused();
    await expect(tip).toHaveText("Quick add");
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Quick add" })).toBeFocused();
    await expect(page).toHaveURL(/\/inbox$/u);
    // The label is placed under the strict CSP without an inline style the policy blocks.
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("[A7.3.12.m5-11.e2e.screens] Settings and the sheet in both themes, wide and narrow", () => {
  test("each section of Settings and the shortcut sheet in Sumi and Washi at 1,440 and 390 px, axe clean, no sideways scroll", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (name) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await open(page, world, "/inbox");
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await page.goto(`${world.origin}/s/${world.mira.id}/inbox?settings=`);
          await expect(settings(page)).toBeVisible({ timeout: SLOW_MS });
          if (width === 390) {
            // A phone's Settings starts at the list.
            await expect(heading(page)).toBeHidden();
            await picture(page, `settings-list-${name}-390.png`);
          }
          for (const section of await sections(page).all()) {
            const label = (await section.textContent()) ?? "";
            await section.click();
            await expect(heading(page)).toHaveText(label);
            await expect(settings(page).locator('[data-part^="settings-"]')).toBeVisible();
            await expect(settings(page).locator('[aria-busy="true"]')).toHaveCount(0, {
              timeout: SLOW_MS,
            });
            expect(await sideScroll(page), `sideways scroll at ${String(width)} px`).toBe(0);
            expect(
              await axeFound(page, ['[data-part="window-dialog"]']),
              `axe on ${label} in ${name}`,
            ).toEqual([]);
            const file = label.toLowerCase().replaceAll(" ", "-");
            await picture(page, `settings-${file}-${name}-${String(width)}.png`);
            if (width === 390)
              await settings(page).getByRole("button", { name: "Settings" }).click();
          }
          await page.goto(`${world.origin}/s/${world.mira.id}/inbox?settings=keyboard`);
          await page.getByRole("button", { name: "Show every key" }).click();
          await expect(sheet(page)).toBeVisible();
          await picture(page, `sheet-${name}-${String(width)}.png`);
          expect(await axeFound(page, ['[role="dialog"]']), "axe on the sheet").toEqual([]);
          await page.keyboard.press("Escape");
          await expect(sheet(page)).toHaveCount(0);
        }
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("[A7.3.12.m5-11.e2e.inset] Every section of Settings stands at one inset, flush with its header", () => {
  test("on each section at 1,440 and 390 px, a line starts where the header's path does, or under a control's words", async ({
    page,
    world,
  }) => {
    await open(page, world, "/inbox");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(`${world.origin}/s/${world.mira.id}/inbox?settings=`);
      const names = await settings(page)
        .locator("[data-section]")
        .evaluateAll((links) => links.map((link) => link.getAttribute("data-section") ?? ""));
      expect(names.length).toBeGreaterThan(5);
      for (const name of names) {
        await page.goto(`${world.origin}/s/${world.mira.id}/inbox?settings=${name}`);
        const content = settings(page).locator(`[data-part="settings-${name}"]`);
        await expect(content).toBeVisible({ timeout: SLOW_MS });
        await expect(settings(page).locator('[aria-busy="true"]')).toHaveCount(0, {
          timeout: SLOW_MS,
        });
        const inset = await insetFromHeader(content);
        const where = `${name} at ${String(width)} px`;
        expect(Math.abs(inset.first), `the first line of ${where}`).toBeLessThanOrEqual(1);
        expect(inset.apart, `lines of ${where} apart from the header`).toEqual([]);
      }
    }
  });
});

test.describe("[A7.3.12.m5-11.e2e.theme-cards] Appearance offers System, Washi and Sumi as cards, System by default", () => {
  test("each theme is a card drawn in its own colours, System chosen by default on a light and a dark machine, axe clean", async ({
    page,
    world,
  }) => {
    await world.machine("ui.theme", null);
    await open(page, world, "/inbox");
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.goto(`${world.origin}/s/${world.mira.id}/inbox?settings=appearance`);
        await expect(heading(page)).toHaveText("Appearance", { timeout: SLOW_MS });
        const radios = theme(page).getByRole("radio");
        await expect(radios).toHaveCount(3);
        for (const [at, value] of ["system", "washi", "sumi"].entries()) {
          await expect(radios.nth(at)).toHaveAttribute("value", value);
        }
        await expect(theme(page).getByRole("radio", { name: /^System/u })).toBeChecked();
        expect(await sideScroll(page)).toBe(0);
        expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
        await picture(page, `settings-appearance-system-${scheme}-${String(width)}.png`);
      }
    }
  });
});

async function sideScroll(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test.describe("[A7.3.12.m5-11.e2e.window] Settings is a window over the view, with an address of its own", () => {
  test("from the gear over the view, a section by the list, saved at once, Back, Forward and a reload, and a link to a section", async ({
    page,
    world,
  }) => {
    try {
      await watchViolations(page);
      await open(page, world, "/inbox");
      const gear = page.getByRole("link", { name: "Settings" });
      await gear.click();
      await expect(settings(page)).toBeVisible();
      await expect(page).toHaveURL(/\/inbox\?settings=$/u);
      await expect(heading(page)).toHaveText("Appearance");
      // The view stays under it.
      await expect(page.locator("main")).toBeAttached();

      await sections(page).filter({ hasText: "Keyboard" }).click();
      await expect(page).toHaveURL(/\/inbox\?settings=keyboard$/u);
      await expect(heading(page)).toHaveText("Keyboard");
      await page.locator("label", { hasText: "Single-letter keys" }).click();
      await expect(keysSwitch(page)).not.toBeChecked();

      // Back closes it; Forward opens it again at the section; a reload shows it.
      await page.goBack();
      await expect(settings(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/inbox$/u);
      await page.goForward();
      await expect(heading(page)).toHaveText("Keyboard");
      await page.reload();
      await showsSpace(page, world.mira.name);
      await expect(heading(page)).toHaveText("Keyboard");
      // The change was saved: it is there after closing and opening again.
      await expect(keysSwitch(page)).not.toBeChecked();
      await settings(page).getByRole("button", { name: "Close" }).click();
      await expect(settings(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/inbox$/u);
      await gear.click();
      await sections(page).filter({ hasText: "Keyboard" }).click();
      await expect(keysSwitch(page)).not.toBeChecked();

      // A link to a section, and the older address, open it over a view; Back lands on the view.
      await page.goto(`${world.origin}/s/${world.mira.id}/settings/phones`);
      await expect(heading(page)).toHaveText("Phones", { timeout: SLOW_MS });
      await expect(page).toHaveURL(/\/today\?settings=phones$/u);
      await page.goBack();
      await expect(settings(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/today$/u);
      await page.goto(`${world.origin}/s/${world.mira.id}/blocked?settings=levels`);
      await expect(heading(page)).toHaveText("Effort levels", { timeout: SLOW_MS });
      await settings(page).getByRole("button", { name: "Close" }).click();
      await expect(page).toHaveURL(/\/blocked$/u);
      expect(await violations(page)).toEqual([]);
    } finally {
      await world.machine("ui.single_keys", null);
    }
  });

  test("by keyboard: the list is one stop with the arrows in it, Escape closes a menu first, then the window, and focus returns to the gear", async ({
    page,
    world,
  }) => {
    await open(page, world, "/inbox");
    const gear = page.getByRole("link", { name: "Settings" });
    await gear.focus();
    await page.keyboard.press("Enter");
    await expect(heading(page)).toBeFocused();

    const current = sections(page).and(page.locator('[aria-current="page"]'));
    await current.focus();
    await expect(current).toHaveText("Appearance");
    await page.keyboard.press("ArrowDown");
    await expect(sections(page).filter({ hasText: "Keyboard" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(sections(page).filter({ hasText: "About" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(sections(page).filter({ hasText: "Readable files" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(heading(page)).toHaveText("Readable files");
    await expect(page).toHaveURL(/\?settings=files$/u);
    // One stop: Tab from the list goes on to the header's Close.
    await current.focus();
    await page.keyboard.press("Tab");
    await expect(settings(page).getByRole("button", { name: "Close" })).toBeFocused();

    // Escape closes what is open over it first: the sheet of keys, from Keyboard.
    await sections(page).filter({ hasText: "Keyboard" }).click();
    await page.getByRole("button", { name: "Show every key" }).click();
    await expect(sheet(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    await expect(settings(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/inbox$/u);
    await expect(gear).toBeFocused();
  });

  test("one window at a time: Settings takes the place of a task's window, and a new task's words survive it", async ({
    page,
    world,
  }) => {
    const windows = page.locator('[data-part="window-dialog"]');
    const ref = world.task.ref;
    // A link that names a task and Settings shows Settings alone; closing it shows the task's window.
    await open(page, world, "/today");
    await page.goto(`${world.origin}/s/${world.mira.id}/today?task=${ref}&settings=keyboard`);
    await expect(heading(page)).toHaveText("Keyboard", { timeout: SLOW_MS });
    await expect(windows).toHaveCount(1);
    await settings(page).getByRole("button", { name: "Close" }).click();
    await expect(page.locator(`[data-part="window-dialog"][data-ref="${ref}"]`)).toBeVisible();
    await expect(settings(page)).toHaveCount(0);

    // A new task being written: its words are there again after Settings opened and closed.
    await open(page, world, "/inbox");
    await page.locator('[data-part="top-new"]').click();
    const title = page.locator('[data-window][data-ref="new"] [data-part="new-title"]');
    const words = `Words kept through Settings (${test.info().project.name})`;
    await title.fill(words);
    await page.goto(`${world.origin}/s/${world.mira.id}/inbox?settings=appearance`);
    await expect(heading(page)).toHaveText("Appearance", { timeout: SLOW_MS });
    await expect(windows).toHaveCount(1);
    await settings(page).getByRole("button", { name: "Close" }).click();
    await expect(settings(page)).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(title).toHaveValue(words);
  });

  test("a description typed in Effort levels is kept when Back closes Settings with the field still focused", async ({
    page,
    world,
  }) => {
    // Each browser edits a level of its own: the two may run at once against the one world.
    const at = test.info().project.name === "chromium" ? 0 : 1;
    const about = () => settings(page).locator('[data-part="level-about"]').nth(at);
    await open(page, world, "/inbox");
    await page.getByRole("link", { name: "Settings" }).click();
    await sections(page).filter({ hasText: "Effort levels" }).click();
    await expect(about()).toBeVisible({ timeout: SLOW_MS });
    const before = await about().inputValue();
    try {
      const words = `Kept through Back (${test.info().project.name})`;
      await about().fill(words);
      await expect(about()).toBeFocused();
      await page.goBack();
      await expect(settings(page)).toHaveCount(0);
      await page.goForward();
      await expect(about()).toHaveValue(words, { timeout: SLOW_MS });
    } finally {
      await about().fill(before);
      await about().press("Enter");
      await expect(about()).toHaveValue(before);
    }
  });

  test("the view under Settings keeps its scroll, and a click outside closes it after a choice", async ({
    page,
    world,
  }) => {
    await page.setViewportSize({ width: 1440, height: 320 });
    await open(page, world, "/today");
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled).toBeGreaterThan(0);
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(heading(page)).toHaveText("Appearance");
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    await sections(page).filter({ hasText: "Keyboard" }).click();
    await expect(heading(page)).toHaveText("Keyboard");
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);

    // A choice made, the first click on the dimmed view closes Settings.
    await sections(page).filter({ hasText: "Appearance" }).click();
    await choose(theme(page), "System");
    await page.mouse.click(100, 200);
    await expect(settings(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  });

  test("at 390 px it fills the screen and starts at the list; a section has the way back to it", async ({
    page,
    world,
  }) => {
    await open(page, world, "/inbox");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu" }).click();
    await page
      .getByRole("dialog", { name: "Views and projects" })
      .getByRole("link", { name: "Settings" })
      .click();
    await expect(settings(page)).toBeVisible();
    const box = await settings(page).boundingBox();
    expect(box?.width).toBe(390);
    await expect(sections(page)).toHaveCount(8);
    await expect(heading(page)).toBeHidden();
    await sections(page).filter({ hasText: "Keyboard" }).click();
    await expect(keysSwitch(page)).toBeVisible();
    await expect(sections(page).first()).toBeHidden();
    await settings(page).getByRole("button", { name: "Settings" }).click();
    await expect(sections(page).first()).toBeVisible();
    await expect(keysSwitch(page)).toHaveCount(0);
    await settings(page).getByRole("button", { name: "Close" }).click();
    await expect(settings(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/inbox$/u);
  });
});

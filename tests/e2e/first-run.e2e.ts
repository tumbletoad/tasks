// The first opening in the page, in Chromium and Firefox, against the real service process of a
// fresh install (first-run.ts): no space yet, a Claude Code and a Codex home whose commands are
// fakes. From the sign-in through the welcome to a space with its agent apps without a terminal,
// by keyboard alone, opening a space folder the person has, Skip, a second visit in Settings, a
// home that changed between the view and the click, removing again, an account's models, and the
// space switcher's New space and Open folder. The tests run in order on one worker's install.
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test as base, type Locator, type Page, type Route } from "@playwright/test";
import { CLI_NAME, PRODUCT_NAME } from "../../packages/brand/src/index.ts";
import { newId } from "../../packages/storage/src/ids.ts";
import { createSpace, createSpaceWith } from "../../packages/storage/src/space.ts";
import { TREE_STEP } from "../../packages/storage/src/tree/schema.ts";
import { checkedDriver } from "../../packages/testkit/src/index.ts";
import { startFresh, SLOW_MS, type FreshWorld } from "./first-run.ts";
import {
  answerOf,
  atRest,
  axeFound,
  eachTheme,
  insetFromHeader,
  picture,
  showsSpace,
  signIn,
  spaceSwitcher,
  taskWindow,
  violations,
  watchViolations,
} from "./page.ts";

const test = base.extend<object, { fresh: FreshWorld }>({
  fresh: [
    // Playwright reads the fixtures a function takes from its first parameter: none here.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const ui = process.env["E2E_UI_BUILD"];
      if (ui === undefined) throw new Error("global-setup.ts did not build the page");
      const world = await startFresh(ui);
      try {
        await use(world);
      } finally {
        await world.close();
      }
    },
    { scope: "worker", timeout: 240_000 },
  ],
});

test.describe.configure({ mode: "serial" });

const nameField = (page: Page) => page.getByRole("textbox", { name: "Name" });
/** The agent apps' heading: the first opening's step, or Settings' section. */
const appsHeading = (page: Page) =>
  page.getByRole("heading", { name: /^(?:Agent apps|Hand tasks to your agents)$/u });
/** The agent apps: the first opening's section, or Settings' window. */
const apps = (page: Page) =>
  page.locator('[data-part="settings-apps"]').or(page.locator("section[data-first]"));
const appsStatus = (page: Page) => apps(page).getByRole("status");
const toggle = (page: Page, name: string) => page.getByRole("switch", { name, exact: true });
const changes = (page: Page) => page.locator('[data-part="changes"]');
const openIn = (app: string) => `Open tasks in ${app}`;
const toolsFor = (app: string) => `Give ${app} the ${PRODUCT_NAME} tools`;
/** The first opening's agent apps, opened to each app's two switches and what is written. */
const everyChoice = (page: Page) =>
  page.getByRole("button", { name: "See each choice and exactly what is written" }).click();

/** Turns a switch over the way a person does: a press on its label. */
async function flip(page: Page, name: string, on: boolean): Promise<void> {
  await page.locator("label", { hasText: name }).click();
  if (on) await expect(toggle(page, name)).toBeChecked();
  else await expect(toggle(page, name)).not.toBeChecked();
}

/** The agent apps as they are, at 1,440 and at 390 px. */
async function widths(page: Page, name: string): Promise<void> {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await picture(apps(page), `${name}-${String(width)}.png`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** The space a tab shows, from its route. */
const spaceOf = (page: Page): string => /\/s\/([^/]+)\//u.exec(page.url())?.[1] ?? "";

const welcome = (page: Page) => page.getByRole("heading", { name: `Welcome to ${PRODUCT_NAME}` });
/** The welcome's way to a new space: second, in other words, when a space of the person's was found. */
const begin = (page: Page) =>
  page.getByRole("button", { name: /^(?:Get started|Make a new space)$/u });

/** The first welcome's lines at their end, as if read: no test waits for them to fade in. */
const linesRead = (page: Page): Promise<void> =>
  page.locator('[data-step="welcome"]').evaluate((step) => {
    for (const animation of step.getAnimations({ subtree: true })) animation.finish();
  });

/**
 * From now on in this tab, the welcome's lines and its button's waking stand still where they
 * begin, the moment they are made, so a test sees each state for as long as it likes.
 */
async function holdWelcome(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const hold = () => {
      for (const animation of document.getAnimations()) {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        if (
          animation instanceof CSSAnimation &&
          animation.playState === "running" &&
          target?.closest('[data-step="welcome"]') !== null &&
          target?.matches("h1, p, button") === true
        ) {
          animation.pause();
        }
      }
    };
    new MutationObserver(hold).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
    });
  });
}

/** The welcome's lines as they fade in: when each starts and how long it takes, in ms. */
const lineTimes = (page: Page) =>
  page.locator('[data-step="welcome"]').evaluate((step) =>
    [...step.querySelectorAll("h1, p")].flatMap((line) =>
      line.getAnimations().map((animation) => {
        const timing = animation.effect?.getComputedTiming();
        return { delay: Number(timing?.delay), duration: Number(timing?.duration) };
      }),
    ),
  );

/** The waking of the welcome's button: its length in ms and how far it is, or none. */
const waking = (page: Page) =>
  begin(page).evaluate((button) =>
    button
      .getAnimations()
      .filter((animation) => animation instanceof CSSAnimation)
      .map((animation) => ({
        duration: Number(animation.effect?.getComputedTiming().duration),
        progress: Number(animation.effect?.getComputedTiming().progress),
      })),
  );

/** The first opening, from its welcome to the space's name. */
async function firstStart(page: Page, fresh: FreshWorld): Promise<void> {
  await signIn(page, fresh, "/");
  await expect(welcome(page)).toBeVisible({ timeout: SLOW_MS });
  await linesRead(page);
  await begin(page).click();
  await expect(nameField(page)).toBeFocused();
}

/** The look left as it is, and past the tutorial a new space is advised: on to the list. */
async function toList(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Choose a look" })).toBeVisible();
  const next = page.getByRole("button", { name: /^(?:Go to your list|Continue)$/u });
  const advised = (await next.textContent()) === "Continue";
  await next.click();
  if (advised) await page.getByRole("button", { name: "Skip it and go to your list" }).click();
}

/** The page's animations that take any time at all, running or already done. */
const moving = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      document.getAnimations().filter((a) => Number(a.effect?.getComputedTiming().endTime) > 0)
        .length,
  );

test.describe("[A7.3.12.welcome.e2e.tempo] The first welcome's lines come one after another, and the way to a new space wakes once the last is there", () => {
  test("Get started cannot be pressed by pointer, Enter or Tab until then, and can be from the start of its waking; a space the person has opens at once; Back does not lock it again; reduced motion shows everything at once", async ({
    page,
    browser,
    fresh,
  }) => {
    await holdWelcome(page);
    const greeted = page.getByRole("region", { name: `Welcome to ${PRODUCT_NAME}` });
    const begin = page.getByRole("button", { name: "Get started" });
    const haveOne = page.getByRole("button", { name: "I already have a space" });
    await signIn(page, fresh, "/");
    await expect(greeted).toBeFocused({ timeout: SLOW_MS });
    await expect(begin).toBeDisabled();
    // Each line fades in after the one before has, with a short pause between.
    const lines = await lineTimes(page);
    expect(lines).toHaveLength(3);
    for (const [k, line] of lines.entries()) {
      expect(line.duration).toBeGreaterThanOrEqual(1000);
      expect(line.duration).toBeLessThanOrEqual(2000);
      const before = lines[k - 1];
      if (before === undefined) continue;
      const pause = line.delay - (before.delay + before.duration);
      expect(pause).toBeGreaterThan(0);
      expect(pause).toBeLessThanOrEqual(1000);
    }
    // Neither Enter on the welcome, nor a click on the grey button, nor Tab reaches a new space.
    await page.keyboard.press("Enter");
    await begin.click({ force: true });
    await expect(greeted).toBeVisible();
    await expect(nameField(page)).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(haveOne).toBeFocused();
    // The lines are there: the button can be pressed from the start of its waking, which is
    // over in about a second, and the first click on it counts, whatever went before.
    await linesRead(page);
    await expect(begin).toBeEnabled();
    const [wake, ...more] = await waking(page);
    expect(more).toEqual([]);
    expect(wake?.progress).toBe(0);
    expect(wake?.duration).toBeGreaterThanOrEqual(500);
    expect(wake?.duration).toBeLessThanOrEqual(1000);
    await begin.click();
    await expect(nameField(page)).toBeFocused();
    // Back on the welcome, nothing comes again and nothing waits.
    await page.keyboard.press("Escape");
    await expect(greeted).toBeFocused();
    await expect(begin).toBeEnabled();
    expect(await lineTimes(page)).toEqual([]);
    expect(await waking(page)).toEqual([]);

    // A space the person has opens while the lines still come. The sign-in changes only the
    // address's hash: a page of its own makes the welcome new.
    await page.goto("about:blank");
    await signIn(page, fresh, "/");
    await expect(greeted).toBeFocused({ timeout: SLOW_MS });
    await expect(begin).toBeDisabled();
    await haveOne.click();
    await expect(page.getByRole("heading", { name: "Open your space" })).toBeVisible();

    // Reduced motion: every line is there and Get started can be pressed at once.
    const context = await browser.newContext({ reducedMotion: "reduce" });
    try {
      const still = await context.newPage();
      await signIn(still, fresh, "/");
      await expect(still.getByRole("region", { name: `Welcome to ${PRODUCT_NAME}` })).toBeFocused({
        timeout: SLOW_MS,
      });
      expect(await still.getByRole("button", { name: "Get started" }).isEnabled()).toBe(true);
      expect(await moving(still)).toBe(0);
    } finally {
      await context.close();
    }
  });
});

test.describe("[A7.3.12.m5-12.e2e.skip] Skip: a space is all a person needs, and nothing else is changed", () => {
  test("a name and one button make the space, and Skip goes to it with every agent app as it was", async ({
    page,
    fresh,
  }) => {
    await watchViolations(page);
    // An empty folder that only looks like a second Codex home by its name.
    const backup = fresh.backupFolder();
    try {
      await firstStart(page, fresh);
      await nameField(page).fill("Mira");
      await expect(page.getByText(/M-1, M-2 and on/u)).toBeVisible();
      await page.getByRole("button", { name: "Make the space" }).click();
      await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
      // The usual choice is made: every app that can be on is on, but the folder found by its
      // name alone is listed and left off. Beside it, the usual Codex home is named by its account.
      await expect(toggle(page, "Claude Code")).toBeChecked();
      await expect(toggle(page, "Codex · default")).toBeChecked();
      await expect(toggle(page, "Codex · backup")).not.toBeChecked();
      await expect(page.locator('[data-state="by_name"]')).toContainText(
        "Found by its folder's name alone",
      );
      await widths(page, "first-start-by-name");
      // The same choice, switch by switch.
      await everyChoice(page);
      for (const app of ["Claude Code", "Codex · default"]) {
        await expect(toggle(page, openIn(app))).toBeChecked();
        await expect(toggle(page, toolsFor(app))).toBeChecked();
      }
      await expect(toggle(page, openIn("Codex · backup"))).not.toBeChecked();
      await expect(toggle(page, toolsFor("Codex · backup"))).not.toBeChecked();
      await expect(page.locator('[data-part="by-name"]')).toContainText(
        "Found by its folder's name alone",
      );
      await page.getByRole("button", { name: "Skip for now" }).click();
      await toList(page);
    } finally {
      backup();
    }
    await showsSpace(page, "Mira");
    expect(fresh.claudeEntry()).toBeUndefined();
    expect(fresh.codexConfig()).not.toContain("tasks");
    expect(fresh.machineToml()).not.toContain("[[instance]]");
    expect(await violations(page)).toEqual([]);
    await fresh.forgetSpaces();
  });
});

test.describe("[A7.3.12.m5-12.e2e.first-keyboard] The first opening by keyboard alone: the welcome, the name, the apps, the look and the first task", () => {
  test("Enter goes on, Escape goes back, and the list waits on New task for the first task", async ({
    page,
    fresh,
  }) => {
    await holdWelcome(page);
    await signIn(page, fresh, "/");
    // The welcome takes the focus as it shows. Mira, made and forgotten before, is found: Enter
    // makes no new space beside it, and Tab reaches it first, then the way to a new one. While
    // the lines still come, Mira opens at once and the way to a new space waits.
    const greeted = page.getByRole("region", { name: `Welcome to ${PRODUCT_NAME}` });
    await expect(greeted).toBeFocused({ timeout: SLOW_MS });
    await expect(begin(page)).toHaveText("Make a new space");
    await expect(begin(page)).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect(greeted).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Open Mira" })).toBeFocused();
    await expect(page.getByRole("button", { name: "Open Mira" })).toBeEnabled();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "I already have a space" })).toBeFocused();
    await linesRead(page);
    await expect(begin(page)).toBeEnabled();
    expect(await waking(page)).toEqual([expect.objectContaining({ progress: 0 })]);
    await page.keyboard.press("Shift+Tab");
    await expect(begin(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(nameField(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(greeted).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(nameField(page)).toBeFocused();
    await page.keyboard.type("Atlas");
    await page.keyboard.press("Enter");
    await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
    // The way on has the focus; the person passes it by and skips.
    await expect(page.getByRole("button", { name: "Turn on and continue" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Skip for now" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Choose a look" })).toBeVisible();
    // Mira was on this computer before: the tutorial is offered in a line, and Enter goes on.
    await expect(page.getByRole("button", { name: "Go to your list" })).toBeVisible();
    await page.keyboard.press("Enter");
    await showsSpace(page, "Atlas");
    await expect(page.getByRole("button", { name: "New task" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-ref="new"] [data-part="new-title"]')).toBeFocused();
    await page.keyboard.type("Draft the spring newsletter");
    await page.keyboard.press("Enter");
    await expect(
      page.locator("li[data-task]", { hasText: "Draft the spring newsletter" }),
    ).toBeVisible();
    expect(fresh.claudeEntry()).toBeUndefined();
    await fresh.forgetSpaces();
  });
});

test.describe("[A7.3.12.m5-12.e2e.first-open] The first opening opens a space the person has: from the welcome, or where its name leads", () => {
  test("a name whose folder holds a space offers to open it; a space this machine does not list is offered on the welcome and in Open your space, and the folder field begins at the hidden spaces folder", async ({
    page,
    fresh,
  }) => {
    await firstStart(page, fresh);
    await nameField(page).fill("Atlas");
    await page.getByRole("button", { name: "Make the space" }).click();
    await expect(page.getByRole("alert")).toContainText("~");
    // Another prefix is another choice: the refusal of the last one goes with its way out.
    await page.getByRole("button", { name: "Choose another prefix or folder" }).click();
    await page.getByRole("textbox", { name: "Prefix" }).fill("AT");
    await expect(page.getByRole("button", { name: "Open that space" })).toHaveCount(0);
    await page.getByRole("button", { name: "Make the space" }).click();
    await page.getByRole("button", { name: "Open that space" }).click();
    await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Skip for now" }).click();
    await toList(page);
    await showsSpace(page, "Atlas");
    await fresh.forgetSpaces();

    // Forgotten, Atlas is not on this machine's list: the welcome offers it by name, with its
    // folder in the spaces folder under the home's hidden data folder.
    const sep = process.platform === "win32" ? "\\" : "/";
    const offered = page.getByRole("button", { name: "Open Atlas" });
    await signIn(page, fresh, "/");
    await expect(welcome(page)).toBeVisible({ timeout: SLOW_MS });
    await expect(offered).toHaveAccessibleDescription(`~${sep}.ttasks${sep}spaces${sep}atlas`);
    await offered.click();
    await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Skip for now" }).click();
    await toList(page);
    await showsSpace(page, "Atlas");
    await fresh.forgetSpaces();

    // Open your space offers it too. The folder field begins at the spaces folder, which the
    // home's listing hides, and lists it from there.
    await signIn(page, fresh, "/");
    await expect(welcome(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "I already have a space" }).click();
    const folder = page.getByRole("combobox", { name: "Folder" });
    await expect(folder).toBeFocused();
    const browser = page.locator('[data-part="folder-browser"]');
    await browser.getByRole("option", { name: /Spaces$/u }).click();
    await expect(folder).toHaveValue(/\.ttasks[\\/]spaces[\\/]$/u);
    await expect(browser.getByRole("option", { name: "atlas", exact: true })).toBeVisible();
    await offered.click();
    await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Skip for now" }).click();
    await toList(page);
    await showsSpace(page, "Atlas");
    await fresh.forgetSpaces();
  });
});

/** The space folders `theirs` made, removed after each test: the standard folder offers them. */
const theirsMade: string[] = [];

/** A space another computer wrote in the spaces folder; `older`: at the tree's first revision. */
async function theirs(fresh: FreshWorld, slug: string, name: string, older: boolean) {
  mkdirSync(fresh.spaces, { recursive: true });
  const options = { name, ownerLabel: "Fixture owner", machineId: newId("m") };
  const folder = join(fresh.spaces, slug);
  theirsMade.push(folder);
  const checked = await checkedDriver();
  return older
    ? createSpaceWith(checked, folder, options, { steps: [TREE_STEP] })
    : createSpace(checked, folder, options);
}

/** The page as it is now, in each theme, at 1,440 and 390 px. */
async function shots(page: Page, fresh: FreshWorld, name: string): Promise<void> {
  const served = await page.locator("html").getAttribute("data-theme");
  await eachTheme(fresh, async (theme) => {
    // A tab without its space has no feed to learn the theme from: set as the feed would set it.
    await page.evaluate((choice) => {
      document.documentElement.dataset["theme"] = choice;
    }, theme);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      // Colours and the drawer move in transitions: the picture takes them once they are there.
      await page.evaluate(() =>
        Promise.all(
          document
            .getAnimations()
            .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
            .map((animation) => animation.finished.catch(() => undefined)),
        ),
      );
      await picture(page, `${name}-${theme}-${String(width)}.png`);
    }
  });
  await page.evaluate((choice) => {
    if (choice !== null) document.documentElement.dataset["theme"] = choice;
  }, served);
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("[A7.3.12.e2e.first-press] The welcome and Open folder show whole, with the spaces found: nothing arrives after them to move a button from under a press", () => {
  test.afterEach(async ({ fresh }) => {
    await fresh.forgetSpaces();
    for (const folder of theirsMade.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  test("while the spaces found are on their way there is no welcome to press; once it shows, the first press acts", async ({
    page,
    fresh,
  }) => {
    await theirs(fresh, "harbor", "Harbor", false);
    const held: Route[] = [];
    await page.route("**/api/v1/space/found", (route) => {
      held.push(route);
    });
    await signIn(page, fresh, "/");
    await expect.poll(() => held.length, { timeout: SLOW_MS }).toBe(1);
    // Shown now, the welcome's buttons would move down when the list comes, between a press and
    // its release, and the press would land on nothing.
    const greeted = page.getByRole("region", { name: `Welcome to ${PRODUCT_NAME}` });
    await expect(greeted).toHaveCount(0);
    await shots(page, fresh, "first-press-asking");
    await held[0]?.fallback();
    await expect(page.getByRole("button", { name: "Open Harbor" })).toBeVisible();
    await shots(page, fresh, "first-press-welcome");
    await page.getByRole("button", { name: "I already have a space" }).click();
    await expect(page.getByRole("combobox", { name: "Folder" })).toBeFocused();
    await page.unroute("**/api/v1/space/found");
  });

  test("while the spaces found are on their way the switcher's Open folder does not open; once it does, its first press acts", async ({
    page,
    fresh,
  }) => {
    await theirs(fresh, "harbor", "Harbor", false);
    await theirs(fresh, "lantern", "Lantern", false);
    await signIn(page, fresh, "/");
    await page.getByRole("button", { name: "Open Harbor" }).click();
    await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Skip for now" }).click();
    await toList(page);
    await showsSpace(page, "Harbor");

    const held: Route[] = [];
    await page.route("**/api/v1/space/found", (route) => {
      held.push(route);
    });
    await spaceSwitcher(page, "Harbor").click();
    await page.getByRole("button", { name: "Open folder" }).click();
    await expect.poll(() => held.length).toBe(1);
    // Open now, the list would push its Folder field and buttons down when it comes.
    const open = page.getByRole("dialog", { name: "Open a space folder" });
    await expect(open).toHaveCount(0);
    await shots(page, fresh, "first-press-dialog-asking");
    await held[0]?.fallback();
    const lantern = open.getByRole("button", { name: "Open Lantern" });
    await expect(lantern).toBeVisible();
    await shots(page, fresh, "first-press-dialog");
    await lantern.click();
    await showsSpace(page, "Lantern");
    await page.unroute("**/api/v1/space/found");
  });
});

test.describe("[A7.3.12.e2e.use-here] A space another computer used last is used on this computer from the page", () => {
  test.afterEach(async ({ fresh }) => {
    await fresh.forgetSpaces();
    for (const folder of theirsMade.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  test("found on the welcome, an older space offers Use it on this computer and opens with a backup made first; a direct tab of one at this version shows it read-only with the same offer", async ({
    page,
    fresh,
  }) => {
    const studio = await theirs(fresh, "studio", "Studio", true);
    await signIn(page, fresh, "/");
    await expect(welcome(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Open Studio" }).click();
    await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Skip for now" }).click();
    await toList(page);
    // The service cannot show an older space it does not own: the tab says what it is, and offers
    // the one action, never a command to look up.
    const offer = page.locator('[data-part="use-here"]');
    await expect(offer).toContainText(
      `Studio was last used by another computer, or by an earlier install of ${PRODUCT_NAME} on this one.`,
      { timeout: SLOW_MS },
    );
    await expect(page.getByText("space list")).toHaveCount(0);
    // Nothing of it loads: the page between spaces offers it, with nothing of an open space.
    await expect(page.getByRole("navigation", { name: "Views and projects" })).toHaveCount(0);
    await shots(page, fresh, "use-here-older");

    // A backup that cannot be made: the service's words, and the offer stays.
    const full = "No backup could be made, so nothing was changed: the disk is nearly full.";
    await page.route("**/api/v1/space/claim", (route) =>
      route.fulfill({
        status: 409,
        json: { error: { code: "storage_failed", message: full } },
      }),
    );
    const use = offer.getByRole("button", { name: "Use it on this computer" });
    await use.click();
    await expect(offer.getByRole("alert")).toHaveText(full);
    await expect(use).toBeEnabled();
    await shots(page, fresh, "use-here-backup-failed");
    await page.unroute("**/api/v1/space/claim");

    // While it works, it says so; then the tab loads the space as this computer's.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/space/claim", async (route) => {
      await held;
      await route.continue();
    });
    await use.click();
    await expect(offer.getByRole("status")).toHaveText(
      "Making a backup, then opening Studio here…",
    );
    await expect(use).toBeDisabled();
    await shots(page, fresh, "use-here-working");
    release();
    await showsSpace(page, "Studio");
    await expect(offer).toHaveCount(0, { timeout: SLOW_MS });
    await expect(page.locator('[data-part="read-only"]')).toHaveCount(0);
    await page.unroute("**/api/v1/space/claim");
    await fresh.op(studio.space.spaceId, "task.add", {
      tasks: [{ title: "Written here after the claim", inbox: true }],
      request_id: "e2e-use-here-add-0001",
    });
    await expect(page.locator("main li[data-task]")).toContainText(
      ["Written here after the claim"],
      {
        timeout: SLOW_MS,
      },
    );
    await shots(page, fresh, "use-here-open");

    // An upgrade that failed after the claim: the tab says so in the service's words, as its list
    // sends them (hub/spaces.ts), with the folder as the person reads it.
    const failed =
      "This space waits for its upgrade: the upgrade failed (STORAGE_SQL) and was undone, so nothing in it changed. The backup from just before it is pre-migrate-20261203T020000.000Z-e2-s3.";
    await page.route("**/api/v1/space/list", async (route) => {
      const response = await answerOf(route);
      const body = (await response.json()) as { result: { spaces: Record<string, unknown>[] } };
      const spaces = body.result.spaces.map((s) =>
        s["id"] === studio.space.spaceId
          ? {
              ...s,
              state: "unavailable",
              reason: "migration_failed",
              message: `${failed} It is tried again after an update.`,
              action: "upgrade",
            }
          : s,
      );
      await route.fulfill({ response, json: { ...body, result: { ...body.result, spaces } } });
    });
    // An older space's snapshot cannot be read: the feed answers that it is not available.
    let unreadable = true;
    await page.routeWebSocket(/\/api\/v1\/ws/u, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((message) => {
        const type = (JSON.parse(String(message)) as { type?: unknown }).type;
        ws.send(
          unreadable && type === "snapshot"
            ? JSON.stringify({ type: "error", code: "space_unavailable" })
            : message,
        );
      });
    });
    await page.reload();
    const said = page.locator('[data-part="not-shown"]');
    await expect(said).toContainText(failed, { timeout: SLOW_MS });
    await expect(said.getByRole("button", { name: "Try the upgrade again" })).toBeEnabled();
    await expect(said).not.toContainText(`${CLI_NAME} space`);
    await expect(offer).toHaveCount(0);
    await shots(page, fresh, "use-here-upgrade-failed");
    // A socket route stays for the page's life; it stops changing the feed here.
    unreadable = false;
    await page.unrouteAll();
    await fresh.forgetSpaces();

    // A space at this version, in a tab of its own: shown read-only, with the same offer above it.
    const atelier = await theirs(fresh, "atelier", "Atelier", false);
    await signIn(page, fresh, "/");
    await expect(welcome(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Open Atelier" }).click();
    await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
    await page.getByRole("button", { name: "Skip for now" }).click();
    await toList(page);
    await signIn(page, fresh, `/s/${atelier.space.spaceId}/today`);
    await showsSpace(page, "Atelier");
    await expect(offer).toContainText("Atelier was last used by another computer", {
      timeout: SLOW_MS,
    });
    await shots(page, fresh, "use-here-same-version");
    await offer.getByRole("button", { name: "Use it on this computer" }).click();
    await showsSpace(page, "Atelier");
    await expect(offer).toHaveCount(0, { timeout: SLOW_MS });
    await expect(page.getByRole("textbox", { name: "Search" })).toBeEditable();
  });
});

test.describe("[A7.3.12.m5-12.e2e.first-start] The first start: a space, two apps found, one switched off, applied, and Open offers the app", () => {
  test("from the sign-in to a space whose task opens in the app that was set up @one-browser", async ({
    page,
    fresh,
  }) => {
    await firstStart(page, fresh);
    await nameField(page).fill("Studio");
    await page.getByRole("button", { name: "Choose another prefix or folder" }).click();
    await page.getByRole("textbox", { name: "Prefix" }).fill("st");
    await page.getByRole("button", { name: "Make the space" }).click();
    await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
    const list = page.locator("ul").filter({ has: page.locator("[data-app]") });
    await expect(list.locator("[data-app]")).toHaveCount(2);
    // An app not signed in yet is an ordinary state, with how to sign in one press away.
    const codex = page.locator('[data-app="codex"]');
    await expect(codex.locator('[data-state="no_login"]')).toBeVisible();
    await codex.getByRole("button", { name: "How to sign in" }).click();
    await expect(codex.locator("code")).toContainText("login");

    await everyChoice(page);
    await flip(page, openIn("Codex"), false);
    await expect(changes(page).locator("li")).toHaveCount(3);
    await expect(changes(page)).toContainText("Open offers Claude Code");
    await expect(changes(page)).toContainText(`Codex gets the ${PRODUCT_NAME} tools`);
    await expect(changes(page)).not.toContainText("Open offers Codex");
    const detail = changes(page).locator("pre");
    await expect(detail).toContainText("[[instance]]");
    await expect(detail).toContainText("mcpServers.ttasks.command");
    await expect(detail).not.toContainText("mcp add");

    await page.getByRole("button", { name: "Turn on and continue" }).click();
    // Back from the look shows what is in effect: Codex's Open, left off, is not proposed again.
    await expect(page.getByRole("heading", { name: "Choose a look" })).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByRole("button", { name: "Continue" })).toBeFocused();
    await expect(changes(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    await toList(page);
    await showsSpace(page, "Studio");
    const space = spaceOf(page);
    expect(fresh.claudeEntry()).toMatchObject({
      args: expect.arrayContaining(["--instance", "claude", "--app", "claude-code"]),
    });
    expect(fresh.codexConfig()).toContain("[mcp_servers.ttasks]");
    expect(fresh.machineToml()).toContain('id = "claude"');
    expect(fresh.machineToml()).not.toContain('id = "codex"');

    // A task's Open button offers the app that was set up.
    await fresh.op(space, "task.add", {
      tasks: [{ title: "Draft the spring newsletter", inbox: true }],
    });
    await page.goto(`${fresh.origin}/s/${space}/inbox`);
    await showsSpace(page, "Studio");
    const row = page.locator("li[data-task]", { hasText: "Draft the spring newsletter" });
    await expect(row.locator('[data-part="tile"]')).toHaveAccessibleName("Open in Claude Code", {
      timeout: SLOW_MS,
    });
    // The prefix the person chose numbers its tasks.
    await expect(row).toHaveAttribute("data-task", "ST-1");
  });
});

test.describe("[M6.e2e.hidden-models] An account's models in Settings: the ones switched off leave the agent picker", () => {
  test("Claude Code's Models lists what it offers; a model switched off is gone from the picker, and back on Restore defaults @one-browser", async ({
    page,
    fresh,
  }) => {
    await signIn(page, fresh, "/");
    await showsSpace(page, "Studio");
    const space = spaceOf(page);
    const picker = async (name: string): Promise<string[]> => {
      await page.goto(`${fresh.origin}/s/${space}/task/ST-1`);
      const window = taskWindow(page, "ST-1");
      await expect(window).toBeVisible({ timeout: SLOW_MS });
      await window.locator('[data-part="agent"]').click();
      const models = page.getByRole("listbox", { name: "Model" }).getByRole("option");
      // The app is asked for its models when its account starts: they follow the default.
      await expect(models.filter({ hasText: "Opus" })).toBeVisible({ timeout: SLOW_MS });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await atRest(page);
        await picture(page, `${name}-${String(width)}.png`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      const names = await models.allInnerTexts();
      await page.keyboard.press("Escape");
      return names;
    };
    /** Agent apps, where Claude Code's Models says how many it offers, then its page. */
    const modelsPage = async (shown: number, name?: string): Promise<void> => {
      await page.goto(`${fresh.origin}/s/${space}/settings/apps`);
      await expect(appsHeading(page)).toBeVisible();
      const entry = apps(page).locator('[data-part="models-entry"][data-instance="claude"]');
      await expect(entry).toContainText(`${String(shown)} of 3 in the picker`);
      if (name !== undefined) await widths(page, name);
      await entry.click();
      await expect(page.getByRole("heading", { name: /Claude Code/u })).toBeFocused();
    };

    await eachTheme(fresh, async (theme) => {
      const every = ["Default model", "Opus", "Sonnet", "Haiku (older)"];
      expect(await picker(`picker-before-${theme}`)).toEqual(every);
      await modelsPage(3, `settings-apps-models-${theme}`);
      // A model's switch is named by its name and its ID, and turned over by a press on its row.
      await page.locator('[data-model="fake-haiku-old"]').click();
      await expect(toggle(page, "Haiku (older) fake-haiku-old")).not.toBeChecked();
      await expect(page.locator('[data-part="models-count"]')).toHaveText(
        "3 models, 1 left out of the picker",
      );
      await widths(page, `settings-models-hidden-${theme}`);
      expect(await picker(`picker-after-${theme}`)).toEqual(["Default model", "Opus", "Sonnet"]);
      expect(fresh.machineToml()).toContain('"agents.hidden_models" = ["claude/fake-haiku-old"]');
      // A project's Run menu offers the same models.
      const made = (await fresh.op(space, "group.manage", {
        action: "create",
        path: `Fixture yard ${theme}`,
      })) as { project: { id: string } };
      await page.goto(`${fresh.origin}/s/${space}/project/${made.project.id}`);
      await page.locator('[data-part="run-other"]').click();
      await page.getByRole("menuitem", { name: "Run with Claude Code" }).click();
      const runMenu = page.getByRole("menu", { name: "Run with Claude Code" });
      await expect(runMenu.getByRole("menuitemradio")).toHaveText([
        "Default model",
        "Opus",
        "Sonnet",
      ]);
      await page.keyboard.press("Escape");

      // Restore defaults gives the picker every model again.
      await modelsPage(2);
      await page.getByRole("button", { name: "Restore defaults" }).click();
      await expect(toggle(page, "Haiku (older) fake-haiku-old")).toBeChecked();
      expect(await picker(`picker-restored-${theme}`)).toEqual(every);
    });
  });

  test("an account's page restores its models and nothing else: asking the agent apps stays as the overview set it @one-browser", async ({
    page,
    fresh,
  }) => {
    await signIn(page, fresh, "/");
    await showsSpace(page, "Studio");
    const restore = page.getByRole("button", { name: "Restore defaults" });
    const ask = "Ask the agent apps for plan usage";
    try {
      await page.goto(`${fresh.origin}/s/${spaceOf(page)}/settings/apps`);
      await expect(appsHeading(page)).toBeVisible();
      await expect(restore).toHaveCount(0);
      await flip(page, ask, false);
      await expect(restore).toBeVisible();

      // Every model shown: the account's page has nothing to restore, and the switch is not on it.
      await apps(page).locator('[data-part="models-entry"][data-instance="claude"]').click();
      await expect(page.getByRole("heading", { name: /Claude Code/u })).toBeFocused();
      await expect(toggle(page, ask)).toHaveCount(0);
      await expect(restore).toHaveCount(0);
      await page.locator('[data-model="fake-haiku-old"]').click();
      await expect(toggle(page, "Haiku (older) fake-haiku-old")).not.toBeChecked();
      await restore.click();
      await expect(toggle(page, "Haiku (older) fake-haiku-old")).toBeChecked();
      await expect(restore).toHaveCount(0);

      // Back on the overview, asking is still off, and its Restore stands.
      await page.getByRole("button", { name: "Agent apps" }).click();
      await expect(toggle(page, ask)).not.toBeChecked();
      await expect(restore).toBeVisible();
      expect(fresh.machineToml()).toContain('"agents.ask_usage" = false');
    } finally {
      await fresh.machine("agents.ask_usage", null);
    }
  });
});

test.describe("[A7.3.12.m5-12.e2e.settings] A second visit in Settings: removing is as easy as adding, and a home that changed is not written", () => {
  test("Settings shows the apps as they stand, takes one out, refuses a changed home with the new view, and takes the rest out @one-browser", async ({
    page,
    fresh,
  }) => {
    await signIn(page, fresh, "/");
    await showsSpace(page, "Studio");
    const space = spaceOf(page);
    await page.goto(`${fresh.origin}/s/${space}/settings/apps`);
    await expect(appsHeading(page)).toBeVisible();
    await expect(toggle(page, openIn("Claude Code"))).toBeChecked();
    await expect(toggle(page, toolsFor("Claude Code"))).toBeChecked();
    await expect(toggle(page, openIn("Codex"))).not.toBeChecked();
    await expect(toggle(page, toolsFor("Codex"))).toBeChecked();
    await expect(changes(page)).toHaveCount(0);

    // After an upgrade, entries an older build wrote: each is written again by one Apply.
    fresh.outdate();
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();
    await expect(toggle(page, toolsFor("Claude Code"))).toBeChecked();
    await expect(toggle(page, toolsFor("Codex"))).toBeChecked();
    await expect(page.getByText(`An older ${PRODUCT_NAME} wrote its entry`)).toHaveCount(2);
    await expect(changes(page)).toBeVisible();
    // The way to take an app's access away begins where the note above it does.
    const textLeft = (part: Locator) =>
      part.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return Math.round(range.getBoundingClientRect().left);
      });
    expect(await textLeft(page.locator('[data-part="turn-off"]').first())).toBe(
      await textLeft(page.getByText(`An older ${PRODUCT_NAME} wrote its entry`).first()),
    );
    await picture(page, "settings-apps-older-1440.png");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    expect(fresh.claudeEntry()).toMatchObject({
      args: ["mcp", "--instance", "claude", "--app", "claude-code"],
    });
    expect(fresh.codexConfig()).not.toContain("--space");
    await expect(changes(page)).toHaveCount(0);

    // Removing: one switch, then Apply.
    await flip(page, toolsFor("Codex"), false);
    await expect(changes(page)).toContainText(`Codex no longer has the ${PRODUCT_NAME} tools`);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    expect(fresh.codexConfig()).not.toContain("[mcp_servers.ttasks]");

    // Codex's servers change between the view and the click: nothing is written, the new view shows.
    await flip(page, toolsFor("Codex"), true);
    fresh.addCodexServer();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("alert")).toContainText("Something changed on this computer");
    await picture(page, "settings-apps-changed-1440.png");
    const bare = fresh.codexConfig();
    expect(bare).not.toContain("[mcp_servers.ttasks]");
    // The choice stays, against the new view: one more press applies it.
    await expect(toggle(page, toolsFor("Codex"))).toBeChecked();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    expect(fresh.codexConfig()).toContain("[mcp_servers.ttasks]");

    // Changed by hand: the switch still turns the tools off, and the person's entry stays, said
    // apart from the tools.
    fresh.editCodexEntry();
    const edited = fresh.codexConfig();
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();
    await expect(page.getByText("Changed by hand since.")).toBeVisible();
    await widths(page, "settings-apps-edited");
    await flip(page, toolsFor("Codex"), false);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText(
      `Codex no longer has the ${PRODUCT_NAME} tools. Your changed entry is still in ~`,
    );
    await widths(page, "settings-apps-kept");
    expect(fresh.codexConfig()).toBe(edited);
    await expect(toggle(page, toolsFor("Codex"))).not.toBeChecked();
    // The person takes it out.
    fresh.writeCodex(bare);
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();

    // A file setup cannot read while its access is on: it cannot say that the tools start, so the
    // switch shows off, says why, and the access is taken away beside it.
    await flip(page, toolsFor("Codex"), true);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    const withEntry = fresh.codexConfig();
    const broken = `${withEntry}[broken\n`;
    fresh.writeCodex(broken);
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();
    await expect(toggle(page, toolsFor("Codex"))).not.toBeChecked();
    await expect(page.getByText(`${PRODUCT_NAME} cannot read ~`)).toBeVisible();
    await widths(page, "settings-apps-unreadable");
    await page.getByRole("button", { name: "Take Codex's access away" }).click();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText(
      `Codex no longer has the ${PRODUCT_NAME} tools. Its entry is still in ~`,
    );
    await expect(toggle(page, toolsFor("Codex"))).not.toBeChecked();
    expect(fresh.codexConfig()).toBe(broken);
    // Mended: the tools are off and the entry is still there, said beside the switch.
    fresh.writeCodex(withEntry);
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();
    await expect(toggle(page, toolsFor("Codex"))).not.toBeChecked();
    await expect(page.getByText("The tools are off. Its entry is still in ~")).toBeVisible();
    await widths(page, "settings-apps-entry-left");
    // Turning it on finishes the removal first, then adds the entry again.
    await flip(page, toolsFor("Codex"), true);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    await expect(toggle(page, toolsFor("Codex"))).toBeChecked();
    expect(fresh.codexConfig()).toBe(withEntry);
    await flip(page, toolsFor("Codex"), false);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    expect(fresh.codexConfig()).toBe(bare);

    // Setup's own record cannot be read: the page names it, the tools still turn off, nothing
    // turns on, and no file changes.
    await flip(page, toolsFor("Codex"), true);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    const registered = fresh.codexConfig();
    const restore = fresh.damageRecord();
    try {
      await page.reload();
      await expect(appsHeading(page)).toBeVisible();
      await expect(page.locator('[data-part="record"]')).toContainText(
        `${PRODUCT_NAME} cannot read its own record of the agent apps, ~`,
      );
      await expect(toggle(page, toolsFor("Codex"))).not.toBeChecked();
      await expect(toggle(page, toolsFor("Codex"))).toBeDisabled();
      await widths(page, "settings-apps-record-unreadable");
      await page.getByRole("button", { name: "Take Codex's access away" }).click();
      await page.getByRole("button", { name: "Apply" }).click();
      await expect(appsStatus(page)).toContainText("Done.");
      await expect(toggle(page, toolsFor("Codex"))).not.toBeChecked();
      await expect(toggle(page, toolsFor("Codex"))).toBeDisabled();
      expect(fresh.codexConfig()).toBe(registered);
    } finally {
      restore();
    }
    // Readable again: the entry is in place with its access off, and the switch gives it back.
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();
    await expect(page.locator('[data-part="record"]')).toHaveCount(0);
    await expect(page.getByText("The entry is in place and its access is off")).toBeVisible();
    await widths(page, "settings-apps-access-off");
    await flip(page, toolsFor("Codex"), true);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    expect(fresh.codexConfig()).toBe(registered);
    // Someone takes the entry out while its access is on: the tools cannot start, so the switch is
    // off and says why, and turning it on writes it again.
    fresh.writeCodex(bare);
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();
    await expect(toggle(page, toolsFor("Codex"))).not.toBeChecked();
    await expect(page.getByText("The entry is not in the app's settings")).toBeVisible();
    await widths(page, "settings-apps-missing");
    // Its access is still on: beside the switch it can be taken away, and that choice taken back.
    await page.getByRole("button", { name: "Take Codex's access away" }).click();
    await expect(page.locator('[data-part="changes"]')).toContainText(
      `Codex no longer has the ${PRODUCT_NAME} tools`,
    );
    await widths(page, "settings-apps-missing-turn-off");
    await page.getByRole("button", { name: "Keep Codex's access" }).click();
    await expect(page.locator('[data-part="changes"]')).toHaveCount(0);
    await flip(page, toolsFor("Codex"), true);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    expect(fresh.codexConfig()).toBe(registered);
    // Taken out again: this time its access is taken away from beside the switch.
    fresh.writeCodex(bare);
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();
    await page.getByRole("button", { name: "Take Codex's access away" }).click();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    await expect(page.getByRole("button", { name: "Take Codex's access away" })).toHaveCount(0);
    await expect(toggle(page, toolsFor("Codex"))).not.toBeChecked();
    expect(fresh.codexConfig()).toBe(bare);

    // A file setup cannot replace: the row says so before anything is applied, and stays off.
    const writable = fresh.readOnlyCodex();
    try {
      await page.reload();
      await expect(appsHeading(page)).toBeVisible();
      await expect(page.getByText("is read-only, so")).toBeVisible();
      await expect(toggle(page, toolsFor("Codex"))).toBeDisabled();
      await widths(page, "settings-apps-read-only");
      expect(fresh.codexConfig()).toBe(bare);
    } finally {
      writable();
    }
    await page.reload();
    await expect(appsHeading(page)).toBeVisible();

    // Everything out again, from the same place.
    await flip(page, openIn("Claude Code"), false);
    await flip(page, toolsFor("Claude Code"), false);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(appsStatus(page)).toContainText("Done.");
    expect(fresh.claudeEntry()).toBeUndefined();
    expect(fresh.codexConfig()).not.toContain("[mcp_servers.ttasks]");
    expect(fresh.machineToml()).not.toContain('id = "claude"');
    // Open no longer offers it in this tab: the apply took a fresh snapshot.
    await page.keyboard.press("Escape");
    await expect(appsHeading(page)).toHaveCount(0);
    await page
      .getByRole("link", { name: /^Inbox/u })
      .first()
      .click();
    const row = page.locator("li[data-task]", { hasText: "Draft the spring newsletter" });
    await expect(row.locator('[data-part="tile"]')).toBeVisible();
    await expect(row.locator('[data-part="tile"]')).not.toHaveAccessibleName("Open in Claude Code");
  });
});

test.describe("[A7.3.12.m5-12.e2e.switcher] The space switcher's New space, Open folder and Close", () => {
  test("New space makes one and goes to it; Open folder serves a space folder and goes to it; Close takes a space off the list, keeps its folder, and Open folder offers it again @one-browser", async ({
    page,
    fresh,
  }) => {
    await signIn(page, fresh, "/");
    await showsSpace(page, "Studio");
    await spaceSwitcher(page, "Studio").click();
    await page.getByRole("button", { name: "New space" }).click();
    const dialog = page.getByRole("dialog", { name: "Make a space" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Garden");
    await dialog.getByRole("button", { name: "Make the space" }).click();
    await showsSpace(page, "Garden");

    await spaceSwitcher(page, "Garden").click();
    await page.getByRole("button", { name: "Open folder" }).click();
    const open = page.getByRole("dialog", { name: "Open a space folder" });
    // A folder that is not a full path is refused in the service's words.
    await open.getByRole("combobox", { name: "Folder" }).fill("spaces/mira");
    await open.getByRole("button", { name: "Open", exact: true }).click();
    await expect(open.getByRole("alert")).toBeVisible();
    // Mira, made at the first start and forgotten since: its folder holds it still.
    await open.getByRole("combobox", { name: "Folder" }).fill(join(fresh.spaces, "mira"));
    await open.getByRole("button", { name: "Open", exact: true }).click();
    await showsSpace(page, "Mira");

    // Close of another space: it leaves the list, the tab stays where it is, and the toast's Open
    // again brings it back.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const list = page.getByRole("dialog", { name: "Spaces on this computer" });
    const toast = page.locator('[data-part="toast-text"]');
    const again = page.getByRole("button", { name: "Open again" });
    const close = async (shown: string, name: string) => {
      const listed = page.waitForResponse("**/api/v1/space/list", { timeout: SLOW_MS });
      await spaceSwitcher(page, shown).click();
      await listed;
      await list.getByRole("button", { name: `Close ${name}` }).click();
    };
    const widths = async (name: string) => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await picture(page, `${name}-${String(width)}.png`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    };
    const listed = page.waitForResponse("**/api/v1/space/list", { timeout: SLOW_MS });
    await spaceSwitcher(page, "Mira").click();
    await listed;
    await widths("close-menu");
    await page.keyboard.press("Escape");

    // With background runs of the space working, Close asks first, and Cancel closes nothing. A
    // browser test starts no agent, so the service's first answer is stood in for.
    await page.route("**/api/v1/space/close", async (route) => {
      const sent = route.request().postDataJSON() as { space: string; stop?: boolean };
      if (sent.stop === true) return route.fallback();
      return route.fulfill({ json: { result: { id: sent.space, closed: false, runs: 2 } } });
    });
    const asked = page.getByRole("alertdialog", { name: "Close Garden" });
    await close("Mira", "Garden");
    await expect(asked).toContainText(
      "2 background runs are working in Garden. Closing it stops them.",
    );
    await widths("close-runs");
    await asked.getByRole("button", { name: "Cancel" }).click();
    await expect(asked).toHaveCount(0);
    await spaceSwitcher(page, "Mira").click();
    await expect(list.getByRole("link", { name: "Garden" })).toBeVisible({ timeout: SLOW_MS });
    await page.keyboard.press("Escape");
    await close("Mira", "Garden");
    await asked.getByRole("button", { name: "Close", exact: true }).click();
    await expect(toast).toHaveText("Closed Garden.");
    await page.unroute("**/api/v1/space/close");
    await widths("close-toast");
    expect(readFileSync(join(fresh.spaces, "garden", "space.json"), "utf8")).not.toBe("");
    await again.click();
    await showsSpace(page, "Mira");
    await spaceSwitcher(page, "Mira").click();
    await expect(list.getByRole("link", { name: "Garden" })).toBeVisible({ timeout: SLOW_MS });
    await page.keyboard.press("Escape");

    // Close of the tab's own space, two others open: the tab lands in the default, the person's
    // first space, and the toast says what was closed and opens it again.
    await close("Mira", "Mira");
    await showsSpace(page, "Studio");
    await expect(toast).toHaveText("Closed Mira.");
    await widths("close-own-default");
    await again.click();
    await showsSpace(page, "Mira");

    // One other open: the tab lands in it, and the toast says what was closed.
    await close("Mira", "Garden");
    await expect(toast).toHaveText("Closed Garden.");
    await close("Mira", "Mira");
    await showsSpace(page, "Studio");
    await expect(toast).toHaveText("Closed Mira.");
    await widths("close-own-lands");
    await again.click();
    await showsSpace(page, "Mira");

    // The last open space: the welcome says what was closed and opens it again, and offers the
    // others it found by name, each once.
    await close("Mira", "Studio");
    await expect(toast).toHaveText("Closed Studio.");
    await close("Mira", "Mira");
    const closedLine = page.locator('[data-part="closed-space"]');
    await expect(closedLine).toContainText("Closed Mira.", { timeout: SLOW_MS });
    await expect(page.getByRole("button", { name: "Open Garden" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Studio" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Mira" })).toHaveCount(0);
    await widths("close-last");
    // The folder chooser offers it with the others.
    await page.getByRole("button", { name: "I already have a space" }).click();
    for (const name of ["Mira", "Garden", "Studio"]) {
      await expect(page.getByRole("button", { name: `Open ${name}` })).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await again.click();
    await showsSpace(page, "Mira");
  });
});

test.describe("[A7.3.12.m5-12.e2e.screens] The first opening and the agent apps in both themes, wide and narrow, still with reduced motion", () => {
  test("every step of the first opening, Settings' agent apps and New space in Sumi and Washi at 1,440 and 390 px, axe clean, no sideways scroll, nothing moving with reduced motion, the apps still being looked for said in the middle, and the looks equally tall on a phone", async ({
    browser,
    fresh,
  }) => {
    const shoot = async (page: Page, name: string, where: string): Promise<void> => {
      // Reduced motion: each step shows whole the moment it is there.
      expect(await moving(page), `moving on ${name}`).toBe(0);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await sideScroll(page), `sideways scroll at ${String(width)} px`).toBe(0);
        expect(await axeFound(page, [where]), `axe on ${name}`).toEqual([]);
        await picture(page, `${name}-${String(width)}.png`, { fullPage: true });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    };
    const spaces = { sumi: "Work", washi: "Home" } as const;
    await eachTheme(fresh, async (theme) => {
      const space = spaces[theme];
      await fresh.forgetSpaces();
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await signIn(page, fresh, "/");
        await expect(welcome(page)).toBeVisible({ timeout: SLOW_MS });
        await shoot(page, `start-welcome-${theme}`, "main");
        await page.getByRole("button", { name: "I already have a space" }).click();
        await expect(page.getByRole("heading", { name: "Open your space" })).toBeVisible();
        await shoot(page, `start-open-${theme}`, "main");
        await page.getByRole("button", { name: "Back" }).click();
        await begin(page).click();
        await nameField(page).fill(space);
        await expect(page.getByText(/-1, .*-2 and on/u)).toBeVisible();
        await shoot(page, `start-${theme}`, "main");
        await page.getByRole("button", { name: "Choose another prefix or folder" }).click();
        await shoot(page, `start-more-${theme}`, "main");
        // While the agent apps are looked for, the line that says so stands in the middle, as the
        // step's other lines do.
        let found: () => void = () => undefined;
        const finding = new Promise<void>((resolve) => {
          found = resolve;
        });
        await page.route("**/api/v1/machine/apps", async (route) => {
          await finding;
          await route.continue();
        });
        await page.getByRole("button", { name: "Make the space" }).click();
        const looking = page.getByText("Looking for agent apps on this computer.");
        await expect(looking).toBeVisible({ timeout: SLOW_MS });
        const middles = await Promise.all(
          [looking, appsHeading(page)].map((line) =>
            line.evaluate((element) => {
              const range = document.createRange();
              range.selectNodeContents(element);
              const { left, right } = range.getBoundingClientRect();
              return Math.round((left + right) / 2);
            }),
          ),
        );
        expect(middles[0]).toBe(middles[1]);
        found();
        await expect(looking).toHaveCount(0, { timeout: SLOW_MS });
        await page.unroute("**/api/v1/machine/apps");
        // The details name the fake agents' own paths in this run's scratch folder: not shot.
        await shoot(page, `start-apps-${theme}`, "main");
        await page.getByRole("button", { name: "Skip for now" }).click();
        await expect(page.getByRole("heading", { name: "Choose a look" })).toBeVisible();
        await shoot(page, `start-look-${theme}`, "main");
        // On a phone the three looks stand as tall as each other, though System's note takes two lines.
        await page.setViewportSize({ width: 390, height: 900 });
        const heights = await page
          .getByRole("radio")
          .evaluateAll((radios) =>
            radios.map((radio) =>
              Math.round(radio.closest("label")?.getBoundingClientRect().height ?? 0),
            ),
          );
        expect(heights).toHaveLength(3);
        expect(new Set(heights).size).toBe(1);
        await page.setViewportSize({ width: 1440, height: 900 });
        await toList(page);
        await showsSpace(page, space);
        expect(await moving(page), "moving on the list").toBe(0);
        await page.goto(`${fresh.origin}/s/${spaceOf(page)}/settings/apps`);
        await expect(appsHeading(page)).toBeVisible();
        await flip(page, toolsFor("Codex"), true);
        // The apps' lines stand flush with the header, as every section's do.
        const inset = await insetFromHeader(page.locator('[data-part="settings-apps"]'));
        expect(inset).toEqual({ first: 0, apart: [] });
        await shoot(page, `settings-apps-${theme}`, '[data-part="window-dialog"]');
        await page.keyboard.press("Escape");
        await expect(appsHeading(page)).toHaveCount(0);
        await spaceSwitcher(page, space).click();
        await page.getByRole("button", { name: "New space" }).click();
        await expect(page.getByRole("dialog", { name: "Make a space" })).toBeVisible();
        await shoot(page, `new-space-${theme}`, '[role="dialog"]');
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("[A7.3.12.m5-12.e2e.two-files] Claude Code's two settings files: one row, each file that needs something named, the entry added beside an On switch, and a file left out said before the space opens", () => {
  test("the first start with a file setup cannot read: the space waits until the person has read which file got no entry; once mended, its entry is added beside the On switch; Off takes both out @one-browser", async ({
    page,
    fresh,
  }) => {
    const inside = /~[\\/]\.claude[\\/]\.claude\.json/u;
    const original = fresh.claudeFile();
    await fresh.forgetSpaces();
    fresh.insideClaude('{"theme": "dark",}\n');
    try {
      await firstStart(page, fresh);
      await nameField(page).fill("Kiln");
      await page.getByRole("button", { name: "Make the space" }).click();
      await expect(appsHeading(page)).toBeVisible({ timeout: SLOW_MS });
      const claude = page.locator('[data-app="claude-code"]');
      await everyChoice(page);
      const innerLine = claude.locator('[data-part="file"]', { hasText: inside });
      await expect(innerLine).toContainText(`${PRODUCT_NAME} cannot read it`);
      await widths(page, "two-files-first-start");
      await page.getByRole("button", { name: "Turn on and continue" }).click();
      // Set up where it can be; the page stays until the person has read the file left out.
      const left = page.locator('[data-part="left-out"]');
      await expect(left).toContainText(inside);
      await expect(left).toContainText(`${PRODUCT_NAME} cannot read that file`);
      expect(fresh.claudeEntry()).toBeDefined();
      expect(readFileSync(join(fresh.agentHome, ".claude", ".claude.json"), "utf8")).toBe(
        '{"theme": "dark",}\n',
      );
      await widths(page, "two-files-left-out");
      expect(await violations(page)).toEqual([]);
      await page.getByRole("button", { name: "Continue" }).click();
      await toList(page);
      await showsSpace(page, "Kiln");

      // Mended by the person: the tools are on, and the entry is offered there beside the switch.
      fresh.insideClaude('{"theme": "dark"}\n');
      await page.goto(`${fresh.origin}/s/${spaceOf(page)}/settings/apps`);
      await expect(appsHeading(page)).toBeVisible();
      await expect(toggle(page, toolsFor("Claude Code"))).toBeChecked();
      await expect(claude.locator('[data-part="file"]')).toHaveCount(1);
      await expect(innerLine).toContainText(`no entry of ${PRODUCT_NAME}'s there`);
      await widths(page, "two-files-lacking");
      await claude.locator('[data-part="more"]').click();
      await expect(changes(page)).toContainText(inside);
      await widths(page, "two-files-chosen");
      await page.getByRole("button", { name: "Apply" }).click();
      await expect(appsStatus(page)).toContainText("Done");
      expect(fresh.insideClaudeEntry()).toBeDefined();
      await expect(claude.locator('[data-part="file"]')).toHaveCount(0);
      await expect(claude.locator('[data-part="more"]')).toHaveCount(0);
      await widths(page, "two-files-done");
      expect(await violations(page)).toEqual([]);

      // Off takes the entry out of both files; the first start's other switches go too.
      for (const app of ["Claude Code", "Codex"]) {
        await flip(page, toolsFor(app), false);
        await flip(page, openIn(app), false);
      }
      await page.getByRole("button", { name: "Apply" }).click();
      await expect(appsStatus(page)).toContainText("Done");
      expect(fresh.claudeEntry()).toBeUndefined();
      expect(fresh.insideClaudeEntry()).toBeUndefined();
    } finally {
      fresh.insideClaude(null);
      fresh.writeClaudeFile(original === "" ? null : original);
    }
    await fresh.forgetSpaces();
  });
});

async function sideScroll(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

// Settings > About, end to end in Chromium and Firefox against the real service, which runs from
// source here: each part's version, the platform, the places, the terms, and Copy details, wide and
// at 390 px, in both themes. A window of another build (a stand-in for its bridge) says to start
// TTasks again; a service that does not answer and a page the service no longer serves are said
// in words, each with what to do; a search for "licence" leads to the terms.
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const about = (page: Page) => page.locator('[data-part="about"]');
const find = (page: Page) => page.getByRole("combobox", { name: "Search settings" });

/** The value beside the fact named `name`. */
const fact = (page: Page, name: string) =>
  about(page)
    .locator("dt", { hasText: new RegExp(`^${name}$`, "u") })
    .locator("+ dd");

/** TTasks's window as the page meets it, started with a build the service does not run. */
function olderWindow(): void {
  Object.assign(globalThis, {
    ttasksDesktop: {
      signIn: () => undefined,
      onOpen: () => undefined,
      scale: { steps: [1], now: () => 1, set: () => undefined, onChange: () => () => undefined },
      build: { version: "0.0.1", build: "older" },
    },
  });
}

const WIDE = { width: 1440, height: 900 };
const ADDRESS = (world: World) => `/s/${world.mira.id}/settings/about`;

/** At `width`: the space shows wide first, where its switcher is in sight. */
const narrow = (page: Page, width: number) =>
  page.setViewportSize({ width, height: width === 390 ? 844 : 900 });

async function open(page: Page, world: World, width: number): Promise<void> {
  await signIn(page, world, ADDRESS(world));
  await showsSpace(page, world.mira.name);
  await narrow(page, width);
  await expect(fact(page, "TTasks")).toHaveText(/, build /u, { timeout: SLOW_MS });
}

/** A page in a fresh context, closed after `run`. */
async function inContext(
  context: () => Promise<BrowserContext>,
  run: (page: Page) => Promise<void>,
): Promise<void> {
  const made = await context();
  try {
    const page = await made.newPage();
    await run(page);
  } finally {
    await made.close();
  }
}

test.describe("[A7.3.12.settings.e2e.about] Settings > About names what runs here, and what to do when a part differs", () => {
  test("each part's version, the platform, the places and the terms; Copy details holds versions only", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        await inContext(
          () => browser.newContext({ bypassCSP: true, reducedMotion: "reduce", viewport: WIDE }),
          async (page) => {
            await open(page, world, width);
            const service = await fact(page, "TTasks").textContent();
            // The page the service serves is its own build.
            await expect(fact(page, "This page")).toHaveText(service ?? "");
            await expect(fact(page, "This window")).toHaveText(
              "None: this page is open in a browser",
            );
            await expect(fact(page, "TTAM")).not.toBeEmpty();
            await expect(fact(page, "System")).not.toBeEmpty();
            for (const place of ["Program", "Data", "Backups"]) {
              await expect(fact(page, place)).not.toBeEmpty();
            }
            await expect(
              about(page).getByRole("link", { name: "Sustainable Use License 1.0" }),
            ).toHaveAttribute("href", /LICENSE$/u);
            await expect(about(page).getByRole("link", { name: "ttasks.app" })).toHaveAttribute(
              "href",
              "https://ttasks.app",
            );
            expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
            await picture(page, `about-${theme}-${String(width)}.png`);

            await page.evaluate(() => {
              const copied: string[] = [];
              (window as unknown as { copied: string[] }).copied = copied;
              navigator.clipboard.writeText = (text: string) => {
                copied.push(text);
                return Promise.resolve();
              };
            });
            await about(page).getByRole("button", { name: "Copy details" }).click();
            await expect(page.getByRole("status", { name: "Notifications" })).toContainText(
              "Details copied",
            );
            const copied = await page.evaluate(
              () => (window as unknown as { copied: string[] }).copied,
            );
            const lines = copied[0]?.split("\n") ?? [];
            expect(lines[0]).toBe(`TTasks: ${service ?? ""}`);
            expect(lines[2]).toBe("This window: None: this page is open in a browser");
            const data = (await fact(page, "Data").textContent()) ?? "";
            expect(copied[0]).not.toContain(data);
          },
        );
      }
    });
  });

  test("a window of another build says to close it and start TTasks again", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        await inContext(
          async () => {
            const context = await browser.newContext({
              bypassCSP: true,
              reducedMotion: "reduce",
              viewport: WIDE,
            });
            await context.addInitScript(olderWindow);
            return context;
          },
          async (page) => {
            await open(page, world, width);
            await expect(fact(page, "This window")).toHaveText("0.0.1, build older");
            await expect(about(page).locator('[data-part="window-differs"]')).toContainText(
              "Close the window and start TTasks again",
            );
            await picture(page, `window-${theme}-${String(width)}.png`);
          },
        );
      }
    });
  });

  test("a service that does not answer is said, with Try again; a page it no longer serves offers Reload", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        await inContext(
          () => browser.newContext({ bypassCSP: true, reducedMotion: "reduce", viewport: WIDE }),
          async (page) => {
            await page.route("**/api/v1/machine/about", (route) => route.abort());
            await signIn(page, world, ADDRESS(world));
            await showsSpace(page, world.mira.name);
            await narrow(page, width);
            await expect(fact(page, "TTasks")).toHaveText("Did not answer", { timeout: SLOW_MS });
            await expect(about(page)).toContainText("TTasks's service did not answer.");
            await picture(page, `unreachable-${theme}-${String(width)}.png`);

            await page.unroute("**/api/v1/machine/about");
            await about(page).getByRole("button", { name: "Try again" }).click();
            await expect(fact(page, "TTasks")).toHaveText(/, build /u);

            await page.route("**/api/v1/machine/about", (route) =>
              route.fulfill({
                status: 409,
                json: { error: { code: "conflict", message: "", data: { reason: "build" } } },
              }),
            );
            await page.goto(`${world.origin}${ADDRESS(world)}`);
            await expect(fact(page, "TTasks")).toHaveText(
              "A newer version: reload this page to see it",
            );
            await expect(about(page).getByRole("button", { name: "Reload" })).toBeVisible();
            await picture(page, `newer-${theme}-${String(width)}.png`);
          },
        );
      }
    });
  });

  test("an install that has not looked for a newer version yet says so, and does not claim the newest", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        await inContext(
          () => browser.newContext({ bypassCSP: true, reducedMotion: "reduce", viewport: WIDE }),
          async (page) => {
            await page.route("**/api/v1/machine/updates", (route) =>
              route.fulfill({
                json: {
                  result: {
                    eligible: true,
                    running: "0.3.0",
                    installed: "0.3.0",
                    check: true,
                    checked: null,
                    checking: false,
                    newer: null,
                    attempt: null,
                  },
                },
              }),
            );
            await open(page, world, width);
            await expect(about(page)).toContainText(
              "TTasks has not looked for a newer version yet.",
            );
            await expect(page.getByRole("switch", { name: "Look for new versions" })).toBeChecked();
            await picture(page, `first-${theme}-${String(width)}.png`);
          },
        );
      }
    });
  });

  test("“licence” finds the terms on About and leads to them", async ({ page, world }) => {
    await signIn(page, world, `/s/${world.mira.id}/settings/appearance`);
    await showsSpace(page, world.mira.name);
    await find(page).fill("licence");
    await page.keyboard.press("Enter");
    await expect(settings(page).locator('[data-setting="terms"]')).toHaveAttribute(
      "data-found",
      "",
    );
    await expect(
      about(page).getByRole("link", { name: "Sustainable Use License 1.0" }),
    ).toBeFocused();
  });
});

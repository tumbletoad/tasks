// Settings > About, end to end in Chromium and Firefox against the real service, which runs from
// source here: each part's version, the platform, the places, the terms, and Copy details, wide and
// at 390 px, in both themes. After an update, in the order a person meets it, said once: the window
// (a stand-in for its bridge) offers to start again, never Reload; a browser tab offers Reload; the
// window started again runs the service's build and asks nothing. A service that does not answer
// is said, with Try again; a search for "licence" leads to the terms.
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

/**
 * TTasks's window as the page meets it: it runs the build of the page it loaded, as the real one
 * does, and counts the presses that start it again.
 */
function inWindow(): void {
  const meta = (name: string) =>
    document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? "";
  const counted = { restarts: 0 };
  Object.assign(globalThis, {
    windowRestarts: counted,
    ttasksDesktop: {
      signIn: () => undefined,
      restart: () => {
        counted.restarts += 1;
      },
      onOpen: () => undefined,
      onSettings: () => undefined,
      onNotOpened: () => () => undefined,
      scale: { steps: [1], now: () => 1, set: () => undefined, onChange: () => () => undefined },
      get build() {
        return { version: meta("app-version"), build: meta("app-build") };
      },
    },
  });
}

/**
 * The service restarted as a newer build, as the page meets it: its feed greets the page with that
 * build, and it refuses About's read, naming it.
 */
async function updated(page: Page): Promise<void> {
  await page.routeWebSocket(/\/api\/v1\/ws/u, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((message) => {
      const parsed = JSON.parse(String(message)) as { type?: unknown };
      ws.send(
        parsed.type === "hello"
          ? JSON.stringify({ ...parsed, version: "9.9.9", build: "newer" })
          : message,
      );
    });
  });
  await page.route(/\/api\/v1\/machine\/(about|updates)$/u, (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: {
          code: "conflict",
          message: "",
          data: { reason: "build", service: { version: "9.9.9", build: "newer" } },
        },
      },
    }),
  );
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
            await expect(fact(page, "TTAM Core")).not.toBeEmpty();
            await expect(fact(page, "System")).not.toBeEmpty();
            for (const place of ["Program", "Data"]) {
              await expect(fact(page, place)).not.toBeEmpty();
            }
            await expect(
              about(page).getByRole("link", { name: "Sustainable Use License 1.0" }),
            ).toHaveAttribute("href", "https://ttasks.app/licence");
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

  test("after an update the window starts again and a tab reloads; the window started again asks nothing", async ({
    browser,
    world,
  }) => {
    const windowContext = async () => {
      const context = await browser.newContext({
        bypassCSP: true,
        reducedMotion: "reduce",
        viewport: WIDE,
      });
      await context.addInitScript(inWindow);
      return context;
    };
    // Said once on the screen: in About, where the person looks, and no bar behind it.
    const said = (page: Page) => page.locator('[data-part="stale"]');
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        // The window is the old build: About names the one way out, starting again.
        await inContext(windowContext, async (page) => {
          await updated(page);
          await signIn(page, world, ADDRESS(world));
          await narrow(page, width);
          await expect(fact(page, "TTasks")).toHaveText("9.9.9, build newer", {
            timeout: SLOW_MS,
          });
          await expect(fact(page, "This window")).toHaveText(
            (await fact(page, "This page").textContent()) ?? "",
          );
          await expect(said(page)).toHaveCount(1);
          await expect(about(page).locator('[data-part="stale"]')).toHaveText(
            "TTasks was updated. This window still runs the old version.",
          );
          await expect(page.getByRole("button", { name: "Reload" })).toHaveCount(0);
          await picture(page, `stale-window-${theme}-${String(width)}.png`);
          await about(page).getByRole("button", { name: "Start TTasks again" }).click();
          expect(
            await page.evaluate(
              () => (window as unknown as { windowRestarts: { restarts: number } }).windowRestarts,
            ),
          ).toEqual({ restarts: 1 });
        });
        // A browser tab: a reload brings the service's new page.
        await inContext(
          () => browser.newContext({ bypassCSP: true, reducedMotion: "reduce", viewport: WIDE }),
          async (page) => {
            await updated(page);
            await signIn(page, world, ADDRESS(world));
            await narrow(page, width);
            await expect(fact(page, "TTasks")).toHaveText("9.9.9, build newer", {
              timeout: SLOW_MS,
            });
            await expect(said(page)).toHaveCount(1);
            await expect(about(page).locator('[data-part="stale"]')).toContainText(
              "This page still runs the old version.",
            );
            await expect(about(page).getByRole("button", { name: "Reload" })).toBeVisible();
            await expect(page.getByRole("button", { name: "Start TTasks again" })).toHaveCount(0);
            await picture(page, `stale-browser-${theme}-${String(width)}.png`);
          },
        );
        // The window started again: it, its page and the service are one build, and nothing asks.
        await inContext(windowContext, async (page) => {
          await open(page, world, width);
          await expect(fact(page, "This window")).toHaveText(
            (await fact(page, "TTasks").textContent()) ?? "",
          );
          await expect(page.locator('[data-part="stale"]')).toHaveCount(0);
          await expect(
            about(page).locator('[data-setting="versions"] [role="status"]'),
          ).toHaveCount(0);
          await picture(page, `window-${theme}-${String(width)}.png`);
        });
      }
    });
  });

  test("a service that does not answer is said, with Try again", async ({ browser, world }) => {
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
            await picture(page, `unreachable-${theme}-${String(width)}.png`);

            await page.unroute("**/api/v1/machine/about");
            await about(page).getByRole("button", { name: "Try again" }).click();
            await expect(fact(page, "TTasks")).toHaveText(/, build /u);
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

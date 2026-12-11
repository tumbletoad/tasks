// The update from inside the app, the page's half, end to end in Chromium and Firefox. Against the
// real service, which runs from source here, Settings > About says plainly that this copy does
// not update itself, and the side menu offers nothing. The states of an install that does update
// itself come from the service's status as the page reads it, answered by the test: the side
// menu's one line, About with Update, runs at work, and the attempt under way, wide and in the
// 390 px drawer, until the service answers as its new build and About offers Reload; and its
// restart, said calmly.
import { expect, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const section = (page: Page) => page.locator('[data-part="updates"]');
const about = (page: Page) => page.locator('[data-part="about"]');
const offer = (page: Page) => page.locator('[data-part="update-offer"]');

const NEWER = {
  eligible: true,
  running: "0.3.0",
  check: true,
  installed: "0.3.0",
  checked: { at: "2026-12-01T10:00:00.000Z", ok: true },
  checking: false,
  newer: { version: "0.4.0", page: "https://ttasks.app/releases/v0.4.0" },
  attempt: null,
};

/** The status that stands for the new service, which answers this page as an older build. */
const NEW_BUILD: Record<string, unknown> = {};

/** The service's status and Update's answers, as an install that updates itself gives them. */
async function answerAsAnInstall(
  page: Page,
  statuses: { status: Record<string, unknown> },
  update: unknown[],
): Promise<void> {
  await page.route(/\/api\/v1\/machine\/(updates|about)$/u, (route) =>
    statuses.status === NEW_BUILD
      ? route.fulfill({
          status: 409,
          json: {
            error: {
              code: "conflict",
              message: "",
              data: { reason: "build", service: { version: "0.4.0", build: "new" } },
            },
          },
        })
      : route.request().url().endsWith("/about")
        ? route.continue()
        : route.fulfill({ json: { result: statuses.status } }),
  );
  await page.route("**/api/v1/machine/update", (route) =>
    route.fulfill({ json: { result: update.shift() } }),
  );
}

async function open(page: Page, world: World, path: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}${path}`);
  await showsSpace(page, world.mira.name);
}

test.describe("[A2.3.12.6.update.page-e2e] Settings > About's updates and the side menu's line", () => {
  test("from source it says this copy does not update itself, and the side menu offers nothing", async ({
    page,
    world,
  }) => {
    await open(page, world, "/inbox");
    await page.goto(`${world.origin}/s/${world.mira.id}/inbox?settings=about`);
    await expect(section(page)).toContainText("does not update itself", { timeout: SLOW_MS });
    await expect(section(page).getByRole("button")).toHaveCount(0);
    await expect(offer(page)).toHaveCount(0);
  });

  test("an install with a newer version: the side menu's line opens About; runs at work make Update offer to wait; then it runs", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width: 1440, height: 900 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          const statuses = { status: NEWER as Record<string, unknown> };
          await answerAsAnInstall(page, statuses, [
            { started: false, runs: [{ task: "MIRA-12", state: "running" }] },
            { started: true, attempt: "0123456789abcdef" },
          ]);
          await open(page, world, "/inbox");
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          let foot = page.locator("body");
          if (width === 390) {
            await page.getByRole("button", { name: "Menu" }).click();
            foot = page.getByRole("dialog", { name: "Views and projects" });
          }
          const line = foot.locator('[data-part="update-offer"]');
          await expect(line).toHaveText("TTasks 0.4.0 is available · Update", {
            timeout: SLOW_MS,
          });
          await picture(page, `offer-${theme}-${String(width)}.png`);
          await line.click();
          await expect(settings(page)).toBeVisible();
          await expect(section(page)).toContainText("TTasks 0.4.0 is available.");
          expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
          await picture(page, `updates-${theme}-${String(width)}.png`);

          await section(page).getByRole("button", { name: "Update to 0.4.0" }).click();
          await expect(section(page)).toContainText("A background run is working: MIRA-12.");
          await picture(page, `runs-${theme}-${String(width)}.png`);
          statuses.status = {
            ...NEWER,
            attempt: { state: "downloading", id: "0123456789abcdef", to: "0.4.0" },
          };
          await section(page).getByRole("button", { name: "Update when it has finished" }).click();
          await expect(section(page)).toContainText("Updating to 0.4.0.");
          await picture(page, `running-${theme}-${String(width)}.png`);
          // While it runs, the side menu offers nothing.
          await expect(offer(page)).toHaveCount(0);
          // The new service answers: the update is done, and Reload is here, in sight.
          statuses.status = NEW_BUILD;
          await expect(about(page).locator('[data-part="stale"]')).toBeVisible({
            timeout: SLOW_MS,
          });
          await expect(about(page).getByRole("button", { name: "Reload" })).toBeInViewport();
          await picture(page, `reload-${theme}-${String(width)}.png`);
        } finally {
          await context.close();
        }
      }
    });
  });

  test("each answer of the last check reads as what it was: nothing newer, a newer version, or a check that could not be made", async ({
    browser,
    world,
  }) => {
    const answers: [name: string, status: Record<string, unknown>, words: RegExp][] = [
      [
        "current",
        { ...NEWER, newer: null },
        /No newer version is out\. Looked on .+\./u,
      ],
      ["available", NEWER, /Looked for a newer version on .+: TTasks 0\.4\.0 is available\./u],
      [
        "failed",
        {
          ...NEWER,
          newer: null,
          checked: {
            at: "2026-12-01T10:00:00.000Z",
            ok: false,
            message: "Could not check for updates (HTTP 404).",
          },
        },
        /Could not check for updates \(HTTP 404\)\. Last tried on .+\./u,
      ],
    ];
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width: 1440, height: 900 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          const statuses = { status: NEWER as Record<string, unknown> };
          await answerAsAnInstall(page, statuses, []);
          await open(page, world, "/inbox");
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          for (const [name, status, words] of answers) {
            statuses.status = status;
            await page.goto(`${world.origin}/s/${world.mira.id}/inbox?settings=about`);
            await expect(section(page)).toContainText(words, { timeout: SLOW_MS });
            await expect(section(page)).toContainText("asks ttasks.app whether a newer version");
            await picture(page, `check-${name}-${theme}-${String(width)}.png`);
          }
        } finally {
          await context.close();
        }
      }
    });
  });

  test("while an update restarts the service, the bar says so calmly, not that it is not running", async ({
    browser,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        const running = { ...NEWER, attempt: { state: "updating", id: "c3", to: "0.4.0" } };
        await answerAsAnInstall(page, { status: running }, []);
        await open(page, world, "/inbox");
        await world.restart(async () => {
          const bar = page.locator('[data-part="restarting"]');
          await expect(bar).toHaveText(
            "TTasks is restarting for its update. This page reconnects on its own.",
            { timeout: SLOW_MS },
          );
          await expect(bar).not.toHaveAttribute("data-tone", "late");
          await expect(page.getByText("TTasks's service is not running.")).toHaveCount(0);
          for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await picture(page, `restarting-${theme}-${String(width)}.png`);
          }
        });
      } finally {
        await context.close();
      }
    });
  });
});

// The pictures of the demo space, made that day against the real service, in Washi and Sumi. Taken
// on request only:
//
//   TTASKS_SITE_PICTURES=1 pnpm e2e tests/e2e/site-pictures.e2e.ts --project=chromium
//
// The first test takes the site's pictures (site/): Today with an agent's question, a task's window
// with a run's answer, and Activity, on a desk's screen and on a phone's, into site/pictures/. The
// second takes every screen of the demo into the test's results, for the docs and for a pull
// request that changes the demo's look. The phone app's picture on the site is one the phone's
// emulator tests took.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page } from "@playwright/test";
import { DEMO_TITLES } from "../../packages/sample/src/index.ts";
import { built, test } from "./fixture.ts";
import { eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, startWorld, type World } from "./world.ts";

const SITE_PICTURES = fileURLToPath(new URL("../../site/pictures/", import.meta.url));

test.skip(process.env["TTASKS_SITE_PICTURES"] === undefined, "taken on request only");
test.skip(({ browserName }) => browserName !== "chromium", "pictures are taken in Chromium");
// The start page shows a picture up to 1,152 px wide: taken at twice the density, it stays sharp on
// a laptop's high-density screen.
test.use({ deviceScaleFactor: 2 });

/** The demo's ID in a world that has it. */
const demoOf = (world: World): string => {
  if (world.demo === undefined) throw new Error("the world has no demo");
  return world.demo.id;
};

/** The demo's projects with a folder in the pictures, under a home of the run's own. */
const FOLDERS = {
  "Wrenfield Books": ["code", "wrenfield"],
  "Wrenfield Books/Web shop": ["code", "wrenfield", "shop"],
  "Wrenfield Books/Stock sync": ["code", "wrenfield", "stock-sync"],
  Studio: ["Documents", "studio"],
  "Studio/Meetup talk": ["Documents", "studio", "meetup-talk"],
} as const;

/**
 * A world with the demo as a person has it. The demo sets no folders, since no other machine has
 * them: here its projects get folders under the run's own home, which the pictures show as ~. Its
 * agents are the world's stand-ins, so their routines are switched on, each at its first time from
 * now, so none runs.
 */
async function demoWorld(): Promise<{ world: World; home: string; close: () => Promise<void> }> {
  const home = mkdtempSync(join(tmpdir(), "demo-home-"));
  const world = await startWorld(built(), { demo: true });
  const close = async () => {
    await world.close();
    rmSync(home, { recursive: true, force: true });
  };
  try {
    const space = demoOf(world);
    const base = async () =>
      ((await world.op(space, "space.status", {})) as { as_of: string }).as_of;
    for (const [project, path] of Object.entries(FOLDERS)) {
      const folder = join(home, ...path);
      mkdirSync(folder, { recursive: true });
      await world.op(space, "folder.manage", {
        action: "set",
        project,
        folder,
        base: await base(),
      });
    }
    for (const routine of world.demo?.agentRoutines ?? []) {
      await world.op(space, "routine.manage", { action: "resume", routine, base: await base() });
    }
  } catch (error) {
    await close();
    throw error;
  }
  return { world, home, close };
}

/** Waits for the page's fonts and for what moves to settle: a window fades in. */
async function settled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.all([...document.fonts].map((face) => face.load()));
    await Promise.all(document.getAnimations().map((a) => a.finished));
  });
}

/** A row's title in the view on screen. */
const row = (page: Page, title: string): Locator =>
  page.locator("main [data-part='title']", { hasText: title }).first();

/** The window's last run, its answer whole at the foot of the thread. */
async function toLastRun(window: Locator): Promise<void> {
  const run = window.locator('[data-entry="run"]').last();
  await expect(run).toBeVisible({ timeout: SLOW_MS });
  // A picture above it that loads later would push it down again.
  await window
    .locator("img")
    .evaluateAll((images) =>
      Promise.all((images as HTMLImageElement[]).map((image) => image.decode().catch(() => null))),
    );
  await run.evaluate((entry) => {
    entry.scrollIntoView({ block: "end" });
  });
  // No line cut in half under the window's head: the rule over Updates stands right under it.
  await window
    .locator("hr")
    .last()
    .evaluate((rule) => {
      let scroller = rule.parentElement;
      while (scroller !== null && scroller.scrollHeight <= scroller.clientHeight) {
        scroller = scroller.parentElement;
      }
      if (scroller === null) return;
      const head = Math.max(
        scroller.getBoundingClientRect().top,
        ...[...scroller.querySelectorAll("*")]
          .filter((element) => {
            // What sticks to the top, not the field that sticks to a phone's foot.
            const style = getComputedStyle(element);
            return style.position === "sticky" && style.top !== "auto";
          })
          .map((element) => element.getBoundingClientRect().bottom),
      );
      scroller.scrollBy(0, rule.getBoundingClientRect().top - head - 8);
    });
}

/** Opens the row's window, and returns it once its thread is drawn. */
async function openRow(page: Page, title: string): Promise<Locator> {
  await row(page, title).click();
  const window = page.locator('[data-part="window-dialog"]');
  await expect(window).toBeVisible({ timeout: SLOW_MS });
  await expect(window.locator('[data-part="window-heading"]')).toContainText(title);
  return window;
}

/** A project's ID in the demo, by its name. */
async function projectId(world: World, name: string): Promise<string> {
  const { projects } = (await world.op(demoOf(world), "group.manage", { action: "list" })) as {
    projects: { id: string; path: string }[];
  };
  const found = projects.find((p) => p.path.endsWith(name));
  if (found === undefined) throw new Error(`the demo has no project ${name}`);
  return found.id;
}

test("[A7.site.pictures] the site's pictures of the demo, in Washi and Sumi @one-browser", async ({
  page,
}) => {
  const { world, home, close } = await demoWorld();
  try {
    const space = demoOf(world);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${space}/today`);
    await showsSpace(page, DEMO_TITLES.space);
    const save = async (name: string) => {
      await settled(page);
      await picture(page, name, { home });
      copyFileSync(test.info().outputPath(name), `${SITE_PICTURES}${name}`);
    };
    await eachTheme(
      world,
      async (theme) => {
        // A desk's screen, and a phone's for the start page on a narrow screen.
        for (const [width, height, size] of [
          [1440, 900, ""],
          [390, 844, "-390"],
        ] as const) {
          await page.setViewportSize({ width, height });
          await page.goto(`${world.origin}/s/${space}/today`);
          await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible({
            timeout: SLOW_MS,
          });
          await save(`today-${theme}${size}.png`);
          await toLastRun(await openRow(page, DEMO_TITLES.answered));
          await save(`task-${theme}${size}.png`);
          await page.goto(`${world.origin}/s/${space}/activity`);
          await expect(page.locator("main li").first()).toBeVisible({ timeout: SLOW_MS });
          await save(`activity-${theme}${size}.png`);
        }
      },
      ["washi", "sumi"],
    );
  } finally {
    await close();
  }
});

test("[A7.site.demo] every screen of the demo, at the width of a desk and of a phone @one-browser", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const { world, home, close } = await demoWorld();
  try {
    const space = demoOf(world);
    const wrenfield = await projectId(world, DEMO_TITLES.project);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${space}/today`);
    await showsSpace(page, DEMO_TITLES.space);
    /** The screen `open` shows, at each width, as `<name>-<theme>-<width>.png`. */
    const shoot = async (
      name: string,
      theme: string,
      open: () => Promise<void>,
      widths: readonly number[] = [1440],
    ) => {
      for (const width of widths) {
        await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
        await open();
        await settled(page);
        await picture(page, `${name}-${theme}-${String(width)}.png`, { home });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    };
    const view = (path: string, ready: () => Locator) => async () => {
      await page.goto(`${world.origin}/s/${space}/${path}`);
      await expect(ready()).toBeVisible({ timeout: SLOW_MS });
    };
    const list = (path: string) => view(path, () => page.locator("main li").first());
    const phone = [1440, 390] as const;
    await eachTheme(
      world,
      async (theme) => {
        await shoot(
          "today",
          theme,
          view("today", () => page.getByRole("heading", { name: "Needs you" })),
          phone,
        );
        await shoot("inbox", theme, list("inbox"), phone);
        await shoot("open", theme, list("open"));
        await shoot("project", theme, list(`project/${wrenfield}`), phone);
        await shoot(
          "library",
          theme,
          view(`project/${wrenfield}/library`, () => page.getByText(DEMO_TITLES.page)),
        );
        await shoot("page", theme, async () => {
          await view(`project/${wrenfield}/library`, () => page.getByText(DEMO_TITLES.page))();
          await page.getByText(DEMO_TITLES.page).first().click();
          await expect(page.getByRole("heading", { name: DEMO_TITLES.page })).toBeVisible({
            timeout: SLOW_MS,
          });
        });
        await shoot(
          "task-answer",
          theme,
          async () => {
            await list("today")();
            await toLastRun(await openRow(page, DEMO_TITLES.answered));
          },
          phone,
        );
        await shoot("task-question", theme, async () => {
          await list("today")();
          await openRow(page, DEMO_TITLES.asking);
        });
        const routines = view("routines", () => page.getByText(DEMO_TITLES.routine));
        await shoot("routines", theme, routines);
        await shoot("routine", theme, async () => {
          await routines();
          await page
            .locator('main [data-part="routine"]', { hasText: DEMO_TITLES.routine })
            .locator('[data-part="routine-open"]')
            .click();
          await expect(
            page.locator('[data-part="window-dialog"] [data-part="routine-title"]'),
          ).toHaveValue(DEMO_TITLES.routine, { timeout: SLOW_MS });
        });
        await shoot("agents", theme, list("agents"), phone);
        await shoot("activity", theme, list("activity"), phone);
        await shoot("library-space", theme, list("library"));
        await shoot("search", theme, async () => {
          await list("today")();
          await page.getByRole("textbox", { name: "Search" }).fill(DEMO_TITLES.search);
          await expect(page.locator("main li").first()).toBeVisible({ timeout: SLOW_MS });
        });
        await shoot("panel", theme, async () => {
          await list("open")();
          const window = await openRow(page, DEMO_TITLES.answered);
          await window.locator('[data-part="window-dock"]').click();
          await expect(page.locator("aside[data-panel]")).toBeVisible({ timeout: SLOW_MS });
        });
        // The panel stays docked until it is closed.
        await page.locator('[data-part="panel-toggle"]').click();
      },
      ["washi", "sumi"],
    );
  } finally {
    await close();
  }
});

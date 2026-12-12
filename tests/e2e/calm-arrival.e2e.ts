// Nothing that stands on the page moves when the rest of its data arrives: the top bar while the
// space's first snapshot is on its way, a project's Open and Run while the space's last agent
// choice is read, and Settings > Backups while each folder's backups are read. Each read is held
// back until the page stands with what it has, then let go. Against the demo space.
import { expect, type Page, type Route, type WebSocketRoute } from "@playwright/test";
import { DEMO_TITLES } from "../../packages/sample/src/index.ts";
import { test } from "./fixture.ts";
import { atRest, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

/** The demo's ID in a world that has it. */
const demoOf = (world: World): string => {
  if (world.demo === undefined) throw new Error("the world has no demo");
  return world.demo.id;
};

/**
 * Stands still as a person sees it: every face loaded and every movement that ends ended. A scroll
 * bar that comes with the content takes no width here: it is a limit of its own, not this test's.
 */
async function standing(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (
      !document.adoptedStyleSheets.some((sheet) => sheet.cssRules[0]?.cssText.includes("scrollbar"))
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("* { scrollbar-width: none }");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    await Promise.all([...document.fonts].map((face) => face.load()));
  });
  await atRest(page);
}

/**
 * Notes where each thing in view that shows the person something stands. The check it returns
 * names each one still on the page that moved more than a pixel since.
 */
async function inView(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen = new Map<Element, { x: number; y: number }>();
    for (const e of document.querySelectorAll("a, button, input, h1, h2, h3, li, p, [data-part]")) {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      if (getComputedStyle(e).visibility === "hidden") continue;
      if (e.textContent.trim() === "" && e.querySelector("svg, img") === null) continue;
      seen.set(e, { x: r.x, y: r.y });
    }
    (window as unknown as { stood: typeof seen }).stood = seen;
  });
  return () =>
    page.evaluate(() => {
      const seen = (window as unknown as { stood: Map<Element, { x: number; y: number }> }).stood;
      const moved: string[] = [];
      for (const [e, was] of seen) {
        if (!e.isConnected) continue;
        const r = e.getBoundingClientRect();
        const dx = Math.round(r.x - was.x);
        const dy = Math.round(r.y - was.y);
        if (Math.abs(r.x - was.x) <= 1 && Math.abs(r.y - was.y) <= 1) continue;
        const name =
          e.getAttribute("data-part") ??
          e.getAttribute("aria-label") ??
          e.textContent.trim().slice(0, 40);
        moved.push(`${e.tagName.toLowerCase()} ${name}: ${String(dx)}, ${String(dy)}`);
      }
      return moved;
    });
}

/** Holds every request to `path` (under /api/v1/) until the returned release; it answers them all. */
async function holdPath(page: Page, path: string): Promise<() => Promise<void>> {
  const held: Route[] = [];
  let open = false;
  await page.route(`**/api/v1/${path}`, (route) => {
    if (open) void route.continue();
    else held.push(route);
  });
  return async () => {
    open = true;
    const answered = held.map((route) =>
      route
        .request()
        .response()
        .then((response) => response?.finished()),
    );
    for (const route of held.splice(0)) await route.continue();
    await Promise.all(answered);
  };
}

test.describe("[A7.calm.arrival] What stands on the page stays where it is when the rest of its data arrives", () => {
  test("the top bar, while the space's first snapshot is on its way", async ({ page, demo }) => {
    const space = demoOf(demo);
    // The feed's snapshot, and what follows it in its order.
    const held: (() => void)[] = [];
    let holding = true;
    await page.routeWebSocket(/\/api\/v1\/ws/u, (ws: WebSocketRoute) => {
      const server = ws.connectToServer();
      server.onMessage((message) => {
        const snapshot = String(message).includes('"type":"snapshot"');
        if (holding && (snapshot || held.length > 0)) {
          held.push(() => {
            ws.send(message);
          });
        } else ws.send(message);
      });
    });
    await signIn(page, demo, `/s/${space}/today`);
    await expect(page.locator('[data-part="top-new"]')).toBeVisible({ timeout: SLOW_MS });
    await standing(page);
    const moved = await inView(page);
    holding = false;
    for (const send of held.splice(0)) send();
    await expect(
      page.locator("main [data-part='title']", { hasText: DEMO_TITLES.answered }).first(),
    ).toBeVisible({ timeout: SLOW_MS });
    await standing(page);
    expect(await moved()).toEqual([]);
  });

  test("a project's Open and Run, while the space's last agent choice is read", async ({
    page,
    demo,
  }) => {
    const space = demoOf(demo);
    const { projects } = (await demo.op(space, "group.manage", { action: "list" })) as {
      projects: { id: string; path: string }[];
    };
    const project = projects.find((p) => p.path.endsWith(DEMO_TITLES.project))?.id ?? "";
    await signIn(page, demo, `/s/${space}/today`);
    const release = await holdPath(page, "launch/busy");
    await page.goto(`${demo.origin}/s/${space}/project/${project}`);
    await expect(page.getByRole("navigation", { name: "Where this project is" })).toBeVisible({
      timeout: SLOW_MS,
    });
    await expect(page.locator("main li[data-task]").first()).toBeVisible({ timeout: SLOW_MS });
    await standing(page);
    const moved = await inView(page);
    await release();
    // The demo's last run named its model, which Run names once the choice is read.
    await expect(page.locator('[data-part="node-run"]')).toBeVisible({ timeout: SLOW_MS });
    await expect(page.locator('[data-part="node-run"]')).toContainText(" · ", {
      timeout: SLOW_MS,
    });
    await standing(page);
    expect(await moved()).toEqual([]);
  });

  test("Settings > Backups, while each folder's backups are read", async ({ page, demo }) => {
    const space = demoOf(demo);
    await signIn(page, demo, `/s/${space}/today`);
    const release = await holdPath(page, "machine/backups_read");
    await page.goto(`${demo.origin}/s/${space}/today?settings=backups`);
    const section = page.locator('[data-part="backups"]');
    await expect(section.getByText("Looking…").first()).toBeVisible({ timeout: SLOW_MS });
    await standing(page);
    const moved = await inView(page);
    await release();
    await expect(section.getByText("Looking…")).toHaveCount(0, { timeout: SLOW_MS });
    await expect(section.getByRole("button", { name: /^Back up .* now$/u }).first()).toBeVisible();
    await standing(page);
    expect(await moved()).toEqual([]);
  });
});

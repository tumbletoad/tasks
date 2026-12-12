// Nothing that stands on the page moves when the rest of its data arrives: the top bar while the
// space's first snapshot is on its way, a project's Open and Run while the space's last agent
// choice is read, and Settings > Backups while each folder's backups are read. Each read is held
// back until the page stands with what it has, then let go. Against the demo space.
import { expect, type Page, type Route, type WebSocketRoute } from "@playwright/test";
import { DEMO_TITLES } from "../../packages/sample/src/index.ts";
import { demoOf, inView, standing } from "./calm.ts";
import { test } from "./fixture.ts";
import { signIn } from "./page.ts";
import { SLOW_MS } from "./world.ts";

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

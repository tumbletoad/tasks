// The app shell end to end, in Chromium and Firefox, against the real service
// process with fixture data.
//
// Verify line: No style is blocked under the strict CSP. Switching space in one tab leaves another
// tab on its space, and a new tab opens the default space. (The contrast and the lint are unit
// tests: packages/web/src/theme/contrast.test.ts, scripts/lint-rules.test.ts.)
import { dirname } from "node:path";
import { expect, type Locator, type Page, type Route, type WebSocketRoute } from "@playwright/test";
import { CLI_NAME, PRODUCT_ID, PRODUCT_NAME } from "../../packages/brand/src/index.ts";
import { SUMI, WASHI } from "../../packages/web/src/theme/themes.ts";
import { test } from "./fixture.ts";
import {
  quickAdd,
  answerOf,
  eachTheme,
  taskWindow,
  picture,
  pictures,
  showsSpace,
  signIn,
  spaceSwitcher,
  violations,
  watchViolations,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const THEME_KEY = `${PRODUCT_ID}.theme`;

/** The top field at rest: it searches, and holds no draft. */
const field = (page: Page) => page.getByRole("textbox", { name: "Search" });
const spaces = (page: Page) => page.getByRole("dialog", { name: "Spaces on this computer" });

/** Chooses a theme the way a person does: a press on its label (the radio itself is hidden). */
/** The service's answer to the page's choice of `theme`. */
const kept = (page: Page, theme: string) =>
  page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/machine/pref") &&
      response.request().postData()?.includes(`"value":"${theme}"`) === true,
  );

async function choose(page: Page, theme: string): Promise<void> {
  await page.locator("label", { hasText: theme }).click();
  await expect(page.getByRole("radio", { name: new RegExp(`^${theme}`) })).toBeChecked();
}

/** Opens the switcher and picks `name`: this tab only moves to that space. */
async function switchTo(page: Page, from: string, name: string): Promise<void> {
  await spaceSwitcher(page, from).click();
  await spaces(page).getByRole("link", { name }).click();
  await showsSpace(page, name);
}

test.describe("[A7.3.12.m5-01.e2e.space-per-tab] Each tab keeps its space; a new tab opens the default", () => {
  test("switching space in one tab leaves another tab on its space, and a new tab opens the default space", async ({
    context,
    world,
  }) => {
    const { origin, mira, studio } = world;
    const project = test.info().project.name;
    const a = await context.newPage();
    const b = await context.newPage();
    await signIn(a, world, `/s/${mira.id}`);
    await showsSpace(a, mira.name);
    await expect(a).toHaveURL(`${origin}/s/${mira.id}/today`);
    // The second tab uses the token the first one stored, on a view of its own.
    await b.goto(`${origin}/s/${mira.id}/inbox`);
    await showsSpace(b, mira.name);
    await expect(b.getByRole("link", { name: /^Inbox, \d+ tasks?$/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Drafts in both tabs, then tab A switches to Studio.
    const draftA = `Ask about the lease (${project})`;
    const draftB = `Return the library books (${project})`;
    const fieldA = await quickAdd(a);
    const fieldB = await quickAdd(b);
    await fieldA.fill(draftA);
    await fieldB.fill(draftB);
    await switchTo(a, mira.name, studio.name);
    await expect(a).toHaveURL(`${origin}/s/${studio.id}/today`);
    // Studio's Today, live: its tasks wait in the Inbox, so nothing is planned.
    await expect(a.getByText("Nothing planned.")).toBeVisible();
    await expect(a.getByRole("link", { name: /^Inbox, \d+ tasks?$/ })).toBeVisible();
    await expect(field(a)).toHaveValue("");

    // Tab B is still on Mira: its route, its draft, and a feed of Mira's that still delivers.
    await expect(b).toHaveURL(`${origin}/s/${mira.id}/inbox`);
    await showsSpace(b, mira.name);
    await expect(fieldB).toHaveValue(draftB);
    await fieldB.press("Enter");
    await expect(b.locator('[data-part="title"]', { hasText: draftB })).toBeVisible();
    await expect(a.locator('[data-part="title"]', { hasText: draftB })).toHaveCount(0);

    // Back to Mira in tab A: its draft is still there, and B's add is in Mira's Inbox.
    await switchTo(a, studio.name, mira.name);
    await quickAdd(a);
    await expect(fieldA).toHaveValue(draftA);
    await a.getByRole("link", { name: /^Inbox, \d+ tasks?$/ }).click();
    await expect(a.locator('[data-part="title"]', { hasText: draftB })).toBeVisible();
    await a.goBack();
    await expect(a).toHaveURL(`${origin}/s/${mira.id}/today`);

    // Make default: Studio. It changes only what a new tab opens.
    await spaceSwitcher(a, mira.name).click();
    await spaces(a)
      .getByRole("button", { name: `Make ${studio.name} the default space` })
      .click();
    await expect(a.getByText(`New tabs open ${studio.name}.`)).toBeVisible();
    await expect(spaces(a).getByText("Default", { exact: true })).toBeVisible();
    await a.keyboard.press("Escape");
    await expect(a).toHaveURL(`${origin}/s/${mira.id}/today`);
    await expect(b).toHaveURL(`${origin}/s/${mira.id}/inbox`);
    await showsSpace(b, mira.name);

    const c = await context.newPage();
    await c.goto(`${origin}/`);
    await expect(c).toHaveURL(`${origin}/s/${studio.id}/today`, { timeout: SLOW_MS });
    await showsSpace(c, studio.name);
    // A task link without a space opens in the default space too, on the task's host view: S-1
    // is in the Inbox.
    await c.goto(`${origin}/?task=S-1`);
    await expect(c).toHaveURL(`${origin}/s/${studio.id}/inbox?task=S-1`);
    await expect(taskWindow(c, "S-1")).toBeVisible({ timeout: SLOW_MS });
    await c.keyboard.press("Escape");
    await expect(taskWindow(c, "S-1")).toHaveCount(0);

    // And back: Mira is the default again, so the world's other tests see the machine as it was.
    await spaceSwitcher(c, studio.name).click();
    await spaces(c)
      .getByRole("button", { name: `Make ${mira.name} the default space` })
      .click();
    await expect(c.getByText(`New tabs open ${mira.name}.`)).toBeVisible();
    const d = await context.newPage();
    await d.goto(`${origin}/`);
    await expect(d).toHaveURL(`${origin}/s/${mira.id}/today`, { timeout: SLOW_MS });
    await expect(c).toHaveURL(`${origin}/s/${studio.id}/inbox`);
  });
});

test.describe("[A7.3.12.m5-01.e2e.strict-csp] The shell under the strict CSP", () => {
  test("no style is blocked: React Aria's style takes the nonce, the bundled fonts load, nothing leaves the origin", async ({
    page,
    world,
  }) => {
    await watchViolations(page);
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url()));
    const response = await signIn(page, world, `/s/${world.mira.id}`);
    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp).toMatch(/style-src 'self' 'nonce-[A-Za-z0-9+/]{22}=='/);
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    await showsSpace(page, world.mira.name);

    // A press on React Aria's controls: the switcher's popover, Settings' radio group.
    await spaceSwitcher(page, world.mira.name).click();
    await expect(spaces(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(`${world.origin}/s/${world.mira.id}/today?settings=`);
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    /** A theme's ground as the browser computes it. */
    const ground = (hex: string) =>
      `rgb(${[1, 3, 5].map((at) => String(Number.parseInt(hex.slice(at, at + 2), 16))).join(", ")})`;
    const sumiGround = ground(SUMI.tokens.bg);
    const washiGround = ground(WASHI.tokens.bg);
    // The default follows the machine: on a dark one, Sumi.
    await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
    await page.emulateMedia({ colorScheme: "dark" });
    expect(await background()).toBe(sumiGround);
    await choose(page, "Washi");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "washi");
    expect(await background()).toBe(washiGround);
    await page.emulateMedia({ colorScheme: "dark" });
    // A choice made while another is on its way is sent after that one's answer: the reload waits
    // until the service kept System.
    const system = kept(page, "system");
    await choose(page, "System");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
    expect(await background()).toBe(sumiGround);
    await page.emulateMedia({ colorScheme: "light" });
    expect(await background()).toBe(washiGround);
    // The choice holds after a reload.
    await system;
    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
    const sumi = kept(page, "sumi");
    await choose(page, "Sumi");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "sumi");
    // This machine keeps the choice: the browser keeps none of its own.
    expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBeNull();
    await sumi;
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "sumi");
    await page
      .getByRole("dialog", { name: "Settings" })
      .getByRole("button", { name: "Close" })
      .click();

    // The narrow layout's drawer is a React Aria modal too.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Views and projects" });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("link", { name: /^Open, \d+ tasks?$/ }).click();
    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(`${world.origin}/s/${world.mira.id}/open`);

    // Every style element carries the page's nonce; no inline style attribute came from markup.
    const styles = await page.evaluate(() => {
      const nonce = document.querySelector('meta[name="csp-nonce"]')?.getAttribute("content");
      return [...document.querySelectorAll("style")].map((s) => ({
        id: s.id,
        ok: nonce !== null && nonce !== undefined && s.nonce === nonce,
      }));
    });
    expect(styles.length).toBeGreaterThan(0);
    expect(styles.every((s) => s.ok)).toBe(true);
    // Every script and stylesheet the live page holds is a file of the build with its hash.
    const files = await page.evaluate(() =>
      [...document.querySelectorAll("script[src], link[rel=stylesheet]")].map(
        (el) =>
          `${el.getAttribute("src") ?? el.getAttribute("href") ?? ""} ${el.getAttribute("integrity") ?? "no hash"}`,
      ),
    );
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const file of files) expect(file).toMatch(/^\/assets\/\S+ sha384-/);

    // The bundled faces load from this origin.
    const faces = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family);
    });
    expect(faces.map((f) => f.replaceAll('"', ""))).toContain("Inter Variable");
    for (const url of requests) {
      expect(url.startsWith(`${world.origin}/`) || url.startsWith("ws://127.0.0.1:"), url).toBe(
        true,
      );
    }

    // The web app manifest, its icons, and no service worker.
    const manifest = await page.request.get(`${world.origin}/manifest.webmanifest`);
    expect(manifest.status()).toBe(200);
    const body = (await manifest.json()) as {
      name: string;
      start_url: string;
      icons: { src: string }[];
    };
    expect(body.name).toBe(PRODUCT_NAME);
    expect(body.start_url).toBe("/");
    for (const icon of body.icons) {
      expect((await page.request.get(`${world.origin}${icon.src}`)).status(), icon.src).toBe(200);
    }
    const workers = await page.evaluate(async () =>
      "serviceWorker" in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0,
    );
    expect(workers).toBe(0);
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("[A5.3.19.e2e.screens] The shell in Sumi, Washi and System, wide and narrow", () => {
  test("screenshots of every theme at 1,440 and 390 px, with the switcher and the drawer open", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/task/${world.task.ref}`);
    const row = page.locator(`li[data-task="${world.task.ref}"]`);
    // The task's host view, its window closed: the shell is what the pictures show.
    await expect(taskWindow(page, world.task.ref)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(taskWindow(page, world.task.ref)).toBeHidden();
    // System is shown with the machine in light mode, so it differs from Sumi.
    const schemes = { sumi: "dark", washi: "dark", system: "light" } as const;
    const shown = pictures() ? (["sumi", "washi", "system"] as const) : (["sumi"] as const);
    await eachTheme(
      world,
      async (theme) => {
        // Reduced motion: no transition is caught half way in a screenshot.
        await page.emulateMedia({ colorScheme: schemes[theme], reducedMotion: "reduce" });
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.reload();
        await expect(row).toBeVisible();
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 900 });
          const scroll = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(scroll, `horizontal scroll at ${String(width)} px`).toBeLessThanOrEqual(0);
          await picture(page, `shell-${theme}-${String(width)}.png`, { fullPage: true });
        }
        await page.getByRole("button", { name: "Menu" }).click();
        await expect(page.getByRole("dialog", { name: "Views and projects" })).toBeVisible();
        await picture(page, `shell-${theme}-390-drawer.png`);
        await page.keyboard.press("Escape");
        await page.setViewportSize({ width: 1440, height: 900 });
        await spaceSwitcher(page, world.mira.name).click();
        await expect(spaces(page).getByRole("link", { name: world.studio.name })).toBeVisible();
        await picture(page, `shell-${theme}-1440-spaces.png`);
        await page.keyboard.press("Escape");
      },
      shown,
    );
  });
});

/** The tab's feed sockets, each with a switch that holds what the service sends it. */
interface Feed {
  hold: boolean;
  readonly held: (string | Buffer)[];
  release(): void;
}

/** Routes the page's feed sockets through the test, so a test can hold back a confirmation. */
async function feeds(page: Page): Promise<Feed[]> {
  const sockets: Feed[] = [];
  await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
    const server = ws.connectToServer();
    const feed: Feed = {
      hold: false,
      held: [],
      release() {
        this.hold = false;
        for (const message of this.held.splice(0)) ws.send(message);
      },
    };
    sockets.push(feed);
    server.onMessage((message) => {
      if (feed.hold) feed.held.push(message);
      else ws.send(message);
    });
  });
  return sockets;
}

test.describe("[A7.3.12.m5-01.e2e.add-once] An add on its way is sent once, and its text goes once", () => {
  test("Enter again before the feed confirms sends nothing more; the add lands once", async ({
    page,
    world,
  }) => {
    const sockets = await feeds(page);
    const adds: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/task.add")) adds.push(request.url());
    });
    // The Inbox, where the add field puts a task.
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(field(page)).toBeEnabled();
    const feed = sockets.at(-1);
    if (feed === undefined) throw new Error("the page opened no feed");

    // The service takes the add, but its confirmation is held back.
    feed.hold = true;
    const title = `Water the office plants (${test.info().project.name})`;
    const top = await quickAdd(page);
    await top.fill(title);
    await Promise.all([page.waitForResponse("**/api/v1/op/task.add"), top.press("Enter")]);
    await top.press("Enter");
    await expect(top).toHaveValue(title);

    feed.release();
    await expect(page.locator('[data-part="title"]', { hasText: title })).toHaveCount(1, {
      timeout: SLOW_MS,
    });
    await expect(top).toHaveValue("");
    expect(adds).toHaveLength(1);
  });

  test("the next draft typed before the feed confirms an add stays in the field", async ({
    page,
    world,
  }) => {
    const sockets = await feeds(page);
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(field(page)).toBeEnabled();
    const feed = sockets.at(-1);
    if (feed === undefined) throw new Error("the page opened no feed");

    feed.hold = true;
    const project = test.info().project.name;
    const first = `Call the plumber (${project})`;
    const second = `Water the plants (${project})`;
    const top = await quickAdd(page);
    await top.fill(first);
    await Promise.all([page.waitForResponse("**/api/v1/op/task.add"), top.press("Enter")]);
    // The person goes on typing the next one while the first waits for its confirmation.
    await top.fill(second);
    feed.release();
    await expect(page.locator('[data-part="title"]', { hasText: first })).toHaveCount(1, {
      timeout: SLOW_MS,
    });
    await expect(top).toHaveValue(second);
  });

  test("a switch of space before the feed confirms an add leaves no draft of it behind", async ({
    page,
    world,
  }) => {
    const sockets = await feeds(page);
    await signIn(page, world, `/s/${world.mira.id}`);
    await showsSpace(page, world.mira.name);
    await expect(field(page)).toBeEnabled();
    const feed = sockets.at(-1);
    if (feed === undefined) throw new Error("the page opened no feed");

    feed.hold = true;
    const title = `Send the meeting notes (${test.info().project.name})`;
    const top = await quickAdd(page);
    await top.fill(title);
    await Promise.all([page.waitForResponse("**/api/v1/op/task.add"), top.press("Enter")]);
    // The old space's session stops with its confirmation still held back.
    await switchTo(page, world.mira.name, world.studio.name);
    await switchTo(page, world.studio.name, world.mira.name);
    await page.getByRole("link", { name: /^Inbox, \d+ tasks?$/ }).click();
    await expect(page.locator('[data-part="title"]', { hasText: title })).toHaveCount(1, {
      timeout: SLOW_MS,
    });
    await expect(field(page)).toHaveValue("");
  });
});

/** A fixture task's host view with the task's window open: its project's screen. */
const hostOf = (world: World, ref: string) =>
  new RegExp(`^${world.origin}/s/${world.mira.id}/project/[a-z0-9_]+\\?task=${ref}$`);

test.describe("[A7.3.12.m5-01.e2e.task-links] A route that names a task opens that task", () => {
  test("the chooser of a machine without a default keeps the task a link named", async ({
    page,
    world,
  }) => {
    // The machine's default is unset, as the page reads it: the person chooses the space.
    await page.route("**/api/v1/space/list", async (route) => {
      const response = await answerOf(route);
      const body = (await response.json()) as { result: Record<string, unknown> };
      await route.fulfill({
        response,
        json: { ...body, result: { ...body.result, default: null } },
      });
    });
    // The link `ttasks open <task>` makes without a space.
    await signIn(page, world, `/task/${world.task.ref}`);
    await page.getByRole("link", { name: world.mira.name }).click();
    // The task route lands on the task's host view, the task in its URL.
    await expect(page).toHaveURL(hostOf(world, world.task.ref));
    await expect(taskWindow(page, world.task.ref)).toBeVisible();
  });

  test("going from one task's route to another's, and back, opens the window of the task each names", async ({
    page,
    world,
  }) => {
    const first = taskWindow(page, world.task.ref);
    const second = taskWindow(page, world.spare.ref);
    await signIn(page, world, `/s/${world.mira.id}/task/${world.task.ref}`);
    await expect(first).toBeVisible();
    // A navigation inside the page, as the router makes one.
    await page.evaluate((path) => {
      history.pushState(null, "", path);
    }, `/s/${world.mira.id}/task/${world.spare.ref}`);
    // One window at a time, whether the two share a screen or not.
    const expanded = page.locator('[data-part="window-dialog"]');
    await expect(second).toBeVisible();
    await expect(expanded).toHaveCount(1);
    await expect(page).toHaveURL(hostOf(world, world.spare.ref));
    await page.goBack();
    await expect(page).toHaveURL(hostOf(world, world.task.ref));
    await expect(first).toBeVisible();
    await expect(expanded).toHaveCount(1);
  });
});

/** The service's words for a space an older version made (space-errors.ts), as its list sends them. */
const OLDER = `An older version of ${PRODUCT_NAME} made this, in a format this version does not open or restore. That version still opens it and restores its backups. Nothing in the folder was changed.`;

/** The service's words for the page (space-ways.ts), where a button beside them gets it out. */
const NEEDS_RECOVERY =
  "A crash left an unfinished change beside this space's database, so it was not opened. Recover plays the change back into a checked copy, which takes the folder's place. The folder as it was is kept beside it.";
const MISSING = (folder: string) =>
  `There is no space in ${folder} now. If its drive is not connected, connect it, then try again. If you moved it, open it where it is with Open folder.`;
const WAITS =
  "This space waits for its upgrade, which makes a backup first, and its backups folder (/media/backup/ttasks) is missing. Reconnect the drive it is on.";
const OPEN_FAILED = (folder: string) =>
  `The space could not be opened. Try again. If it keeps failing, restore its newest backup into a new folder: ${CLI_NAME} space restore latest ${folder} --to <new folder>.`;

test.describe("[A5.3.3.e2e.not-open] A space that is not open says why and what to do", () => {
  test("a machine whose only space needs recovery offers Recover, never space create @one-browser", async ({
    page,
    world,
  }) => {
    // The service's answer for a space whose open was refused before it learned its ID: its
    // entry names the ID it was registered with.
    await page.route("**/api/v1/space/list", async (route) => {
      const response = await answerOf(route);
      const body = (await response.json()) as { result: Record<string, unknown> };
      await route.fulfill({
        response,
        json: {
          ...body,
          result: {
            spaces: [],
            unopened: [
              {
                id: `sp_${"2".repeat(26)}`,
                state: "unavailable",
                reason: "needs_recovery",
                message: NEEDS_RECOVERY,
                folder: "~/spaces/mira",
                action: "recover",
              },
            ],
            default: null,
          },
        },
      });
    });
    await signIn(page, world, "/");
    const lead = page.locator('[data-part="waiting"]');
    await expect(lead).toHaveAttribute("data-why", "needs_recovery");
    await expect(
      lead.getByRole("heading", { name: "A space on this computer is not open" }),
    ).toBeVisible();
    await expect(lead).toContainText(NEEDS_RECOVERY);
    await expect(lead.getByRole("button", { name: "Recover" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Get started" })).toHaveCount(0);
    await expect(page.getByText(`${CLI_NAME} space`)).toHaveCount(0);
    await picture(page, "landing-needs-recovery.png");
  });

  test("a space an older version made says that version still opens it, and offers nothing to run @one-browser", async ({
    page,
    world,
  }) => {
    await page.route("**/api/v1/space/list", async (route) => {
      const response = await answerOf(route);
      const body = (await response.json()) as { result: Record<string, unknown> };
      await route.fulfill({
        response,
        json: {
          ...body,
          result: {
            spaces: [
              {
                id: world.mira.id,
                name: "Old",
                state: "unavailable",
                reason: "format_too_old",
                message: OLDER,
              },
            ],
            unopened: [],
            default: null,
          },
        },
      });
    });
    await signIn(page, world, "/");
    const lead = page.locator('[data-part="waiting"]');
    await expect(lead).toHaveAttribute("data-why", "format_too_old");
    await expect(lead.getByRole("heading", { name: "Old is not open" })).toBeVisible();
    await expect(lead.getByRole("paragraph")).toHaveText(OLDER);
    await expect(lead.getByRole("button")).toHaveCount(0);
    await picture(page, "landing-older-format.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await picture(page, "landing-older-format-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("a link to a space the machine does not have says so, and never lands on the default", async ({
    page,
    world,
  }) => {
    // A name where the ID goes, as an older command line wrote it, with any character a name
    // may hold: the page offers the spaces and chooses none, also after the sign-in.
    for (const name of ["Shared List", "Café"]) {
      await signIn(page, world, `/s/${name}/task/M-1`);
      await expect(page.locator('[data-part="unknown-space"]')).toHaveText(
        "This link names a space this computer does not have, so no space was opened.",
      );
      await expect(page).toHaveURL(/\/s\/unknown$/);
    }
    await signIn(page, world, "/s/Mira/task/M-1");
    await expect(page.locator('[data-part="unknown-space"]')).toBeVisible();
    await expect(field(page)).toHaveCount(0);
    await picture(page, "landing-unknown-space.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await picture(page, "landing-unknown-space-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: world.mira.name }).click();
    await showsSpace(page, world.mira.name);
    // An ID of no space here: its page says so, and sends nobody to the command line.
    await signIn(page, world, `/s/sp_${"0".repeat(26)}`);
    await expect(page.locator('[data-part="not-shown"]')).toContainText(
      "This space is not on this computer",
    );
    await expect(page.getByText(`${CLI_NAME} space list`)).toHaveCount(0);
    await expect(page).toHaveURL(/\/s\/sp_0{26}/);
  });

  test("a tab of a space whose folder is away says why in the service's words; a list that cannot be read says so", async ({
    page,
    world,
  }) => {
    // A registered space that did not open at the start: listed by the ID its entry names.
    const away = `sp_${"1".repeat(26)}`;
    let unread = false;
    await page.route("**/api/v1/space/list", async (route) => {
      if (unread) {
        await route.fulfill({ status: 500, json: { error: { code: "internal", message: "" } } });
        return;
      }
      const response = await answerOf(route);
      const body = (await response.json()) as { result: Record<string, unknown> };
      await route.fulfill({
        response,
        json: {
          ...body,
          result: {
            ...body.result,
            unopened: [
              {
                id: away,
                state: "unavailable",
                reason: "missing",
                message: MISSING("~/spaces/lab"),
                folder: "~/spaces/lab",
                action: "again",
              },
            ],
          },
        },
      });
    });
    await signIn(page, world, `/s/${away}`);
    const said = page.locator('[data-part="not-shown"]');
    await expect(said).toContainText(MISSING("~/spaces/lab"));
    await expect(said.getByRole("button", { name: "Try again" })).toBeEnabled();
    await expect(page.getByText(`${CLI_NAME} space`)).toHaveCount(0);
    unread = true;
    await page.reload();
    await expect(said).toContainText("What this space is now could not be read.");
  });
});

/** A row of the page's space list, as a test changes it. */
type Row = Readonly<Record<string, unknown>>;
interface Listed {
  readonly spaces: readonly Row[];
  readonly unopened: readonly Row[];
  readonly default: string | null;
}

/** A folder as long as a person's may be, in the service's words for a space that did not open. */
const LONG = "~/Documents/Clients/harbour-studio/2026/planning-and-archive/the-studio-space";

/** Answers the page's list as the service does, as `change` makes it while it returns a list. */
async function listAs(page: Page, change: (listed: Listed) => Listed | undefined): Promise<void> {
  await page.route("**/api/v1/space/list", async (route) => {
    const response = await answerOf(route);
    const body = (await response.json()) as { result: Listed };
    await route.fulfill({
      response,
      json: { ...body, result: change(body.result) ?? body.result },
    });
  });
}

/** `row` as the service lists it when it is not open: no copy, and why. */
const notOpenRow = (row: Row, why: Row): Row => ({
  ...Object.fromEntries(Object.entries(row).filter(([key]) => key !== "copy")),
  ...why,
});

/** Whether `dialog` stands in front of the page: every point of it shows the dialog itself. */
const inFront = (dialog: Locator) =>
  dialog.evaluate((element) => {
    // A modal question makes the rest of the page inert, and hit testing skips what is inert:
    // lift it while sampling, so what is painted over the question is found.
    const inert = [...document.querySelectorAll("[inert]")];
    for (const each of inert) each.removeAttribute("inert");
    const box = element.getBoundingClientRect();
    const steps = [0.05, 0.25, 0.5, 0.75, 0.95];
    const front = steps.every((x) =>
      steps.every((y) => {
        const at = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
        return at !== null && element.contains(at);
      }),
    );
    for (const each of inert) each.setAttribute("inert", "");
    return front;
  });

/** The page's presses of `way`, each held until the test answers it. */
async function presses(
  page: Page,
  way: "again" | "recover" | "forget" | "restore_offer",
): Promise<Route[]> {
  const held: Route[] = [];
  await page.route(`**/api/v1/space/${way}`, (route) => {
    held.push(route);
  });
  return held;
}

test.describe("[A5.3.3.e2e.ways-out] The page's own way out of a space that is not open", () => {
  test("the tab's Try again says what it does and, refused, why; once the folder is back the space loads", async ({
    page,
    world,
  }) => {
    let away = true;
    let copy: unknown;
    await listAs(page, (listed) => {
      copy = listed.spaces.find((s) => s["id"] === world.mira.id)?.["copy"];
      if (!away) return undefined;
      // A long folder on a drive that is not connected: the words name it.
      const why = {
        state: "unavailable",
        reason: "missing",
        message: MISSING(LONG),
        folder: LONG,
        action: "again",
      };
      return {
        ...listed,
        spaces: listed.spaces.map((s) => (s["id"] === world.mira.id ? notOpenRow(s, why) : s)),
      };
    });
    // A space that is not served: the feed has no snapshot of it to send.
    await page.routeWebSocket(/\/api\/v1\/ws/u, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((message) => {
        const type = (JSON.parse(String(message)) as { type?: unknown }).type;
        ws.send(
          away && type === "snapshot"
            ? JSON.stringify({ type: "error", code: "space_unavailable" })
            : message,
        );
      });
    });
    const held = await presses(page, "again");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    const card = page.locator('[data-part="not-shown"]');
    const again = card.getByRole("button", { name: "Try again" });
    await expect(card).toContainText(MISSING(LONG), { timeout: SLOW_MS });
    await expect(page.getByText(`${CLI_NAME} space`)).toHaveCount(0);
    await eachTheme(world, async (theme) => {
      await page.reload();
      await expect(again).toBeEnabled({ timeout: SLOW_MS });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await picture(page, `ways-out-card-${theme}-${String(width)}.png`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    // Still away: the card says it is working, then why it did not, in the service's words.
    await again.click();
    await expect.poll(() => held.length).toBe(1);
    expect(held[0]?.request().postDataJSON()).toEqual({
      space: world.mira.id,
      folder: LONG,
      action: "again",
    });
    await expect(card.getByRole("status")).toHaveText(`Opening ${world.mira.name} again…`);
    await expect(again).toBeDisabled();
    await picture(page, "ways-out-card-working.png");
    await held[0]?.fulfill({
      status: 404,
      json: { error: { code: "not_found", message: "No space folder is there." } },
    });
    await expect(card.getByRole("alert")).toHaveText("No space folder is there.");
    await expect(card.getByRole("status")).toHaveText("");
    await expect(again).toBeEnabled();
    await picture(page, "ways-out-card-refused.png");

    // Back: the press opens it, and the tab loads the space.
    away = false;
    await again.click();
    await expect.poll(() => held.length).toBe(2);
    await held[1]?.fulfill({ json: { result: { id: world.mira.id, state: "open", copy } } });
    // The switcher names the space on the card too: the composer is what a loaded space shows.
    await expect(field(page)).toBeEditable({ timeout: SLOW_MS });
    await expect(card).toHaveCount(0);
    await showsSpace(page, world.mira.name);
  });

  test("the landing page's notes carry their buttons, two at once with a long folder; a press that leaves the space not open gives the button back, and one that opens it keeps the task link", async ({
    page,
    world,
  }) => {
    let closed = true;
    let copy: unknown;
    await listAs(page, (listed) => {
      copy = listed.spaces.find((s) => s["id"] === world.mira.id)?.["copy"];
      const why = {
        state: "unavailable",
        reason: "open_failed",
        message: OPEN_FAILED(LONG),
        folder: LONG,
        action: "again",
      };
      return closed
        ? {
            spaces: listed.spaces.map((s) => (s["id"] === world.mira.id ? notOpenRow(s, why) : s)),
            unopened: [
              ...listed.unopened,
              {
                id: `sp_${"3".repeat(26)}`,
                state: "unavailable",
                reason: "needs_recovery",
                message: NEEDS_RECOVERY,
                folder: "~/spaces/archive",
                action: "recover",
              },
            ],
            default: null,
          }
        : { ...listed, default: null };
    });
    const held = await presses(page, "again");
    await page.emulateMedia({ reducedMotion: "reduce" });
    // A link to one of Mira's tasks, while Mira is not open.
    await signIn(page, world, "/");
    await page.goto(`${world.origin}/?task=${world.task.ref}`);
    const notes = page.locator('[data-part="not-open"]');
    const failed = notes.filter({ has: page.getByRole("button", { name: "Try again" }) });
    const again = failed.getByRole("button", { name: "Try again" });
    await expect(notes).toHaveCount(2, { timeout: SLOW_MS });
    await expect(failed).toHaveAttribute("data-why", "open_failed");
    await expect(failed).toContainText(`${world.mira.name} is not open. ${OPEN_FAILED(LONG)}`);
    await expect(notes.getByRole("button", { name: "Recover" })).toBeEnabled();
    await eachTheme(world, async (theme) => {
      await page.reload();
      await expect(notes).toHaveCount(2, { timeout: SLOW_MS });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const scroll = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, `horizontal scroll at ${String(width)} px`).toBeLessThanOrEqual(0);
        await picture(page, `ways-out-landing-${theme}-${String(width)}.png`, { fullPage: true });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    // The service answers, and the space is still not open (another program still holds it): the
    // button comes back and says so, with the service's words as they are now.
    await again.click();
    await expect.poll(() => held.length).toBe(1);
    expect(held[0]?.request().postDataJSON()).toEqual({
      space: world.mira.id,
      folder: LONG,
      action: "again",
    });
    await expect(failed.getByRole("status")).toHaveText(`Opening ${world.mira.name} again…`);
    await held[0]?.fulfill({ json: { result: { id: world.mira.id, state: "unavailable" } } });
    await expect(failed.getByRole("alert")).toHaveText("It is still not open.");
    await expect(failed.getByRole("status")).toHaveText("");
    await expect(again).toBeEnabled();
    await expect(notes).toHaveCount(2);

    // Opened: the tab goes where the space links go, with the task it was asked for.
    await again.click();
    await expect.poll(() => held.length).toBe(2);
    closed = false;
    await held[1]?.fulfill({ json: { result: { id: world.mira.id, state: "open", copy } } });
    await expect(taskWindow(page, world.task.ref)).toBeVisible({ timeout: SLOW_MS });
    await expect(page).toHaveURL(
      new RegExp(`/s/${world.mira.id}/[a-z_/0-9]+\\?task=${world.task.ref}$`, "u"),
    );
  });

  test("a machine whose only space waits for its upgrade leads with it: the page opened while it opens settles there by itself; its name, why and Try the upgrade again come before making a new space, and the press opens it", async ({
    page,
    world,
  }) => {
    let now: "opening" | "waiting" | "open" = "opening";
    let copy: unknown;
    let folder: unknown;
    await listAs(page, (listed) => {
      const mira = listed.spaces.find((s) => s["id"] === world.mira.id);
      copy = mira?.["copy"];
      folder = mira?.["folder"];
      if (now === "open" || mira === undefined) return undefined;
      const why =
        now === "opening"
          ? { state: "opening" }
          : { state: "unavailable", reason: "migration_failed", message: WAITS, action: "upgrade" };
      return { spaces: [notOpenRow(mira, why)], unopened: [], default: null };
    });
    const held = await presses(page, "again");
    await page.emulateMedia({ reducedMotion: "reduce" });
    // The page is opened while the service still opens the space, and its upgrade then fails.
    await signIn(page, world, "/");
    const lead = page.locator('[data-part="waiting"]');
    const upgrade = lead.getByRole("button", { name: "Try the upgrade again" });
    await expect(lead).toHaveAttribute("data-why", "opening", { timeout: SLOW_MS });
    await expect(lead.getByRole("paragraph").first()).toHaveText("It is still opening.");
    await expect(upgrade).toHaveCount(0);
    // No reload: the page reads the list again until the space settles.
    now = "waiting";
    await expect(lead).toHaveAttribute("data-why", "migration_failed", { timeout: SLOW_MS });
    await expect(
      lead.getByRole("heading", { name: `${world.mira.name} is not open` }),
    ).toBeVisible();
    await expect(upgrade).toBeVisible();
    await expect(lead.getByRole("paragraph").first()).toHaveText(WAITS);
    await expect(page.getByRole("button", { name: "Get started" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Make a new space" })).toBeVisible();
    // Enter on the welcome makes no space; Tab reaches the way out first.
    await page.keyboard.press("Enter");
    await expect(lead).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(upgrade).toBeFocused();
    await eachTheme(world, async (theme) => {
      await page.reload();
      await expect(upgrade).toBeEnabled({ timeout: SLOW_MS });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const scroll = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, `horizontal scroll at ${String(width)} px`).toBeLessThanOrEqual(0);
        await picture(page, `waits-for-upgrade-${theme}-${String(width)}.png`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    await upgrade.click();
    await expect.poll(() => held.length).toBe(1);
    expect(held[0]?.request().postDataJSON()).toEqual({
      space: world.mira.id,
      folder,
      action: "upgrade",
    });
    await expect(lead.getByRole("status")).toHaveText(
      "Trying the upgrade again. A backup is made first…",
    );
    await expect(upgrade).toBeDisabled();
    await picture(page, "waits-for-upgrade-working.png");
    now = "open";
    await held[0]?.fulfill({ json: { result: { id: world.mira.id, state: "open", copy } } });
    await expect(field(page)).toBeEditable({ timeout: SLOW_MS });
    await showsSpace(page, world.mira.name);
  });

  test("the switcher's notes carry the same buttons inside its popover, and Recover says so without moving the list", async ({
    page,
    world,
  }) => {
    let closed = true;
    let copy: unknown;
    await listAs(page, (listed) => {
      copy = listed.spaces.find((s) => s["id"] === world.quiet.id)?.["copy"];
      if (!closed) return undefined;
      const why = {
        state: "unavailable",
        reason: "needs_recovery",
        message: NEEDS_RECOVERY,
        action: "recover",
      };
      return {
        ...listed,
        spaces: listed.spaces.map((s) => (s["id"] === world.quiet.id ? notOpenRow(s, why) : s)),
        unopened: [
          ...listed.unopened,
          {
            id: `sp_${"3".repeat(26)}`,
            state: "unavailable",
            reason: "open_failed",
            message: OPEN_FAILED(LONG),
            folder: LONG,
            action: "again",
          },
        ],
      };
    });
    const held = await presses(page, "recover");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const dialog = spaces(page);
    const notes = dialog.locator('[data-part="not-open"]');
    /** Opens the switcher where it is at this width: in the drawer on a narrow screen. */
    const open = async (width: number) => {
      if (width < 600) {
        await page.getByRole("button", { name: "Menu" }).click();
        await expect(page.getByRole("dialog", { name: "Views and projects" })).toBeVisible();
      }
      await spaceSwitcher(page, world.mira.name).click();
      await expect(notes).toHaveCount(2);
    };
    await eachTheme(world, async (theme) => {
      for (const [width, height] of [
        [1440, 900],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width, height });
        await page.reload();
        await expect(field(page)).toBeEditable({ timeout: SLOW_MS });
        await open(width);
        // The popover holds its notes: it stays on screen, and what does not fit scrolls in it.
        const popover = dialog.locator("..");
        const box = await popover.boundingBox();
        expect(box).not.toBeNull();
        expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
        expect(
          await popover.evaluate((element) => element.scrollWidth - element.clientWidth),
        ).toBeLessThanOrEqual(0);
        await picture(page, `ways-out-switcher-${theme}-${String(width)}.png`);
        await page.keyboard.press("Escape");
      }
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await showsSpace(page, world.mira.name);
    await open(1440);
    const list = dialog.getByRole("list").first();
    const before = await list.boundingBox();
    const recovering = notes.filter({ has: page.getByRole("button", { name: "Recover" }) });
    await recovering.getByRole("button", { name: "Recover" }).click();
    await expect.poll(() => held.length).toBe(1);
    expect(held[0]?.request().postDataJSON()).toMatchObject({ space: world.quiet.id });
    await expect(recovering.getByRole("status")).toHaveText(`Recovering ${world.quiet.name}…`);
    expect(await list.boundingBox()).toEqual(before);
    await picture(page, "ways-out-switcher-working.png");
    closed = false;
    await held[0]?.fulfill({ json: { result: { id: world.quiet.id, state: "open", copy } } });
    await showsSpace(page, world.quiet.name);
  });

  test("an entry of a space open from another folder offers only Forget, which asks first, in front, and forgets that entry @one-browser", async ({
    page,
    world,
  }) => {
    // The space's folder before the person moved it; the space is open from where it is now. The
    // pictures show the world's folder as the home: no folder of this machine.
    const before = "~/Documents/mira";
    const home = dirname(world.home);
    let old = true;
    await listAs(page, (listed) =>
      old
        ? {
            ...listed,
            unopened: [
              ...listed.unopened,
              {
                id: world.mira.id,
                state: "unavailable",
                reason: "missing",
                message: MISSING(before),
                folder: before,
                action: "again",
              },
            ],
          }
        : undefined,
    );
    const held = await presses(page, "forget");
    await page.emulateMedia({ reducedMotion: "reduce" });
    const dialog = spaces(page);
    const note = dialog.locator('[data-part="not-open"]');
    const asking = page.getByRole("alertdialog");
    const open = async (width: number) => {
      await page.reload();
      await expect(field(page)).toBeEditable({ timeout: SLOW_MS });
      if (width < 600) await page.getByRole("button", { name: "Menu" }).click();
      await spaceSwitcher(page, world.mira.name).click();
      await expect(note).toHaveCount(1);
    };
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await eachTheme(world, async (theme) => {
      for (const [width, height] of [
        [1440, 900],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width, height });
        await open(width);
        await expect(note).toContainText(`${world.mira.name} is open from `);
        await expect(note).toContainText(`Its entry for ${before} is still on`);
        await expect(note.getByRole("button")).toHaveText(["Forget"]);
        await picture(page, `forget-note-${theme}-${String(width)}.png`, { home });
        await note.getByRole("button", { name: `Forget ${world.mira.name} in ${before}` }).click();
        // The menu closes, so nothing stands over the question.
        await expect(dialog).toHaveCount(0);
        await expect(asking).toContainText(
          `Take ${world.mira.name} in ${before} off this computer's list of spaces?The folder, its files and its backups stay as they are.`,
        );
        expect(await inFront(asking)).toBe(true);
        await picture(page, `forget-ask-${theme}-${String(width)}.png`, { home });
        await asking.getByRole("button", { name: "Cancel" }).click();
        await expect(asking).toHaveCount(0);
      }
    });
    expect(held).toEqual([]);

    await page.setViewportSize({ width: 1440, height: 900 });
    await open(1440);
    await note.getByRole("button", { name: /^Forget/u }).click();
    await asking.getByRole("button", { name: "Forget" }).click();
    await expect.poll(() => held.length).toBe(1);
    expect(held[0]?.request().postDataJSON()).toEqual({ space: world.mira.id, folder: before });
    old = false;
    await held[0]?.fulfill({ json: { result: { id: world.mira.id, folder: before } } });
    await expect(asking).toHaveCount(0);
    await spaceSwitcher(page, world.mira.name).click();
    await expect(dialog.getByRole("link", { name: world.mira.name })).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  test("Restore on a damaged space in the space menu asks its question in front of the page @one-browser", async ({
    page,
    world,
  }) => {
    await listAs(page, (listed) => ({
      ...listed,
      spaces: listed.spaces.map((s) =>
        s["id"] === world.quiet.id
          ? notOpenRow(s, {
              state: "unavailable",
              reason: "damaged",
              message: "This space's database file is damaged. Restore brings it back.",
              folder: "~/spaces/quiet",
              action: "restore",
            })
          : s,
      ),
    }));
    const held = await presses(page, "restore_offer");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    // A phone's width, where the menu and the question share the screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu" }).click();
    await spaceSwitcher(page, world.mira.name).click();
    const note = spaces(page).locator('[data-part="not-open"]');
    await note.getByRole("button", { name: "Restore" }).click();
    await expect.poll(() => held.length).toBe(1);
    await held[0]?.fulfill({
      json: {
        result: {
          backup: "daily-20261210T031500.000Z-e1-s40",
          made_at: "2026-12-10T03:15:00.000Z",
          whole: false,
        },
      },
    });
    const asking = page.getByRole("alertdialog", { name: `Restore ${world.quiet.name}` });
    await expect(asking).toBeVisible();
    await expect(spaces(page)).toHaveCount(0);
    expect(await inFront(asking)).toBe(true);
    await picture(page, "restore-ask-390.png");
    await asking.getByRole("button", { name: "Cancel" }).click();
    await expect(asking).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
  });
});

test.describe("[A5.3.3.e2e.backup-trouble] A space whose backups fail says so calmly in the switcher", () => {
  /** The service's answer for an open space whose daily backup failed for want of disk space,
   * until the returned function says it works again. */
  async function failingBackups(page: Page, world: World): Promise<() => void> {
    let failing = true;
    await page.route("**/api/v1/space/list", async (route) => {
      const response = await answerOf(route);
      const body = (await response.json()) as {
        result: { spaces: { id: string }[] } & Record<string, unknown>;
      };
      await route.fulfill({
        response,
        json: {
          ...body,
          result: {
            ...body.result,
            spaces: body.result.spaces.map((s) =>
              s.id === world.mira.id && failing ? { ...s, backup: "disk_full" } : s,
            ),
          },
        },
      });
    });
    return () => {
      failing = false;
    };
  }

  test("the switcher carries a mark, and its popover names what to run; the mark goes when backups work again", async ({
    page,
    world,
  }) => {
    const works = await failingBackups(page, world);
    // Screenshots of the popover as it stands, not as it fades in.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    const trigger = page.getByRole("button", {
      name: `Space ${world.mira.name}. Its backups need attention. Switch space`,
    });
    await expect(trigger.locator('[data-part="backup-attention"]')).toBeVisible();
    await picture(page, "switcher-backup-mark.png");
    await trigger.click();
    const note = spaces(page).locator('[data-part="backup-trouble"]');
    await expect(note).toHaveAttribute("data-why", "disk_full");
    await expect(note).toContainText(`${world.mira.name}: the daily backup failed`);
    await expect(note).toContainText(`${CLI_NAME} space backup`);
    await picture(page, "switcher-backup-note.png");

    // A backup works again while the page stays open: coming back to the tab clears the mark
    // without opening the switcher.
    await page.keyboard.press("Escape");
    await expect(note).toBeHidden();
    works();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(
      page.getByRole("button", { name: `Space ${world.mira.name}. Switch space` }),
    ).toBeVisible();
    await expect(page.locator('[data-part="backup-attention"]')).toHaveCount(0);
  });

  test("Back up now in the note makes a backup, and the note goes with the mark", async ({
    page,
    world,
  }) => {
    const works = await failingBackups(page, world);
    // Once a backup is asked for, the service's list says the space's backups work again.
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/space/backup")) works();
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await page
      .getByRole("button", {
        name: `Space ${world.mira.name}. Its backups need attention. Switch space`,
      })
      .click();
    const note = spaces(page).locator('[data-part="backup-trouble"]');
    const made = page.waitForResponse("**/api/v1/space/backup");
    await note.getByRole("button", { name: "Back up now" }).click();
    expect((await made).ok()).toBe(true);
    await expect(note).toHaveCount(0);
    await expect(page.locator('[data-part="backup-attention"]')).toHaveCount(0);
  });
});

test.describe("[A5.3.3.e2e.switcher-order] The switcher lists the person's spaces before those that come with the app", () => {
  test("a space that comes with the app stands after the person's own, and says so", async ({
    page,
    world,
  }) => {
    const { mira, studio, quiet } = world;
    // The service's answer as it stands when the first space it lists is the tutorial's.
    await page.route("**/api/v1/space/list", async (route) => {
      const response = await answerOf(route);
      const body = (await response.json()) as {
        result: { spaces: { id: string }[] } & Record<string, unknown>;
      };
      await route.fulfill({
        response,
        json: {
          ...body,
          result: {
            ...body.result,
            spaces: body.result.spaces.map((s) => (s.id === mira.id ? { ...s, shipped: true } : s)),
          },
        },
      });
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, world, `/s/${studio.id}/inbox`);
    await spaceSwitcher(page, studio.name).click();
    // The mark stands in the space's row, after its name.
    await expect(spaces(page).getByRole("listitem").getByRole("link")).toHaveText([
      studio.name,
      quiet.name,
      `${mira.name}Comes with ${PRODUCT_NAME}`,
    ]);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await picture(page, `switcher-shipped-${String(width)}.png`);
    }
  });
});

test.describe("[A5.3.3.e2e.installed] A newer installed version, and the restart into it", () => {
  test("the page names the installed version and the restart; after the restart it offers a reload and does not call the service down", async ({
    page,
    world,
  }) => {
    // The service's hello names an installed version newer than its own, as one whose install
    // put another version in place says it.
    const sockets: WebSocketRoute[] = [];
    await page.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
      const server = ws.connectToServer();
      sockets.push(ws);
      server.onMessage((message) => {
        const parsed = JSON.parse(String(message)) as Record<string, unknown>;
        ws.send(
          parsed["type"] === "hello" ? JSON.stringify({ ...parsed, installed: "99.0.0" }) : message,
        );
      });
    });
    await signIn(page, world, `/s/${world.mira.id}/task/${world.task.ref}`);
    const row = page.locator(`li[data-task="${world.task.ref}"]`);
    await expect(row).toBeVisible();
    const installed = page.locator('[data-part="installed"]');
    await expect(installed).toContainText("99.0.0");
    await expect(installed).toContainText(`${CLI_NAME} service restart`);
    await picture(page, "installed-newer.png");
    // Wide, the note stands over the main view, as wide as it.
    await page.setViewportSize({ width: 1920, height: 900 });
    const [note, view] = await Promise.all([
      installed.boundingBox(),
      page.locator("main").boundingBox(),
    ]);
    if (note === null || view === null) throw new Error("not drawn");
    expect(Math.abs(note.x - view.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(note.width - view.width)).toBeLessThanOrEqual(0.5);

    // The service restarts into another build: the page's feed closes, and the service refuses
    // the page's build when it asks to come back.
    await page.route("**/api/v1/ws-ticket", (route) =>
      route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "service_unavailable",
            message: `${PRODUCT_NAME} was updated. Reload the page.`,
            data: { reason: "build" },
          },
        }),
      }),
    );
    await sockets.at(-1)?.close({ code: 1001 });
    await expect(page.getByText(`${PRODUCT_NAME} was updated.`)).toBeVisible({ timeout: SLOW_MS });
    await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
    await expect(page.getByText(`${PRODUCT_NAME}'s service is not running`)).toHaveCount(0);
    await expect(installed).toHaveCount(0);
    // The rows it had stay on screen until the person reloads.
    await expect(row).toBeVisible();
    await picture(page, "installed-restarted.png");
  });
});

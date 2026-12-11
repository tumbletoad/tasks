// The site (site/) as a reader meets it on the host, served as the host serves it (site-host.ts),
// its headers included: the start page, Install, the docs and the page for an address the site
// lacks, on a wide and a phone-sized screen, by keyboard, as axe reads them and as the page's policy
// holds them, in Washi and Sumi. The docs are a small sample rendered as `pnpm site` renders
// docs/user/.
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { docsPages } from "../../scripts/site-docs.ts";
import { serveSite } from "../../scripts/site-host.ts";
import { axeFound, linkTab } from "./page.ts";

const SITE = fileURLToPath(new URL("../../site/", import.meta.url));

const DOCS: Record<string, string> = {
  "README.md":
    "# The docs\n\nHow it works.\n\n## Start\n\n- [Install it](./install.md)\n- [Agents](./agents.md)\n",
  "install.md":
    "# Install it\n\nOne line, then [agents](./agents.md#setting-up). Its history: `ttasks show <task> --section history --and-what-changed`.\n\n```sh\ncurl -fsSL https://example.org/a/very/long/address/that/is/wider/than/a/phone/install.sh | sh\n```\n\n| System | Line |\n| --- | --- |\n| Linux | `curl` |\n\n![Today in the sample](pictures/today-washi.png)\n",
  "agents.md": "# Agents\n\n## Setting up\n\nRun `ttasks setup agents`.\n",
};

let folder = "";
let origin = "";
let close = async () => {};

/** The site with the sample docs, served as the host serves it. */
test.beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "ttasks-site-"));
  const repository = join(folder, "repository");
  const docs = join(repository, "docs/user");
  const root = join(folder, "site");
  mkdirSync(join(docs, "pictures"), { recursive: true });
  for (const [name, text] of Object.entries(DOCS)) writeFileSync(join(docs, name), text);
  for (const theme of ["washi", "sumi"]) {
    copyFileSync(
      join(SITE, `pictures/today-${theme}.png`),
      join(docs, `pictures/today-${theme}.png`),
    );
  }
  cpSync(SITE, root, { recursive: true });
  rmSync(join(root, "docs"), { recursive: true, force: true });
  for (const [path, data] of docsPages(repository)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  }
  ({ origin, close } = await serveSite(root));
});

test.afterAll(async () => {
  await close();
  rmSync(folder, { recursive: true, force: true });
});

const PAGES = ["/", "/install", "/docs/", "/docs/install", "/no/such/page"];

/** Tabs on from where the focus is until `target` has it: it is reachable by keyboard. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(linkTab(page));
  }
  await expect(target).toBeFocused();
}

/** How far the page reaches past the screen's right edge: nothing, on a page a reader can use. */
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("[A7.site.pages] every page fits a phone's screen and loads all it shows", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const failed: string[] = [];
  page.on("response", (response) => {
    if (!response.ok() && !response.url().endsWith("/no/such/page")) failed.push(response.url());
  });
  for (const path of PAGES) {
    await page.goto(`${origin}${path}`);
    expect(await overflow(page), path).toBe(0);
  }
  expect(failed).toEqual([]);
  await expect(page.getByRole("heading", { level: 1, name: "Not here" })).toBeVisible();
});

test("[A7.site.pages] on a phone the start page shows the app as a phone shows it, each picture in its own room while it loads", async ({
  page,
}) => {
  await page.route("**/pictures/*.png", () => undefined);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  const pictures = page.locator(".pictures figure:not(.phone) img");
  await expect(pictures).toHaveCount(3);
  for (const picture of await pictures.all()) {
    const box = await picture.boundingBox();
    expect((box?.height ?? 0) / (box?.width ?? 1)).toBeCloseTo(844 / 390, 1);
  }
});

test("[A7.site.pages] the footer's links stay together on one line", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of PAGES) {
      await page.goto(`${origin}${path}`);
      const links = await page.locator("footer a").all();
      const tops = await Promise.all(links.map(async (link) => (await link.boundingBox())?.y));
      expect(tops, `${path} at ${String(width)} px`).toEqual(tops.map(() => tops[0]));
      expect(tops).toHaveLength(3);
    }
  }
});

test("[A7.site.pages] axe finds nothing on any page, in Washi and in Sumi, wide and narrow", async ({
  page,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of PAGES) {
        await page.goto(`${origin}${path}`);
        expect(await axeFound(page), `${path} at ${String(width)} px, ${colorScheme}`).toEqual([]);
      }
    }
  }
});

test("[A7.site.pages] the docs' contents stand beside the page on a wide screen, and open from one button on a narrow one", async ({
  page,
}) => {
  const contents = page.getByRole("navigation", { name: "Docs" });
  await page.goto(`${origin}/docs/install`);
  await expect(contents.getByRole("link", { name: "Agents" })).toBeVisible();
  await expect(contents.getByRole("link", { name: "Install it" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByText("Contents", { exact: true })).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(contents.getByRole("link", { name: "Agents" })).toBeHidden();
  const summary = page.getByText("Contents", { exact: true });
  await tabTo(page, summary);
  await page.keyboard.press("Enter");
  const agents = contents.getByRole("link", { name: "Agents" });
  await tabTo(page, agents);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\/agents$/);
  await expect(page.getByRole("heading", { level: 1, name: "Agents" })).toBeVisible();
});

test("[A7.site.pages] one click on an install line selects all of it, ready to copy", async ({
  page,
}) => {
  await page.goto(`${origin}/install`);
  for (const line of await page.locator("pre code").all()) {
    await line.click();
    expect(await page.evaluate(() => getSelection()?.toString())).toBe(await line.textContent());
  }
});

test("[A7.site.pages] Skip to the page leads past the navigation, and the next page follows on", async ({
  page,
}) => {
  await page.goto(`${origin}/docs/`);
  await page.keyboard.press(linkTab(page));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#page$/);
  await page
    .getByRole("navigation", { name: "Previous and next" })
    .getByRole("link", { name: /Next/ })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Install it" })).toBeVisible();
});

/**
 * What the page's policy refused while it loaded, every picture in it shown: nothing, on a page
 * that holds to it. The listener is the test's own, which the policy does not govern.
 */
async function refused(page: Page, path: string): Promise<string[]> {
  await page.goto(`${origin}${path}`);
  await page.evaluate(async () => {
    for (const img of document.images) {
      img.loading = "eager";
      await img.decode().catch(() => undefined);
    }
    await document.fonts.ready;
  });
  return page.evaluate(() => (window as unknown as { refused: string[] }).refused);
}

test("[A7.site.policy] every kind of page holds to the site's policy, in Washi and in Sumi", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { refused: string[] }).refused = seen;
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const path of ["/", "/install", "/docs/install", "/no/such/page"]) {
      expect(await refused(page, path), `${path}, ${colorScheme}`).toEqual([]);
    }
  }
  await page.goto(`${origin}/install`);
  await page.locator("main").evaluate((main) => {
    main.setAttribute("style", "color: red");
  });
  await page.waitForFunction(() => (window as unknown as { refused: string[] }).refused.length > 0);
  expect(await page.evaluate(() => (window as unknown as { refused: string[] }).refused)).toEqual([
    "style-src-attr inline",
  ]);
});

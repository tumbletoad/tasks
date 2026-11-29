// A Library's sources and links in the page against the real service on a tree space: an agent
// files a source on a project and links a sibling project's page, and the person sees both in the
// project's Library without a reload; the source opens its address in a new tab, the linked page
// opens the page itself and says where it lives; the bin removes the link and the toast's Undo
// links it again; Move takes the source to another project with the project picker; and the screen
// at 1,440 and 390 px in both themes. Agents write through their own requests. Fixture text only.
import { expect, type Page } from "@playwright/test";
import { built, test as base } from "./fixture.ts";
import { axeFound, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, startWorld, topProjects, type World } from "./world.ts";

/** A world of its own: its agents file sources and links no other file may meet. */
const test = base.extend<object, { known: World }>({
  known: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const world = await startWorld(built());
      try {
        await use(world);
      } finally {
        await world.close();
      }
    },
    { scope: "worker", timeout: 240_000 },
  ],
});

/** Two projects of the fixture's, one pair per test, so no test meets another's links. */
async function pairOf(
  world: World,
  n: number,
): Promise<[{ id: string; name: string }, { id: string; name: string }]> {
  const all = (await topProjects(world)).flatMap((top) => [top, ...top.projects]);
  const a = all[(2 * n) % all.length];
  const b = all[(2 * n + 1) % all.length];
  if (a === undefined || b === undefined) throw new Error("the fixture has too few projects");
  return [
    { id: a.id, name: a.name },
    { id: b.id, name: b.name },
  ];
}

async function open(page: Page, world: World, project: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/project/${project}/library`);
  if ((page.viewportSize()?.width ?? 1440) >= 1024) await showsSpace(page, world.mira.name);
}

const agent = (world: World, input: Record<string, unknown>) =>
  world.op(world.mira.id, "page.write", { why: "fixture", ...input }, "agent") as Promise<{
    target: string;
  }>;

const sources = (page: Page) => page.locator('[data-part="node-sources"] li');
const links = (page: Page) => page.locator('[data-part="node-links"] li');

/** A page on `home` linked from `here`, and a source filed on `here`. */
async function filed(world: World, here: string, home: string, n: number) {
  const made = await agent(world, {
    action: "create",
    on: home,
    title: `Fixture tile rules ${String(n)}`,
    brief: "Fixture how the tiles go down",
    body: "Fixture start from the middle.",
  });
  await agent(world, { action: "link", on: here, target: made.target });
  const source = await agent(world, {
    action: "create",
    on: here,
    source: {
      kind: "doc",
      title: `Fixture adhesive data sheet ${String(n)}`,
      url: "https://example.com/adhesive.pdf",
      who: "Fixture supplier",
    },
  });
  return { page: made.target, source: source.target };
}

test.describe("[A5.library.e2e.known] a Library's sources and links on a tree space", () => {
  test("an agent's source and link arrive without a reload, each opens the thing itself, and the bin's Undo links again", async ({
    page,
    known: world,
  }) => {
    const [here, home] = await pairOf(world, 0);
    await open(page, world, here.id);
    const { page: ref, source } = await filed(world, here.id, home.id, 0);
    const row = sources(page).filter({ hasText: source });
    await expect(row).toContainText("Fixture adhesive data sheet 0", { timeout: SLOW_MS });
    await expect(row.getByRole("link")).toHaveAttribute("href", "https://example.com/adhesive.pdf");
    await expect(row.getByRole("link")).toHaveAttribute("target", "_blank");
    const linked = links(page).filter({ hasText: ref });
    await expect(linked).toContainText(`on ${home.name}`, { timeout: SLOW_MS });

    await linked.locator('[data-part="unlink"]').click();
    await expect(links(page)).toHaveCount(0, { timeout: SLOW_MS });
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(links(page).filter({ hasText: ref })).toBeVisible({ timeout: SLOW_MS });

    await links(page).filter({ hasText: ref }).locator('[data-part="linked-page"]').click();
    await expect(page).toHaveURL(new RegExp(`/page/${ref}$`, "u"));
  });

  test("Move takes a source to another project, which lists it then", async ({
    page,
    known: world,
  }) => {
    const [here, home] = await pairOf(world, 1);
    const { source } = await filed(world, here.id, home.id, 1);
    await open(page, world, here.id);
    const row = sources(page).filter({ hasText: source });
    await row.getByRole("button", { name: "Move Fixture adhesive data sheet 1 to" }).click();
    await page.getByRole("dialog").locator(`[role="option"][data-key="${home.id}"]`).click();
    await expect(sources(page).filter({ hasText: source })).toHaveCount(0, { timeout: SLOW_MS });
    await expect(
      page.getByText(`Moved Fixture adhesive data sheet 1 to ${home.name}`),
    ).toBeVisible();
    await page.goto(`${world.origin}/s/${world.mira.id}/project/${home.id}/library`);
    await expect(sources(page).filter({ hasText: source })).toBeVisible({ timeout: SLOW_MS });
  });

  test("the Library with sources and links at 1,440 and 390 px, in both themes", async ({
    browser,
    known: world,
  }) => {
    const [here, home] = await pairOf(world, 2);
    await filed(world, here.id, home.id, 2);
    const sideways = (page: Page) =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width: 1440, height: 1000 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          await open(page, world, here.id);
          if (width !== 1440) await page.setViewportSize({ width, height: 844 });
          await expect(links(page).first()).toBeVisible({ timeout: SLOW_MS });
          await picture(page, `known-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
        } finally {
          await context.close();
        }
      }
    });
  });

  test("a linked page restored while the Library is open comes back without a reload", async ({
    page,
    known: world,
  }) => {
    const [here, home] = await Promise.all([fresh(world, "A"), fresh(world, "B")]);
    const { page: ref } = await filed(world, here, home, 3);
    await open(page, world, here);
    await expect(links(page).filter({ hasText: ref })).toBeVisible({ timeout: SLOW_MS });
    await agent(world, { action: "trash", target: ref });
    await expect(links(page).filter({ hasText: ref })).toHaveCount(0, { timeout: SLOW_MS });
    await agent(world, { action: "restore", target: ref });
    await expect(links(page).filter({ hasText: ref })).toBeVisible({ timeout: SLOW_MS });
  });

  test("while a newer description waits behind its notice, a new link shows and a removed one leaves", async ({
    page,
    known: world,
  }) => {
    const [here, home] = await Promise.all([fresh(world, "C"), fresh(world, "D")]);
    await open(page, world, here);
    const read = (await world.op(world.mira.id, "page.read", { target: here }, "agent")) as {
      as_of: string;
    };
    await agent(world, {
      action: "set",
      target: here,
      description: "Fixture a newer description.",
      base: read.as_of,
    });
    await expect(page.locator('[data-part="texts-newer"]')).toBeVisible({ timeout: SLOW_MS });
    const { page: ref } = await filed(world, here, home, 4);
    const linked = links(page).filter({ hasText: ref });
    await expect(linked).toBeVisible({ timeout: SLOW_MS });
    await linked.locator('[data-part="unlink"]').click();
    await expect(linked).toHaveCount(0, { timeout: SLOW_MS });
    await expect(page.locator('[data-part="texts-newer"]')).toBeVisible();
  });

  test("Undo of a removed link whose page went to the Trash says the link was not made again", async ({
    page,
    known: world,
  }) => {
    const [here, home] = await Promise.all([fresh(world, "E"), fresh(world, "F")]);
    const { page: ref } = await filed(world, here, home, 5);
    await open(page, world, here);
    await links(page).filter({ hasText: ref }).locator('[data-part="unlink"]').click();
    await expect(links(page)).toHaveCount(0, { timeout: SLOW_MS });
    await agent(world, { action: "trash", target: ref });
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(
      page.getByText("The link to Fixture tile rules 5 was not made again."),
    ).toBeVisible({ timeout: SLOW_MS });
    await expect(links(page)).toHaveCount(0);
  });

  test("a list longer than one read says how many more it holds, and reads on", async ({
    page,
    known: world,
  }) => {
    const here = await fresh(world, "G");
    for (let n = 0; n < 26; n += 1) {
      await agent(world, {
        action: "create",
        on: here,
        source: { kind: "web", title: `Fixture note source ${String(n)}` },
      });
    }
    await open(page, world, here);
    await expect(sources(page)).toHaveCount(25, { timeout: SLOW_MS });
    const older = page.locator('[data-part="known-older"]');
    await expect(older).toHaveText("1 more");
    await older.click();
    await expect(sources(page)).toHaveCount(26, { timeout: SLOW_MS });
    await expect(sources(page).last()).toContainText("Fixture note source 0");
    await expect(older).toHaveCount(0);
  });
});

/** A project of its own at the top, for a test whose lists no other test may meet. */
async function fresh(world: World, name: string): Promise<string> {
  const made = (await world.op(
    world.mira.id,
    "group.manage",
    { action: "create", path: `Fixture known ${name}` },
    "user",
  )) as { group: { id: string } };
  return made.group.id;
}

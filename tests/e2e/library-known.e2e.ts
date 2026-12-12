// A Library's sources and links in the page against the real service on a tree space: an agent
// files a source on a project and links a sibling project's page, and the person sees both in the
// project's Library without a reload; the source opens its address in a new tab, the linked page
// opens the page itself and says where it lives; the bin removes the link and the toast's Undo
// links it again; Move takes the source to another project with the project picker; the person
// adds a source and links a page by hand, each a step of Undo; a task's From above
// holds what its project links to and the sources filed there; and the screens at 1,440 and 390 px
// in both themes. Agents write through their own requests. Fixture text only.
import { expect, type Page } from "@playwright/test";
import { built, test as base } from "./fixture.ts";
import { axeFound, eachTheme, linkTab, picture, pictures, showsSpace, signIn } from "./page.ts";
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

  test("Move takes a source to another project, which lists it then; Ctrl+Z brings it back and Ctrl+Shift+Z moves it again", async ({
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
    await expect(page.locator('[data-part="toast-action"]')).toHaveText("Undo");
    await picture(page, "source-moved-undo-1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await picture(page, "source-moved-undo-390.png");
    await page.locator("body").press("ControlOrMeta+z");
    await expect(sources(page).filter({ hasText: source })).toBeVisible({ timeout: SLOW_MS });
    await page.locator("body").press("ControlOrMeta+Shift+z");
    await expect(sources(page).filter({ hasText: source })).toHaveCount(0, { timeout: SLOW_MS });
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

  test("Undo of a removed link whose page went to the Trash says it cannot be put back", async ({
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
    await expect(page.getByText("Not undone: it cannot be put back as things are now")).toBeVisible(
      { timeout: SLOW_MS },
    );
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

  test("a source stands in the pages' columns, and Move and the bin take the place of who and when while it is pointed at or reached by Tab", async ({
    page,
    known: world,
  }) => {
    const here = await fresh(world, "N");
    await agent(world, {
      action: "create",
      on: here,
      title: "Fixture grout colours",
      brief: "Fixture which grout goes with which tile",
      body: "Fixture grey.",
    });
    const filed = await agent(world, {
      action: "create",
      on: here,
      source: {
        kind: "doc",
        title: "Fixture grout data sheet",
        url: "https://example.com/grout.pdf",
        who: "Fixture supplier",
      },
    });
    await open(page, world, here);
    const pageRow = page.locator('[data-part="own-pages"] [data-part="page-row"]');
    const row = sources(page).filter({ hasText: filed.target });
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    await expect(pageRow).toBeVisible();
    await page.mouse.move(0, 0);

    // Its reference and its title start where a page's do; who sent it ends where who changed a
    // page does.
    const box = async (part: ReturnType<Page["locator"]>) => {
      const found = await part.boundingBox();
      if (found === null) throw new Error("not on screen");
      return found;
    };
    const cells = (line: ReturnType<Page["locator"]>) => line.locator(":scope > span");
    const meta = row.getByText("Fixture supplier");
    for (const n of [0, 1]) {
      expect((await box(cells(row).nth(n))).x).toBeCloseTo((await box(cells(pageRow).nth(n))).x, 0);
    }
    const end = (b: { x: number; width: number }) => b.x + b.width;
    expect(end(await box(meta))).toBeCloseTo(end(await box(cells(pageRow).last())), 0);

    // At rest only who and when; pointed at, the acts in their place.
    const move = row.getByRole("button", { name: "Move Fixture grout data sheet to" });
    const bin = row.getByRole("button", { name: "Remove Fixture grout data sheet" });
    const shown = (part: ReturnType<Page["locator"]>) =>
      part.evaluate((el) => {
        const style = getComputedStyle(el.parentElement ?? el);
        return style.opacity === "1" && style.visibility === "visible";
      });
    await expect.poll(() => shown(move)).toBe(false);
    await expect(meta).toBeVisible();
    await row.hover();
    await expect.poll(() => shown(move)).toBe(true);
    await expect(meta).toBeHidden();
    await page.mouse.move(0, 0);
    await expect.poll(() => shown(move)).toBe(false);

    // By keyboard as a page's row is reached: Tab from its title to Move, then the bin.
    await row.getByRole("link", { name: "Fixture grout data sheet" }).focus();
    await page.keyboard.press(linkTab(page));
    await expect(move).toBeFocused();
    await expect.poll(() => shown(move)).toBe(true);
    await page.keyboard.press(linkTab(page));
    await expect(bin).toBeFocused();
  });
});

/** A project of its own at the top, for a test whose lists no other test may meet. */
async function fresh(world: World, name: string): Promise<string> {
  const made = (await world.op(
    world.mira.id,
    "group.manage",
    { action: "create", path: `Fixture known ${name}` },
    "user",
  )) as { project: { id: string } };
  return made.project.id;
}

/** A task in the fresh project `name`, by its reference. */
async function taskIn(world: World, name: string, title: string): Promise<string> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [{ title, under: `Fixture known ${name}` }],
  })) as { tasks: { ref: string }[] };
  return added.tasks[0]?.ref ?? "";
}

test.describe("[A5.library.e2e.add-known] the person files a source and links a page by hand, and a task sees both", () => {
  test("Add source and Link a page, from the keyboard: each shows at once, and its toast's Undo or Ctrl+Z takes it back", async ({
    page,
    known: world,
  }) => {
    const [hereName, homeName] = ["H", "I"];
    const [here, home] = await Promise.all([fresh(world, hereName), fresh(world, homeName)]);
    const checklist = await agent(world, {
      action: "create",
      on: home,
      title: `Fixture fitting checklist ${hereName}`,
      brief: "Fixture what to check",
    });
    await open(page, world, here);

    await page.getByRole("button", { name: "Add source" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Title" })).toBeFocused();
    await page.keyboard.type("Fixture spacing sheet");
    await page.keyboard.press("Tab");
    await page.keyboard.type("example.com/spacing");
    await page.keyboard.press("Enter");
    const row = sources(page).filter({ hasText: "Fixture spacing sheet" });
    await expect(row.getByRole("link")).toHaveAttribute("href", "https://example.com/spacing", {
      timeout: SLOW_MS,
    });
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(sources(page)).toHaveCount(0, { timeout: SLOW_MS });

    await page.getByRole("button", { name: "Link a page" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("searchbox", { name: "Find a page by its title" })).toBeFocused();
    await page.keyboard.type(`fitting checklist ${hereName}`);
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const linked = links(page).filter({ hasText: checklist.target });
    await expect(linked).toContainText(`on Fixture known ${homeName}`, { timeout: SLOW_MS });
    await page.keyboard.press("ControlOrMeta+z");
    await expect(links(page)).toHaveCount(0, { timeout: SLOW_MS });
  });

  test("a task's From above holds what its project links to and the source filed there", async ({
    page,
    known: world,
  }) => {
    const [hereName, homeName] = ["J", "K"];
    const [here, home] = await Promise.all([fresh(world, hereName), fresh(world, homeName)]);
    const { page: ref, source } = await filed(world, here, home, 6);
    const task = await taskIn(world, hereName, "Fixture index the trial notes");
    await signIn(page, world, `/s/${world.mira.id}/task/${task}`);
    const above = page.locator('[data-part="knowledge-above"]');
    await expect(above).toHaveText("From above (2)", { timeout: SLOW_MS });
    await above.click();
    const linked = page.locator(`[data-part="knowledge-link"][data-ref="${ref}"]`);
    await expect(linked).toContainText(`on Fixture known ${homeName}`);
    const filedSource = page.locator(`[data-part="knowledge-source"][data-ref="${source}"]`);
    await expect(filedSource).toHaveAttribute("href", "https://example.com/adhesive.pdf");
    await expect(filedSource).toHaveAttribute("target", "_blank");
    await linked.click();
    await expect(page).toHaveURL(new RegExp(`/page/${ref}$`, "u"));
  });

  test("the adds in a Library and a task's From above at 1,440 and 390 px, in both themes", async ({
    browser,
    known: world,
  }) => {
    test.skip(!pictures(), "this browser takes no pictures");
    const [here, home] = await Promise.all([fresh(world, "L"), fresh(world, "M")]);
    await filed(world, here, home, 7);
    await agent(world, {
      action: "create",
      on: home,
      title: "Fixture drawer fitting checklist",
      brief: "Fixture what to check",
    });
    const task = await taskIn(world, "L", "Fixture index the trial notes");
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
          await open(page, world, here);
          if (width !== 1440) await page.setViewportSize({ width, height: 844 });
          await expect(links(page).first()).toBeVisible({ timeout: SLOW_MS });
          // The picker before any full-page picture: after one, the popover is not placed again.
          await page.getByRole("button", { name: "Link a page" }).click();
          await expect(page.getByRole("option").first()).toBeVisible();
          await picture(page, `link-page-${theme}-${String(width)}.png`);
          await page.keyboard.press("Escape");
          await page.getByRole("button", { name: "Add source" }).click();
          await picture(page, `add-source-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);

          await page.goto(`${world.origin}/s/${world.mira.id}/task/${task}`);
          await page.locator('[data-part="knowledge-above"]').click();
          await expect(page.locator('[data-part="knowledge-source"]')).toBeVisible();
          await picture(page, `task-above-${theme}-${String(width)}.png`, { fullPage: true });
          expect(await sideways(page)).toBe(0);
        } finally {
          await context.close();
        }
      }
    });
  });
});

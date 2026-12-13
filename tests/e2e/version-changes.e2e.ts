// A version's Changes against the real service, on the three changes of the demo space: an agent's
// cut of a talk's outline, a section an agent appended to a long page, and an item added to a
// checklist. What came is underlined and what went struck through, in place of the words; the list
// does not move, the line names both versions, Esc goes back to the current words and the focus to
// Versions, and a long unchanged start folds behind Show unchanged text, which leaves the focus on
// what it showed and opens for that change alone. Pictures in Sumi and Washi at 1,440 and 390 px.
// Agents write through their own requests outside the page. Fixture text only.
import { expect, type Page } from "@playwright/test";
import { built, test as base } from "./fixture.ts";
import { atRest, eachTheme, linkTab, picture, pictures, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, startWorld, topProjects, type World } from "./world.ts";

/** A world of its own: its agents write pages no other file meets. */
const test = base.extend<object, { changes: World }>({
  changes: [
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

const OUTLINE = [
  "## 1. A week of loose ends (3 min)",
  "",
  "What my work looked like before: three clients' threads, all in my head.",
  "",
  "## 2. One list, one tree (4 min)",
  "",
  "The space, its projects, and a brief on every level.",
  "",
  "## 3. Handing a task over (6 min)",
  "",
  "Live: hand a task to an agent and let it work while I talk.",
  "",
  "## 4. What the agents leave behind (4 min)",
  "",
  "Pages on the project, so that the next task starts from what is known.",
  "",
  "## 5. Questions (3 min)",
  "",
].join("\n");
const NOTE = "Part 3: show the run's answer coming back, not the waiting.";
const CUT = OUTLINE.replace("(6 min)", "(8 min)")
  .replace("(4 min)\n\nPages", "(2 min)\n\nPages")
  .replace(
    "an agent and let it work while I talk.",
    "an agent, and show its answer coming back rather than the wait.",
  );

const EXPORT = [
  "The till writes `stock.csv` at 02:00 to the shared folder, one row per title and shop.",
  "",
  "| Field | What it holds |",
  "| --- | --- |",
  "| `isbn` | The ISBN-13, without dashes |",
  "| `on_hand` | Copies on the shelf |",
  "",
  "The sync reads it at 02:30 and updates the web shop's stock.",
  "",
].join("\n");
const TIMING =
  "\n## Timing\n\nAfter a till update the export can come up to an hour late. The sync waits 90 minutes for it, then tries again at 04:00.\n";
const PREORDERS =
  "\n## Preorders\n\nSince the till's update, a title on order has an `on_hand` of -1.\n";

const CHECKLIST = [
  "1. Run the tests, the checkout's at 360 px too.",
  "2. Release in the morning, and never on a Friday.",
  "3. Place a test order for pickup at each shop.",
  "4. Tell Tom what changed.",
  "",
].join("\n");

let made = 0;

/** A page on the fixture's first project; its reference. */
async function makePage(world: World, title: string, body: string, as: "agent" | "user") {
  const project = (await topProjects(world)).find((a) => a.projects.length > 0)?.projects[0];
  if (project === undefined) throw new Error("the fixture has no project");
  made += 1;
  const written = (await world.op(
    world.mira.id,
    "page.write",
    {
      action: "create",
      on: project.id,
      title: `${title} ${String(made)}`,
      brief: "Fixture brief of a page",
      body,
      why: "fixture page",
    },
    as,
  )) as { target: string };
  return written.target;
}

const append = (world: World, ref: string, text: string, as: "agent" | "user", why?: string) =>
  world.op(
    world.mira.id,
    "page.write",
    { action: "append", target: ref, text, ...(why === undefined ? {} : { why }) },
    as,
  );

async function setBody(world: World, ref: string, body: string, why: string): Promise<void> {
  const { as_of } = (await world.op(world.mira.id, "page.read", { target: ref })) as {
    as_of: string;
  };
  await world.op(
    world.mira.id,
    "page.write",
    { action: "set", target: ref, body, base: as_of, why },
    "agent",
  );
}

async function open(page: Page, world: World, ref: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/page/${ref}`);
  if ((page.viewportSize()?.width ?? 1440) >= 1024) await showsSpace(page, world.mira.name);
  await expect(page.locator('[data-part="page-body"]')).toBeVisible({ timeout: SLOW_MS });
}

const versions = (page: Page) => page.locator('[data-part="version"]');
const shown = (page: Page) => page.locator('[data-part="page-version"]');

/** Opens the list and the newest change's Changes; the list's rows stay where they stood. */
async function newestChanges(page: Page, count: number): Promise<void> {
  await page.locator('[data-part="versions-toggle"]').click();
  await expect(versions(page)).toHaveCount(count, { timeout: SLOW_MS });
  const rows = () =>
    versions(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect().top));
  const before = await rows();
  await versions(page).first().locator('[data-part="version-changes"]').click();
  await expect(shown(page).locator('[data-part="shown-line"]')).toBeFocused();
  expect(await rows()).toEqual(before);
}

/** The pictures of this state, in each theme and at each width. */
async function shots(page: Page, world: World, name: string, again: () => Promise<void>) {
  if (!pictures()) return;
  await eachTheme(world, async (theme) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await again();
      await atRest(page);
      await shown(page).scrollIntoViewIfNeeded();
      await picture(page, `${name}-${theme}-${String(width)}.png`);
    }
  });
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("[A5.pages.e2e.version-changes] a version's Changes, in place of the words", () => {
  test("an agent's cut of a talk's outline: words replaced and a note gone, the line naming both versions, Esc back", async ({
    page,
    changes: world,
  }) => {
    const ref = await makePage(world, "Fixture talk outline", OUTLINE, "agent");
    await append(world, ref, NOTE, "user");
    await setBody(world, ref, CUT, "cut part 4 to two minutes and folded the note into part 3");
    const look = async () => {
      await open(page, world, ref);
      await newestChanges(page, 3);
    };
    await look();
    const words = shown(page);
    await expect(words.locator('[data-part="shown-line"]')).toContainText("to the version of");
    await expect(words.locator('h3[data-change="changed"] del').first()).toHaveText("removed: 6");
    await expect(words.locator('h3[data-change="changed"] ins').first()).toHaveText("added: 8");
    await expect(words.locator('p[data-change="removed"]')).toContainText(NOTE);
    await expect(words.locator('p[data-change="changed"] ins').last()).toContainText(
      "rather than the wait",
    );
    // Short unchanged runs stay in sight.
    await expect(words).toContainText("A week of loose ends");
    await expect(words.locator('[data-part="changes-unchanged"]')).toHaveCount(0);
    // Changes and Show are each pressed for what they show; the oldest has no Changes.
    await expect(versions(page).first().locator('[data-part="version-changes"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(versions(page).last().locator('[data-part="version-changes"]')).toHaveCount(0);

    // The middle change: the note the person added, its line in the same place.
    const line = words.locator('[data-part="shown-line"]');
    const top = await line.evaluate((e) => e.getBoundingClientRect().top);
    await versions(page).nth(1).locator('[data-part="version-changes"]').click();
    await expect(words.locator('p[data-change="added"]')).toContainText(NOTE);
    expect(await line.evaluate((e) => e.getBoundingClientRect().top)).toBe(top);

    await page.keyboard.press("Escape");
    await expect(shown(page)).toHaveCount(0);
    await expect(page.locator('[data-part="page-body"]')).toContainText("rather than the wait");
    await expect(page.locator('[data-part="versions-toggle"]')).toBeFocused();

    await shots(page, world, "changes-outline", look);
  });

  test("a section appended to a long page comes whole, the unchanged start folded until asked", async ({
    page,
    changes: world,
  }) => {
    const ref = await makePage(world, "Fixture nightly export", EXPORT, "agent");
    await append(world, ref, TIMING, "agent", "the sync waits for a late export");
    await append(world, ref, PREORDERS, "agent", "preorders read as sold out");
    const look = async () => {
      await open(page, world, ref);
      await newestChanges(page, 3);
    };
    await look();
    const words = shown(page);
    await expect(words.locator('h3[data-change="added"]')).toHaveText("added: Preorders");
    await expect(words).toContainText("tries again at 04:00");
    await expect(words).not.toContainText("The till writes");
    await words.locator('[data-part="changes-unchanged"]').focus();
    await page.keyboard.press("Enter");
    await expect(words).toContainText("The till writes");
    // The focus rests where the button stood: on the first block it showed.
    await expect(words.locator("p", { hasText: "The till writes" })).toBeFocused();
    await expect(words.locator('[data-part="changes-unchanged"]')).toHaveCount(0);
    // What was unfolded stays with that change: another change starts as its own, folded or not.
    await versions(page).nth(1).locator('[data-part="version-changes"]').click();
    await expect(words.locator('h3[data-change="added"]')).toHaveText("added: Timing");
    await versions(page).first().locator('[data-part="version-changes"]').click();
    await expect(words.locator('h3[data-change="added"]')).toHaveText("added: Preorders");
    await expect(words.locator('[data-part="changes-unchanged"]')).toHaveCount(1);
    await shots(page, world, "changes-export", look);
  });

  test("an item an agent appends to a checklist is its next one, and the only change, reached with the keys", async ({
    page,
    changes: world,
  }) => {
    const ref = await makePage(world, "Fixture release checklist", CHECKLIST, "user");
    await append(
      world,
      ref,
      "5. Pay with a test card, and refund it.",
      "agent",
      "a test payment before each release",
    );
    const look = async () => {
      await open(page, world, ref);
      await newestChanges(page, 2);
    };
    await open(page, world, ref);
    await expect(page.locator('[data-part="page-body"] ol')).toHaveCount(1);
    await expect(page.locator('[data-part="page-body"] ol > li')).toHaveCount(5);
    const toggle = page.locator('[data-part="versions-toggle"]');
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(versions(page)).toHaveCount(2, { timeout: SLOW_MS });
    const changes = versions(page).first().locator('[data-part="version-changes"]');
    for (let i = 0; i < 10 && !(await changes.evaluate((e) => e === document.activeElement)); i++)
      await page.keyboard.press(linkTab(page));
    await expect(changes).toBeFocused();
    await expect(changes).toHaveAccessibleName(/^Show the changes of /u);
    await page.keyboard.press("Enter");
    const words = shown(page);
    await expect(words.locator('li[data-change="added"]')).toHaveText(
      "added: Pay with a test card, and refund it.",
    );
    await expect(words.locator("li[data-change]")).toHaveCount(1);
    await expect(words.locator('li[value="5"]')).toHaveCount(1);
    await shots(page, world, "changes-checklist", look);
  });
});

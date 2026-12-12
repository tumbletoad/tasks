// A routine a person does, on a space on the new storage, against the real service, through three
// weeks: the service's writer and the page each move their clock on together (WorldOptions.clock).
// Made from the Routines page and from a project's page, checked off early, a missed week that stays one late time, Skip and
// its Undo, a Done, Pause and Resume from its card, and Finish for good behind its dialog with its
// Undo. A weekly review's steps written into its description and read after a reload when it is
// due, a note left on it, Done, and Move to Trash with its Undo. Then the screens at 1,440 and
// 390 px in both themes. Made-up text only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { day } from "./days.ts";
import {
  axeFound,
  chip,
  choose,
  eachTheme,
  expectWords,
  pathOf,
  picture,
  promptField,
  showMore,
  showsSpace,
  signIn,
  splitFacts,
} from "./page.ts";
import { CODEX_INSTANCE, SLOW_MS, type World } from "./world.ts";

const DAY_MS = 86_400_000;
const TITLE = "Water the plants";
const REVIEW = "Weekly review";
const STEPS = ["Empty the inbox", "Read the plan for the week", "Clear the desk"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const main = (page: Page) => page.getByRole("main");
const section = (page: Page, key: "due" | "coming" | "paused") =>
  main(page).locator(`[data-part="routines-${key}"]`);
const item = (page: Page, title = TITLE) =>
  main(page).locator('[data-part="routine"]').filter({ hasText: title });
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const thing = (page: Page) => page.locator('[data-part="toast-thing"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

function treeOf(world: World) {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

/** Moves both clocks on to `days` after this machine's time: the service's and the page's. */
async function moveTo(page: Page, world: World, days: number): Promise<void> {
  world.clock(days * DAY_MS);
  await page.clock.setSystemTime(Date.now() + days * DAY_MS);
  await page.reload();
}

/**
 * Waits until the next run of the routine `ref`, which `start` starts or brings the service to
 * start, has begun, and reads the page again, so the page shows that run and not one that ended
 * before it. The run's fake agent answers without its done.
 */
async function nextRun(
  page: Page,
  world: World,
  ref: string,
  start: () => Promise<void>,
): Promise<void> {
  world.codex(ref, ["answer"]);
  await start();
  // A run's fake agent takes its case once the run has begun.
  await expect.poll(() => world.codexLeft(ref), { timeout: SLOW_MS }).toEqual([]);
  await page.reload();
}

/** The Routines page, with the page's clock `days` on, signed in as the person. */
async function openRoutines(page: Page, world: World, days: number): Promise<void> {
  await page.clock.install({ time: Date.now() + days * DAY_MS });
  await signIn(page, world, `/s/${treeOf(world).id}/routines`);
  await expect(main(page).locator('[data-part="routine-new"]')).toBeVisible({ timeout: SLOW_MS });
}

/** The routine's window over the page. */
const routineWindow = (page: Page) => page.locator('[data-part="window-dialog"]');

/**
 * The routine's window, opened from its row's title unless one is open: the address keeps it open
 * over a reload.
 */
async function card(page: Page, title = TITLE) {
  const opened = routineWindow(page);
  // Its row drawn, the page has read its routines: a window its address names is open with it.
  await expect(item(page, title)).toBeVisible({ timeout: SLOW_MS });
  if (!(await opened.isVisible())) {
    await item(page, title).locator('[data-part="routine-open"]').click();
  }
  await expect(opened).toBeVisible({ timeout: SLOW_MS });
  return opened;
}

/** Presses an item of the open window's menu. */
async function fromMenu(page: Page, part: string): Promise<void> {
  await routineWindow(page).locator('[data-part="window-menu"]').click();
  await page.locator(`[data-part="${part}"]`).click();
}

/** Closes the routine's window, back to the page under it. */
async function closeWindow(page: Page): Promise<void> {
  // After a reload it comes back from its address once the page has read its routines.
  await expect(routineWindow(page)).toBeVisible({ timeout: SLOW_MS });
  await page.keyboard.press("Escape");
  await expect(routineWindow(page)).toHaveCount(0);
}

/** The new routine's window, from New routine under the page's lists. */
async function newRoutine(page: Page): Promise<Locator> {
  await main(page).locator('[data-part="routine-new"]').click();
  const opened = page.locator('[data-part="window-dialog"][data-ref="new-routine"]');
  await expect(opened.locator('[data-part="new-routine-title"]')).toBeFocused();
  return opened;
}

/**
 * Makes a routine in its window, an agent's when it has `words`: Add turns the window into the
 * routine's, which is closed back to the page.
 */
async function makeRoutine(
  page: Page,
  title: string,
  schedule: string,
  words?: string,
): Promise<void> {
  const opened = await newRoutine(page);
  await opened.locator('[data-part="new-routine-title"]').fill(title);
  await opened.locator('[data-part="new-routine-schedule"]').fill(schedule);
  if (words !== undefined) {
    await choose(opened, "new-routine-who", "An agent");
    await opened.locator('[data-part="new-routine-words"]').fill(words);
  }
  await opened.locator('[data-part="new-routine-add"]').click();
  await expect(routineWindow(page).locator('[data-part="routine-title"]')).toHaveValue(title, {
    timeout: SLOW_MS,
  });
  await closeWindow(page);
}

/**
 * The dates in the routines' lines, such as Thu 3 Dec, that a wrapped line splits; it fails when
 * the page shows no date at all.
 */
async function splitDates(page: Page): Promise<string[]> {
  const found = await page.evaluate(() => {
    const date =
      /(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s\d{1,2}\s(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/gu;
    const dates: { text: string; lines: number }[] = [];
    for (const part of document.querySelectorAll('main [data-part="routine-part"]')) {
      const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        for (const match of (node.textContent ?? "").matchAll(date)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const tops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
          dates.push({ text: match[0], lines: tops.size });
        }
      }
    }
    return dates;
  });
  expect(found.length, "dates in the routines' lines").toBeGreaterThan(0);
  return found.filter((one) => one.lines > 1).map((one) => one.text);
}

test.describe("[A5.routines.e2e] a routine a person does, through three weeks on a tree space", () => {
  test.describe.configure({ mode: "serial" });

  test("made, Done early, a missed week, Skip and Undo, Done, Pause, Resume, Finish and its Undo", async ({
    page,
    routines: world,
  }) => {
    test.setTimeout(240_000);
    await openRoutines(page, world, 0);
    // The side menu lists Routines on a tree space, first of the pages that are not lists.
    const views = page
      .getByRole("navigation", { name: "Views and projects" })
      .locator("a[data-view]");
    await expect(views.filter({ hasText: "Routines" })).toBeVisible();
    const order = await views.evaluateAll((links) => links.map((l) => l.getAttribute("data-view")));
    expect(order.slice(order.indexOf("routines"))).toEqual([
      "routines",
      "agents",
      "activity",
      "library",
    ]);
    // Its day is two days from today: the first time is still to come.
    const first = day(2);
    const weekday = WEEKDAYS[new Date(first.start).getDay()] ?? "saturday";
    // Made with a typo, which its window corrects once it is made.
    const made = await newRoutine(page);
    await made.locator('[data-part="new-routine-title"]').fill("Water the plnts");
    await made.locator('[data-part="new-routine-schedule"]').fill(`every ${weekday}`);
    await expect(made.locator('[data-part="new-routine-preview"]')).toHaveText(
      `Every ${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}`,
    );
    await made.locator('[data-part="new-routine-title"]').press("Enter");
    // Made, the window is the routine's: its title corrected there, in place.
    const title = routineWindow(page).locator('[data-part="routine-title"]');
    await expect(title).toHaveValue("Water the plnts", { timeout: SLOW_MS });
    await expect(section(page, "coming").locator('[data-part="routine"]')).toContainText(
      "Water the plnts",
    );
    await title.fill(TITLE);
    await title.press("Enter");
    await expect(item(page)).toHaveCount(1, { timeout: SLOW_MS });
    await closeWindow(page);
    await expect(item(page)).toContainText("next ");

    // Watered early: that time is done, and the next one shows, a week on.
    await item(page).locator('[data-part="routine-check"]').click();
    await expect(toast(page)).toHaveText("This time is done");
    await expect(thing(page)).toHaveText(TITLE);
    await expect(item(page)).toContainText("last done ");
    await expect(section(page, "coming")).toContainText(TITLE);

    // Away for over a week: the next time passed unchecked, and stays one late time.
    await moveTo(page, world, 15);
    await expect(section(page, "due").locator('[data-part="routine"]')).toHaveCount(1, {
      timeout: SLOW_MS,
    });
    await expect(item(page)).toContainText("late since ");

    // Skipped, and that Skip undone: the late time is back.
    await item(page).locator('[data-part="routine-skip"]').click();
    await expect(toast(page)).toHaveText("This time is skipped");
    await expect(thing(page)).toHaveText(TITLE);
    await expect(section(page, "coming")).toContainText(TITLE);
    await toastAction(page).click();
    await expect(section(page, "due")).toContainText(TITLE, { timeout: SLOW_MS });

    // Done now: the third week's time comes next.
    await item(page).locator('[data-part="routine-check"]').click();
    await expect(section(page, "coming")).toContainText(TITLE, { timeout: SLOW_MS });
    await expect(section(page, "due")).toHaveCount(0);

    // Paused from its window, it waits under Paused; resumed, it comes back.
    await choose(await card(page), "routine-status", "Paused");
    await expect(section(page, "paused").getByRole("heading", { level: 2 })).toHaveText(
      "Paused (1)",
      {
        timeout: SLOW_MS,
      },
    );
    await choose(await card(page), "routine-status", "Active");
    await expect(section(page, "coming")).toContainText(TITLE, { timeout: SLOW_MS });

    // Finishing for good asks first, and Undo brings it back.
    await fromMenu(page, "routine-finish");
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(`Finish ${TITLE} for good?`);
    await expect(dialog).toContainText("Its 2 entries stay with it in Completed.");
    await dialog.locator('[data-part="routine-finish-confirm"]').click();
    await expect(item(page)).toHaveCount(0, { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("Finished for good");
    await expect(thing(page)).toHaveText(TITLE);
    await closeWindow(page);
    // Completed holds it, marked as a routine, its window with its times done.
    // Through the side menu: the tab keeps its Undo.
    const nav = page.getByRole("navigation", { name: "Views and projects" });
    await showMore(nav);
    await nav.getByRole("link", { name: "Completed", exact: true }).click();
    const finished = main(page).locator('[data-part="routines-finished"]');
    await expect(finished).toContainText(TITLE, { timeout: SLOW_MS });
    await finished.locator('[data-part="routine-open"]').click();
    await expect(routineWindow(page).locator('[data-part="routine-entry"]')).toHaveCount(2);
    await closeWindow(page);
    // Undo brings it back from Completed to the Routines page.
    await main(page).focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(finished).toHaveCount(0, { timeout: SLOW_MS });
    await nav.getByRole("link", { name: "Routines", exact: true }).click();
    await expect(section(page, "coming")).toContainText(TITLE, { timeout: SLOW_MS });

    // Its schedule corrected in its card, in the words its row shows.
    const opened = await card(page);
    const schedule = opened.locator('[data-part="routine-schedule"]');
    await schedule.fill("every day");
    await expect(opened.locator('[data-part="routine-schedule-preview"]')).toHaveText("Every day");
    await schedule.press("Enter");
    await expect(item(page)).toContainText("Every day", { timeout: SLOW_MS });
    await closeWindow(page);
  });

  test("Repeat… in a task's date turns it into a routine, Undo takes that back, and Stop repeating in its window makes it a task again, with its Undo", async ({
    page,
    routines: world,
  }) => {
    const tree = treeOf(world);
    const title = tree.handles.title;
    const asTask = () => main(page).locator("li[data-task]").filter({ hasText: title });
    const asRoutine = () =>
      main(page).locator('[data-part="project-routines"]').filter({ hasText: title });
    await openRoutines(page, world, 16);
    const repeat = async () => {
      await page.goto(
        `${world.origin}/s/${tree.id}/project/${tree.kitchen.id}?task=${tree.handles.ref}`,
      );
      const body = page.locator('[data-part="window-dialog"]');
      await body.locator('[data-part="due"]').click({ timeout: SLOW_MS });
      await page.locator('[data-part="due-repeat"]').click();
      const field = page.locator('[data-part="due-field"]');
      await field.pressSequentially("friday");
      await expect(page.locator('[data-part="due-preview"]')).toHaveText("Repeats every Friday");
      await field.press("Enter");
      await expect(body).toHaveCount(0, { timeout: SLOW_MS });
      await expect(asTask()).toHaveCount(0);
      await expect(asRoutine()).toBeVisible();
    };
    await repeat();
    // Repeat… by mistake: the toast's Undo makes it the task it was.
    await expect(toastAction(page)).toHaveText("Undo");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await picture(page, `repeat-undo-${String(width)}.png`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await toastAction(page).click();
    await expect(asTask()).toBeVisible({ timeout: SLOW_MS });
    await expect(asRoutine()).toHaveCount(0);

    await repeat();
    await page.goto(`${world.origin}/s/${tree.id}/routines`);
    await card(page, title);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await routineWindow(page).locator('[data-part="window-menu"]').click();
      await expect(page.locator('[data-part="routine-to-task"]')).toHaveText("Stop repeating");
      await picture(page, `stop-repeating-menu-${String(width)}.png`);
      await page.keyboard.press("Escape");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await fromMenu(page, "routine-to-task");
    await expect(routineWindow(page)).toHaveCount(0, { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("A task again");
    await expect(item(page, title)).toHaveCount(0);
    await picture(page, "stop-repeating-done-1440.png");
    // Its Undo makes it the routine it was, which the tests after this one use.
    await toastAction(page).click();
    await expect(item(page, title)).toBeVisible({ timeout: SLOW_MS });
  });

  test("a weekly review: its brief and steps written in its card, read after a reload when it is due, a note, Done, and Move to Trash with its Undo", async ({
    page,
    routines: world,
  }) => {
    test.setTimeout(240_000);
    world.clock(16 * DAY_MS);
    await openRoutines(page, world, 16);
    await makeRoutine(page, REVIEW, "every day");
    await expect(section(page, "due")).toContainText(REVIEW, { timeout: SLOW_MS });

    // Its window names its two fields, and takes a brief and the steps, as a task's window does.
    let opened = await card(page, REVIEW);
    await expect(opened.getByLabel("Title", { exact: true })).toHaveValue(REVIEW);
    await expect(opened.getByLabel("Schedule", { exact: true })).toHaveValue("Every day");
    await expect(opened.locator('[data-part="routine-brief"]')).toHaveText("Add a brief");
    await opened.locator('[data-part="routine-brief"] [data-part="pen"]').click();
    await page.keyboard.type("An hour, with coffee");
    await page.keyboard.press("Enter");
    await expect(opened.locator('[data-part="routine-brief"]')).toHaveText("An hour, with coffee", {
      timeout: SLOW_MS,
    });
    await opened.locator('[data-part="add-context"]').click();
    await page.keyboard.type(STEPS.map((step, i) => `${String(i + 1)}. ${step}`).join("\n"));
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(opened.locator('[data-part="context"] li')).toHaveText(STEPS, {
      timeout: SLOW_MS,
    });

    // Back when it is due, the steps are read in its card.
    await page.reload();
    opened = await card(page, REVIEW);
    await expect(opened.locator('[data-part="context"] li')).toHaveText(STEPS, {
      timeout: SLOW_MS,
    });
    await expect(opened.locator('[data-part="routine-brief"]')).toHaveText("An hour, with coffee");

    // A line left on it stays with it, and the time is checked off.
    await promptField(opened).fill("The filters are under Saved now");
    await promptField(opened).press("Enter");
    await expect(opened.locator('[data-entry="note"]')).toContainText(
      "The filters are under Saved now",
      { timeout: SLOW_MS },
    );
    await expectWords(promptField(opened), "");
    await opened.locator('[data-part="routine-check"]').click();
    await expect(toast(page)).toHaveText("This time is done");
    await expect(thing(page)).toHaveText(REVIEW);
    await expect(section(page, "coming")).toContainText(REVIEW, { timeout: SLOW_MS });
    await expect(opened.locator('[data-part="routine-entry"]')).toHaveCount(1);

    // Moved to the Trash by a slip, it leaves the page; Undo brings it back as it was, with all it
    // held, not paused.
    await fromMenu(page, "move-to-trash");
    await expect(routineWindow(page)).toHaveCount(0);
    await expect(item(page, REVIEW)).toHaveCount(0, { timeout: SLOW_MS });
    await expect(toast(page)).toHaveText("Moved to the Trash");
    await expect(thing(page)).toHaveText(REVIEW);
    await picture(page, "routines-trashed-sumi-1440.png");
    await toastAction(page).click();
    await expect(section(page, "coming")).toContainText(REVIEW, { timeout: SLOW_MS });
    await expect(section(page, "paused")).toHaveCount(0);
    await page.reload();
    opened = await card(page, REVIEW);
    await expect(opened.locator('[data-part="context"] li')).toHaveText(STEPS, {
      timeout: SLOW_MS,
    });
    await expect(opened.locator('[data-entry="note"]')).toContainText(
      "The filters are under Saved now",
    );
    expect(await sideways(page)).toBe(0);
  });

  test("moved to a project by its card's picker, then to the Trash: listed there with its round box, and Restore brings it back paused", async ({
    browser,
    page,
    routines: world,
  }) => {
    test.setTimeout(240_000);
    const tree = treeOf(world);
    world.clock(17 * DAY_MS);
    await openRoutines(page, world, 17);
    const opened = await card(page, REVIEW);
    // A routine is a tree's: its place is a project, and its reference at the path's end moves it.
    await expect(opened.locator('[data-part="area"]')).toHaveAccessibleName(
      /: move to another project$/u,
    );
    await opened.locator('[data-part="area"]').click();
    await page.keyboard.type(tree.kitchen.title);
    await page.getByRole("option", { name: new RegExp(`${tree.kitchen.title}$`, "u") }).click();
    await expect(pathOf(opened)).toContainText([tree.kitchen.title], { timeout: SLOW_MS });
    await fromMenu(page, "move-to-trash");
    await expect(item(page, REVIEW)).toHaveCount(0, { timeout: SLOW_MS });

    // It is in the Trash: its round box, its schedule and where it was.
    await page.goto(`${world.origin}/s/${tree.id}/trash`);
    const trashed = main(page).locator('[data-part="trashed-routine"]');
    await expect(trashed).toHaveCount(1, { timeout: SLOW_MS });
    await expect(trashed).toContainText(REVIEW);
    await expect(trashed).toContainText(
      `Every day · ${tree.home.title} › ${tree.renovation.title} › ${tree.kitchen.title}`,
    );
    await expect(trashed.locator("svg")).toHaveCount(1);
    for (const width of [1440, 390]) {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width, height: width === 1440 ? 1000 : 844 },
        reducedMotion: "reduce",
      });
      try {
        const other = await context.newPage();
        await other.clock.install({ time: Date.now() + 17 * DAY_MS });
        await signIn(other, world, `/s/${tree.id}/trash`);
        await expect(main(other).locator('[data-part="trashed-routine"]')).toBeVisible({
          timeout: SLOW_MS,
        });
        await picture(other, `routines-in-trash-${String(width)}.png`, { fullPage: true });
        expect(await sideways(other)).toBe(0);
        // axe reads the same page in both engines: it scans in Chromium, as the Trash's own test.
        expect(await axeFound(other, ["main"])).toEqual([]);
      } finally {
        await context.close();
      }
    }
    await trashed.locator('[data-part="restore-routine"]').click();
    await expect(toast(page)).toHaveText("Back, paused");
    await expect(thing(page)).toHaveText(REVIEW);
    await expect(trashed).toHaveCount(0, { timeout: SLOW_MS });

    // Back, paused, where it was; Resume is the person's.
    await page.goto(`${world.origin}/s/${tree.id}/routines`);
    await expect(section(page, "paused")).toContainText(REVIEW, { timeout: SLOW_MS });
    const back = await card(page, REVIEW);
    await expect(pathOf(back)).toContainText([tree.kitchen.title]);
    await choose(back, "routine-status", "Active");
    await expect(section(page, "paused")).toHaveCount(0, { timeout: SLOW_MS });
  });

  test("archiving its project pauses it, the toast says so, and Undo says it stays paused until Resume", async ({
    page,
    routines: world,
  }) => {
    test.setTimeout(240_000);
    const tree = treeOf(world);
    world.clock(17 * DAY_MS);
    await page.clock.install({ time: Date.now() + 17 * DAY_MS });
    await signIn(page, world, `/s/${tree.id}/project/${tree.kitchen.id}`);
    await main(page).locator('[data-part="archive-project"]').click();
    await expect(toast(page)).toContainText("Archived. Open tasks stay in your views", {
      timeout: SLOW_MS,
    });
    await expect(thing(page)).toHaveText(tree.kitchen.title);
    await expect(toast(page)).toContainText(/routines? (is|are) paused[.]$/u);
    expect(await toast(page).evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
    await toastAction(page).click();
    await expect(toast(page)).toContainText("Back.", { timeout: SLOW_MS });
    await expect(thing(page)).toHaveText(tree.kitchen.title);
    await expect(toast(page)).toContainText(/stays? paused[.]$/u);
    // The consequence is read whole: what happened wraps rather than being cut.
    expect(await toast(page).evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
    await expect(main(page).locator('[data-part="archive-project"]')).toBeVisible({
      timeout: SLOW_MS,
    });

    // Paused it stays: Resume is the person's, in Routines.
    await page.goto(`${world.origin}/s/${tree.id}/routines`);
    await expect(section(page, "paused")).toContainText(REVIEW, { timeout: SLOW_MS });
    const paused = await section(page, "paused")
      .locator('[data-part="routine-open"]')
      .allTextContents();
    expect(paused.length).toBeGreaterThan(0);
    for (const title of paused) {
      // From the list with no card open, so the card is this routine's.
      await page.goto(`${world.origin}/s/${tree.id}/routines`);
      const back = await card(page, title);
      await choose(back, "routine-status", "Active");
      await expect(item(page, title).first()).toBeVisible({ timeout: SLOW_MS });
    }
    await expect(section(page, "paused")).toHaveCount(0, { timeout: SLOW_MS });
  });

  test("the Routines page, its card, its dialog and Today at 1,440 and 390 px: nothing sideways, no date split by a wrapped line, no violation", async ({
    browser,
    routines: world,
  }) => {
    test.setTimeout(300_000);
    const tree = treeOf(world);
    // A month on: the routine is late, on the Routines page and on Today.
    const days = 40;
    world.clock(days * DAY_MS);
    // The routine Repeat… made is finished for good, for Completed's picture.
    {
      const page = await browser.newPage();
      await openRoutines(page, world, days);
      const handles = main(page)
        .locator('[data-part="routine"]')
        .filter({ hasText: tree.handles.title });
      await handles.locator('[data-part="routine-open"]').click();
      await fromMenu(page, "routine-finish");
      await page.locator('[data-part="routine-finish-confirm"]').click();
      await expect(handles).toHaveCount(0, { timeout: SLOW_MS });
      await page.close();
    }
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const page = await context.newPage();
          const name = (what: string) => `routines-${what}-${theme}-${String(width)}.png`;
          await openRoutines(page, world, days);
          await expect(section(page, "due")).toContainText(TITLE, { timeout: SLOW_MS });
          await picture(page, name("page"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          if (width === 390) {
            expect(await splitDates(page)).toEqual([]);
            expect(await splitFacts(page)).toEqual([]);
          }
          const opened = await card(page);
          await expect(opened.locator('[data-part="routine-entry"]')).toHaveCount(2);
          await picture(page, name("card"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
          await fromMenu(page, "routine-finish");
          await expect(page.getByRole("alertdialog")).toBeVisible();
          await picture(page, name("finish"));
          await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
          // The weekly review's window: its brief, its steps, its note and its time done.
          await closeWindow(page);
          const review = await card(page, REVIEW);
          await expect(review.locator('[data-part="context"] li')).toHaveText(STEPS);
          await expect(review.locator('[data-entry="note"]')).toHaveCount(1);
          await picture(page, name("card-steps"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
          // The new routine's window, empty and then written: a person's.
          await closeWindow(page);
          const made = await newRoutine(page);
          await picture(page, name("new"));
          await made.locator('[data-part="new-routine-title"]').fill("Water the ferns");
          await made.locator('[data-part="new-routine-schedule"]').fill("every saturday at 9");
          await expect(made.locator('[data-part="new-routine-preview"]')).toHaveText(
            "Every Saturday at 09:00",
          );
          await picture(page, name("new-written"));
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
          await made.locator('[data-part="new-routine-discard"]').click();
          await page.keyboard.press("Escape");
          await expect(made).toHaveCount(0);
          await page.goto(`${world.origin}/s/${tree.id}/today`);
          await expect(main(page).locator('[data-part="today-routines"]')).toContainText(TITLE, {
            timeout: SLOW_MS,
          });
          await picture(page, name("today"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          await page.goto(`${world.origin}/s/${tree.id}/completed`);
          await expect(main(page).locator('[data-part="routines-finished"]')).toContainText(
            tree.handles.title,
            { timeout: SLOW_MS },
          );
          await picture(page, name("completed"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ["main"])).toEqual([]);
          // A finished routine's window: where it lives and its time done, Move to Trash its one way.
          const finished = main(page).locator('[data-part="routines-finished"]');
          await finished.locator('[data-part="routine-open"]').click();
          const done = routineWindow(page);
          await expect(pathOf(done)).toContainText([tree.kitchen.title]);
          await expect(done.locator('[data-part="routine-title"]')).toHaveCount(0);
          await expect(done).toContainText("No time done yet.");
          await picture(page, name("completed-card"), { fullPage: true });
          expect(await sideways(page)).toBe(0);
          expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
        } finally {
          await context.close();
        }
      }
    });
  });
});

test.describe("[A5.routines.e2e.from-project] New routine in a project makes it there", () => {
  test("a project without routines offers New routine, its window starts in the project, and the routine is listed there", async ({
    page,
    routines: world,
  }) => {
    test.setTimeout(120_000);
    const tree = treeOf(world);
    const TITLE_HERE = "Send the essay to the editor";
    await page.clock.install({ time: Date.now() });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, world, `/s/${tree.id}/project/${tree.essays.id}`);
    const routines = main(page).locator('[data-part="project-routines"]');
    await expect(routines.locator('[data-part="routine-new"]')).toBeVisible({ timeout: SLOW_MS });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await picture(page, `project-offers-${String(width)}.png`, { fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    const opened = await newRoutine(page);
    await expect(opened.locator('[data-part="in"]')).toHaveText(
      `${tree.writing.title} › ${tree.essays.title}`,
    );
    await page.keyboard.press("Escape");
    await makeRoutine(page, TITLE_HERE, "every monday");
    await expect(routines.getByRole("heading", { name: "Routines" })).toBeVisible();
    await expect(item(page, TITLE_HERE)).toBeVisible({ timeout: SLOW_MS });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await picture(page, `project-made-${String(width)}.png`, { fullPage: true });
    }
    // It is the project's: the page of the project that holds it lists it too, and the top's does not.
    await page.goto(`${world.origin}/s/${tree.id}/project/${tree.writing.id}`);
    await expect(item(page, TITLE_HERE)).toBeVisible({ timeout: SLOW_MS });
    await page.goto(`${world.origin}/s/${tree.id}/project/${tree.home.id}`);
    await expect(main(page).locator('[data-part="routine-new"]')).toBeVisible({ timeout: SLOW_MS });
    await expect(item(page, TITLE_HERE)).toHaveCount(0);
  });
});

test.describe("[A5.routines.e2e.agent] a routine an agent does, made on the page and run from its card", () => {
  const MAIL = "Read the mail";
  test("what is typed in the new routine's window stays over a close, a visit to the Library and a reload, and Discard lets it go", async ({
    page,
    agentRoutines: world,
  }) => {
    test.setTimeout(180_000);
    await openRoutines(page, world, 0);
    const typed = {
      title: "Sort the receipts",
      schedule: "every friday",
      words: "Sort the week's receipts into the tax folder.",
    };
    let opened = await newRoutine(page);
    const field = (part: string) => opened.locator(`[data-part="new-routine-${part}"]`);
    await field("title").fill(typed.title);
    await field("schedule").fill(typed.schedule);
    await choose(opened, "new-routine-who", "An agent");
    await field("words").fill(typed.words);
    const holds = async () => {
      await expect(field("title")).toHaveValue(typed.title, { timeout: SLOW_MS });
      await expect(field("schedule")).toHaveValue(typed.schedule);
      await expect(field("preview")).toHaveText("Every Friday");
      await expect(chip(opened, "new-routine-who")).toHaveText("An agent");
      await expect(chip(opened, "agent")).toHaveText(CODEX_INSTANCE.label);
      await expect(field("words")).toHaveValue(typed.words);
    };
    // A click on the dimmed page while the words hold the keys keeps the window.
    await page.mouse.click(40, 40);
    await expect(opened).toBeVisible();
    // Escape closes it, and Back; to the Library to check a detail, and back by the side menu: the
    // window is as it was left.
    await page.keyboard.press("Escape");
    await expect(opened).toHaveCount(0);
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await page.getByRole("link", { name: "Routines", exact: true }).click();
    opened = await newRoutine(page);
    await holds();
    await page.reload();
    await holds();
    // Discard lets it go, and the window stays to write another; its toast's Undo brings it back.
    await field("discard").click();
    await expect(field("title")).toHaveValue("");
    await expect(field("words")).toHaveCount(0);
    await toastAction(page).click();
    await holds();
    await field("discard").click();
    await page.keyboard.press("Escape");
    await expect(opened).toHaveCount(0);
    await page.reload();
    opened = await newRoutine(page);
    await expect(field("title")).toHaveValue("");
    await expect(item(page, typed.title)).toHaveCount(0);
  });

  test("made with its agent and words, Run now, a run that ended without its done on its line with Run again and on Today, and the screens", async ({
    page,
    browser,
    agentRoutines: world,
  }) => {
    test.setTimeout(240_000);
    const tree = treeOf(world);
    await openRoutines(page, world, 0);
    const made = await newRoutine(page);
    // With the keyboard only, from field to field by the names a screen reader gives them.
    const field = (name: string) => made.getByRole("textbox", { name, exact: true });
    await page.keyboard.type(MAIL);
    await page.keyboard.press("Tab");
    await expect(field("Brief")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(field("Schedule")).toBeFocused();
    await page.keyboard.type("every day at 7");
    await page.keyboard.press("Tab");
    await expect(chip(made, "new-routine-who")).toBeFocused();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitemradio", { name: "An agent", exact: true }).press("Enter");
    const add = made.locator('[data-part="new-routine-add"]');
    // An agent's routine takes its words before it is made: Add goes to them.
    await expect(add).toHaveAttribute("aria-disabled", "true");
    await field("Schedule").press("Enter");
    const asked = field("What the agent does each time");
    await expect(asked).toBeFocused();
    await page.keyboard.type("Read the new mail and add a task for what needs me.");
    // The chip beside who does it is the prompt bar's: its agent, and the model its runs start with.
    await expect(chip(made, "agent")).toHaveText(CODEX_INSTANCE.label);
    await chip(made, "agent").click();
    await page
      .locator('[data-part="agent-models"]')
      .getByRole("option", { name: "Plain" })
      .click({ timeout: SLOW_MS });
    await expect(chip(made, "agent")).toHaveText("test · Plain");
    await asked.press("ControlOrMeta+Enter");
    await expect(routineWindow(page).locator('[data-part="routine-title"]')).toHaveValue(MAIL, {
      timeout: SLOW_MS,
    });
    await closeWindow(page);
    const line = item(page, MAIL);
    await expect(line.locator('[data-part="routine-part"]').first()).toHaveText(
      "Every day at 07:00",
      { timeout: SLOW_MS },
    );
    await expect(line.locator('[data-part="routine-part"]').nth(1)).toHaveText(
      CODEX_INSTANCE.label,
    );
    const ref = (await line.getAttribute("data-ref")) ?? "";
    const ended = () =>
      expect(line.locator('[data-part="routine-run"]')).toHaveText("ended without finishing", {
        timeout: SLOW_MS,
      });
    // A day on, its time has come and the service runs it: the fake agent answers without its
    // complete_task, so the time still waits for the person, on its line and on Today.
    await nextRun(page, world, ref, () => moveTo(page, world, 1));
    await ended();
    const opened = await card(page, MAIL);
    await expect(chip(opened, "agent")).toHaveText("test · Plain");
    await expect(opened.locator('[data-part="routine-words"]')).toContainText(
      "Read the new mail and add a task for what needs me.",
    );
    // Words as wide as the window keep their pen beside their first line, as a description does.
    await page.setViewportSize({ width: 390, height: 844 });
    const words = opened.locator('[data-part="routine-words"]');
    const said = words.locator("[dir=auto]");
    const pen = words.locator('[data-part="pen"]');
    await expect(said).toBeVisible();
    await expect(pen).toBeVisible();
    const top = async (box: Locator) => (await box.boundingBox())?.y ?? Number.NaN;
    expect(await top(pen)).toBeLessThan((await top(said)) + 20);
    await page.setViewportSize({ width: 1440, height: 900 });
    // Run now runs it again for that time, and it ends the same way.
    await nextRun(page, world, ref, () => opened.locator('[data-part="routine-run-now"]').click());
    await closeWindow(page);
    await ended();
    // The line offers Run again beside Skip: the next run ends the same way here.
    await nextRun(page, world, ref, async () => {
      await line.locator('[data-part="routine-run-again"]').click();
      await expect(toast(page)).toContainText(`${MAIL} runs now`);
    });
    await ended();
    await page.goto(`${world.origin}/s/${tree.id}/today`);
    await expect(main(page).locator('[data-part="today-routines"]')).toContainText(MAIL, {
      timeout: SLOW_MS,
    });
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: width === 1440 ? 1000 : 844 },
          reducedMotion: "reduce",
        });
        try {
          const shot = await context.newPage();
          const name = (what: string) => `routines-agent-${what}-${theme}-${String(width)}.png`;
          await openRoutines(shot, world, 1);
          await expect(item(shot, MAIL).locator('[data-part="routine-run"]')).toBeVisible({
            timeout: SLOW_MS,
          });
          await picture(shot, name("page"), { fullPage: true });
          expect(await sideways(shot)).toBe(0);
          expect(await axeFound(shot, ["main"])).toEqual([]);
          await card(shot, MAIL);
          await picture(shot, name("card"), { fullPage: true });
          expect(await sideways(shot)).toBe(0);
          expect(await axeFound(shot, ['[data-part="window-dialog"]'])).toEqual([]);
          // The chip's menu over the window: the model the routine's runs start with.
          await chip(routineWindow(shot), "agent").click();
          await expect(shot.locator('[data-part="agent-menu"]')).toBeVisible();
          await picture(shot, name("card-menu"));
          expect(await axeFound(shot, ['[data-part="agent-menu"]'])).toEqual([]);
          await shot.keyboard.press("Escape");
          await closeWindow(shot);
          // The new routine's window, an agent's, with its words and the chip beside who does it.
          const made = await newRoutine(shot);
          await made.locator('[data-part="new-routine-title"]').fill("Plan the week");
          await made.locator('[data-part="new-routine-schedule"]').fill("every monday at 7");
          await choose(made, "new-routine-who", "An agent");
          await made
            .locator('[data-part="new-routine-words"]')
            .fill("Look at my week and plan what matters most.");
          await picture(shot, name("new"));
          expect(await sideways(shot)).toBe(0);
          expect(await axeFound(shot, ['[data-part="window-dialog"]'])).toEqual([]);
          await made.locator('[data-part="new-routine-discard"]').click();
          await shot.keyboard.press("Escape");
          await shot.goto(`${world.origin}/s/${tree.id}/today`);
          await expect(main(shot).locator('[data-part="today-routines"]')).toContainText(MAIL, {
            timeout: SLOW_MS,
          });
          await picture(shot, name("today"), { fullPage: true });
          expect(await sideways(shot)).toBe(0);
        } finally {
          await context.close();
        }
      }
    });
    // Skip moves it on: off Today.
    await page.goto(`${world.origin}/s/${tree.id}/routines`);
    await item(page, MAIL).locator('[data-part="routine-skip"]').click();
    await expect(item(page, MAIL).locator('[data-part="routine-run"]')).toHaveCount(0, {
      timeout: SLOW_MS,
    });
  });
});

test.describe("[A5.routines.e2e.agent-activity] a routine's run in Activity", () => {
  test("a run of an agent's routine that ends while Activity is open comes in as its agent's line, naming the routine, which opens it", async ({
    page,
    agentRoutines: world,
  }) => {
    test.setTimeout(180_000);
    const TIDY = "Tidy the downloads";
    const tree = treeOf(world);
    await openRoutines(page, world, 0);
    await makeRoutine(
      page,
      TIDY,
      "every day at 8",
      "Move what is older than a month to the archive.",
    );
    await expect(item(page, TIDY)).toBeVisible({ timeout: SLOW_MS });
    const ref = (await item(page, TIDY).getAttribute("data-ref")) ?? "";

    // Activity is open in another tab before the run starts.
    const activity = await page.context().newPage();
    await signIn(activity, world, `/s/${tree.id}/activity`);
    await showsSpace(activity, tree.name);
    const line = activity
      .getByRole("list", { name: "What agents did" })
      .locator("> li")
      .filter({ hasText: TIDY });
    await expect(line).toHaveCount(0);

    world.codex(ref, ["answer"]);
    await (await card(page, TIDY)).locator('[data-part="routine-run-now"]').click();
    await expect(line).toContainText(/run (answered|finished)/u, { timeout: SLOW_MS });
    await expect(line).toContainText(CODEX_INSTANCE.label);
    await line.getByRole("link", { name: TIDY }).click();
    await expect(activity).toHaveURL(/\/routines\?routine=/u);
    await expect(routineWindow(activity)).toBeVisible({ timeout: SLOW_MS });
    await activity.close();
  });
});

test.describe("[A5.routines.e2e.refresh] Refresh in the top bar: made by its first press, run by the next", () => {
  test("made paused with the app's words and this computer's agent, its card opened and saying so; a press runs it, one that works opens its card, one that ended without its done is marked; resumed, its time that ended so marked; none on today's storage; the screens", async ({
    page,
    browser,
    agentRoutines: world,
  }) => {
    test.setTimeout(240_000);
    const tree = treeOf(world);
    const refresh = (on: Page) => on.locator('[data-part="top-refresh"]');
    /** Its card on Routines, `days` on, at 1,440 and 390 px in both themes. */
    const screens = (what: string, days: number) =>
      eachTheme(world, async (theme) => {
        for (const width of [1440, 390]) {
          const context = await browser.newContext({
            bypassCSP: true,
            viewport: { width, height: width === 1440 ? 1000 : 844 },
            reducedMotion: "reduce",
          });
          try {
            const shot = await context.newPage();
            await openRoutines(shot, world, days);
            await expect(refresh(shot)).toBeVisible();
            await card(shot, "Refresh");
            await picture(shot, `refresh-${what}-${theme}-${String(width)}.png`, {
              fullPage: true,
            });
            expect(await sideways(shot)).toBe(0);
            expect(await axeFound(shot, ['[data-part="window-dialog"]'])).toEqual([]);
          } finally {
            await context.close();
          }
        }
      });
    // A day on, where the file's other agent test leaves the writer's clock, which only goes on.
    world.clock(DAY_MS);
    await page.clock.install({ time: Date.now() + DAY_MS });
    await signIn(page, world, `/s/${tree.id}/today`);
    await expect(refresh(page)).toHaveAttribute("data-state", "make", { timeout: SLOW_MS });
    await refresh(page).click();
    // Its window opens over the page the person is on.
    await expect(page).toHaveURL(new RegExp(`/s/${tree.id}/today\\?routine=`));
    const opened = routineWindow(page);
    await expect(opened).toBeVisible({ timeout: SLOW_MS });
    await expect(chip(opened, "agent")).toHaveText(CODEX_INSTANCE.label);
    await expect(opened.locator('[data-part="routine-words"]')).toContainText(
      "Bring my tasks up to date",
    );
    // Made paused: it runs when the person presses it, its window says so under its chips, and how
    // to put its schedule on.
    const onRequest = opened.locator('[data-part="routine-on-request"]');
    await expect(onRequest).toHaveText(
      "Runs when you press Refresh. Set it to Active to run it every weekday at 07:00.",
    );
    await expect(opened.getByLabel("Schedule once Active", { exact: true })).toHaveValue(
      "Every weekday at 07:00",
    );
    await expect(refresh(page)).toHaveAttribute("data-state", "ready");
    const ref = (await opened.getAttribute("data-ref")) ?? "";
    await closeWindow(page);
    // Its row on the Routines page says so too.
    await page.goto(`${world.origin}/s/${tree.id}/routines`);
    const parts = item(page, "Refresh").locator('[data-part="routine-part"]');
    await expect(parts.first()).toHaveText("Runs when you press Refresh", { timeout: SLOW_MS });
    await expect(parts.nth(1)).toHaveText(CODEX_INSTANCE.label);
    await expect(main(page).locator('[data-part="routines-paused"]')).toContainText("Refresh");
    // A press runs it now, and the agent holds its turn: Refresh works.
    world.codex(ref, ["gate"]);
    await refresh(page).click();
    await expect(toast(page)).toContainText("Refresh runs now");
    await expect(refresh(page)).toHaveAttribute("data-state", "working", { timeout: SLOW_MS });
    // A press while it works opens its window, and starts no second run.
    await expect(opened).toHaveCount(0);
    await refresh(page).click();
    await expect(opened).toBeVisible();
    // The agent asks something and ends: the button says so, after a reload too.
    world.openGate(ref);
    await expect(refresh(page)).toHaveAttribute("data-state", "asks", { timeout: SLOW_MS });
    await page.reload();
    await expect(refresh(page)).toHaveAttribute("data-state", "asks", { timeout: SLOW_MS });
    // The person's note answers it: the run still ended without its done, and the button keeps
    // saying so until a later run or a Skip or Done.
    await promptField(opened).fill("Fixture: October");
    await promptField(opened).press("Enter");
    await expect(refresh(page)).toHaveAttribute("data-state", "unfinished", { timeout: SLOW_MS });
    await screens("on-request", 1);

    // Resumed, it runs at its time. Three days on, a weekday's 07:00 has passed: the service ran
    // it, and the fake agent ended without its done, so the button marks that it waits for the
    // person. A press runs it again.
    await choose(opened, "routine-status", "Active");
    await expect(main(page).locator('[data-part="routines-paused"]')).toHaveCount(0, {
      timeout: SLOW_MS,
    });
    await nextRun(page, world, ref, () => moveTo(page, world, 4));
    await expect(refresh(page)).toHaveAttribute("data-state", "unfinished", { timeout: SLOW_MS });
    await closeWindow(page);
    await refresh(page).click();
    await expect(toast(page)).toContainText("Refresh runs now");

    await screens("card", 4);
  });
});

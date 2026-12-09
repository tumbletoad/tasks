// Today end to end, in Chromium and Firefox against the
// real service process with fixture data.
//
// No task in two sections (also a property test, `A5.3.4.web.today-disjoint`), and
// the date appears once. Also: the day's numbers follow a task finished while the page is open,
// keep their places and link to what they count, the expanded task that an update would move
// stays where it is with `?task=` kept, Changes shows an agent's change off Today, axe finds
// nothing on Today in either theme, nothing scrolls horizontally at 390 px, and the screenshots in
// Sumi and Washi at 1,440 and 390 px for review. The seeded space and the world's other tests add
// tasks of their own, so the assertions name this test's tasks and the rules, never a whole list.
// Dates are relative to the day the test runs, as the service's star is (it stars for its today).
import { expect, type Locator, type Page } from "@playwright/test";
import { beforeMidnight, day, onOneDay } from "./days.ts";
import { test } from "./fixture.ts";
import {
  eachTheme,
  taskWindow,
  axeFound,
  picture,
  promptField,
  showsSpace,
  signIn,
  violations,
  watchViolations,
  expectWords,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

interface Added {
  readonly tasks: readonly { readonly id: string; readonly ref: string }[];
}

interface TodayTasks {
  readonly star: string;
  readonly lease: string;
  readonly dentist: string;
  readonly review: { readonly id: string; readonly ref: string };
  /** Due yesterday: late. */
  readonly renew: string;
}

const asOf = async (world: World, ref: string): Promise<string> =>
  ((await world.op(world.mira.id, "task.get", { task: ref })) as { as_of: string }).as_of;

/** This test's tasks, added as the person at a terminal does: one for each section's rule. */
async function seed(world: World, tag: string): Promise<TodayTasks> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [
      {
        title: `Fix appointment time zones (${tag})`,
        brief: "Times shift by one hour after the DST change",
        under: "lumen/lumen-portal",
        priority: 1,
      },
      { title: `Sign the lease (${tag})`, under: "home", due: day(2).iso, priority: 3 },
      { title: `Dentist check-up (${tag})`, under: "home", due: day(5).iso, priority: 2 },
      { title: `Docs migration (${tag})`, under: "lumen", status: "review" },
      { title: `Renew the domain (${tag})`, under: "home", due: day(-1).iso },
    ],
  })) as Added;
  const [star, lease, dentist, review, renew] = added.tasks;
  if (
    star === undefined ||
    lease === undefined ||
    dentist === undefined ||
    review === undefined ||
    renew === undefined
  ) {
    throw new Error("the tasks were not added");
  }
  // Starred today: the star is the person's.
  await world.op(world.mira.id, "task.update", {
    task: star.ref,
    set: { focus: true },
    base: await asOf(world, star.ref),
  });
  return { star: star.ref, lease: lease.ref, dentist: dentist.ref, review, renew: renew.ref };
}

const section = (page: Page, name: string) => page.locator(`main section[aria-label="${name}"]`);
const row = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);

/** The text a person sees in the page: hidden elements (`hidden`, descriptions) left out. */
const shownText = (page: Page) => page.locator("body").innerText();

async function openToday(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
}

/** The number in a link's name ("Late: 2"), or NaN while it is a dash. */
const countIn = async (link: Locator): Promise<number> =>
  Number(/: ([\d,]+)/.exec((await link.getAttribute("aria-label")) ?? "")?.[1]?.replace(",", ""));

const dateOf = (page: Page) => page.locator('[data-part="date"]');

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

async function finish(world: World, ref: string): Promise<void> {
  await world.op(world.mira.id, "task.finish", { task: ref, base: await asOf(world, ref) });
}

async function addTask(world: World, draft: Record<string, unknown>): Promise<string> {
  const added = (await world.op(world.mira.id, "task.add", { tasks: [draft] })) as Added;
  const ref = added.tasks[0]?.ref;
  if (ref === undefined) throw new Error("the task was not added");
  return ref;
}

test.describe("[A5.3.4.e2e.new-day] A page left open into the next day shows that day without a reload", () => {
  test("over midnight, after a sleep no timer saw, and when shown again: the date and the sections move on, and the open window, its draft and its focus stay", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    // The page's clock is its own: the service's day does not enter Today's sections.
    const first = day(0);
    const on = (days: number) => day(days, first.start);
    const water = await addTask(world, { title: `Water the ferns (${tag})`, due: on(1).iso });
    const books = await addTask(world, { title: `Return the books (${tag})`, due: on(2).iso });
    const gutters = await addTask(world, { title: `Clear the gutters (${tag})`, due: on(5).iso });
    const inSection = (name: string, ref: string) =>
      section(page, name).locator(`li[data-task="${ref}"]`);
    await page.clock.install({ time: beforeMidnight(first) });
    await openToday(page, world);
    await expect(dateOf(page)).toHaveText(first.full);
    await expect(inSection("This week", water)).toHaveCount(1, { timeout: SLOW_MS });
    const title = inSection("This week", gutters).locator('[data-part="title"]');
    await title.click();
    const card = taskWindow(page, gutters);
    await expect(card).toBeVisible();
    const field = promptField(card);
    await field.fill(`Half a thought (${tag})`);

    // Midnight passes while the page is open.
    await page.clock.runFor(3 * MINUTE);
    await expect(dateOf(page)).toHaveText(on(1).full);
    await expect(inSection("Focus", water)).toHaveCount(1);
    await expect(inSection("This week", books)).toHaveCount(1);

    // The machine sleeps through the next night with the tab in front: the clock jumps and no
    // timer fires until the machine is awake again.
    await page.clock.setSystemTime(on(2).start + 7 * HOUR);
    await page.clock.runFor(MINUTE + SECOND);
    await expect(dateOf(page)).toHaveText(on(2).full);
    await expect(inSection("Focus", books)).toHaveCount(1);

    // Another night, and the tab is shown again before any timer fires.
    await page.clock.setSystemTime(on(3).start + 7 * HOUR);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(dateOf(page)).toHaveText(on(3).full);

    await expect(card).toBeVisible();
    await expectWords(field, `Half a thought (${tag})`);
    await expect(field).toBeFocused();
  });
});

test.describe("[A7.3.12.m5-04.e2e.today] Today: its date, its numbers and its sections", () => {
  test("no task in two sections, the date once, the numbers live and linked, a task's window kept through an update, Changes", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const tasks = await seed(world, tag);
    await watchViolations(page);
    await openToday(page, world);

    // Today's date, once on the screen.
    await expect(row(page, tasks.star)).toBeVisible({ timeout: SLOW_MS });
    await onOneDay(async (today) => {
      await expect(dateOf(page)).toHaveText(today.full);
      expect((await shownText(page)).split(today.full)).toHaveLength(2);
    });
    // No heading above the sections: the sidebar and the tab's title name the view.
    await expect(page.locator("main h1")).toHaveCount(0);

    // The day's numbers, in their places; Done this week reads the service once it answers.
    const numbers = page.getByRole("list", { name: "Your day" });
    const late = numbers.getByRole("link", { name: /^Late: / });
    const done = numbers.getByRole("link", { name: /^Done this week: / });
    await expect(numbers.getByRole("link")).toHaveCount(4);
    await expect(done).toHaveAttribute("aria-label", /^Done this week: \d/, { timeout: SLOW_MS });
    expect(await countIn(late)).toBeGreaterThanOrEqual(1);
    const places = () =>
      numbers
        .getByRole("link")
        .evaluateAll((links) => links.map((l) => Math.round(l.getBoundingClientRect().left)));
    // A task is finished while the page is open: the count follows, and nothing moves.
    await onOneDay(async (today, attempt) => {
      await expect(dateOf(page)).toHaveText(today.full);
      await expect(done).toHaveAttribute("aria-label", /^Done this week: \d/, { timeout: SLOW_MS });
      const before = await countIn(done);
      const where = await places();
      await finish(
        world,
        await addTask(world, { title: `Return the books (${tag} ${String(attempt)})` }),
      );
      await expect(done).toHaveAttribute(
        "aria-label",
        new RegExp(`^Done this week: ${String(before + 1)}, \\d+ today$`),
        { timeout: SLOW_MS },
      );
      expect(await places()).toEqual(where);
    });
    // Each task in the first section that selects it, and in no other.
    await expect(section(page, "Focus").locator(`li[data-task="${tasks.star}"]`)).toHaveCount(1);
    await expect(section(page, "This week").locator(`li[data-task="${tasks.lease}"]`)).toHaveCount(
      1,
    );
    await expect(
      section(page, "This week").locator(`li[data-task="${tasks.dentist}"]`),
    ).toHaveCount(1);
    await expect(row(page, tasks.review.ref)).toHaveCount(0);
    const keys = await page
      .locator("main li[data-key]")
      .evaluateAll((items) => items.map((item) => item.getAttribute("data-key")));
    expect(new Set(keys).size).toBe(keys.length);
    // The expanded task stays in its section while an update would move it, `?task=` kept.
    const dentist = row(page, tasks.dentist);
    await dentist.locator('[data-part="title"]').click();
    await expect(page).toHaveURL(new RegExp(`/today\\?task=${tasks.dentist}$`));
    const later = day(20);
    await world.op(world.mira.id, "task.update", {
      task: tasks.dentist,
      set: { due: later.iso },
      base: await asOf(world, tasks.dentist),
    });
    // The update reached the page: the window shows the new date and stays open.
    const card = taskWindow(page, tasks.dentist);
    await expect(card).toContainText(later.short, { timeout: SLOW_MS });
    await expect(page).toHaveURL(new RegExp(`/today\\?task=${tasks.dentist}$`));
    // Closed, and once focus leaves its row, the task is where Today puts it now: not This week.
    await card.locator('[data-part="window-close"]').click();
    await expect(page).toHaveURL(/\/today$/);
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await expect(
      section(page, "This week").locator(`li[data-task="${tasks.dentist}"]`),
    ).toHaveCount(0, { timeout: SLOW_MS });

    // Changes: an agent logs on the review task, which no section above shows.
    await world.agentLog(world.mira.id, tasks.review.id, `Checked the docs build (${tag}).`);
    await expect(
      section(page, "Changes").locator(`li[data-task="${tasks.review.ref}"]`),
    ).toBeVisible({ timeout: SLOW_MS });

    await picture(page, "today-flow.png", { fullPage: true });
    expect(await violations(page)).toEqual([]);

    // A number leads to what it counts: Late to the search for what is overdue, the tasks and the
    // routines.
    const todayView = `${world.origin}/s/${world.mira.id}/today`;
    await onOneDay(async (today, attempt) => {
      if (attempt > 1) await page.goto(todayView);
      await expect(dateOf(page)).toHaveText(today.full);
      const overdue = await countIn(late);
      await late.click();
      await expect(page).toHaveURL(/\/search$/);
      await expect(page.getByRole("textbox", { name: "Search" })).toHaveValue("is:overdue");
      await expect(
        page.locator('main li[data-key], main [data-part="found-routines"] [data-part="routine"]'),
      ).toHaveCount(overdue, { timeout: SLOW_MS });
      await page.goBack();
    });
    // Due today to what is open and due today: a task finished today is not counted, nor listed.
    const due = numbers.getByRole("link", { name: /^Due today: / });
    await onOneDay(async (today, attempt) => {
      if (attempt > 1) await page.goto(todayView);
      await expect(dateOf(page)).toHaveText(today.full);
      await expect(done).toHaveAttribute("aria-label", /^Done this week: \d/, { timeout: SLOW_MS });
      const before = await countIn(done);
      const dueToday = await countIn(due);
      const deposit = await addTask(world, {
        title: `Pay the deposit (${tag} ${String(attempt)})`,
        under: "home",
        due: today.iso,
      });
      await finish(world, deposit);
      // The page has heard of both once Done this week counts the deposit: the page may hear of
      // the add before the finish, and Due today then says one more for a moment.
      await expect(done).toHaveAttribute(
        "aria-label",
        new RegExp(`^Done this week: ${String(before + 1)}, \\d+ today$`),
        { timeout: SLOW_MS },
      );
      await expect(due).toHaveAttribute("aria-label", `Due today: ${String(dueToday)}`);
      await due.click();
      await expect(page).toHaveURL(/\/search$/);
      await expect(page.getByRole("textbox", { name: "Search" })).toHaveValue(/^due:today /);
      await expect(page.locator("main li[data-key]")).toHaveCount(dueToday, { timeout: SLOW_MS });
      await expect(row(page, deposit)).toHaveCount(0);
      await page.goBack();
    });
    await numbers.getByRole("link", { name: /^Waiting on others: / }).click();
    await expect(page).toHaveURL(/\/waiting$/);
  });

  test("screenshots in Sumi and Washi at 1,440 and 390 px, axe clean, no horizontal scroll", async ({
    browser,
    world,
  }) => {
    const tag = `${test.info().project.name}-screens`;
    const tasks = await seed(world, tag);
    await eachTheme(world, async (theme) => {
      // axe runs its own script in the page: a context of its own without the page's CSP.
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await openToday(page, world);
        await expect(row(page, tasks.star)).toBeVisible({ timeout: SLOW_MS });
        await picture(page, `today-${theme}-1440.png`, { fullPage: true });
        expect(await axeFound(page, ["main"]), `axe in ${theme}`).toEqual([]);
        // A Focus task in its window over Today.
        await row(page, tasks.star).locator('[data-part="title"]').click();
        const opened = taskWindow(page, tasks.star);
        await expect(opened.getByRole("group", { name: "Facts" })).toBeVisible({
          timeout: SLOW_MS,
        });
        await picture(page, `today-${theme}-1440-window.png`);
        expect(await axeFound(page, ['[data-part="window-dialog"]']), `axe in ${theme}`).toEqual(
          [],
        );
        await page.keyboard.press("Escape");
        await expect(opened).toBeHidden();

        await page.setViewportSize({ width: 390, height: 900 });
        await page.evaluate(() => {
          window.scrollTo(0, 0);
        });
        const scroll = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
        await picture(page, `today-${theme}-390.png`, { fullPage: true });
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("[A7.3.12.e2e.priority-circle] A task's priority is its check circle's colour, weight, tip and name", () => {
  test("the ring is heavier the higher the priority, also in forced colours, and its tip names it on hover and on keyboard focus", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/today`);
    await showsSpace(page, world.mira.name);
    const circle = (level?: number) =>
      page
        .locator(
          level === undefined
            ? 'main [data-part="check"]:not([data-priority]):not(:checked)'
            : `main [data-part="check"][data-priority="${String(level)}"]`,
        )
        .first();
    await expect(circle(1)).toBeVisible({ timeout: SLOW_MS });
    const weight = (level?: number) =>
      circle(level).evaluate((box) =>
        Number.parseFloat(getComputedStyle(box, "::before").borderTopWidth),
      );
    for (const forcedColors of ["none", "active"] as const) {
      await page.emulateMedia({ forcedColors });
      expect(await weight(1), `P1 against none, forced colours ${forcedColors}`).toBeGreaterThan(
        (await weight()) + 1.5,
      );
    }
    await page.emulateMedia({ forcedColors: "none" });

    const tip = page.getByRole("tooltip", { includeHidden: true });
    await circle(1).hover();
    await expect(tip).toHaveText("Priority 1");
    await page.mouse.move(700, 5);
    await expect(tip).toHaveCount(0);
    await circle(1).focus();
    await expect(tip).toHaveText("Priority 1");
    await expect(circle(1)).toHaveAccessibleName(/, priority 1$/u);
  });
});

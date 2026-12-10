// The lists, the area view, Completed and the side menu end to end, in Chromium and Firefox against
// the real service process with fixture data.
//
// Verify line: each list shows its count by its one rule (also a property test,
// `A5.3.5.web.counts-add-up`): New and the status lists share out the open tasks, the Inbox is New
// and Review, All every open task and no completed or removed one. No view has a heading element
// that names it, and a task that starts to match Completed appears there. Also: the side menu's
// groups and More, every view in its fixed place when it is empty, Blocked by person, the moves of
// New and Review rows in the Inbox, the area view by project, and screenshots with axe in Sumi and
// Washi at 1,440 and 390 px. The world's other tests add tasks of their own, so the assertions name
// this test's tasks, never a whole list.
import { expect, type Page } from "@playwright/test";
import { DISPLACED_MS } from "../../packages/web/src/list/press.ts";
import { test } from "./fixture.ts";
import {
  axeFound,
  eachTheme,
  linkTab,
  picture,
  showsSpace,
  signIn,
  violations,
  watchViolations,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

/** The side menu with More closed: the lists used all day, then the pages that are not lists. */
const CLOSED = ["Today", "Inbox", "Open", "Routines", "Agents", "Activity", "Library"];

/** Every view in the side menu with More open, in its fixed order. */
const VIEWS = [
  "Today",
  "Inbox",
  "Open",
  "All",
  "New",
  "Review",
  "Blocked",
  "Backlog",
  "Completed",
  "Trash",
  "Routines",
  "Agents",
  "Activity",
  "Library",
];

interface Added {
  readonly tasks: readonly { readonly id: string; readonly ref: string }[];
}

const asOf = async (world: World, ref: string, space = world.mira.id): Promise<string> =>
  ((await world.op(space, "task.get", { task: ref })) as { as_of: string }).as_of;

async function add(world: World, drafts: readonly Record<string, unknown>[]): Promise<string[]> {
  const added = (await world.op(world.mira.id, "task.add", { tasks: drafts })) as Added;
  return added.tasks.map((t) => t.ref);
}

const row = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Views and projects" });
const more = (page: Page) => sidebar(page).locator('[data-part="more"]');

/** The names of the views the side menu shows, in its order. */
const shownViews = (page: Page) =>
  sidebar(page)
    .locator("a[data-view]")
    .evaluateAll((items) => items.map((item) => item.querySelector("span")?.textContent ?? ""));

async function open(page: Page, world: World, path: string, space = world.mira): Promise<void> {
  await signIn(page, world, `/s/${space.id}/${path}`);
  await showsSpace(page, space.name);
}

/** No heading in the view names it: the sidebar's item and the tab's title do. */
async function noViewHeading(page: Page, name: string): Promise<void> {
  await expect(page.locator("main h1")).toHaveCount(0);
  const headings = await page.locator("main h1, main h2, main h3, main h4").allTextContents();
  expect(headings.map((text) => text.trim())).not.toContain(name);
}

test.describe("[A7.3.12.m5-05.e2e.views] the lists, the area view, Completed and the side menu", () => {
  test("every view in its place, each list by its rule, grouping, the moves, and Completed live", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const person = `Tom Haas (${tag})`;
    const [photos, invoice, other, capture, docs, lease, report, done, removed] = await add(world, [
      {
        title: `New product photos (${tag})`,
        under: "home",
        status: "blocked",
        blocked_on: person,
      },
      {
        title: `Invoice for the van (${tag})`,
        under: "lumen",
        status: "blocked",
        blocked_on: person,
      },
      { title: `Signed contract (${tag})`, status: "blocked", blocked_on: `Ana Reyes (${tag})` },
      { title: `Call the plumber (${tag})`, inbox: true },
      {
        title: `Docs migration (${tag})`,
        under: "lumen/lumen-portal",
        status: "review",
      },
      { title: `Sign the lease (${tag})`, under: "home", priority: 2 },
      { title: `Send the monthly report (${tag})`, under: "lumen" },
      { title: `Book the venue (${tag})`, under: "home" },
      { title: `Old idea (${tag})`, inbox: true },
    ]);
    if (
      photos === undefined ||
      invoice === undefined ||
      other === undefined ||
      capture === undefined ||
      docs === undefined ||
      lease === undefined ||
      report === undefined ||
      done === undefined ||
      removed === undefined
    ) {
      throw new Error("the tasks were not added");
    }
    await world.op(world.mira.id, "task.finish", { task: done, base: await asOf(world, done) });
    await world.op(world.mira.id, "task.delete", {
      tasks: [removed],
      base: await asOf(world, removed),
    });
    await watchViolations(page);

    // The side menu of a space whose Blocked, Review and Backlog are empty: Today, Inbox and Open,
    // More closed, then the pages that are not lists. Opened, More shows the other lists in place,
    // an empty one without a count and named so.
    await open(page, world, "today", world.studio);
    expect(await shownViews(page)).toEqual(CLOSED);
    await expect(more(page)).toHaveAttribute("aria-expanded", "false");
    await more(page).click();
    await expect(more(page)).toHaveAttribute("aria-expanded", "true");
    expect(await shownViews(page)).toEqual(VIEWS);
    const backlog = sidebar(page).locator('a[data-view="backlog"]');
    await expect(backlog).toHaveAttribute("aria-label", "Backlog, no tasks");
    await expect(backlog).toHaveAttribute("data-empty", "true");
    await expect(backlog).toHaveText("Backlog");
    // An empty view opens on its empty line, with no heading.
    await backlog.click();
    await expect(page.locator("main")).toContainText("Backlog is empty.", { timeout: SLOW_MS });
    await noViewHeading(page, "Backlog");

    // Blocked: grouped by the person, who names the group; the row repeats no chip.
    await open(page, world, "blocked");
    const tom = page.getByRole("group", { name: person, exact: true });
    await expect(tom.locator(`li[data-task="${photos}"]`)).toBeVisible({ timeout: SLOW_MS });
    await expect(tom.locator(`li[data-task="${invoice}"]`)).toBeVisible();
    await expect(tom.locator(`li[data-task="${other}"]`)).toHaveCount(0);
    await expect(
      page
        .getByRole("group", { name: `Ana Reyes (${tag})`, exact: true })
        .locator(`li[data-task="${other}"]`),
    ).toBeVisible();
    await noViewHeading(page, "Blocked");

    // Each list shows its count, by its rule: New and the status lists share out the open tasks, the
    // Inbox is New and Review, All every open task and no completed or removed one.
    const listed = new Map<string, readonly string[]>();
    for (const [view, name] of [
      ["inbox", "Inbox"],
      ["open", "Open"],
      ["all", "All"],
      ["new", "New"],
      ["review", "Review"],
      ["blocked", "Blocked"],
      ["backlog", "Backlog"],
    ] as const) {
      await sidebar(page).locator(`a[data-view="${view}"]`).click();
      await expect(page).toHaveURL(new RegExp(`/${view}$`));
      const link = sidebar(page).locator(`a[data-view="${view}"]`);
      const label = (await link.getAttribute("aria-label")) ?? "";
      const count = /, no tasks$/.test(label) ? 0 : Number(/, (\d+) tasks?$/.exec(label)?.[1]);
      const keys = page.locator("main li[data-task]");
      await expect(keys).toHaveCount(count, { timeout: SLOW_MS });
      listed.set(
        view,
        await keys.evaluateAll((items) =>
          items.map((item) => item.getAttribute("data-task") ?? ""),
        ),
      );
      await noViewHeading(page, name);
    }
    const refs = (view: string) => [...(listed.get(view) ?? [])].sort();
    const kinds = ["new", "open", "review", "blocked", "backlog"].flatMap(refs);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(kinds.sort()).toEqual(refs("all"));
    expect(refs("inbox")).toEqual([...refs("new"), ...refs("review")].sort());
    expect(refs("new")).toContain(capture);
    expect(refs("review")).toContain(docs);
    expect(refs("blocked")).toEqual(expect.arrayContaining([photos, invoice, other]));
    expect(refs("all")).toEqual(expect.arrayContaining([capture, docs, photos, lease]));
    expect(refs("all")).not.toContain(done);
    expect(refs("all")).not.toContain(removed);

    // The Inbox: what is new under New, what waits in Review under Review. "Move to Open" moves a
    // new task out, with an undo toast, since the page has no way back into the Inbox; the row
    // stays under focus until focus leaves it.
    await sidebar(page).locator('a[data-view="inbox"]').click();
    const captured = row(page, capture);
    await expect(
      page.getByRole("group", { name: "New", exact: true }).locator(`li[data-task="${capture}"]`),
    ).toBeVisible({ timeout: SLOW_MS });
    await expect(
      page.getByRole("group", { name: "Review", exact: true }).locator(`li[data-task="${docs}"]`),
    ).toBeVisible();
    await captured.locator('[data-part="move"]').click();
    await expect(page.getByRole("status").filter({ hasText: "Moved to Open" })).toBeVisible({
      timeout: SLOW_MS,
    });
    await expect(captured.locator('[data-part="title"]')).toBeFocused();
    await expect(captured.locator('[data-part="move"]')).toHaveCount(0, { timeout: SLOW_MS });
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await expect(captured).toHaveCount(0, { timeout: SLOW_MS });
    // A task in Review: "Back to Open", in the Inbox as in Review.
    await row(page, docs).locator('[data-part="move"]').click();
    await expect(row(page, docs).locator('[data-part="move"]')).toHaveCount(0, {
      timeout: SLOW_MS,
    });
    await sidebar(page).locator('a[data-view="open"]').click();
    await expect(row(page, capture)).toBeVisible({ timeout: SLOW_MS });
    await expect(row(page, docs)).toBeVisible();

    // The area view: by project under project labels, no heading that names the area.
    await sidebar(page)
      .getByRole("link", { name: /^Lumen, / })
      .click();
    await expect(
      page
        .getByRole("group", { name: "Lumen portal", exact: true })
        .locator(`li[data-task="${docs}"]`),
    ).toBeVisible({ timeout: SLOW_MS });
    await noViewHeading(page, "Lumen");

    // Completed: a task completed while the view is open appears in "Checked off".
    await sidebar(page).locator('a[data-view="completed"]').click();
    await expect(page).toHaveURL(/\/completed$/);
    await noViewHeading(page, "Completed");
    await expect(row(page, lease)).toHaveCount(0);
    await world.op(world.mira.id, "task.finish", { task: lease, base: await asOf(world, lease) });
    const checked = page.getByRole("group", { name: "Checked off", exact: true });
    await expect(checked.locator(`li[data-task="${lease}"]`)).toBeVisible({ timeout: SLOW_MS });
    // Its row: checked, the completion day in the due column.
    await expect(row(page, lease).locator('[data-part="check"]')).toBeChecked();
    await expect(row(page, lease)).toContainText("Today");
    await picture(page, "views-flow.png", { fullPage: true });

    // Reopen from the finished task's window: an undo toast, and the task is open again. A person
    // sees the task arrive before they press it; sooner, the press would be aimed at the row there before.
    await page.waitForTimeout(DISPLACED_MS);
    await row(page, lease).locator('[data-part="title"]').click();
    await page.locator('[data-part="reopen"]').click();
    await expect(page.getByRole("status").filter({ hasText: "Reopened" })).toBeVisible({
      timeout: SLOW_MS,
    });
    await page.locator('[data-part="window-close"]').click();
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);
    await sidebar(page).locator('a[data-view="open"]').click();
    await expect(row(page, lease)).toBeVisible({ timeout: SLOW_MS });
    await expect(row(page, lease).locator('[data-part="check"]')).not.toBeChecked();

    // Agents: a task an agent finishes while the view is open stays there, checked, so the person
    // who comes back sees what the agent did.
    await sidebar(page).locator('a[data-view="agents"]').click();
    await expect(page).toHaveURL(/\/agents$/);
    const finished = await world.op(
      world.mira.id,
      "task.finish",
      { task: report, outcome: `Sent to the clinic (${tag}).`, base: await asOf(world, report) },
      "agent",
    );
    expect(finished).toMatchObject({ result: "completed", wrap_state: "wrapped" });
    await expect(row(page, report)).toBeVisible({ timeout: SLOW_MS });
    await expect(row(page, report).locator('[data-part="check"]')).toBeChecked();
    await picture(page, "views-agents.png", { fullPage: true });

    // Completed: the wrapped task under its month, not "Checked off". Reopened by the person, then
    // checked off again, its earlier outcome stays and its new wrap-up waits under "Checked off".
    await sidebar(page).locator('a[data-view="completed"]').click();
    await expect(row(page, report)).toBeVisible({ timeout: SLOW_MS });
    await expect(checked.locator(`li[data-task="${report}"]`)).toHaveCount(0);
    await row(page, report).locator('[data-part="title"]').click();
    // The toast and the row show the reopening before the service has saved it: the base read
    // below must be the task's after that save, or the finish built on it meets the reopening.
    await Promise.all([
      page.waitForResponse("**/api/v1/op/task.reopen"),
      page.locator('[data-part="reopen"]').click(),
    ]);
    await expect(page.getByRole("status").filter({ hasText: "Reopened" })).toBeVisible({
      timeout: SLOW_MS,
    });
    await picture(page, "views-reopened.png", { fullPage: true });
    await page.locator('[data-part="window-close"]').click();
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);
    await sidebar(page).locator('a[data-view="open"]').click();
    await expect(row(page, report)).toBeVisible({ timeout: SLOW_MS });
    await world.op(world.mira.id, "task.finish", { task: report, base: await asOf(world, report) });
    await sidebar(page).locator('a[data-view="completed"]').click();
    await expect(checked.locator(`li[data-task="${report}"]`)).toBeVisible({ timeout: SLOW_MS });
    await picture(page, "views-rechecked.png", { fullPage: true });
    expect(await violations(page)).toEqual([]);
  });
});

/** Where each entry of the sidebar is, by its text: views, areas, projects and Settings. */
async function sidebarPlaces(page: Page): Promise<Record<string, number>> {
  return sidebar(page)
    .locator("a")
    .evaluateAll((links) =>
      Object.fromEntries(
        links.map((link) => [
          // A counted view's name holds its count: its label alone keys it.
          link.querySelector("span:not([aria-hidden])")?.textContent ??
            link.getAttribute("aria-label") ??
            link.textContent,
          Math.round(link.getBoundingClientRect().top),
        ]),
      ),
    );
}

test.describe("[A7.3.12.e2e.sidebar-fixed] every entry of the side menu keeps its place", () => {
  test("an empty space shows every view, quieter, in its place; nothing moves when a task arrives or a view opens", async ({
    page,
    world,
  }) => {
    // Places are measured at rest: More's unfold would be caught on its way.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, world, "today", world.quiet);
    await more(page).click();
    expect(await shownViews(page)).toEqual(VIEWS);
    for (const view of ["inbox", "open", "all", "new", "review", "blocked", "backlog"]) {
      const link = sidebar(page).locator(`a[data-view="${view}"]`);
      await expect(link).toHaveAttribute("data-empty", "true");
      await expect(link).toHaveAttribute("aria-label", /, no tasks$/);
    }
    await expect(sidebar(page).getByRole("link", { name: "Settings" })).toBeVisible();
    // The Trash, last under More: no count and never quieter, since the live rows do not hold what
    // is in it, and the keyboard reaches it right after Completed.
    const trash = sidebar(page).locator('a[data-view="trash"]');
    await expect(trash).toHaveText("Trash");
    await expect(trash).not.toHaveAttribute("data-empty", /.*/u);
    await sidebar(page).locator('a[data-view="completed"]').focus();
    await page.keyboard.press(linkTab(page));
    await expect(trash).toBeFocused();
    await picture(page, "sidebar-empty-space.png");
    const empty = await sidebarPlaces(page);
    // Opened, it says it is empty, and no entry moves.
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/trash$/u);
    await expect(page.locator("main")).toContainText("The Trash is empty.", { timeout: SLOW_MS });
    await expect(trash).toHaveAttribute("aria-current", "page");
    expect(await sidebarPlaces(page)).toEqual(empty);

    // A task arrives in the Inbox and another view opens: the entries stay where they were.
    const [first] = (
      (await world.op(world.quiet.id, "task.add", {
        tasks: [{ title: "First thought", inbox: true }],
      })) as { tasks: { ref: string }[] }
    ).tasks;
    const inbox = sidebar(page).locator('a[data-view="inbox"]');
    await expect(inbox).toHaveAttribute("aria-label", "Inbox, 1 task", { timeout: SLOW_MS });
    await sidebar(page).locator('a[data-view="backlog"]').click();
    await expect(page).toHaveURL(/\/backlog$/);
    expect(await sidebarPlaces(page)).toEqual(empty);
    // The space's views are left empty as they were found: the tests of a file share it.
    if (first !== undefined) {
      await world.op(world.quiet.id, "task.finish", {
        task: first.ref,
        base: await asOf(world, first.ref, world.quiet.id),
      });
    }
    await expect(inbox).toHaveAttribute("aria-label", "Inbox, no tasks", { timeout: SLOW_MS });
    expect(await sidebarPlaces(page)).toEqual(empty);
  });
});

test.describe("[A7.3.12.e2e.more] More opens and closes in place, is kept, and shows where a person is", () => {
  test("closed at first; a click opens and closes it, a reload keeps it; going to one of its lists opens it, a click folds it again with the way back marked", async ({
    page,
    world,
  }) => {
    await open(page, world, "today");
    const all = sidebar(page).locator('a[data-view="all"]');
    await expect(more(page)).toHaveAttribute("aria-expanded", "false");
    await expect(all).toHaveCount(0);
    // More carries no count of its own.
    await expect(more(page).locator("[data-mark]")).toHaveCount(0);

    await more(page).click();
    await expect(more(page)).toHaveAttribute("aria-expanded", "true");
    await expect(all).toBeVisible();
    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(more(page)).toHaveAttribute("aria-expanded", "true");
    await more(page).click();
    await expect(all).toHaveCount(0);
    await page.reload();
    await showsSpace(page, world.mira.name);
    await expect(more(page)).toHaveAttribute("aria-expanded", "false");

    // By its keys: g z goes to All, and More opens on it.
    await page.keyboard.press("g");
    await page.keyboard.press("z");
    await expect(page).toHaveURL(/\/all$/u);
    await expect(all).toHaveAttribute("aria-current", "page");
    await expect(more(page)).toHaveAttribute("aria-expanded", "true");
    // A click folds it again while All is on screen: More then marks the way back, and says so.
    await more(page).click();
    await expect(more(page)).toHaveAttribute("aria-expanded", "false");
    await expect(more(page)).toHaveAttribute("data-within", "true");
    await expect(more(page)).toHaveAccessibleDescription("Contains the current page, All");
    // The narrow drawer opens again as the person left it: folded, on the same list.
    await page.setViewportSize({ width: 390, height: 900 });
    const drawer = page.getByRole("dialog", { name: "Views and projects" });
    const drawerMore = drawer.locator('[data-part="more"]');
    await page.getByRole("button", { name: "Menu" }).click();
    await expect(drawerMore).toHaveAttribute("aria-expanded", "false");
    await drawerMore.click();
    await expect(drawerMore).toHaveAttribute("aria-expanded", "true");
    await drawerMore.click();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await page.getByRole("button", { name: "Menu" }).click();
    await expect(drawerMore).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 1000 });
    // A link or a reload onto one of its lists opens it.
    await page.goto(`${world.origin}/s/${world.mira.id}/new`);
    await showsSpace(page, world.mira.name);
    await expect(more(page)).toHaveAttribute("aria-expanded", "true");
    await expect(sidebar(page).locator('a[data-view="new"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(more(page)).not.toHaveAttribute("data-within", /.*/u);
  });

  test("pictures in Sumi and Washi: the menu with More closed and open, the Inbox, All, New, and the narrow drawer", async ({
    browser,
    world,
  }) => {
    const tag = `${test.info().project.name}-more`;
    await add(world, [
      { title: `Call the plumber (${tag})`, inbox: true },
      { title: `Docs migration (${tag})`, under: "lumen/lumen-portal", status: "review" },
    ]);
    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await open(page, world, "today");
        await expect(more(page)).toHaveAttribute("aria-expanded", "false");
        await picture(sidebar(page), `more-closed-${theme}.png`);
        await more(page).click();
        await expect(sidebar(page).locator('a[data-view="all"]')).toBeVisible();
        // Pictured at rest, without the pointer's hover.
        await page.mouse.move(900, 600);
        await picture(sidebar(page), `more-open-${theme}.png`);
        for (const view of ["inbox", "all", "new"]) {
          await sidebar(page).locator(`a[data-view="${view}"]`).click();
          await expect(page.locator("main li[data-task]").first()).toBeVisible({
            timeout: SLOW_MS,
          });
          await picture(page, `list-${view}-${theme}-1440.png`);
          expect(await axeFound(page, ["body"]), `axe on ${view} in ${theme}`).toEqual([]);
        }
        await page.setViewportSize({ width: 390, height: 900 });
        await page.getByRole("button", { name: "Menu" }).click();
        const drawer = page.getByRole("dialog", { name: "Views and projects" });
        await expect(drawer.locator('[data-part="more"]')).toHaveAttribute("aria-expanded", "true");
        await picture(page, `more-drawer-${theme}-390.png`);
        await page.keyboard.press("Escape");
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("[A7.3.12.m5-05.e2e.screens] the views in both themes at 1,440 and 390 px", () => {
  test("screenshots of Blocked, Completed, an area view and the sidebar with empty views, axe clean, no horizontal scroll", async ({
    browser,
    world,
  }) => {
    const tag = `${test.info().project.name}-screens`;
    const [blocked, done] = await add(world, [
      {
        title: `New product photos (${tag})`,
        under: "home",
        status: "blocked",
        blocked_on: `Tom Haas (${tag})`,
      },
      { title: `File the VAT return (${tag})`, under: "home", priority: 2 },
    ]);
    if (blocked === undefined || done === undefined) throw new Error("the tasks were not added");
    await world.op(world.mira.id, "task.finish", {
      task: done,
      outcome: `Filed on time (${tag}).`,
      base: await asOf(world, done),
    });
    const areaId = world.task.area;
    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        for (const [name, path, ref] of [
          ["blocked", "blocked", blocked],
          ["completed", "completed", done],
          ["area", `project/${areaId}`, undefined],
        ] as const) {
          await page.setViewportSize({ width: 1440, height: 1000 });
          await open(page, world, path);
          if (ref === undefined) {
            await expect(page.locator("main li[data-key]").first()).toBeVisible({
              timeout: SLOW_MS,
            });
          } else {
            await expect(row(page, ref)).toBeVisible({ timeout: SLOW_MS });
          }
          await picture(page, `views-${name}-${theme}-1440.png`, { fullPage: true });
          expect(await axeFound(page, ["body"]), `axe on ${name} in ${theme}`).toEqual([]);

          await page.setViewportSize({ width: 390, height: 900 });
          await page.evaluate(() => {
            window.scrollTo(0, 0);
          });
          const scroll = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(scroll, `horizontal scroll on ${name} at 390 px`).toBeLessThanOrEqual(0);
          await picture(page, `views-${name}-${theme}-390.png`, { fullPage: true });
        }

        // The sidebar of a space whose Open, Blocked, Review and Backlog are empty: every entry in
        // its place, the empty ones quieter; at 390 px the same entries in the drawer.
        await page.setViewportSize({ width: 1440, height: 1000 });
        await open(page, world, "today", world.studio);
        await expect(sidebar(page).locator('a[data-view="open"]')).toHaveAttribute(
          "data-empty",
          "true",
        );
        await picture(page, `views-sidebar-empty-${theme}-1440.png`);
        expect(await axeFound(page, ["body"]), `axe on the empty views in ${theme}`).toEqual([]);
        await page.setViewportSize({ width: 390, height: 900 });
        await page.getByRole("button", { name: "Menu" }).click();
        const drawer = page.getByRole("dialog", { name: "Views and projects" });
        const entries = drawer.locator("a[data-view]");
        // Blocked, a list under More, opened it above.
        await expect(entries).toHaveCount(VIEWS.length);
        expect(
          await entries.evaluateAll((items) =>
            items.map((item) => item.querySelector("span")?.textContent ?? ""),
          ),
        ).toEqual(VIEWS);
        await picture(page, `views-sidebar-empty-${theme}-390.png`);
        await page.keyboard.press("Escape");
      } finally {
        await context.close();
      }
    });
  });
});

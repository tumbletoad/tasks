// The task list at the design scale and its rows, in Chromium
// and Firefox against the real service process, with the built page and 5,000 open fixture tasks
// written into the space before the service opens it (bulk.ts).
//
// What the scroll test measures: in the page, once per animation frame while it scrolls the window
// from the top of the list to the bottom and back, how many items are mounted, whether any part of
// the viewport below the top bar is left uncovered by an item (a blank frame), whether the focused
// row still holds focus, and how long each frame took. What it cannot say: a CI runner or a
// development machine is not the real Ubuntu 24.04 machine the targets name, so the frame times
// are recorded, not judged; the 60 fps target is measured on a real machine.
// Programmatic scrolling also skips the compositor's own smooth scrolling, so it is a stricter test
// of coverage than a wheel, and no test of smoothness.
import { expect, type Page } from "@playwright/test";
import { levelTip } from "./bulk.ts";
import { day } from "./days.ts";
import { FAKE_INSTANCE } from "./fake-terminal.ts";
import { BULK_TASKS, test } from "./fixture.ts";
import { eachTheme, picture, showsSpace, signIn, violations, watchViolations } from "./page.ts";
import { SLOW_MS } from "./world.ts";

/**
 * At least this many rows in the scroll test's area view, whichever area it is: three of every six
 * bulk tasks are in Lumen's projects and two in Home's (bulk.ts `PLACES`).
 */
const AREA_ROWS = BULK_TASKS / 3;

interface Sweep {
  readonly frames: number;
  readonly blank: number;
  readonly worstGap: number;
  readonly maxMounted: number;
  readonly lostFocus: number;
  readonly p95: number;
  readonly worst: number;
}

/**
 * Scrolls the window by `step` px a frame until it stops, one way, and checks every frame. It fails
 * instead of waiting for the test's limit, saying which side stopped it: frames that no longer
 * come (the machine), or a list that still moves after more frames than its height takes.
 */
function sweep(page: Page, step: number): Promise<Sweep> {
  return page.evaluate(async (by) => {
    const list = document.querySelector("[data-list]");
    if (list === null) throw new Error("no list");
    const focused = document.activeElement;
    const NO_FRAME_MS = 30_000;
    const frame = () =>
      new Promise<number>((resolve, reject) => {
        const late = setTimeout(() => {
          reject(
            new Error(
              `no frame came for ${String(NO_FRAME_MS / 1000)} s, at ${String(frames)} frames`,
            ),
          );
        }, NO_FRAME_MS);
        requestAnimationFrame((at) => {
          clearTimeout(late);
          resolve(at);
        });
      });
    let frames = 0;
    let blank = 0;
    let worstGap = 0;
    let maxMounted = 0;
    let lostFocus = 0;
    const durations: number[] = [];
    // Three times the frames the page's height takes at the start: rows measured taller than their
    // estimate lengthen the page while it is swept, never this much.
    const most = 3 * Math.ceil(document.documentElement.scrollHeight / Math.abs(by)) + 100;
    let last = await frame();
    for (;;) {
      const before = window.scrollY;
      window.scrollBy(0, by);
      const now = await frame();
      durations.push(now - last);
      last = now;
      frames += 1;
      // What is drawn this frame: every mounted item's box, top to bottom.
      const items = [...list.querySelectorAll("[data-index]")];
      maxMounted = Math.max(maxMounted, items.length);
      const boxes = items
        .map((item) => item.getBoundingClientRect())
        .filter((box) => box.height > 0)
        .sort((a, b) => a.top - b.top);
      const bounds = list.getBoundingClientRect();
      const top = Math.max(64, bounds.top);
      const bottom = Math.min(window.innerHeight, bounds.bottom);
      let y = top;
      let gap = 0;
      for (const box of boxes) {
        if (box.bottom <= y) continue;
        if (box.top > y + 1) gap = Math.max(gap, box.top - y);
        y = Math.max(y, box.bottom);
        if (y >= bottom) break;
      }
      if (y < bottom - 1) gap = Math.max(gap, bottom - y);
      if (gap > 1) blank += 1;
      worstGap = Math.max(worstGap, gap);
      if (focused !== null && document.activeElement !== focused) lostFocus += 1;
      if (window.scrollY === before) break;
      if (frames > most) {
        throw new Error(
          `the list still moved after ${String(frames)} frames, at ${String(window.scrollY)} of ${String(document.documentElement.scrollHeight)} px`,
        );
      }
    }
    durations.sort((a, b) => a - b);
    return {
      frames,
      blank,
      worstGap,
      maxMounted,
      lostFocus,
      p95: durations[Math.floor(durations.length * 0.95)] ?? 0,
      worst: durations.at(-1) ?? 0,
    };
  }, step);
}

/** The window's top edge under the top bar, and the item there. */
const firstVisible = (page: Page) =>
  page.evaluate(() => {
    const items = [...document.querySelectorAll<HTMLElement>("[data-list] li[data-key]")];
    let best: { key: string; top: number } | undefined;
    for (const item of items) {
      const box = item.getBoundingClientRect();
      if (box.bottom <= 64 || box.top >= window.innerHeight) continue;
      if (best === undefined || box.top < best.top) {
        best = { key: item.dataset["key"] ?? "", top: box.top };
      }
    }
    return best;
  });

const topOf = (page: Page, key: string) =>
  page.evaluate(
    (k) =>
      document.querySelector(`[data-list] li[data-key="${k}"]`)?.getBoundingClientRect().top ??
      null,
    key,
  );

const focusedKey = (page: Page) =>
  page.evaluate(
    () => document.activeElement?.closest<HTMLElement>("li[data-key]")?.dataset["key"] ?? null,
  );

test.describe("[A7.3.12.m5-03.e2e.scroll-5000] 5,000 rows in the real store", () => {
  // Building the bulk world writes 5,000 tasks; the sweeps scroll about 260,000 px each way.
  test.setTimeout(600_000);

  test("the list stays bounded and covered top to bottom and back; focus and place are kept", async ({
    page,
    bulk,
  }) => {
    await watchViolations(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    // An area view lists every status of its area: about half of the 5,000 are in this one.
    await signIn(page, bulk, `/s/${bulk.mira.id}/project/${bulk.task.area}`);
    await showsSpace(page, bulk.mira.name);
    const list = page.locator("[data-list]");
    await expect(list).toHaveAttribute("data-virtual", "true", { timeout: SLOW_MS });
    // Rows say their place in their list and its true size, mounted or not.
    const rows = page.locator("[data-list] li[data-key]");
    const largest = await page.evaluate(() =>
      Math.max(
        ...[...document.querySelectorAll("[data-list] li[aria-setsize]")].map((li) =>
          Number(li.getAttribute("aria-setsize")),
        ),
      ),
    );
    expect(largest).toBeGreaterThan(500);
    const mountedAtStart = await rows.count();
    expect(mountedAtStart).toBeLessThan(60);

    // Focus the first row's title, then sweep down and back up.
    const first = rows.first();
    const firstKey = (await first.getAttribute("data-key")) ?? "";
    await first.locator('[data-part="title"]').focus();
    const down = await sweep(page, 500);
    const atBottom = await page.evaluate(() => window.scrollY);
    const up = await sweep(page, -500);
    test.info().annotations.push({
      type: "measure",
      description: JSON.stringify({ project: test.info().project.name, down, up, atBottom }),
    });
    for (const run of [down, up]) {
      expect(run.frames).toBeGreaterThan(100);
      // Bounded: the visible items plus 10 each way, the pinned rows and their headings.
      expect(run.maxMounted).toBeLessThan(70);
      expect(run.blank, `frames with an uncovered gap (worst ${String(run.worstGap)} px)`).toBe(0);
      expect(run.lostFocus).toBe(0);
    }
    expect(atBottom).toBeGreaterThan(AREA_ROWS * 50);
    // The focused row left the window and came back: it still holds focus, at the top again.
    expect(await focusedKey(page)).toBe(firstKey);

    // End and Home move focus across the whole list, and bring the row into view.
    await page.keyboard.press("End");
    const lastKey = await focusedKey(page);
    expect(lastKey).not.toBe(firstKey);
    await expect(page.locator(`[data-list] li[data-key="${lastKey ?? ""}"]`)).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(AREA_ROWS * 50);
    await page.keyboard.press("Home");
    expect(await focusedKey(page)).toBe(firstKey);
    await expect(first).toBeInViewport();
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    const third = await focusedKey(page);
    expect(third).not.toBe(firstKey);

    // Focus is sacred: an agent moves the focused row to the end of its group,
    // and it keeps its place on screen and its focus.
    await page.evaluate(() => {
      window.scrollTo(0, 120_000);
    });
    await expect.poll(() => firstVisible(page)).toBeDefined();
    const middle = await firstVisible(page);
    await page
      .locator(`[data-list] li[data-key="${middle?.key ?? ""}"] [data-part="title"]`)
      .focus();
    const before = (await topOf(page, middle?.key ?? "")) ?? Number.NaN;
    // The person at a terminal.
    const read = (await bulk.op(bulk.mira.id, "task.get", { task: middle?.key })) as {
      as_of: string;
    };
    await bulk.op(bulk.mira.id, "task.update", {
      task: middle?.key,
      set: { status: "backlog" },
      base: read.as_of,
    });
    await expect(
      page.locator(`[data-list] li[data-key="${middle?.key ?? ""}"] span[data-kind="backlog"]`),
    ).toBeAttached({ timeout: SLOW_MS });
    expect(await focusedKey(page)).toBe(middle?.key);
    const after = (await topOf(page, middle?.key ?? "")) ?? Number.NaN;
    expect(Math.abs(after - before)).toBeLessThan(2);

    // Rows above the viewport keep the scroll anchored: a task is added at the top (the area's
    // tasks without a project come before its projects), and the first visible row stays where
    // it was.
    await page.getByRole("textbox", { name: "Search" }).focus();
    const anchor = await firstVisible(page);
    const height = () => list.evaluate((element) => element.style.getPropertyValue("--k-h"));
    const tall = await height();
    await bulk.op(bulk.mira.id, "task.add", {
      tasks: [
        { title: `Captured while scrolled (${test.info().project.name})`, under: bulk.task.area },
      ],
    });
    await expect.poll(height, { timeout: SLOW_MS }).not.toBe(tall);
    await page.waitForTimeout(300);
    expect(
      Math.abs(((await topOf(page, anchor?.key ?? "")) ?? 0) - (anchor?.top ?? 0)),
    ).toBeLessThan(2);

    expect(await violations(page)).toEqual([]);
  });
});

test.describe("[A7.3.12.m5-03.e2e.rows] The rows as a person sees them", () => {
  test.setTimeout(600_000);

  test("columns, chips, the star, expansion and narrow widths, in Sumi and Washi", async ({
    page,
    bulk,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    // The Inbox, newest first, so every status chip is on the first screens.
    await signIn(page, bulk, `/s/${bulk.mira.id}/inbox`);
    await showsSpace(page, bulk.mira.name);
    const rows = page.locator("[data-list] li[data-key]");
    await expect(rows.first()).toBeVisible({ timeout: SLOW_MS });

    // A row the fixture launches, so a Running tile is on screen.
    const launchedKey = (await rows.nth(1).getAttribute("data-key")) ?? "";
    const launched = page.locator(`[data-list] li[data-key="${launchedKey}"]`);
    bulk.hold((await launched.getAttribute("data-task")) ?? "");
    await launched.locator('[data-part="title"]').click();
    const opened = page.locator('[data-part="window-dialog"]');
    await opened
      .locator('[data-part="window-tools"]')
      .getByRole("button", { name: `Open in ${FAKE_INSTANCE.label}` })
      .click();
    const tile = launched.locator('[data-part="tile"]');
    await expect(tile).toHaveAttribute("data-state", "running", { timeout: SLOW_MS });
    await page.keyboard.press("Escape");
    await expect(opened).toBeHidden();

    // The star shows at once and holds after a reload: the feed confirmed it.
    const row = rows.nth(2);
    const key = (await row.getAttribute("data-key")) ?? "";
    const star = row.locator('[data-part="star"]');
    const was = await star.getAttribute("aria-pressed");
    await star.click();
    const now = was === "true" ? "false" : "true";
    await expect(star).toHaveAttribute("aria-pressed", now);
    // A control is its own target: no window opened.
    await expect(opened).toHaveCount(0);
    await page.reload();
    await expect(
      page.locator(`[data-list] li[data-key="${key}"] [data-part="star"]`),
    ).toHaveAttribute("aria-pressed", now, { timeout: SLOW_MS });
    // A click on the summary opens the task like the title.
    const summary = page.locator("[data-list] li[data-key] [data-part='summary']").first();
    await summary.click();
    await expect(opened).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(opened).toHaveCount(0);

    // Every chip the fixture has, and the columns, are on the first screens.
    for (const kind of ["blocked", "review", "backlog"]) {
      await expect(page.locator(`[data-list] span[data-kind="${kind}"]`).first()).toBeAttached();
    }

    await eachTheme(bulk, async (theme) => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.reload();
        await expect(rows.first()).toBeVisible({ timeout: SLOW_MS });
        // After a reload the page knows a task's launches once it reads them: opening it does.
        await launched.locator('[data-part="title"]').click();
        await expect(opened).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(opened).toHaveCount(0);
        await expect(tile).toHaveAttribute("data-state", "running", { timeout: SLOW_MS });
        const scroll = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, `horizontal scroll at ${String(width)} px`).toBeLessThanOrEqual(0);
        // Due, star and launch never drop; sources, folder, age and priority do when narrow.
        await expect(rows.first().locator('[data-part="star"]')).toBeVisible();
        await expect(rows.first().locator('[data-part="tile"]')).toBeVisible();
        await picture(page, `rows-${theme}-${String(width)}.png`);
        // Further down: the long titles, the blocked chips with their people, the late dues.
        await page.evaluate(() => {
          window.scrollBy(0, 2_400);
        });
        await page.waitForTimeout(200);
        await picture(page, `rows-${theme}-${String(width)}-down.png`);
        if (width === 390) {
          // A long unbroken area or project name is cut, and never widens the page. The fixture's
          // names are short and no operation renames an area yet, so the names are lengthened in
          // place; the reload that follows restores them. The Inbox is one flat list, so this
          // looks at Open, which has area headings, and goes back.
          const inbox = page.url();
          await page.goto(inbox.replace(/\/inbox(\?.*)?$/, "/open"));
          await expect(page.locator("[data-list] h2").first()).toBeAttached({ timeout: SLOW_MS });
          const widened = await page.evaluate(() => {
            const names = document.querySelectorAll(
              "[data-list] h2 > span[dir], [data-list] h3 > span[dir]",
            );
            for (const name of names) name.textContent = "W".repeat(160);
            return {
              names: names.length,
              scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
          });
          expect(widened.names).toBeGreaterThan(0);
          expect(widened.scroll, "horizontal scroll with long headings").toBeLessThanOrEqual(0);
          await page.goto(inbox);
        }
      }
    });
  });
});

test.describe("[A5.3.6.e2e.row-due-effort] A row's due date fits its column at every width, and its effort shows quietly", () => {
  test("every form of a due date fits, and an effort is a quiet mark, at 1,440, 1,280 and 390 px in both themes", async ({
    page,
    world,
  }) => {
    await watchViolations(page);
    // The widest forms: Tomorrow, a weekday and a two-digit day, a later day, the next year's day,
    // a month and year, and late in days, weeks and years.
    const dues: [string, number, string | undefined][] = [
      ["tomorrow", 1, "S"],
      ["this week", 5, "M"],
      ["later", 23, "L"],
      ["next year", 75, undefined],
      ["months off", 340, "L"],
      ["years off", 1_200, undefined],
      ["late a day", -1, "M"],
      ["late days", -99, undefined],
      ["late weeks", -650, "S"],
      ["late years", -800, undefined],
    ];
    const refs = await world.op(world.mira.id, "task.add", {
      tasks: dues.map(([label, days, effort]) => ({
        title: `Fit the due column, ${label}`,
        under: "home",
        due: day(days).iso,
        ...(effort === undefined ? {} : { effort }),
      })),
    });
    const shown = (refs as { tasks: { ref: string }[] }).tasks.map((task) => task.ref);
    const rowOf = (ref: string) => page.locator(`[data-list] li[data-task="${ref}"]`);
    await signIn(page, world, `/s/${world.mira.id}/open`);
    await showsSpace(page, world.mira.name);

    await eachTheme(world, async (theme) => {
      for (const width of [1440, 1280, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.reload();
        await expect(rowOf(shown[0] ?? "")).toBeAttached({ timeout: SLOW_MS });
        for (const [i, ref] of shown.entries()) {
          const row = rowOf(ref);
          await row.scrollIntoViewIfNeeded({ timeout: SLOW_MS });
          const due = row.locator('[data-part="row-due"]');
          await expect(due).not.toBeEmpty();
          // Measured, not guessed: the text and its icon take no more room than the column gives.
          // Fractional widths, because scrollWidth rounds a cut under half a pixel away on one OS
          // and shows it on another.
          const cut = await due.evaluate((el) => {
            const content = document.createRange();
            content.selectNodeContents(el);
            return content.getBoundingClientRect().width - el.getBoundingClientRect().width;
          });
          expect(
            cut,
            `${dues[i]?.[0] ?? ""} at ${String(width)} px: ${await due.innerText()}`,
          ).toBeLessThanOrEqual(0);
          const effort = row.locator('[data-part="row-effort"]');
          const key = dues[i]?.[2];
          if (width === 390) await expect(effort).toBeHidden();
          else if (key === undefined) await expect(effort).toBeEmpty();
          else {
            await expect(effort).toHaveText(key);
            await expect(effort).toHaveAttribute("data-tip", `Effort ${levelTip(key)}`);
          }
        }
        const scroll = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, `horizontal scroll at ${String(width)} px`).toBeLessThanOrEqual(0);
        await rowOf(shown[0] ?? "").scrollIntoViewIfNeeded();
        await picture(page, `row-due-effort-${theme}-${String(width)}.png`);
      }
    });
    expect(await violations(page)).toEqual([]);
  });
});

test.describe("[A5.3.6.e2e.row-title-room] At a narrow width a title takes the room an empty due date leaves", () => {
  test("at 390 px a long title without a due date runs up to the star, and one with a due date stops at the date", async ({
    page,
    world,
  }) => {
    const title = "Measure the room a long title gets beside the star on a narrow screen";
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [
        { title, under: "home" },
        { title, under: "home", due: day(3).iso },
      ],
    })) as { tasks: { ref: string }[] };
    const [bare, dated] = added.tasks.map((task) => task.ref);
    await signIn(page, world, `/s/${world.mira.id}/open`);
    await showsSpace(page, world.mira.name);
    await page.setViewportSize({ width: 390, height: 844 });
    /** How far the cut title ends before the star, and before the row's due date. */
    const room = (ref: string | undefined) =>
      page.locator(`[data-list] li[data-task="${ref ?? ""}"]`).evaluate((row) => {
        const end = (part: string) =>
          row.querySelector(`[data-part="${part}"]`)?.getBoundingClientRect() ?? new DOMRect();
        const title = row.querySelector<HTMLElement>('[data-part="title"]');
        return {
          cut: title !== null && title.scrollWidth > title.clientWidth,
          toStar: end("star").left - end("title").right,
          toDue: end("row-due").left - end("title").right,
        };
      });
    await expect(page.locator(`[data-list] li[data-task="${bare ?? ""}"]`)).toBeVisible({
      timeout: SLOW_MS,
    });
    const without = await room(bare);
    expect(without.cut).toBe(true);
    expect(without.toStar).toBeGreaterThanOrEqual(0);
    expect(without.toStar).toBeLessThanOrEqual(12);
    const withDue = await room(dated);
    expect(withDue.cut).toBe(true);
    expect(withDue.toDue).toBeGreaterThanOrEqual(0);
    expect(withDue.toDue).toBeLessThanOrEqual(12);
  });
});

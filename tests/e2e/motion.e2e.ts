// The daily motion never makes a person wait: what they do while something moves takes effect, a
// thing on its way out is gone for the keyboard, the pointer and a screen reader, and with reduced
// motion every change shows at once. The tests stretch the tempo to a minute through the CSSOM, so
// each acts in the middle of a motion whatever the machine's speed. Made-up text only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { showsSpace, signIn, taskWindow } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const rowOf = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);

async function add(world: World, titles: readonly string[]): Promise<string[]> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: titles.map((title) => ({ title, under: "home" })),
  })) as { tasks: { ref: string }[] };
  return added.tasks.map((task) => task.ref);
}

/** A project of its own with these tasks, in this order: its address and the tasks' refs. */
async function project(
  world: World,
  name: string,
  titles: readonly string[],
): Promise<{ address: string; refs: string[] }> {
  await world.op(world.mira.id, "group.manage", { action: "create", path: name });
  const refs: string[] = [];
  for (let at = 0; at < titles.length; at += 20) {
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: titles.slice(at, at + 20).map((title) => ({ title, under: name })),
    })) as { tasks: { ref: string }[] };
    refs.push(...added.tasks.map((task) => task.ref));
  }
  const { projects } = (await world.op(world.mira.id, "group.manage", { action: "list" })) as {
    projects: { id: string; path: string }[];
  };
  const id = projects.find((p) => p.path === name)?.id;
  if (id === undefined) throw new Error(`no project ${name}`);
  return { address: `/s/${world.mira.id}/project/${id}`, refs };
}

/** The Home project's list, from the side menu. */
async function home(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: /^Home, / })
    .click();
  await expect(page).toHaveURL(/\/project\/[a-z0-9_]+$/u);
}

/** Every movement from now on takes a minute: whatever the test does next happens during one. */
async function slow(page: Page): Promise<void> {
  await page.evaluate(() => {
    const root = document.documentElement.style;
    root.setProperty("--k-quick", "60000ms");
    root.setProperty("--k-quick-move", "60000ms");
  });
}

/** Ends every movement that is playing: the next step starts from a page at rest. */
async function endMotion(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      if (Number.isFinite(Number(a.effect?.getComputedTiming().endTime))) a.finish();
    }
  });
}

/** The page's own movements that are playing now (motion.ts), apart from CSS transitions. */
const moving = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      document
        .getAnimations()
        .filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)).length,
  );

/** Where a row stands once the move it may be playing has ended, and where the page is scrolled. */
const placeOf = (row: Locator): Promise<{ top: number; scrollY: number }> =>
  row.evaluate((element) => {
    const y = Number.parseFloat(getComputedStyle(element).translate.split(" ")[1] ?? "0");
    const top = element.getBoundingClientRect().top - (Number.isFinite(y) ? y : 0);
    return { top: Math.round(top), scrollY: Math.round(window.scrollY) };
  });

const playing = (row: Locator): Promise<boolean> =>
  row.evaluate((element) => element.getAnimations().some((a) => a.playState === "running"));

const lifecycleOf = async (world: World, ref: string): Promise<string> =>
  ((await world.op(world.mira.id, "task.get", { task: ref })) as { task: { lifecycle: string } })
    .task.lifecycle;

test.describe("[A5.e2e.motion.during] What a person does while a row moves takes effect", () => {
  test("a second check-off made while the first row folds away is made, and the row on its way out is gone for the keyboard, the pointer and a screen reader", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [first, second, third] = await add(world, [
      `Sweep the steps (${tag})`,
      `Wind the hall clock (${tag})`,
      `Fold the deck chairs (${tag})`,
    ]);
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("the tasks were not added");
    }
    await home(page, world);
    await expect(rowOf(page, second)).toBeVisible({ timeout: SLOW_MS });
    await slow(page);

    await rowOf(page, first).locator('[data-part="check"]').click();
    // The hold ends and the row leaves: only its picture stays, folding away.
    const picture = page.locator("[data-picture]");
    await expect(rowOf(page, first)).toHaveCount(0);
    await expect(picture).toHaveCount(1);
    expect(await moving(page)).toBeGreaterThan(0);
    // Gone for a screen reader: no checked box is left to hear, the picture's included.
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
    // For the keyboard, and for the pointer: a press where it stands reaches what is beneath.
    expect(
      await picture.evaluate((element) => {
        const at = element.getBoundingClientRect();
        const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
        return { inert: (element as HTMLElement).inert, through: !element.contains(hit) };
      }),
    ).toEqual({ inert: true, through: true });

    // The second, on the row that is still moving into the gap: where the person sees it.
    await rowOf(page, second).locator('[data-part="check"]').click({ force: true });
    await expect(rowOf(page, second)).toHaveCount(0);
    await expect.poll(() => lifecycleOf(world, first)).toBe("completed");
    await expect.poll(() => lifecycleOf(world, second)).toBe("completed");

    // Once the motion ends nothing of the departures is left, and the focus is on the row after.
    await endMotion(page);
    await expect(picture).toHaveCount(0);
    await expect(rowOf(page, third).locator('[data-part="title"]')).toBeFocused();
  });
});

test.describe("[A5.e2e.motion.anchor] On a long list, an update that lands while rows move leaves the page where it was", () => {
  test("a focused row still moving into its place keeps that place when another change lands, and the page does not scroll", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const { address } = await project(
      world,
      `Barn ${tag}`,
      Array.from({ length: 240 }, (_, i) => `Fixture task ${String(i)} (${tag})`),
    );
    await signIn(page, world, address);
    await expect(page.locator("[data-list]")).toHaveAttribute("data-virtual", "true", {
      timeout: SLOW_MS,
    });
    // Down the list, where the page can scroll either way.
    await page.evaluate(() => {
      window.scrollTo(0, 2000);
    });
    const onScreen = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("main li[data-task]")]
          .filter((row) => {
            const top = row.getBoundingClientRect().top;
            return top > 200 && top < window.innerHeight - 200;
          })
          .map((row) => row.dataset["task"] ?? ""),
      );
    // The list draws the rows where the page now is.
    await expect.poll(async () => (await onScreen()).length).toBeGreaterThan(1);
    const [above, done] = await onScreen();
    if (above === undefined || done === undefined) throw new Error("no rows on screen");
    await slow(page);

    // The first change: a check-off. The page keeps the row below in place, so the rows above
    // move down into the gap.
    await rowOf(page, done).locator('[data-part="check"]').click();
    await expect(rowOf(page, done)).toHaveCount(0);
    const moving = rowOf(page, above);
    expect(await playing(moving)).toBe(true);
    await moving.locator('[data-part="title"]').focus();
    const before = await placeOf(moving);

    // The second, while that row still moves: a rename from another device.
    const renamed = `Fixture task renamed (${tag})`;
    const { as_of: base } = (await world.op(world.mira.id, "task.get", { task: above })) as {
      as_of: string;
    };
    await world.op(world.mira.id, "task.update", { task: above, set: { title: renamed }, base });
    await expect(moving.locator('[data-part="title"]')).toContainText(renamed);
    expect(await placeOf(moving)).toEqual(before);
    await expect(moving.locator('[data-part="title"]')).toBeFocused();
  });
});

test.describe("[A5.e2e.motion.empty] A row that comes back into an empty list arrives", () => {
  test("a project's only task, checked off and undone, moves back into its place", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const {
      address,
      refs: [ref],
    } = await project(world, `Shed ${tag}`, [`Sweep the shed (${tag})`]);
    if (ref === undefined) throw new Error("the task was not added");
    await signIn(page, world, address);
    await expect(rowOf(page, ref)).toBeVisible({ timeout: SLOW_MS });
    await slow(page);

    await rowOf(page, ref).locator('[data-part="check"]').click();
    await expect(rowOf(page, ref)).toHaveCount(0);
    await endMotion(page);
    await expect(page.locator("[data-picture]")).toHaveCount(0);

    await page.keyboard.press("Control+z");
    await expect(rowOf(page, ref)).toBeVisible();
    expect(await playing(rowOf(page, ref))).toBe(true);
    await expect.poll(() => lifecycleOf(world, ref)).toBe("active");
  });
});

test.describe("[A5.e2e.motion.window] A window or a menu takes keys while it opens", () => {
  test("what is typed into a new task's window that is still opening lands in its title, and Escape closes a task's window and a menu while they open", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [ref] = await add(world, [`Oil the garden shears (${tag})`]);
    if (ref === undefined) throw new Error("the task was not added");
    await home(page, world);
    await expect(rowOf(page, ref)).toBeVisible({ timeout: SLOW_MS });
    await slow(page);

    await page.locator('[data-part="top-new"]').click();
    const win = page.locator('[data-part="window-dialog"][data-ref="new"]');
    const title = `Mend the trellis (${tag})`;
    await page.keyboard.type(title);
    expect(await moving(page)).toBeGreaterThan(0);
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(title);
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await endMotion(page);

    await rowOf(page, ref).locator('[data-part="title"]').click();
    await expect(taskWindow(page, ref)).toBeVisible();
    expect(await moving(page)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(taskWindow(page, ref)).toHaveCount(0);
    await endMotion(page);

    await page.getByRole("button", { name: /^Space .*Switch space$/u }).click();
    const spaces = page.getByRole("dialog", { name: "Spaces on this machine" });
    await expect(spaces).toBeVisible();
    expect(await moving(page)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(spaces).toHaveCount(0);
  });
});

test.describe("[A5.e2e.motion.reduced] With reduced motion every change shows, and nothing moves", () => {
  test("a check-off, a window that opens and closes, and the toast all show at once, with no movement and no picture of what left", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [done, opened] = await add(world, [
      `Top up the bird bath (${tag})`,
      `Sharpen the hoe (${tag})`,
    ]);
    if (done === undefined || opened === undefined) throw new Error("the tasks were not added");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await home(page, world);
    await expect(rowOf(page, done)).toBeVisible({ timeout: SLOW_MS });
    // Every movement and every picture from now on, frame by frame.
    await page.evaluate(() => {
      const seen = { moved: 0, pictures: 0 };
      (window as unknown as { seen: typeof seen }).seen = seen;
      const tick = () => {
        seen.moved += document
          .getAnimations()
          .filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)).length;
        seen.pictures += document.querySelectorAll("[data-picture]").length;
        requestAnimationFrame(tick);
      };
      tick();
    });

    await rowOf(page, done).locator('[data-part="check"]').click();
    await expect(page.getByRole("status", { name: "Notifications" })).toContainText("Checked off");
    await expect(rowOf(page, done)).toHaveCount(0);
    await rowOf(page, opened).locator('[data-part="title"]').click();
    await expect(taskWindow(page, opened)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(taskWindow(page, opened)).toHaveCount(0);
    expect(
      await page.evaluate(() => (window as unknown as { seen: { moved: number } }).seen),
    ).toEqual({ moved: 0, pictures: 0 });
  });
});

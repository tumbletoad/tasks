// The daily motion never makes a person wait: what they do while something moves takes effect, a
// thing on its way out is gone for the keyboard, the pointer and a screen reader, and with reduced
// motion every change shows at once. The tests stretch the tempo to a minute through the CSSOM, so
// each acts in the middle of a motion whatever the machine's speed. Made-up text only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import { answerOf, showsSpace, signIn, taskWindow } from "./page.ts";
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

/**
 * A project of 240 rows, scrolled to `at` (the end: as far as the page goes), and the rows fully
 * on screen there, from the top.
 */
async function longList(page: Page, world: World, name: string, at: number): Promise<string[]> {
  const tag = test.info().project.name;
  const { address } = await project(
    world,
    `${name} ${tag}`,
    Array.from({ length: 240 }, (_, i) => `Fixture task ${String(i)} (${tag})`),
  );
  await signIn(page, world, address);
  await expect(page.locator("[data-list]")).toHaveAttribute("data-virtual", "true", {
    timeout: SLOW_MS,
  });
  await page.evaluate((at) => {
    window.scrollTo(0, Math.min(at, document.documentElement.scrollHeight));
  }, at);
  const onScreen = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("main li[data-task]")]
        .filter((row) => {
          const { top, bottom } = row.getBoundingClientRect();
          return top > 120 && bottom < window.innerHeight;
        })
        .map((row) => row.dataset["task"] ?? ""),
    );
  // The list draws the rows where the page now is.
  await expect.poll(async () => (await onScreen()).length).toBeGreaterThan(6);
  return onScreen();
}

const near = (a: number, b: number) => {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
};

test.describe("[A5.e2e.motion.top] For a change the person makes, the top of what they see stays and the rows below close in", () => {
  test("on a scrolled list of 240 rows, a row checked off in the middle of the view: the first row on screen and the page stay, and the row below takes its place", async ({
    page,
    world,
  }) => {
    const shown = await longList(page, world, "Loft", 2000);
    const [first, , , done, below] = shown;
    if (first === undefined || done === undefined || below === undefined) {
      throw new Error("no rows on screen");
    }
    const was = {
      first: await placeOf(rowOf(page, first)),
      done: await placeOf(rowOf(page, done)),
    };

    const box = await rowOf(page, done).locator('[data-part="check"]').boundingBox();
    if (box === null) throw new Error("the check is not on screen");
    const pressed = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.click(pressed.x, pressed.y);
    await expect(rowOf(page, done)).toHaveCount(0);
    await endMotion(page);
    expect(await placeOf(rowOf(page, first))).toEqual(was.first);
    near((await placeOf(rowOf(page, below))).top, was.done.top);
    // A pointer that stays where it pressed is on the next row's check, and so is the focus.
    expect(
      await page.evaluate(
        ({ x, y }) =>
          document.elementFromPoint(x, y)?.closest<HTMLElement>("li[data-task]")?.dataset["task"],
        pressed,
      ),
    ).toBe(below);
    await expect(rowOf(page, below).locator('[data-part="title"]')).toBeFocused();
  });

  test("at the end of the list, where the page can only get shorter, the rows above come down into the gap and the rows below stay where they were", async ({
    page,
    world,
  }) => {
    const shown = await longList(page, world, "Cellar", Number.MAX_SAFE_INTEGER);
    const done = shown.at(-3);
    const above = shown.at(-4);
    const below = shown.at(-2);
    if (done === undefined || above === undefined || below === undefined) {
      throw new Error("no rows on screen");
    }
    const was = {
      done: await placeOf(rowOf(page, done)),
      below: await placeOf(rowOf(page, below)),
    };

    await rowOf(page, done).locator('[data-part="check"]').click();
    await expect(rowOf(page, done)).toHaveCount(0);
    await endMotion(page);
    near((await placeOf(rowOf(page, above))).top, was.done.top);
    near((await placeOf(rowOf(page, below))).top, was.below.top);
  });
});

test.describe("[A5.e2e.motion.anchor] On a long list, a change from elsewhere that lands while rows move leaves the page where it was", () => {
  test("a focused row still moving into its place keeps that place when another device's change lands, and the page does not scroll", async ({
    page,
    world,
  }) => {
    const [, done, below] = await longList(page, world, "Barn", 2000);
    if (done === undefined || below === undefined) throw new Error("no rows on screen");
    await slow(page);

    // The person's check-off: the rows below come up into the gap, the focused one among them.
    await rowOf(page, done).locator('[data-part="check"]').click();
    await expect(rowOf(page, done)).toHaveCount(0);
    const moving = rowOf(page, below);
    await expect(moving.locator('[data-part="title"]')).toBeFocused();
    expect(await playing(moving)).toBe(true);
    const before = await placeOf(moving);

    // While it still moves: a rename from another device.
    const tag = test.info().project.name;
    const renamed = `Fixture task renamed (${tag})`;
    const { as_of: base } = (await world.op(world.mira.id, "task.get", { task: below })) as {
      as_of: string;
    };
    await world.op(world.mira.id, "task.update", { task: below, set: { title: renamed }, base });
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

    await page.keyboard.press("ControlOrMeta+z");
    await expect(rowOf(page, ref)).toBeVisible();
    expect(await playing(rowOf(page, ref))).toBe(true);
    await expect.poll(() => lifecycleOf(world, ref)).toBe("active");
  });

  test("undone while its check-off is still being saved, the row moves back once the Undo lands", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const {
      address,
      refs: [ref],
    } = await project(world, `Attic ${tag}`, [`Clear the attic (${tag})`]);
    if (ref === undefined) throw new Error("the task was not added");
    await signIn(page, world, address);
    await expect(rowOf(page, ref)).toBeVisible({ timeout: SLOW_MS });
    await slow(page);
    // The check-off is saved, and its answer held: the Undo waits behind it.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/op/task.finish", async (route) => {
      const answer = await answerOf(route);
      await held;
      await route.fulfill({ response: answer });
    });

    await rowOf(page, ref).locator('[data-part="check"]').click();
    await expect(rowOf(page, ref)).toHaveCount(0);
    await endMotion(page);
    await page.keyboard.press("ControlOrMeta+z");
    // Longer than the page expects a change to take to reach it (motion.ts, EXPECT_MS).
    await page.waitForTimeout(3_500);
    release();
    await expect(rowOf(page, ref)).toBeVisible({ timeout: SLOW_MS });
    expect(await playing(rowOf(page, ref))).toBe(true);
    await expect.poll(() => lifecycleOf(world, ref)).toBe("active");
  });

  test("undone, and the Undo slow to be answered, the row moves back once the Undo lands", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const {
      address,
      refs: [ref],
    } = await project(world, `Porch ${tag}`, [`Sweep the porch (${tag})`]);
    if (ref === undefined) throw new Error("the task was not added");
    await signIn(page, world, address);
    await expect(rowOf(page, ref)).toBeVisible({ timeout: SLOW_MS });
    await slow(page);
    await rowOf(page, ref).locator('[data-part="check"]').click();
    await expect(rowOf(page, ref)).toHaveCount(0);
    await endMotion(page);
    // The Undo reaches the service only when let go: a slow service, or a slow computer.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/op/history.undo", async (route) => {
      await held;
      await route.continue();
    });

    await page.keyboard.press("ControlOrMeta+z");
    // Longer than the page expects a change to take to reach it (motion.ts, EXPECT_MS).
    await page.waitForTimeout(3_500);
    release();
    await expect(rowOf(page, ref)).toBeVisible({ timeout: SLOW_MS });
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
    const spaces = page.getByRole("dialog", { name: "Spaces on this computer" });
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

// A check-off and a move to the Trash, against the real service in Chromium and Firefox: in a list
// of a few hundred tasks the row shows checked and leaves while the write is still on its way, an
// expanded card and a search result stay checked, and none shows open again, however late the
// answer comes; a check-off waiting behind a rename when the page reloads is made by the next
// page. The page's answer is held with a route; each frame's state of the row is recorded in the
// page. Fixture data only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  quickAdd,
  caughtUp,
  LINE_END,
  picture,
  showsSpace,
  signIn,
  stopClock,
  taskWindow,
} from "./page.ts";
import { SLOW_MS, startWorld, type World } from "./world.ts";

const rowOf = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);

/** Whether the point lies inside what `at` draws. */
async function under(at: Locator, x: number, y: number): Promise<boolean> {
  const box = await at.boundingBox();
  if (box === null) return false;
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

/** Adds `count` fixture tasks to Home, in requests the service takes. */
async function addMany(world: World, count: number, tag: string): Promise<string[]> {
  const refs: string[] = [];
  for (let start = 0; start < count; start += 20) {
    const tasks = Array.from({ length: Math.min(20, count - start) }, (_, i) => ({
      title: `Fixture task ${String(start + i)} (${tag})`,
      under: "home",
    }));
    const added = (await world.op(world.mira.id, "task.add", { tasks })) as {
      tasks: { ref: string }[];
    };
    refs.push(...added.tasks.map((task) => task.ref));
  }
  return refs;
}

/** Records the row's state in every frame from now on: "open", "checked" or "gone". */
async function watchRow(page: Page, at: string): Promise<() => Promise<string[]>> {
  await page.evaluate((at) => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const tick = () => {
      const row = document.querySelector(at);
      const box = row?.querySelector<HTMLInputElement>('[data-part="check"]');
      const state = row === null ? "gone" : box?.checked === true ? "checked" : "open";
      if (seen.at(-1) !== state) seen.push(state);
      requestAnimationFrame(tick);
    };
    tick();
  }, at);
  return () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
}

/** Holds every request to `path` until the returned function lets them go. */
async function hold(page: Page, path: string): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/v1/op/${path}`, async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

test.describe("[A5.3.12.e2e.checkoff-leaves] A checked-off task leaves at once and never shows open again", () => {
  test("in a list of a few hundred tasks, a check-off and a move to the Trash take the row away while the answer is held, and it stays away once the answer and the feed come", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const ui = process.env["E2E_UI_BUILD"];
    if (ui === undefined) throw new Error("global-setup.ts did not build the page");
    // A world of its own: the file's shared one keeps the size the other tests count on.
    const world = await startWorld(ui);
    try {
      await checkOffAndTrash(page, world);
    } finally {
      await world.close();
    }
  });
});

test.describe("[A5.3.12.e2e.checkoff-pending] A task checked off in its card or in Search stays checked while its write is on its way", () => {
  test("with the answer held past the hold, an expanded card and a search result stay checked, and never show open", async ({
    page,
    world,
  }) => {
    const word = "marigold";
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [
        { title: `Water the ${word} bed`, under: "home" },
        { title: `Feed the ${word} pots`, under: "home" },
      ],
    })) as { tasks: { ref: string }[] };
    const [card, found] = added.tasks.map((task) => task.ref);
    if (card === undefined || found === undefined) throw new Error("the tasks were not added");
    const lifecycleOf = async (task: string) =>
      ((await world.op(world.mira.id, "task.get", { task })) as { task: { lifecycle: string } })
        .task.lifecycle;
    // The page's own clock: the hold ends when the test moves it, whatever the machine's speed.
    await page.clock.install();

    // The task's window, opened from its link.
    await signIn(page, world, `/s/${world.mira.id}/task/${card}`);
    await showsSpace(page, world.mira.name);
    const cardRow = taskWindow(page, card);
    await expect(cardRow).toBeVisible({ timeout: SLOW_MS });
    let release = await hold(page, "task.finish");
    let seen = await watchRow(page, `[data-part="window-dialog"][data-ref="${card}"]`);
    await cardRow.locator('[data-part="check"]').first().click();
    await page.clock.runFor(2_000);
    await expect(cardRow.locator('[data-part="check"]').first()).toBeChecked();
    release();
    await expect.poll(() => lifecycleOf(card)).toBe("completed");
    await expect(cardRow.locator('[data-part="check"]').first()).toBeChecked();
    expect(await seen()).toEqual(["open", "checked"]);
    await page.unroute("**/api/v1/op/task.finish");

    // A search result, collapsed.
    await page.goto(`${world.origin}/s/${world.mira.id}/search?q=${word}`);
    const foundRow = rowOf(page, found);
    await expect(foundRow).toBeVisible({ timeout: SLOW_MS });
    release = await hold(page, "task.finish");
    seen = await watchRow(page, `main li[data-task="${found}"]`);
    await foundRow.locator('[data-part="check"]').click();
    await page.clock.runFor(2_000);
    await expect(foundRow.locator('[data-part="check"]')).toBeChecked();
    release();
    await expect.poll(() => lifecycleOf(found)).toBe("completed");
    await expect(foundRow.locator('[data-part="check"]')).toBeChecked();
    expect(await seen()).toEqual(["open", "checked"]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});

async function checkOffAndTrash(page: Page, world: World): Promise<void> {
  const tag = test.info().project.name;
  const [done, trashed] = await addMany(world, 240, tag);
  if (done === undefined || trashed === undefined) throw new Error("the tasks were not added");
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: /^Home, / })
    .click();
  await expect(page.locator("[data-list]")).toHaveAttribute("data-virtual", "true", {
    timeout: SLOW_MS,
  });

  // The check-off: checked at once, gone while its answer is held.
  await expect(rowOf(page, done)).toBeVisible({ timeout: SLOW_MS });
  const finish = await hold(page, "task.finish");
  const doneSeen = await watchRow(page, `main li[data-task="${done}"]`);
  await rowOf(page, done).locator('[data-part="check"]').click();
  await expect(rowOf(page, done)).toHaveCount(0);
  finish();
  await expect
    .poll(async () => {
      const got = (await world.op(world.mira.id, "task.get", { task: done })) as {
        task: { lifecycle: string };
      };
      return got.task.lifecycle;
    })
    .toBe("completed");
  await expect(rowOf(page, done)).toHaveCount(0);
  // Its last state is recorded with the next frame the page draws.
  await expect.poll(doneSeen).toEqual(["open", "checked", "gone"]);

  // Move to Trash by its key: gone while its answer is held, and gone after.
  const moved = await hold(page, "task.delete");
  const trashSeen = await watchRow(page, `main li[data-task="${trashed}"]`);
  await rowOf(page, trashed).locator('[data-part="title"]').focus();
  await page.keyboard.press("Delete");
  await expect(rowOf(page, trashed)).toHaveCount(0);
  moved();
  await expect
    .poll(async () => {
      const got = (await world.op(world.mira.id, "task.get", { task: trashed })) as {
        task: { deleted?: unknown };
      };
      return got.task.deleted !== undefined;
    })
    .toBe(true);
  await expect(rowOf(page, trashed)).toHaveCount(0);
  await expect.poll(trashSeen).toEqual(["open", "gone"]);
  await page.unrouteAll({ behavior: "ignoreErrors" });
}

test.describe("[A5.3.12.e2e.checkoff-reload] A check-off waiting behind an edit when the page reloads is shown, and made when the person tries it again", () => {
  test("a rename that never reached the service, a check-off behind it and a reload: the task is still open, both are shown, and Try again on each ends with the new title, checked off once", async ({
    page,
    world,
  }) => {
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: "Sweep the porch", under: "home" }],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref;
    if (ref === undefined) throw new Error("the task was not added");
    const read = async () =>
      (
        (await world.op(world.mira.id, "task.get", { task: ref })) as {
          task: { lifecycle: string; title: string };
        }
      ).task;
    // The page's own clock: the rename stays without its outcome for as long as the test needs.
    await page.clock.install();
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const row = taskWindow(page, ref);
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    const title = row.locator('[data-part="window-title"]');
    let finishes = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/task.finish")) finishes += 1;
    });
    // The rename never reaches the service while this page lives: the page sends it again with its
    // request ID while its outcome is unknown, so the block stays until the next page is open.
    await page.route("**/api/v1/op/task.update", (route) => route.abort());
    await title.focus();
    await page.keyboard.press("F2");
    await page.keyboard.press(LINE_END);
    await page.keyboard.type(" today");
    await page.keyboard.press("Enter");
    await row.locator('[data-part="check"]').first().click();
    await page.clock.runFor(1_000);
    expect(finishes).toBe(0);

    // The page goes, and the task's link opens it again in the same tab.
    await page.goto(`${world.origin}/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    // Nothing went by itself: the task is open, the words and the check-off are both shown.
    const kept = row.locator('[data-part="kept-action"]');
    await expect(kept).toHaveText(/^Not done yet: check off/, { timeout: SLOW_MS });
    const editor = row.getByRole("textbox", { name: "Title" });
    await expect(editor).toHaveValue("Sweep the porch today");
    await expect(row.locator('[data-part="check"]').first()).not.toBeChecked();
    expect(await read()).toMatchObject({ lifecycle: "active", title: "Sweep the porch" });
    expect(finishes).toBe(0);
    await picture(page, "kept-action-1440.png");
    const wide = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(kept).toBeVisible();
    await picture(page, "kept-action-390.png");
    if (wide !== null) await page.setViewportSize(wide);

    await page.unroute("**/api/v1/op/task.update");
    await editor.focus();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await read()).title).toBe("Sweep the porch today");
    await kept.getByRole("button", { name: "Try again: check off" }).click();
    await expect.poll(async () => (await read()).lifecycle).toBe("completed");
    await expect(kept).toHaveCount(0);
    expect(finishes).toBe(1);
  });
});

test.describe("[A5.3.12.e2e.press-displaced] A press lands on the task it was aimed at, or on none, while an agent adds tasks", () => {
  test("an agent's task arrives at the top of the Inbox where the person aims: the press does nothing, a second press there checks it off, and a press 250 ms after the next one acts", async ({
    page,
    world,
  }) => {
    const add = async (title: string, as: "user" | "agent") => {
      const added = (await world.op(
        world.mira.id,
        "task.add",
        { tasks: [{ title, inbox: true }] },
        as,
      )) as { tasks: { ref: string }[] };
      const ref = added.tasks[0]?.ref;
      if (ref === undefined) throw new Error("the task was not added");
      return ref;
    };
    const check = (ref: string) => rowOf(page, ref).locator('[data-part="check"]');
    const aimed = await add("Sort the seed packets", "user");
    // The page's own clock, stopped once the page is in: a change is as recent as the test makes it,
    // whatever the machine's speed.
    await page.clock.install();
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await expect(rowOf(page, aimed)).toBeVisible({ timeout: SLOW_MS });
    await stopClock(page);
    const box = await check(aimed).boundingBox();
    if (box === null) throw new Error("the check circle is not drawn");
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    /** An agent's task comes, newest first: at the top, where the person aims. */
    const arrives = async (title: string) => {
      const ref = await add(title, "agent");
      await caughtUp(page, world, world.mira.id);
      expect(await under(check(ref), x, y)).toBe(true);
      return ref;
    };
    const press = async () => {
      await page.mouse.click(x, y);
      // The list lets go in the task after the click.
      await page.clock.runFor(1);
    };

    const first = await arrives("Label the seedlings");
    await press();
    await expect(check(first)).not.toBeChecked();
    await expect(check(aimed)).not.toBeChecked();
    await press();
    await expect(check(first)).toBeChecked();
    await expect(check(aimed)).not.toBeChecked();

    // Once the hold of that check-off has passed, a quarter second after the next one arrives.
    await page.clock.runFor(1_000);
    const second = await arrives("Water the cuttings");
    await page.clock.runFor(250);
    await press();
    await expect(check(second)).toBeChecked();
    await expect(check(aimed)).not.toBeChecked();
  });
});

test.describe("[A5.3.12.e2e.press-held] A press holds the list still until it has acted, wherever focus was", () => {
  for (const where of ["the new task field", "another task's row"]) {
    test(`with focus in ${where}, an agent's task that arrives during a press shows once the press has checked off the task it was aimed at`, async ({
      page,
      world,
    }) => {
      const add = async (title: string, as: "user" | "agent") => {
        const added = (await world.op(
          world.mira.id,
          "task.add",
          { tasks: [{ title, inbox: true }] },
          as,
        )) as { tasks: { ref: string }[] };
        const ref = added.tasks[0]?.ref;
        if (ref === undefined) throw new Error("the task was not added");
        return ref;
      };
      const check = (ref: string) => rowOf(page, ref).locator('[data-part="check"]');
      const other = await add(`Repot the fern (${where})`, "user");
      const aimed = await add(`Sweep the porch (${where})`, "user");
      await page.clock.install();
      await signIn(page, world, `/s/${world.mira.id}/inbox`);
      await showsSpace(page, world.mira.name);
      await expect(rowOf(page, aimed)).toBeVisible({ timeout: SLOW_MS });
      await expect(rowOf(page, other)).toBeVisible();
      if (where === "the new task field") {
        await quickAdd(page);
      } else {
        await rowOf(page, other).locator('[data-part="title"]').focus();
      }
      const inbox = page
        .getByRole("navigation", { name: "Views and projects" })
        .getByRole("link", { name: /^Inbox, / });
      const counted = await inbox.textContent();
      const box = await check(aimed).boundingBox();
      if (box === null) throw new Error("the check circle is not drawn");
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];

      // The press takes focus from where it was; an agent's task comes at the top meanwhile.
      await check(aimed).hover();
      await page.mouse.down();
      const later = await add(`Oil the gate hinge (${where})`, "agent");
      await expect(inbox).not.toHaveText(counted ?? "");
      await expect(rowOf(page, later)).toHaveCount(0);
      expect(await under(check(aimed), x, y)).toBe(true);
      // The page's clock stops for the release: the checked row stays until the test moves it on,
      // whatever the machine's speed.
      await stopClock(page);
      await page.mouse.up();
      // The list lets go in the task after the release.
      await page.clock.runFor(1);

      await expect(check(aimed)).toBeChecked();
      await expect(rowOf(page, later)).toBeVisible();
      await expect(check(later)).not.toBeChecked();
      await expect(check(other)).not.toBeChecked();
    });
  }
});

test.describe("[A5.3.12.e2e.checkoff-window-close] A task checked off in its window and closed at once leaves its list", () => {
  test("a check-off and Esc in one movement: the window closes, the row leaves, and focus is on the next row", async ({
    page,
    world,
  }) => {
    const add = async (title: string) => {
      const added = (await world.op(world.mira.id, "task.add", {
        tasks: [{ title, inbox: true }],
      })) as { tasks: { ref: string }[] };
      const ref = added.tasks[0]?.ref;
      if (ref === undefined) throw new Error("the task was not added");
      return ref;
    };
    // The Inbox shows the newest first: the task to check off stands above the next one.
    const next = await add("Repot the basil");
    const done = await add("Sow the radishes");
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await rowOf(page, done).locator('[data-part="title"]').click({ timeout: SLOW_MS });
    const window = taskWindow(page, done);
    await window.locator('[data-part="check"]').first().click();
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await expect(rowOf(page, done)).toHaveCount(0);
    await expect(rowOf(page, next).locator('[data-part="title"]')).toBeFocused();
  });
});

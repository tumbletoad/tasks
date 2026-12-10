// A row's menu on a right click, against the real service with made-up tasks and a routine: where it
// opens on the first and the last row of a long list at 1,440 and 390 px, by the mouse and by the
// keys alone, what it offers an open task, a finished one and a routine, what its entries do with
// their toast and Undo, and where the browser's own menu stays. The pictures in both themes.
import { expect, type Locator, type Page } from "@playwright/test";
import { PRODUCT_NAME } from "../../packages/brand/src/index.ts";
import { FAKE_INSTANCE } from "./fake-terminal.ts";
import { test } from "./fixture.ts";
import { atRest, eachTheme, picture, showsSpace, signIn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const ROWS = 30;

function treeOf(world: World) {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

const rowOf = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);
const menuOf = (page: Page, name: string) => page.getByRole("menu", { name, exact: true });
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');

/** The menu's entries as a person reads them, top to bottom, with a line as `-`. */
const entriesOf = (menu: Locator) =>
  menu.evaluate((element) =>
    [...element.querySelectorAll('[role^="menuitem"], [role="separator"]')].map((entry) =>
      entry.getAttribute("role") === "separator"
        ? "-"
        : (entry.querySelector('[slot="label"]')?.textContent ?? ""),
    ),
  );

/** Where `inner` stands against `outer`: below, above, or over it. */
async function against(inner: Locator, outer: Locator): Promise<"below" | "above" | "over"> {
  const a = await inner.boundingBox();
  const b = await outer.boundingBox();
  if (a === null || b === null) throw new Error("not on the screen");
  if (a.y >= b.y + b.height - 1) return "below";
  if (a.y + a.height <= b.y + 1) return "above";
  return "over";
}

/** Whether the whole of `box` is on the page's screen. */
async function onScreen(page: Page, box: Locator): Promise<boolean> {
  const at = await box.boundingBox();
  const size = page.viewportSize();
  if (at === null || size === null) return false;
  return at.x >= 0 && at.y >= 0 && at.x + at.width <= size.width && at.y + at.height <= size.height;
}

/** Scroll the page to `y`, and wait out the scroll event that would close a menu opened next. */
async function scrollTo(page: Page, y: "top" | "foot"): Promise<void> {
  await page.evaluate(async (to) => {
    window.scrollTo(0, to === "top" ? 0 : document.documentElement.scrollHeight);
    await new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled)));
  }, y);
}

/** A right click at the middle of a row's line, or `x` px from its left edge (from its right: < 0). */
async function rightClick(page: Page, row: Locator, x?: number): Promise<void> {
  const line = row.locator("[data-row-line]");
  const box = await line.boundingBox();
  if (box === null) throw new Error("the row is not on the screen");
  const across = x === undefined ? box.width / 2 : x < 0 ? box.width + x : x;
  await page.mouse.click(box.x + across, box.y + box.height / 2, { button: "right" });
}

/** Adds tasks to the Inbox, a few at a time as an agent does, and gives their references. */
/**
 * A press where the entry stands, as the person's pointer does it. A locator's click would first
 * scroll the page to aim, and a scroll of the list closes the menu.
 */
async function press(entry: Locator): Promise<void> {
  await expect(entry).toBeVisible();
  const box = await entry.boundingBox();
  if (box === null) throw new Error("the entry is not on the screen");
  await entry.page().mouse.click(box.x + 20, box.y + box.height / 2);
}

async function addTasks(world: World, space: string, titles: readonly string[]) {
  const refs: string[] = [];
  for (let i = 0; i < titles.length; i += 10) {
    const added = (await world.op(space, "task.add", {
      tasks: titles.slice(i, i + 10).map((title) => ({ title, inbox: true })),
    })) as { tasks: { ref: string }[] };
    refs.push(...added.tasks.map((task) => task.ref));
  }
  return refs;
}

/** An entry that opens the task in an agent app names the app: as one entry, whichever it is. */
const agentless = (entries: readonly string[]) =>
  entries.map((entry) =>
    entry.startsWith("Open in ") && entry !== "Open in the side panel"
      ? "Open in its agent"
      : entry,
  );

test.describe("[A5.row-menu.e2e] A right click on a row opens its menu", () => {
  test("on a task: under the row at the pointer, above it at the screen's foot, on the screen at both widths, by the keys alone, and each entry does what its original does", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const titles = Array.from({ length: ROWS }, (_, i) => `Menu row ${String(i + 1)} (${tag})`);
    await addTasks(world, tree.id, titles);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${tree.id}/inbox`);
    await showsSpace(page, tree.name);
    const rows = page.locator("main [data-list] li[data-task]");
    await expect(rows.filter({ hasText: titles[0] ?? "" })).toHaveCount(1, { timeout: SLOW_MS });
    // The list's own order: its first two rows, and its last once it is scrolled to.
    const refOf = async (at: Locator) => (await at.getAttribute("data-task")) ?? "";
    const titleOf = async (at: Locator) =>
      (await at.locator('[data-part="title"]').textContent()) ?? "";
    const first = await refOf(rows.first());
    const second = await refOf(rows.nth(1));
    const row = rowOf(page, first);
    const firstTitle = await titleOf(row);
    const secondTitle = await titleOf(rowOf(page, second));

    // The first row: the menu opens under it, the row marked, the list where it was.
    const scrolled = await page.evaluate(() => window.scrollY);
    const placed = await row.boundingBox();
    await rightClick(page, row);
    const menu = menuOf(page, firstTitle);
    await expect(menu).toBeVisible();
    await expect(row).toHaveAttribute("data-menu", "");
    expect(await against(menu, row.locator("[data-row-line]"))).toBe("below");
    expect(await onScreen(page, menu)).toBe(true);
    expect(agentless(await entriesOf(menu))).toEqual([
      "Open",
      "Open in the side panel",
      "-",
      "Status",
      "Priority",
      "Star",
      "-",
      "Open in its agent",
      "Copy the prompt",
      "-",
      "Copy link",
      "-",
      "Move to Trash",
    ]);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    expect(await row.boundingBox()).toEqual(placed);
    // Nothing of the row was selected by the right button.
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");

    // A second right click opens it on the row there; Escape closes it and focus is on its row.
    await rightClick(page, rowOf(page, second), 100);
    await expect(menu).toHaveCount(0);
    await expect(menuOf(page, secondTitle)).toBeVisible();
    await expect(row).not.toHaveAttribute("data-menu", "");
    await page.keyboard.press("Escape");
    await expect(menuOf(page, secondTitle)).toHaveCount(0);
    await expect(rowOf(page, second).locator('[data-part="title"]')).toBeFocused();

    // The status, from its submenu, as the window's chip sets it: the menu names a task nobody
    // sorted New, and choosing a status sorts it, so it leaves the Inbox.
    const third = await refOf(rows.nth(2));
    const sorted = rowOf(page, third);
    await rightClick(page, sorted, 100);
    const sortedMenu = menuOf(page, await titleOf(sorted));
    await expect(sortedMenu.getByRole("menuitem", { name: "Status" })).toContainText("New");
    await press(sortedMenu.getByRole("menuitem", { name: "Status" }));
    await press(page.getByRole("menuitemradio", { name: "Blocked", exact: true }));
    await expect(sortedMenu).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (
            (await world.op(tree.id, "task.get", { task: third })) as {
              task: { status: string; inbox: boolean };
            }
          ).task,
      )
      .toMatchObject({ status: "blocked", inbox: false });
    // Held while it has focus, as every row a change moves out of a view is; gone once focus leaves.
    await rowOf(page, second).locator('[data-part="title"]').focus();
    await expect(sorted).toHaveCount(0, { timeout: SLOW_MS });
    // Undo puts it back New, with the status it had.
    await page.keyboard.press("ControlOrMeta+z");
    await expect
      .poll(
        async () =>
          (
            (await world.op(tree.id, "task.get", { task: third })) as {
              task: { status: string; inbox: boolean };
            }
          ).task,
      )
      .toMatchObject({ status: "open", inbox: true });
    await expect(sorted).toBeVisible({ timeout: SLOW_MS });

    // The keys alone: Shift+F10 on a row, the first entry focused, the star by Enter.
    await row.locator('[data-part="title"]').focus();
    await page.keyboard.press("Shift+F10");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Open", exact: true })).toBeFocused();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitemcheckbox", { name: "Star" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(row.locator('[data-part="star"]')).toHaveAttribute("aria-pressed", "true");
    await expect(row.locator('[data-part="title"]')).toBeFocused();
    // Checked now in the menu, the star comes off as the row's own star takes it off.
    await page.keyboard.press("Shift+F10");
    const star = menu.getByRole("menuitemcheckbox", { name: "Star" });
    await expect(star).toHaveAttribute("aria-checked", "true");
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowDown");
    await expect(star).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row.locator('[data-part="star"]')).toHaveAttribute("aria-pressed", "false");

    // A scroll of the list closes it.
    await rightClick(page, row);
    await expect(menu).toBeVisible();
    await page.mouse.wheel(0, 200);
    await expect(menu).toHaveCount(0);
    await scrollTo(page, "top");

    // Move to Trash: the row goes, focus on the next one, and Undo brings it back.
    await rightClick(page, row);
    await press(menu.getByRole("menuitem", { name: "Move to Trash" }));
    await expect(row).toHaveCount(0);
    await expect(rowOf(page, second).locator('[data-part="title"]')).toBeFocused();
    await toastAction(page).click();
    await expect(row).toBeVisible();

    // The last row, at the screen's foot: the menu opens above it.
    await scrollTo(page, "foot");
    const end = rowOf(page, await refOf(rows.last()));
    await rightClick(page, end);
    const endMenu = menuOf(page, await titleOf(end));
    await expect(endMenu).toBeVisible();
    expect(await against(endMenu, end.locator("[data-row-line]"))).toBe("above");
    expect(await onScreen(page, endMenu)).toBe(true);
    await page.keyboard.press("Escape");

    // A phone's width, at the right edge: the menu stays on the screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await scrollTo(page, "top");
    await rightClick(page, row, -8);
    await expect(menu).toBeVisible();
    expect(await onScreen(page, menu)).toBe(true);
    expect(await against(menu, row.locator("[data-row-line]"))).toBe("below");
    await page.keyboard.press("Escape");
  });

  test("the browser's own menu stays on selected text, with Shift held and outside a row", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const title = `Keep the browser's menu (${test.info().project.name})`;
    const [ref] = await addTasks(world, tree.id, [title]);
    await signIn(page, world, `/s/${tree.id}/inbox`);
    const row = rowOf(page, ref ?? "");
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    // Whether the last right click kept the browser's menu: nothing on the page took it.
    await page.evaluate(() => {
      window.addEventListener("contextmenu", (event) => {
        document.body.dataset["kept"] = String(!event.defaultPrevented);
      });
    });
    const kept = () => page.evaluate(() => document.body.dataset["kept"]);
    const text = row.locator('[data-part="title"] span');
    await text.evaluate((span) => {
      window.getSelection()?.selectAllChildren(span);
    });
    await text.click({ button: "right" });
    expect(await kept()).toBe("true");
    await expect(menuOf(page, title)).toHaveCount(0);
    await page.evaluate(() => window.getSelection()?.removeAllRanges());

    await page.keyboard.down("Shift");
    await rightClick(page, row);
    await page.keyboard.up("Shift");
    expect(await kept()).toBe("true");
    await expect(menuOf(page, title)).toHaveCount(0);

    await rightClick(page, row);
    expect(await kept()).toBe("false");
    await expect(menuOf(page, title)).toBeVisible();
    await page.keyboard.press("Escape");
  });

  test("its agent entries are the window header's: Open in the agent, Open another while a session runs, and Copy the prompt or with Shift the context pack", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const title = `Plan the garden (${tag})`;
    const [ref = ""] = await addTasks(world, tree.id, [title]);
    world.hold(ref);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${tree.id}/inbox`);
    await showsSpace(page, tree.name);
    const row = rowOf(page, ref);
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    const menu = menuOf(page, title);
    // What each launch asked for: a second session, the context pack.
    const opens: { another?: boolean; pack?: boolean }[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/launch.open")) {
        opens.push(request.postDataJSON() as { another?: boolean; pack?: boolean });
      }
    });

    await rightClick(page, row);
    await press(
      menu.getByRole("menuitem", { name: `Open in ${FAKE_INSTANCE.label}`, exact: true }),
    );
    await expect.poll(() => opens.length, { timeout: SLOW_MS }).toBe(1);
    expect(opens[0]?.another).toBeUndefined();
    // The session runs: the entry opens another, as the header's button does.
    await expect
      .poll(
        async () => {
          await rightClick(page, row);
          const named = await menu
            .getByRole("menuitem", { name: `Open another in ${FAKE_INSTANCE.label}` })
            .count();
          await page.keyboard.press("Escape");
          return named;
        },
        { timeout: SLOW_MS },
      )
      .toBe(1);
    await rightClick(page, row);
    await press(menu.getByRole("menuitem", { name: `Open another in ${FAKE_INSTANCE.label}` }));
    await expect.poll(() => opens.length, { timeout: SLOW_MS }).toBe(2);
    expect(opens[1]?.another).toBe(true);
    world.release(ref);

    // Copy the prompt: the pointer brief; with Shift, the context pack.
    await page.evaluate(() => {
      const copied: string[] = [];
      (window as unknown as { copied: string[] }).copied = copied;
      navigator.clipboard.writeText = (text: string) => {
        copied.push(text);
        return Promise.resolve();
      };
    });
    const copied = () => page.evaluate(() => (window as unknown as { copied: string[] }).copied);
    await rightClick(page, row);
    await press(menu.getByRole("menuitem", { name: "Copy the prompt" }));
    await expect.poll(async () => (await copied()).length, { timeout: SLOW_MS }).toBe(1);
    expect((await copied())[0]).toMatch(new RegExp(`^${PRODUCT_NAME} task ${ref} `, "u"));
    await rightClick(page, row);
    await page.keyboard.down("Shift");
    await press(menu.getByRole("menuitem", { name: "Copy the prompt" }));
    await page.keyboard.up("Shift");
    await expect.poll(async () => (await copied()).length, { timeout: SLOW_MS }).toBe(2);
    expect((await copied())[1]).toMatch(
      new RegExp(`^${PRODUCT_NAME} context pack for task ${ref} `, "u"),
    );
  });

  test("a finished task offers Reopen, a routine Active or Paused and Skip: the pictures in both themes at both widths", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const tag = test.info().project.name;
    const openTitle = `Send the quarterly figures (${tag})`;
    const doneTitle = `Book the meeting room (${tag})`;
    const routineTitle = `Water the plants (${tag})`;
    const [openRef, doneRef] = await addTasks(world, tree.id, [openTitle, doneTitle]);
    const routine = (await world.op(tree.id, "task.add", {
      tasks: [{ title: routineTitle, repeat: "every day" }],
    })) as { tasks: { ref: string }[] };
    const routineRef = routine.tasks[0]?.ref ?? "";
    const read = (await world.op(tree.id, "task.get", { task: doneRef })) as { as_of: string };
    await world.op(tree.id, "task.finish", { task: doneRef, base: read.as_of });

    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${tree.id}/completed`);
    await showsSpace(page, tree.name);
    const done = rowOf(page, doneRef ?? "");
    await expect(done).toBeVisible({ timeout: SLOW_MS });
    await rightClick(page, done);
    const doneMenu = menuOf(page, doneTitle);
    expect(agentless(await entriesOf(doneMenu))).toEqual([
      "Open",
      "Open in the side panel",
      "-",
      "Reopen",
      "-",
      "Open in its agent",
      "Copy the prompt",
      "-",
      "Copy link",
      "-",
      "Move to Trash",
    ]);
    await page.keyboard.press("Escape");

    await page.goto(`${world.origin}/s/${tree.id}/routines`);
    const item = page.getByRole("main").locator(`[data-part="routine"][data-ref="${routineRef}"]`);
    await expect(item).toBeVisible({ timeout: SLOW_MS });
    const box = await item.boundingBox();
    if (box === null) throw new Error("the routine is not on the screen");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
    const routineMenu = menuOf(page, routineTitle);
    expect(await entriesOf(routineMenu)).toEqual([
      "Open",
      "Open in the side panel",
      "-",
      "Status",
      "Skip",
    ]);
    await page.keyboard.press("Escape");
    // Paused by the keys alone: the routine moves to Paused, and the focus goes with it.
    await item.locator('[data-part="routine-open"]').focus();
    await page.keyboard.press("Shift+F10");
    await expect(routineMenu.getByRole("menuitem", { name: "Open", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("menuitemradio", { name: "Active", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const paused = page.locator('[data-part="routines-paused"]');
    await expect(paused).toContainText(routineTitle, { timeout: SLOW_MS });
    await expect(toast(page)).toBeVisible();
    await expect(
      paused.locator(`[data-ref="${routineRef}"] [data-part="routine-open"]`),
    ).toBeFocused();
    // Paused by a slip: the toast's Undo makes it Active again.
    await expect(toast(page)).toHaveText("Paused");
    await toastAction(page).click();
    await expect(paused.filter({ hasText: routineTitle })).toHaveCount(0, { timeout: SLOW_MS });

    const shoot = async (path: string, part: string, name: string, open: () => Promise<void>) => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await page.goto(`${world.origin}/s/${tree.id}${path}`);
        await open();
        await expect(menuOf(page, name)).toBeVisible();
        await atRest(page);
        await picture(page, `${part}-${String(width)}.png`);
        await page.keyboard.press("Escape");
      }
    };
    await eachTheme(world, async (theme) => {
      await shoot("/inbox", `task-${theme}`, openTitle, async () => {
        const row = rowOf(page, openRef ?? "");
        await expect(row).toBeVisible({ timeout: SLOW_MS });
        await row.scrollIntoViewIfNeeded();
        await rightClick(page, row, 240);
        const status = await menuOf(page, openTitle)
          .getByRole("menuitem", { name: "Status" })
          .boundingBox();
        if (status === null) throw new Error("no Status entry");
        await page.mouse.move(status.x + 20, status.y + status.height / 2);
        await expect(page.getByRole("menuitemradio", { name: "Blocked" })).toBeVisible();
      });
      await shoot("/completed", `finished-${theme}`, doneTitle, async () => {
        const row = rowOf(page, doneRef ?? "");
        await expect(row).toBeVisible({ timeout: SLOW_MS });
        await row.scrollIntoViewIfNeeded();
        await rightClick(page, row, 240);
      });
      await shoot("/routines", `routine-${theme}`, routineTitle, async () => {
        const row = page
          .getByRole("main")
          .locator(`[data-part="routine"][data-ref="${routineRef}"]`);
        await expect(row).toBeVisible({ timeout: SLOW_MS });
        const at = await row.boundingBox();
        if (at === null) throw new Error("the routine is not on the screen");
        await page.mouse.click(at.x + 240, at.y + at.height / 2, { button: "right" });
      });
    });
  });
});

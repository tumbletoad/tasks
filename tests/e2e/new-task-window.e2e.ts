// The new task's window: written there, added in one write, and then the task's own window. Its
// words keep across Close, Back and a reload. Made-up text only.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  quickAdd,
  axeFound,
  chip,
  choose,
  eachTheme,
  taskWindow,
  hold,
  picture,
  LINE_END,
  promptField,
  showsSpace,
  signIn,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

const DAY_MS = 86_400_000;
/** A day's due pill as the page writes it. */
const pill = (ms: number): string =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" })
    .format(ms)
    .replace(",", "");

const newWindow = (page: Page): Locator =>
  page.locator('[data-part="window-dialog"][data-ref="new"]');
/** The top field once it has given its words away: empty, and searching again. */
const search = (page: Page): Locator => page.getByRole("textbox", { name: "Search" });

/** The words the title's shortcuts were read from, as marked in it. */
const marks = (win: Locator): Locator => win.locator('[data-part="new-read"] mark');

/** The Home project's screen, from the side menu. */
async function home(page: Page, world: World): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: /^Home, / })
    .click();
  await expect(page).toHaveURL(/\/project\/[a-z0-9_]+$/u);
}

const refIn = (page: Page): string => new URL(page.url()).searchParams.get("task") ?? "";

async function read(world: World, ref: string) {
  return (
    (await world.op(world.mira.id, "task.get", { task: ref })) as {
      task: {
        title: string;
        brief?: string;
        description?: string;
        priority: number;
        effort: string;
        status: string;
        lifecycle: string;
        due?: string;
        under?: string;
        blocked_on?: string;
        focus?: boolean;
      };
    }
  ).task;
}

test.describe("[A7.3.12.new-task.e2e.add] A new task written in its window", () => {
  test("New task opens it in the screen's project with focus in the title; Enter adds it all in one write and the window becomes the task's", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const adds: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/task.add")) adds.push(request.url());
    });
    await home(page, world);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    await expect(win.locator('[data-part="new-title"]')).toBeFocused();
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Home");
    await expect(win.locator('[data-part="new-add"]')).toBeDisabled();
    const title = `Paint the shed (${tag})`;
    await win.locator('[data-part="new-brief"]').fill("Two coats, the door first");
    await win.locator('[data-part="new-description"]').fill("Sand it.\n\nThen prime it.");
    await choose(win, "priority", "P1");
    await choose(win, "effort", "M");
    await win.locator('[data-part="new-title"]').fill(title);
    const small = await win.boundingBox();
    await win.locator('[data-part="new-title"]').press("Enter");

    await expect(newWindow(page)).toHaveCount(0, { timeout: SLOW_MS });
    await expect(page).toHaveURL(/\?task=/u);
    const ref = refIn(page);
    const shown = taskWindow(page, ref);
    await expect(shown.locator('[data-part="window-title"]')).toHaveText(title);
    // As tall as it held, it grows downward into the task's window: the same top, side and width.
    const grown = await shown.boundingBox();
    expect(grown?.y).toBe(small?.y);
    expect(grown?.x).toBe(small?.x);
    expect(grown?.width).toBe(small?.width);
    expect(small?.height ?? 0).toBeLessThan(grown?.height ?? 0);
    await expect(promptField(shown)).toBeVisible();
    expect(adds).toHaveLength(1);
    expect(await read(world, ref)).toMatchObject({
      title,
      brief: "Two coats, the door first",
      description: "Sand it.\n\nThen prime it.",
      priority: 1,
      effort: "M",
      lifecycle: "active",
    });
    // Back closes the task's window to the screen it was written on.
    await page.goBack();
    await expect(shown).toHaveCount(0);
    await expect(page.locator(`main li[data-task="${ref}"]`)).toBeVisible();
    // The words went with the add, whatever order its fields were set in.
    await page.locator('[data-part="top-new"]').click();
    await expect(newWindow(page).locator('[data-part="new-title"]')).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(newWindow(page)).toHaveCount(0);
    // Its address opens it in a fresh tab too.
    const fresh = await page.context().newPage();
    await fresh.goto(`${world.origin}/s/${world.mira.id}/task/${ref}`);
    await expect(taskWindow(fresh, ref)).toBeVisible({ timeout: SLOW_MS });
    await fresh.close();
  });

  test("Ctrl+Enter in the top field carries its words, read in the window as the quick add read them, and the field is empty", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    const words = `Call the plumber (${tag}) p2 #home tomorrow`;
    await field.fill(words);
    // A date kept as text in the quick add stays text in the window.
    await page.getByRole("button", { name: "Keep tomorrow as text" }).click();
    await field.press("ControlOrMeta+Enter");
    const win = newWindow(page);
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(words);
    await expect(marks(win)).toHaveText(["p2", "#home"]);
    await expect(chip(win, "priority")).toHaveText("P2");
    await expect(chip(win, "due")).toHaveText("No date");
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Home");
    await expect(search(page)).toHaveValue("");
    // The words keep across Close, Back and a reload.
    await win.locator('[data-part="window-close"]').click();
    await expect(win).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(words);
    await page.goBack();
    await expect(win).toHaveCount(0);
    await page.goForward();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(words);
    await page.reload();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(words, { timeout: SLOW_MS });
    await expect(marks(win)).toHaveText(["p2", "#home"]);
    await expect(chip(win, "due")).toHaveText("No date");
    // A click on the dimmed view while the title holds the keys keeps the window.
    await win.locator('[data-part="new-title"]').click();
    await page.mouse.click(80, 700);
    await expect(win).toBeVisible();
    // Discard lets the words go, and the window stays to write another.
    await win.locator('[data-part="new-discard"]').click();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue("");
    await expect(win.locator('[data-part="new-discard"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
  });

  test("New task takes the quick add's words into the window and ends the quick add, as Ctrl+Enter does", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    await field.fill("Sweep the porch");
    await page.keyboard.press("Tab");
    await expect(page.locator('[data-part="top-new"]')).toBeFocused();
    await page.keyboard.press("Enter");
    const win = newWindow(page);
    await expect(win.locator('[data-part="new-title"]')).toHaveValue("Sweep the porch");
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await expect(search(page)).toHaveValue("");
  });

  test("a task checked off in the window it was written in leaves the list once the window closes", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await home(page, world);
    await page.locator('[data-part="top-new"]').click();
    const title = `Oil the hinges (${tag})`;
    await newWindow(page).locator('[data-part="new-title"]').fill(title);
    await newWindow(page).locator('[data-part="new-add"]').click();
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    const ref = refIn(page);
    const shown = taskWindow(page, ref);
    await expect(page.locator(`main li[data-task="${ref}"]`)).toBeVisible({ timeout: SLOW_MS });
    await shown.locator('[data-part="check"]').first().click();
    await page.keyboard.press("Escape");
    await expect(shown).toHaveCount(0);
    await expect(page.locator(`main li[data-task="${ref}"]`)).toHaveCount(0, { timeout: SLOW_MS });
  });
});

test.describe("[A7.3.12.new-task.e2e.draft] What a person typed or set in the new task's window is theirs", () => {
  test("fields are held while an add is on its way, and only the draft that was sent goes", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await home(page, world);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    const brief = win.locator('[data-part="new-brief"]');
    await win.locator('[data-part="new-title"]').fill(`Sweep the yard (${tag})`);
    await brief.fill("Leaves first");
    const release = await hold(page, "task.add");
    await win.locator('[data-part="new-title"]').press("Enter");
    await brief.press(LINE_END);
    await page.keyboard.type(", then the path");
    await expect(brief).toHaveValue("Leaves first");
    await release();
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    expect((await read(world, refIn(page))).brief).toBe("Leaves first");
    await expect(taskWindow(page, refIn(page))).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator('[data-part="top-new"]').click();
    await expect(win.locator('[data-part="new-title"]')).toHaveValue("");
  });

  test("Discard's Undo brings the words back into the window open when it is pressed, also one closed and opened again since, and goes once new words are typed", async ({
    page,
    world,
  }) => {
    await home(page, world);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    const title = win.locator('[data-part="new-title"]');
    const brief = win.locator('[data-part="new-brief"]');
    await title.fill("Paint the gate");
    await brief.fill("Green, as before");
    await win.locator('[data-part="new-discard"]').click();
    await expect(title).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(title).toHaveValue("");
    // The Undo stays until closed: pressed now, the words are in this window and stay in it.
    await page.locator('[data-part="toast-action"]').click();
    await expect(title).toHaveValue("Paint the gate");
    await expect(brief).toHaveValue("Green, as before");
    await brief.press(LINE_END);
    await page.keyboard.type(", two coats");
    await page.reload();
    await expect(title).toHaveValue("Paint the gate", { timeout: SLOW_MS });
    await expect(brief).toHaveValue("Green, as before, two coats");
    // The next task's words: the Undo goes, so nothing can replace them.
    await win.locator('[data-part="new-discard"]').click();
    await expect(page.locator('[data-part="toast-action"]')).toHaveCount(1);
    await title.fill("Oil the hinges");
    await expect(page.locator('[data-part="toast-action"]')).toHaveCount(0);
    await expect(title).toHaveValue("Oil the hinges");
  });

  test("a property set before any title is kept; shortcuts alone are carried; the star and schedule words too", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const win = newWindow(page);
    await page.locator('[data-part="top-new"]').click();
    await choose(win, "status", "Blocked");
    await win.locator('[data-part="new-blocked"]').fill("Ana");
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(chip(win, "status")).toHaveText("Blocked");
    await expect(win.locator('[data-part="new-blocked"]')).toHaveValue("Ana");
    // Discard has an Undo.
    await win.locator('[data-part="new-discard"]').click();
    await expect(win.locator('[data-part="new-blocked"]')).toHaveCount(0);
    await page.locator('[data-part="toast-action"]').click();
    await expect(win.locator('[data-part="new-blocked"]')).toHaveValue("Ana");
    await win.locator('[data-part="new-discard"]').click();
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);

    // Shortcuts alone, with no title left.
    const field = await quickAdd(page);
    await field.fill("p1 tomorrow");
    await field.press("ControlOrMeta+Enter");
    await expect(chip(win, "priority")).toHaveText("P1");
    await expect(win.locator('[data-part="new-add"]')).toBeDisabled();
    await expect(win.locator('[data-part="due"]')).not.toHaveAccessibleName(/No date/u);
    await expect(search(page)).toHaveValue("");
    await win.locator('[data-part="new-discard"]').click();
    await page.keyboard.press("Escape");
    await expect(win).toHaveCount(0);

    // The star is carried, and schedule words stay words: the window makes one task.
    await quickAdd(page);
    await field.fill("Water the ferns every Saturday *");
    await field.press("ControlOrMeta+Enter");
    await expect(win.locator('[data-part="new-title"]')).toHaveValue(
      "Water the ferns every Saturday *",
    );
    await expect(marks(win)).toHaveText(["*"]);
    await expect(win.locator('[data-part="new-star"]')).toHaveAttribute("aria-pressed", "true");
    await expect(win.locator('[data-part="new-star"]')).toHaveAttribute(
      "data-tip",
      "Star: Starred",
    );
    await expect(chip(win, "due")).toHaveText("No date");
  });

  test("Ctrl+Enter held down in the top field opens the window and adds nothing", async ({
    page,
    world,
  }) => {
    const adds: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/op/task.add")) adds.push(request.url());
    });
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await (await quickAdd(page)).fill("Hold the key down");
    await page.keyboard.down("ControlOrMeta");
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.keyboard.up("ControlOrMeta");
    const win = newWindow(page);
    await expect(win.locator('[data-part="new-title"]')).toHaveValue("Hold the key down");
    await expect(win.locator('[data-part="new-title"]')).toBeFocused();
    expect(adds).toEqual([]);
  });
});

test.describe("[A7.3.12.new-task.e2e.day] A draft kept overnight is read on the day it was typed", () => {
  test("“tomorrow” typed in the quick add or the window is still the day after that one when the draft is opened the next day", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const now = Date.now();
    await page.clock.install({ time: now });
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const field = await quickAdd(page);
    await field.fill(`Pay the rent (${tag}) tomorrow`);

    await page.clock.setSystemTime(now + DAY_MS);
    await page.reload();
    await (await quickAdd(page)).press("ControlOrMeta+Enter");
    const win = newWindow(page);
    const title = win.locator('[data-part="new-title"]');
    await expect(title).toHaveValue(`Pay the rent (${tag}) tomorrow`, { timeout: SLOW_MS });
    await expect(chip(win, "due")).toHaveText(pill(now + DAY_MS));

    // Words typed after the title was emptied are read on the day they are typed.
    await title.fill("");
    await title.fill(`Call the bank (${tag}) tomorrow`);
    await expect(chip(win, "due")).toHaveText(pill(now + 2 * DAY_MS));
    await page.clock.setSystemTime(now + 2 * DAY_MS);
    await page.reload();
    await expect(title).toHaveValue(`Call the bank (${tag}) tomorrow`, { timeout: SLOW_MS });
    await expect(chip(win, "due")).toHaveText(pill(now + 2 * DAY_MS));
  });
});

test.describe("[A7.3.12.new-task.e2e.shortcuts] The new task's title reads the quick add's shortcuts as they are typed", () => {
  test("each kind sets its field and is marked; the task added holds them all with the title they leave; a reload keeps the draft", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    const title = win.locator('[data-part="new-title"]');
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Inbox");
    await title.pressSequentially(`Order netting (${tag}) 3 dec 2027 p1 `);
    await expect(chip(win, "priority")).toHaveText("P1");
    await expect(chip(win, "due")).toHaveText("Fri 3 Dec 2027");
    await title.pressSequentially("effort:m #home/garden @Ana *");
    const words = ["3 dec 2027", "p1", "effort:m", "#home/garden", "@Ana", "*"];
    await expect(marks(win)).toHaveText(words);
    await expect(chip(win, "effort")).toHaveText("M");
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Home › Garden");
    await expect(chip(win, "status")).toHaveText("Blocked");
    await expect(win.locator('[data-part="new-blocked"]')).toHaveValue("Ana");
    await expect(win.locator('[data-part="new-star"]')).toHaveAttribute("aria-pressed", "true");
    await expect(title).toHaveAccessibleDescription(`Title: Order netting (${tag})`);

    await page.reload();
    await expect(title).toHaveValue(
      `Order netting (${tag}) 3 dec 2027 p1 effort:m #home/garden @Ana *`,
      {
        timeout: SLOW_MS,
      },
    );
    await expect(marks(win)).toHaveText(words);
    await expect(chip(win, "priority")).toHaveText("P1");

    await title.press("Enter");
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    const ref = refIn(page);
    await expect(taskWindow(page, ref).locator('[data-part="window-title"]')).toHaveText(
      `Order netting (${tag})`,
    );
    expect(await read(world, ref)).toMatchObject({
      title: `Order netting (${tag})`,
      due: "2027-12-03",
      priority: 1,
      effort: "M",
      under: "Home/Garden",
      status: "blocked",
      blocked_on: "Ana",
      focus: true,
    });
  });

  test("a field set by hand is the person's: the words of its kind stay text, typed before or after; a schedule stays words", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await home(page, world);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    const title = win.locator('[data-part="new-title"]');
    await title.fill(`Watch Friday Night Lights (${tag}) p1`);
    await expect(marks(win)).toHaveText(["Friday", "p1"]);
    await expect(chip(win, "due")).not.toHaveText("No date");

    // Choosing a value by hand turns the words that had set it into text.
    await choose(win, "priority", "P2");
    await expect(marks(win)).toHaveText(["Friday"]);
    // "No date" is how a date's words are kept as text.
    await chip(win, "due").click();
    await page.getByRole("button", { name: "None", exact: true }).click();
    await expect(chip(win, "due")).toHaveText("No date");
    await expect(marks(win)).toHaveCount(0);

    // Words typed later do not overwrite a field set by hand; a schedule is never read.
    await title.press(LINE_END);
    await title.pressSequentially(" p3 tomorrow every monday #garden");
    await expect(marks(win)).toHaveText(["#garden"]);
    await expect(chip(win, "priority")).toHaveText("P2");
    await expect(chip(win, "due")).toHaveText("No date");
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Home › Garden");

    await title.press("Enter");
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    const kept = `Watch Friday Night Lights (${tag}) p1 p3 tomorrow every monday`;
    expect(await read(world, refIn(page))).toMatchObject({
      title: kept,
      priority: 2,
      under: "Home/Garden",
    });
    expect((await read(world, refIn(page))).due).toBeUndefined();
    // The fields set by hand went with it: the next task's words are read again.
    const made = taskWindow(page, refIn(page));
    await made.locator('[data-part="window-close"]').click();
    await expect(made).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(title).toHaveValue("");
    await title.fill("Rake the leaves p1");
    await expect(chip(win, "priority")).toHaveText("P1");
  });

  test("choosing the value a field already shows is the person's choice too, kept over a reload", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    const title = win.locator('[data-part="new-title"]');
    // None chosen before any words: a priority typed later stays text.
    await choose(win, "priority", "None");
    await title.fill(`Review P1 incident (${tag}) p2`);
    await expect(marks(win)).toHaveCount(0);
    await expect(chip(win, "priority")).toHaveText("No priority");
    await win.locator('[data-part="new-discard"]').click();
    await expect(title).toHaveValue("");

    // P1 chosen while the words already say P1: the words stay in the title.
    await title.fill(`Review P1 incident (${tag})`);
    await expect(marks(win)).toHaveText(["P1"]);
    await choose(win, "priority", "P1");
    await expect(marks(win)).toHaveCount(0);
    await page.reload();
    await expect(title).toHaveValue(`Review P1 incident (${tag})`, { timeout: SLOW_MS });
    await expect(marks(win)).toHaveCount(0);
    await expect(chip(win, "priority")).toHaveText("P1");
    await title.press("Enter");
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    expect(await read(world, refIn(page))).toMatchObject({
      title: `Review P1 incident (${tag})`,
      priority: 1,
    });
  });

  test("a name read in the title adds its field after the others, which stay where they are", async ({
    page,
    world,
  }) => {
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const win = newWindow(page);
    const title = win.locator('[data-part="new-title"]');
    const fields = [
      chip(win, "priority"),
      chip(win, "effort"),
      chip(win, "due"),
      win.locator('[data-part="new-star"]'),
    ];
    const boxes = async () => {
      const all = await Promise.all(
        [chip(win, "status"), ...fields].map((field) => field.boundingBox()),
      );
      return all.map((box) => ({ x: box?.x ?? 0, y: box?.y ?? 0, w: box?.width ?? 0 }));
    };
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await page.locator('[data-part="top-new"]').click();
      await title.fill("Ask about the fence paint");
      const [status, ...before] = await boxes();
      await title.fill("Ask about the fence paint @Sam");
      await expect(win.locator('[data-part="new-blocked"]')).toHaveValue("Sam");
      const [statusNow, ...after] = await boxes();
      // Each stays on its row; one beside the status moves only by its word, Open to Blocked.
      const grew = (statusNow?.w ?? 0) - (status?.w ?? 0);
      after.forEach((box, k) => {
        const was = before[k] ?? box;
        expect(box.y, `row at ${String(width)} px`).toBe(was.y);
        const x = was.y === status?.y ? was.x + grew : was.x;
        expect(box.x, `place at ${String(width)} px`).toBeCloseTo(x, 0);
      });
      await win.locator('[data-part="new-discard"]').click();
      await page.keyboard.press("Escape");
      await expect(win).toHaveCount(0);
    }
  });
});

test.describe("[A7.3.12.new-task.e2e.suggest] The new task's title suggests projects after #, as the quick add does", () => {
  test("two letters and Enter take the marked project and the next Enter adds; Escape closes the list for that word only; the arrows move the mark and Tab takes it; a later #word and a project chosen by hand offer none", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    await page.locator('[data-part="top-new"]').click();
    const win = newWindow(page);
    const title = win.locator('[data-part="new-title"]');
    const list = win.getByRole("listbox", { name: "Projects" });
    const options = list.getByRole("option");
    const marked = list.locator("[data-marked]");

    await title.pressSequentially(`Prune the roses (${tag}) #ga`);
    await expect(marked).toHaveText("#garden");
    await expect(title).toHaveAttribute(
      "aria-activedescendant",
      (await marked.getAttribute("id")) ?? "",
    );
    await title.press("Enter");
    await expect(title).toHaveValue(`Prune the roses (${tag}) #garden `);
    await expect(list).toHaveCount(0);
    await expect(marks(win)).toHaveText(["#garden"]);
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Home › Garden");
    await expect(title).toBeFocused();
    await title.press("Enter");
    await expect(page).toHaveURL(/\?task=/u, { timeout: SLOW_MS });
    expect(await read(world, refIn(page))).toMatchObject({
      title: `Prune the roses (${tag})`,
      under: "Home/Garden",
    });
    const made = taskWindow(page, refIn(page));
    await made.locator('[data-part="window-close"]').click();
    await expect(made).toHaveCount(0);

    // Escape closes the list before the window, for that word only: the next letter, or one
    // taken back, offers it again with the first marked.
    await page.locator('[data-part="top-new"]').click();
    await title.pressSequentially("Tie up the beans #");
    await expect(options.first()).toHaveAttribute("data-marked", "true");
    await title.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("data-marked", "true");
    await title.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(win).toBeVisible();
    await title.pressSequentially("h");
    await expect(options.first()).toHaveAttribute("data-marked", "true");
    await title.press("Backspace");
    await expect(options.first()).toHaveAttribute("data-marked", "true");

    // The arrows move the mark and Tab takes it; a later `#word` stays text, so it offers nothing.
    await title.press("ArrowDown");
    const second = (await options.nth(1).textContent()) ?? "";
    await title.press("Tab");
    await expect(title).toHaveValue(`Tie up the beans ${second} `);
    await expect(title).toBeFocused();
    await title.pressSequentially("#l");
    await expect(list).toHaveCount(0);
    await win.locator('[data-part="new-discard"]').click();

    // A project chosen by hand keeps `#words` as text: none is offered.
    await win.getByRole("button", { name: "Project, Inbox" }).click();
    await page.keyboard.type("Lumen");
    await page.keyboard.press("Enter");
    await expect(win.locator('[data-part="window-path"]')).toHaveText("Lumen");
    await title.focus();
    await title.pressSequentially("Book the hall #ga");
    await expect(marks(win)).toHaveCount(0);
    await expect(list).toHaveCount(0);
    await title.press("Escape");
    await expect(win).toHaveCount(0);
  });
});

test.describe("[A7.3.12.new-task.e2e.screens] The new task's window in both themes", () => {
  test("empty, written with shortcuts and suggesting projects, at 1,440 and 390 px: axe clean, nothing sideways, the title at the text's edge, also a trashed task's, the list inside the window", async ({
    page,
    world,
  }) => {
    await eachTheme(world, async (theme) => {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await home(page, world);
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
        await page.locator('[data-part="top-new"]').click();
        const win = newWindow(page);
        await expect(win.locator('[data-part="new-title"]')).toBeFocused();
        await picture(page, `new-task-${theme}-${String(width)}.png`);
        await win.locator('[data-part="new-brief"]').fill("Beans by the fence");
        await win.locator('[data-part="new-description"]').fill("Measure the beds first.");
        // Last, so the title has the keys, its shortcuts read and marked.
        await win.locator('[data-part="new-title"]').fill("Plan the garden beds fri p2 #garden");
        await expect(marks(win)).toHaveText(["fri", "p2", "#garden"]);
        expect(await axeFound(page)).toEqual([]);
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(sideways, `sideways at ${String(width)} px`).toBeLessThanOrEqual(0);
        // The title starts where the description does: no gutter is kept for a check box.
        const [typed, described] = await Promise.all(
          ["new-title", "new-description"].map(
            async (part) => (await win.locator(`[data-part="${part}"]`).boundingBox())?.x ?? 0,
          ),
        );
        expect(typed, `the title's edge at ${String(width)} px`).toBe(described);
        await picture(page, `new-task-written-${theme}-${String(width)}.png`);
        // The projects a `#word` can name stand under the title, inside the window.
        const title = win.locator('[data-part="new-title"]');
        await title.fill("Plan the garden beds fri p2 #l");
        const list = win.getByRole("listbox", { name: "Projects" });
        await expect(list).toBeVisible();
        expect(await axeFound(page)).toEqual([]);
        const [field, shown, frame] = await Promise.all(
          [title, list, win].map(async (box) => (await box.boundingBox()) ?? undefined),
        );
        expect(shown?.y ?? 0).toBeGreaterThan((field?.y ?? 0) + (field?.height ?? 0));
        expect((shown?.x ?? 0) + (shown?.width ?? 0)).toBeLessThanOrEqual(
          (frame?.x ?? 0) + (frame?.width ?? 0),
        );
        expect((shown?.y ?? 0) + (shown?.height ?? 0)).toBeLessThanOrEqual(
          (frame?.y ?? 0) + (frame?.height ?? 0),
        );
        await picture(page, `new-task-suggest-${theme}-${String(width)}.png`);
        await win.locator('[data-part="new-discard"]').click();
        await page.keyboard.press("Escape");
        await expect(win).toHaveCount(0);
      }
    });
    // A task in the Trash has no check box either: its title starts where its text does.
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [{ title: "Screens: a task in the Trash", under: "home" }],
    })) as { tasks: readonly { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    const status = (await world.op(world.mira.id, "space.status", {})) as { as_of: string };
    await world.op(world.mira.id, "task.delete", { tasks: [ref], base: status.as_of });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${world.origin}/s/${world.mira.id}/task/${ref}`);
    const trashed = taskWindow(page, ref);
    await expect(trashed.locator('[data-part="in-trash"]')).toBeVisible({ timeout: SLOW_MS });
    const [heading, text] = await trashed.evaluate((frame) => {
      const left = (part: string, inset: boolean) => {
        const box = frame.querySelector(`[data-part="${part}"]`);
        if (box === null) throw new Error(`no ${part}`);
        const pad = inset ? Number.parseFloat(getComputedStyle(box).paddingLeft) : 0;
        return box.getBoundingClientRect().left + pad;
      };
      return [left("window-heading", false), left("window-main", true)];
    });
    expect(heading, "the trashed task's title edge at 390 px").toBe(text);
  });
});

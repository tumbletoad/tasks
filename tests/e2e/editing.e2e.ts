// Field editing, check-off, the toast, undo and redo end to end, in Chromium and Firefox against the real service process with fixture data.
//
// Verify line: by keyboard alone, edit due, priority and effort, check off, undo, redo; an
// agent-only field starts a composer request. Also: an undo refused because an agent changed the
// title since the person's edit, "Apply mine" when it changed while the person's editor was open,
// axe in both themes with the date popover and a toast open, and the screenshots at 1,440 and 390 px.
// Dates are relative to the day the test runs, as the service's are.
import { expect, type Locator, type Page } from "@playwright/test";
import { day, onOneDay } from "./days.ts";
import { test } from "./fixture.ts";
import {
  eachTheme,
  taskWindow,
  axeFound,
  chip,
  choose,
  picture,
  promptField,
  quickAdd,
  showsSpace,
  signIn,
  violations,
  watchViolations,
  expectWords,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

interface Digest {
  readonly as_of: string;
  readonly task: {
    readonly lifecycle: string;
    readonly priority: number;
    readonly effort?: string;
    readonly due?: string;
    /** Present while the task is in the Trash. */
    readonly deleted?: unknown;
  };
}

async function addTasks(world: World, drafts: Record<string, unknown>[]): Promise<string[]> {
  const added = (await world.op(world.mira.id, "task.add", { tasks: drafts })) as Added;
  return added.tasks.map((task) => task.ref);
}

const read = async (world: World, ref: string): Promise<Digest> =>
  (await world.op(world.mira.id, "task.get", { task: ref })) as Digest;

/** An agent's edit, with the base of a fresh read: it changes what the person sees. */
async function agentSets(world: World, ref: string, set: Record<string, unknown>): Promise<void> {
  const { as_of } = await read(world, ref);
  await world.op(world.mira.id, "task.update", { task: ref, set, base: as_of }, "agent");
}

type Facts = Partial<Pick<Digest["task"], "priority" | "effort" | "due">>;

/** How a card's Try again names each fact. */
const FACT_WORDS = { priority: "the priority", effort: "the effort", due: "the due date" } as const;

/**
 * Each fact chosen on the card `body` reaches the service, or the card says it was not saved and
 * one Try again, by keyboard, sends it. A page that stalls for longer than it waits for an answer
 * moves an edit queued behind that answer to "Not saved", as it should; a fact that is neither
 * saved nor said to be fails here, and so does a Try again that does not send it.
 */
async function savedOrTriedAgain(
  page: Page,
  body: Locator,
  world: World,
  ref: string,
  want: Facts,
): Promise<void> {
  const fields = Object.keys(want) as (keyof Facts)[];
  const tryAgain = (field: keyof Facts) =>
    body.getByRole("button", { name: `Try again: ${FACT_WORDS[field]}` });
  let notSaved: (keyof Facts)[] = [];
  await expect
    .poll(
      async () => {
        const { task } = await read(world, ref);
        const left = fields.filter((field) => task[field] !== want[field]);
        const said = await Promise.all(left.map((field) => tryAgain(field).isVisible()));
        notSaved = left.filter((_, i) => said[i]);
        return left.filter((_, i) => !said[i]);
      },
      { message: "facts neither saved nor said to be not saved", timeout: SLOW_MS },
    )
    .toEqual([]);
  for (const field of notSaved) {
    await tryAgain(field).focus();
    await page.keyboard.press("Enter");
  }
  await expect
    .poll(
      async () => {
        const { task } = await read(world, ref);
        return Object.fromEntries(fields.map((field) => [field, task[field]]));
      },
      { timeout: SLOW_MS },
    )
    .toEqual(want);
}

const rowOf = (page: Page, ref: string) => page.locator(`main li[data-task="${ref}"]`);
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const thing = (page: Page) => page.locator('[data-part="toast-thing"]');
const toastAction = (page: Page) => page.locator('[data-part="toast-action"]');
const toastButton = (page: Page, name: string) => toastAction(page).filter({ hasText: name });

/** Presses Tab until focus is in `target`, at most `max` times. */
async function tabInto(page: Page, target: Locator, max = 30): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    if (await target.evaluate((e) => e.contains(document.activeElement))) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the control");
}

async function openArea(page: Page, world: World, name: string): Promise<void> {
  await signIn(page, world, `/s/${world.mira.id}/today`);
  await showsSpace(page, world.mira.name);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: new RegExp(`^${name}, `) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/s/${world.mira.id}/project/[a-z0-9_]+$`));
}

test.describe("[A7.3.12.m5-08.e2e.flow] Edit due, priority and effort, check off, undo and redo, by keyboard alone", () => {
  test("the facts change at once with no toast, the check-off leaves at once, F6, Undo and Redo side by side, Ctrl+Z and Ctrl+Shift+Z, and a priority chosen after a check-off is the first Ctrl+Z takes back", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [ref, next, third] = await addTasks(world, [
      { title: `Order the bookshelf (${tag})`, under: "home" },
      { title: `Return the drill (${tag})`, under: "home" },
      { title: `Fix the gate latch (${tag})`, under: "home" },
    ]);
    if (ref === undefined || next === undefined || third === undefined) {
      throw new Error("the tasks were not added");
    }
    await watchViolations(page);
    await openArea(page, world, "Home");
    const row = rowOf(page, ref);
    const title = row.locator('[data-part="title"]');
    await title.focus();
    await page.keyboard.press("Enter");
    const body = taskWindow(page, ref);
    await expect(body).toBeVisible();

    // Empty facts are chips that say so: no priority, no effort, no date.
    const priority = chip(body, "priority");
    const effort = chip(body, "effort");
    await expect(priority).toHaveText("No priority");
    await expect(effort).toHaveText("No effort");
    const due = chip(body, "due");
    await expect(due).toHaveText("No date");

    // Priority: Tab to the chip, Enter opens its choices on the current one, the keys move, Enter
    // chooses. It shows at once, and focus is back on the chip.
    await tabInto(page, priority);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "None" })).toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(priority).toHaveText("P2");
    await expect(priority).toBeFocused();
    // A priority shows on its chip and needs no toast.
    await expect(toast(page)).toHaveCount(0);

    // Effort: L, the fourth of the default levels.
    await tabInto(page, effort);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(effort).toHaveText("L");

    // Due: the pill opens the popover with its field focused; "+3d" previews, Enter applies, and
    // focus comes back to the pill.
    await onOneDay(async (today) => {
      await tabInto(page, due);
      await page.keyboard.press("Enter");
      const field = page.locator('[data-part="due-field"]');
      await expect(field).toBeFocused();
      await page.keyboard.type("nonsense");
      await expect(page.locator('[data-part="due-preview"]')).toHaveText("Not a date");
      await page.keyboard.press("Enter");
      await expect(field).toBeVisible();
      await field.fill("+3d");
      await expect(page.locator('[data-part="due-preview"]')).not.toHaveText("Not a date");
      await page.keyboard.press("Enter");
      await expect(field).toHaveCount(0);
      await expect(due).toBeFocused();
      await expect(due).not.toHaveText("No date");
      // The service has all three, the date three days from today.
      await savedOrTriedAgain(page, body, world, ref, {
        priority: 2,
        effort: "L",
        due: day(3, today.start).iso,
      });
    });
    // And a reload shows them.
    await page.reload();
    await expect(priority).toHaveText("P2", { timeout: SLOW_MS });
    await expect(effort).toHaveText("L");
    // Escape closes the window, and focus is back on the task's row.
    await page.keyboard.press("Escape");
    await expect(body).toBeHidden();
    await expect(title).toBeFocused();

    // Check off by keyboard: the box fills, focus moves on to the next row, the row leaves at once,
    // and the toast offers Undo.
    await title.focus();
    await page.keyboard.press("Shift+Tab");
    const check = row.locator('[data-part="check"]');
    await expect(check).toBeFocused();
    await page.keyboard.press("Space");
    await expect(toast(page)).toHaveText("Checked off");
    await expect(toastAction(page)).toHaveText("Undo");
    await expect(page.locator("[data-list] [data-part='title']:focus")).toHaveCount(1);
    await expect(row).toHaveCount(0);
    await expect.poll(async () => (await read(world, ref)).task.lifecycle).toBe("completed");
    await bothWidths(page, "done-toast");

    // F6 reaches the toast's Undo at once: the row is open again where it was, and the toast
    // offers Undo and Redo side by side, Undo with nothing older to take back.
    await page.keyboard.press("F6");
    await expect(toastAction(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(toast(page)).toHaveText("Reopened");
    await expect(thing(page)).toHaveText(`Order the bookshelf (${tag})`);
    await expect(toastAction(page)).toHaveText(["Undo", "Redo"]);
    await expect(toastButton(page, "Undo")).toBeDisabled();
    await expect(toastButton(page, "Redo")).toBeEnabled();
    await expect(check).not.toBeChecked({ timeout: SLOW_MS });
    await expect.poll(async () => (await read(world, ref)).task.lifecycle).toBe("active");
    await expect(row).not.toHaveAttribute("data-done", "true");
    // Focus went back to where F6 took it from.
    await expect(page.locator("[data-list] [data-part='title']:focus")).toHaveCount(1);
    await bothWidths(page, "undone-with-redo");

    // The toast's Redo checks it off again: the row leaves, and the toast offers Undo.
    await toastButton(page, "Redo").click();
    await expect(toast(page)).toHaveText("Checked off");
    await expect(thing(page)).toHaveText(`Order the bookshelf (${tag})`);
    await expect(toastButton(page, "Undo")).toBeEnabled();
    await expect.poll(async () => (await read(world, ref)).task.lifecycle).toBe("completed");
    await expect(rowOf(page, ref)).toHaveCount(0, { timeout: SLOW_MS });

    // Ctrl+Z undoes it again, and Ctrl+Shift+Z redoes it.
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(rowOf(page, ref)).toBeVisible({ timeout: SLOW_MS });
    await expect.poll(async () => (await read(world, ref)).task.lifecycle).toBe("active");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(toast(page)).toHaveText("Checked off");
    await expect(thing(page)).toHaveText(`Order the bookshelf (${tag})`);
    await expect.poll(async () => (await read(world, ref)).task.lifecycle).toBe("completed");
    // The rows below move up once the redone check-off has left: the next press waits for that.
    await expect(rowOf(page, ref)).toHaveCount(0, { timeout: SLOW_MS });

    // A priority chosen after a check-off is the newer step: the check-off's toast keeps its words
    // and loses its Undo, the first Ctrl+Z puts back the priority and says so, the next reopens.
    const other = rowOf(page, next);
    await other.locator('[data-part="check"]').click();
    await expect(toast(page)).toHaveText("Checked off");
    await expect(thing(page)).toHaveText(`Return the drill (${tag})`);
    await expect.poll(async () => (await read(world, next)).task.lifecycle).toBe("completed");
    // The rows below move up once the checked-off one has left: the next click waits for that.
    await expect(other).toHaveCount(0);
    const thirdTitle = rowOf(page, third).locator('[data-part="title"]');
    await thirdTitle.focus();
    await page.keyboard.press("Enter");
    await expect(taskWindow(page, third)).toBeVisible();
    await choose(taskWindow(page, third), "priority", "P1");
    await expect(chip(taskWindow(page, third), "priority")).toHaveText("P1");
    await expect(toast(page)).toHaveText("Checked off");
    await expect(toastAction(page)).toHaveCount(0);
    await bothWidths(page, "done-toast-after-a-priority");
    await expect.poll(async () => (await read(world, third)).task.priority).toBe(1);
    await page.keyboard.press("Escape");
    await expect(taskWindow(page, third)).toBeHidden();
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast(page)).toHaveText("Put back the priority");
    await expect(thing(page)).toHaveText(`Fix the gate latch (${tag})`);
    await bothWidths(page, "priority-put-back");
    await expect.poll(async () => (await read(world, third)).task.priority).not.toBe(1);
    expect((await read(world, next)).task.lifecycle).toBe("completed");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await read(world, next)).task.lifecycle).toBe("active");
    expect(await violations(page)).toEqual([]);
  });
});

/** The page now at 1,440 and 390 px wide, for the pull request, and back to 1,440. */
async function bothWidths(page: Page, name: string): Promise<void> {
  // A menu or a window that is closing still fades: the picture shows where it settles.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
        .map((a) => a.finished.catch(() => a)),
    ),
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await picture(page, `${name}-${String(width)}.png`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("[A7.3.12.m5-08.e2e.conflict] Undo and Apply mine: an agent changed the same field", () => {
  test("undo after an agent's change is kept, says who changed the task and leaves the agent's value; an edit over a change made while the popover was open offers Apply mine", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const first = day(5).iso;
    const [ref] = await addTasks(world, [
      { title: `Renew the parking permit (${tag})`, under: "home", due: first },
    ]);
    if (ref === undefined) throw new Error("the task was not added");
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const body = taskWindow(page, ref);
    await expect(body).toBeVisible({ timeout: SLOW_MS });
    const due = body.locator('[data-part="due"]');

    // The person renames the task; then an agent renames it again.
    const titleOf = async () =>
      ((await read(world, ref)).task as unknown as { title: string }).title;
    const mine = `Renew the parking permit online (${tag})`;
    await body.locator('[data-part="window-title"]').click();
    await body.locator('[data-part="title-edit"]').fill(mine);
    await page.keyboard.press("Enter");
    await expect.poll(titleOf).toBe(mine);
    const agents = `Renew the parking permit at the desk (${tag})`;
    await agentSets(world, ref, { title: agents });
    await expect.poll(titleOf).toBe(agents);

    // Undo: the title is the agent's now, so nothing is overwritten. The toast says who changed
    // which task, with nothing to choose: the person sets the value on the task if they want.
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast(page)).toContainText("Not undone: ");
    await expect(toast(page)).toHaveText(
      new RegExp(`.+ changed ${ref} since, so it stays as it is$`, "u"),
    );
    await expect(toastAction(page)).toHaveCount(0);
    await bothWidths(page, "undo-refused");
    expect(await titleOf()).toBe(agents);

    // The popover takes its base when it opens: an agent's change while it is open is shown there,
    // and the person's pick is a conflict that keeps their value one click away.
    await onOneDay(async (today, attempt) => {
      await due.click();
      await expect(page.locator('[data-part="due-field"]')).toBeFocused();
      // Another day on each attempt: the same one again would change nothing.
      const later = day(11 + attempt).iso;
      await agentSets(world, ref, { due: later });
      await expect(page.locator('[data-part="remote"]')).toContainText("Changed by", {
        timeout: SLOW_MS,
      });
      await page.getByRole("button", { name: "In a week" }).click();
      const unsaved = body.locator('[data-part="unsaved"]');
      await expect(unsaved).toContainText("just now", { timeout: SLOW_MS });
      expect((await read(world, ref)).task.due).toBe(later);
      await unsaved.locator('[data-part="apply-mine"]').click();
      await expect
        .poll(async () => (await read(world, ref)).task.due)
        .toBe(day(7, today.start).iso);
      await expect(unsaved).toHaveCount(0);
    });
  });
});

/** Counts the undo and redo requests the page sends. */
function historyCalls(page: Page): () => number {
  let n = 0;
  page.on("request", (request) => {
    if (/\/api\/v1\/op\/history\.(undo|redo)$/u.test(request.url())) n += 1;
  });
  return () => n;
}

test.describe("[A5.3.12.e2e.undo-quick-add] Ctrl+Z right after quick add takes back the new task; in words the person deleted, it brings them back", () => {
  test("type, Enter, Ctrl+Z with the focus still in the emptied field: the task goes to the Trash, and Ctrl+Shift+Z brings it back", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const title = `Order the lamps (${tag})`;
    await openArea(page, world, "Home");
    const field = await quickAdd(page);
    await field.fill(title);
    await field.press("Enter");
    const row = page.locator("main li[data-task]").filter({ hasText: title });
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast(page)).toHaveText("Moved to the Trash");
    await expect(thing(page)).toHaveText(title);
    await expect(row).toHaveCount(0, { timeout: SLOW_MS });
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(toast(page)).toHaveText("Restored");
    await expect(row).toBeVisible({ timeout: SLOW_MS });
  });

  test.describe("the field's own undo", () => {
    test.skip(
      ({ browserName }) => browserName === "webkit",
      "Playwright's WebKit runs no text box's own undo for a pressed Cmd+Z, on any page",
    );

    test("type, Enter, type again, delete it, Ctrl+Z: the words are back and the task stays", async ({
      page,
      world,
    }) => {
      const tag = test.info().project.name;
      const title = `Order the light bulbs (${tag})`;
      await openArea(page, world, "Home");
      const field = await quickAdd(page);
      await field.fill(title);
      await field.press("Enter");
      const row = page.locator("main li[data-task]").filter({ hasText: title });
      await expect(row).toBeVisible({ timeout: SLOW_MS });
      await expect(field).toHaveValue("");
      const calls = historyCalls(page);
      await page.keyboard.type("Fix the gate");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await expect(field).toHaveValue("");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(field).toHaveValue("Fix the gate");
      await expect(row).toBeVisible();
      expect(calls()).toBe(0);
    });

    test("type, select all, delete, Ctrl+Z: the words are back and no task changed", async ({
      page,
      world,
    }) => {
      await openArea(page, world, "Home");
      const calls = historyCalls(page);
      const field = await quickAdd(page);
      await field.click();
      await page.keyboard.type("Call the plumber about the boiler");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Delete");
      await expect(field).toHaveValue("");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(field).toHaveValue("Call the plumber about the boiler");
      expect(calls()).toBe(0);
    });
  });
});

test.describe("[A5.3.12.e2e.redo-passed-over] Redo of a step an agent added to since is refused, and the next Redo brings back the step behind it", () => {
  test("Redo after an agent's note on a task taken out of the Trash says who changed which task and keeps the task; the next Redo brings back the title", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [removed, edited] = await addTasks(world, [
      { title: `Return the library books (${tag})`, under: "home" },
      { title: `Order the printer ink (${tag})`, under: "home" },
    ]);
    if (removed === undefined || edited === undefined) throw new Error("the tasks were not added");
    const titleOf = async () =>
      ((await read(world, edited)).task as unknown as { title: string }).title;
    await openArea(page, world, "Home");
    // Two steps in the page: a task to the Trash, then a title.
    await rowOf(page, removed).locator('[data-part="title"]').focus();
    await page.keyboard.press("Delete");
    await expect.poll(async () => (await read(world, removed)).task.deleted).toBeDefined();
    const renamed = `Order the printer ink and paper (${tag})`;
    await rowOf(page, edited).locator('[data-part="title"]').focus();
    await page.keyboard.press("F2");
    await taskWindow(page, edited).locator('[data-part="title-edit"]').fill(renamed);
    await page.keyboard.press("Enter");
    await expect.poll(titleOf).toBe(renamed);
    // Both undone, newest first.
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(titleOf).not.toBe(renamed);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await read(world, removed)).task.deleted).toBeUndefined();
    await world.op(
      world.mira.id,
      "entry.add",
      { task: removed, kind: "note", text: "Fixture note: renewed online instead." },
      "agent",
    );

    // Redo would move the task, note and all, to the Trash: kept, naming who changed which task,
    // with nothing to choose.
    const changed = new RegExp(`.+ changed ${removed} since, so it stays as it is$`, "u");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(toast(page)).toContainText("Not redone: ");
    await expect(toast(page)).toHaveText(changed);
    await expect(toastAction(page)).toHaveCount(0);
    expect((await read(world, removed)).task.deleted).toBeUndefined();
    await bothWidths(page, "redo-refused");

    // The next Redo brings back the title behind it.
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(toast(page)).toHaveText("Set the title again");
    await expect(thing(page)).toHaveText(`Order the printer ink (${tag})`);
    await expect.poll(titleOf).toBe(renamed);
    expect((await read(world, removed)).task.deleted).toBeUndefined();
  });
});

test.describe("[A7.3.12.m5-08.e2e.ask] An agent-only field starts a request in the composer", () => {
  test("a click on the description or the brief puts its request in the composer, after what was there, and the draft stays", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [ref] = await addTasks(world, [
      {
        title: `Write the clinic newsletter (${tag})`,
        brief: "Draft the December issue",
        under: "lumen",
        description: "The clinic wants **two** pages, with the new opening hours.",
      },
    ]);
    if (ref === undefined) throw new Error("the task was not added");
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const row = taskWindow(page, ref);
    const composer = promptField(row);
    await expect(composer).toBeVisible({ timeout: SLOW_MS });
    await row.locator('[data-part="context"]').click();
    await expect(composer).toBeFocused();
    await expectWords(composer, "Change the description: ");
    await page.keyboard.type("add the holiday hours");
    await row.locator('[data-part="summary"]').click();
    await expectWords(
      composer,
      "Change the description: add the holiday hours\nChange the brief: ",
    );
    // Nothing was sent, and the draft survives a reload.
    await page.reload();
    await expectWords(
      composer,
      "Change the description: add the holiday hours\nChange the brief: ",
      { timeout: SLOW_MS },
    );
  });
});

test.describe("[A5.3.11.e2e.unanswered] An undo that gets no answer does not hold later edits", () => {
  test("Ctrl+Z whose request is lost: the star clicked after it goes out once the page has learned the undo's outcome, and the undo takes back the title, not the star", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [ref, other] = await addTasks(world, [
      { title: `Book the boiler service (${tag})`, under: "home" },
      { title: `Sort the tax papers (${tag})`, under: "home" },
    ]);
    if (ref === undefined || other === undefined) throw new Error("the tasks were not added");
    await openArea(page, world, "Home");
    const row = rowOf(page, ref);
    const titleOf = async () =>
      ((await read(world, ref)).task as unknown as { title: string }).title;
    const before = await titleOf();
    await row.locator('[data-part="title"]').focus();
    await page.keyboard.press("F2");
    await taskWindow(page, ref)
      .locator('[data-part="title-edit"]')
      .fill(`Book the boiler service early (${tag})`);
    await page.keyboard.press("Enter");
    await expect.poll(titleOf).not.toBe(before);
    await page.keyboard.press("Escape");
    await expect(taskWindow(page, ref)).toBeHidden();

    // The first undo request never reaches the service (a connection that went away); a request
    // sent again goes through.
    let held = 0;
    await page.route("**/api/v1/op/history.undo", async (route) => {
      held += 1;
      if (held === 1) return;
      await route.continue();
    });
    await page.locator("main").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => held).toBe(1);
    // The person stars another task: it shows at once, and waits for the undo.
    const star = rowOf(page, other).locator('[data-part="star"]');
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    // The page asks for the undo's outcome by its ID, sends it again, and then the star.
    await expect(toast(page)).toHaveText("Put back the title", {
      timeout: SLOW_MS,
    });
    await expect(thing(page)).toHaveText(`Book the boiler service (${tag})`);
    await expect
      .poll(async () => (await read(world, other)).task as unknown as { focus: unknown })
      .toMatchObject({ focus: true });
    expect(await titleOf()).toBe(before);
    expect(held).toBe(2);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});

test.describe("[A5.3.11.e2e.finished-title] A title typed while the task is finished elsewhere stays with the person", () => {
  test("the typed title shows with Copy and Discard, no Try again, and reopened the task takes it", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [ref] = await addTasks(world, [
      { title: `Renew the library card (${tag})`, under: "home" },
    ]);
    if (ref === undefined) throw new Error("the task was not added");
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    await showsSpace(page, world.mira.name);
    const row = taskWindow(page, ref);
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    const title = row.locator('[data-part="window-title"]');
    await title.focus();
    await page.keyboard.press("F2");
    const field = row.locator('[data-part="title-edit"]');
    await expect(field).toBeFocused();
    await field.fill(`Renew the library card online (${tag})`);
    // Finished in another window while the person types.
    await world.op(world.mira.id, "task.finish", {
      task: ref,
      base: (await read(world, ref)).as_of,
    });
    await expect(row.locator('[data-part="lifecycle"]')).toHaveText("Status, Checked off", {
      timeout: SLOW_MS,
    });
    await page.keyboard.press("Enter");
    const line = row.locator('[data-part="unsaved"]');
    await expect(line).toHaveAttribute("data-reason", "finished");
    await expect(line.locator('[data-part="unsaved-value"]')).toHaveText(
      `Renew the library card online (${tag})`,
    );
    await expect(line.locator('[data-part="copy-mine"]')).toBeVisible();
    await expect(line.locator('[data-part="keep-theirs"]')).toBeVisible();
    await expect(line.locator('[data-part="apply-mine"]')).toHaveCount(0);
    await row.scrollIntoViewIfNeeded();
    await picture(page, "finished-title.png");

    // Reopened, the line offers Try again, which saves it.
    await world.op(world.mira.id, "task.reopen", {
      task: ref,
      reason: "Not done yet",
      base: (await read(world, ref)).as_of,
    });
    await expect(line).toHaveAttribute("data-reason", "failed", { timeout: SLOW_MS });
    await line.locator('[data-part="apply-mine"]').click();
    await expect
      .poll(async () => (await read(world, ref)).task as unknown as { title: string })
      .toMatchObject({ title: `Renew the library card online (${tag})` });
    await expect(line).toHaveCount(0);
  });
});

test.describe("[A7.3.12.m5-08.e2e.screens] Editing in both themes: screenshots and axe", () => {
  test("Sumi and Washi at 1,440 px and 390 px, with the date popover and a toast, axe clean", async ({
    browser,
    world,
  }) => {
    const tag = `${test.info().project.name}-edit-screens`;
    const [ref] = await addTasks(world, [
      {
        title: `Plan the team offsite (${tag})`,
        brief: "Pick a venue and two dates",
        under: "lumen/lumen-portal",
        priority: 2,
        effort: "M",
        due: day(4).iso,
        status: "blocked",
        blocked_on: "Ana Reyes",
        inbox: false,
      },
    ]);
    if (ref === undefined) throw new Error("the task was not added");
    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
        await showsSpace(page, world.mira.name);
        const row = taskWindow(page, ref);
        await expect(row).toBeVisible({ timeout: SLOW_MS });
        // A toast with its action, then the date popover open over the window.
        await row.locator('[data-part="window-title"]').click();
        // Another title in each theme, so each one changes it.
        await row
          .locator('[data-part="title-edit"]')
          .fill(`Plan the team offsite in ${theme} (${tag})`);
        await page.keyboard.press("Enter");
        await expect(toastAction(page)).toHaveText("Undo");
        await row.locator('[data-part="due"]').click();
        await expect(page.locator('[data-part="due-field"]')).toBeFocused();
        await row.scrollIntoViewIfNeeded();
        await picture(page, `editing-${theme}-1440.png`);

        // The popover is portalled to the body, outside the landmarks, as a dialog of its own:
        // axe's region rule (content inside landmarks) does not apply to it.
        const found = await axeFound(page, undefined, { region: { enabled: false } });
        expect(found, `axe in ${theme}`).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(page.locator('[data-part="due-field"]')).toHaveCount(0);

        await page.setViewportSize({ width: 390, height: 900 });
        await row.scrollIntoViewIfNeeded();
        const scroll = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
        await picture(page, `editing-${theme}-390.png`);
        await chip(row, "due").click();
        const field = page.locator('[data-part="due-field"]');
        await expect(field).toBeFocused();
        // The popover fits the narrow window: inside it, nothing to scroll sideways.
        const popover = page.locator('[role="dialog"]', { has: field });
        await expect(popover).toBeInViewport();
        const box = await popover.boundingBox();
        expect(box === null ? -1 : box.x + box.width).toBeLessThanOrEqual(390);
        await picture(page, `editing-${theme}-390-popover.png`);
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("[A5.3.11.e2e.row-base] A row's button changes the task as its row shows it", () => {
  test("an Inbox row held under focus after an agent moved the task to Blocked: its Move to Open overwrites nothing and says who changed it", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const [ref] = await addTasks(world, [
      { title: `Sort the scanned receipts (${tag})`, inbox: true },
    ]);
    if (ref === undefined) throw new Error("the task was not added");
    await signIn(page, world, `/s/${world.mira.id}/inbox`);
    await showsSpace(page, world.mira.name);
    const row = rowOf(page, ref);
    const title = row.locator('[data-part="title"]');
    await title.focus();
    await agentSets(world, ref, { status: "blocked", inbox: false });
    // Held under focus, the row stays as the person saw it, with its Move to Open, whether or not
    // the feed brought the agent's change yet: either way the click is a change of what it shows.
    await row.locator('[data-part="move"]').click();
    await expect(toast(page)).toContainText(" changed ", { timeout: SLOW_MS });
    const now = (await read(world, ref)) as unknown as { task: { status: string; inbox: boolean } };
    expect(now.task).toMatchObject({ status: "blocked", inbox: false });
    await picture(page, "row-held-conflict-1440.png");
    await page.setViewportSize({ width: 390, height: 900 });
    await picture(page, "row-held-conflict-390.png");
  });
});

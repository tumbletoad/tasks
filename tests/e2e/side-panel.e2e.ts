// The side panel: tasks kept beside the list as tabs. The ways in (a click with the command key,
// its Enter, the row's menu, the top bar's button and keys), the tabs, a window over the main view
// with the panel lit beside it, Dock and "Open as a window", the narrow window where the panel
// takes the view's place, and nothing typed lost on the way.
// Pictures in Sumi and Washi at 1,920 and 1,280 px and a narrow window. Made-up text.
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  atRest,
  controlsAt,
  eachTheme,
  expectWords,
  inWindow,
  picture,
  promptField,
  showsSpace,
  signIn,
  taskWindow,
  threadDrawn,
  violations,
  watchViolations,
} from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

type Tree = TreeSpace & SpaceInfo;

function treeOf(world: World): Tree {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

const panel = (page: Page): Locator => page.locator("aside[data-panel]");
const tabs = (page: Page): Locator => panel(page).locator('[data-part="panel-tab"]');
const tab = (page: Page, ref: string): Locator =>
  panel(page).locator(`[data-part="panel-tab"][data-tab="${ref}"]`);
const shownTask = (page: Page, ref: string): Locator =>
  panel(page).locator(`[data-part="panel-task"][data-ref="${ref}"]`);
const title = (page: Page, ref: string): Locator =>
  page.locator(`main li[data-task="${ref}"] [data-part="title"]`);
const toggle = (page: Page): Locator => page.locator('[data-part="panel-toggle"]');
const heading = (scope: Locator): Locator => scope.locator('[data-part="window-heading"]');

/** The worktop's list, signed in, at `width` by 900 px. */
async function worktop(page: Page, world: World, width: number): Promise<Tree> {
  const tree = treeOf(world);
  await page.setViewportSize({ width, height: 900 });
  await signIn(page, world, `/s/${tree.id}/project/${tree.worktop.id}`);
  await showsSpace(page, tree.name);
  await expect(title(page, tree.measure.ref)).toBeVisible({ timeout: SLOW_MS });
  return tree;
}

/** A task of this test's own in Worktop, or under `parent`: the tree's tasks stay as they are. */
async function ownTask(world: World, tree: Tree, name: string, parent?: string): Promise<string> {
  const added = (await world.op(tree.id, "task.add", {
    tasks: [{ title: name, under: parent ?? tree.worktop.id }],
  })) as { tasks: readonly { ref: string }[] };
  const ref = added.tasks[0]?.ref;
  if (ref === undefined) throw new Error("the task was not added");
  return ref;
}

/** Opens `ref` in the panel with a click on its title, the command key held. */
async function intoPanel(page: Page, ref: string): Promise<Locator> {
  await title(page, ref).click({ modifiers: ["ControlOrMeta"] });
  const shown = shownTask(page, ref);
  await expect(shown).toBeVisible({ timeout: SLOW_MS });
  await threadDrawn(shown);
  return shown;
}

/** Whether the open window's dim covers the middle of `target`. */
async function dimmed(page: Page, target: Locator): Promise<boolean> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("not drawn");
  return page.evaluate(
    ([x, y]) => {
      const dialog = document.querySelector('[data-part="window-dialog"]');
      const hit = document.elementFromPoint(x ?? 0, y ?? 0);
      return dialog !== null && hit !== null && hit !== dialog && hit.contains(dialog);
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
}

/** Whether a press at the middle of `target` is the page's in the app's window, not a drag of it. */
async function pressable(page: Page, target: Locator): Promise<boolean> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("not drawn");
  return atPoint(page, box.x + box.width / 2, box.y + box.height / 2);
}

/** Whether a press at `x`, `y` is the page's: the drag region is the grip's less what is taken out. */
async function atPoint(page: Page, x: number, y: number): Promise<boolean> {
  return page.evaluate(
    ({ px, py }) =>
      [...document.querySelectorAll("*")].some((element) => {
        if (getComputedStyle(element).getPropertyValue("-webkit-app-region") !== "no-drag") {
          return false;
        }
        const rect = element.getBoundingClientRect();
        return px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom;
      }),
    { px: x, py: y },
  );
}

/** Types `text` into the prompt field of `scope`, unsent. */
async function typeNote(scope: Locator, text: string): Promise<void> {
  const field = promptField(scope);
  await field.click();
  await field.pressSequentially(text);
  await expectWords(field, text);
}

/** Pictures of the page in both themes at each width, at rest. */
async function pictures(
  page: Page,
  world: World,
  name: string,
  widths: readonly number[],
): Promise<void> {
  await eachTheme(world, async (theme) => {
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme, { timeout: SLOW_MS });
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await atRest(page);
      await picture(page, `${name}-${theme}-${String(width)}.png`);
    }
  });
}

test.describe("[A7.3.12.panel.e2e] the side panel keeps tasks beside the list", () => {
  test("a click with the command key, its Enter and the row's menu open a task beside the list with the focus kept on the row; a second is a tab beside it, never twice; a reload finds them", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = await worktop(page, world, 1920);
    await expect(panel(page)).toHaveCount(0);
    await intoPanel(page, tree.measure.ref);
    await expect(panel(page)).toHaveAttribute("data-panel", "beside");
    await expect(title(page, tree.measure.ref)).toBeFocused();
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);

    // Its Enter: the focus stays on the row.
    await title(page, tree.quote.ref).focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(shownTask(page, tree.quote.ref)).toBeVisible({ timeout: SLOW_MS });
    await expect(title(page, tree.quote.ref)).toBeFocused();
    await expect(tabs(page)).toHaveCount(2);
    await expect(tab(page, tree.quote.ref)).toHaveAttribute("data-shown", "true");

    // The row's menu, second after Open; a task already there is shown, not added again.
    await title(page, tree.measure.ref).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in the side panel" }).click();
    await expect(tabs(page)).toHaveCount(2);
    await expect(tab(page, tree.measure.ref)).toHaveAttribute("data-shown", "true");
    await expect(shownTask(page, tree.measure.ref)).toBeVisible();

    await pictures(page, world, "panel", [1920, 1280]);
    await page.setViewportSize({ width: 1920, height: 900 });

    await page.reload();
    await expect(shownTask(page, tree.measure.ref)).toBeVisible({ timeout: SLOW_MS });
    await expect(tabs(page)).toHaveCount(2);
    expect(await violations(page)).toEqual([]);
  });

  test("a window stands over the main view with the panel lit beside it, and a click in the panel closes it; a plain click on the shown tab's task answers in its tab, and Escape gives the focus back to the list", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = await worktop(page, world, 1920);
    await intoPanel(page, tree.measure.ref);

    await title(page, tree.quote.ref).click();
    const window = taskWindow(page, tree.quote.ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await threadDrawn(window);
    // The window and its dim end at the panel's divider: the window is centred in the main view.
    const aside = await panel(page).boundingBox();
    const dialog = await window.boundingBox();
    if (aside === null || dialog === null) throw new Error("not drawn");
    expect(dialog.x + dialog.width).toBeLessThan(aside.x);
    const dim = await page.evaluate(() => {
      const over = document.querySelector('[data-part="window-dialog"]')?.closest("[data-rac]");
      return over === null || over === undefined
        ? Number.NaN
        : over.parentElement?.getBoundingClientRect().right;
    });
    expect(Math.round(dim ?? Number.NaN)).toBeLessThanOrEqual(Math.round(aside.x) + 1);
    await pictures(page, world, "panel-window", [1920, 1280]);
    await page.setViewportSize({ width: 1920, height: 900 });

    // Under the window the panel is inert: the click is the pointer's, where the panel stands.
    const inPanel = await heading(shownTask(page, tree.measure.ref)).boundingBox();
    if (inPanel === null) throw new Error("not drawn");
    await page.mouse.click(inPanel.x + 4, inPanel.y + inPanel.height / 2);
    await expect(window).toHaveCount(0);

    // The top bar is the page's, under the dim at every width; the panel's buttons stay lit. A
    // click on the dimmed New task button is a click outside: the window closes, nothing opens.
    await title(page, tree.quote.ref).click();
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    for (const width of [1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await dimmed(page, page.locator('[data-part="top-new"]'))).toBe(true);
      expect(await dimmed(page, page.locator("header input").first())).toBe(true);
      expect(await dimmed(page, toggle(page))).toBe(false);
      expect(await dimmed(page, page.locator('[data-part="panel-wide"]'))).toBe(false);
    }
    const newTask = await page.locator('[data-part="top-new"]').boundingBox();
    if (newTask === null) throw new Error("not drawn");
    await page.mouse.click(newTask.x + newTask.width / 2, newTask.y + newTask.height / 2);
    await expect(window).toHaveCount(0);
    await expect(page.locator('[data-part="new-title"]')).toHaveCount(0);

    // The shown tab's task: no window, its tab answers and the focus goes into it.
    await title(page, tree.measure.ref).click();
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);
    await expect(tab(page, tree.measure.ref).locator("[data-pulse]")).toHaveCount(1);
    await expect(heading(shownTask(page, tree.measure.ref))).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator('main li[data-task] [data-part="title"]:focus')).toHaveCount(1);
    await expect(panel(page)).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });

  test("nothing typed is lost by a tab switch, a hide, Dock or Open as a window, and each takes the focus along", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = await worktop(page, world, 1920);
    const quote = await ownTask(world, tree, "Ask the joiner about the corner");
    const mark = await ownTask(world, tree, "Mark the sink cut-out");
    await expect(title(page, mark)).toBeVisible({ timeout: SLOW_MS });

    // Dock: from the window to the panel, with what was typed.
    await title(page, quote).click();
    const window = taskWindow(page, quote);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await threadDrawn(window);
    await typeNote(window, "Ask about the corner");
    await window.locator('[data-part="window-dock"]').click();
    await expect(window).toHaveCount(0);
    const docked = shownTask(page, quote);
    await expect(docked).toBeVisible({ timeout: SLOW_MS });
    await expectWords(promptField(docked), "Ask about the corner");
    await expect(heading(docked)).toBeFocused();

    // A tab switch, with a new subtask's title half typed in the other tab.
    const measure = await intoPanel(page, mark);
    await measure.locator('[data-part="step-add"]').click();
    await page.keyboard.type("Buy a spirit level");
    await tab(page, quote).locator('[role="tab"]').click();
    await expectWords(promptField(docked), "Ask about the corner");
    await tab(page, mark).locator('[role="tab"]').click();
    await expect(measure.getByRole("textbox", { name: /subtask/i })).toHaveValue(
      "Buy a spirit level",
    );
    // A new page's title in one tab, the brief's editor open in the other.
    await measure.locator('[data-part="new-page"]').click();
    await page.keyboard.type("Oak offcuts");
    await tab(page, quote).locator('[role="tab"]').click();
    await docked.locator('[data-part="add-summary"]').click();
    await page.keyboard.type("Two fitters by Friday");
    await tab(page, mark).locator('[role="tab"]').click();
    await expect(measure.locator('[data-part="new-page-title"]')).toHaveValue("Oak offcuts");
    await expect(measure.getByRole("textbox", { name: /subtask/i })).toHaveValue(
      "Buy a spirit level",
    );
    await tab(page, quote).locator('[role="tab"]').click();
    // The brief's editor closed with the switch, and saved what was typed in it.
    await expect(docked.locator('[data-part="summary"]')).toHaveText("Two fitters by Friday", {
      timeout: SLOW_MS,
    });

    // A note that waits above the box for its file shows in its tab, also after a switch.
    await tab(page, mark).locator('[role="tab"]').click();
    await page.route("**/api/v1/files/upload", (route) => route.abort("connectionreset"));
    await typeNote(measure, "The scans");
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      measure.locator('[data-part="attach"]').click(),
    ]);
    await chooser.setFiles([
      { name: "scan-1.txt", mimeType: "text/plain", buffer: Buffer.from("page one") },
    ]);
    await promptField(measure).press("Enter");
    await expectWords(promptField(measure), "");
    const waiting = measure.locator('[data-part="unsent-note"]').filter({ hasText: "The scans" });
    await expect(waiting.locator('[data-part="bar-file-waits"]')).toHaveText(
      /^scan-1\.txt was not uploaded\./u,
    );
    await tab(page, quote).locator('[role="tab"]').click();
    await tab(page, mark).locator('[role="tab"]').click();
    await expect(waiting.locator('[data-part="bar-file-waits"]')).toHaveText(
      /^scan-1\.txt was not uploaded\./u,
    );
    await page.unroute("**/api/v1/files/upload");

    // A hide: the panel's button, and back.
    await tab(page, quote).locator('[role="tab"]').click();
    await toggle(page).click();
    await expect(panel(page)).toHaveCount(0);
    await toggle(page).click();
    await expectWords(promptField(shownTask(page, quote)), "Ask about the corner");

    // Open as a window: the tab goes, the window has what was typed and the focus.
    await shownTask(page, quote).locator('[data-part="window-undock"]').click();
    await expect(tab(page, quote)).toHaveCount(0);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await expectWords(promptField(window), "Ask about the corner");
    await expect(window.locator(":focus")).toHaveCount(1);
    expect(await violations(page)).toEqual([]);
  });

  test("the keys show, hide and maximise it; empty it says how to fill it; in the main view's place Escape and the key give the list back with the focus; in a narrow window going to a view or a reload puts it away", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = await worktop(page, world, 1920);

    // The top field stands where it stood, with the panel empty and with a tab in it.
    const field = page.locator("header input").first();
    const placeOf = async () => {
      const box = await field.boundingBox();
      return box === null ? undefined : { x: Math.round(box.x), width: Math.round(box.width) };
    };
    const before = await placeOf();
    await page.keyboard.press("ControlOrMeta+Alt+b");
    await expect(panel(page).locator('[data-part="panel-empty"]')).toBeVisible();
    expect(await placeOf()).toEqual(before);
    await expect(panel(page).locator('[data-part="panel-body"]')).toBeFocused();
    await expect(page.locator('[data-part="panel-wide"]')).toHaveCount(0);
    await pictures(page, world, "panel-empty", [1920, 1280]);
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.keyboard.press("ControlOrMeta+Alt+b");
    await expect(panel(page)).toHaveCount(0);

    await intoPanel(page, tree.measure.ref);
    await expect(page.locator('[data-part="panel-wide"]')).toBeVisible();
    expect(await placeOf()).toEqual(before);
    // With the system's controls at the row's end (Windows' 138 px, made up): centred on the row
    // where there is room, giving way where there is not, and still when the slot loses a button.
    const centre = async (selector: string) => {
      const box = await page.locator(selector).first().boundingBox();
      return box === null ? Number.NaN : Math.round(box.x + box.width / 2);
    };
    for (const width of [1920, 1100]) {
      await page.setViewportSize({ width, height: 900 });
      await controlsAt(page, { x: 0, width: width - 138 });
      if (width === 1920) await toggle(page).click();
      await expect(page.locator('[data-part="panel-wide"]')).toHaveCount(width === 1920 ? 0 : 1);
      const place = await placeOf();
      const slot = await page.locator('[data-slot="top-end"]').boundingBox();
      const group = await page.locator("header > div").first().boundingBox();
      if (slot === null || group === null) throw new Error("not drawn");
      expect(slot.x + slot.width).toBeLessThanOrEqual(width - 138 + 0.5);
      expect(group.x + group.width).toBeLessThanOrEqual(slot.x);
      if (width === 1920) {
        expect(
          Math.abs((await centre("header > div")) - (await centre("header"))),
        ).toBeLessThanOrEqual(1);
      }
      await toggle(page).click();
      await expect(page.locator('[data-part="panel-wide"]')).toHaveCount(width === 1920 ? 1 : 0);
      expect(await placeOf()).toEqual(place);
    }
    await toggle(page).click();
    await page.evaluate(() => {
      document.documentElement.style.removeProperty("--k-room-start");
      document.documentElement.style.removeProperty("--k-room-end");
    });
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.keyboard.press("ControlOrMeta+Alt+e");
    await expect(panel(page)).toHaveAttribute("data-panel", "cover");
    await expect(page.locator("main")).not.toBeVisible();
    // In the main view's place, hidden by its key from inside it: the focus lands in the list.
    const inList = page.locator('main li[data-task] [data-part="title"]:focus');
    await heading(shownTask(page, tree.measure.ref)).focus();
    await page.keyboard.press("ControlOrMeta+Alt+b");
    await expect(panel(page)).toHaveCount(0);
    await expect(inList).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+Alt+b");
    await expect(heading(shownTask(page, tree.measure.ref))).toBeFocused({ timeout: SLOW_MS });
    // Escape gives the list back: the panel goes beside it.
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveAttribute("data-panel", "beside");
    await expect(inList).toHaveCount(1);

    // A narrow window: the panel takes the view's place.
    await page.setViewportSize({ width: 900, height: 900 });
    await expect(panel(page)).toHaveAttribute("data-panel", "cover");
    await pictures(page, world, "panel-narrow", [900]);
    await page.setViewportSize({ width: 900, height: 900 });
    await heading(shownTask(page, tree.measure.ref)).focus();
    await page.keyboard.press("g");
    await page.keyboard.press("t");
    await expect(page).toHaveURL(/\/today/);
    await expect(panel(page)).toHaveCount(0);
    // A page that loads this narrow starts with it away; its button brings it back, and Escape
    // puts it away again with the focus in the list.
    await page.reload();
    await expect(page.locator("main li[data-task]").first()).toBeVisible({ timeout: SLOW_MS });
    await expect(toggle(page)).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await toggle(page).click();
    await expect(panel(page)).toHaveAttribute("data-panel", "cover");
    await expect(heading(shownTask(page, tree.measure.ref))).toBeFocused({ timeout: SLOW_MS });
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(inList).toHaveCount(1);
    // Where there is room again, it stands beside the list.
    await page.setViewportSize({ width: 1920, height: 900 });
    await expect(panel(page)).toHaveAttribute("data-panel", "beside");
    expect(await violations(page)).toEqual([]);
  });

  test("in the app's window the panel, its tabs' menu and its buttons take a press, the row above the panel moves the window, and over a window's dim the row's controls take a press that closes it", async ({
    page,
    tree: world,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only Chromium draws the app's window");
    await watchViolations(page);
    await page.addInitScript(inWindow);
    const tree = await worktop(page, world, 1920);
    await intoPanel(page, tree.measure.ref);
    for (const part of [
      toggle(page),
      page.locator('[data-part="panel-wide"]'),
      tab(page, tree.measure.ref).getByRole("tab"),
      tab(page, tree.measure.ref).locator('[data-part="panel-tab-close"]'),
      panel(page).locator('[role="separator"][data-side="start"]'),
    ]) {
      expect(await pressable(page, part)).toBe(true);
    }
    await tab(page, tree.measure.ref).click({ button: "right" });
    for (const entry of await page.getByRole("menuitem").all()) {
      expect(await pressable(page, entry)).toBe(true);
    }
    await page.keyboard.press("Escape");
    // The row's empty part above the panel moves the window.
    const aside = await panel(page).boundingBox();
    const wide = await page.locator('[data-part="panel-wide"]').boundingBox();
    if (aside === null || wide === null) throw new Error("not drawn");
    expect(await atPoint(page, (aside.x + wide.x) / 2, 24)).toBe(false);

    // Over a window's dim, the row's controls take the press, which closes the window.
    await title(page, tree.quote.ref).click();
    const window = taskWindow(page, tree.quote.ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    const add = page.locator('[data-part="top-new"]');
    expect(await dimmed(page, add)).toBe(true);
    expect(await pressable(page, add)).toBe(true);
    expect(await pressable(page, page.locator("header input").first())).toBe(true);
    await add.click({ force: true });
    await expect(window).toHaveCount(0);
    await expect(page.locator('[data-part="new-title"]')).toHaveCount(0);
    expect(await violations(page)).toEqual([]);
  });

  test("a link in a window follows in the window, also to the shown tab's task; Open as a window over any page stays open through a reload", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = await worktop(page, world, 1920);
    const top = await ownTask(world, tree, "Seal the worktop");
    const step = await ownTask(world, tree, "Buy a spirit level", top);
    await expect(title(page, top)).toBeVisible({ timeout: SLOW_MS });

    // The subtask docked beside the list, its parent in a window: its link follows there.
    await title(page, top).click();
    const parent = taskWindow(page, top);
    await expect(parent).toBeVisible({ timeout: SLOW_MS });
    await parent.locator('[data-part="step-open"]', { hasText: "Buy a spirit level" }).click();
    const child = taskWindow(page, step);
    await expect(child).toBeVisible({ timeout: SLOW_MS });
    await child.locator('[data-part="window-dock"]').click();
    await expect(shownTask(page, step)).toBeVisible({ timeout: SLOW_MS });
    await title(page, top).click();
    await expect(parent).toBeVisible({ timeout: SLOW_MS });
    await parent.locator('[data-part="step-open"]', { hasText: "Buy a spirit level" }).click();
    await expect(child).toBeVisible({ timeout: SLOW_MS });
    await expect(tab(page, step).locator("[data-pulse]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);

    // Over the Library, from the tab's menu.
    await page.goto(new URL(`/s/${tree.id}/library`, page.url()).href);
    await expect(tab(page, step)).toBeVisible({ timeout: SLOW_MS });
    await tab(page, step).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open as a window" }).click();
    await expect(child).toBeVisible({ timeout: SLOW_MS });
    await expect(tab(page, step)).toHaveCount(0);
    await page.reload();
    await expect(child).toBeVisible({ timeout: SLOW_MS });
    expect(new URL(page.url()).pathname).toBe(`/s/${tree.id}/library`);
    expect(await violations(page)).toEqual([]);
  });

  test("a tab's task is read as a window reads it: checked off and then moved to the Trash it offers Restore, and a read that fails says so", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = await worktop(page, world, 1920);
    const ref = await ownTask(world, tree, "Oil the oak sample");
    const shown = await intoPanel(page, ref);
    const asOf = async () =>
      ((await world.op(tree.id, "task.get", { task: ref })) as { as_of: string }).as_of;
    await world.op(tree.id, "task.finish", { task: ref, outcome: "Measured.", base: await asOf() });
    await expect(shown.locator('[data-part="reopen"]')).toBeVisible({ timeout: SLOW_MS });
    await world.op(tree.id, "task.delete", { tasks: [ref], base: await asOf() });
    await expect(shown.locator('[data-part="restore"]')).toBeVisible({ timeout: SLOW_MS });
    await expect(shown.locator('[data-part="reopen"]')).toHaveCount(0);
    await expect(tab(page, ref).locator("[data-done]")).toHaveCount(1);

    // After a reload the live rows do not hold it: its read fails, and the tab says so.
    await page.route("**/api/v1/op/task.get", (route) => route.abort());
    await page.reload();
    await expect(panel(page).locator('[data-part="panel-gone"]')).toContainText(
      "could not be read",
      { timeout: SLOW_MS },
    );
    await page.unroute("**/api/v1/op/task.get");
    // Shown again, it is read again.
    await intoPanel(page, tree.quote.ref);
    await tab(page, ref).getByRole("tab").click();
    await expect(shownTask(page, ref).locator('[data-part="restore"]')).toBeVisible({
      timeout: SLOW_MS,
    });
    expect(await violations(page)).toEqual([]);
  });

  test("a tab closes by its button, a middle click, Delete or its menu, each the focus on its row from the panel; Delete keeps it in the strip till the last; a task that is gone keeps its tab, and the shown tab is in sight", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = await worktop(page, world, 1920);
    await intoPanel(page, tree.measure.ref);
    await intoPanel(page, tree.quote.ref);
    // A middle click with the focus in the panel: the focus goes to the closed task's row.
    await heading(shownTask(page, tree.quote.ref)).focus();
    await tab(page, tree.measure.ref).click({ button: "middle" });
    await expect(tabs(page)).toHaveCount(1);
    await expect(title(page, tree.measure.ref)).toBeFocused();
    // Delete keeps the focus in the strip; after the last tab it is on that task's row.
    await intoPanel(page, tree.measure.ref);
    await tab(page, tree.measure.ref).getByRole("tab").focus();
    await page.keyboard.press("Delete");
    await expect(tab(page, tree.quote.ref).getByRole("tab")).toBeFocused();
    await page.keyboard.press("Delete");
    await expect(tabs(page)).toHaveCount(0);
    await expect(title(page, tree.quote.ref)).toBeFocused();

    await intoPanel(page, tree.quote.ref);
    await intoPanel(page, tree.measure.ref);
    await tab(page, tree.measure.ref).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close the others" }).click();
    await expect(tabs(page)).toHaveCount(1);
    await expect(tab(page, tree.measure.ref)).toBeVisible();
    await tab(page, tree.measure.ref).locator('[data-part="panel-tab-close"]').click();
    await expect(tabs(page)).toHaveCount(0);
    // As a window's Close: back on the task's row.
    await expect(title(page, tree.measure.ref)).toBeFocused();
    await expect(panel(page).locator('[data-part="panel-empty"]')).toBeVisible();

    // Tabs kept for tasks this space does not hold, more than the strip shows, and one it does.
    await page.evaluate(
      ({ space, ref }) => {
        const name = Object.keys(localStorage).find((key) => key.endsWith(`panel.${space}`));
        if (name === undefined) throw new Error("nothing kept");
        const gone = Array.from({ length: 15 }, (_, i) => ({
          kind: "task",
          ref: `G-${String(900 + i)}`,
          title: `Order the stone ${String(i + 1)}`,
        }));
        localStorage.setItem(
          name,
          JSON.stringify({
            tabs: [...gone, { kind: "task", ref, title: "Measure" }],
            shown: "G-900",
            open: true,
            wide: false,
          }),
        );
      },
      { space: tree.id, ref: tree.measure.ref },
    );
    await page.reload();
    await expect(panel(page).locator('[data-part="panel-gone"]')).toBeVisible({
      timeout: SLOW_MS,
    });
    await expect(tab(page, "G-900")).toContainText("Order the stone 1");
    await expect(tab(page, tree.measure.ref)).not.toBeInViewport();
    // Chosen from its row, the shown tab comes into sight in the strip.
    await intoPanel(page, tree.measure.ref);
    await expect(tab(page, tree.measure.ref)).toBeInViewport({ ratio: 0.9 });
    expect(await violations(page)).toEqual([]);
  });
});

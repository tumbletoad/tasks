// The side panel: tasks kept beside the list as tabs. The ways in (a click with the command key,
// its Enter, the row's menu, the top bar's button and keys), the tabs, a window in the centre of the
// page over the panel, Dock and "Open as a window", the narrow window where the panel
// takes the view's place, nothing typed lost on the way, and Activity and Agents as tabs.
// Pictures in Sumi and Washi at 1,920 and 1,280 px and a narrow window. Made-up text.
import { expect, type Locator, type Page } from "@playwright/test";
import { rmSync } from "node:fs";
import { lose, png, written } from "./files.ts";
import { test } from "./fixture.ts";
import {
  atRest,
  axeFound,
  controlsAt,
  eachTheme,
  expectWords,
  inWindow,
  openRow,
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
const tabs = (page: Page): Locator => page.locator('[data-part="panel-tab"]');
const tab = (page: Page, ref: string): Locator =>
  page.locator(`[data-part="panel-tab"][data-tab="${ref}"]`);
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

/** Whether the open window's dim covers `target`, above the window, which starts 24 px down. */
async function dimmed(page: Page, target: Locator): Promise<boolean> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("not drawn");
  return page.evaluate(
    ([x, y]) => {
      const dialog = document.querySelector('[data-part="window-dialog"]');
      const hit = document.elementFromPoint(x ?? 0, y ?? 0);
      return dialog !== null && hit !== null && hit !== dialog && hit.contains(dialog);
    },
    [box.x + box.width / 2, Math.min(box.y + box.height / 2, 16)],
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

  test("a window stands in the centre of the page with the panel dimmed under it, and a click on the panel closes it; a plain click on the shown tab's task answers in its tab, and Escape gives the focus back to the list", async ({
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
    // The window stands in the centre of the page, the panel beside the view or not, and may be
    // dragged as wide as the page allows; the dim covers the panel as it covers the side menu.
    for (const width of [1920, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(async () => {
          const box = await window.boundingBox();
          return box === null ? Number.NaN : Math.round(box.x + box.width / 2 - width / 2);
        })
        .toBe(0);
      await expect(page.getByRole("separator", { name: "Window width" })).toHaveAttribute(
        "aria-valuemax",
        String(Math.min(1400, width - 48)),
      );
      expect(await dimmed(page, panel(page))).toBe(true);
    }
    await pictures(page, world, "panel-window", [1920, 1280]);
    await page.setViewportSize({ width: 1920, height: 900 });

    // A click on the dimmed panel, past the window's end, is a click outside the window: it closes.
    const aside = await panel(page).boundingBox();
    if (aside === null) throw new Error("not drawn");
    await page.mouse.click(aside.x + aside.width - 8, aside.y + aside.height / 2);
    await expect(window).toHaveCount(0);

    // The top bar is the page's, under the dim at every width, the panel's buttons too. A click on
    // the dimmed New task button is a click outside: the window closes, nothing opens.
    await title(page, tree.quote.ref).click();
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    for (const width of [1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      // The window takes its place for the new width first.
      await expect.poll(() => dimmed(page, page.locator('[data-part="top-new"]'))).toBe(true);
      expect(await dimmed(page, page.locator("header input").first())).toBe(true);
      expect(await dimmed(page, toggle(page))).toBe(true);
      expect(await dimmed(page, page.locator('[data-part="panel-wide"]'))).toBe(true);
    }
    // Where it shows above the window: the window's top may cross the button.
    const newTask = await page.locator('[data-part="top-new"]').boundingBox();
    if (newTask === null) throw new Error("not drawn");
    await page.mouse.click(newTask.x + newTask.width / 2, newTask.y + 4);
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
    const quote = await ownTask(world, treeOf(world), "Ask the joiner about the corner");
    const mark = await ownTask(world, treeOf(world), "Mark the sink cut-out");
    await worktop(page, world, 1920);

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

    await page.keyboard.press("ControlOrMeta+Alt+b");
    await expect(panel(page).locator('[data-part="panel-empty"]')).toBeVisible();
    await expect(panel(page).locator('[data-part="panel-body"]')).toBeFocused();
    await expect(page.locator('[data-part="panel-wide"]')).toHaveCount(0);
    await pictures(page, world, "panel-empty", [1920, 1280]);
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.keyboard.press("ControlOrMeta+Alt+b");
    await expect(panel(page)).toHaveCount(0);

    await intoPanel(page, tree.measure.ref);
    await expect(page.locator('[data-part="panel-wide"]')).toBeVisible();
    // With the system's controls at the row's end (Windows' 138 px, made up): the panel's buttons
    // end before them, with the panel shown and hidden, and the field keeps clear of the buttons.
    for (const width of [1920, 1100]) {
      await page.setViewportSize({ width, height: 900 });
      await controlsAt(page, { x: 0, width: width - 138 });
      for (const shown of [true, false]) {
        if (shown !== (await panel(page).count()) > 0) await toggle(page).click();
        // Where the panel cannot stand beside the list it is the whole view already: one button.
        await expect(page.locator('[data-part="panel-wide"]')).toHaveCount(
          shown && width === 1920 ? 1 : 0,
        );
        const slot = await page.locator('[data-slot="top-end"]').boundingBox();
        const group = await page.locator("header > div").first().boundingBox();
        if (slot === null || group === null) throw new Error("not drawn");
        expect(slot.x + slot.width).toBeLessThanOrEqual(width - 138 + 0.5);
        expect(group.x + group.width).toBeLessThanOrEqual(slot.x);
      }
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

  test("in the app's window the panel, its tabs' menu and its buttons take a press, the panel's row of the title bar moves the window beside them, and over a window's dim the row's controls take a press that closes it", async ({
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
    // The panel's row of the title bar moves the window between its tabs and its buttons.
    const wide = await page.locator('[data-part="panel-wide"]').boundingBox();
    if (wide === null) throw new Error("not drawn");
    expect(await atPoint(page, wide.x - 16, 24)).toBe(false);

    // Over a window's dim, the row's controls take the press, which closes the window.
    await title(page, tree.quote.ref).click();
    const window = taskWindow(page, tree.quote.ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    const add = page.locator('[data-part="top-new"]');
    expect(await dimmed(page, add)).toBe(true);
    expect(await pressable(page, add)).toBe(true);
    expect(await pressable(page, page.locator("header input").first())).toBe(true);
    await add.click({ force: true, position: { x: 16, y: 4 } });
    await expect(window).toHaveCount(0);
    await expect(page.locator('[data-part="new-title"]')).toHaveCount(0);
    expect(await violations(page)).toEqual([]);
  });

  test("a link in a window follows in the window, also to the shown tab's task; Open as a window over any page stays open through a reload", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const top = await ownTask(world, treeOf(world), "Seal the worktop");
    const step = await ownTask(world, treeOf(world), "Buy a spirit level", top);
    const tree = await worktop(page, world, 1920);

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
    const ref = await ownTask(world, treeOf(world), "Oil the oak sample");
    const tree = await worktop(page, world, 1920);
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

  test("a tab closes by its button, a middle click, Delete or its menu, each the focus on its row from the panel; Delete keeps it in the strip till the last, with which the panel closes; a task that is gone keeps its tab, and the shown tab is in sight", async ({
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
    // As a window's Close: back on the task's row, and the panel closes with its last tab.
    await expect(title(page, tree.measure.ref)).toBeFocused();
    await expect(panel(page)).toHaveCount(0);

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
    // Chosen from its row, the shown tab comes wholly into sight in the strip, its close mark too,
    // and stays there as the window narrows.
    await intoPanel(page, tree.measure.ref);
    await expect(tab(page, tree.measure.ref)).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(tab(page, tree.measure.ref)).toBeInViewport({ ratio: 1 });
    expect(await violations(page)).toEqual([]);
  });
});

/** The widths of the side menu, the main view and the panel beside it, as they stand. */
async function split(page: Page): Promise<{ menu: number; list: number; panel: number }> {
  return page.evaluate(() => {
    const aside = document.querySelector("aside[data-panel]")?.getBoundingClientRect();
    const nav = document
      .querySelector("aside[data-panel]")
      ?.parentElement?.querySelector(":scope > nav");
    if (aside === undefined) throw new Error("no panel beside the list");
    const menu = nav === null || nav === undefined ? 0 : nav.getBoundingClientRect().width;
    return { menu, list: aside.left - menu, panel: aside.width };
  });
}

/** The order of the panel's tabs, by their references. */
const order = (page: Page): Promise<string[]> =>
  tabs(page).evaluateAll((all) => all.map((one) => one.getAttribute("data-tab") ?? ""));

/** The window `width` wide, once the page has measured it and laid itself out again. */
async function widen(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
  await page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(done));
      }),
  );
}

/** Drags the divider by `dx` CSS pixels, in steps, as a hand does. */
async function dragEdge(page: Page, dx: number): Promise<void> {
  const box = await page.getByRole("separator", { name: "Side panel width" }).boundingBox();
  if (box === null) throw new Error("no divider");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 8 });
  await page.mouse.up();
}

test.describe("[A7.3.12.panel.e2e.scroll] a tab comes back where it was scrolled to", () => {
  test("a task's tab scrolled down is found there again after another tab was shown and after the panel was hidden; a tab closed and opened again starts at its top", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const long = await ownTask(world, tree, "Write down every worktop cut-out");
    for (let i = 1; i <= 5; i += 1) {
      await world.op(tree.id, "entry.add", {
        task: long,
        kind: "note",
        text: `Cut-out ${String(i)}: measured again, 600 by 400, the corner rounded.`,
      });
    }
    await worktop(page, world, 1920);
    // A low window: the tab's window scrolls.
    await page.setViewportSize({ width: 1920, height: 520 });
    await intoPanel(page, tree.measure.ref);
    const shown = await intoPanel(page, long);
    const main = shown.locator('[data-part="window-main"]');
    await expect(main).toContainText("Cut-out 5");
    // The panel's own locators find the tab's window again each time it is drawn.
    const back = () => main.evaluate((element) => element.scrollTop);
    const top = await main.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return element.scrollTop;
    });
    expect(top).toBeGreaterThan(100);

    await tab(page, tree.measure.ref).getByRole("tab").click();
    await expect(shownTask(page, tree.measure.ref)).toBeVisible();
    await tab(page, long).getByRole("tab").click();
    await expect.poll(back).toBe(top);

    await toggle(page).click();
    await expect(panel(page)).toHaveCount(0);
    await toggle(page).click();
    await expect.poll(back).toBe(top);

    await tab(page, long).click({ button: "middle" });
    await expect(tabs(page)).toHaveCount(1);
    await intoPanel(page, long);
    await expect(main).toContainText("Cut-out 5");
    expect(await back()).toBe(0);
  });
});

test.describe("[A7.3.12.panel.e2e.width] the side panel takes half the room unless the person chose otherwise", () => {
  test("with nothing kept the panel and the main view each take half, with the side menu shown and hidden and at any width; a dragged share holds through a resize and a reload; a drag near half lands on it, the keys pass it, and a double click goes back to it", async ({
    page,
    tree: world,
  }) => {
    const tree = await worktop(page, world, 1920);
    await intoPanel(page, tree.measure.ref);
    // A width kept in pixels by an older build is no share: it is dropped.
    await page.evaluate((space) => {
      const name = Object.keys(localStorage).find((key) => key.endsWith(`panel.${space}`));
      if (name === undefined) throw new Error("nothing kept");
      localStorage.setItem(name.replace(`panel.${space}`, "panel.width"), "560");
    }, tree.id);
    await page.reload();
    await expect(shownTask(page, tree.measure.ref)).toBeVisible({ timeout: SLOW_MS });
    const even = async () => {
      await expect
        .poll(async () => {
          const { list, panel: width } = await split(page);
          return Math.abs(list - width);
        })
        .toBeLessThanOrEqual(1);
    };
    for (const width of [1920, 3440, 1600]) {
      await widen(page, width);
      await even();
    }
    await page.keyboard.press("ControlOrMeta+b");
    await expect.poll(async () => (await split(page)).menu).toBe(0);
    for (const width of [1280, 3440]) {
      await widen(page, width);
      await even();
    }
    await page.keyboard.press("ControlOrMeta+b");
    await widen(page, 1920);
    await page.mouse.move(150, 780);
    await pictures(page, world, "panel-half", [1920, 3440]);
    await widen(page, 1920);

    // A share of the person's: the same proportion in a wider window, and after a reload.
    await dragEdge(page, 240);
    const share = async () => {
      const { list, panel: width } = await split(page);
      return width / (list + width);
    };
    const chosen = await share();
    expect(chosen).toBeLessThan(0.4);
    await widen(page, 3440);
    await expect.poll(share).toBeCloseTo(chosen, 2);
    expect((await split(page)).panel).toBeGreaterThan(1000);
    await page.reload();
    await expect(shownTask(page, tree.measure.ref)).toBeVisible({ timeout: SLOW_MS });
    await expect.poll(share).toBeCloseTo(chosen, 2);
    await widen(page, 1920);

    // Back toward half: a few pixels short of it, the divider lands on it.
    const { list, panel: width } = await split(page);
    await dragEdge(page, -((list - width) / 2 - 5));
    await even();
    await widen(page, 3440);
    await even();
    await widen(page, 1920);
    // The keys step past it.
    const edge = page.getByRole("separator", { name: "Side panel width" });
    await edge.press("ArrowLeft");
    expect((await split(page)).panel - (await split(page)).list).toBeCloseTo(80, 0);
    // A double click forgets the share: half again, at any width.
    await edge.dblclick();
    await even();
    await widen(page, 2560);
    await even();
  });

  test("beside the panel a drag of the side menu's edge to the right never narrows the menu, and a key step the bounds stop keeps the panel's share", async ({
    page,
    tree: world,
  }) => {
    const tree = await worktop(page, world, 1500);
    await intoPanel(page, tree.measure.ref);
    await widen(page, 1500);
    // Where the list keeps its least width the menu gives way to the panel; dragged to the right
    // it follows the pointer, however slowly, and never the other way.
    const box = await page.getByRole("separator", { name: "Side menu width" }).boundingBox();
    if (box === null) throw new Error("no side menu edge");
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    const menus = [(await split(page)).menu];
    for (let step = 1; step <= 10; step += 1) {
      await page.mouse.move(box.x + box.width / 2 + step * 4, y);
      await widen(page, 1500);
      menus.push((await split(page)).menu);
    }
    await page.mouse.up();
    for (const [i, menu] of menus.entries()) {
      expect(menu, `after ${String(i)} steps: ${menus.join(", ")}`).toBeGreaterThanOrEqual(
        menus[i - 1] ?? menu,
      );
    }
    await page.getByRole("separator", { name: "Side menu width" }).dblclick();

    // 60% at 1,920; at 1,280 the bounds hold the panel at its most, where a key step changes
    // nothing; back at 1,920 it has its 60% again.
    await page.evaluate((space) => {
      const name = Object.keys(localStorage).find((key) => key.endsWith(`panel.${space}`));
      if (name === undefined) throw new Error("nothing kept");
      localStorage.setItem(name.replace(`panel.${space}`, "panel.width"), "0.6");
    }, tree.id);
    await page.reload();
    await expect(shownTask(page, tree.measure.ref)).toBeVisible({ timeout: SLOW_MS });
    await widen(page, 1280);
    const edge = page.getByRole("separator", { name: "Side panel width" });
    const before = (await split(page)).panel;
    await edge.press("ArrowLeft");
    expect((await split(page)).panel).toBe(before);
    await widen(page, 1920);
    const { list, panel: width } = await split(page);
    expect(width / (list + width)).toBeCloseTo(0.6, 2);
  });
});

test.describe("[A7.3.12.panel.e2e.order] the side panel's tabs are put in order by the person", () => {
  test("a tab dragged along the row takes its place there with the others making room, a short press is a click, the command key and Shift with an arrow move the focused tab, a reload keeps the order, and the middle button's press starts nothing of the browser's", async ({
    page,
    tree: world,
  }) => {
    // In the list before the page loads: a task that lands while the page shows moves the rows, and
    // the list refuses a press on a moved row so soon after (list/press.ts). The page's clock stands
    // still from here, so that a press after such a landing would be refused every time.
    const tree = treeOf(world);
    const third = await ownTask(world, tree, "Order the worktop's edge");
    await worktop(page, world, 1920);
    await page.evaluate(() => {
      const at = performance.now();
      performance.now = () => at;
    });
    await intoPanel(page, tree.measure.ref);
    await intoPanel(page, tree.quote.ref);
    await intoPanel(page, third);
    const first = tree.measure.ref;
    expect(await order(page)).toEqual([first, tree.quote.ref, third]);

    // A second browser tab on the space, showing the same tabs.
    const second = await page.context().newPage();
    await second.goto(page.url());
    await expect(tabs(second)).toHaveCount(3, { timeout: SLOW_MS });

    // Dragged past the last tab: the others move aside under the pointer, and it takes the end.
    const from = await tab(page, first).boundingBox();
    const to = await tab(page, third).boundingBox();
    if (from === null || to === null) throw new Error("not drawn");
    const y = from.y + from.height / 2;
    await page.mouse.move(from.x + from.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 40, y, { steps: 4 });
    await expect(tab(page, first)).toHaveAttribute("data-dragged", "true");
    await atRest(page);
    await picture(page.locator('[data-part="panel-tabs"]'), "panel-tab-drag-1.png");
    await page.mouse.move(to.x + to.width / 2 + 8, y, { steps: 6 });
    await atRest(page);
    await picture(page.locator('[data-part="panel-tabs"]'), "panel-tab-drag-2.png");
    const passed = await tab(page, third).boundingBox();
    expect(passed?.x ?? 0).toBeLessThan(to.x);
    await page.mouse.move(to.x + to.width, y, { steps: 2 });
    await page.mouse.up();
    await atRest(page);
    await picture(page.locator('[data-part="panel-tabs"]'), "panel-tab-drag-3.png");
    expect(await order(page)).toEqual([tree.quote.ref, third, first]);
    // Let go, the tab keeps no ring of the keyboard's focus.
    await expect(tab(page, first).locator(":focus-visible")).toHaveCount(0);
    // The drag showed nothing: the tab shown before stays shown.
    await expect(tab(page, third)).toHaveAttribute("data-shown", "true");
    // A tab shown in the second browser tab, which read the old order, keeps the new one.
    await tab(second, tree.quote.ref).getByRole("tab").click();
    await expect(tab(second, tree.quote.ref)).toHaveAttribute("data-shown", "true");
    expect(await order(second)).toEqual([tree.quote.ref, third, first]);
    await second.close();

    // A press that moves a pixel or two is a click.
    const box = await tab(page, tree.quote.ref).boundingBox();
    if (box === null) throw new Error("not drawn");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2);
    await page.mouse.up();
    await expect(tab(page, tree.quote.ref)).toHaveAttribute("data-shown", "true");
    expect(await order(page)).toEqual([tree.quote.ref, third, first]);

    // The keys move the focused tab a place, and it keeps the focus.
    await tab(page, first).getByRole("tab").focus();
    await page.keyboard.press("ControlOrMeta+Shift+ArrowLeft");
    expect(await order(page)).toEqual([tree.quote.ref, first, third]);
    await expect(tab(page, first).getByRole("tab")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+Shift+ArrowLeft");
    await page.keyboard.press("ControlOrMeta+Shift+ArrowLeft");
    expect(await order(page)).toEqual([first, tree.quote.ref, third]);

    await page.reload();
    await expect(tabs(page)).toHaveCount(3, { timeout: SLOW_MS });
    expect(await order(page)).toEqual([first, tree.quote.ref, third]);

    // The middle button's press is the tab's: no scrolling of the browser's starts on it.
    const pressed = await tab(page, third).evaluate(
      (element) =>
        !element.dispatchEvent(
          new MouseEvent("mousedown", { button: 1, buttons: 4, bubbles: true, cancelable: true }),
        ),
    );
    expect(pressed).toBe(true);
    await tab(page, third).click({ button: "middle" });
    expect(await order(page)).toEqual([first, tree.quote.ref]);
  });
});

/** The panel's body for a tab of `part` (panel-routine, panel-project, panel-page) at `ref`. */
const body = (page: Page, part: string, ref: string): Locator =>
  panel(page).locator(`[data-part="${part}"][data-ref="${ref}"]`);
const textBox = (scope: Locator): Locator => scope.locator('[data-part="text-edit"]');

/** `scope` shows `words`: saved as its text, or kept in a box still open on them. */
async function shows(scope: Locator, words: string): Promise<void> {
  await expect
    .poll(
      () =>
        scope.evaluate(
          (element, typed) =>
            element.textContent.includes(typed) ||
            [...element.querySelectorAll("textarea, input")].some(
              (field) => (field as HTMLInputElement).value === typed,
            ),
          words,
        ),
      { timeout: SLOW_MS },
    )
    .toBe(true);
}

/** A routine of this test's own in Worktop. */
async function ownRoutine(world: World, tree: Tree, name: string): Promise<string> {
  const added = (await world.op(tree.id, "task.add", {
    tasks: [{ title: name, under: tree.worktop.id, repeat: "every saturday" }],
  })) as { tasks: readonly { ref: string }[] };
  const ref = added.tasks[0]?.ref;
  if (ref === undefined) throw new Error("the routine was not added");
  return ref;
}

/** A project of this test's own in Worktop. */
async function ownProject(world: World, tree: Tree, name: string): Promise<string> {
  const made = (await world.op(tree.id, "group.manage", {
    action: "create",
    path: `${tree.worktop.id}/${name}`,
  })) as { project: { id: string } };
  return made.project.id;
}

/** Shows another tab and then `ref`'s again; hides the panel and shows it again. */
async function awayAndBack(page: Page, ref: string, other: string): Promise<void> {
  await tab(page, other).getByRole("tab").click();
  await expect(tab(page, other)).toHaveAttribute("data-shown", "true");
  await tab(page, ref).getByRole("tab").click();
  await toggle(page).click();
  await expect(panel(page)).toHaveCount(0);
  await toggle(page).click();
  await expect(tab(page, ref)).toHaveAttribute("data-shown", "true");
}

test.describe("[A7.3.12.panel.e2e.kinds] routines, projects and pages stand in the panel as tabs", () => {
  test("a routine: its row's command-key click, Enter and menu open it beside the list; a note being written stays through a tab switch, a hide and a move to a window and back; Stop repeating keeps it in its tab as a task, and one in the Trash says so", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = treeOf(world);
    const sweep = await ownRoutine(world, tree, "Sweep the porch");
    const water = await ownRoutine(world, tree, "Water the ferns");
    await page.setViewportSize({ width: 1920, height: 900 });
    await signIn(page, world, `/s/${tree.id}/routines`);
    const row = (ref: string) =>
      page
        .getByRole("main")
        .locator(`[data-part="routine"][data-ref="${ref}"] [data-part="routine-open"]`);
    await expect(row(sweep)).toBeVisible({ timeout: SLOW_MS });

    await row(sweep).click({ modifiers: ["ControlOrMeta"] });
    const shown = body(page, "panel-routine", sweep);
    await expect(shown).toBeVisible({ timeout: SLOW_MS });
    await expect(row(sweep)).toBeFocused();
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);
    // Its tab's mark is its row's: the loop.
    await expect(tab(page, sweep).getByRole("tab").locator("svg")).toHaveCount(1);
    await row(water).focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(body(page, "panel-routine", water)).toBeVisible({ timeout: SLOW_MS });
    await expect(row(water)).toBeFocused();
    await row(sweep).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in the side panel" }).click();
    await expect(tabs(page)).toHaveCount(2);
    await expect(tab(page, sweep)).toHaveAttribute("data-shown", "true");

    const words = "Fixture: the broom is in the shed";
    await typeNote(shown, words);
    await awayAndBack(page, sweep, water);
    await expectWords(promptField(shown), words);
    await shown.locator('[data-part="window-undock"]').click();
    const window = page.locator('[data-part="window-dialog"]');
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await expect(tab(page, sweep)).toHaveCount(0);
    await expectWords(promptField(window), words);
    await window.locator('[data-part="window-dock"]').click();
    await expect(window).toHaveCount(0);
    await expect(shown).toBeVisible({ timeout: SLOW_MS });
    await expectWords(promptField(shown), words);
    await pictures(page, world, "panel-routine", [1920, 1280, 900]);
    await page.setViewportSize({ width: 1920, height: 900 });

    // Stop repeating: a task again, in the same tab.
    await shown.locator('[data-part="window-menu"]').click();
    await page.locator('[data-part="routine-to-task"]').click();
    await expect(shownTask(page, sweep)).toBeVisible({ timeout: SLOW_MS });
    await expect(tabs(page)).toHaveCount(2);
    // One moved to the Trash keeps its tab, which says so.
    await tab(page, water).getByRole("tab").click();
    const other = body(page, "panel-routine", water);
    await other.locator('[data-part="window-menu"]').click();
    await page.locator('[data-part="move-to-trash"]').click();
    await expect(panel(page).locator('[data-part="panel-gone"]')).toContainText(water, {
      timeout: SLOW_MS,
    });
    expect(await violations(page)).toEqual([]);
  });

  test("a project: a link to it inside the panel opens it beside its tab; its window's Open in the side panel puts it in a tab and Open as a window takes it back; its brief written in the panel is kept through a tab switch and each move", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const own = await ownProject(world, treeOf(world), "Fixture shelf");
    const tree = await worktop(page, world, 1920);
    const task = await intoPanel(page, tree.measure.ref);
    await task
      .locator('[data-part="window-path"]')
      .getByRole("link", { name: tree.kitchen.title })
      .click();
    const kitchen = body(page, "panel-project", tree.kitchen.id);
    await expect(kitchen).toBeVisible({ timeout: SLOW_MS });
    await expect(page.locator('[data-part="window-dialog"]')).toHaveCount(0);
    await expect(tabs(page)).toHaveCount(2);
    await expect(heading(kitchen)).toBeFocused();

    await page.goto(new URL(`?project=${own}`, page.url()).href);
    const window = page.locator(`[data-part="window-dialog"][data-ref="${own}"]`);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await window.locator('[data-part="window-dock"]').click();
    await expect(window).toHaveCount(0);
    const shown = body(page, "panel-project", own);
    await expect(shown).toBeVisible({ timeout: SLOW_MS });
    await expect(tabs(page)).toHaveCount(3);
    await expect(heading(shown)).toBeFocused();

    const brief = (scope: Locator) => scope.locator('[data-part="project-brief"]');
    const words = "Fixture: oak boards, two brackets";
    await brief(shown).locator('[data-part="pen"]').click();
    await textBox(shown).fill(words);
    await awayAndBack(page, own, tree.measure.ref);
    // A save still on its way when the tab came back opens the box again on what was typed.
    await shows(shown, words);
    const more = "Fixture: oak boards, three brackets";
    if ((await textBox(shown).count()) === 0)
      await brief(shown).locator('[data-part="pen"]').click();
    await textBox(shown).fill(more);
    await shown.locator('[data-part="window-undock"]').click();
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await expect(tab(page, own)).toHaveCount(0);
    await shows(window, more);
    await window.locator('[data-part="window-dock"]').click();
    await expect(window).toHaveCount(0);
    await shows(shown, more);
    await pictures(page, world, "panel-project", [1920, 1280, 900]);
    expect(await violations(page)).toEqual([]);
  });

  test("a page: a link inside the panel opens it beside its tab, never twice, and the command key opens one from the main view; its words written in the panel are kept through a tab switch and a hide, and Open in the main view shows it there and the tab it came from again; a page made in the panel opens beside it with its pen", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = treeOf(world);
    const own = await ownTask(world, tree, "Draw the cut list");
    await world.op(tree.id, "page.write", {
      action: "create",
      on: own,
      title: "Fixture board lengths",
      brief: "The boards, longest first",
      body: "Fixture: 120 cm, 90 cm.",
    });
    await worktop(page, world, 1920);
    const task = await intoPanel(page, own);
    const link = task.locator('[data-part="knowledge-page"]', { hasText: "Fixture board lengths" });
    await link.click();
    const shown = panel(page).locator('[data-part="panel-page"]');
    await expect(shown).toBeVisible({ timeout: SLOW_MS });
    const ref = (await shown.getAttribute("data-ref")) ?? "";
    await expect(tabs(page)).toHaveCount(2);
    await expect(shown.locator('[data-part="page-heading"]')).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`/project/${tree.worktop.id}$`, "u"));
    await tab(page, own).getByRole("tab").click();
    await link.click();
    await expect(tabs(page)).toHaveCount(2);
    await expect(tab(page, ref)).toHaveAttribute("data-shown", "true");

    const words = "Fixture: 120 cm, 90 cm, 60 cm.";
    await shown.locator('[data-part="page-body"] [data-part="pen"]').click();
    await textBox(shown).fill(words);
    await awayAndBack(page, ref, own);
    await shows(shown, words);
    await pictures(page, world, "panel-page", [1920, 1280, 900]);
    await page.setViewportSize({ width: 1920, height: 900 });

    await shown.locator('[data-part="to-main"]').click();
    await expect(page).toHaveURL(new RegExp(`/page/${ref}$`, "u"), { timeout: SLOW_MS });
    await expect(tab(page, ref)).toHaveCount(0);
    await expect(tab(page, own)).toHaveAttribute("data-shown", "true");
    await shows(page.getByRole("main"), words);

    // From the main view, the command key: the main view stays where it is.
    const library = `/s/${tree.id}/project/${tree.kitchen.id}/library`;
    await page.goto(new URL(library, page.url()).href);
    const row = page.getByRole("main").locator('[data-part="page-row"]', { hasText: tree.page });
    await row.click({ modifiers: ["ControlOrMeta"], timeout: SLOW_MS });
    await expect(panel(page).locator('[data-part="panel-page"]')).toContainText(tree.page, {
      timeout: SLOW_MS,
    });
    await expect(page).toHaveURL(new RegExp(`${library}$`, "u"));

    // A page made inside the panel opens beside its task, its pen open.
    await tab(page, own).getByRole("tab").click();
    const mine = shownTask(page, own);
    await mine.locator('[data-part="new-page"]').click();
    await mine.locator('[data-part="new-page-title"]').fill("Fixture cut list");
    await mine.locator('[data-part="new-page-title"]').press("Enter");
    const made = panel(page).locator('[data-part="panel-page"]');
    await expect(made).toContainText("Fixture cut list", { timeout: SLOW_MS });
    await expect(textBox(made)).toBeFocused();
    expect(await violations(page)).toEqual([]);
  });
  test("a routine on Today opens beside the list by each of its ways, and Escape and Close give the focus back to its row", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const made = (await world.op(
      tree.id,
      "routine.manage",
      {
        action: "make",
        title: "Fixture water the ferns",
        rule: "FREQ=DAILY",
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      "user",
    )) as { routine: { ref: string } };
    const ref = made.routine.ref;
    await page.setViewportSize({ width: 1920, height: 900 });
    await signIn(page, world, `/s/${tree.id}/today`);
    const row = page
      .getByRole("main")
      .locator(`[data-part="today-routines"] [data-part="routine-open"][data-ref="${ref}"]`);
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    const shown = body(page, "panel-routine", ref);
    const window = page.locator('[data-part="window-dialog"]');
    const closeTab = async () => {
      await tab(page, ref)
        .getByRole("button", { name: /^Close/u })
        .click();
      await expect(tabs(page)).toHaveCount(0);
      await expect(row).toBeFocused();
    };

    await row.click({ modifiers: ["ControlOrMeta"] });
    await expect(shown).toBeVisible({ timeout: SLOW_MS });
    await expect(window).toHaveCount(0);
    await heading(shown).focus();
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
    await closeTab();

    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(shown).toBeVisible({ timeout: SLOW_MS });
    await expect(window).toHaveCount(0);
    await closeTab();

    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in the side panel" }).click();
    await expect(shown).toBeVisible({ timeout: SLOW_MS });
    await expect(window).toHaveCount(0);
  });

  test("a task that became a routine while its tab was not shown, or back while the page was away, shows as what it is now", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const turned = await ownTask(world, tree, "Fixture oil the hinges");
    const other = await ownTask(world, tree, "Fixture plane the door");
    await worktop(page, world, 1920);
    await intoPanel(page, turned);
    await intoPanel(page, other);
    /** Where the space is now: a change to a task that exists is made from it. */
    const base = async () =>
      ((await world.op(tree.id, "space.status", {})) as { as_of: string }).as_of;
    await world.op(tree.id, "routine.manage", {
      action: "make",
      base: await base(),
      from_task: turned,
      rule: "FREQ=DAILY",
      start: "2030-01-05",
      tz: "UTC",
    });
    await expect(tab(page, turned).getByRole("tab").locator("svg")).toHaveCount(1, {
      timeout: SLOW_MS,
    });
    await tab(page, turned).getByRole("tab").click();
    await expect(body(page, "panel-routine", turned)).toBeVisible({ timeout: SLOW_MS });

    await tab(page, other).getByRole("tab").click();
    const at = page.url();
    await page.goto("about:blank");
    await world.op(tree.id, "routine.manage", {
      action: "to_task",
      routine: turned,
      base: await base(),
    });
    await page.goto(at);
    await expect(shownTask(page, other)).toBeVisible({ timeout: SLOW_MS });
    await tab(page, turned).getByRole("tab").click();
    await expect(shownTask(page, turned)).toBeVisible({ timeout: SLOW_MS });
  });

  test("a page followed from a second task takes that task as its opener: Open in the main view shows that task's tab again", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const first = await ownTask(world, tree, "Fixture fit the hinges");
    const second = await ownTask(world, tree, "Fixture hang the door");
    const written = (await world.op(tree.id, "page.write", {
      action: "create",
      on: tree.worktop.id,
      title: "Fixture hinge sizes",
      body: "Fixture: 35 mm cups.",
    })) as { target: string };
    const ref = written.target;
    await worktop(page, world, 1920);
    const follow = async (task: string) => {
      const shown = await intoPanel(page, task);
      await shown.locator('[data-part="knowledge-above"]').click();
      await shown.locator(`[data-part="knowledge-page"][data-ref="${ref}"]`).click();
      await expect(body(page, "panel-page", ref)).toBeVisible({ timeout: SLOW_MS });
    };
    await follow(first);
    await follow(second);
    await expect(tabs(page)).toHaveCount(3);
    await body(page, "panel-page", ref).locator('[data-part="to-main"]').click();
    await expect(page).toHaveURL(new RegExp(`/page/${ref}$`, "u"), { timeout: SLOW_MS });
    await expect(tab(page, second)).toHaveAttribute("data-shown", "true");
  });

  test("in a narrow window, Open the project gives its list back, also when the list is the main view's already", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await page.setViewportSize({ width: 900, height: 900 });
    const list = `/s/${tree.id}/project/${tree.worktop.id}`;
    await signIn(page, world, list);
    await expect(title(page, tree.measure.ref)).toBeVisible({ timeout: SLOW_MS });
    await page.goto(new URL(`?project=${tree.worktop.id}`, page.url()).href);
    const window = page.locator(`[data-part="window-dialog"][data-ref="${tree.worktop.id}"]`);
    await window.locator('[data-part="window-dock"]').click({ timeout: SLOW_MS });
    const shown = body(page, "panel-project", tree.worktop.id);
    await expect(shown).toBeVisible({ timeout: SLOW_MS });
    await expect(panel(page)).toHaveAttribute("data-panel", "cover");
    await shown.locator('[data-part="project-screen"]').click();
    await expect(panel(page)).toHaveCount(0);
    await expect(title(page, tree.measure.ref)).toBeVisible();
  });
});

/** Tasks of this test's own that an agent asks about: rows in Agents and lines in Activity. */
async function asking(world: World, tree: Tree, names: readonly string[]): Promise<string[]> {
  const refs: string[] = [];
  for (const name of names) {
    const ref = await ownTask(world, tree, name);
    await world.op(
      tree.id,
      "entry.add",
      { task: ref, kind: "question", text: "Fixture: which one?" },
      "agent",
    );
    refs.push(ref);
  }
  return refs;
}

const sideMenu = (page: Page, view: string): Locator => page.locator(`nav a[data-view="${view}"]`);
const dockedTitle = (page: Page, ref: string): Locator =>
  body(page, "panel-view", "agents").locator(`li[data-task="${ref}"] [data-part="title"]`);
/**
 * Where the focus is: its pane ("panel", "main" or "elsewhere"), then the element, so that a failed
 * check of the pane says what held the focus instead.
 */
const focusAt = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const element = document.activeElement;
    const pane =
      element?.closest("aside[data-panel]") != null
        ? "panel"
        : document.getElementById("main")?.contains(element) === true
          ? "main"
          : "elsewhere";
    const part = element?.getAttribute("data-part");
    const words = (element?.getAttribute("aria-label") ?? element?.textContent ?? "").trim();
    return `${pane}: ${element?.tagName.toLowerCase() ?? "nothing"}${part == null ? "" : `[data-part="${part}"]`} "${words.slice(0, 60)}"`;
  });

test.describe("[A7.3.12.panel.views] Activity and Agents kept beside the list", () => {
  test("the side menu's command key and menu open Activity and Agents as tabs; a row or a link there opens as a tab beside them; the docked list's keys stay in it; Open in the main view shows the view there", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = treeOf(world);
    // Two tasks an agent asks about: the Agents list has rows, and Activity has lines.
    const asks = await asking(world, tree, [
      "Fixture choose the varnish",
      "Fixture order the dowels",
    ]);
    await worktop(page, world, 1920);
    const at = page.url();
    const menuItem = (view: string) => sideMenu(page, view);
    const docked = (view: string) => body(page, "panel-view", view);

    await menuItem("agents").click({ modifiers: ["ControlOrMeta"] });
    const agents = docked("agents");
    const rowOf = (ref: string) => agents.locator(`li[data-task="${ref}"] [data-part="title"]`);
    await expect(rowOf(asks[0] ?? "")).toBeVisible({ timeout: SLOW_MS });
    expect(page.url()).toBe(at);

    // The docked list's keys: j moves its own current row, and the main list's stays.
    await title(page, tree.measure.ref).focus();
    await rowOf(asks[0] ?? "").focus();
    await page.keyboard.press("j");
    await expect(rowOf(asks[1] ?? "")).toBeFocused();
    await page.keyboard.press("k");
    await expect(rowOf(asks[0] ?? "")).toBeFocused();

    // A row clicked there opens as a tab beside it.
    await rowOf(asks[0] ?? "").click();
    await expect(shownTask(page, asks[0] ?? "")).toBeVisible({ timeout: SLOW_MS });
    await expect(tabs(page)).toHaveCount(2);
    expect(page.url()).toBe(at);

    // Chosen by its key: a click first scrolls the item into view in Firefox and WebKit, also when
    // it is in view, and a scroll closes the menu.
    await menuItem("activity").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in the side panel" }).press("Enter");
    const activity = docked("activity");
    await expect(
      activity.getByRole("link", { name: /Fixture order the dowels/u }).first(),
    ).toBeVisible({
      timeout: SLOW_MS,
    });
    await expect(tabs(page)).toHaveCount(3);
    // The pointer rests where nothing lights under it.
    await page.mouse.move(150, 780);
    await pictures(page, world, "panel-activity", [1920, 1280, 900]);
    await page.setViewportSize({ width: 1920, height: 900 });
    await activity
      .getByRole("link", { name: /Fixture order the dowels/u })
      .first()
      .click();
    await expect(shownTask(page, asks[1] ?? "")).toBeVisible({ timeout: SLOW_MS });
    await expect(tabs(page)).toHaveCount(4);

    await tab(page, "agents").getByRole("tab").click();
    await pictures(page, world, "panel-agents", [1920, 1280, 900]);
    await page.setViewportSize({ width: 1920, height: 900 });
    // A view's tab has no header: Open in the main view is in its menu, by the keys here.
    await expect(agents.locator("header")).toHaveCount(0);
    await tab(page, "agents").getByRole("tab").press("Shift+F10");
    await page.getByRole("menuitem", { name: "Open in the main view" }).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/s/${tree.id}/agents$`, "u"), { timeout: SLOW_MS });
    await expect(tab(page, "agents")).toHaveCount(0);

    // Activity in the main view: a task's link takes the command key as every link to a thing does.
    await menuItem("activity").click();
    await tab(page, "activity")
      .getByRole("button", { name: /^Close/u })
      .click();
    await page
      .getByRole("main")
      .getByRole("link", { name: /Fixture choose the varnish/u })
      .first()
      .click({ modifiers: ["ControlOrMeta"] });
    await expect(tab(page, asks[0] ?? "")).toHaveAttribute("data-shown", "true", {
      timeout: SLOW_MS,
    });
    await expect(page).toHaveURL(new RegExp(`/s/${tree.id}/activity$`, "u"));
    expect(await violations(page)).toEqual([]);
  });

  test("coming back to a view's tab, also after the panel was hidden, finds the same lines in sight and the same current row", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const asks = await asking(
      world,
      tree,
      ["a", "b", "c", "d", "e", "f", "g", "h"].map((n) => `Fixture sand board ${n}`),
    );
    await worktop(page, world, 1920);
    await intoPanel(page, tree.measure.ref);
    await sideMenu(page, "agents").click({ modifiers: ["ControlOrMeta"] });
    const scroll = body(page, "panel-view", "agents").locator("[data-scroller]");
    // The view has its whole length once the monitor has answered: its "Looking" lines give way
    // to the one line without TTAM, 16 px shorter, which moves a place left at the very end.
    await expect(scroll.locator('[data-part="monitor-note"]')).toBeVisible();
    await dockedTitle(page, asks[0] ?? "").focus();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("j");
    const current =
      (await page.evaluate(() => document.activeElement?.closest("li")?.dataset["task"])) ?? "";
    await scroll.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const top = await scroll.evaluate((element) => element.scrollTop);
    expect(top).toBeGreaterThan(0);

    await tab(page, tree.measure.ref).getByRole("tab").click();
    await expect(shownTask(page, tree.measure.ref)).toBeVisible();
    await tab(page, "agents").getByRole("tab").click();
    await expect(scroll).toBeVisible();
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(top);
    await expect(dockedTitle(page, current)).toHaveAttribute("tabindex", "0");

    // And when the panel was hidden and shown again.
    await toggle(page).click();
    await expect(panel(page)).toHaveCount(0);
    await toggle(page).click();
    await expect(scroll).toBeVisible();
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(top);
    await expect(dockedTitle(page, current)).toHaveAttribute("tabindex", "0");
  });

  test("keys stay in the pane they are pressed in: j on a question's Dismiss moves in the docked list, the command key's Enter there goes into the tab it opens, each copy of a row is described by its own text, and the focus stays in the panel when its last row is checked off", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const asks = await asking(world, tree, ["Fixture cut the shims", "Fixture glue the shims"]);
    await worktop(page, world, 1920);
    await sideMenu(page, "agents").click({ modifiers: ["ControlOrMeta"] });
    const agents = body(page, "panel-view", "agents");
    const row = (ref: string) => agents.locator(`li[data-task="${ref}"]`);
    await expect(row(asks[1] ?? "")).toBeVisible({ timeout: SLOW_MS });

    // Each copy of the task has its own description.
    const described = async (title: Locator) =>
      (await title.getAttribute("aria-describedby")) ?? "";
    expect(await described(dockedTitle(page, asks[0] ?? ""))).not.toBe(
      await described(title(page, asks[0] ?? "")),
    );

    // j on Dismiss moves from its row in the docked list, never to the main list.
    await row(asks[0] ?? "")
      .locator('[data-part="dismiss-question"]')
      .focus();
    await page.keyboard.press("j");
    expect(await focusAt(page)).toMatch(/^panel: /u);
    await expect(page.locator("main li[data-task] [data-part='title']:focus")).toHaveCount(0);

    // The command key's Enter on a docked row: the focus goes into the tab it opens.
    await dockedTitle(page, asks[1] ?? "").focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    const opened = shownTask(page, asks[1] ?? "");
    await expect(opened).toBeVisible({ timeout: SLOW_MS });
    await expect.poll(() => opened.evaluate((e) => e.contains(document.activeElement))).toBe(true);

    // Every row in the docked list checked off: after the last, the focus is still in the panel.
    await tab(page, "agents").getByRole("tab").click();
    const open = agents.locator('[data-part="check"]:not(:checked)');
    await expect(open.first()).toBeVisible();
    while ((await open.count()) > 0) {
      const before = await open.count();
      await open.first().click();
      await expect(open).toHaveCount(before - 1, { timeout: SLOW_MS });
    }
    expect(await focusAt(page)).toMatch(/^panel: /u);
  });

  test("docking a view from the side menu shows the panel, also over the list and from the drawer, and closing a tab there keeps the focus in the panel until the last", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await asking(world, tree, ["Fixture fit the drawer runners"]);
    // Too narrow for both: the panel stands in the list's place.
    await worktop(page, world, 1150);
    await sideMenu(page, "agents").click({ modifiers: ["ControlOrMeta"] });
    await expect(panel(page)).toHaveAttribute("data-panel", "cover");
    await sideMenu(page, "activity").click({ modifiers: ["ControlOrMeta"] });
    await expect(panel(page)).toHaveAttribute("data-panel", "cover");
    await expect(body(page, "panel-view", "activity")).toBeVisible();

    // The × on a tab: the focus stays in the panel while a tab is left, then the list comes back.
    await tab(page, "activity")
      .getByRole("button", { name: /^Close/u })
      .click();
    await expect(body(page, "panel-view", "agents")).toBeVisible();
    await expect.poll(() => focusAt(page)).toMatch(/^panel: /u);
    await tab(page, "agents")
      .getByRole("button", { name: /^Close/u })
      .click();
    await expect(panel(page)).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() => document.getElementById("main")?.contains(document.activeElement)),
      )
      .toBe(true);

    // From the drawer's menu in a narrow window: the drawer goes and the panel shows.
    await page.setViewportSize({ width: 900, height: 900 });
    await page.getByRole("button", { name: "Side menu" }).click();
    const inDrawer = page.locator('[data-drawer] a[data-view="agents"]');
    await inDrawer.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in the side panel" }).press("Enter");
    await expect(page.locator("[data-drawer]")).toHaveCount(0);
    await expect(panel(page)).toHaveAttribute("data-panel", "cover");
    await expect(body(page, "panel-view", "agents")).toBeVisible();
  });
});

test.describe("[A7.3.12.panel.lists] Today and the other task lists kept beside a project", () => {
  test("Today docks by the side menu's command key and the Inbox by its menu, the page keeping the project's title; a question on the docked Today opens its task beside it with the focus in its note, never a window; Escape and Close there go back to the docked list, onto the task's row", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = treeOf(world);
    const asks = await asking(world, tree, ["Fixture plane the door", "Fixture hang the door"]);
    await worktop(page, world, 1440);
    const at = page.url();
    const named = await page.title();

    await sideMenu(page, "today").click({ modifiers: ["ControlOrMeta"] });
    const today = body(page, "panel-view", "today");
    const question = today
      .locator('[data-part="today-questions"]')
      .getByRole("button", { name: "Fixture plane the door" });
    await expect(question).toBeVisible({ timeout: SLOW_MS });
    expect(page.url()).toBe(at);
    expect(await page.title()).toBe(named);
    await page.mouse.move(150, 780);
    await pictures(page, world, "panel-today", [1440]);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Its question: the task beside Today, its note ready, and the main view as it was.
    await question.click();
    const asked = shownTask(page, asks[0] ?? "");
    await expect(asked).toBeVisible({ timeout: SLOW_MS });
    await expect(asked.locator('[data-part="composer"]')).toBeFocused({ timeout: SLOW_MS });
    await expect(page.locator("[data-window]")).toHaveCount(0);
    expect(page.url()).toBe(at);

    // A row of the docked list: Enter opens it beside, and Escape comes back to its row.
    await tab(page, "today").getByRole("tab").click();
    const first = today.locator("li[data-task]").first();
    const ref = (await first.getAttribute("data-task")) ?? "";
    const row = today.locator(`li[data-task="${ref}"] [data-part="title"]`);
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(heading(shownTask(page, ref))).toBeFocused({ timeout: SLOW_MS });
    await page.keyboard.press("Escape");
    await expect(tab(page, "today")).toHaveAttribute("data-shown", "true");
    await expect(row).toBeFocused();
    // Its tab closed: Today shows again, with the focus on the row.
    await page.keyboard.press("Enter");
    await expect(heading(shownTask(page, ref))).toBeFocused({ timeout: SLOW_MS });
    await tab(page, ref)
      .getByRole("button", { name: /^Close/u })
      .click();
    await expect(tab(page, "today")).toHaveAttribute("data-shown", "true");
    await expect(row).toBeFocused();

    // The Inbox by its menu, as a tab beside Today.
    await sideMenu(page, "inbox").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in the side panel" }).press("Enter");
    await expect(body(page, "panel-view", "inbox")).toBeVisible({ timeout: SLOW_MS });
    expect(page.url()).toBe(at);

    // On a phone the docked Today takes the whole view.
    await tab(page, "today").getByRole("tab").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(question).toBeVisible();
    await atRest(page);
    await picture(page, "panel-today-390.png");
    expect(await violations(page)).toEqual([]);
  });

  test("a Trash kept behind another tab sees nothing: what an agent removes meanwhile is counted in the side menu until its tab shows; Undo pressed on a toast gives the focus back to the docked list", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const removed = await ownTask(world, tree, "Fixture sweep the shavings");
    await worktop(page, world, 1440);
    await page.locator('nav [data-part="more"]').click();
    await sideMenu(page, "trash").click({ modifiers: ["ControlOrMeta"] });
    await expect(body(page, "panel-view", "trash")).toBeVisible({ timeout: SLOW_MS });
    await sideMenu(page, "today").click({ modifiers: ["ControlOrMeta"] });
    const today = body(page, "panel-view", "today");
    await expect(today.locator("li[data-task]").first()).toBeVisible({ timeout: SLOW_MS });

    // What this browser keeps as the Trash seen: the hidden Trash's rows change, and it stays.
    const seen = () =>
      page.evaluate((space): string | null => {
        const names = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
        const name = names.find((key) => key?.endsWith(`.trashSeen.${space}`) === true);
        return name == null ? null : localStorage.getItem(name);
      }, tree.id);
    const before = await seen();
    const status = (await world.op(tree.id, "space.status", {}, "agent")) as { as_of: string };
    await world.op(tree.id, "task.delete", { tasks: [removed], base: status.as_of }, "agent");
    await expect(
      body(page, "panel-view", "trash").locator(`li[data-task="${removed}"]`),
    ).toBeAttached({ timeout: SLOW_MS });
    // The effects of the render that drew the row have run by the second frame after it.
    await page.evaluate(
      () =>
        new Promise((done) => {
          requestAnimationFrame(() => requestAnimationFrame(done));
        }),
    );
    expect(await seen()).toBe(before);
    const mark = page.locator('nav [data-view="trash"] [data-mark]');
    await expect(mark).toHaveText("1", { timeout: SLOW_MS });
    await tab(page, "trash").getByRole("tab").click();
    await expect(mark).toHaveCount(0);
    await expect.poll(seen).not.toBe(before);

    // A check-off in the docked Today, and its toast's Undo by a press.
    await tab(page, "today").getByRole("tab").click();
    const row = today.locator("li[data-task]").first();
    await row.locator('[data-part="check"]').click();
    await page.locator('[data-part="toast-action"]').click();
    expect(await focusAt(page)).toMatch(/^panel: /u);
  });

  test("Escape in a finished task opened from a docked Completed goes back onto its row, also pressed as the task shows, and so does closing its tab; a link back to the tab that opened a tab keeps the way back to the main view; F2 on a docked row opens its task beside it with its title's editor", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const done = await ownTask(world, tree, "Fixture wax the lid");
    const status = (await world.op(tree.id, "space.status", {}, "agent")) as { as_of: string };
    await world.op(tree.id, "task.finish", { task: done, base: status.as_of });
    const filed = await filedTask(world, tree, "Fixture file the receipts", {
      "receipts.txt": Buffer.from("Fixture: glue, dowels, varnish.\n"),
    });
    await worktop(page, world, 1440);

    await page.locator('nav [data-part="more"]').click();
    await sideMenu(page, "completed").click({ modifiers: ["ControlOrMeta"] });
    const finished = body(page, "panel-view", "completed").locator(
      `li[data-task="${done}"] [data-part="title"]`,
    );
    await expect(finished).toBeVisible({ timeout: SLOW_MS });
    await finished.click();
    await expect(heading(shownTask(page, done))).toBeFocused({ timeout: SLOW_MS });
    await page.keyboard.press("Escape");
    await expect(tab(page, "completed")).toHaveAttribute("data-shown", "true");
    await expect(finished).toBeFocused();
    // Escape the moment the task's heading takes the focus, before the panel has re-rendered with
    // what the task's body read: the row is found all the same.
    await page.evaluate(() => {
      document.addEventListener("focusin", function early(event) {
        const at = event.target;
        if (!(at instanceof HTMLElement) || at.dataset["part"] !== "window-heading") return;
        document.removeEventListener("focusin", early);
        at.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
    });
    await finished.click();
    await expect(tab(page, "completed")).toHaveAttribute("data-shown", "true");
    await expect(finished).toBeFocused();
    // Its tab closed while the Completed is shown: back on its row too.
    await tab(page, done).locator('[data-part="panel-tab-close"]').click();
    await expect(tab(page, done)).toHaveCount(0);
    await expect(finished).toBeFocused();

    // A task from the main view, its file beside it, and the file's link back to the task.
    const opened = await intoPanel(page, filed);
    await fileChip(opened, "receipts.txt").click();
    const receipts = fileTab(page, "receipts.txt");
    await expect(receipts.locator("pre")).toBeVisible({ timeout: SLOW_MS });
    await receipts.locator('[data-part="file-owner"]').click();
    await expect(heading(shownTask(page, filed))).toBeVisible({ timeout: SLOW_MS });
    await heading(shownTask(page, filed)).focus();
    await page.keyboard.press("Escape");
    await expect(page.locator('main li[data-task] [data-part="title"]:focus')).toHaveCount(1);

    // F2 on a row of the docked Completed's neighbour, Today.
    await sideMenu(page, "today").click({ modifiers: ["ControlOrMeta"] });
    const row = body(page, "panel-view", "today").locator("li[data-task]").first();
    const ref = (await row.getAttribute("data-task")) ?? "";
    await row.locator('[data-part="title"]').focus();
    await page.keyboard.press("F2");
    await expect(shownTask(page, ref).locator('[data-part="title-edit"]')).toBeFocused({
      timeout: SLOW_MS,
    });
    await expect(page.locator("[data-window]")).toHaveCount(0);
  });
});

test.describe("[A7.3.12.panel.library] the Library and the side menu's projects beside the list", () => {
  test("the side menu docks the Library and a project by the command key and by their menu; the docked Library lays itself out by its own width, and a page opened in it opens beside it", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = treeOf(world);
    await world.op(tree.id, "page.write", {
      action: "create",
      on: "space",
      title: "Fixture tool care",
      brief: "How each tool is kept sharp, oiled and dry between jobs",
      body: "Fixture: oil the plane after each use.",
    });
    await worktop(page, world, 1440);
    const at = page.url();
    const project = (id: string) => page.locator(`nav li[data-node="${id}"] > div > a`);
    const menuEntry = (name: string) => page.getByRole("menuitem", { name, exact: true });

    // The Library, by the command key: beside the list, which stays where it is with the focus.
    await title(page, tree.measure.ref).focus();
    await sideMenu(page, "library").click({ modifiers: ["ControlOrMeta"] });
    const library = body(page, "panel-view", "library");
    const row = library.locator('[data-part="page-row"]', { hasText: "Fixture tool care" });
    await expect(row).toBeVisible({ timeout: SLOW_MS });
    expect(page.url()).toBe(at);

    // Its own width, not the window's: narrow, a page's brief stands under its title.
    const lines = async (scope: Locator) => {
      const [name, brief] = await Promise.all([
        scope.getByText("Fixture tool care", { exact: true }).boundingBox(),
        scope.getByText(/^How each tool is kept/u).boundingBox(),
      ]);
      return (brief?.y ?? 0) > (name?.y ?? 0) + 4 ? 2 : 1;
    };
    expect(await lines(row)).toBe(2);
    // Its tab names it: no heading repeats the name.
    await expect(library.getByRole("heading", { level: 1 })).toHaveCount(0);
    await page.mouse.move(150, 780);
    await pictures(page, world, "panel-library", [1440]);
    await page.setViewportSize({ width: 1440, height: 900 });
    const edge = page.getByRole("separator", { name: "Side panel width" });
    await edge.press("Home");
    await edge.blur();
    await atRest(page);
    await picture(page, "panel-library-least.png");

    // A page in it opens as a tab beside it.
    await row.click();
    const shownPage = panel(page).locator('[data-part="panel-page"]');
    await expect(shownPage).toContainText("Fixture tool care", { timeout: SLOW_MS });
    await expect(shownPage.locator('[data-part="page-heading"]')).toBeFocused();
    await expect(tabs(page)).toHaveCount(2);
    expect(page.url()).toBe(at);

    // A project: the command key, then the menu, each a tab; the menu's Open goes to its screen.
    await project(tree.kitchen.id).click({ modifiers: ["ControlOrMeta"] });
    await expect(body(page, "panel-project", tree.kitchen.id)).toBeVisible({ timeout: SLOW_MS });
    expect(page.url()).toBe(at);
    await project(tree.essays.id).click({ button: "right" });
    await expect(menuEntry("Open in the side panel")).toBeVisible();
    await atRest(page);
    await picture(page, "panel-project-menu.png");
    await menuEntry("Open in the side panel").press("Enter");
    await expect(body(page, "panel-project", tree.essays.id)).toBeVisible({ timeout: SLOW_MS });
    await expect(tabs(page)).toHaveCount(4);
    await project(tree.essays.id).press("Shift+F10");
    await menuEntry("Open").press("Enter");
    await expect(page).toHaveURL(new RegExp(`/project/${tree.essays.id}$`, "u"));

    // In the main view the same Library has room for a page on one line.
    await sideMenu(page, "library").click();
    const inMain = page
      .getByRole("main")
      .locator('[data-part="page-row"]', { hasText: "Fixture tool care" });
    await expect(inMain).toBeVisible({ timeout: SLOW_MS });
    expect(await lines(inMain)).toBe(1);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveCount(1);
    await atRest(page);
    await picture(page, "library-1440.png");
    // On a phone the Library is as narrow as the docked one.
    await toggle(page).click();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await lines(inMain)).toBe(2);
    await atRest(page);
    await picture(page, "library-390.png");
    expect(await violations(page)).toEqual([]);
  });

  test("hiding the panel and showing it again keeps what was typed in a docked view, and gives a finished task's tab the focus on its heading", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await worktop(page, world, 1440);
    await sideMenu(page, "library").click({ modifiers: ["ControlOrMeta"] });
    const library = body(page, "panel-view", "library");
    await library.locator('[data-part="add-source"]').click();
    const source = library.locator('[data-part="add-source-form"] input[name="title"]');
    await source.fill("Fixture the oak supplier's price list");
    await toggle(page).click();
    await expect(panel(page)).toHaveCount(0);
    await toggle(page).click();
    await expect(source).toHaveValue("Fixture the oak supplier's price list");

    // A finished task, which the page reads anew each time its tab is drawn.
    await page.goto(new URL(`/s/${tree.id}/completed`, page.url()).href);
    await title(page, tree.tiles.ref).click({ modifiers: ["ControlOrMeta"], timeout: SLOW_MS });
    const finished = shownTask(page, tree.tiles.ref);
    await expect(heading(finished)).toBeVisible({ timeout: SLOW_MS });
    await toggle(page).click();
    await expect(panel(page)).toHaveCount(0);
    await toggle(page).click();
    await expect(heading(finished)).toBeFocused({ timeout: SLOW_MS });
  });
});

/** The shop's notes: Markdown with a script that must stay words. */
const shopNotes = [
  "# Fixture shop notes",
  "",
  "The **bench** is oiled each Friday, the plane after each use.",
  "",
  '<script>document.title = "ran"</script>',
  "",
  "- Fixture plane",
  "- Fixture chisel",
  "",
].join("\n");
const shopLog = "09:14 Fixture the oak arrived\n09:15 Fixture the bench was cleared\n";
/** A sketch of the bench on paper: ink lines and a seal-red box. */
const benchSketch = png(480, 300, (x, y) => {
  if (
    (x > 120 && x < 360 && (y === 90 || y === 210)) ||
    ((x === 120 || x === 360) && y > 90 && y < 210)
  ) {
    return [60, 52, 44];
  }
  if (x > 200 && x < 280 && y > 130 && y < 170) return [178, 74, 58];
  return [236, 230, 216];
});

/** A task of the test's own whose note carries `files`, written for the note and removed after. */
async function filedTask(
  world: World,
  tree: Tree,
  name: string,
  files: Readonly<Record<string, Buffer>>,
): Promise<string> {
  const ref = await ownTask(world, tree, name);
  const { folder, path } = written(files);
  await world.op(tree.id, "entry.add", {
    task: ref,
    kind: "note",
    text: "Fixture the shop's files.",
    files: Object.values(path),
  });
  rmSync(folder, { recursive: true });
  return ref;
}

const fileChip = (scope: Locator, name: string): Locator =>
  scope.locator('[data-part="file"]:not([data-image])', { hasText: name });
const pictureOf = (scope: Locator, name: string): Locator =>
  scope.locator('figure[data-part="file"]', { hasText: name }).locator("button");
const fileTab = (page: Page, name: string): Locator =>
  panel(page).locator('[data-part="panel-file"]', {
    has: page.locator(`[aria-label="${name}"]`),
  });

test.describe("[A7.3.12.panel.file] a task's file reads in the side panel", () => {
  test("Markdown, text and a picture open beside the work by the command key, its Enter and the chip's menu, and by a plain click from a tab in the panel; a picture's plain click shows it large everywhere; any other file has no way in; nothing in a file runs", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = treeOf(world);
    const ref = await filedTask(world, tree, "Fixture oil the bench", {
      "shop-notes.md": Buffer.from(shopNotes),
      "shop.log": Buffer.from(shopLog),
      "fixtures.zip": Buffer.from("PK\u0005\u0006" + "\0".repeat(18), "latin1"),
      "bench.png": benchSketch,
    });
    await worktop(page, world, 1440);
    await title(page, ref).click();
    const window = taskWindow(page, ref);
    await threadDrawn(window);
    const menuEntry = (name: string) => page.getByRole("menuitem", { name, exact: true });

    // Markdown by the command key: drawn as a page's words, its script only words.
    await fileChip(window, "shop-notes.md").click({ modifiers: ["ControlOrMeta"] });
    const notes = fileTab(page, "shop-notes.md");
    await expect(notes.getByRole("heading", { name: "Fixture shop notes" })).toBeVisible({
      timeout: SLOW_MS,
    });
    await expect(notes).toContainText('<script>document.title = "ran"</script>');
    await expect(notes.locator("script")).toHaveCount(0);
    // Its path names the task it belongs to.
    await expect(notes.locator('[data-part="file-owner"]')).toHaveText("Fixture oil the bench");
    expect(await page.title()).not.toBe("ran");
    await expect(tabs(page)).toHaveCount(1);

    // Text by the command key's Enter on the focused chip.
    await fileChip(window, "shop.log").focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    const log = fileTab(page, "shop.log");
    await expect(log.locator("pre")).toHaveText(shopLog, { timeout: SLOW_MS });
    await expect(tabs(page)).toHaveCount(2);

    // A picture: a plain click shows it large; its menu, by the keys, puts it beside the work.
    await pictureOf(window, "bench.png").click();
    await expect(page.locator('[data-part="picture-view"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-part="picture-view"]')).toHaveCount(0);
    await pictureOf(window, "bench.png").press("Shift+F10");
    await expect(menuEntry("Show")).toBeVisible();
    await menuEntry("Open in the side panel").press("Enter");
    const bench = fileTab(page, "bench.png");
    await expect(bench.getByRole("img", { name: "bench.png" })).toBeVisible({ timeout: SLOW_MS });
    await expect(tabs(page)).toHaveCount(3);

    // Any other file only saves: no menu of ours, no tab.
    await fileChip(window, "fixtures.zip").press("Shift+F10");
    await expect(menuEntry("Open in the side panel")).toHaveCount(0);

    // A file's tab: Save gives the whole file under its name; its menu has no place outside.
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await tabs(page).nth(1).click();
    const saved = page.waitForEvent("download");
    await log.locator('[data-part="file-save"]').click();
    expect((await saved).suggestedFilename()).toBe("shop.log");
    await tabs(page).nth(1).click({ button: "right" });
    await expect(menuEntry("Close")).toBeVisible();
    await expect(page.locator('[data-part="menu-main"], [data-part="menu-window"]')).toHaveCount(0);
    await page.keyboard.press("Escape");

    // From the task in a tab of the panel, a plain click reads a file beside it with the focus,
    // and a picture still shows large.
    const shown = await intoPanel(page, ref);
    await tab(page, ref).click({ button: "right" });
    await menuEntry("Close the others").press("Enter");
    await expect(tabs(page)).toHaveCount(1);
    // There a chip is named for what its click does.
    await expect(fileChip(window, "shop.log")).toHaveCount(0);
    await expect(fileChip(shown, "shop.log")).toHaveAccessibleName("Open shop.log, 66 bytes");
    await fileChip(shown, "shop.log").click();
    await expect(log.locator("pre")).toHaveText(shopLog, { timeout: SLOW_MS });
    await expect(log.getByLabel("shop.log")).toBeFocused();
    await expect(tabs(page)).toHaveCount(2);
    await tabs(page).first().click();
    await pictureOf(shown, "bench.png").click();
    await expect(page.locator('[data-part="picture-view"]')).toBeVisible();
    await page.keyboard.press("Escape");
    expect(await violations(page)).toEqual([]);
  });

  test("a long file shows what draws at once and says so; a file the space lost keeps its tab and says so; each kind at the panel's least width", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const lostLog = Buffer.from("10:02 Fixture the saw was sharpened\n");
    const ref = await filedTask(world, tree, "Fixture sharpen the saw", {
      "saw-notes.md": Buffer.from(
        shopNotes + "Fixture words of the shop, written out.\n\n".repeat(6000),
      ),
      "saw.log": Buffer.from(
        "09:14 Fixture a line of the saw's log, long as most are\n".repeat(24000),
      ),
      "sharpened.log": lostLog,
      "saw.png": benchSketch,
    });
    await worktop(page, world, 1440);
    await intoPanel(page, ref);
    const shown = shownTask(page, ref);
    const edge = page.getByRole("separator", { name: "Side panel width" });
    await edge.press("Home");

    // Markdown shows its first 200 KB, text its first 1 MB, each saying so over the file.
    await fileChip(shown, "saw-notes.md").click();
    const notes = fileTab(page, "saw-notes.md");
    await expect(notes.locator('[data-part="window-ref"]')).toHaveText(
      "Markdown · the first 200 KB of 246 KB",
      { timeout: SLOW_MS },
    );
    await notes.getByLabel("saw-notes.md").evaluate((scroll) => {
      scroll.scrollTop = 0;
    });
    await tab(page, ref).click();
    await fileChip(shown, "saw.log").click();
    const log = fileTab(page, "saw.log");
    await expect(log.locator('[data-part="window-ref"]')).toHaveText(
      "Text · the first 1 MB of 1.3 MB",
      { timeout: SLOW_MS },
    );
    await tab(page, ref).click();
    await pictureOf(shown, "saw.png").click({ modifiers: ["ControlOrMeta"] });
    await expect(fileTab(page, "saw.png").getByRole("img")).toBeVisible({ timeout: SLOW_MS });

    // At the panel's least width, in both themes.
    for (const [name, kind] of [
      ["saw-notes.md", "markdown"],
      ["saw.log", "text"],
      ["saw.png", "picture"],
    ] as const) {
      await tabs(page).filter({ hasText: name }).click();
      await edge.blur();
      await pictures(page, world, `panel-file-${kind}`, [1440]);
    }

    // The space lost a file: its tab stays, through a reload, and says so.
    await tab(page, ref).click();
    await fileChip(shown, "sharpened.log").click();
    await expect(fileTab(page, "sharpened.log").locator("pre")).toBeVisible({ timeout: SLOW_MS });
    lose(world, lostLog);
    await page.reload();
    const gone = panel(page).locator('[data-part="panel-file"] [data-part="panel-gone"]');
    await expect(gone).toHaveText("sharpened.log is no longer in this space.", {
      timeout: SLOW_MS,
    });
    await expect(tabs(page).filter({ hasText: "sharpened.log" })).toHaveCount(1);
    await expect(fileTab(page, "sharpened.log").locator('[data-part="file-save"]')).toHaveCount(0);
  });

  test("a file read from a project's notes keeps its place through a tab switch and a hide, gives the focus back to its chip on Escape and Close, and its path opens the project beside it", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const { folder, path } = written({
      "fitting.log": Buffer.from(
        "09:20 Fixture the worktop was fitted, line by line\n".repeat(4000),
      ),
    });
    await world.op(tree.id, "entry.add", {
      on: tree.worktop.id,
      kind: "note",
      text: "Fixture the fitting's log.",
      files: Object.values(path),
    });
    rmSync(folder, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, world, `/s/${tree.id}/project/${tree.worktop.id}/notes`);
    await showsSpace(page, tree.name);
    const chip = fileChip(page.getByRole("main"), "fitting.log");
    await chip.click({ modifiers: ["ControlOrMeta"], timeout: SLOW_MS });
    const log = fileTab(page, "fitting.log");
    const scroll = log.getByLabel("fitting.log");
    await expect(log.locator("pre")).toBeVisible({ timeout: SLOW_MS });
    await expect(chip).toBeFocused();
    const fileTabOf = tabs(page).filter({ hasText: "fitting.log" });

    // Its place, through another tab and back, and through a hide and back.
    await scroll.evaluate((element) => {
      element.scrollTop = 20_000;
    });
    const place = await scroll.evaluate((element) => element.scrollTop);
    expect(place).toBeGreaterThan(10_000);
    await sideMenu(page, "activity").click({ modifiers: ["ControlOrMeta"] });
    await expect(body(page, "panel-view", "activity")).toBeVisible({ timeout: SLOW_MS });
    await fileTabOf.click();
    await expect(log.locator("pre")).toBeVisible();
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(place);
    await toggle(page).click();
    await expect(panel(page)).toHaveCount(0);
    await toggle(page).click();
    await expect(log.locator("pre")).toBeVisible();
    expect(await scroll.evaluate((element) => element.scrollTop)).toBe(place);

    // Escape in its tab, and its Close, give the focus back to its chip.
    await scroll.focus();
    await page.keyboard.press("Escape");
    await expect(chip).toBeFocused();
    await fileTabOf.locator('[data-part="panel-tab-close"]').click();
    await expect(fileTabOf).toHaveCount(0);
    await expect(chip).toBeFocused();

    // Its path names the project, and opens it beside the file.
    await chip.click({ modifiers: ["ControlOrMeta"] });
    await log.locator('[data-part="file-owner"]').click();
    await expect(body(page, "panel-project", tree.worktop.id)).toBeVisible({ timeout: SLOW_MS });
    await expect(fileTabOf).toHaveCount(1);
  });
});

test.describe("[A7.3.13.e2e.own-links] a link in a text to a thing of this space opens in TTasks", () => {
  test("an address of a task or a page in a note or a page's text, at another port, opens in place, beside a panel tab it stands in, and in the panel by the command key; an address of elsewhere opens a new tab", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    const tree = treeOf(world);
    const own = await ownTask(world, tree, "Fixture plane the boards");
    const other = await ownTask(world, tree, "Fixture glue the frame");
    const written = (await world.op(tree.id, "page.write", {
      action: "create",
      on: own,
      title: "Fixture glue times",
      body: `Fixture: clamp for an hour, then http://127.0.0.1:1/s/${tree.id}/task/${other}.`,
    })) as { target: string };
    const sheet = written.target;
    await world.op(tree.id, "entry.add", {
      task: own,
      kind: "note",
      text: `Fixture: the times are in [the sheet](http://localhost:2/s/${tree.id}/page/${sheet}); the maker says https://glue.example/times.`,
    });
    await worktop(page, world, 1920);
    const noteIn = (scope: Locator) =>
      scope.locator('[data-entry="note"]', { hasText: "the times are in" });

    // A plain click opens the page in place, in this browser tab.
    const window = await openRow(page, own);
    const elsewhere = noteIn(window).getByRole("link", { name: "https://glue.example/times" });
    await expect(elsewhere).toHaveAttribute("target", "_blank");
    await expect(elsewhere).toHaveAttribute("href", "https://glue.example/times");
    await noteIn(window).getByRole("link", { name: "the sheet" }).click();
    await expect(page).toHaveURL(new RegExp(`/s/${tree.id}/page/${sheet}$`, "u"), {
      timeout: SLOW_MS,
    });
    expect(page.context().pages()).toHaveLength(1);

    // The page's bare address of a task shows its reference; the command key opens it beside.
    const toOther = page.getByRole("main").getByRole("link", { name: other, exact: true });
    await toOther.click({ modifiers: ["ControlOrMeta"], timeout: SLOW_MS });
    await expect(shownTask(page, other)).toBeVisible({ timeout: SLOW_MS });
    await expect(page).toHaveURL(new RegExp(`/page/${sheet}$`, "u"));

    // Inside a panel tab, a plain click opens the page as a tab beside it.
    await page.goto(new URL(`/s/${tree.id}/project/${tree.worktop.id}`, page.url()).href);
    const task = await intoPanel(page, own);
    await noteIn(task).getByRole("link", { name: "the sheet" }).click();
    await expect(body(page, "panel-page", sheet)).toBeVisible({ timeout: SLOW_MS });
    await expect(tab(page, sheet)).toHaveAttribute("data-shown", "true");
    await expect(page).toHaveURL(new RegExp(`/project/${tree.worktop.id}$`, "u"));
    expect(page.context().pages()).toHaveLength(1);
    expect(await violations(page)).toEqual([]);
  });

  test("a bare reference the space holds links to it with its title as the tip and opens in place; another system's key and code stay text", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const own = await ownTask(world, tree, "Fixture sand the legs");
    const done = await ownTask(world, tree, "Fixture square the frame");
    const read = (await world.op(tree.id, "task.get", { task: done })) as { as_of: string };
    await world.op(tree.id, "task.finish", { task: done, base: read.as_of });
    const sheet = (
      (await world.op(tree.id, "page.write", {
        action: "create",
        on: own,
        title: "Fixture glue times",
        body: "Fixture: an hour.",
      })) as { target: string }
    ).target;
    await world.op(tree.id, "entry.add", {
      task: own,
      kind: "note",
      text: `Fixture: same cause as ${done}, times in ${sheet}; not PROJ-14, nor \`${done}\`.`,
    });
    await worktop(page, world, 1920);
    const window = await openRow(page, own);
    const note = window.locator('[data-entry="note"]', { hasText: "same cause as" });
    const toDone = note.getByRole("link", { name: done, exact: true });
    await expect(toDone).toHaveAttribute("data-tip", "Fixture square the frame", {
      timeout: SLOW_MS,
    });
    await expect(note.getByRole("link", { name: sheet, exact: true })).toHaveAttribute(
      "data-tip",
      "Fixture glue times",
    );
    await expect(note.getByRole("link")).toHaveCount(2);
    await expect(note.locator("code")).toHaveText(done);

    await toDone.click();
    await expect(taskWindow(page, done)).toBeVisible({ timeout: SLOW_MS });
    expect(page.context().pages()).toHaveLength(1);
  });

  test("pictures: a description, a note and a page full of references, and a reference's title on hover, in both themes, axe clean", async ({
    page,
    tree: world,
  }) => {
    test.setTimeout(180_000);
    const tree = treeOf(world);
    const own = await ownTask(world, tree, "Fixture fit the drawer runners");
    const done = await ownTask(world, tree, "Fixture square the carcass");
    const next = await ownTask(world, tree, "Fixture plane the drawer fronts");
    const read = (await world.op(tree.id, "task.get", { task: done })) as { as_of: string };
    await world.op(tree.id, "task.finish", { task: done, base: read.as_of });
    const sheet = (
      (await world.op(tree.id, "page.write", {
        action: "create",
        on: own,
        title: "Fixture runner clearances",
        body:
          `Fixture: the runners bind since ${done} left the carcass a hair out of square.\n\n` +
          `- ${done}: the carcass\n- ${next}: the fronts, after this\n- PROJ-212: the supplier's ticket`,
      })) as { target: string }
    ).target;
    const base = (await world.op(tree.id, "task.get", { task: own })) as { as_of: string };
    await world.op(tree.id, "task.update", {
      task: own,
      base: base.as_of,
      description: {
        mode: "replace",
        text: `Fixture: blocked by ${done}. The clearances are in ${sheet}; the supplier's ticket is PROJ-212.`,
      },
    });
    await world.op(tree.id, "entry.add", {
      task: own,
      kind: "note",
      text: `Fixture: same cause as ${done}, fixed the same way. Follow-up in ${next}, see also ${sheet}. Not PROJ-14.`,
    });
    await worktop(page, world, 1440);
    const window = await openRow(page, own);
    const note = window.locator('[data-entry="note"]', { hasText: "same cause as" });
    await expect(note.getByRole("link")).toHaveCount(3, { timeout: SLOW_MS });
    await expect(window.locator('[data-part="context"]').getByRole("link")).toHaveCount(2);
    await pictures(page, world, "ref-links-task", [1440, 390]);
    expect(await axeFound(page)).toEqual([]);

    await eachTheme(world, async (theme) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.mouse.move(0, 0);
      await note.getByRole("link", { name: done, exact: true }).hover();
      await expect(page.locator('[role="tooltip"]')).toHaveText("Fixture square the carcass", {
        timeout: SLOW_MS,
      });
      await picture(page, `ref-links-hover-${theme}-1440.png`);
    });

    await page.goto(new URL(`/s/${tree.id}/page/${sheet}`, page.url()).href);
    const body = page.locator('[data-part="page-body"]');
    await expect(body.getByRole("link")).toHaveCount(3, { timeout: SLOW_MS });
    await pictures(page, world, "ref-links-page", [1440, 390]);
    expect(await axeFound(page)).toEqual([]);
  });

  test("a link in the Preview of a page being edited opens outside, and the editor stays open with what was typed", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    const make = async (title: string) =>
      (
        (await world.op(tree.id, "page.write", {
          action: "create",
          on: tree.worktop.id,
          title,
          body: "Fixture: to be written.",
        })) as { target: string }
      ).target;
    const editing = await make("Fixture clamp order");
    const linked = await make("Fixture clamp sizes");
    await worktop(page, world, 1920);
    await page.goto(new URL(`/s/${tree.id}/page/${editing}`, page.url()).href);
    const main = page.getByRole("main");
    await main.locator('[data-part="page-body"] [data-part="pen"]').click({ timeout: SLOW_MS });
    const words = `Fixture: the sizes are in http://127.0.0.1:1/s/${tree.id}/page/${linked}`;
    await textBox(main).fill(words);
    await main.locator('[data-part="text-preview-toggle"]').click();
    const link = main.locator('[data-part="text-preview"]').getByRole("link");
    await expect(link).toHaveAttribute("target", "_blank");
    // The new tab itself is the browser's: held back here, after the page has had the click.
    await page.evaluate(() => {
      window.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
        },
        { once: true },
      );
    });
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/page/${editing}$`, "u"));
    await main.locator('[data-part="text-preview-toggle"]').click();
    await expect(textBox(main)).toHaveValue(words);
  });
});

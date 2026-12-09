// The width of the floating windows, dragged at either side edge in Chromium and Firefox: it follows
// the pointer on both sides with the window centred, stays within its bounds, is kept after a reload
// and for every such window, comes back to the usual width on a double click, moves by the keys,
// gives way to a narrow browser window without changing what is kept, and has no edge where the
// window is the whole screen or in Settings. Pictures in Sumi and Washi. Made-up text.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./fixture.ts";
import {
  axeFound,
  eachTheme,
  picture,
  showsSpace,
  signIn,
  taskWindow,
  threadDrawn,
  violations,
  watchViolations,
} from "./page.ts";
import type { TreeSpace } from "./tree.ts";
import { SLOW_MS, type SpaceInfo, type World } from "./world.ts";

const LEAST = 560;
const USUAL = 1040;
const MOST = 1400;
/** A browser window with room for the most width and its margins. */
const WIDE = { width: 1600, height: 900 } as const;

type Tree = TreeSpace & SpaceInfo;

function treeOf(world: World): Tree {
  if (world.tree === undefined) throw new Error("the world has no tree space");
  return world.tree;
}

const dialog = (page: Page): Locator => page.locator('[data-part="window-dialog"]');
const edge = (page: Page): Locator => page.getByRole("separator", { name: "Window width" });
/** The edge on the window's left, which only a pointer uses. */
const startEdge = (page: Page): Locator => dialog(page).locator('[data-side="start"]');

/** A picture of `width` by `height` pixels: a warm ground with an ink frame. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const ink = x < 8 || y < 8 || x >= width - 8 || y >= height - 8;
      rows.set(ink ? [60, 52, 44] : [236, 230, 216], y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * A task deep in the tree with what a narrow or wide window has to hold: a long title, the facts as
 * chips, a long paragraph and a wide table in its description, and a note with a picture.
 */
async function fullTask(world: World): Promise<string> {
  const tree = treeOf(world);
  const tag = test.info().project.name;
  const added = (await world.op(tree.id, "task.add", {
    tasks: [
      {
        title: `Measure the worktop against the cupboards before the stone is cut and ordered (${tag})`,
        brief: "Both ends, and the corner where the old wall leans",
        under: tree.worktop.id,
        priority: 2,
        effort: "M",
        due: "+5d",
        description:
          "The fitter needs these by Friday. Measure each run twice, from the wall to the front " +
          "edge and along the back, and mark where the old wall leans: the stone is cut from these " +
          "numbers and cannot be trimmed on site, so a few millimetres too long means a new slab.\n\n" +
          "```\n" +
          "Part       Length    Depth   Thickness  Edge   Cut-outs   Supplier    Note\n" +
          "Left run   2,410 mm  620 mm  30 mm      Eased  Sink, tap  Stoneworks  Wall leans 6 mm\n" +
          "Corner       940 mm  620 mm  30 mm      Eased  None       Stoneworks  Mitred joint\n" +
          "Right run  1,780 mm  620 mm  30 mm      Eased  Hob        Stoneworks  Check the window sill\n" +
          "```\n",
      },
    ],
  })) as { tasks: { ref: string }[] };
  const ref = added.tasks[0]?.ref ?? "";
  const folder = mkdtempSync(join(tmpdir(), "ttasks-width-"));
  try {
    const file = join(folder, "corner.png");
    writeFileSync(file, png(640, 360));
    await world.op(tree.id, "entry.add", {
      task: ref,
      kind: "note",
      text: "The corner as it stands today.",
      files: [file],
    });
  } finally {
    rmSync(folder, { recursive: true });
  }
  return ref;
}

async function openTask(page: Page, world: World, ref: string): Promise<Locator> {
  const tree = treeOf(world);
  await signIn(page, world, `/s/${tree.id}/task/${ref}`);
  await showsSpace(page, tree.name);
  const window = taskWindow(page, ref);
  await expect(window).toBeVisible({ timeout: SLOW_MS });
  await threadDrawn(window);
  return window;
}

/** The window's width as it is drawn, border included, and as its edge says it. */
async function widthIs(page: Page, width: number): Promise<void> {
  await expect(edge(page)).toHaveAttribute("aria-valuenow", String(width));
  await expect
    .poll(async () => Math.round((await dialog(page).boundingBox())?.width ?? 0) + 2)
    .toBe(width);
}

/**
 * The focus back on the window's heading and the mouse off the edges: the separator would keep the
 * focus a blur gives up, since the window holds it.
 */
async function settle(page: Page): Promise<void> {
  await dialog(page).locator('[data-part="window-heading"]').focus();
  await page.mouse.move(4, 4);
}

/**
 * The window at a bound by the keys: the least in a 1,440 px browser window, the most in one wide
 * enough to hold it. The bound and the browser window's width, for a picture's name.
 */
async function bound(page: Page, key: "Home" | "End"): Promise<string> {
  const screen = key === "End" ? WIDE : { width: 1440, height: 900 };
  await page.setViewportSize(screen);
  // The page has heard of the new size: the edge's bound follows it.
  await expect(edge(page)).toHaveAttribute(
    "aria-valuemax",
    String(Math.min(MOST, screen.width - 48)),
  );
  await edge(page).focus();
  await page.keyboard.press(key);
  await widthIs(page, key === "End" ? MOST : LEAST);
  return key === "End" ? `most-${String(WIDE.width)}` : "least-1440";
}

/** Holds `handle` and moves the pointer by `dx`, in steps as a hand moves, then lets go. */
async function drag(page: Page, handle: Locator, dx: number): Promise<void> {
  const box = await handle.boundingBox();
  if (box === null) throw new Error("The edge is not drawn.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}

test.describe("[A7.3.12.window-width.e2e] a window's width is dragged at its edges", () => {
  test("a drag at either edge moves both with the window centred, stops at the bounds, is kept after a reload and for a new task's window, and a double click brings back the usual width", async ({
    page,
    tree: world,
  }) => {
    await watchViolations(page);
    await page.setViewportSize(WIDE);
    const ref = await fullTask(world);
    const window = await openTask(page, world, ref);
    await widthIs(page, USUAL);
    const centre = async () => {
      const box = await dialog(page).boundingBox();
      return Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2);
    };
    const middle = await centre();

    await drag(page, edge(page), -60);
    await widthIs(page, USUAL - 120);
    expect(Math.abs((await centre()) - middle)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.getSelection()?.toString() ?? "")).toBe("");
    await drag(page, startEdge(page), -40);
    await widthIs(page, USUAL - 40);
    expect(Math.abs((await centre()) - middle)).toBeLessThanOrEqual(1);

    await drag(page, edge(page), -600);
    await widthIs(page, LEAST);
    // The window is as tall as before, however much its narrower column holds.
    expect(Math.round((await dialog(page).boundingBox())?.height ?? 0)).toBe(900 - 48 - 2);
    // The window's column scrolled a little: a drag keeps it where it was.
    const main = window.locator('[data-part="window-main"]');
    await main.evaluate((element) => {
      element.scrollTop = 120;
    });
    await drag(page, edge(page), 20);
    await widthIs(page, LEAST + 40);
    expect(await main.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await drag(page, startEdge(page), -600);
    await widthIs(page, MOST);
    // The window is still open: a drag that ends over the dimmed page does not close it.
    await expect(window).toBeVisible();

    await page.reload();
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await widthIs(page, MOST);

    // Every window that shares the frame opens at the kept width.
    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await page.locator('[data-part="top-new"]').click();
    await expect(dialog(page)).toHaveAttribute("data-ref", "new");
    await widthIs(page, MOST);

    await edge(page).dblclick();
    await widthIs(page, USUAL);
    await page.reload();
    await expect(dialog(page)).toBeVisible({ timeout: SLOW_MS });
    await widthIs(page, USUAL);
    expect(await violations(page)).toEqual([]);
  });

  test("the keys move the edge in steps and Home and End go to the bounds; a narrower browser window shows the window narrower and keeps the person's width, also through a drag that changes nothing or loses its edge; the whole screen and Settings have no edge; the focused edge shows in forced colours", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await page.setViewportSize(WIDE);
    await openTask(page, world, tree.rivers.ref);
    const handle = edge(page);
    await handle.focus();
    await page.keyboard.press("ArrowLeft");
    await widthIs(page, USUAL - 40);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await widthIs(page, USUAL + 40);
    await page.keyboard.press("Home");
    await widthIs(page, LEAST);
    // The narrow paddings follow the window's own width, not the browser window's.
    const inset = () =>
      dialog(page)
        .locator('[data-part="window-main"]')
        .evaluate((main) => getComputedStyle(main).paddingInlineStart);
    expect(await inset()).toBe("52px");
    await page.keyboard.press("End");
    await widthIs(page, MOST);
    expect(await inset()).toBe("56px");
    await expect(handle).toHaveAttribute("aria-valuemin", String(LEAST));
    await expect(handle).toHaveAttribute("aria-valuemax", String(MOST));
    await expect(handle).toHaveAttribute("aria-orientation", "vertical");

    // At 1,000 px the window keeps its margins, and the kept width comes back after.
    await page.setViewportSize({ width: 1000, height: 900 });
    await widthIs(page, 1000 - 48);
    await expect(handle).toHaveAttribute("aria-valuemax", String(1000 - 48));
    // A pull outward the app's window has no room for changes nothing, and keeps nothing.
    await drag(page, handle, 8);
    await widthIs(page, 1000 - 48);
    await page.setViewportSize(WIDE);
    await widthIs(page, MOST);
    await page.reload();
    await expect(handle).toBeVisible({ timeout: SLOW_MS });
    await widthIs(page, MOST);

    // The whole screen has no width to drag.
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(dialog(page)).toBeVisible();
    await expect(handle).toHaveCount(0);
    await page.setViewportSize(WIDE);
    await expect(handle).toBeVisible();
    // A drag whose edge goes as the app's window narrows to the whole screen keeps nothing.
    const box = await handle.boundingBox();
    if (box === null) throw new Error("The edge is not drawn.");
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 100, y, { steps: 4 });
    await page.setViewportSize({ width: 700, height: 900 });
    await page.mouse.move(200, y, { steps: 4 });
    await page.mouse.up();
    await page.setViewportSize(WIDE);
    await widthIs(page, MOST);

    // In forced colours the focused edge still shows, in the system's colour for focus.
    if (test.info().project.name === "chromium") {
      await handle.focus();
      await page.keyboard.press("End");
      await page.emulateMedia({ forcedColors: "active" });
      const line = await handle.evaluate((e) => getComputedStyle(e, "::after").backgroundColor);
      const ground = await dialog(page).evaluate((e) => getComputedStyle(e).backgroundColor);
      expect(line).not.toBe(ground);
      expect(line).not.toBe("rgba(0, 0, 0, 0)");
      await page.emulateMedia({ forcedColors: "none" });
    }

    // Settings keeps its own width.
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await page.goto(`${world.origin}/s/${tree.id}/today?settings=appearance`);
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings).toBeVisible({ timeout: SLOW_MS });
    await expect(handle).toHaveCount(0);
    expect(Math.round((await settings.boundingBox())?.width ?? 0) + 2).toBe(USUAL);
  });

  test("a task's window at the least, usual and most width, the edge on hover, and the other windows at the bounds, in both themes", async ({
    page,
    tree: world,
  }) => {
    const tree = treeOf(world);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const ref = await fullTask(world);
    await openTask(page, world, ref);
    const handle = edge(page);
    // Nothing in the window runs past its column at any width.
    const sideways = () =>
      dialog(page).evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>('[data-part="window-main"], header')].some(
          (element) => element.scrollWidth > element.clientWidth + 1,
        ),
      );
    for (const key of ["Home", "End"] as const) {
      const screen = await bound(page, key);
      await settle(page);
      expect(await sideways()).toBe(false);
      await eachTheme(world, async (theme) => {
        await picture(page, `window-width-${screen}-${theme}.png`);
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    // The prompt bar's menu at the least width: it opens whole, inside the browser window.
    await handle.focus();
    await page.keyboard.press("Home");
    await dialog(page).locator('[data-part="agent"]').click();
    const menu = page.locator('[data-part="agent-menu"]');
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect((menuBox?.x ?? -1) >= 0 && (menuBox?.x ?? 0) + (menuBox?.width ?? 0) <= 1440).toBe(true);
    await picture(page, "window-width-least-menu-1440.png");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await handle.dblclick();
    await widthIs(page, USUAL);
    await settle(page);
    await eachTheme(world, async (theme) => {
      await picture(page, `window-width-usual-${theme}-1440.png`);
    });
    // The edge as a pointer finds it: the quiet line, and after a moment the tip beside it.
    await handle.hover();
    const tip = page.getByRole("tooltip", { includeHidden: true });
    await expect(tip).toHaveText(
      "Drag to change the width of every window. Double-click for the usual width.",
    );
    const [tipBox, windowBox] = [await tip.boundingBox(), await dialog(page).boundingBox()];
    expect((tipBox?.x ?? 0) + (tipBox?.width ?? 0)).toBeLessThan(
      (windowBox?.x ?? 0) + (windowBox?.width ?? 0),
    );
    await eachTheme(world, async (theme) => {
      await picture(page, `window-width-hover-${theme}-1440.png`);
    });
    expect(await axeFound(page, ['[data-part="window-dialog"]'])).toEqual([]);
    // A phone: the window is the whole screen, with no edge.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(handle).toHaveCount(0);
    await settle(page);
    await eachTheme(world, async (theme) => {
      await picture(page, `window-width-${theme}-390.png`);
    });
    await page.setViewportSize({ width: 1440, height: 900 });

    // The project's, the routine's and a new task's window at both bounds.
    const routine = (await world.op(tree.id, "task.add", {
      tasks: [{ title: "Oil the worktop", repeat: "every month", under: tree.worktop.id }],
    })) as { tasks: { ref: string }[] };
    const windows = {
      project: `/s/${tree.id}/today?project=${tree.worktop.id}`,
      routine: `/s/${tree.id}/routines?routine=${routine.tasks[0]?.ref ?? ""}`,
      new: `/s/${tree.id}/today`,
    };
    for (const [name, address] of Object.entries(windows)) {
      await page.goto(`${world.origin}${address}`);
      if (name === "new") await page.locator('[data-part="top-new"]').click();
      await expect(handle).toBeVisible({ timeout: SLOW_MS });
      for (const key of ["Home", "End"] as const) {
        const screen = await bound(page, key);
        await settle(page);
        expect(await sideways()).toBe(false);
        await eachTheme(world, async (theme) => {
          await picture(page, `window-width-${name}-${screen}-${theme}.png`);
        });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  });
});

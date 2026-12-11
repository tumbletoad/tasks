// A picture a text places keeps its place while it loads, end to end against the real service
// process: in a task's description, a note and a page's body, each picture's box and the file chip
// under it stand where they are from the first frame the text shows until every picture is drawn,
// with the pictures' bytes held back on a cold open. A phone photo stored on its side gets the box
// of the shape the browser draws it in, and a picture whose size the space does not know a fixed
// frame. The window as it opens and as it stands, in Washi at 1,440 px and Sumi at 390 px. Every
// file is drawn or written here.
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { rmSync } from "node:fs";
import { crc32 } from "node:zlib";
import { png, written } from "./files.ts";
import { test } from "./fixture.ts";
import { picture, signIn, taskWindow, threadDrawn } from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

/** A screenshot: a light window with a title bar, a seal-red button and lines of text. */
const screen = png(720, 420, (x, y) => {
  if (y < 36) return [214, 206, 192];
  if (x > 520 && x < 660 && y > 340 && y < 386) return [178, 74, 58];
  if (x > 48 && x < 600 && y > 70 && y < 300 && y % 34 < 8) return [92, 84, 74];
  return [244, 240, 230];
});

/**
 * A plan drawn on squared paper, carrying EXIF as a PNG may: browsers differ on whether they turn
 * such a picture, so the space keeps no size for it.
 */
const plan = (() => {
  const drawn = png(360, 360, (x, y) =>
    x % 40 === 0 || y % 40 === 0 ? [180, 196, 210] : [248, 246, 240],
  );
  const data = Buffer.from("MM\0*\0\0\0\x08\0\0", "latin1");
  const body = Buffer.concat([Buffer.from("eXIf", "latin1"), data]);
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), 8 + data.length);
  // After the signature and the IHDR chunk.
  return Buffer.concat([drawn.subarray(0, 33), chunk, drawn.subarray(33)]);
})();

const log = Buffer.from("09:14 started\n09:15 the export was refused\n");

/** An APP1 EXIF block whose orientation, 6, stands a photo taken upright on its feet. */
const UPRIGHT = Buffer.from([
  ...[0xff, 0xe1, 0, 34],
  ...Buffer.from("Exif\0\0MM\0*", "latin1"),
  ...[0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0],
]);

/**
 * A phone photo as a phone stores it: 480 × 320 on its side with a dark band at its left, and the
 * EXIF that turns it to stand 320 × 480, the band at its top. The browser encodes it, so the
 * browser can draw it.
 */
async function phonePhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 320;
    const pen = canvas.getContext("2d");
    if (pen === null) return "";
    pen.fillStyle = "#d8cfbf";
    pen.fillRect(0, 0, 480, 320);
    pen.fillStyle = "#3c342c";
    pen.fillRect(0, 0, 60, 320);
    const blob = await new Promise<Blob | null>((done) => {
      canvas.toBlob(done, "image/jpeg", 0.9);
    });
    const bytes = new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0));
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  });
  const jpeg = Buffer.from(base64, "base64");
  // After the start of the image and its JFIF block, where a phone puts its EXIF.
  const at = jpeg[3] === 0xe0 ? 4 + jpeg.readUInt16BE(4) : 2;
  return Buffer.concat([jpeg.subarray(0, at), UPRIGHT, jpeg.subarray(at)]);
}

/** The words each text holds, around the files it places by ID. */
const words = (where: string, id: (name: string) => string) =>
  `In the ${where}: the export dialog as it is now.\n\n` +
  `![screen.png](attachment:${id("screen.png")})\n\n` +
  `![photo.jpg](attachment:${id("photo.jpg")})\n\n` +
  `![plan.png](attachment:${id("plan.png")})\n\n` +
  `The log of the refusal: [app.log](attachment:${id("app.log")})`;

/** A task whose description, note and page place a picture, a photo, a plan and a log by ID. */
async function filed(world: World, photo: Buffer): Promise<{ ref: string; target: string }> {
  const space = world.mira.id;
  const tag = test.info().project.name;
  const added = (await world.op(space, "task.add", {
    tasks: [{ title: `Fix the export dialog (${tag})`, under: "lumen" }],
  })) as { tasks: { ref: string }[] };
  const ref = added.tasks[0]?.ref ?? "";
  const files = { "screen.png": screen, "photo.jpg": photo, "plan.png": plan, "app.log": log };
  const { folder, path } = written(files);
  const names = Object.keys(files);
  const made = (await world.op(space, "entry.add", {
    task: ref,
    kind: "note",
    text: words("note", (name) => String(names.indexOf(name) + 1)),
    files: names.map((name) => path[name] ?? ""),
  })) as { files: string[] };
  rmSync(folder, { recursive: true });
  const id = (name: string) => made.files[names.indexOf(name)] ?? "";
  const { as_of: base } = (await world.op(space, "task.get", { task: ref })) as { as_of: string };
  await world.op(space, "task.update", {
    task: ref,
    base,
    description: { mode: "replace", text: words("description", id) },
  });
  const page = (await world.op(
    space,
    "page.write",
    {
      action: "create",
      on: ref,
      title: `The export dialog (${tag})`,
      brief: "How it looks now",
      body: words("page", id),
      why: "fixture page",
    },
    "agent",
  )) as { target: string };
  return { ref, target: page.target };
}

/**
 * Each frame from the document's start, how each text that places the files stands: the size of
 * each picture's box, and where the log's chip is under them. A state is kept when it changes.
 */
function watch(): void {
  const seen: Record<string, string[] | undefined> = {};
  (window as unknown as { seen: typeof seen }).seen = seen;
  const frame = () => {
    for (const text of document.querySelectorAll("[data-md]")) {
      const where = /^In the (description|note|page):/u.exec(text.textContent)?.[1];
      if (where === undefined) continue;
      const top = text.getBoundingClientRect().top;
      const boxes = [...text.querySelectorAll("[data-part='placed']")].map((box) => {
        const { width, height } = box.getBoundingClientRect();
        return `${width.toFixed(1)}x${height.toFixed(1)}`;
      });
      const chip = [...text.querySelectorAll("button")].find((button) =>
        button.getAttribute("aria-label")?.startsWith("Save app.log"),
      );
      const state = `${boxes.join(" ")} chip ${
        chip === undefined ? "none" : (chip.getBoundingClientRect().top - top).toFixed(1)
      }`;
      const states = (seen[where] ??= []);
      if (states.at(-1) !== state) states.push(state);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/**
 * Holds every read of a file's bytes, and every question of what a file is, until `release`: a
 * slow connection, where a text that had to ask would draw nothing for its files first. After it,
 * both go at once.
 */
async function holdReads(page: Page): Promise<() => Promise<void>> {
  const held: Route[] = [];
  let open = false;
  const gate = (route: Route) => {
    if (open) void route.continue();
    else held.push(route);
  };
  await page.route("**/api/v1/files/read", gate);
  await page.route("**/api/v1/op/file.list", gate);
  return async () => {
    open = true;
    for (const route of held.splice(0)) await route.continue();
  };
}

/** Waits until every picture `text` places is drawn. */
async function drawn(text: Locator): Promise<void> {
  await text.scrollIntoViewIfNeeded();
  await expect
    .poll(
      () =>
        text.evaluate((root) =>
          [...root.querySelectorAll("[data-part='placed']")].every((box) => {
            const img = box.querySelector("img");
            return img !== null && img.complete && img.naturalWidth > 0;
          }),
        ),
      { timeout: SLOW_MS },
    )
    .toBe(true);
}

/** Waits until every picture of `text` in sight is drawn, without moving the page. */
async function drawnInSight(text: Locator): Promise<void> {
  await expect
    .poll(
      () =>
        text.evaluate((root) =>
          [...root.querySelectorAll("[data-part='placed']")]
            .filter((box) => {
              const { top, bottom } = box.getBoundingClientRect();
              return bottom > 0 && top < innerHeight;
            })
            .every((box) => {
              const img = box.querySelector("img");
              return img !== null && img.complete && img.naturalWidth > 0;
            }),
        ),
      { timeout: SLOW_MS },
    )
    .toBe(true);
}

/**
 * Each picture's box inside its border, the room its picture is fitted into, and the size the
 * browser draws the picture at.
 */
const boxes = (text: Locator) =>
  text.locator("[data-part='placed']").evaluateAll((all) =>
    all.map((box) => {
      const img = box.querySelector("img");
      return {
        name: box.getAttribute("aria-label")?.replace(/^Show (\S+),.*$/u, "$1") ?? "",
        box: [box.clientWidth, box.clientHeight],
        room: [img?.clientWidth ?? 0, img?.clientHeight ?? 0],
        drawn: [img?.naturalWidth ?? 0, img?.naturalHeight ?? 0],
      };
    }),
  );

/** The texts' states since the document started, by where each stands. */
const states = (page: Page) =>
  page.evaluate(() => (window as unknown as { seen: Record<string, string[] | undefined> }).seen);

/** What each text holds once drawn: the photo's box has the shape drawn, the plan a fixed frame. */
async function standing(text: Locator): Promise<void> {
  const [shot, photo, plain] = await boxes(text);
  expect(shot?.name).toBe("screen.png");
  // 720 × 420 at the column's height of 240 px.
  expect(shot?.box).toEqual([411, 240]);
  expect(photo?.name).toBe("photo.jpg");
  expect(photo?.drawn, "the browser stands the photo up").toEqual([320, 480]);
  expect(photo?.box).toEqual([160, 240]);
  expect(plain?.name).toBe("plan.png");
  expect(plain?.box, "a picture of no known size keeps a fixed frame").toEqual([240, 135]);
  // Each picture is fitted into its whole box, never cut by it.
  for (const one of [shot, photo, plain]) expect(one?.room, one?.name).toEqual(one?.box);
}

/** Opens `path` cold with the files' bytes held, and returns the release. */
async function coldOpen(page: Page, world: World, path: string): Promise<() => Promise<void>> {
  const release = await holdReads(page);
  await signIn(page, world, path);
  return release;
}

test.describe("[A1.5.attachments.place.e2e] A picture keeps its place while it loads", () => {
  test("in a description, a note and a page, the boxes and the chip under them stand from the text's first frame until the pictures are drawn; a turned photo's box is the shape drawn, one of unknown size a fixed frame", async ({
    page,
    world,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { ref, target } = await filed(world, await phonePhoto(page));
    await page.addInitScript(watch);

    const release = await coldOpen(page, world, `/s/${world.mira.id}/task/${ref}`);
    const window = taskWindow(page, ref);
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await threadDrawn(window);
    const description = window.locator('[data-part="context"] [data-md]');
    const note = window.locator('[data-entry="note"] [data-md]');
    for (const text of [description, note]) {
      await expect(text.locator("[data-part='placed']")).toHaveCount(3);
      await expect(text.locator("[data-drawn]")).toHaveCount(0);
    }
    // The description folds at ten lines: its pictures under the fold are read once it opens.
    await window.locator('[data-part="context"]').getByRole("button", { name: "More" }).click();
    await release();
    for (const text of [description, note]) {
      await drawn(text);
      await standing(text);
    }
    const inWindow = await states(page);
    expect(inWindow["description"], "the description's states").toHaveLength(1);
    expect(inWindow["note"], "the note's states").toHaveLength(1);

    const again = await coldOpen(page, world, `/s/${world.mira.id}/page/${target}`);
    const body = page.locator('[data-part="page-body"] [data-md]');
    await expect(body.locator("[data-part='placed']")).toHaveCount(3, { timeout: SLOW_MS });
    await expect(body.locator("[data-drawn]")).toHaveCount(0);
    await again();
    await drawn(body);
    await standing(body);
    expect((await states(page))["page"], "the page's states").toHaveLength(1);
  });

  test("a picture saved into a description has, in the Preview and from the saved text's first frame, the box it keeps", async ({
    page,
    world,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const added = (await world.op(world.mira.id, "task.add", {
      tasks: [
        {
          title: `Fix the export dialog (${test.info().project.name})`,
          under: "lumen",
          description: "The dialog cuts the last row off.",
        },
      ],
    })) as { tasks: { ref: string }[] };
    const ref = added.tasks[0]?.ref ?? "";
    await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
    const window = taskWindow(page, ref);
    const context = window.locator('[data-part="context"]');
    await context.getByRole("button", { name: "Edit the description" }).click();
    const field = window.locator('[data-part="text-edit"]');
    await expect(field).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await field.evaluate((element, base64) => {
      const data = new DataTransfer();
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      data.items.add(new File([bytes], "screen.png", { type: "image/png" }));
      const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: data });
      element.dispatchEvent(paste);
    }, screen.toString("base64"));
    await expect(field).toHaveValue(/attachment:1\)$/u);
    await expect(window.locator('[data-part="bar-file"][data-state="uploading"]')).toHaveCount(0, {
      timeout: SLOW_MS,
    });

    // The Preview gives the picture the box it will have.
    await window.locator('[data-part="text-preview-toggle"]').click();
    const draft = window.locator('[data-part="text-preview"] [data-part="placed"]');
    await expect(draft.locator("img")).toHaveAttribute("src", /^blob:/u);
    expect(await draft.evaluate((box) => [box.clientWidth, box.clientHeight])).toEqual([411, 240]);
    await window.locator('[data-part="text-preview-toggle"]').click();

    // The detail's refresh and every question of what a file is wait: the saved words stand with
    // what the page already knows of their picture.
    const release = await holdReads(page);
    const refresh: Route[] = [];
    await page.route("**/api/v1/op/task.get", (route) => {
      refresh.push(route);
    });
    // The description is drawn anew when the field closes: each frame finds it again.
    await page.evaluate(() => {
      const seen: string[] = [];
      (globalThis as unknown as { seen: string[] }).seen = seen;
      const frame = () => {
        const root = document.querySelector('[data-part="context"]');
        if (root !== null && document.querySelector('[data-part="text-edit"]') === null) {
          const state = [...root.querySelectorAll("[data-part='placed']")]
            .map((box) => `${String(box.clientWidth)}x${String(box.clientHeight)}`)
            .join(" ");
          if (seen.at(-1) !== state) seen.push(state);
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await field.focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(field).toHaveCount(0, { timeout: SLOW_MS });
    await expect(context.locator("[data-part='placed']")).toHaveCount(1);
    const seen = () => page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
    await expect.poll(async () => (await seen()).length).toBeGreaterThan(0);
    expect(await seen(), "the saved text's frames").toEqual(["411x240"]);

    await page.unroute("**/api/v1/op/task.get");
    for (const route of refresh) await route.continue();
    await release();
    await drawn(context);
    expect(await seen(), "the saved text's frames").toEqual(["411x240"]);
  });

  test("the window as it opens and as it stands, in Washi at 1,440 px and Sumi at 390 px", async ({
    browser,
    world,
  }) => {
    test.skip(test.info().project.name !== "chromium", "pictures are taken in Chromium");
    const maker = await browser.newPage();
    const { ref } = await filed(world, await phonePhoto(maker));
    await maker.close();
    try {
      for (const [theme, width] of [
        ["washi", 1440],
        ["sumi", 390],
      ] as const) {
        await world.machine("ui.theme", theme);
        const context = await browser.newContext({
          bypassCSP: true,
          viewport: { width, height: 1000 },
          reducedMotion: "reduce",
        });
        try {
          const shot = await context.newPage();
          const release = await coldOpen(shot, world, `/s/${world.mira.id}/task/${ref}`);
          const window = taskWindow(shot, ref);
          const description = window.locator('[data-part="context"] [data-md]');
          await expect(description.locator("[data-part='placed']")).toHaveCount(3, {
            timeout: SLOW_MS,
          });
          await threadDrawn(window);
          // Both pictures in one state: the description open and its first picture in sight.
          await window
            .locator('[data-part="context"]')
            .getByRole("button", { name: "More" })
            .click();
          await description.locator("[data-part='placed']").first().scrollIntoViewIfNeeded();
          await picture(shot, `place-opening-${theme}-${String(width)}.png`);
          await release();
          await drawnInSight(description);
          await picture(shot, `place-standing-${theme}-${String(width)}.png`);
        } finally {
          await context.close();
        }
      }
    } finally {
      await world.machine("ui.theme", null);
    }
  });
});

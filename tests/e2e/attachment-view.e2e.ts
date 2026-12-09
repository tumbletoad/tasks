// A note's files in a task's updates, end to end against the real service process: files attached
// as the person at a terminal attaches them, a chip where the text names one, previews under the
// note that open large by click and by keyboard, a PDF saved under its name, a file the space lost
// said as not available, no CSP report. Screenshots at 1,440 and 390 px in Sumi and Washi, axe
// clean. Every file is drawn or written here.
import { expect, type Locator, type Page } from "@playwright/test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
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
import { SLOW_MS, type World } from "./world.ts";

/** A PNG of `width` by `height`, each pixel's colour from `paint`. */
function png(
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number],
): Buffer {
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
      rows.set(paint(x, y), y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A sketch on paper: ink lines on a warm ground, with a seal-red box. */
const sketch = png(640, 400, (x, y) => {
  if (
    (x > 180 && x < 460 && (y === 120 || y === 280)) ||
    ((x === 180 || x === 460) && y > 120 && y < 280)
  ) {
    return [60, 52, 44];
  }
  if (x > 260 && x < 380 && y > 170 && y < 230) return [178, 74, 58];
  if (Math.abs(y - 200 - Math.round(60 * Math.sin(x / 40))) < 2 && (x < 170 || x > 470)) {
    return [80, 96, 120];
  }
  return [236, 230, 216];
});
/** A board seen from above: a green ground with pads. */
const board = png(480, 320, (x, y) =>
  x % 60 < 14 && y % 60 < 14 ? [210, 180, 90] : [46 + (y >> 4), 92, 70 + (x >> 5)],
);
/** A bench: a grey gradient with a lamp. */
const bench = png(400, 300, (x, y) =>
  (x - 300) ** 2 + (y - 80) ** 2 < 900
    ? [240, 210, 120]
    : [90 + (y >> 2), 90 + (y >> 2), 96 + (y >> 2)],
);
/** A PDF of one empty page: enough to be one, made here. */
const pdf = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);
const log = Buffer.from("09:14 started\n09:15 the request was refused\n");

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

/** The files written to a folder of the test's own: the folder, and their paths by name. */
function written(files: Readonly<Record<string, Buffer>>): {
  folder: string;
  path: Record<string, string>;
} {
  const folder = mkdtempSync(join(tmpdir(), "ttasks-files-"));
  const path = Object.fromEntries(
    Object.entries(files).map(([name, bytes]) => {
      const at = join(folder, name);
      writeFileSync(at, bytes);
      return [name, at];
    }),
  );
  return { folder, path };
}

/** Removes a stored file's bytes from the world's spaces: the space lost it. */
function lose(world: World, bytes: Buffer): void {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const spaces = join(dirname(world.home), "spaces");
  const found = readdirSync(spaces, { recursive: true, encoding: "utf8" }).filter((path) =>
    path.endsWith(sha),
  );
  expect(found.length).toBeGreaterThan(0);
  for (const path of found) rmSync(join(spaces, path));
}

/** A task whose updates carry one picture, several, a PDF, and a file the space lost. */
async function filed(world: World, tag: string): Promise<string> {
  const space = world.mira.id;
  const added = (await world.op(space, "task.add", {
    tasks: [{ title: `Review the draft against the request rules (${tag})`, under: "lumen" }],
  })) as Added;
  const ref = added.tasks[0]?.ref ?? "";
  const { folder, path } = written({
    "sketch.png": sketch,
    "board.png": board,
    "bench.png": bench,
    "request-rules.pdf": pdf,
    "app.log": log,
  });
  const note = (text: string, files: readonly string[], as: "user" | "agent" = "user") =>
    world.op(space, "entry.add", { task: ref, kind: "note", text, files }, as);
  await note("The sketch ![sketch.png](attachment:1) shows the part the review is about.", [
    path["sketch.png"] ?? "",
  ]);
  await note(
    "The board as it is today, and the bench it sits on.",
    [path["board.png"] ?? "", path["bench.png"] ?? ""],
    "agent",
  );
  await note(
    "The rules are in [request-rules.pdf](attachment:1). Section 3 is the one that matters.",
    [path["request-rules.pdf"] ?? ""],
  );
  await note("And the log from Tuesday.", [path["app.log"] ?? ""]);
  // Attached: the space holds its own copies now.
  rmSync(folder, { recursive: true });
  lose(world, log);
  return ref;
}

const noteWith = (window: Locator, text: string): Locator =>
  window.locator('[data-entry="note"]').filter({ hasText: text });

/**
 * Brings `scope` into view and waits until every picture in it is drawn: each preview holds its
 * picture, read once it came near the screen, and every picture there has loaded.
 */
async function drawn(scope: Locator): Promise<void> {
  await scope.scrollIntoViewIfNeeded();
  await expect
    .poll(
      () =>
        scope.evaluate((root) => {
          const loaded = (img: HTMLImageElement | null) =>
            img !== null && img.complete && img.naturalWidth > 0;
          return (
            [...root.querySelectorAll("figure")].every((figure) =>
              loaded(figure.querySelector("img")),
            ) && [...root.querySelectorAll("img")].every(loaded)
          );
        }),
      { timeout: SLOW_MS },
    )
    .toBe(true);
}

async function opened(page: Page, world: World, ref: string): Promise<Locator> {
  await signIn(page, world, `/s/${world.mira.id}/task/${ref}`);
  await showsSpace(page, world.mira.name);
  const window = taskWindow(page, ref);
  await expect(window).toBeVisible({ timeout: SLOW_MS });
  await threadDrawn(window);
  return window;
}

test.describe("[A1.5.attachments.view.e2e] A note's files show in a task's updates", () => {
  test("a chip where the text names a file, previews that open large by click and by keyboard, a PDF saved under its name, a lost file said as not available", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const ref = await filed(world, tag);
    await watchViolations(page);
    const window = await opened(page, world, ref);

    // One picture: its chip in the text, and its preview under the note.
    const first = noteWith(window, "The sketch");
    await expect(first.locator('[data-md] [data-part="file"]')).toContainText("sketch.png");
    await expect(first).not.toContainText("attachment:");
    const preview = first.getByRole("button", { name: /^Show sketch\.png, / }).last();
    await drawn(first);

    // A click shows it large; Save saves it under its name; Escape closes it, focus goes back.
    await preview.click();
    const view = page.locator('[data-part="picture-view"]');
    await expect(view).toBeVisible();
    await expect(view.getByRole("heading", { name: "sketch.png" })).toBeVisible();
    await drawn(view);
    const [saved] = await Promise.all([
      page.waitForEvent("download"),
      view.getByRole("button", { name: "Save" }).click(),
    ]);
    expect(saved.suggestedFilename()).toBe("sketch.png");
    await page.keyboard.press("Escape");
    await expect(view).toHaveCount(0);
    await expect(preview).toBeFocused();
    // By keyboard alike.
    await page.keyboard.press("Enter");
    await expect(view).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(view).toHaveCount(0);
    await expect(preview).toBeFocused();

    // Several pictures stand side by side under the note.
    const several = noteWith(window, "The board as it is today");
    await expect(several.locator("figure")).toHaveCount(2);
    await drawn(several);

    // A PDF the text names is a chip there that saves it, and is not repeated under the note.
    const rules = noteWith(window, "The rules are in");
    await expect(rules.locator('[data-part="file"]')).toHaveCount(1);
    await expect(rules.locator('[data-part="files"]')).toHaveCount(0);
    const [pdfSaved] = await Promise.all([
      page.waitForEvent("download"),
      rules.getByRole("button", { name: /^Save request-rules\.pdf/ }).click(),
    ]);
    expect(pdfSaved.suggestedFilename()).toBe("request-rules.pdf");

    // A file the space lost: said by its name once pressed, and nothing more is offered.
    const lost = noteWith(window, "And the log from Tuesday.");
    await lost.getByRole("button", { name: /^Save app\.log/ }).click();
    await expect(lost.locator("[data-lost]")).toHaveText("app.lognot available");
    await expect(lost.locator('[data-part="files"] button')).toHaveCount(0);

    expect(await violations(page)).toEqual([]);
  });

  test("the files at 1,440 px and 390 px in Sumi and Washi, the large view too, axe clean, nothing wider than the screen", async ({
    browser,
    world,
  }) => {
    test.setTimeout(300_000);
    const tag = `${test.info().project.name}-screens`;
    const ref = await filed(world, tag);
    await eachTheme(world, async (theme) => {
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        const shot = await context.newPage();
        const window = await opened(shot, world, ref);
        const lost = noteWith(window, "And the log from Tuesday.");
        await lost.getByRole("button", { name: /^Save app\.log/ }).click();
        await expect(lost.locator("[data-lost]")).toHaveCount(1);
        await drawn(noteWith(window, "The sketch"));
        await picture(shot, `files-${theme}-1440.png`);
        expect(await axeFound(shot), `axe in ${theme}`).toEqual([]);
        await noteWith(window, "The sketch")
          .getByRole("button", { name: /^Show sketch\.png, / })
          .last()
          .click();
        const view = shot.locator('[data-part="picture-view"]');
        await drawn(view);
        await picture(shot, `files-large-${theme}-1440.png`);
        expect(await axeFound(shot), `axe in ${theme}, large`).toEqual([]);
        await shot.keyboard.press("Escape");
        await expect(view).toHaveCount(0);

        await shot.setViewportSize({ width: 390, height: 900 });
        const scroll = await shot.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
        await drawn(noteWith(window, "The board as it is today"));
        await picture(shot, `files-${theme}-390.png`);
        // At the thread's end the last note stands above the composer, not under it.
        const ends = await noteWith(window, "And the log from Tuesday.").evaluate((last) => {
          const field = last.closest('[role="dialog"]')?.querySelector('[data-part="composer"]');
          let frame = field?.parentElement ?? null;
          while (frame !== null && getComputedStyle(frame).overflowY !== "auto") {
            frame = frame.parentElement;
          }
          frame?.scrollTo({ top: frame.scrollHeight });
          return {
            last: last.getBoundingClientRect().bottom,
            composer: field?.getBoundingClientRect().top ?? 0,
          };
        });
        expect(ends.last, "the last note ends above the composer").toBeLessThanOrEqual(
          ends.composer,
        );
        expect(await axeFound(shot), `axe in ${theme} at 390 px`).toEqual([]);
      } finally {
        await context.close();
      }
    });
  });
});

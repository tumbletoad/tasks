// A note's files in a task's updates, end to end against the real service process: files attached
// as the person at a terminal attaches them, a picture where the text places it and a chip where it
// names any other file, previews under the note of what it does not place, each opening large by
// click and by keyboard, a PDF saved under its name, a file the space lost said as not available,
// no CSP report. Screenshots at 1,440 and 390 px in Sumi and Washi, axe
// clean. Every file is drawn or written here.
import { expect, type Locator, type Page } from "@playwright/test";
import { rmSync } from "node:fs";
import { lose, png, written } from "./files.ts";
import { test } from "./fixture.ts";
import {
  axeFound,
  drawnNow,
  eachTheme,
  holdReads,
  picture,
  showsSpace,
  signIn,
  taskWindow,
  threadDrawn,
  violations,
  watchViolations,
} from "./page.ts";
import { SLOW_MS, type World } from "./world.ts";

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
/** A photo from a site visit, which the space then loses: a sky over a field. */
const site = png(360, 240, (_x, y) => (y < 120 ? [150, 180, 210] : [96, 128, 72]));
/** A floor plan a note's text places, which the space then loses: ink rooms on paper. */
const plan = png(320, 200, (x, y) =>
  x % 80 === 0 || y % 50 === 0 ? [60, 52, 44] : [236, 230, 216],
);

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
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
    "site.png": site,
    "plan.png": plan,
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
  await note("The photo from the site visit.", [path["site.png"] ?? ""]);
  await note("The floor plan ![plan.png](attachment:1) as it was agreed.", [
    path["plan.png"] ?? "",
  ]);
  await note("And the log from Tuesday.", [path["app.log"] ?? ""]);
  // Attached: the space holds its own copies now.
  rmSync(folder, { recursive: true });
  lose(world, log);
  lose(world, site);
  lose(world, plan);
  return ref;
}

const noteWith = (window: Locator, text: string): Locator =>
  window.locator('[data-entry="note"]').filter({ hasText: text });

/**
 * Brings `scope` into view and waits until every picture in it is drawn: each preview and each
 * picture a text places holds its picture, read once it came near the screen, and every picture
 * there has loaded.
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
            [...root.querySelectorAll("figure, [data-part='placed']")].every((holder) =>
              loaded(holder.querySelector("img")),
            ) && [...root.querySelectorAll("img")].every(loaded)
          );
        }),
      { timeout: SLOW_MS },
    )
    .toBe(true);
}

/** Scrolls the task's thread to its end. */
async function toEnd(window: Locator): Promise<void> {
  await window.locator('[data-part="window-main"]').evaluate((main) => {
    main.scrollTop = main.scrollHeight;
  });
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
  test("a picture where the text places it, previews of the rest, each opening large by click and by keyboard, a PDF saved under its name, a lost file said as not available", async ({
    page,
    world,
  }) => {
    const tag = test.info().project.name;
    const ref = await filed(world, tag);
    await watchViolations(page);
    const window = await opened(page, world, ref);

    // One picture: where the text places it, and not again under the note.
    const first = noteWith(window, "The sketch");
    const preview = first.locator('[data-md] [data-part="placed"]');
    await expect(preview).toHaveAccessibleName(/^Show sketch\.png, /);
    await expect(first.locator('[data-part="files"]')).toHaveCount(0);
    await expect(first).not.toContainText("attachment:");
    await drawn(first);
    await expect(preview.locator("img")).toHaveAttribute("alt", "sketch.png");
    // While its words are corrected, the picture stands under the box; Escape puts it back.
    await first.getByRole("button", { name: "Edit your note" }).click();
    await expect(first.locator('[data-part="files"] figure')).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(first.locator('[data-part="files"]')).toHaveCount(0);
    await expect(preview).toBeVisible();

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

    // A picture the space lost keeps its preview's frame, which says so, its name under it; what
    // stands below does not move, and nothing is offered.
    const visit = noteWith(window, "The photo from the site visit.");
    const gone = visit.locator("figure[data-lost]");
    await expect(gone).toHaveText("not availablesite.png");
    await expect(visit.locator('[data-part="files"] button')).toHaveCount(0);
    const box = async (figure: Locator) => {
      const frame = await figure.locator(":scope > :first-child").boundingBox();
      return { width: Math.round(frame?.width ?? 0), height: Math.round(frame?.height ?? 0) };
    };
    expect(await box(gone)).toEqual(await box(several.locator("figure").first()));

    // A file the space lost: said by its name once pressed, and nothing more is offered.
    const lost = noteWith(window, "And the log from Tuesday.");
    await lost.getByRole("button", { name: /^Save app\.log/ }).click();
    await expect(lost.locator("[data-lost]")).toHaveText("app.lognot available");
    await expect(lost.locator('[data-part="files"] button')).toHaveCount(0);

    expect(await violations(page)).toEqual([]);
  });

  test("a picture found lost, under a note or where its text places it, moves nothing below it, with the thread scrolled to its end", async ({
    page,
    world,
  }) => {
    const ref = await filed(world, `${test.info().project.name}-end`);
    const release = await holdReads(page);
    const window = await opened(page, world, ref);
    await toEnd(window);
    const lost = noteWith(window, "And the log from Tuesday.");
    await expect(lost.getByRole("button", { name: /^Save app\.log/ })).toBeInViewport();
    const moved = await drawnNow(lost);
    await release();
    await expect(noteWith(window, "The photo from").locator("figure[data-lost]")).toHaveCount(1);
    await expect(noteWith(window, "The floor plan").locator("[data-lost]")).toHaveCount(1);
    expect(await moved()).toEqual([]);
  });

  test("a lost file's Save, pressed with the thread scrolled to its end, moves nothing above it", async ({
    page,
    world,
  }) => {
    const ref = await filed(world, `${test.info().project.name}-save`);
    const window = await opened(page, world, ref);
    await toEnd(window);
    await expect(noteWith(window, "The floor plan").locator("[data-lost]")).toHaveCount(1);
    await expect(noteWith(window, "The photo from").locator("figure[data-lost]")).toHaveCount(1);
    await toEnd(window);
    const moved = await drawnNow(noteWith(window, "The rules are in"));
    const lost = noteWith(window, "And the log from Tuesday.");
    await lost.getByRole("button", { name: /^Save app\.log/ }).click();
    await expect(lost.locator("[data-lost]")).toHaveText("app.lognot available");
    expect(await moved()).toEqual([]);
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
        // Pressed at once: the pictures above the file stand in their boxes before they arrive.
        const lost = noteWith(window, "And the log from Tuesday.");
        await lost.getByRole("button", { name: /^Save app\.log/ }).click();
        await expect(lost.locator("[data-lost]")).toHaveCount(1);
        await expect(noteWith(window, "The photo from").locator("figure[data-lost]")).toBeVisible();
        await drawn(noteWith(window, "The sketch"));
        await drawn(noteWith(window, "The board as it is today"));
        await picture(shot, `files-${theme}-1440.png`);
        const visit = noteWith(window, "The photo from");
        await visit.scrollIntoViewIfNeeded();
        await picture(shot, `files-lost-${theme}-1440.png`);
        expect(await axeFound(shot), `axe in ${theme}`).toEqual([]);
        await noteWith(window, "The sketch").locator('[data-part="placed"]').click();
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
        await visit.scrollIntoViewIfNeeded();
        await picture(shot, `files-lost-${theme}-390.png`);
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

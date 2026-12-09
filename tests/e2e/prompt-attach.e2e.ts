// The prompt bar takes files, end to end against the real service process: a pasted picture as a
// chip at the caret and a preview above the text, a dropped or picked file as a preview alone, a
// note and a run that carry them, a reload that keeps them, and what a person meets when an upload
// does not go: too large, the service gone, a read-only space, an upload the store let go. Then the
// box as an editor in each browser: lines, the keys, undo, pasted text, the length, an input method.
// Every file is drawn or written here.
import { expect, type Locator, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "./fixture.ts";
import {
  axeFound,
  eachTheme,
  expectWords,
  openTask,
  picture,
  promptField,
  violations,
  watchViolations,
} from "./page.ts";
import { CODEX_INSTANCE, SLOW_MS, type World } from "./world.ts";

interface Added {
  readonly tasks: readonly { readonly ref: string }[];
}

/** A file as the test hands it to the page. */
interface Bytes {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

async function addTask(world: World, title: string): Promise<string> {
  const added = (await world.op(world.mira.id, "task.add", {
    tasks: [{ title: `${title} (${test.info().project.name})`, under: "home" }],
  })) as Added;
  const ref = added.tasks[0]?.ref;
  if (ref === undefined) throw new Error("the task was not added");
  return ref;
}

/** A picture drawn in the page: a warm ground with an ink frame and a seal-red square. */
async function drawn(page: Page, name: string, seed: number): Promise<Bytes> {
  const data = await page.evaluate((hue) => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 200;
    const pen = canvas.getContext("2d");
    if (pen === null) return "";
    pen.fillStyle = `hsl(${String(hue)} 30% 88%)`;
    pen.fillRect(0, 0, 320, 200);
    pen.strokeStyle = "#3c342c";
    pen.lineWidth = 4;
    pen.strokeRect(40, 30, 240, 140);
    pen.fillStyle = "#b24a3a";
    pen.fillRect(130, 70, 60, 60);
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  }, seed);
  return { name, mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

const textFile = (name: string, text: string): Bytes => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(text),
});

/** What a paste or a drop carries into the page. */
interface Carried {
  readonly text?: string;
  readonly html?: string;
  readonly files?: readonly Bytes[];
}

/**
 * Fires `kind` on `target` carrying `what`, as the browser does for a paste or a drop: the test
 * cannot reach the machine's clipboard or drag from another app.
 */
async function carry(target: Locator, kind: "paste" | "drop", what: Carried): Promise<void> {
  const files = (what.files ?? []).map((file) => ({
    name: file.name,
    type: file.mimeType,
    base64: file.buffer.toString("base64"),
  }));
  await target.evaluate(
    (element, { kind, text, html, files }) => {
      const data = new DataTransfer();
      if (text !== undefined) data.setData("text/plain", text);
      if (html !== undefined) data.setData("text/html", html);
      for (const file of files) {
        const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
        data.items.add(new File([bytes], file.name, { type: file.type }));
      }
      const init = { bubbles: true, cancelable: true };
      if (kind === "paste") {
        // Firefox empties the data of a paste a page fires: the event carries it as its own.
        const paste = new ClipboardEvent("paste", init);
        Object.defineProperty(paste, "clipboardData", { value: data });
        element.dispatchEvent(paste);
        return;
      }
      element.dispatchEvent(new DragEvent("dragover", { ...init, dataTransfer: data }));
      element.dispatchEvent(new DragEvent("drop", { ...init, dataTransfer: data }));
    },
    { kind, text: what.text, html: what.html, files },
  );
}

/** Picks `files` with the bar's paperclip, through the browser's file picker. */
async function pick(page: Page, window: Locator, files: readonly Bytes[]): Promise<void> {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    window.locator('[data-part="attach"]').click(),
  ]);
  await chooser.setFiles([...files]);
}

const barOf = (window: Locator) => window.locator('[data-part="prompt-bar"]');
const tilesOf = (window: Locator) => barOf(window).locator('[data-part="bar-file"]');
const tile = (window: Locator, name: string) =>
  barOf(window).locator(`[data-part="bar-file"][data-tip="${name}"]`);
const chipsOf = (window: Locator) => promptField(window).locator('[data-part="prompt-file"]');
const waitsOf = (window: Locator) => barOf(window).locator('[data-part="bar-file-waits"]');
const toast = (page: Page) => page.locator('[data-part="toast-text"]');
const noteWith = (window: Locator, text: string) =>
  window.locator('[data-entry="note"]').filter({ hasText: text });

/** The text of the task's notes as the service keeps them, newest last. */
async function notes(world: World, ref: string): Promise<string[]> {
  const read = (await world.op(world.mira.id, "task.get", {
    task: ref,
    sections: ["notes"],
  })) as { sections: { notes: { text: string }[] } };
  return read.sections.notes.map((note) => note.text);
}

/** Every file of a kept upload is taken out of the space: as the week's upkeep does. */
function letGo(world: World, bytes: Buffer): void {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const spaces = join(dirname(world.home), "spaces");
  const found = readdirSync(spaces, { recursive: true, encoding: "utf8" }).filter((path) =>
    path.endsWith(sha),
  );
  expect(found.length).toBeGreaterThan(0);
  for (const path of found) rmSync(join(spaces, path));
}

/** Every tile is uploaded: none waits, none failed. */
async function uploaded(window: Locator, count: number): Promise<void> {
  await expect(tilesOf(window)).toHaveCount(count);
  await expect(barOf(window).locator('[data-part="bar-file"][data-state="kept"]')).toHaveCount(
    count,
    { timeout: SLOW_MS },
  );
}

test.describe("[A1.5.attachments.bar.e2e] The prompt bar takes files", () => {
  test("a pasted picture stands as a chip at the caret and a preview above the text; taking either away takes both; the note keeps the file where its chip stood", async ({
    page,
    world,
  }) => {
    await watchViolations(page);
    const ref = await addTask(world, "Mark the frame on the sketch");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    const sketch = await drawn(page, "frame-sketch.png", 40);

    await composer.click();
    await page.keyboard.type("See ");
    await carry(composer, "paste", { files: [sketch] });
    await page.keyboard.type("for the frame");
    await expectWords(composer, "See [](attachment:1) for the frame");
    await expect(chipsOf(window)).toContainText("frame-sketch.png");
    await expect(tilesOf(window)).toHaveCount(1);
    await uploaded(window, 1);
    await expect(tile(window, "frame-sketch.png").locator("img")).toBeVisible();

    // The chip selected and deleted takes the preview with it; Undo brings both back.
    await chipsOf(window).click();
    await page.keyboard.press("Delete");
    await expectWords(composer, "See  for the frame");
    await expect(tilesOf(window)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expectWords(composer, "See [](attachment:1) for the frame");
    await expect(tilesOf(window)).toHaveCount(1);

    // The preview's cross takes the chip out of the text, and the focus goes back to the text.
    await tile(window, "frame-sketch.png")
      .getByRole("button", { name: "Remove frame-sketch.png" })
      .click();
    await expect(tilesOf(window)).toHaveCount(0);
    await expectWords(composer, "See  for the frame");
    await expect(composer).toBeFocused();

    // Select all and paste over it: the words and the chip anew.
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("See ");
    await carry(composer, "paste", { files: [sketch] });
    await page.keyboard.type("for the frame");
    await expectWords(composer, /^See \[\]\(attachment:\d\) for the frame$/u);
    await uploaded(window, 1);

    // Enter saves the note with the file where its chip stood, shown there and under the note.
    await page.keyboard.press("Enter");
    await expectWords(composer, "", { timeout: SLOW_MS });
    await expect(tilesOf(window)).toHaveCount(0);
    const saved = noteWith(window, "for the frame");
    await expect(saved.locator('[data-md] [data-part="file"]')).toContainText("frame-sketch.png");
    // The service names a kept file by its own ID.
    expect(await notes(world, ref)).toEqual([
      expect.stringMatching(
        /^See !\[frame-sketch\.png\]\(attachment:at_[0-9a-z]{26}\) for the frame$/u,
      ),
    ]);
    expect(await violations(page)).toEqual([]);
  });

  test("dropped and picked files stand above the text alone; one over 25 MB is refused by name; a reload keeps the words and the files; a run carries them", async ({
    page,
    runs: world,
  }) => {
    const ref = await addTask(world, "Compare the two logs");
    world.codex(ref, ["answer"]);
    const window = await openTask(page, world, ref);
    const composer = promptField(window);

    await composer.click();
    await page.keyboard.type("Which one failed first?");
    await carry(barOf(window), "drop", { files: [textFile("monday.log", "09:14 started\n")] });
    await pick(page, window, [textFile("tuesday.log", "09:15 refused\n")]);
    await uploaded(window, 2);
    await expect(chipsOf(window)).toHaveCount(0);
    await expectWords(composer, "Which one failed first?");

    await pick(page, window, [
      { name: "recording.mov", mimeType: "video/quicktime", buffer: Buffer.alloc(26 * 1024 ** 2) },
    ]);
    await expect(toast(page)).toHaveText(
      "recording.mov is larger than 25 MB, the most a file may be.",
    );
    await expect(tilesOf(window)).toHaveCount(2);

    await page.reload();
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await expectWords(composer, "Which one failed first?", { timeout: SLOW_MS });
    await uploaded(window, 2);

    const [asked] = await Promise.all([
      page.waitForRequest("**/api/v1/launch/run"),
      window.getByRole("button", { name: `Run with ${CODEX_INSTANCE.label}` }).click(),
    ]);
    const body = asked.postDataJSON() as { text?: string; uploads?: { name: string }[] };
    expect(body.text).toBe("Which one failed first?");
    expect(body.uploads?.map((file) => file.name)).toEqual(["monday.log", "tuesday.log"]);
    await expectWords(composer, "", { timeout: SLOW_MS });
    await expect(tilesOf(window)).toHaveCount(0);
  });

  test("an upload that did not go says which file and why: the service gone, a read-only space; Note waits while one uploads and says which file holds it", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Send the scans");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    await composer.click();
    await page.keyboard.type("The scans");

    // The service gone mid-upload: the file says so, Note waits for it, Try again sends it.
    await page.route("**/api/v1/files/upload", (route) => route.abort("connectionreset"));
    await pick(page, window, [textFile("scan-1.txt", "page one")]);
    await expect(waitsOf(window)).toHaveText(/^scan-1\.txt was not uploaded\.Try again$/u);
    await composer.press("Enter");
    await expect(toast(page)).toHaveText("scan-1.txt is not uploaded: try it again, or remove it.");
    await expectWords(composer, "The scans");
    await page.unroute("**/api/v1/files/upload");
    await waitsOf(window).getByRole("button", { name: "Try again" }).click();
    await uploaded(window, 1);
    await expect(waitsOf(window)).toHaveCount(0);

    // A read-only space keeps the file out, and says why.
    await page.route("**/api/v1/files/upload", (route) =>
      route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "read_only",
            message: "The space is read-only on this machine.",
            data: { reason: "read_only_copy", retryable: false },
          },
        }),
      }),
    );
    await pick(page, window, [textFile("scan-2.txt", "page two")]);
    await expect(waitsOf(window)).toHaveText(
      /^scan-2\.txt was not uploaded: this is a restored copy\.Try again$/u,
    );
    await tile(window, "scan-2.txt").getByRole("button", { name: "Remove scan-2.txt" }).click();
    await page.unroute("**/api/v1/files/upload");

    // A press while a file uploads waits for it, then goes with it.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/files/upload", async (route) => {
      await held;
      await route.continue();
    });
    await pick(page, window, [textFile("scan-3.txt", "page three")]);
    await expect(tile(window, "scan-3.txt")).toHaveAttribute("data-state", "uploading");
    await composer.press("Enter");
    await expectWords(composer, "The scans");
    release();
    await expectWords(composer, "", { timeout: SLOW_MS });
    await expect(noteWith(window, "The scans")).toBeVisible();
    expect(await notes(world, ref)).toEqual(["The scans"]);
    await page.unroute("**/api/v1/files/upload");
  });

  test("an upload the space let go after a week asks for the file again and keeps the words", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Read the old receipt");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    const receipt = textFile("receipt.txt", `paid on the 3rd (${test.info().project.name})`);
    await composer.click();
    await page.keyboard.type("The receipt");
    await pick(page, window, [receipt]);
    await uploaded(window, 1);
    // A reload: the tab no longer holds the file's bytes, only the draft's word for them.
    await page.reload();
    await expect(window).toBeVisible({ timeout: SLOW_MS });
    await uploaded(window, 1);
    letGo(world, receipt.buffer);

    await composer.click();
    await page.keyboard.press("Enter");
    await expect(waitsOf(window)).toHaveText(
      /^receipt\.txt is no longer here: attach it again\.Attach again$/u,
      { timeout: SLOW_MS },
    );
    await expectWords(composer, "The receipt");
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      waitsOf(window).getByRole("button", { name: "Attach again" }).click(),
    ]);
    await chooser.setFiles([receipt]);
    await uploaded(window, 1);
    await composer.click();
    await page.keyboard.press("Enter");
    await expectWords(composer, "", { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["The receipt"]);
  });

  test("by keyboard alone: the paperclip after the text, a file's cross, and Enter", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Attach by keys");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    await composer.click();
    await page.keyboard.type("Two notes");
    await page.keyboard.press("Tab");
    await expect(window.locator('[data-part="attach"]')).toBeFocused();
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.keyboard.press("Enter"),
    ]);
    await chooser.setFiles([textFile("first.txt", "one"), textFile("second.txt", "two")]);
    await uploaded(window, 2);
    // From the field back to the files: each cross is a stop of its own.
    await composer.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(
      tile(window, "second.txt").getByRole("button", { name: "Remove second.txt" }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(
      tile(window, "first.txt").getByRole("button", { name: "Remove first.txt" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(tilesOf(window)).toHaveCount(1);
    await expect(composer).toBeFocused();
    await page.keyboard.press("Enter");
    await expectWords(composer, "", { timeout: SLOW_MS });
    await expect(noteWith(window, "Two notes")).toBeVisible();
  });

  test("the bar with files in Sumi and Washi at 1,440 px and 390 px, axe clean, nothing wider than the screen", async ({
    browser,
    world,
  }) => {
    test.setTimeout(300_000);
    await eachTheme(world, async (theme) => {
      const ref = await addTask(world, `Check the frame against the plan, ${theme}`);
      const context = await browser.newContext({
        bypassCSP: true,
        viewport: { width: 1440, height: 1000 },
        reducedMotion: "reduce",
      });
      try {
        const shot = await context.newPage();
        const window = await openTask(shot, world, ref);
        const composer = promptField(window);
        await composer.click();
        await shot.keyboard.type("The frame in ");
        await carry(composer, "paste", { files: [await drawn(shot, "frame-sketch.png", 40)] });
        await shot.keyboard.type("is wider than the plan in ");
        await carry(composer, "paste", {
          files: [textFile("a-very-long-name-of-the-floor-plan-from-the-architect-v3.pdf", "%PDF")],
        });
        await carry(barOf(window), "drop", { files: [await drawn(shot, "site-photo.png", 200)] });
        await shot.route("**/api/v1/files/upload", (route) => route.abort("connectionreset"));
        await carry(barOf(window), "drop", { files: [textFile("measurements.csv", "w,h\n")] });
        await expect(waitsOf(window)).toHaveCount(1);
        await expect(tilesOf(window)).toHaveCount(4);
        await expect(
          tilesOf(window).and(shot.locator('[data-state="kept"]')).locator("img"),
        ).toHaveCount(2, { timeout: SLOW_MS });
        await picture(shot, `attach-${theme}-1440.png`);
        expect(await axeFound(shot), `axe in ${theme}`).toEqual([]);

        await shot.setViewportSize({ width: 390, height: 900 });
        const scroll = await shot.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scroll, "horizontal scroll at 390 px").toBeLessThanOrEqual(0);
        await picture(shot, `attach-${theme}-390.png`);
        expect(await axeFound(shot), `axe in ${theme} at 390 px`).toEqual([]);
        await shot.unroute("**/api/v1/files/upload");
      } finally {
        await context.close();
      }
    });
  });
});

test.describe("[M6.page.prompt-editor.e2e] The prompt box as an editor", () => {
  test("lines, Enter and Shift+Enter, Undo and Redo, text pasted as text, and nothing past the length", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Write in the box");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    await composer.click();
    await page.keyboard.type("First line");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("second line");
    await expectWords(composer, "First line\nsecond line");
    await expect(barOf(window)).toHaveAttribute("data-lines", "many");

    // Undo and Redo of what was typed.
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await composer.textContent())?.length ?? 0).toBeLessThan(22);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expectWords(composer, "First line\nsecond line");

    // Ctrl+B (Cmd+B on macOS) is the page's, for the side menu: the box neither takes nor blocks it.
    await page.evaluate(() => {
      globalThis.addEventListener("keydown", (event) => {
        if (event.key.toLowerCase() === "b")
          document.body.dataset["bLeft"] = String(!event.defaultPrevented);
      });
    });
    await page.keyboard.press("ControlOrMeta+b");
    await expect(page.locator("body")).toHaveAttribute("data-b-left", "true");
    await expectWords(composer, "First line\nsecond line");

    // Text copied with a picture is text: the file stays out when the words are more than its name.
    await carry(composer, "paste", {
      text: " and a third",
      html: '<p>and a third <img src="x.png"></p>',
      files: [textFile("x.png", "not a picture")],
    });
    await expectWords(composer, "First line\nsecond line and a third");
    await expect(tilesOf(window)).toHaveCount(0);

    // A paste that would pass the box's length is refused whole.
    await carry(composer, "paste", { text: "x".repeat(20_001) });
    await expectWords(composer, "First line\nsecond line and a third");

    await page.keyboard.press("Enter");
    await expectWords(composer, "", { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["First line\nsecond line and a third"]);
  });

  test("an input method's words come in whole, and Enter while it composes is the input method's @one-browser", async ({
    page,
    world,
  }) => {
    const ref = await addTask(world, "Write with an input method");
    const window = await openTask(page, world, ref);
    const composer = promptField(window);
    await composer.click();
    await page.keyboard.type("Ask ");
    // Chromium's own input method events, as a Japanese keyboard sends them.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.imeSetComposition", {
      text: "にほん",
      selectionStart: 3,
      selectionEnd: 3,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 229,
    });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
    await cdp.send("Input.insertText", { text: "日本" });
    await expectWords(composer, "Ask 日本");
    expect(await notes(world, ref)).toEqual([]);
    await page.keyboard.type(" about it");
    await page.keyboard.press("Enter");
    await expectWords(composer, "", { timeout: SLOW_MS });
    expect(await notes(world, ref)).toEqual(["Ask 日本 about it"]);
  });
});
